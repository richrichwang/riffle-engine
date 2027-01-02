// Exact multi-street engine. The action tree is shared between boards. Hand
// columns, blocker indices and strategy slabs belong to the public deal tree.
namespace wide {
// Builds without AVX2 evaluate up to sixteen river showdowns, and the folds
// that go with them, in one pair of sweeps over the opponent's hands. AVX2
// builds keep their own eight-lane kernel and its batching unchanged.
#if !defined(__AVX2__)
#define RIFFLE_WIDE_BATCH 16
#endif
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
  size_t offset = 0, policy = 0, slot = 0;
  vector<Play> children;
  vector<string> labels;
  bool forced = false;
  unsigned shows = 0, space = 0, skip = 0;
#ifdef RIFFLE_WIDE_BATCH
  // A fold that is summed on its own, in ascending hand order, rather than
  // in a batch. Fixed by the tree alone; see Solver::orderFolds.
  bool rising = false;
#endif
};
struct Rules {
  unsigned initial = 0;
  int pot, stack;
  Menu menus[3];
  bool lines = false, compact = true;
  // River regrets and averages in 16 bits with two scales per decision and
  // board. Needs compact. See Solver::unpack.
  bool half = false;
  size_t policyCols[2]{}, slots[2]{}, widest = 0;
  std::map<Path, Path> wagers;
  std::map<Path, bool> ends;
  bool needs[3]{};
  size_t transitions = 0, rivers = 0;
  size_t nodes = 0, decisions[3]{}, cols[3][2]{}, scratch = 0;
#ifdef RIFFLE_WIDE_BATCH
  // Scratch columns that batches of at most four showdowns needed. It only
  // decides which folds are summed in which order.
  size_t narrow = 0;
  // Columns one wide batch needs beyond its gathered subtrees: a record of
  // up to 32 lanes per opponent hand plus one empty record, and 32 results.
  static constexpr unsigned reserve = 72;
#endif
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
#ifdef RIFFLE_WIDE_BATCH
    narrow = std::max(narrow, used + 16);
#endif
    n.children.resize(a);
    n.offset = cols[street][p];
    ++decisions[street];
    if (a > 1) {
      if (street == 2 && compact) {
        n.policy = policyCols[p];
        policyCols[p] += a - 1;
        cols[street][p] += 2 * a - 1;
        n.slot = slots[p]++;
        widest = std::max<size_t>(widest, a);
      } else
        cols[street][p] += 3 * a;
    }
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
      if (street == initial && !next.forced) ++transitions;
      if (street == 1 && !next.forced) ++rivers;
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
#ifdef RIFFLE_WIDE_BATCH
      if (n.shows <= 4) narrow = std::max(narrow, used + n.space + 12);
      if (n.shows <= RIFFLE_WIDE_BATCH)
        scratch = std::max(scratch, used + n.space + 12 + reserve);
#else
      if (n.shows <= 4) scratch = std::max(scratch, used + n.space + 12);
#endif
    }
  }
};
struct Row {
  unsigned char a, b;
  U16 twin, lo, hi;
};
struct Deal;
struct Copy {
  U16 card, swap;
  vector<U16> parent[2];
};
struct Deal {
  unsigned street;
  int n[2], w[2];
  vector<Row> records[2];
  const Row* rows[2]{};
  vector<Copy> copies;
  vector<std::unique_ptr<Deal>> next;
  vector<float> state[2];
  bool packed = false;
  vector<U16> mix[2];
  // Half storage replaces state on the river. Each decision is a header with
  // its two scales, then a regret columns as signed and a-1 average columns
  // as unsigned 16-bit integers.
  vector<U16> small[2];
  vector<short> equity;
  vector<signed char> riverCounts;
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
  size_t bytes = 0, boards[3]{}, sharedRanks = 0, strategyBytes = 0;
  Deal* ranked[52][52]{};
  float predict, pos, neg, avg;
  double alpha = 1.4, gamma = 5, ramp = 16;
  int t = 0;
  bool equiv[4][4]{};
  vector<vector<float>> pool;
  // Half storage: one unpacked decision per worker, and this update's
  // rounding offsets.
  vector<vector<float>> opened;
  vector<float> dither;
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
  // Tracked bytes may not pass this. 2 GiB unless the caller asks for another limit.
  size_t limit = size_t(2048) * 1024 * 1024;
  void account(size_t extra) {
    bytes += extra;
    require(bytes <= limit, limit == size_t(2048) * 1024 * 1024
                                ? "Tree exceeds native 2 GiB storage limit"
                                : "Tree exceeds the requested native storage limit");
  }
  // Reserve the complete deal tree and account for every column on the
  // caller. Workers can then allocate and fill disjoint public boards
  // without racing the memory limit, the suit map, or the ownership table.
  struct RiverJob {
    Deal* river;
    const Deal* turn;
    const Deal* canonical;
    fresh::Board board;
  };
  vector<RiverJob> independent, mirrored;
  // Two floats, padded to sixteen bytes. Beside its columns, so that opening
  // a decision touches one place in memory.
  static constexpr int header = 8;
  static U16* block(Deal& d, const Play& n, int p) {
    return d.small[p].data() + n.offset * d.w[p] + header * n.slot;
  }
  void plan(Deal& d, unsigned st, bool shared) {
    d.street = st;
    d.packed = st == 2 && rules.compact;
    ++boards[st];
    if (shared) ++sharedRanks;
    for (int p = 0; p < 2; ++p) {
      d.w[p] = (d.n[p] + 7) & ~7;
      const bool half = d.packed && rules.half;
      size_t bytes = d.w[p] * (rules.cols[st][p] * (half ? sizeof(U16) : sizeof(float)) +
                               (d.packed ? rules.policyCols[p] * sizeof(U16) : 0)) +
                     (half ? header * rules.slots[p] * sizeof(U16) : 0);
      strategyBytes += bytes;
      account(bytes + (shared ? 0 : d.n[p] * sizeof(Row)));
    }
  }
  void allocate(Deal& d) const {
    for (int p = 0; p < 2; ++p) {
      if (d.packed && rules.half) {
        d.small[p].resize(d.w[p] * rules.cols[2][p] + header * rules.slots[p]);
      } else
        d.state[p].resize(d.w[p] * rules.cols[d.street][p]);
      if (d.packed) d.mix[p].resize(d.w[p] * rules.policyCols[p]);
    }
  }
  static void rows(Deal& d, const Hands& hs, RangeMap* map) {
    for (int p = 0; p < 2; ++p) {
      int j = 0;
      for (auto& h : hs[p]) map[p](h.a, h.b) = j++;
    }
    for (int p = 0; p < 2; ++p) {
      d.records[p].reserve(d.n[p]);
      U16 lo = 0, hi = 0;
      auto& other = hs[1 - p];
      for (auto& h : hs[p]) {
        while (lo < other.size() && other[lo].rank < h.rank) ++lo;
        while (hi < other.size() && other[hi].rank <= h.rank) ++hi;
        int k = map[1 - p](h.a, h.b);
        d.records[p].push_back(
            {(unsigned char)h.a, (unsigned char)h.b, U16(k < 0 ? other.size() : k), lo, hi});
      }
      d.rows[p] = d.records[p].data();
    }
  }
  static void mapCopies(Deal& d, const Deal& parent, int p, RangeMap& index) {
    for (size_t i = 1; i < d.copies.size(); ++i) {
      auto& cp = d.copies[i];
      auto& back = cp.parent[p];
      back.reserve(d.n[p]);
      for (int j : d.copies[0].parent[p]) {
        const auto h = parent.rows[p][j];
        const int k =
            index(change(h.a, cp.card % 4, cp.swap % 4), change(h.b, cp.card % 4, cp.swap % 4));
        require(k >= 0, "Missing swapped combo");
        back.push_back(k);
      }
    }
  }
  void prepare(const RiverJob& job) const {
    Deal& d = *job.river;
    const Deal& parent = *job.turn;
    allocate(d);
    Hands live;
    for (int p = 0; p < 2; ++p) {
      auto& back = d.copies[0].parent[p];
      back.reserve(d.n[p]);
      if (!job.canonical) {
        auto& v = live[p];
        v.reserve(d.n[p]);
        for (int i = 0; i < parent.n[p]; ++i) {
          auto h = parent.rows[p][i];
          if (h.a == d.copies[0].card || h.b == d.copies[0].card) continue;
          auto b = job.board;
          b.add(h.a);
          b.add(h.b);
          v.push_back({h.a, h.b, U16(i), F(b.score()), 0});
        }
        std::sort(v.begin(), v.end(), [](auto& a, auto& b) { return a.rank < b.rank; });
        for (auto& h : v) back.push_back(h.index);
      }
      if (job.canonical || d.copies.size() > 1) {
        RangeMap index;
        for (int i = 0; i < parent.n[p]; ++i) {
          auto h = parent.rows[p][i];
          index(h.a, h.b) = i;
        }
        if (job.canonical) {
          require(job.canonical->n[p] == d.n[p], "Inconsistent runout size");
          d.rows[p] = job.canonical->rows[p];
          for (int i = 0; i < d.n[p]; ++i) {
            auto h = d.rows[p][i];
            int k = index(h.a, h.b);
            require(k >= 0, "Missing reversed runout combo");
            back.push_back(k);
          }
        }
        mapCopies(d, parent, p, index);
      }
    }
    if (!job.canonical) {
      RangeMap map[2];
      rows(d, live, map);
    }
  }
  // OpenMP cannot propagate an exception out of a work-sharing region.
  // Save failures per task and rethrow on the caller in deterministic order.
  template <class Fn>
  void parallel(int count, Fn fn) {
    if (threads == 1 || count < 2) {
      for (int i = 0; i < count; ++i) fn(i);
      return;
    }
    vector<std::exception_ptr> errors(count);
#ifdef _OPENMP
#pragma omp parallel for schedule(static) num_threads(threads)
#endif
    for (int i = 0; i < count; ++i) {
      try {
        fn(i);
      } catch (...) {
        errors[i] = std::current_exception();
      }
    }
    for (auto& ex : errors)
      if (ex) std::rethrow_exception(ex);
  }
  void build(Deal& d, unsigned st, const fresh::Board& board, const Hands& hs, int fixed) {
    int blocked[2][52]{};
    for (int p = 0; p < 2; ++p) {
      d.n[p] = hs[p].size();
      for (auto& h : hs[p]) {
        ++blocked[p][h.a];
        ++blocked[p][h.b];
      }
    }
    plan(d, st, false);
    allocate(d);
    RangeMap map[2];
    rows(d, hs, map);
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
        auto child = board;
        child.add(c);
        child.dead[c] = true;
        auto& kid = *d.next.emplace_back(std::make_unique<Deal>());
        rep[c] = &kid;
        kid.copies.push_back({U16(c), U16(c), {}});
        if (st == 1) {
          const Deal* shared = nullptr;
          if (rules.initial == 0) {
            int turn = d.copies.front().card;
            shared = ranked[c][turn];
            ranked[turn][c] = &kid;
          }
          for (int p = 0; p < 2; ++p) kid.n[p] = d.n[p] - blocked[p][c];
          plan(kid, 2, shared != nullptr);
          (shared ? mirrored : independent).push_back({&kid, &d, shared, child});
        } else {
          Hands live;
          for (int p = 0; p < 2; ++p) {
            live[p].reserve(d.n[p] - blocked[p][c]);
            auto& back = kid.copies.front().parent[p];
            back.reserve(d.n[p] - blocked[p][c]);
            for (auto h : hs[p])
              if (h.a != c && h.b != c) {
                live[p].push_back(h);
                back.push_back(map[p](h.a, h.b));
              }
          }
          build(kid, 1, child, live, c % 4);
        }
      } else {
        require(rep[ref], "Invalid representative");
        rep[ref]->copies.push_back({U16(c), U16(ref), {}});
      }
      account((rep[ref]->n[0] + rep[ref]->n[1]) * sizeof(U16));
    }
    if (st == 0)
      for (auto& k : d.next)
        for (int p = 0; p < 2; ++p) mapCopies(*k, d, p, map[p]);
  }
  void prepareBoards() {
    // Reverse orders read the first pass's immutable rows only after its join.
    for (auto* jobs : {&independent, &mirrored}) {
      parallel(jobs->size(), [&](int i) { prepare((*jobs)[i]); });
      vector<RiverJob>().swap(*jobs);
    }
  }
  // A hand pair can see at most 44 legal river cards. Accumulate directly
  // in signed bytes, with either seat's blocked hands removed. The flop
  // reduction needs 16 bits because it includes every ordered runout.
  template <class T>
  static void clearBlocked(const Deal& d, vector<T>& values) {
    for (int i = 0; i < d.n[0]; ++i)
      for (int j = 0; j < d.n[1]; ++j) {
        auto a = d.rows[0][i], b = d.rows[1][j];
        if (a.a == b.a || a.a == b.b || a.b == b.a || a.b == b.b) values[i * d.n[1] + j] = 0;
      }
  }
  static void turnCounts(Deal& d) {
    const int n = d.n[1];
    d.riverCounts.resize(d.n[0] * n);
    vector<short> rank(n);
    for (const auto& ptr : d.next) {
      const Deal& k = *ptr;
      for (const auto& cp : k.copies) {
        std::fill(rank.begin(), rank.end(), 0);
        for (int j = 0; j < k.n[1]; ++j) rank[cp.parent[1][j]] = j + 1;
        for (int i = 0; i < k.n[0]; ++i) {
          const short lo = k.rows[0][i].lo, hi = k.rows[0][i].hi;
          auto* __restrict out = d.riverCounts.data() + cp.parent[0][i] * n;
          const short* __restrict r = rank.data();
          for (int j = 0; j < n; ++j) out[j] += (r[j] > 0 && r[j] <= lo) - (r[j] > hi);
        }
      }
    }
    clearBlocked(d, d.riverCounts);
  }
  void matrices() {
    auto& d = deal;
    const int n = d.n[1];
    if (d.street == 1) {
      if (rules.needs[1]) {
        account(d.n[0] * n);
        turnCounts(d);
      }
      return;
    }
    if (rules.needs[1]) {
      for (auto& k : d.next) account(k->n[0] * k->n[1]);
      parallel(d.next.size(), [&](int j) { turnCounts(*d.next[j]); });
    }
    if (!rules.needs[0]) return;
    account(2ull * d.n[0] * n);
    d.equity.resize(d.n[0] * n);
    for (const auto& ptr : d.next) {
      auto& k = *ptr;
      // If all turn checks are forced, stream one temporary matrix at
      // a time instead of allocating an otherwise unused table per turn.
      if (!rules.needs[1]) {
        account(k.n[0] * k.n[1]);
        turnCounts(k);
      }
      for (const auto& cp : k.copies)
        for (int i = 0; i < k.n[0]; ++i)
          for (int j = 0; j < k.n[1]; ++j)
            d.equity[cp.parent[0][i] * n + cp.parent[1][j]] += k.riverCounts[i * k.n[1] + j];
      if (!rules.needs[1]) {
        bytes -= k.riverCounts.size();
        vector<signed char>().swap(k.riverCounts);
      }
    }
    clearBlocked(d, d.equity);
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
  template <class Count>
  static void dot(const Deal& d, int p, const float* __restrict reach, float* __restrict out,
                  float amount, const Count* table) {
    float scale = amount / (d.street ? 44 : 45 * 44);
    const int m = d.n[0], n = d.n[1];
    if (!p) {
      for (int i = 0; i < m; ++i) {
        auto* row = table + i * n;
        Pack v{};
        int j = 0;
        for (; j + lanes <= n; j += lanes) {
          using Narrow = std::conditional_t<sizeof(Count) == 1,
                                            signed char __attribute__((vector_size(lanes))),
                                            short __attribute__((vector_size(lanes * 2)))>;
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
        const Count* row = table + i * n;
        float z = -scale * reach[i];
        for (int j = 0; j < n; ++j) out[j] += z * row[j];
      }
    }
  }
  static void allin(const Deal& d, int p, const float* h, float* out, float amount) {
    if (d.street == 0)
      dot(d, p, h, out, amount, d.equity.data());
    else
      dot(d, p, h, out, amount, d.riverCounts.data());
  }
  static inline void fold(const Deal& d, int p, const float* reach, float* out, float amount) {
    float block[52]{}, mass = 0;
    const auto* you = d.rows[1 - p];
    for (int i = 0; i < d.n[1 - p]; ++i) {
      mass += reach[i];
      block[you[i].a] += reach[i];
      block[you[i].b] += reach[i];
    }
    int n = d.n[1 - p];
    for (int i = 0; i < d.n[p]; ++i) {
      auto h = d.rows[p][i];
      out[i] = amount * (mass - block[h.a] - block[h.b] + (h.twin == n ? 0 : reach[h.twin]));
    }
  }
  static inline void show(const Deal& d, int p, const float* reach, float* out, float amount) {
    const auto* me = d.rows[p];
    const auto* you = d.rows[1 - p];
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
#ifdef RIFFLE_WIDE_BATCH
    // Showdowns first, then the folds.
    static constexpr int most = RIFFLE_WIDE_BATCH;
    const float* in[2 * most]{};
    float* out[2 * most]{};
    float payoff[2 * most]{};
    int shows = 0, folds = 0;
    // A terminal the opponent never reaches is worth nothing to any hand.
    // Its sweeps would add zeros and scale the zero sum by the payoff, so
    // write that product directly and keep the lane for another terminal.
    void add(const Deal& d, const Play& n, int p, const float* reach, float* result) {
      const float amount = n.actor == -3 - p ? -n.amount : n.amount;
      const int other = d.n[1 - p];
      int i = 0;
      for (; i + 2 <= other; i += 2) {
        unsigned long long pair;
        __builtin_memcpy(&pair, reach + i, sizeof(pair));
        if (pair & 0x7fffffff7fffffffull) break;
      }
      while (i < other && reach[i] == 0.f) ++i;
      if (i == other) {
        std::fill_n(result, d.n[p], 0.f * amount);
        return;
      }
      const int k = n.actor == -2 ? shows++ : most + folds++;
      in[k] = reach;
      out[k] = result;
      payoff[k] = amount;
    }
#else
    const float* in[16]{};
    float* out[16]{};
    float payoff[16]{};
    int shows = 0, folds = 0;
    void add(const Play& n, int p, const float* reach, float* result) {
      const int k = n.actor == -2 ? shows++ : 8 + folds++;
      in[k] = reach;
      out[k] = result;
      payoff[k] = n.actor == -3 - p ? -n.amount : n.amount;
    }
#endif
    // Evaluate up to eight showdowns and their associated folds in the
    // same two strict sweeps. The fold channels need all opponent ranks.
#if defined(__AVX2__)
    // Eight adjacent hands by eight separate terminal histories. This
    // transpose is its own inverse. Unaligned loads and stores go through
    // memcpy so the hand rows only need standard float alignment.
    static inline void transpose(Pack* v) {
      Pack b[8], c[8];
      for (int i = 0; i < 8; i += 2) {
        b[i] = __builtin_shufflevector(v[i], v[i + 1], 0, 8, 1, 9, 4, 12, 5, 13);
        b[i + 1] = __builtin_shufflevector(v[i], v[i + 1], 2, 10, 3, 11, 6, 14, 7, 15);
      }
      for (int i : {0, 4}) {
        c[i] = __builtin_shufflevector(b[i], b[i + 2], 0, 1, 8, 9, 4, 5, 12, 13);
        c[i + 1] = __builtin_shufflevector(b[i], b[i + 2], 2, 3, 10, 11, 6, 7, 14, 15);
        c[i + 2] = __builtin_shufflevector(b[i + 1], b[i + 3], 0, 1, 8, 9, 4, 5, 12, 13);
        c[i + 3] = __builtin_shufflevector(b[i + 1], b[i + 3], 2, 3, 10, 11, 6, 7, 14, 15);
      }
      for (int i = 0; i < 4; ++i) {
        v[i] = __builtin_shufflevector(c[i], c[i + 4], 0, 1, 2, 3, 8, 9, 10, 11);
        v[i + 4] = __builtin_shufflevector(c[i], c[i + 4], 4, 5, 6, 7, 12, 13, 14, 15);
      }
    }
    inline void encode(float* base, int width, int k) {
      for (int j = 0; j < width; j += 8) {
        Pack line[8];
        for (int t = 0; t < 8; ++t) line[t] = get(in[k + t] + j);
        transpose(line);
        __builtin_memcpy(base + j * 8, line, sizeof(line));
      }
    }
    void packed8(const Deal& d, int p, float* scratch) {
      int m = d.n[p], n = d.n[1 - p], v = d.w[1 - p];
      const Row *me = d.rows[p], *you = d.rows[1 - p];
      auto* sd = scratch;
      auto* fold = sd + 8 * v;
      auto* low = fold + 8 * v;
      encode(sd, v, 0);
      encode(fold, v, 8);
      Pack cards[52]{}, mass{};
      int j = 0;
      for (int i = 0; i < m; ++i) {
        auto h = me[i];
        for (; j < h.lo; ++j) {
          auto amt = get(sd + 8 * j);
          mass += amt;
          cards[you[j].a] += amt;
          cards[you[j].b] += amt;
        }
        put(low + 8 * i, mass - cards[h.a] - cards[h.b]);
      }
      __builtin_memset(cards, 0, sizeof(cards));
      mass = Pack{};
      Pack fc[52]{}, fm{};
      j = n;
      auto add = [&](int t) {
        Pack val = get(fold + 8 * t);
        fm += val;
        fc[you[t].a] += val;
        fc[you[t].b] += val;
      };
      Pack payouts = get(payoff);
      for (int base = d.w[p] - 8; base >= 0; base -= 8) {
        Pack line[8]{};
        for (int i = std::min(m, base + 8); i-- > base;) {
          const auto h = me[i];
          while (j > h.hi) {
            Pack amt = get(sd + 8 * --j);
            mass += amt;
            cards[you[j].a] += amt;
            cards[you[j].b] += amt;
            add(j);
          }
          line[i - base] = (get(low + 8 * i) - (mass - cards[h.a] - cards[h.b])) * payouts;
        }
        transpose(line);
        for (int k = 0; k < shows; ++k) put(out[k] + base, line[k]);
      }
      while (j > 0) add(--j);
      payouts = get(payoff + 8);
      for (int base = 0; base < m; base += 8) {
        Pack line[8]{};
        for (int i = base; i < std::min(m, base + 8); ++i) {
          const auto h = me[i];
          Pack same = h.twin == n ? Pack{} : get(fold + h.twin * 8);
          line[i - base] = (fm - fc[h.a] - fc[h.b] + same) * payouts;
        }
        transpose(line);
        for (int k = 0; k < folds; ++k) put(out[8 + k] + base, line[k]);
      }
    }
#else
    // Without AVX2 a sweep that read each terminal's reach from its own row
    // would gather every opponent hand from many separate rows, twice. Copy
    // the rows once into one record per opponent hand instead: the showdown
    // reaches in fours, then the fold reaches in fours. One ascending and
    // one descending sweep then serve every terminal of the batch. Each
    // lane receives the additions a terminal evaluated alone would receive,
    // in the same order, so the size of a batch never changes a result.
    using Quad = float __attribute__((vector_size(16)));
    static inline Quad get4(const float* p) {
      Quad x;
      __builtin_memcpy(&x, p, sizeof(x));
      return x;
    }
    static inline void put4(float* p, Quad x) { __builtin_memcpy(p, &x, sizeof(x)); }
    // Four rows by four adjacent hands. This transpose is its own inverse.
    static inline void transpose4(Quad* v) {
      const Quad a = __builtin_shufflevector(v[0], v[1], 0, 4, 1, 5);
      const Quad b = __builtin_shufflevector(v[0], v[1], 2, 6, 3, 7);
      const Quad c = __builtin_shufflevector(v[2], v[3], 0, 4, 1, 5);
      const Quad e = __builtin_shufflevector(v[2], v[3], 2, 6, 3, 7);
      v[0] = __builtin_shufflevector(a, c, 0, 1, 4, 5);
      v[1] = __builtin_shufflevector(a, c, 2, 3, 6, 7);
      v[2] = __builtin_shufflevector(b, e, 0, 1, 4, 5);
      v[3] = __builtin_shufflevector(b, e, 2, 3, 6, 7);
    }
    // rows[k][j] becomes base[j * stride + k]. Reads exactly n hands per row.
    static inline void interleave(const float* const* rows, float* base, int n, int stride) {
      int j = 0;
      for (; j + 4 <= n; j += 4) {
        Quad v[4];
        for (int k = 0; k < 4; ++k) v[k] = get4(rows[k] + j);
        transpose4(v);
        for (int k = 0; k < 4; ++k) put4(base + (j + k) * stride, v[k]);
      }
      for (; j < n; ++j)
        for (int k = 0; k < 4; ++k) base[j * stride + k] = rows[k][j];
    }
    // base[i * stride + k] becomes rows[k][i] for the first `used` rows.
    // Writes exactly n hands per row.
    static inline void separate(const float* base, int stride, float* const* rows, int used,
                                int n) {
      int i = 0;
      for (; i + 4 <= n; i += 4) {
        Quad v[4];
        for (int k = 0; k < 4; ++k) v[k] = get4(base + (i + k) * stride);
        transpose4(v);
        for (int k = 0; k < used; ++k) put4(rows[k] + i, v[k]);
      }
      for (; i < n; ++i)
        for (int k = 0; k < used; ++k) rows[k][i] = base[i * stride + k];
    }
    // S quads of showdowns and F quads of folds. Kept out of line: the walk
    // that calls this is recursive and must not carry the tables below in
    // every frame. `scratch` holds (other + 1) * 4 * (S + F) floats of
    // records, then count * 4 * (S + F) floats of results.
    template <int S, int F>
    __attribute__((noinline)) void sweep(const Deal& d, int p, float* scratch) {
      constexpr int quads = S + F, size = 4 * quads;
      const int count = d.n[p], other = d.n[1 - p];
      const Row *me = d.rows[p], *you = d.rows[1 - p];
      float* packed = scratch;
      float* shown = packed + (other + 1) * size;
      float* folded = shown + count * 4 * S;
      for (int q = 0; q < S; ++q) interleave(in + 4 * q, packed + 4 * q, other, size);
      for (int q = 0; q < F; ++q)
        interleave(in + most + 4 * q, packed + 4 * (S + q), other, size);
      // A hand the opponent cannot hold has `other` as its twin.
      for (int k = 0; k < size; ++k) packed[other * size + k] = 0.f;
      // Strictly weaker opponent hands. Only the showdown lanes are kept.
      Quad blocked[52][S]{}, total[S]{};
      int j = 0;
      for (int i = 0; i < count; ++i) {
        const Row x = me[i];
        for (; j < x.lo; ++j) {
          const float* record = packed + j * size;
          Quad *a = blocked[you[j].a], *b = blocked[you[j].b];
          for (int q = 0; q < S; ++q) {
            const Quad v = get4(record + 4 * q);
            total[q] += v;
            a[q] += v;
            b[q] += v;
          }
        }
        const Quad *a = blocked[x.a], *b = blocked[x.b];
        for (int q = 0; q < S; ++q) put4(shown + (i * S + q) * 4, total[q] - a[q] - b[q]);
      }
      // Strictly stronger opponent hands, from the top. The fold lanes
      // keep accumulating to the bottom for the total compatible mass.
      Quad above[52][quads]{}, mass[quads]{};
      j = other;
      for (int i = count; i-- > 0;) {
        const Row x = me[i];
        while (j > x.hi) {
          --j;
          const float* record = packed + j * size;
          Quad *a = above[you[j].a], *b = above[you[j].b];
          for (int q = 0; q < quads; ++q) {
            const Quad v = get4(record + 4 * q);
            mass[q] += v;
            a[q] += v;
            b[q] += v;
          }
        }
        const Quad *a = above[x.a], *b = above[x.b];
        for (int q = 0; q < S; ++q) {
          float* at = shown + (i * S + q) * 4;
          put4(at, (get4(at) - (mass[q] - a[q] - b[q])) * get4(payoff + 4 * q));
        }
      }
      if constexpr (F > 0) {
        while (j > 0) {
          --j;
          const float* record = packed + j * size;
          Quad *a = above[you[j].a], *b = above[you[j].b];
          for (int q = S; q < quads; ++q) {
            const Quad v = get4(record + 4 * q);
            mass[q] += v;
            a[q] += v;
            b[q] += v;
          }
        }
        for (int i = 0; i < count; ++i) {
          const Row x = me[i];
          const Quad *a = above[x.a], *b = above[x.b];
          const float* twin = packed + x.twin * size;
          for (int q = 0; q < F; ++q) {
            const Quad v = mass[S + q] - a[S + q] - b[S + q];
            put4(folded + (i * F + q) * 4,
                 (v + get4(twin + 4 * (S + q))) * get4(payoff + most + 4 * q));
          }
        }
      }
      for (int q = 0; q < S; ++q)
        separate(shown + 4 * q, 4 * S, out + 4 * q, std::min(4, shows - 4 * q), count);
      for (int q = 0; q < F; ++q)
        separate(folded + 4 * q, 4 * F, out + most + 4 * q, std::min(4, folds - 4 * q), count);
    }
    template <int S>
    void folding(const Deal& d, int p, float* scratch) {
      switch ((folds + 3) / 4) {
        case 0: return sweep<S, 0>(d, p, scratch);
        case 1: return sweep<S, 1>(d, p, scratch);
        case 2: return sweep<S, 2>(d, p, scratch);
        case 3: return sweep<S, 3>(d, p, scratch);
        default: return sweep<S, 4>(d, p, scratch);
      }
    }
    // Every terminal gathered so far. Unused lanes of a quad read a
    // gathered row again and are never written back. A batch can hold
    // folds and no showdown, when the opponent reaches none of them.
    void run(const Deal& d, int p, float* scratch) {
      if (!shows && !folds) return;
      const float* any = shows ? in[0] : in[most];
      for (int i = shows; i < most; ++i) in[i] = any;
      for (int i = folds; i < most; ++i) in[most + i] = any;
      switch ((shows + 3) / 4) {
        case 0:
        case 1: return folding<1>(d, p, scratch);
        case 2: return folding<2>(d, p, scratch);
        case 3: return folding<3>(d, p, scratch);
        default: return folding<4>(d, p, scratch);
      }
    }
#endif
#ifndef RIFFLE_WIDE_BATCH
    template <int N>
    void evaluate(const Deal& d, int p, float* scratch) {
      using Word =
          std::conditional_t<N == 2, float __attribute__((vector_size(16))),
                             std::conditional_t<N == 4, float __attribute__((vector_size(32))),
                                                float __attribute__((vector_size(64)))>>;
      int count = d.n[p], other = d.n[1 - p];
      auto* me = d.rows[p];
      auto* you = d.rows[1 - p];
      for (int i = shows; i < N; ++i) in[i] = in[0];
      for (int i = folds; i < N; ++i) in[8 + i] = in[0];
#if defined(__AVX2__)
      if constexpr (N == 8) return packed8(d, p, scratch);
#endif
      Word blocked[52]{}, total{};
      const float *a = in[0], *b = in[1], *c = in[2], *e = in[3];
      const float *f = in[8], *g = in[9], *h = in[10], *l = in[11];
      auto read = [&](int i) -> Word {
        if constexpr (N == 2)
          return Word{a[i], b[i], f[i], g[i]};
        else if constexpr (N == 4)
          return Word{a[i], b[i], c[i], e[i], f[i], g[i], h[i], l[i]};
        else
          return Word{a[i], b[i], c[i], e[i], in[4][i],  in[5][i],  in[6][i],  in[7][i],
                      f[i], g[i], h[i], l[i], in[12][i], in[13][i], in[14][i], in[15][i]};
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
            out[8 + k][i] = (v[N + k] + (x.twin == other ? 0 : in[8 + k][x.twin])) * payoff[8 + k];
      }
    }
#endif
  };
  // The forecast is only consumed through regret matching. Store its
  // normalized form directly and reuse it for both traversing players.
  static inline Pack invMass(Pack mass) { return 1.f / (mass > 1e-35f ? mass : Pack{} + 1.f); }
  // River averages are unconditional realization masses. Their sum at
  // an information set is the corresponding incoming realization mass.
  // After training, restore the omitted final action in retired regret space.
  void restore(Deal& d, const Play& n, const float* x, const float* y, float* mem) {
    if (n.actor == -1) {
      for (auto& ptr : d.next) {
        Deal& k = *ptr;
        for (int i = 0; i < k.n[0]; ++i) mem[i] = x[k.copies[0].parent[0][i]];
        for (int i = 0; i < k.n[1]; ++i) mem[width + i] = y[k.copies[0].parent[1][i]];
        if (k.n[0] && k.n[1]) restore(k, n.children.front(), mem, mem + width, mem + width * 2);
      }
    } else if (n.actor >= 0) {
      const int u = n.actor, a = n.children.size(), w = d.w[u];
      if (a == 1) return restore(d, n.children.front(), x, y, mem);
      if (d.packed && rules.half) return restoreHalf(d, n, x, y, mem);
      float* r = d.state[u].data() + n.offset * w;
      // Move the first a-1 columns back one to expose a contiguous
      // a-column view. The normalized forecast is dead at this point.
      float* s = d.packed ? r + (a - 1) * w : r + 2 * a * w;
      if (d.packed) {
        for (int i = 0; i < d.n[u]; ++i) {
          float left = u ? y[i] : x[i];
          for (int j = 0; j < a - 1; ++j) {
            float v = s[(j + 1) * w + i];
            left -= v;
            s[j * w + i] = v;
          }
          s[(a - 1) * w + i] = std::max(0.f, left);
        }
      }
      for (int j = 0; j < a; ++j)
        if (n.children[j].actor >= -1)
          restore(d, n.children[j], u ? x : s + j * w, u ? s + j * w : y, mem);
    }
  }
  // As restore, for half storage. The averages cannot be completed in
  // place, so the normalized average replaces the current policy, which is
  // dead at this point, in the same cumulative form.
  void restoreHalf(Deal& d, const Play& n, const float* x, const float* y, float* mem) {
    const int u = n.actor, a = n.children.size(), w = d.w[u];
    const U16* q = block(d, n, u);
    float scale[2];
    __builtin_memcpy(scale, q, sizeof(scale));
    q += header + a * w;
    U16* code = d.mix[u].data() + n.policy * w;
    for (int i = 0; i < w; ++i) {
      float left = i < d.n[u] ? (u ? y[i] : x[i]) : 0, mass = 0;
      for (int j = 0; j < a - 1; ++j) {
        const float v = q[j * w + i] * scale[1];
        left -= v;
        mem[j * w + i] = v;
        mass += v;
      }
      mem[(a - 1) * w + i] = std::max(0.f, left);
      mass += std::max(0.f, left);
      float sum = 0;
      for (int j = 0; j < a - 1; ++j) {
        sum += mass > 1e-35f ? mem[j * w + i] / mass : 1.f / a;
        code[j * w + i] = U16(std::min(sum, 1.f) * 65535.f + .5f);
      }
    }
    for (int j = 0; j < a; ++j)
      if (n.children[j].actor >= -1)
        restore(d, n.children[j], u ? x : mem + j * w, u ? mem + j * w : y, mem + a * w);
  }
  double avgMass = 0;
  void finalize() {
    if (!rules.compact) return;
    vector<float> x(width), y(width);
    for (int i = 0; i < width; ++i) {
      x[i] = weights[0][i] * avgMass;
      y[i] = weights[1][i] * avgMass;
    }
    restore(deal, root, x.data(), y.data(), pool[0].data());
  }

  // Store the current policy as a monotone integer CDF. Adjacent
  // differences always form a distribution, including after rounding.
  using Small = U16 __attribute__((vector_size(lanes * 2)));
  static inline Pack read16(const U16* p) {
    Small tmp;
    __builtin_memcpy(&tmp, p, sizeof(tmp));
    return __builtin_convertvector(tmp, Pack) * (1.f / 65535);
  }
  static inline void write16(U16* p, Pack x) {
    const auto q = x > 1.f ? Pack{} + 1.f : nonnegative(x);
    Small tmp = __builtin_convertvector(q * 65535.f + .5f, Small);
    __builtin_memcpy(p, &tmp, sizeof(tmp));
  }
  static inline void expand(const U16* q, float* out, int a, int w) {
    for (int i = 0; i < w; i += lanes) {
      Pack last{};
      for (int j = 0; j < a - 1; ++j) {
        auto v = read16(q + j * w + i);
        put(out + j * w + i, v - last);
        last = v;
      }
      put(out + (a - 1) * w + i, 1.f - last);
    }
  }

  // Half storage keeps a decision's regrets and averages as integers of one
  // scale each, the largest magnitude over its hands and actions. A decision
  // is opened into floats, updated by the same code as the other modes, and
  // closed again. Closing rounds down after adding an offset in [0, 1) that
  // walks through the unit interval from update to update, so a part smaller
  // than one unit survives on average. Rounding to nearest would drop it at
  // every update: an average that should decay would stop, and a small
  // steady gain would never register.
  using Int = int __attribute__((vector_size(lanes * 4)));
  using Short = short __attribute__((vector_size(lanes * 2)));
  float* unpack(Deal& d, const Play& n, int p) {
    const int a = n.children.size(), w = d.w[p], r = a * w, all = (2 * a - 1) * w;
    const U16* q = block(d, n, p);
    float scale[2];
    __builtin_memcpy(scale, q, sizeof(scale));
    q += header;
    const float up = scale[0], sum = scale[1];
    float* x = opened[worker()].data();
    for (int i = 0; i < r; i += lanes) put(x + i, signed16(q + i) * up);
    for (int i = r; i < all; i += lanes) put(x + i, unsigned16(q + i) * sum);
    return x;
  }
  // Regrets are rounded down as signed integers and averages as unsigned
  // ones. Each span leaves room for the offset and for the spacing of floats
  // near its top.
  static constexpr float regretSpan = 32766, averageSpan = 65534;
  static inline void putSigned(U16* q, Pack v) {
#if defined(__ARM_NEON)
    const Int whole = (Int)vcvtmq_s32_f32((float32x4_t)v);
#else
    // Truncation of a positive number, moved back.
    const Int whole = __builtin_convertvector(v + 32768.f, Int) - 32768;
#endif
    const Small s = __builtin_convertvector(whole, Small);
    __builtin_memcpy(q, &s, sizeof(s));
  }
  static inline void putUnsigned(U16* q, Pack v) {
    const Small s = __builtin_convertvector(__builtin_convertvector(v, Int), Small);
    __builtin_memcpy(q, &s, sizeof(s));
  }
  static inline float unit(float most, float span, float& inverse) {
    const bool some = most > 1e-30f;
    inverse = some ? span / most : 0;
    return some ? most / span : 0;
  }
  void pack(Deal& d, const Play& n, int p, float* x) {
    const int a = n.children.size(), w = d.w[p];
    U16* q = block(d, n, p);
    float most[2]{};
    for (int j = 0; j < 2 * a - 1; ++j) {
      clearPadding(x + j * w, d.n[p], w);
      Pack v{};
      for (int i = 0; i < w; i += lanes) v = larger(v, size(get(x + j * w + i)));
      most[j >= a] = std::max(most[j >= a], highest(v));
    }
    float inv[2];
    const float scale[2] = {unit(most[0], regretSpan, inv[0]), unit(most[1], averageSpan, inv[1])};
    __builtin_memcpy(q, scale, sizeof(scale));
    q += header;
    for (int j = 0; j < 2 * a - 1; ++j) {
      const float* offset = dither.data() + lanes * (j % 8);
      for (int i = 0; i < w; i += lanes) {
        const Pack v = get(x + j * w + i) * inv[j >= a] + get(offset + i);
        if (j < a)
          putSigned(q + j * w + i, v);
        else
          putUnsigned(q + j * w + i, v);
      }
    }
  }
  // Rows are padded to whole vectors and the kernels leave stale values
  // there. They must not reach a scale, which every hand shares.
  static inline void clearPadding(float* x, int n, int w) {
    for (int i = n; i < w; ++i) x[i] = 0;
  }
  static inline Pack signed16(const U16* p) {
    Short v;
    __builtin_memcpy(&v, p, sizeof(v));
    return __builtin_convertvector(v, Pack);
  }
  static inline Pack unsigned16(const U16* p) {
    Small v;
    __builtin_memcpy(&v, p, sizeof(v));
    return __builtin_convertvector(v, Pack);
  }
#if defined(__ARM_NEON)
  static inline Pack larger(Pack x, Pack y) { return (Pack)vmaxq_f32((float32x4_t)x, (float32x4_t)y); }
  static inline Pack size(Pack x) { return (Pack)vabsq_f32((float32x4_t)x); }
#else
  static inline Pack larger(Pack x, Pack y) { return x > y ? x : y; }
  static inline Pack size(Pack x) { return x > 0.f ? x : -x; }
#endif
  static inline float highest(Pack x) {
    float most = 0;
    for (int k = 0; k < lanes; ++k) most = std::max(most, x[k]);
    return most;
  }
  // updatePair for half storage: the same arithmetic in the same order, with
  // the opening and the search for both scales in the one pass.
  void updateSmallPair(Deal& d, const Play& n, int p, const float* own, float* out,
                       const float* values, const float* mix, U16* code) {
    const int w = d.w[p];
    U16* const head = block(d, n, p);
    U16* q = head + header;
    float scale[2];
    __builtin_memcpy(scale, head, sizeof(scale));
    const float up = scale[0], sum = scale[1];
    float* open = opened[worker()].data();
    Pack most{}, most2{};
    // Every hand of a full vector is live; the rest is scanned below.
    const int full = d.n[p] / lanes * lanes;
    for (int i = 0; i < w; i += lanes) {
      Pack x = mix ? get(mix + i) : read16(code + i), y = mix ? get(mix + w + i) : 1.f - x;
      Pack u = get(values + i), v = get(values + w + i);
      Pack result = x * u + y * v;
      put(out + i, result);
      Pack dx = u - result, dy = v - result;
      Pack a = signed16(q + i) * up + dx, b = signed16(q + w + i) * up + dy;
      a *= a > 0.f ? Pack{} + pos : Pack{} + neg;
      b *= b > 0.f ? Pack{} + pos : Pack{} + neg;
      if (i < full) most = larger(most, larger(size(a), size(b)));
      put(open + i, a);
      put(open + w + i, b);
      Pack f = nonnegative(a + predict * dx), g = nonnegative(b + predict * dy);
      Pack total = f + g;
      write16(code + i, total > 1e-35f ? f * invMass(total) : Pack{} + .5f);
      const Pack s = avg * (unsigned16(q + 2 * w + i) * sum + get(own + i) * x);
      if (i < full) most2 = larger(most2, s);
      put(open + 2 * w + i, s);
    }
    for (int j = 0; j < 3; ++j) clearPadding(open + j * w, d.n[p], w);
    float regret = highest(most), average = highest(most2);
    for (int i = full; i < d.n[p]; ++i) {
      regret = std::max({regret, std::fabs(open[i]), std::fabs(open[w + i])});
      average = std::max(average, open[2 * w + i]);
    }
    float inv, inv2;
    scale[0] = unit(regret, regretSpan, inv);
    scale[1] = unit(average, averageSpan, inv2);
    __builtin_memcpy(head, scale, sizeof(scale));
    const float* offset = dither.data();
    for (int i = 0; i < w; i += lanes) {
      putSigned(q + i, get(open + i) * inv + get(offset + i));
      putSigned(q + w + i, get(open + w + i) * inv + get(offset + lanes + i));
      putUnsigned(q + 2 * w + i, get(open + 2 * w + i) * inv2 + get(offset + 2 * lanes + i));
    }
  }
  void offsets() {
    for (size_t i = 0; i < dither.size(); ++i) {
      const double x = t * 0.6180339887498949 + i * 0.7548776662466927;
      dither[i] = std::min(float(x - std::floor(x)), .99f);
    }
  }

  inline void updatePair(int w, const float* own, float* out, const float* values, float* r,
                         const float* mix, U16* code = nullptr) {
    auto* src = r + 2 * w;
    auto* sums = code ? src : r + 4 * w;
    for (int i = 0; i < w; i += lanes) {
      Pack x = mix ? get(mix + i) : read16(code + i), y = mix ? get(mix + w + i) : 1.f - x;
      Pack u = get(values + i), v = get(values + w + i);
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
      Pack next = sum > 1e-35f ? f * inv : Pack{} + .5f;
      if (code)
        write16(code + i, next);
      else {
        put(src + i, next);
        put(src + w + i, sum > 1e-35f ? g * inv : Pack{} + .5f);
        put(sums + w + i, avg * (get(sums + w + i) + get(own + i) * y));
      }
      put(sums + i, avg * (get(sums + i) + get(own + i) * x));
    }
  }
#ifndef RIFFLE_WIDE_BATCH
  // A last bet with a fold/call response has exactly two showdowns.
  // Build all three terminal reaches directly in a single pass.
  inline void lastBet(Deal& d, const Play& n, int p, const float* own, const float* reach,
                      float* out, float* mem) {
    int u = n.actor;
    int w = d.w[p], v = d.w[1 - p];
    auto& respond = n.children[1];
    const bool half = d.packed && rules.half;
    auto* first = half ? nullptr : d.state[u].data() + n.offset * d.w[u];
    auto* second = half ? nullptr : d.state[1 - u].data() + respond.offset * d.w[1 - u];
    auto* policy = half ? nullptr : (u == p ? second : first) + 2 * v;
    auto* theirs =
        d.packed ? d.mix[1 - p].data() + (p == u ? respond.policy : n.policy) * v : nullptr;
    auto* ours = d.packed ? d.mix[p].data() + (p == u ? n.policy : respond.policy) * w : nullptr;
    auto* hero = u == p ? first : second;
    auto* x = mem;
    auto* y = x + v;
    auto* z = y + v;
    auto* values = z + w;
    auto* scratch = values + 2 * w;
    for (int i = 0; i < v; i += lanes) {
      Pack fst = theirs ? read16(theirs + i) : get(policy + i);
      put(x + i, get(reach + i) * fst);
      put(y + i, get(reach + i) * (theirs ? 1.f - fst : get(policy + v + i)));
    }
    Batch b;
    b.shows = 2;
    b.folds = 1;
    b.in[0] = u == p ? reach : x;
    b.in[1] = y;
    b.in[8] = u == p ? x : y;
    b.payoff[0] = respond.children[0].amount;
    b.payoff[1] = respond.children[1].amount;
    b.payoff[8] = u == p ? b.payoff[0] : -b.payoff[0];
    b.out[0] = u == p ? values : z;
    b.out[1] = values + w;
    b.out[8] = u == p ? z : values;
    b.evaluate<2>(d, p, scratch);
    if (u == p)
      for (int i = 0; i < w; i += lanes) put(values + w + i, get(values + w + i) + get(z + i));
    const Play& acting = u == p ? n : respond;
    if (half)
      updateSmallPair(d, acting, p, own, out, values, nullptr, ours);
    else
      updatePair(w, own, out, values, hero, ours ? nullptr : hero + 2 * w, ours);
    if (u != p)
      for (int i = 0; i < w; i += lanes) put(out + i, get(out + i) + get(z + i));
  }
#endif
  enum Mode { Train, Value, Best, Gather, Replay };
  // Capture the two incoming ranges on each non-forced first-street
  // transition. History subtrees own disjoint columns in each board.
  // A worker can run every history on one card without a shared accumulator.
  struct Transition {
    const Play* next = nullptr;
    vector<float> own, other, byCard;
#ifdef RIFFLE_WIDE_BATCH
    // The per-card results reduced to one vector for the first street.
    vector<float> sum;
#endif
  };
  struct Queue {
    vector<Transition> jobs;
    size_t cursor = 0;
  };
  Queue top;
  vector<Queue> inner;
  // Seat one must see seat zero's newly updated strategy even in the
  // opening pass, except where the configured balanced prior is held.
  bool useForecast(const Deal& d, int seat, int actor) const {
    return t > 1 || (seat == 1 && actor == 0 && !(balanced && d.street == rules.initial));
  }
  float initialMix(const Deal& d, const Play& n, int j) const {
    const int a = n.children.size();
    if (!balanced || d.street != rules.initial) return 1.f / a;
    bool facing = n.children.front().actor <= -3;
    float first = facing ? .35f : .5f;
    float second = facing ? .65f - (a > 2 ? .2f : 0) : .5f / (a - 1);
    return j == 0 ? first : j == 1 ? second : (1 - first - second) / (a - 2);
  }
  void collect(Queue& q, Deal& d, const Play& n, int p, const float* own, const float* other,
               float* mem) {
    if (n.actor < 0) {
      if (n.actor == -1 && !n.forced) {
        Transition& j = q.jobs[q.cursor++];
        j.next = &n.children.front();
        std::copy_n(own, d.n[p], j.own.data());
        std::copy_n(other, d.n[1 - p], j.other.data());
      }
      return;
    }
    int a = n.children.size(), u = n.actor, w = d.w[u];
    if (a == 1) return collect(q, d, n.children[0], p, own, other, mem);
    const float* mix = d.state[u].data() + (n.offset + a) * w;
    for (int j = 0; j < a; ++j) {
      auto& child = n.children[j];
      if (child.actor < -1) continue;
      const float* before = u == p ? own : other;
      if (useForecast(d, p, u)) {
        for (int i = 0; i < w; i += lanes) put(mem + i, get(before + i) * get(mix + j * w + i));
      } else {
        const float x = initialMix(d, n, j);
        for (int i = 0; i < w; i += lanes) put(mem + i, get(before + i) * x);
      }
      collect(q, d, child, p, u == p ? mem : own, u == p ? other : mem, mem + w);
    }
  }
  template <Mode mode>
  inline void branch(Deal& b, const Play& n, int p, const float* own, const float* reach,
                     float* out, float* mem) {
    if (!b.n[p] || !b.n[1 - p]) {
      std::fill_n(out, b.n[p], 0.f);
      return;
    }
    auto& maps = b.copies.front().parent;
    if constexpr (mode == Train)
      for (int i = 0; i < b.n[p]; ++i) mem[i] = own[maps[p][i]];
    for (int i = 0; i < b.n[1 - p]; ++i) mem[width + i] = reach[maps[1 - p][i]];
    walk<mode>(b, n, p, mem, mem + width, out, mem + 2 * width);
  }
#ifdef RIFFLE_WIDE_BATCH
  // Group betting histories on a common river, as many as one batch of
  // terminals and the worker's scratch hold. During the gather pass all
  // state is read-only. Every decision updates exactly once in the second
  // pass after its terminal vectors have been resolved.
  void rivers(Queue& q, Deal& d, int p, int card, float* mem) {
    if (!d.n[0] || !d.n[1]) return;
    auto& maps = d.copies.front().parent;
    for (size_t start = 0; start < q.jobs.size();) {
      size_t end = start;
      unsigned count = 0, slots = 0;
      while (end < q.jobs.size()) {
        auto* n = q.jobs[end].next;
        if (count + n->shows > Batch::most || slots + 3 + n->space + Rules::reserve > rules.scratch)
          break;
        slots += 3 + n->space;
        count += n->shows;
        ++end;
      }
      auto deliver = [&](Transition& j, const float* out) {
        if (card >= 0)
          std::copy_n(out, d.n[p], j.byCard.data() + card * width);
        else
          for (auto& cp : d.copies) {
            const auto* back = cp.parent[p].data();
            for (int i = 0; i < d.n[p]; ++i) j.byCard[back[i]] += out[i];
          }
      };
      // A history with more showdowns than one batch splits further down.
      if (end == start) {
        auto& j = q.jobs[start++];
        branch<Train>(d, *j.next, p, j.own.data(), j.other.data(), mem, mem + width);
        deliver(j, mem);
        continue;
      }
      Batch b;
      float* cur = mem;
      for (size_t k = start; k < end; ++k) {
        auto& j = q.jobs[k];
        for (int i = 0; i < d.n[p]; ++i) cur[i] = j.own[maps[p][i]];
        for (int i = 0; i < d.n[1 - p]; ++i) cur[width + i] = j.other[maps[1 - p][i]];
        walk<Gather>(d, *j.next, p, cur, cur + width, cur + 2 * width, cur + 3 * width, &b);
        cur += (3 + j.next->space) * width;
      }
      b.run(d, p, cur);
      cur = mem;
      for (size_t k = start; k < end; ++k) {
        auto& j = q.jobs[k];
        walk<Replay>(d, *j.next, p, cur, cur + width, cur + 2 * width, cur + 3 * width, &b);
        deliver(j, cur + 2 * width);
        cur += (3 + j.next->space) * width;
      }
      start = end;
    }
  }
#else
  // Group compatible betting histories on a common river. During the
  // gather pass all state is read-only. Every decision updates exactly
  // once in the second pass after its terminal vectors have been resolved.
  void rivers(Queue& q, Deal& d, int p, int card, float* mem) {
    if (!d.n[0] || !d.n[1]) return;
#if defined(__AVX512F__)
    constexpr int capacity = 8;
#else
    constexpr int capacity = 4;
#endif
    auto& maps = d.copies.front().parent;
    for (size_t start = 0; start < q.jobs.size();) {
      size_t end = start;
      unsigned count = 0, slots = 0;
      while (end < q.jobs.size()) {
        auto* n = q.jobs[end].next;
        if (count + n->shows > capacity || slots + 3 + n->space + 24 > rules.scratch) break;
        slots += 3 + n->space;
        count += n->shows;
        ++end;
      }
      auto deliver = [&](Transition& j, const float* out) {
        if (card >= 0)
          std::copy_n(out, d.n[p], j.byCard.data() + card * width);
        else
          for (auto& cp : d.copies) {
            const auto* back = cp.parent[p].data();
            for (int i = 0; i < d.n[p]; ++i) j.byCard[back[i]] += out[i];
          }
      };
      if (end == start || (end == start + 1 && count <= 4)) {
        auto& j = q.jobs[start++];
        branch<Train>(d, *j.next, p, j.own.data(), j.other.data(), mem, mem + width);
        deliver(j, mem);
        continue;
      }
      Batch b;
      float* cur = mem;
      for (size_t k = start; k < end; ++k) {
        auto& j = q.jobs[k];
        for (int i = 0; i < d.n[p]; ++i) cur[i] = j.own[maps[p][i]];
        for (int i = 0; i < d.n[1 - p]; ++i) cur[width + i] = j.other[maps[1 - p][i]];
        walk<Gather>(d, *j.next, p, cur, cur + width, cur + 2 * width, cur + 3 * width, &b);
        cur += (3 + j.next->space) * width;
      }
      if (b.shows <= 4)
        b.evaluate<4>(d, p, cur);
      else
        b.evaluate<8>(d, p, cur);
      cur = mem;
      for (size_t k = start; k < end; ++k) {
        auto& j = q.jobs[k];
        walk<Replay>(d, *j.next, p, cur, cur + width, cur + 2 * width, cur + 3 * width, &b);
        deliver(j, cur + 2 * width);
        cur += (3 + j.next->space) * width;
      }
      start = end;
    }
  }
#endif
  static int worker() {
#ifdef _OPENMP
    return omp_get_thread_num();
#else
    return 0;
#endif
  }
  void distribute(int p) {
    top.cursor = 0;
    collect(top, deal, root, p, weights[p].data(), weights[1 - p].data(), pool[0].data());
    require(top.cursor == top.jobs.size(), "Native transition plan mismatch");
    top.cursor = 0;
    const int count = deal.next.size();
#ifdef _OPENMP
#pragma omp parallel for schedule(dynamic, 1) num_threads(threads) if (threads > 1)
#endif
    for (int k = 0; k < count; ++k) {
      int id = worker();
      auto* scratch = pool[id + (threads > 1)].data();
      Deal& d = *deal.next[k];
      // Keep the opening iteration's original per-history fold reductions.
      // Coalescing histories here reverses the sum order for some menus.
      // A tiny change to the initial regret can change all later updates.
      if (t > 1 && d.street == 2) {
        rivers(top, d, p, k, scratch);
        continue;
      }
      if (t > 1 && !inner.empty() && d.n[p] && d.n[1 - p]) {
        Queue& q = inner[id];
        q.cursor = 0;
        const auto& map = d.copies.front().parent;
        for (auto& j : top.jobs) {
          for (int i = 0; i < d.n[p]; ++i) scratch[i] = j.own[map[p][i]];
          for (int i = 0; i < d.n[1 - p]; ++i) scratch[width + i] = j.other[map[1 - p][i]];
          collect(q, d, *j.next, p, scratch, scratch + width, scratch + width * 2);
        }
        q.cursor = 0;
        for (auto& j : q.jobs) std::fill_n(j.byCard.data(), d.n[p], 0.f);
        for (auto& b : d.next) rivers(q, *b, p, -1, scratch);
      }
      for (auto& j : top.jobs)
        branch<Train>(d, *j.next, p, j.own.data(), j.other.data(), j.byCard.data() + k * width,
                      scratch);
    }
#ifdef RIFFLE_WIDE_BATCH
    // One history per worker. Each hand still receives its cards in deal
    // order, so the sums are the ones a single thread would form.
    const int histories = top.jobs.size();
#ifdef _OPENMP
#pragma omp parallel for schedule(dynamic, 1) num_threads(threads) if (threads > 1)
#endif
    for (int k = 0; k < histories; ++k) reduce(top.jobs[k], p);
#endif
  }
#ifdef RIFFLE_WIDE_BATCH
  void reduce(Transition& j, int p) {
    float* out = j.sum.data();
    std::fill_n(out, deal.n[p], 0.f);
    int k = 0;
    for (auto& ptr : deal.next) {
      auto& b = *ptr;
      const float* values = j.byCard.data() + k * width;
      ++k;
      for (auto& cp : b.copies) {
        auto* idx = cp.parent[p].data();
        for (int i = 0; i < b.n[p]; ++i) out[idx[i]] += values[i];
      }
    }
    for (int i = 0; i < deal.n[p]; ++i) out[i] *= 1.f / (45 - deal.street);
  }
#endif
  template <Mode mode>
  void chance(Deal& d, const Play& n, int p, const float* own, const float* reach, float* out,
              float* mem) {
#ifdef RIFFLE_WIDE_BATCH
    if (mode == Train && d.street == rules.initial && !top.jobs.empty()) {
      std::copy_n(top.jobs[top.cursor++].sum.data(), d.n[p], out);
      return;
    }
#endif
    std::fill_n(out, d.n[p], 0.f);
    if (mode == Train && t > 1 && d.street != rules.initial && !inner.empty()) {
      auto& q = inner[worker()];
      const auto* src = q.jobs[q.cursor++].byCard.data();
      for (int i = 0; i < d.n[p]; ++i) out[i] = src[i] * (1.f / 44);
      return;
    }
    const bool staged = mode == Train && d.street == rules.initial && !top.jobs.empty();
    const float* cached = staged ? top.jobs[top.cursor++].byCard.data() : nullptr;
    int k = 0;
    // Ordered reduction makes the floating point result independent
    // of the order in which workers finish.
    for (auto& ptr : d.next) {
      auto& b = *ptr;
      if (!cached) branch<mode>(b, n, p, own, reach, mem, mem + width);
      auto* values = cached ? cached + k * width : mem;
      ++k;
      for (auto& cp : b.copies) {
        auto* idx = cp.parent[p].data();
        for (int i = 0; i < b.n[p]; ++i) out[idx[i]] += values[i];
      }
    }
    for (int i = 0; i < d.n[p]; ++i) out[i] *= 1.f / (45 - d.street);
  }
  template <Mode mode>
  void walk(Deal& d, const Play& n, int p, const float* own, const float* reach, float* out,
            float* mem, Batch* work = nullptr) {
    if constexpr (mode == Train) {
#ifdef RIFFLE_WIDE_BATCH
      // The opening iteration keeps its batches of at most four showdowns:
      // its sums are ordered by them. Later ones gather a whole subtree.
      if (d.street == 2 && n.shows >= 2 && n.shows <= (t > 1 ? Batch::most : 4)) {
        Batch b;
        walk<Gather>(d, n, p, own, reach, out, mem, &b);
        b.run(d, p, mem + n.space * width);
        return walk<Replay>(d, n, p, own, reach, out, mem, &b);
      }
#else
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
#endif
    }
    constexpr bool training = (mode == Train || mode == Gather || mode == Replay);
    if (n.actor < 0) {
#ifdef RIFFLE_WIDE_BATCH
      if constexpr (mode == Gather) {
        if (n.actor <= -3 && n.rising)
          return fold(d, p, reach, out, n.actor == -3 - p ? -n.amount : n.amount);
        return work->add(d, n, p, reach, out);
      }
#else
      if constexpr (mode == Gather) return work->add(n, p, reach, out);
#endif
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
    const bool half = d.packed && rules.half;
    float* r = half ? nullptr : d.state[u].data() + n.offset * w;
    float* src = half ? nullptr : r + a * w;
    U16* code = d.packed ? d.mix[u].data() + n.policy * w : nullptr;
    float* sums = half ? nullptr : code ? (training ? src : r + (a - 1) * w) : r + 2 * a * w;
    float* mix = mem;
    float* child = mix + w * a;
    float* values = child + ((mode == Gather || mode == Replay) ? a : 1) * w;
    float* below = values + a * m;
    if (training && useForecast(d, p, u)) {
      if (code) {
        if (mode != Replay) expand(code, mix, a, w);
      } else
        mix = src;
    } else if (mode != Replay && (!mine || mode != Best)) {
      if (training && t == 1 && balanced && d.street == rules.initial) {
        for (int j = 0; j < a; ++j) std::fill_n(mix + j * w, w, initialMix(d, n, j));
      } else {
        if (training)
          std::fill_n(mix, w * a, 1.f / a);
        else if (half)
          expand(code, mix, a, w);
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
    const bool reopen = half && training && mine;
    if (training && mine && a == 2) {
      if (reopen) return updateSmallPair(d, n, p, own, out, values, mix, code);
      return updatePair(m, own, out, values, r, mix, code);
    }
    if (reopen) {
      r = unpack(d, n, p);
      src = sums = r + a * w;
    }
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
            if (!code || j + 1 < a)
              put(sums + k, avg * (get(sums + k) + get(own + i) * get(mix + k)));
            Pack next = nonnegative(v + predict * delta);
            put((code ? mix : src) + k, next);
            mass += next;
          }
        if (training) {
          const Pack inv = invMass(mass);
          Pack cumulative{};
          for (int j = 0; j < a - (code ? 1 : 0); ++j) {
            int k = j * m + i;
            auto v = mass > 1e-35f ? get((code ? mix : src) + k) * inv : Pack{} + 1.f / a;
            if (code) {
              cumulative += v;
              write16(code + k, cumulative);
            } else
              put(src + k, v);
          }
        }
      }
      put(out + i, result);
    }
    if (reopen) pack(d, n, p, r);
  }
  template <Mode mode>
  double traverse(int p) {
    if (mode == Train && !top.jobs.empty()) distribute(p);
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
    prepareBoards();
    matrices();
    int count = threads == 1 ? 1 : threads + 1;
    rules.scratch = std::max<size_t>(rules.scratch, 172);
    account(count * rules.scratch * width * sizeof(float));
    if (rules.transitions) {
      const size_t extra = rules.transitions * (2 + deal.next.size()) * width * sizeof(float);
      if (extra <= 64 * 1024 * 1024) {
        account(extra);
        top.jobs.resize(rules.transitions);
        for (auto& j : top.jobs) {
          j.own.resize(width);
          j.other.resize(width);
          j.byCard.resize(deal.next.size() * width);
#ifdef RIFFLE_WIDE_BATCH
          j.sum.resize(width);
#endif
        }
#ifdef RIFFLE_WIDE_BATCH
        account(rules.transitions * width * sizeof(float));
#endif
      }
    }
    if (!top.jobs.empty() && rules.initial == 0 && rules.rivers >= 2 && rules.rivers <= 32) {
      account(threads * rules.rivers * width * 3 * sizeof(float));
      inner.resize(threads);
      for (auto& q : inner) {
        q.jobs.resize(rules.rivers);
        for (auto& j : q.jobs) {
          j.own.resize(width);
          j.other.resize(width);
          j.byCard.resize(width);
        }
      }
    }
    if (rules.half) {
      const size_t columns = std::max<size_t>(2 * rules.widest, 1) * width;
      account((threads * columns + width + 8 * lanes) * sizeof(float));
      opened.assign(threads, vector<float>(columns));
      dither.resize(width + 8 * lanes);
    }
    pool.resize(count);
    for (auto& v : pool) v.resize(width * rules.scratch);
#ifdef RIFFLE_WIDE_BATCH
    orderFolds();
#endif
  }
#ifdef RIFFLE_WIDE_BATCH
  // River subtrees in the order the transition queues hold them.
  static void riverRoots(Play& n, unsigned street, vector<Play*>& found) {
    if (n.actor < 0) {
      if (n.actor == -1 && !n.forced) {
        Play& next = n.children.front();
        if (street == 1)
          found.push_back(&next);
        else
          riverRoots(next, street + 1, found);
      }
      return;
    }
    if (n.children.size() == 1) return riverRoots(n.children[0], street, found);
    for (auto& child : n.children)
      if (child.actor >= -1) riverRoots(child, street, found);
  }
  static void orderBelow(Play& n, bool batched) {
    if (n.actor < 0) return;
    batched = batched || (n.shows >= 2 && n.shows <= 4);
    for (auto& child : n.children) {
      if (child.actor <= -3)
        child.rising = !batched;
      else
        orderBelow(child, batched);
    }
  }
  // A fold's reach is summed over the opponent's hands in ascending order
  // when the fold is evaluated alone and in descending order inside a
  // batch, and the two sums can differ in the last bit. Batches used to
  // hold at most four showdowns: a subtree with two to four of them, or
  // consecutive queued histories with at most four between them. Wide
  // batches keep each fold's earlier order, so widening them changes no
  // result. This marks the folds that were evaluated alone.
  void orderFolds() {
    vector<Play*> found;
    riverRoots(root, rules.initial, found);
    vector<char> grouped(found.size(), 0);
    const bool queued = rules.initial == 1 ? !top.jobs.empty() : !inner.empty();
    if (queued) {
      require(found.size() == (rules.initial == 1 ? top.jobs.size() : inner[0].jobs.size()),
              "Native river plan mismatch");
      const size_t narrow = std::max<size_t>(rules.narrow, 172);
      for (size_t start = 0; start < found.size();) {
        size_t end = start;
        unsigned count = 0, slots = 0;
        while (end < found.size()) {
          const Play* n = found[end];
          if (count + n->shows > 4 || slots + 3 + n->space + 24 > narrow) break;
          slots += 3 + n->space;
          count += n->shows;
          ++end;
        }
        if (end <= start + 1) {
          ++start;
          continue;
        }
        for (size_t k = start; k < end; ++k) grouped[k] = 1;
        start = end;
      }
    }
    for (size_t k = 0; k < found.size(); ++k) orderBelow(*found[k], grouped[k]);
  }
#endif
  void step() {
    ++t;
    double power = std::pow(t, alpha);
    pos = power / (power + 1);
    neg = std::min(.95, t / (t + ramp));
    avg = std::pow(double(t) / (t + 1), gamma);
    avgMass = avg * (avgMass + 1);
    if (rules.half) offsets();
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
        vector<float> shares;
        const float* v;
        if (d->packed && rules.half) {
          const U16* code = d->mix[p].data() + n->policy * w + k;
          shares.resize(size_t(a) * w);
          for (int j = 0; j < a; ++j)
            shares[j * w] = (j + 1 < a ? code[j * w] : 65535) - (j ? code[(j - 1) * w] : 0);
          v = shares.data();
        } else
          v = d->state[p].data() + (n->offset + (d->packed ? a - 1 : 2 * a)) * w + k;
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
enum Storage { Float32, Compact, Compact16 };
int run(Storage storage = Compact, bool damped = false, size_t limitMiB = 2048) {
  auto start = Clock::now();
  auto ms = [&]() {
    return std::chrono::duration<double, std::milli>(Clock::now() - start).count();
  };
  Solver g;
  g.limit = limitMiB * 1024 * 1024;
  auto& r = g.rules;
  r.compact = storage != Float32;
  r.half = storage == Compact16;
  unsigned n = fresh::count(line(), 4);
  require(n >= 3, "Need flop or turn");
  r.initial = n - 3;
  fresh::Board b(line(), n);
  for (auto& hs : g.hands) hs = fresh::parseRange(line(), b);
  r.pot = fresh::count(line(), 10000000);
  r.stack = fresh::count(line(), 10000000);
  int steps = fresh::count(line(), 1000000);
  double budget = fresh::decimal(line());
  g.threads = fresh::count(line(), 256);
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
#else
  if (g.threads > 1) {
    omp_set_dynamic(0);
    int actual = 0;
#pragma omp parallel num_threads(g.threads)
    {
#pragma omp single
      actual = omp_get_num_threads();
    }
    require(actual == g.threads, "Requested OpenMP worker count unavailable");
  }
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
  // Retain the short-run forecast, then reduce it on long solves. Use
  // the initial coefficient each time so this is linear, not geometric.
  const float forecast = g.predict;
  do {
    if (damped) g.predict = forecast * (.5f + .5f * std::clamp((127 - g.t) / 64.f, 0.f, 1.f));
    g.step();
  } while (g.t < steps && (!budget || ms() < budget));
  double train = ms();
  g.finalize();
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
#ifdef __linux__
  // Linux carries ru_maxrss over from the process that started this one, so
  // a small solve would report its launcher's size. VmHWM is this process's
  // own high-water mark, in the same unit.
  if (std::FILE* status = std::fopen("/proc/self/status", "r")) {
    char line[256];
    while (std::fgets(line, sizeof(line), status))
      if (!std::strncmp(line, "VmHWM:", 6)) {
        const long own = std::strtol(line + 6, nullptr, 10);
        if (own > 0) peak = own;
        break;
      }
    std::fclose(status);
  }
#endif
  std::cout << std::setprecision(12) << "{\"iterations\":" << g.t << ",\"ev\":[" << half + ev << ','
            << half - ev << "],\"floorEV\":[" << half - br1 << ',' << half - br0
            << "],\"exploitability\":" << (br0 + br1) / 2 << ",\"setup\":" << setup
            << ",\"clock\":" << train << ",\"elapsed\":" << ms() << ",\"peakKiB\":" << peak
            << ",\"hands\":[" << g.hands[0].size() << ',' << g.hands[1].size() << "],\"boards\":["
            << g.boards[0] << ',' << g.boards[1] << ',' << g.boards[2] << "],\"decisions\":["
            << r.decisions[0] << ',' << r.decisions[1] << ',' << r.decisions[2]
            << "],\"sharedRunouts\":" << g.sharedRanks << ",\"storage\":\""
            << (r.half ? "compact16" : r.compact ? "compact" : "float32") << "\",\"strategyBytes\":" << g.strategyBytes
            << ",\"trackedBytes\":" << g.bytes << ",\"lanes\":" << g.lanes
            << ",\"threads\":" << g.threads << ",\"policies\":[";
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
