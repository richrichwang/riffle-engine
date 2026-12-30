// Exact multi-street engine. The action tree is shared between boards. Hand
// columns, blocker indices and strategy slabs belong to the public deal tree.
namespace wide {
using std::string;
using std::vector;
using Clock = std::chrono::steady_clock;
using Path = vector<int>;
struct Menu {
  vector<F> bets[2], raises;
  unsigned cap;
};
struct Play {
  int actor = -1;  // -1 deal, -2 showdown, -3/-4 fold
  float amount = 0;
  size_t offset = 0;
  vector<Play> children;
  vector<string> labels;
  bool forced = false;
  unsigned shows = 0, space = 0, skip = 0;
};
struct Rules {
  unsigned initial = 0;
  int pot, stack;
  Menu menus[3];
  bool lines = false;
  std::map<Path, Path> wagers;
  std::map<Path, bool> ends;
  bool needs[3]{};
  size_t nodes = 0, decisions[3]{}, cols[3][2]{}, scratch = 0;
  // paid and owed are cumulative commitments. Policy labels are street-local.
  void build(Play& n, unsigned street, int base, int p, int paid, int owed, unsigned depth,
             Path& path, size_t used) {
    require(++nodes <= 200000 && path.size() <= 96, "Action tree too large");
    const bool facing = paid < owed;
    Path raises;
    if (lines) {
      ends.erase(path);
      auto found = wagers.find(path);
      if (found != wagers.end()) {
        raises = std::move(found->second);
        wagers.erase(found);
        std::sort(raises.begin(), raises.end());
      }
    } else {
      const Menu& menu = menus[street];
      if (!facing || depth < menu.cap)
        for (auto f : facing ? menu.raises : menu.bets[p]) {
          int amount = std::min<double>(stack, std::round(owed + f * (pot + 2. * owed)));
          amount = std::min(stack, std::max(amount, owed + (owed - paid)));
          if (amount > owed && std::find(raises.begin(), raises.end(), amount) == raises.end())
            raises.push_back(amount);
        }
    }
    n.actor = p;
    auto a = raises.size() + (facing ? 2 : 1);
    used += 3 * a + 5;
    require(used <= 8192, "Too many actions along a path");
    scratch = std::max(scratch, used + 16);
    n.children.resize(a);
    n.offset = cols[street][p];
    ++decisions[street];
    if (a > 1) cols[street][p] += a;
    if (facing) {
      n.labels = {"fold", "call"};
      n.children[0].actor = -3 - p;
      n.children[0].amount = pot / 2.f + paid;
    } else
      n.labels = {"check"};
    auto& next = n.children[facing ? 1 : 0];
    path.push_back(owed);
    if (!facing && !p)
      build(next, street, base, 1, owed, owed, 0, path, used);
    else if (street == 2 || owed == stack) {
      ends.erase(path);
      next.actor = -2;
      next.amount = pot / 2.f + owed;
    } else {
      next.actor = -1;
      next.children.resize(1);
      build(next.children[0], street + 1, owed, 0, owed, owed, 0, path, used + 3);
      next.forced = next.children[0].forced;
      next.amount = pot / 2.f + owed;
    }
    if (street < 2 && (next.actor == -2 || (next.actor == -1 && next.forced))) needs[street] = true;
    path.pop_back();
    n.forced = a == 1 && (next.actor == -2 || next.forced);
    int j = facing ? 2 : 1;
    for (int total : raises) {
      require(total > owed && (total - owed >= owed - paid || total == stack), "Illegal raise");
      n.labels.push_back((facing ? "raise to " : "bet ") + std::to_string(total - base));
      path.push_back(total);
      build(n.children[j++], street, base, 1 - p, owed, total, facing ? depth + 1 : 0, path, used);
      path.pop_back();
    }
    if (street == 2) {
      n.space = 3 * a + 1;
      for (auto& v : n.children) {
        n.shows += v.actor == -2 ? 1 : v.shows;
        v.skip = n.space - (3 * a + 1);
        n.space += v.space;
      }
      if (n.shows <= 4) scratch = std::max(scratch, used + n.space + 12);
    }
  }
};
struct Row {
  U16 a, b, twin, lo, hi;
};
struct Deal;
struct Copy {
  U16 card, swap;
  vector<U16> parent[2];
};
struct Deal {
  unsigned street;
  int n[2], w[2];
  vector<Row> rows[2];
  vector<Copy> copies;
  vector<std::unique_ptr<Deal>> next;
  vector<float> state[2];
  vector<float> values;
  vector<short> equity;
};
struct RangeMap {
  int loc[52 * 52];
  RangeMap() { std::fill_n(loc, 52 * 52, -1); }
  int& operator()(int a, int b) { return loc[std::min(a, b) * 52 + std::max(a, b)]; }
};
int change(int c, int s, int t) { return c % 4 == s ? c + t - s : c % 4 == t ? c + s - t : c; }
using Hands = std::array<vector<Hand>, 2>;
struct Solver {
  Rules rules;
  Play root;
  Deal deal;
  Hands hands;
  vector<float> weights[2];
  int width = 0, threads = 1;
  bool symmetry = true, balanced = false;
  size_t bytes = 0, boards[3]{};
  float predict, pos, neg, avg;
  double alpha = 1.4, gamma = 5, ramp = 16;
  int t = 0;
  bool equiv[4][4]{};
  vector<vector<float>> pool;
  void findSwaps(const fresh::Board& initial) {
    for (int a = 0; a < 4; ++a)
      for (int b = 0; b < a; ++b) {
        bool ok = symmetry && initial.suit[a] == initial.suit[b];
        for (auto& hs : hands) {
          RangeMap map;
          for (auto& h : hs) map(h.a, h.b) = h.index;
          for (auto& h : hs) {
            int other = map(change(h.a, a, b), change(h.b, a, b));
            if (other < 0 || h.weight != hs[other].weight) {
              ok = false;
              break;
            }
          }
        }
        equiv[a][b] = ok;
      }
  }
  void account(size_t extra) {
    bytes += extra;
    require(bytes <= size_t(2048) * 1024 * 1024, "Tree exceeds native 2 GiB storage limit");
  }
  void build(Deal& d, unsigned st, const fresh::Board& board, const Hands& hs, int fixed) {
    d.street = st;
    ++boards[st];
    RangeMap map[2];
    for (int p = 0; p < 2; ++p) {
      d.n[p] = hs[p].size();
      d.w[p] = (d.n[p] + 7) & ~7;
      const size_t cells = d.w[p] * rules.cols[st][p];
      account(cells * 12 + hs[p].size() * sizeof(Row));
      d.state[p].resize(3 * cells);
      int j = 0;
      for (auto& h : hs[p]) map[p](h.a, h.b) = j++;
    }
    for (int p = 0; p < 2; ++p) {
      d.rows[p].reserve(d.n[p]);
      U16 lo = 0, hi = 0;
      auto& other = hs[1 - p];
      for (auto& h : hs[p]) {
        while (lo < other.size() && other[lo].rank < h.rank) ++lo;
        while (hi < other.size() && other[hi].rank <= h.rank) ++hi;
        int k = map[1 - p](h.a, h.b);
        d.rows[p].push_back({h.a, h.b, U16(k < 0 ? other.size() : k), lo, hi});
      }
    }
    if (st == 2) return;
    Deal* rep[52]{};
    for (int c = 0; c < 52; ++c) {
      if (board.dead[c]) continue;
      int ref = c;
      for (int s = 0; s < c % 4; ++s)
        if (equiv[c % 4][s] && fixed != c % 4 && fixed != s) {
          ref = c - c % 4 + s;
          break;
        }
      if (ref == c) {
        fresh::Board child = board;
        child.add(c);
        child.dead[c] = true;
        Hands live;
        for (int p = 0; p < 2; ++p) {
          live[p].reserve(d.n[p]);
          for (auto h : hs[p]) {
            if (h.a == c || h.b == c) continue;
            if (st == 1) {
              auto b = child;
              b.add(h.a);
              b.add(h.b);
              h.rank = b.score();
            }
            live[p].push_back(h);
          }
          if (st == 1)
            std::sort(live[p].begin(), live[p].end(),
                      [](auto& a, auto& b) { return a.rank < b.rank; });
        }
        auto& kid = *d.next.emplace_back(std::make_unique<Deal>());
        rep[c] = &kid;
        kid.values.resize(width);
        account(width * sizeof(float));
        kid.copies.push_back({U16(c), U16(c), {}});
        for (int p = 0; p < 2; ++p) {
          auto& back = kid.copies[0].parent[p];
          back.reserve(live[p].size());
          for (auto h : live[p]) back.push_back(map[p](h.a, h.b));
          account(back.size() * 2);
        }
        build(kid, st + 1, child, live, c % 4);
      } else {
        require(rep[ref], "Invalid representative");
        auto& kid = *rep[ref];
        kid.copies.push_back({U16(c), U16(ref), {}});
        for (int p = 0; p < 2; ++p) {
          auto& back = kid.copies.back().parent[p];
          back.reserve(kid.n[p]);
          for (auto i : kid.copies[0].parent[p]) {
            auto h = hs[p][i];
            int k = map[p](change(h.a, c % 4, ref % 4), change(h.b, c % 4, ref % 4));
            require(k >= 0, "Missing swapped combo");
            back.push_back(k);
          }
          account(back.size() * 2);
        }
      }
    }
  }

  // Accumulate signed counts for all-ins and paths with only forced checks.
  // Zero means a tie, a dead hand or a card collision. The divisor counts
  // runouts after removing BOTH private hands. One matrix per parent board.
  void matrices(Deal& d, bool need) {
    if (d.street == 2) return;
    need = need || rules.needs[d.street];
    const int m = d.n[0], n = d.n[1];
    if (need) {
      account(2ull * m * n);
      d.equity.resize(m * n);
    }
    vector<short> rank;
    for (auto& ptr : d.next) {
      Deal& k = *ptr;
      if (k.street < 2) matrices(k, need);
      if (!need) continue;
      for (auto& cp : k.copies) {
        if (k.street == 2) {
          rank.assign(n, 0);
          // lo and hi are strict cuts in the OTHER seat's sorted rows.
          for (int j = 0; j < k.n[1]; ++j) rank[cp.parent[1][j]] = j + 1;
          for (int i = 0; i < k.n[0]; ++i) {
            const short lo = k.rows[0][i].lo, hi = k.rows[0][i].hi;
            auto* __restrict out = d.equity.data() + cp.parent[0][i] * n;
            const short* __restrict r = rank.data();
            for (int j = 0; j < n; ++j) out[j] += (r[j] > 0 && r[j] <= lo) - (r[j] > hi);
          }
        } else {
          for (int i = 0; i < k.n[0]; ++i)
            for (int j = 0; j < k.n[1]; ++j)
              d.equity[cp.parent[0][i] * n + cp.parent[1][j]] += k.equity[i * k.n[1] + j];
        }
      }
      if (k.street < 2 && !rules.needs[k.street]) vector<short>().swap(k.equity);
    }
    if (need)
      for (int i = 0; i < m; ++i)
        for (int j = 0; j < n; ++j) {
          auto a = d.rows[0][i], b = d.rows[1][j];
          if (a.a == b.a || a.a == b.b || a.b == b.a || a.b == b.b) d.equity[i * n + j] = 0;
        }
  }
  // A native vector holds eight independent actions/hand columns on x86.
#if defined(__AVX2__)
  static constexpr int lanes = 8;
#else
  static constexpr int lanes = 4;
#endif
  using Pack = float __attribute__((vector_size(lanes * 4)));
  static inline Pack get(const float* p) {
    Pack x;
    __builtin_memcpy(&x, p, sizeof(x));
    return x;
  }
  static inline void put(float* p, Pack x) { __builtin_memcpy(p, &x, sizeof(x)); }
  static inline Pack nonnegative(Pack x) { return x > 0.f ? x : Pack{}; }
  static void allin(const Deal& d, int p, const float* __restrict reach, float* __restrict out,
                    float amount) {
    float scale = amount / (d.street ? 44 : 45 * 44);
    const int m = d.n[0], n = d.n[1];
    if (!p) {
      for (int i = 0; i < m; ++i) {
        auto* row = d.equity.data() + i * n;
        Pack v{};
        int j = 0;
        for (; j + lanes <= n; j += lanes) {
          using Narrow = short __attribute__((vector_size(lanes * 2)));
          Narrow r;
          __builtin_memcpy(&r, row + j, sizeof(r));
          v += __builtin_convertvector(r, Pack) * get(reach + j);
        }
        float z = 0;
        for (int k = 0; k < lanes; k++) z += v[k];
        for (; j < n; ++j) z += row[j] * reach[j];
        out[i] = z * scale;
      }
    } else {
      std::fill_n(out, n, 0.f);
      for (int i = 0; i < m; ++i) {
        const short* row = d.equity.data() + i * n;
        float z = -scale * reach[i];
        for (int j = 0; j < n; ++j) out[j] += z * row[j];
      }
    }
  }
  static inline void fold(const Deal& d, int p, const float* reach, float* out, float amount) {
    float block[52]{}, mass = 0;
    const auto* you = d.rows[1 - p].data();
    for (int i = 0; i < d.n[1 - p]; ++i) {
      mass += reach[i];
      block[you[i].a] += reach[i];
      block[you[i].b] += reach[i];
    }
    int n = d.n[1 - p];
    int i = 0;
    for (auto h : d.rows[p])
      out[i++] = amount * (mass - block[h.a] - block[h.b] + (h.twin == n ? 0 : reach[h.twin]));
  }
  static inline void show(const Deal& d, int p, const float* reach, float* out, float amount) {
    const auto* me = d.rows[p].data();
    const auto* you = d.rows[1 - p].data();
    float block[52]{}, mass = 0;
    int j = 0;
    for (int i = 0; i < d.n[p]; ++i) {
      auto h = me[i];
      while (j < h.lo) {
        mass += reach[j];
        block[you[j].a] += reach[j];
        block[you[j].b] += reach[j];
        ++j;
      }
      out[i] = mass - block[h.a] - block[h.b];
    }
    std::fill_n(block, 52, 0.f);
    mass = 0;
    j = d.n[1 - p];
    for (int i = d.n[p]; i-- > 0;) {
      auto h = me[i];
      while (j > h.hi) {
        --j;
        mass += reach[j];
        block[you[j].a] += reach[j];
        block[you[j].b] += reach[j];
      }
      out[i] = (out[i] - (mass - block[h.a] - block[h.b])) * amount;
    }
  }
  struct Batch {
    const float* in[8]{};
    float* out[8]{};
    float payoff[8]{};
    int shows = 0, folds = 0;
    void add(const Play& n, int p, const float* reach, float* result) {
      const int k = n.actor == -2 ? shows++ : 4 + folds++;
      in[k] = reach;
      out[k] = result;
      payoff[k] = n.actor == -3 - p ? -n.amount : n.amount;
    }
    // Evaluate up to four showdowns and their associated folds in the
    // same two strict sweeps. The fold channels need all opponent ranks.
    template <int N>
    void evaluate(const Deal& d, int p, float* scratch) {
      using Word = std::conditional_t<N == 2, float __attribute__((vector_size(16))),
                                      float __attribute__((vector_size(32)))>;
      int count = d.n[p], other = d.n[1 - p];
      auto* me = d.rows[p].data();
      auto* you = d.rows[1 - p].data();
      for (int i = shows; i < N; ++i) in[i] = in[0];
      for (int i = folds; i < N; ++i) in[4 + i] = in[0];
      Word blocked[52]{}, total{};
      const float *a = in[0], *b = in[1], *c = in[2], *e = in[3];
      const float *f = in[4], *g = in[5], *h = in[6], *l = in[7];
      auto read = [&](int i) -> Word {
        if constexpr (N == 2)
          return Word{a[i], b[i], f[i], g[i]};
        else
          return Word{a[i], b[i], c[i], e[i], f[i], g[i], h[i], l[i]};
      };
      int j = 0;
      for (int i = 0; i < count; ++i) {
        auto x = me[i];
        for (; j < x.lo; ++j) {
          auto v = read(j);
          total += v;
          blocked[you[j].a] += v;
          blocked[you[j].b] += v;
        }
        Word v = total - blocked[x.a] - blocked[x.b];
        __builtin_memcpy(scratch + i * N, &v, sizeof(float) * N);
      }
      __builtin_memset(blocked, 0, sizeof(blocked));
      total = Word{};
      j = other;
      for (int i = count; i-- > 0;) {
        auto x = me[i];
        while (j > x.hi) {
          --j;
          auto v = read(j);
          total += v;
          blocked[you[j].a] += v;
          blocked[you[j].b] += v;
        }
        Word v = total - blocked[x.a] - blocked[x.b];
        for (int k = 0; k < N; ++k)
          if (k < shows) out[k][i] = (scratch[i * N + k] - v[k]) * payoff[k];
      }
      while (j > 0) {
        --j;
        auto v = read(j);
        total += v;
        blocked[you[j].a] += v;
        blocked[you[j].b] += v;
      }
      for (int i = 0; i < count; ++i) {
        auto x = me[i];
        Word v = total - blocked[x.a] - blocked[x.b];
        for (int k = 0; k < N; ++k)
          if (k < folds)
            out[4 + k][i] = (v[N + k] + (x.twin == other ? 0 : in[4 + k][x.twin])) * payoff[4 + k];
      }
    }
  };
  // The forecast is only consumed through regret matching. Store its
  // normalized form directly and reuse it for both traversing players.
  static inline Pack invMass(Pack mass) { return 1.f / (mass > 1e-35f ? mass : Pack{} + 1.f); }
  inline void updatePair(int w, const float* own, float* out, const float* values, float* r,
                         const float* mix) {
    auto* src = r + 2 * w;
    auto* sums = r + 4 * w;
    for (int i = 0; i < w; i += lanes) {
      Pack x = get(mix + i), y = get(mix + w + i), u = get(values + i), v = get(values + w + i);
      Pack result = x * u + y * v;
      put(out + i, result);
      Pack dx = u - result, dy = v - result;
      Pack a = get(r + i) + dx, b = get(r + w + i) + dy;
      a *= a > 0.f ? Pack{} + pos : Pack{} + neg;
      b *= b > 0.f ? Pack{} + pos : Pack{} + neg;
      put(r + i, a);
      put(r + w + i, b);
      Pack f = nonnegative(a + predict * dx), g = nonnegative(b + predict * dy);
      Pack sum = f + g, inv = invMass(sum);
      put(src + i, sum > 1e-35f ? f * inv : Pack{} + .5f);
      put(src + w + i, sum > 1e-35f ? g * inv : Pack{} + .5f);
      put(sums + i, avg * (get(sums + i) + get(own + i) * x));
      put(sums + w + i, avg * (get(sums + w + i) + get(own + i) * y));
    }
  }
  // A last bet with a fold/call response has exactly two showdowns.
  // Build all three terminal reaches directly in a single pass.
  inline void lastBet(Deal& d, const Play& n, int p, const float* own, const float* reach,
                      float* out, float* mem) {
    int u = n.actor;
    int w = d.w[p], v = d.w[1 - p];
    auto& respond = n.children[1];
    auto* first = d.state[u].data() + 3 * n.offset * d.w[u];
    auto* second = d.state[1 - u].data() + 3 * respond.offset * d.w[1 - u];
    auto* policy = (u == p ? second : first) + 2 * v;
    auto* hero = u == p ? first : second;
    auto* x = mem;
    auto* y = x + v;
    auto* z = y + v;
    auto* values = z + w;
    auto* scratch = values + 2 * w;
    for (int i = 0; i < v; i += lanes) {
      put(x + i, get(reach + i) * get(policy + i));
      put(y + i, get(reach + i) * get(policy + v + i));
    }
    Batch b;
    b.shows = 2;
    b.folds = 1;
    b.in[0] = u == p ? reach : x;
    b.in[1] = y;
    b.in[4] = u == p ? x : y;
    b.payoff[0] = respond.children[0].amount;
    b.payoff[1] = respond.children[1].amount;
    b.payoff[4] = u == p ? b.payoff[0] : -b.payoff[0];
    b.out[0] = u == p ? values : z;
    b.out[1] = values + w;
    b.out[4] = u == p ? z : values;
    b.evaluate<2>(d, p, scratch);
    if (u == p)
      for (int i = 0; i < w; i += lanes) put(values + w + i, get(values + w + i) + get(z + i));
    updatePair(w, own, out, values, hero, hero + 2 * w);
    if (u != p)
      for (int i = 0; i < w; i += lanes) put(out + i, get(out + i) + get(z + i));
  }
  enum Mode { Train, Value, Best, Gather, Replay };
  template <Mode mode>
  void chance(Deal& d, const Play& n, int p, const float* own, const float* reach, float* out,
              float* mem) {
    std::fill_n(out, d.n[p], 0.f);
    int count = d.next.size();
    const bool parallel = d.street == rules.initial && threads > 1;
#if defined(_OPENMP)
#pragma omp parallel for if (parallel) num_threads(threads) schedule(static)
#endif
    for (int k = 0; k < count; ++k) {
      auto& b = *d.next[k];
      float* local = mem;
#if defined(_OPENMP)
      if (parallel) local = pool[omp_get_thread_num() + 1].data();
#endif
      if (!b.n[p] || !b.n[1 - p]) {
        std::fill_n(b.values.data(), b.n[p], 0.f);
        continue;
      }
      auto& maps = b.copies.front().parent;
      if constexpr (mode == Train)
        for (int i = 0; i < b.n[p]; ++i) local[i] = own[maps[p][i]];
      for (int i = 0; i < b.n[1 - p]; ++i) local[width + i] = reach[maps[1 - p][i]];
      walk<mode>(b, n, p, local, local + width, b.values.data(), local + 2 * width);
    }
    for (auto& ptr : d.next) {
      auto& b = *ptr;
      for (auto& cp : b.copies) {
        auto* idx = cp.parent[p].data();
        for (int i = 0; i < b.n[p]; ++i) out[idx[i]] += b.values[i];
      }
    }
    for (int i = 0; i < d.n[p]; ++i) out[i] *= 1.f / (45 - d.street);
  }
  template <Mode mode>
  void walk(Deal& d, const Play& n, int p, const float* own, const float* reach, float* out,
            float* mem, Batch* work = nullptr) {
    if constexpr (mode == Train) {
      if (d.street == 2 && n.shows >= 2 && n.shows <= 4) {
        if (t > 1 && n.shows == 2 && n.children.size() == 2 && n.children[1].actor >= 0 &&
            n.children[1].children.size() == 2 && n.children[1].children[0].actor <= -3 &&
            n.children[1].children[1].actor == -2 &&
            (n.children[0].actor == -2 || n.children[0].forced))
          return lastBet(d, n, p, own, reach, out, mem);
        Batch b;
        walk<Gather>(d, n, p, own, reach, out, mem, &b);
        if (b.shows == 2)
          b.evaluate<2>(d, p, mem + n.space * width);
        else
          b.evaluate<4>(d, p, mem + n.space * width);
        return walk<Replay>(d, n, p, own, reach, out, mem, &b);
      }
    }
    constexpr bool training = (mode == Train || mode == Gather || mode == Replay);
    if (n.actor < 0) {
      if constexpr (mode == Gather) return work->add(n, p, reach, out);
      if constexpr (mode == Replay) return;
      if (n.actor <= -3)
        fold(d, p, reach, out, n.actor == -3 - p ? -n.amount : n.amount);
      else if (n.actor == -1 && !n.forced)
        chance<mode>(d, n.children.front(), p, own, reach, out, mem);
      else if (d.street < 2)
        allin(d, p, reach, out, n.amount);
      else
        show(d, p, reach, out, n.amount);
      return;
    }
    int u = n.actor, w = d.w[u], a = n.children.size(), m = d.w[p];
    if (a == 1) return walk<mode>(d, n.children[0], p, own, reach, out, mem, work);
    bool mine = p == u;
    float* r = d.state[u].data() + 3 * n.offset * w;
    float* src = r + a * w;
    float* sums = r + 2 * a * w;
    float* mix = mem;
    float* child = mix + w * a;
    float* values = child + ((mode == Gather || mode == Replay) ? a : 1) * w;
    float* below = values + a * m;
    if (training && (t > 1 || (p == 1 && u == 0 && !(balanced && d.street == rules.initial))))
      mix = src;
    else if (mode != Replay && (!mine || mode != Best)) {
      if (training && t == 1 && balanced && d.street == rules.initial) {
        bool facing = n.children[0].actor <= -3;
        float first = facing ? .35f : .5f,
              second = facing ? .65f - (a > 2 ? .2f : 0) : .5f / (a - 1);
        for (int j = 0; j < a; ++j)
          std::fill_n(mix + j * w, w,
                      j == 0   ? first
                      : j == 1 ? second
                               : (1 - first - second) / (a - 2));
      } else {
        if (training)
          std::fill_n(mix, w * a, 1.f / a);
        else {
          const float* inputs = sums;
          for (int i = 0; i < w; i += lanes) {
            Pack mass{};
            for (int j = 0; j < a; ++j) mass += nonnegative(get(inputs + j * w + i));
            const auto inv = invMass(mass);
            for (int j = 0; j < a; ++j) {
              auto x = nonnegative(get(inputs + j * w + i));
              put(mix + j * w + i, mass > 1e-35f ? x * inv : Pack{} + 1.f / a);
            }
          }
        }
      }
    }
    for (int j = 0; j < a; ++j) {
      const float* o = own;
      const float* h = reach;
      if (!mine || training) {
        const float* before = mine ? own : reach;
        if (mode != Replay)
          for (int i = 0; i < w; i += lanes) put(child + i, get(before + i) * get(mix + j * w + i));
        if (mine)
          o = child;
        else
          h = child;
      }
      if constexpr (mode == Gather || mode == Replay) {
        walk<mode>(d, n.children[j], p, o, h, values + m * j, below + n.children[j].skip * width,
                   work);
        child += w;
      } else
        walk<mode>(d, n.children[j], p, o, h, values + m * j, below);
    }
    if constexpr (mode == Gather) return;
    if (training && mine && a == 2) return updatePair(m, own, out, values, r, mix);
    for (int i = 0; i < m; i += lanes) {
      Pack result = get(values + i);
      if (!mine) {
        for (int j = 1; j < a; ++j) result += get(values + j * m + i);
      } else if (mode == Best) {
        for (int j = 1; j < a; ++j) {
          auto v = get(values + j * m + i);
          result = v > result ? v : result;
        }
      } else {
        result *= get(mix + i);
        for (int j = 1; j < a; ++j) result += get(values + j * m + i) * get(mix + j * m + i);
        Pack mass{};
        if (training)
          for (int j = 0; j < a; ++j) {
            int k = j * m + i;
            Pack delta = get(values + k) - result;
            Pack v = get(r + k) + delta;
            v *= v > 0.f ? Pack{} + pos : Pack{} + neg;
            put(r + k, v);
            put(sums + k, avg * (get(sums + k) + get(own + i) * get(mix + k)));
            Pack next = nonnegative(v + predict * delta);
            put(src + k, next);
            mass += next;
          }
        if (training) {
          const Pack inv = invMass(mass);
          for (int j = 0; j < a; ++j) {
            auto* next = src + j * m + i;
            put(next, mass > 1e-35f ? get(next) * inv : Pack{} + 1.f / a);
          }
        }
      }
      put(out + i, result);
    }
  }
  template <Mode mode>
  double traverse(int p) {
    float* out = pool[0].data();
    walk<mode>(deal, root, p, weights[p].data(), weights[1 - p].data(), out, out + width);
    double v = 0;
    if (mode != Train)
      for (auto& h : hands[p]) v += out[h.index] * h.weight;
    return v;
  }
  void init(const fresh::Board& b) {
    Path path;
    rules.build(root, rules.initial, 0, 0, 0, 0, 0, path, 0);
    require(rules.wagers.empty() && rules.ends.empty(), "Unused action in lines");
    for (int p = 0; p < 2; ++p) width = std::max(width, int((hands[p].size() + 7) & ~7));
    for (int p = 0; p < 2; ++p) {
      weights[p].resize(width);
      for (auto h : hands[p]) weights[p][h.index] = h.weight;
    }
    findSwaps(b);
    build(deal, rules.initial, b, hands, -1);
    matrices(deal, false);
    int count = threads == 1 ? 1 : threads + 1;
    account(count * rules.scratch * width * sizeof(float));
    pool.resize(count);
    for (auto& v : pool) v.resize(width * rules.scratch);
  }
  void step() {
    ++t;
    double power = std::pow(t, alpha);
    pos = power / (power + 1);
    neg = std::min(.95, t / (t + ramp));
    avg = std::pow(double(t) / (t + 1), gamma);
    traverse<Train>(0);
    traverse<Train>(1);
  }

  void inspect(const vector<string>& path) {
    auto* n = &root;
    auto* d = &deal;
    int perm[4] = {0, 1, 2, 3};
    auto map = [&](int c) { return c - c % 4 + perm[c % 4]; };
    for (const string& step : path) {
      if (n->actor == -1) {
        int card = map(fresh::card(step));
        Deal* next = nullptr;
        for (auto& child : d->next)
          for (auto& cp : child->copies)
            if (cp.card == card) {
              next = child.get();
              for (int& x : perm) x = change(x, cp.card % 4, cp.swap % 4);
            }
        require(next, "Blocked public card");
        d = next;
        n = &n->children.front();
      } else {
        auto pos = std::find(n->labels.begin(), n->labels.end(), step);
        require(pos != n->labels.end(), "Unknown action in inspection");
        n = &n->children[pos - n->labels.begin()];
      }
    }
    require(n->actor >= 0, "Path must end in a decision");
    int p = n->actor, a = n->children.size(), w = d->w[p];
    RangeMap lookup;
    for (int i = 0; i < d->n[p]; ++i) lookup(d->rows[p][i].a, d->rows[p][i].b) = i;
    std::cout << "{\"player\":" << p << ",\"actions\":";
    fresh::strings(n->labels);
    std::cout << ",\"rows\":[";
    bool first = true;
    for (auto h : hands[p]) {
      int k = lookup(map(h.a), map(h.b));
      if (k < 0) continue;
      if (!first) std::cout << ',';
      first = false;
      std::cout << "[\"";
      for (auto c : {h.a, h.b}) std::cout << "23456789TJQKA"[c / 4] << "shdc"[c % 4];
      std::cout << "\"";
      if (a == 1)
        std::cout << ",1";
      else {
        auto* v = d->state[p].data() + (3 * n->offset + 2 * a) * w + k;
        double sum = 0;
        for (int j = 0; j < a; ++j) sum += v[j * w];
        for (int j = 0; j < a; ++j) std::cout << ',' << (sum > 0 ? v[j * w] / sum : 1. / a);
      }
      std::cout << ']';
    }
    std::cout << "]}";
  }
};
string line() {
  string s;
  require(bool(std::getline(std::cin, s)) && s.size() <= 262144, "Bad native wide request");
  return fresh::trim(s);
}
int run() {
  auto start = Clock::now();
  auto ms = [&]() {
    return std::chrono::duration<double, std::milli>(Clock::now() - start).count();
  };
  Solver g;
  auto& r = g.rules;
  unsigned n = fresh::count(line(), 4);
  require(n >= 3, "Need flop or turn");
  r.initial = n - 3;
  fresh::Board b(line(), n);
  for (auto& hs : g.hands) hs = fresh::parseRange(line(), b);
  r.pot = fresh::count(line(), 10000000);
  r.stack = fresh::count(line(), 10000000);
  int steps = fresh::count(line(), 1000000);
  double budget = fresh::decimal(line());
  g.threads = fresh::count(line(), 64);
  g.symmetry = fresh::count(line(), 1);
  g.balanced = fresh::count(line(), 1);
  g.predict = fresh::decimal(line());
  g.alpha = fresh::decimal(line());
  g.gamma = fresh::decimal(line());
  g.ramp = fresh::decimal(line());
  require(r.pot && r.stack && steps && g.threads && g.predict <= 1 && g.alpha <= 4 &&
              g.gamma <= 12 && g.ramp <= 512,
          "Bad solver controls");
#ifndef _OPENMP
  require(g.threads == 1, "Build with OpenMP for multiple threads");
#endif
  int count = fresh::count(line(), 10000);
  r.lines = count > 0;
  if (count) {
    for (int i = 0; i < count; ++i) {
      Path history;
      int prev = 0;
      for (auto& token : fresh::split(line(), ',')) {
        int x = fresh::count(token, r.stack);
        require(x >= prev && history.size() < 96, "Invalid cumulative wager");
        if (x > prev) {
          auto& v = r.wagers[history];
          if (std::find(v.begin(), v.end(), x) == v.end()) v.push_back(x);
        }
        history.push_back(x);
        prev = x;
      }
      r.ends[history] = true;
    }
  } else
    for (unsigned i = r.initial; i < 3; ++i) {
      auto& menu = r.menus[i];
      menu.bets[0] = fresh::menu(line());
      menu.bets[1] = fresh::menu(line());
      menu.raises = fresh::menu(line());
      menu.cap = fresh::count(line(), 32);
    }
  int q = fresh::count(line(), 10000);
  vector<vector<string>> queries;
  for (int i = 0; i < q; ++i) {
    auto s = line();
    queries.push_back(s.empty() ? vector<string>{} : fresh::split(s, ','));
  }
  double mass = 0;
  for (auto a : g.hands[0])
    for (auto h : g.hands[1])
      if (a.a != h.a && a.b != h.b && a.a != h.b && a.b != h.a) mass += a.weight * h.weight;
  require(mass > 1e-20, "No compatible weighted deals");
  g.init(b);
  double setup = ms();
  do {
    g.step();
  } while (g.t < steps && (!budget || ms() < budget));
  double train = ms();
  double ev = g.traverse<Solver::Value>(0) / mass;
  double br0 = g.traverse<Solver::Best>(0) / mass, br1 = g.traverse<Solver::Best>(1) / mass;
  double half = r.pot * .5;
  require(std::isfinite(ev + br0 + br1), "Nonfinite solution");
  struct rusage usage{};
  getrusage(RUSAGE_SELF, &usage);
  long peak = usage.ru_maxrss;
#ifdef __APPLE__
  peak /= 1024;
#endif
  std::cout << std::setprecision(12) << "{\"iterations\":" << g.t << ",\"ev\":[" << half + ev << ','
            << half - ev << "],\"floorEV\":[" << half - br1 << ',' << half - br0
            << "],\"exploitability\":" << (br0 + br1) / 2 << ",\"setup\":" << setup
            << ",\"clock\":" << train << ",\"elapsed\":" << ms() << ",\"peakKiB\":" << peak
            << ",\"hands\":[" << g.hands[0].size() << ',' << g.hands[1].size() << "],\"boards\":["
            << g.boards[0] << ',' << g.boards[1] << ',' << g.boards[2] << "],\"decisions\":["
            << r.decisions[0] << ',' << r.decisions[1] << ',' << r.decisions[2]
            << "],\"lanes\":" << g.lanes << ",\"threads\":" << g.threads << ",\"policies\":[";
  bool first = true;
  for (auto& path : queries) {
    if (!first) std::cout << ',';
    first = false;
    g.inspect(path);
  }
  std::cout << "]}\n";
  return 0;
}
}  // namespace wide
