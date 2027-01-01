// Depth-limited solving with a learned value function. Research build, see valuenet.md.
//
//   valuenet class "As Kd 7h 2c"            (or a flop)
//   valuenet boards train|validation|test COUNT SEED [flop]
//   valuenet gen out=FILE [kind=river|turn] [split=train|validation|test] [seed=1] [first=0]
//            [count=1] [threads=1] [iterations=300] [hands=40-330] [spr=0.05-6.5]
//            [river=MENU] [turn=MENU] [holdout=board|flop]
//   valuenet features IN OUT [KEEP]
//   valuenet solve [dump=FILE] [label=ITERATIONS] [index=FIRST] [at=UPDATE,...] < request
//
// Any other invocation is the unmodified native solver: this file includes
// native.cpp whole and changes nothing in it. The exact solver is used here
// as a library, to label training situations and as the reference leaf.
//
// A situation is four public cards, both players' hands with their reach, a
// pot and the stack behind. Its label is every hand's counterfactual value
// at that point under one fixed betting menu for what follows. A network
// predicts the part of that value which a check-down does not explain.
#define main riffleNativeMain
#include "native.cpp"
#undef main

#include <cstdint>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <mutex>
#include <thread>

namespace {
namespace vn {
using std::string;
using std::vector;

constexpr int BINS = 10;
constexpr int FEATURES = 3 * BINS + 7;
// One row of a feature file: sample, player, hand, reach, compatible share,
// check-down value, two targets, the label's exploitability, the features.
constexpr int COLUMNS = 9 + FEATURES;
constexpr int POT = 1000;

string cardText(int c) { return string(1, "23456789TJQKA"[c / 4]) + "shdc"[c % 4]; }
string boardText(const int* cards, int n) {
  string s;
  for (int i = 0; i < n; ++i) s += (i ? " " : "") + cardText(cards[i]);
  return s;
}

// Fixed arithmetic only, so that a seed names the same situations on every
// machine and in scripts/valuenet-trees.py.
uint64_t mix64(uint64_t z) {
  z += 0x9e3779b97f4a7c15ull;
  z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ull;
  z = (z ^ (z >> 27)) * 0x94d049bb133111ebull;
  return z ^ (z >> 31);
}
struct Rng {
  uint64_t s[4];
  explicit Rng(uint64_t seed) {
    for (auto& x : s) x = seed = mix64(seed);
  }
  uint64_t next() {
    auto rotl = [](uint64_t x, int k) { return (x << k) | (x >> (64 - k)); };
    const uint64_t result = rotl(s[1] * 5, 7) * 9, t = s[1] << 17;
    s[2] ^= s[0];
    s[3] ^= s[1];
    s[1] ^= s[2];
    s[0] ^= s[3];
    s[2] ^= t;
    s[3] = rotl(s[3], 45);
    return result;
  }
  double uniform() { return double(next() >> 11) * (1.0 / 9007199254740992.0); }
  int below(int n) { return std::min(n - 1, int(uniform() * n)); }
};

// Boards that differ only in suit labels share a class from 0 to 19. Class 0
// is held out for validation and class 10 for test trees; training uses the
// other eighteen.
int boardClass(const int* board, int n) {
  int perm[4] = {0, 1, 2, 3};
  uint64_t best = ~0ull;
  do {
    int c[5];
    for (int i = 0; i < n; ++i) c[i] = board[i] / 4 * 4 + perm[board[i] % 4];
    std::sort(c, c + n);
    uint64_t key = 0;
    for (int i = 0; i < n; ++i) key = key * 53 + c[i] + 1;
    best = std::min(best, key);
  } while (std::next_permutation(perm, perm + 4));
  return int(mix64(best) % 20);
}
int splitOf(const string& name) {
  require(name == "train" || name == "validation" || name == "test", "Unknown split");
  return name == "train" ? 0 : name == "validation" ? 1 : 2;
}
bool inSplit(int split, int cls) {
  return split == 0 ? cls != 0 && cls != 10 : split == 1 ? cls == 0 : cls == 10;
}
// Four public cards. By default the four together decide the split. With
// `byFlop` the first three do, as a flop tree's board would: validation and
// test boards start with a held-out flop, and a training board contains no
// held-out flop among its four three-card subsets.
void drawBoard(Rng& rng, int split, int* board, bool byFlop = false) {
  for (;;) {
    for (int i = 0; i < 4;) {
      board[i] = rng.below(52);
      if (std::find(board, board + i, board[i]) == board + i) ++i;
    }
    if (!byFlop) {
      if (inSplit(split, boardClass(board, 4))) return;
    } else if (split != 0) {
      if (inSplit(split, boardClass(board, 3))) return;
    } else {
      bool clean = true;
      for (int skip = 0; skip < 4; ++skip) {
        int flop[3], k = 0;
        for (int i = 0; i < 4; ++i)
          if (i != skip) flop[k++] = board[i];
        const int cls = boardClass(flop, 3);
        clean = clean && cls != 0 && cls != 10;
      }
      if (clean) return;
    }
  }
}

// "0.5,1/0.5,1/0.75/1": out-of-position bets, in-position bets, raises, cap.
wide::Menu parseMenu(const string& text) {
  const auto parts = fresh::split(text, '/');
  require(parts.size() == 4, "Menu needs four fields separated by /");
  wide::Menu m;
  m.bets[0] = fresh::menu(parts[0]);
  m.bets[1] = fresh::menu(parts[1]);
  m.raises = fresh::menu(parts[2]);
  m.cap = fresh::count(parts[3], 32);
  return m;
}
bool sameMenu(const wide::Menu& a, const wide::Menu& b) {
  return a.bets[0] == b.bets[0] && a.bets[1] == b.bets[1] && a.raises == b.raises && a.cap == b.cap;
}
wide::Menu noBets() {
  wide::Menu m;
  m.cap = 0;
  return m;
}

struct Cards {
  unsigned char a, b;
};

// Showdown order of both players' hands on each of the 48 river cards.
struct RiverOrder {
  // Hand indices, weakest first, without hands that hold the river card.
  vector<U16> order[2];
  // For each entry: the opponent's entries that are strictly weaker, and
  // those that are weaker or tied.
  vector<U16> lo[2], hi[2];
};
struct Tables {
  int n[2]{};
  vector<Cards> cards[2];
  vector<int> twin[2];
  vector<RiverOrder> rivers;

  // Three public cards give the hand lists alone, four also the river orders.
  void build(const int* board, const vector<Cards>* hands, int count = 4) {
    bool dead[52]{};
    for (int i = 0; i < count; ++i) dead[board[i]] = true;
    for (int p = 0; p < 2; ++p) {
      cards[p] = hands[p];
      n[p] = int(hands[p].size());
      for (auto h : cards[p]) require(h.a < h.b && !dead[h.a] && !dead[h.b], "Invalid hand");
    }
    vector<int> where(52 * 52);
    for (int p = 0; p < 2; ++p) {
      std::fill(where.begin(), where.end(), -1);
      for (int i = 0; i < n[1 - p]; ++i) where[cards[1 - p][i].a * 52 + cards[1 - p][i].b] = i;
      twin[p].resize(n[p]);
      for (int i = 0; i < n[p]; ++i) twin[p][i] = where[cards[p][i].a * 52 + cards[p][i].b];
    }
    rivers.clear();
    if (count != 4) return;
    const fresh::Board base(boardText(board, 4), 4);
    vector<std::pair<U32, U16>> ranked[2];
    for (int c = 0; c < 52; ++c) {
      if (dead[c]) continue;
      fresh::Board next = base;
      next.add(U16(c));
      RiverOrder r;
      for (int p = 0; p < 2; ++p) {
        auto& v = ranked[p];
        v.clear();
        for (int i = 0; i < n[p]; ++i) {
          const Cards h = cards[p][i];
          if (h.a == c || h.b == c) continue;
          fresh::Board full = next;
          full.add(h.a);
          full.add(h.b);
          v.push_back({full.score(), U16(i)});
        }
        std::sort(v.begin(), v.end());
        r.order[p].reserve(v.size());
        for (auto& x : v) r.order[p].push_back(x.second);
      }
      for (int p = 0; p < 2; ++p) {
        const auto& theirs = ranked[1 - p];
        size_t lo = 0, hi = 0;
        r.lo[p].reserve(ranked[p].size());
        r.hi[p].reserve(ranked[p].size());
        for (auto& x : ranked[p]) {
          while (lo < theirs.size() && theirs[lo].first < x.first) ++lo;
          while (hi < theirs.size() && theirs[hi].first <= x.first) ++hi;
          r.lo[p].push_back(U16(lo));
          r.hi[p].push_back(U16(hi));
        }
      }
      rivers.push_back(std::move(r));
    }
  }
};

// Sums over the 48 rivers, for each hand of one player against the other's
// reach: the reach it beats, the reach that beats it, the reach it can meet,
// and a histogram of its winning chance on each river.
struct Sweep {
  vector<float> win, lose, mass, hist;
};
void sweep(const Tables& t, int p, const float* reach, Sweep& s, bool histogram,
           vector<float>& tmp) {
  const int q = 1 - p;
  s.win.assign(t.n[p], 0.f);
  s.lose.assign(t.n[p], 0.f);
  s.mass.assign(t.n[p], 0.f);
  if (histogram) s.hist.assign(size_t(t.n[p]) * BINS, 0.f);
  tmp.resize(t.n[p]);
  const Cards* mine = t.cards[p].data();
  const Cards* theirs = t.cards[q].data();
  for (const auto& r : t.rivers) {
    const auto& me = r.order[p];
    const auto& you = r.order[q];
    const int m = int(me.size()), k = int(you.size());
    float block[52]{}, total = 0;
    int j = 0;
    auto take = [&](float* table, float& sum, int at) {
      const float x = reach[you[at]];
      const Cards o = theirs[you[at]];
      sum += x;
      table[o.a] += x;
      table[o.b] += x;
    };
    for (int i = 0; i < m; ++i) {
      const Cards h = mine[me[i]];
      for (const int end = r.lo[p][i]; j < end; ++j) take(block, total, j);
      tmp[i] = total - block[h.a] - block[h.b];
    }
    for (; j < k; ++j) take(block, total, j);
    float down[52]{}, above = 0;
    j = k;
    for (int i = m; i-- > 0;) {
      const int id = me[i];
      const Cards h = mine[id];
      for (const int start = r.hi[p][i]; j > start;) take(down, above, --j);
      const float win = std::max(tmp[i], 0.f);
      const float lose = std::max(above - down[h.a] - down[h.b], 0.f);
      const int tw = t.twin[p][id];
      const float mass =
          std::max(total - block[h.a] - block[h.b] + (tw >= 0 ? reach[tw] : 0.f), win + lose);
      s.win[id] += win;
      s.lose[id] += lose;
      s.mass[id] += mass;
      if (histogram && mass > 0) {
        const float x = (win + .5f * (mass - win - lose)) / mass * (BINS - 1);
        const int b = std::min(int(x), BINS - 2);
        const float f = x - b;
        s.hist[size_t(id) * BINS + b] += mass * (1 - f);
        s.hist[size_t(id) * BINS + b + 1] += mass * f;
      }
    }
  }
}
// The opponent's reach that does not share a card with each hand.
void compatible(const Tables& t, int p, const float* reach, float* out) {
  float block[52]{}, total = 0;
  for (int j = 0; j < t.n[1 - p]; ++j) {
    const Cards o = t.cards[1 - p][j];
    total += reach[j];
    block[o.a] += reach[j];
    block[o.b] += reach[j];
  }
  for (int i = 0; i < t.n[p]; ++i) {
    const Cards h = t.cards[p][i];
    const int tw = t.twin[p][i];
    out[i] = std::max(total - block[h.a] - block[h.b] + (tw >= 0 ? reach[tw] : 0.f), 0.f);
  }
}

// What the network sees and what scales its answer. A hand's value in chips
// is pot * (base + scale * output): base is the check-down value and scale
// the reach the hand can meet, both for the opponent's reach as given.
struct Leaf {
  Sweep s[2];
  vector<float> x[2], base[2], scale[2];
  double pairs[2]{};
  bool live = false;
};
void describe(const Tables& t, const float* const* reach, double spr, bool features, Leaf& L,
              vector<float>& tmp) {
  double total[2]{};
  for (int p = 0; p < 2; ++p) {
    sweep(t, p, reach[1 - p], L.s[p], features, tmp);
    const int n = t.n[p];
    L.base[p].resize(n);
    L.scale[p].resize(n);
    L.pairs[p] = 0;
    for (int i = 0; i < n; ++i) {
      L.base[p][i] = .5f * (L.s[p].win[i] - L.s[p].lose[i]) * (1.f / 44);
      L.scale[p][i] = L.s[p].mass[i] * (1.f / 44);
      L.pairs[p] += double(reach[p][i]) * L.scale[p][i];
      total[p] += reach[p][i];
    }
  }
  L.live = features && L.pairs[0] > 0 && L.pairs[1] > 0;
  if (!L.live) return;
  double ctx[2][BINS]{}, bar[2]{};
  for (int p = 0; p < 2; ++p) {
    for (int i = 0; i < t.n[p]; ++i) {
      const double r = reach[p][i];
      if (r == 0) continue;
      for (int b = 0; b < BINS; ++b) ctx[p][b] += r * L.s[p].hist[size_t(i) * BINS + b];
      bar[p] += r * (L.s[p].win[i] - L.s[p].lose[i]);
    }
    for (int b = 0; b < BINS; ++b) ctx[p][b] /= 44 * L.pairs[p];
    bar[p] /= 44 * L.pairs[p];
  }
  const float deep = float(spr / (1 + spr)), scaled = float(std::log1p(spr) / 2);
  for (int p = 0; p < 2; ++p) {
    L.x[p].assign(size_t(t.n[p]) * FEATURES, 0.f);
    for (int i = 0; i < t.n[p]; ++i) {
      const float m = L.s[p].mass[i];
      if (!(m > 0)) continue;
      float* f = L.x[p].data() + size_t(i) * FEATURES;
      const float win = L.s[p].win[i], lose = L.s[p].lose[i];
      for (int b = 0; b < BINS; ++b) f[b] = L.s[p].hist[size_t(i) * BINS + b] / m;
      f[BINS] = (win - lose) / m;
      f[BINS + 1] = (m - win - lose) / m;
      f[BINS + 2] = float(m / (44 * total[1 - p]));
      for (int b = 0; b < BINS; ++b) {
        f[BINS + 3 + b] = float(ctx[p][b]);
        f[2 * BINS + 3 + b] = float(ctx[1 - p][b]);
      }
      f[3 * BINS + 3] = float(bar[p]);
      f[3 * BINS + 4] = deep;
      f[3 * BINS + 5] = scaled;
      f[3 * BINS + 6] = float(p);
    }
  }
}

// A small fully connected network read from the text file that
// scripts/valuenet-train.py writes.
struct Net {
  string kind, menu;
  int inputs = 0;
  vector<float> mean, inverse;
  struct Layer {
    int in = 0, out = 0;
    vector<float> w, b;
  };
  vector<Layer> layers;

  void load(const string& path) {
    std::ifstream in(path);
    require(bool(in), "Cannot open the network file");
    string word;
    int version = 0, count = 0;
    in >> word >> version;
    require(word == "riffle-valuenet" && version == 1, "Not a value network file");
    in >> word >> kind;
    require(word == "kind", "Bad network header");
    in >> word >> menu;
    require(word == "menu", "Bad network header");
    in >> word >> inputs;
    require(word == "inputs" && inputs == FEATURES, "Network expects other features");
    in >> word >> count;
    require(word == "layers" && count >= 1 && count <= 16, "Bad network depth");
    mean.resize(inputs);
    inverse.resize(inputs);
    in >> word;
    for (auto& x : mean) in >> x;
    in >> word;
    for (auto& x : inverse) {
      in >> x;
      x = 1 / x;
    }
    int width = inputs;
    for (int k = 0; k < count; ++k) {
      Layer l;
      in >> l.in >> l.out;
      require(bool(in) && l.in == width && l.out >= 1 && l.out <= 4096, "Bad network layer");
      l.w.resize(size_t(l.in) * l.out);
      l.b.resize(l.out);
      for (auto& x : l.w) in >> x;
      for (auto& x : l.b) in >> x;
      width = l.out;
      layers.push_back(std::move(l));
    }
    require(bool(in) && width == 1, "Truncated network file");
    for (auto& l : layers)
      for (auto x : l.w) require(std::isfinite(x), "Non-finite network weight");
  }
  // rows: count x inputs. out: count.
  void forward(const float* rows, int count, float* out, vector<float>& a, vector<float>& b) const {
    a.resize(size_t(count) * inputs);
    for (int r = 0; r < count; ++r)
      for (int i = 0; i < inputs; ++i)
        a[size_t(r) * inputs + i] = (rows[size_t(r) * inputs + i] - mean[i]) * inverse[i];
    for (size_t k = 0; k < layers.size(); ++k) {
      const Layer& l = layers[k];
      b.resize(size_t(count) * l.out);
      const bool last = k + 1 == layers.size();
      for (int r = 0; r < count; ++r) {
        const float* x = a.data() + size_t(r) * l.in;
        float* y = b.data() + size_t(r) * l.out;
        std::copy(l.b.begin(), l.b.end(), y);
        for (int i = 0; i < l.in; ++i) {
          const float v = x[i];
          if (v == 0) continue;
          const float* w = l.w.data() + size_t(i) * l.out;
          for (int o = 0; o < l.out; ++o) y[o] += v * w[o];
        }
        if (!last)
          for (int o = 0; o < l.out; ++o) y[o] = std::max(y[o], 0.f);
      }
      a.swap(b);
    }
    std::copy_n(a.data(), count, out);
  }
};

struct Work {
  Leaf leaf;
  vector<float> tmp, a, b, o[2];
};
// Both players' values in chips where the next card is dealt. Without a
// network this is the check-down. With one, the outputs are shifted by one
// constant so that the two ranges' values sum to zero.
double leafValues(const Tables& t, const Net* net, const float* const* reach, double pot,
                  double spr, Work& w, vector<float>* out) {
  Leaf& L = w.leaf;
  describe(t, reach, spr, net != nullptr, L, w.tmp);
  for (int p = 0; p < 2; ++p) out[p].resize(t.n[p]);
  if (!L.live) {
    for (int p = 0; p < 2; ++p)
      for (int i = 0; i < t.n[p]; ++i) out[p][i] = float(pot * L.base[p][i]);
    return 0;
  }
  double error = 0;
  for (int p = 0; p < 2; ++p) {
    w.o[p].resize(t.n[p]);
    net->forward(L.x[p].data(), t.n[p], w.o[p].data(), w.a, w.b);
    for (int i = 0; i < t.n[p]; ++i) error += double(reach[p][i]) * L.scale[p][i] * w.o[p][i];
  }
  const float shift = float(error / (L.pairs[0] + L.pairs[1]));
  for (int p = 0; p < 2; ++p)
    for (int i = 0; i < t.n[p]; ++i)
      out[p][i] = float(pot * (L.base[p][i] + L.scale[p][i] * (w.o[p][i] - shift)));
  return shift;
}

// The exact solver as a library: a turn tree with the given first-street
// menu (no bets at all for a river-only label) and river menu.
struct Exact {
  vector<float> best[2], value[2];
  double exploitability = 0, mass = 0;
  int iterations = 0;
};
Exact solveExact(const int* board, const vector<Cards>* cards, const vector<float>* weights,
                 int pot, int stack, const wide::Menu& first, const wide::Menu& river,
                 int iterations) {
  auto g = std::make_unique<wide::Solver>();
  auto& r = g->rules;
  r.compact = true;
  r.initial = 1;
  r.pot = pot;
  r.stack = stack;
  r.menus[1] = first;
  r.menus[2] = river;
  const fresh::Board b(boardText(board, 4), 4);
  for (int p = 0; p < 2; ++p)
    for (size_t i = 0; i < cards[p].size(); ++i)
      g->hands[p].push_back({U16(cards[p][i].a), U16(cards[p][i].b), U16(i), 0, F(weights[p][i])});
  // The wrapper's defaults for a turn tree with street menus.
  g->threads = 1;
  g->symmetry = true;
  g->balanced = true;
  g->predict = 0;
  g->alpha = 1.4;
  g->gamma = 5;
  g->ramp = 32;
  Exact e;
  for (auto a : g->hands[0])
    for (auto h : g->hands[1])
      if (a.a != h.a && a.b != h.b && a.a != h.b && a.b != h.a) e.mass += a.weight * h.weight;
  require(pot > 0 && stack > 0 && e.mass > 1e-20, "No compatible weighted deals");
  g->init(b);
  for (int i = 0; i < iterations; ++i) g->step();
  g->finalize();
  e.iterations = g->t;
  double gap = 0;
  for (int p = 0; p < 2; ++p) {
    g->traverse<wide::Solver::Value>(p);
    e.value[p].assign(g->pool[0].data(), g->pool[0].data() + cards[p].size());
  }
  for (int p = 0; p < 2; ++p) {
    gap += g->traverse<wide::Solver::Best>(p);
    e.best[p].assign(g->pool[0].data(), g->pool[0].data() + cards[p].size());
  }
  e.exploitability = gap / 2 / e.mass;
  return e;
}

// ------------------------------------------------------------ situations
struct Sample {
  int index = 0, board[4]{}, pot = POT, stack = 0;
  vector<Cards> cards[2];
  vector<float> reach[2];
};
// A set of starting-hand classes from "the best ones" to "any", with class
// weights of the kind hand-written ranges use.
struct Draw {
  bool byFlop = false;
  int split = 0, handsLow = 40, handsHigh = 330;
  double sprLow = .05, sprHigh = 6.5;
};
void drawSupport(Rng& rng, const Draw& o, const bool* dead, vector<Cards>& cards,
                 vector<float>& base) {
  struct Class {
    int hi, lo, suited;
    double score;
  };
  vector<Class> all;
  const double noise = 2 + 30 * rng.uniform();
  for (int hi = 0; hi < 13; ++hi)
    for (int lo = 0; lo <= hi; ++lo)
      for (int suited = 0; suited < (hi == lo ? 1 : 2); ++suited) {
        const int gap = hi - lo;
        double score = hi + lo + (gap == 0 ? 8 + hi : 0) + (suited ? 2 : 0) +
                       (gap == 1 ? 1.5 : gap == 2 ? .75 : 0);
        all.push_back({hi, lo, suited, score + noise * rng.uniform()});
      }
  std::stable_sort(all.begin(), all.end(),
                   [](const Class& a, const Class& b) { return a.score > b.score; });
  const size_t target = o.handsLow + rng.below(o.handsHigh - o.handsLow + 1);
  static const float choices[8] = {1, 1, 1, 1, .75f, .5f, .5f, .25f};
  cards.clear();
  base.clear();
  for (const auto& c : all) {
    if (cards.size() >= target) break;
    const float w = choices[rng.below(8)];
    for (int s = 0; s < 4; ++s)
      for (int u = 0; u < 4; ++u) {
        if (c.hi == c.lo ? s >= u : (s == u) != (c.suited == 1)) continue;
        const int x = c.lo * 4 + s, y = c.hi * 4 + u;
        if (dead[x] || dead[y]) continue;
        cards.push_back({(unsigned char)std::min(x, y), (unsigned char)std::max(x, y)});
        base.push_back(w);
      }
  }
}
// Reach after imagined earlier betting. A quarter keep the class weights; two
// fifths split the mass at random down a strength-ordered tree (the DeepStack
// generator, softened by a random power); the rest follow a smooth shape:
// strong, capped, polar or middling.
void shapeReach(Rng& rng, const vector<float>& strength, const vector<float>& base,
                vector<float>& reach) {
  const int n = int(base.size());
  vector<int> order(n);
  for (int i = 0; i < n; ++i) order[i] = i;
  std::stable_sort(order.begin(), order.end(),
                   [&](int a, int b) { return strength[a] < strength[b]; });
  vector<double> phi(n, 1.0);
  const double kind = rng.uniform();
  if (kind >= .25 && kind < .65) {
    struct Part {
      int lo, hi;
      double p;
    };
    vector<Part> todo{{0, n, 1.0}};
    vector<double> q(n, 0.0);
    while (!todo.empty()) {
      const Part s = todo.back();
      todo.pop_back();
      if (s.hi - s.lo <= 1) {
        if (s.hi > s.lo) q[s.lo] = s.p;
        continue;
      }
      const int mid = (s.lo + s.hi) / 2;
      const double left = s.p * rng.uniform();
      todo.push_back({s.lo, mid, left});
      todo.push_back({mid, s.hi, s.p - left});
    }
    const double top = *std::max_element(q.begin(), q.end());
    const double power = .25 + .75 * rng.uniform();
    for (int k = 0; k < n; ++k) phi[order[k]] = top > 0 ? std::pow(q[k] / top, power) : 1;
  } else if (kind >= .65) {
    const int type = rng.below(4);
    const double w = .03 + .27 * rng.uniform();
    const double low = .05 + .35 * rng.uniform(), high = .6 + .35 * rng.uniform();
    const double centre = .2 + .6 * rng.uniform();
    static const double floors[4] = {0, .02, .1, .3};
    const double floor = floors[rng.below(4)];
    auto sig = [](double z) { return 1 / (1 + std::exp(-z)); };
    for (int k = 0; k < n; ++k) {
      const double x = n > 1 ? double(k) / (n - 1) : .5;
      const double v = type == 0   ? sig((x - centre) / w)
                       : type == 1 ? sig((centre - x) / w)
                       : type == 2 ? std::max(sig((x - high) / w), sig((low - x) / w))
                                   : sig((x - low) / w) * sig((high - x) / w);
      phi[order[k]] = floor + (1 - floor) * v;
    }
  }
  reach.resize(n);
  float top = 0;
  for (int i = 0; i < n; ++i) {
    reach[i] = base[i] * float(std::max(phi[i], 1e-3));
    top = std::max(top, reach[i]);
  }
  for (auto& x : reach) x /= top;
}
Sample draw(uint64_t seed, int index, const Draw& o) {
  Rng rng(mix64(seed) + 0x632be59bd9b4e019ull * uint64_t(index + 1));
  Sample s;
  s.index = index;
  drawBoard(rng, o.split, s.board, o.byFlop);
  bool dead[52]{};
  for (int c : s.board) dead[c] = true;
  vector<float> base[2];
  for (int p = 0; p < 2; ++p) drawSupport(rng, o, dead, s.cards[p], base[p]);
  Tables t;
  t.build(s.board, s.cards);
  Sweep sw;
  vector<float> tmp, strength;
  for (int p = 0; p < 2; ++p) {
    sweep(t, p, base[1 - p].data(), sw, false, tmp);
    strength.resize(t.n[p]);
    for (int i = 0; i < t.n[p]; ++i)
      strength[i] = sw.mass[i] > 0 ? (sw.win[i] - sw.lose[i]) / sw.mass[i] : 0;
    shapeReach(rng, strength, base[p], s.reach[p]);
  }
  // Stack behind in pots, uniform in its logarithm.
  const double low = std::log(o.sprLow), high = std::log(o.sprHigh);
  const double spr = std::exp(low + (high - low) * rng.uniform());
  s.stack = std::max(1, int(std::lround(POT * spr)));
  return s;
}

// Raw sample files hold everything needed to recompute features later.
constexpr int32_t MAGIC = 0x314e5652;
void writeSample(std::FILE* f, const Sample& s, const Exact& e) {
  const int32_t head[11] = {MAGIC, s.index, s.board[0], s.board[1], s.board[2], s.board[3],
                            s.pot, s.stack, int32_t(s.cards[0].size()), int32_t(s.cards[1].size()),
                            e.iterations};
  const float gap = float(e.exploitability);
  bool ok = std::fwrite(head, sizeof(head), 1, f) == 1 && std::fwrite(&gap, 4, 1, f) == 1;
  for (int p = 0; p < 2; ++p) {
    const size_t n = s.cards[p].size();
    ok = ok && std::fwrite(s.cards[p].data(), 2, n, f) == n &&
         std::fwrite(s.reach[p].data(), 4, n, f) == n &&
         std::fwrite(e.best[p].data(), 4, n, f) == n &&
         std::fwrite(e.value[p].data(), 4, n, f) == n;
  }
  require(ok && !std::fflush(f), "Cannot write the sample file");
}
bool readSample(std::FILE* f, Sample& s, Exact& e) {
  int32_t head[11];
  if (std::fread(head, sizeof(head), 1, f) != 1) return false;
  require(head[0] == MAGIC, "Not a sample file");
  s.index = head[1];
  for (int i = 0; i < 4; ++i) s.board[i] = head[2 + i];
  s.pot = head[6];
  s.stack = head[7];
  e.iterations = head[10];
  float gap;
  bool ok = std::fread(&gap, 4, 1, f) == 1;
  e.exploitability = gap;
  for (int p = 0; p < 2; ++p) {
    const size_t n = size_t(head[8 + p]);
    require(n >= 1 && n <= 1326, "Corrupt sample file");
    s.cards[p].resize(n);
    s.reach[p].resize(n);
    e.best[p].resize(n);
    e.value[p].resize(n);
    ok = ok && std::fread(s.cards[p].data(), 2, n, f) == n &&
         std::fread(s.reach[p].data(), 4, n, f) == n &&
         std::fread(e.best[p].data(), 4, n, f) == n && std::fread(e.value[p].data(), 4, n, f) == n;
  }
  require(ok, "Truncated sample file");
  return true;
}

const char* const RIVER_MENU = "0.5,1/0.5,1/0.75/1";
const char* const TURN_MENU = "0.5,1/0.5,1/0.75/1";

int generate(int argc, char** argv) {
  std::map<string, string> given;
  for (int i = 2; i < argc; ++i) {
    const string item = argv[i];
    const auto at = item.find('=');
    require(at != string::npos && at > 0, "gen takes key=value arguments");
    given[item.substr(0, at)] = item.substr(at + 1);
  }
  auto take = [&](const char* key, const char* fallback) {
    auto found = given.find(key);
    string value = found == given.end() ? fallback : found->second;
    if (found != given.end()) given.erase(found);
    return value;
  };
  auto span = [&](const string& text, double& low, double& high) {
    const auto ends = fresh::split(text, '-');
    require(ends.size() == 2, "A range is LOW-HIGH");
    low = fresh::decimal(ends[0]);
    high = fresh::decimal(ends[1]);
    require(low > 0 && high >= low, "A range is LOW-HIGH");
  };
  const string path = take("out", ""), kind = take("kind", "river");
  require(!path.empty() && (kind == "river" || kind == "turn"), "gen needs out=FILE; kind is river or turn");
  Draw o;
  o.split = splitOf(take("split", "train"));
  const uint64_t seed = std::stoull(take("seed", "1"));
  const int first = std::stoi(take("first", "0")), count = std::stoi(take("count", "1"));
  const int threads = std::stoi(take("threads", "1")), iterations = std::stoi(take("iterations", "300"));
  double low = 0, high = 0;
  span(take("hands", "40-330"), low, high);
  o.handsLow = int(low);
  o.handsHigh = int(high);
  span(take("spr", "0.05-6.5"), o.sprLow, o.sprHigh);
  const string holdout = take("holdout", "board");
  require(holdout == "board" || holdout == "flop", "holdout is board or flop");
  o.byFlop = holdout == "flop";
  const wide::Menu river = parseMenu(take("river", RIVER_MENU));
  const wide::Menu street = kind == "turn" ? parseMenu(take("turn", TURN_MENU)) : noBets();
  require(given.empty(), "Unknown gen argument");
  require(first >= 0 && count >= 1 && threads >= 1 && threads <= 64 && iterations >= 1 &&
              o.handsLow >= 2 && o.handsHigh <= 1128,
          "Bad generator arguments");
  std::FILE* f = std::fopen(path.c_str(), "ab");
  require(f != nullptr, "Cannot open the output file");
  std::mutex lock;
  std::atomic<int> next{0}, failed{0}, done{0};
  const auto start = std::chrono::steady_clock::now();
  auto work = [&] {
    for (;;) {
      const int k = next.fetch_add(1);
      if (k >= count) return;
      try {
        const Sample s = draw(seed, first + k, o);
        const Exact e =
            solveExact(s.board, s.cards, s.reach, s.pot, s.stack, street, river, iterations);
        std::lock_guard<std::mutex> hold(lock);
        writeSample(f, s, e);
        const int d = ++done;
        if (d % 50 == 0 || d == count) {
          const double seconds =
              std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
          std::cerr << d << " of " << count << " in " << seconds << " s\n";
        }
      } catch (const std::exception& error) {
        std::lock_guard<std::mutex> hold(lock);
        std::cerr << "sample " << first + k << ": " << error.what() << '\n';
        ++failed;
      }
    }
  };
  vector<std::thread> pool;
  for (int i = 0; i < threads; ++i) pool.emplace_back(work);
  for (auto& th : pool) th.join();
  std::fclose(f);
  std::cout << "{\"written\":" << done.load() << ",\"failed\":" << failed.load() << "}\n";
  return failed.load() ? 1 : 0;
}

int features(int argc, char** argv) {
  require(argc == 4 || argc == 5, "features IN OUT [KEEP]");
  // KEEP below 1 writes that share of the hands, chosen by a fixed hash of
  // the situation and the hand: training files only.
  const double keep = argc == 5 ? fresh::decimal(argv[4]) : 1;
  require(keep > 0 && keep <= 1, "KEEP is a share of the hands, above 0 and at most 1");
  const uint64_t limit = keep >= 1 ? ~0ull : uint64_t(keep * 18446744073709551615.0);
  std::FILE* in = std::fopen(argv[2], "rb");
  std::FILE* out = std::fopen(argv[3], "wb");
  require(in && out, "Cannot open the files");
  Sample s;
  Exact e;
  Tables t;
  Leaf L;
  vector<float> tmp, row(COLUMNS);
  long rows = 0, samples = 0;
  while (readSample(in, s, e)) {
    t.build(s.board, s.cards);
    const float* reach[2] = {s.reach[0].data(), s.reach[1].data()};
    describe(t, reach, double(s.stack) / s.pot, true, L, tmp);
    if (!L.live) continue;
    ++samples;
    double total[2]{};
    for (int p = 0; p < 2; ++p)
      for (float x : s.reach[p]) total[p] += x;
    for (int p = 0; p < 2; ++p)
      for (int i = 0; i < t.n[p]; ++i) {
        const float scale = L.scale[p][i];
        if (!(scale > 0)) continue;
        const uint64_t id = (uint64_t(s.index) * 2 + p) * 2704 + s.cards[p][i].a * 52 + s.cards[p][i].b;
        if (mix64(id) > limit) continue;
        row[0] = float(s.index);
        row[1] = float(p);
        row[2] = float(s.cards[p][i].a * 52 + s.cards[p][i].b);
        row[3] = float(s.reach[p][i] / total[p]);
        row[4] = float(scale / total[1 - p]);
        row[5] = float(L.base[p][i] / total[1 - p]);
        row[6] = (e.best[p][i] / s.pot - L.base[p][i]) / scale;
        row[7] = (e.value[p][i] / s.pot - L.base[p][i]) / scale;
        row[8] = float(e.exploitability / s.pot);
        std::copy_n(L.x[p].data() + size_t(i) * FEATURES, FEATURES, row.data() + 9);
        require(std::fwrite(row.data(), 4, COLUMNS, out) == size_t(COLUMNS), "Cannot write");
        ++rows;
      }
  }
  std::fclose(in);
  require(!std::fclose(out), "Cannot write");
  std::cout << "{\"samples\":" << samples << ",\"rows\":" << rows << ",\"columns\":" << COLUMNS
            << "}\n";
  return 0;
}

// --------------------------------------------------- depth-limited solver
// One street of betting. Where the next card would be dealt, each hand's
// value comes from the check-down, from the network, or (as a reference)
// from an exact solve of what follows for the ranges that arrive. From a
// turn the leaf is the river deal. From a flop the leaf is the start of each
// of the 49 turns, as in DeepStack, and the 49 answers are averaged.
struct Limited {
  enum Kind { Decision, Fold, Show, Deal };
  enum Mode { Equity, Network, Oracle };
  struct Dnode {
    Kind kind = Decision;
    int actor = 0;
    bool forced = false;
    float amount = 0;
    vector<int> child;
    vector<string> labels, path;
    vector<float> regret, sum, mix, pass, v[2];
  };
  // What one turn card leaves of a flop: its own tables and, for each of
  // its hands, where that hand sits in the flop's list.
  struct Turn {
    int board[4]{};
    Tables t;
    vector<U16> index[2];
    vector<float> reach[2], v[2];
  };
  int street = 1;
  Tables t;
  vector<Turn> turns;
  vector<Dnode> nodes;
  vector<float> weights[2];
  int board[4]{}, pot = 0, stack = 0, iteration = 0, leaves = 0, decisions = 0;
  Mode mode = Equity;
  const Net* net = nullptr;
  // The menus below this street: the river, or the turn and then the river.
  wide::Menu lower[2];
  int oracleIterations = 0, oracleTarget = 0;
  long leafCalls = 0;
  // With a file here, the pass that values the final strategies also writes
  // every river-deal situation it meets, labelled by an exact solve, in the
  // generator's format: the situations a solve really asks about. So do the
  // training passes listed in dumpAt, with the strategies of that moment.
  std::FILE* dump = nullptr;
  int dumpIterations = 0, dumpIndex = 0;
  vector<int> dumpAt;
  bool recording = false;
  bool training = true;
  float pos = 1, neg = .5f, avg = 1;
  Work work;
  Sweep sw;

  int add(const wide::Play& n, vector<string>& path) {
    const int id = int(nodes.size());
    nodes.emplace_back();
    nodes[id].path = path;
    nodes[id].amount = n.amount;
    for (int p = 0; p < 2; ++p) nodes[id].v[p].assign(t.n[p], 0.f);
    if (n.actor >= 0) {
      const int a = int(n.children.size()), width = t.n[n.actor];
      nodes[id].kind = Decision;
      nodes[id].actor = n.actor;
      nodes[id].labels = n.labels;
      nodes[id].regret.assign(size_t(a) * width, 0.f);
      nodes[id].sum.assign(size_t(a) * width, 0.f);
      nodes[id].mix.assign(size_t(a) * width, 0.f);
      nodes[id].pass.assign(width, 0.f);
      ++decisions;
      for (int j = 0; j < a; ++j) {
        path.push_back(n.labels[j]);
        const int c = add(n.children[j], path);
        nodes[id].child.push_back(c);
        path.pop_back();
      }
    } else if (n.actor <= -3) {
      nodes[id].kind = Fold;
      nodes[id].actor = -3 - n.actor;
    } else if (n.actor == -2) {
      nodes[id].kind = Show;
    } else {
      nodes[id].kind = Deal;
      nodes[id].forced = n.forced;
      ++leaves;
    }
    return id;
  }
  // menus: this street's, then the ones below it.
  void build(const int* cards, int count, const vector<Hand>* hands, int potChips, int stackChips,
             const wide::Menu* menus) {
    street = count - 3;
    vector<Cards> list[2];
    for (int p = 0; p < 2; ++p)
      for (auto& h : hands[p]) {
        list[p].push_back({(unsigned char)h.a, (unsigned char)h.b});
        weights[p].push_back(float(h.weight));
      }
    std::copy_n(cards, count, board);
    t.build(board, list, count);
    if (street == 0) {
      turns.reserve(49);
      for (int c = 0; c < 52; ++c) {
        if (std::find(board, board + 3, c) != board + 3) continue;
        turns.emplace_back();
        Turn& x = turns.back();
        std::copy_n(board, 3, x.board);
        x.board[3] = c;
        vector<Cards> live[2];
        for (int p = 0; p < 2; ++p)
          for (int i = 0; i < t.n[p]; ++i) {
            const Cards h = list[p][i];
            if (h.a == c || h.b == c) continue;
            live[p].push_back(h);
            x.index[p].push_back(U16(i));
          }
        x.t.build(x.board, live);
        for (int p = 0; p < 2; ++p) {
          x.reach[p].assign(live[p].size(), 0.f);
          x.v[p].assign(live[p].size(), 0.f);
        }
      }
    }
    pot = potChips;
    stack = stackChips;
    lower[0] = menus[1];
    if (street == 0) lower[1] = menus[2];
    wide::Rules rules;
    rules.initial = street;
    rules.pot = pot;
    rules.stack = stack;
    for (int i = street; i < 3; ++i) rules.menus[i] = menus[i - street];
    wide::Play root;
    wide::Path line;
    rules.build(root, street, 0, 0, 0, 0, 0, line, 0);
    vector<string> path;
    add(root, path);
  }
  static void narrow(Turn& x, const float* const* reach) {
    for (int p = 0; p < 2; ++p)
      for (size_t k = 0; k < x.index[p].size(); ++k) x.reach[p][k] = reach[p][x.index[p][k]];
  }
  // Showdown over every card still to come, for `amount` at stake.
  void runouts(const float* const* reach, vector<float>* out, float amount) {
    if (street == 1) {
      for (int p = 0; p < 2; ++p) {
        sweep(t, p, reach[1 - p], sw, false, work.tmp);
        for (int i = 0; i < t.n[p]; ++i) out[p][i] = amount * (sw.win[i] - sw.lose[i]) * (1.f / 44);
      }
      return;
    }
    for (int p = 0; p < 2; ++p) std::fill(out[p].begin(), out[p].end(), 0.f);
    for (auto& x : turns) {
      narrow(x, reach);
      for (int p = 0; p < 2; ++p) {
        sweep(x.t, p, x.reach[1 - p].data(), sw, false, work.tmp);
        for (size_t k = 0; k < x.index[p].size(); ++k)
          out[p][x.index[p][k]] += sw.win[k] - sw.lose[k];
      }
    }
    const float scale = amount / (45 * 44);
    for (int p = 0; p < 2; ++p)
      for (auto& v : out[p]) v *= scale;
  }
  // The reference leaf: solve what follows exactly for the ranges that arrive.
  void oracle(const Tables& tb, const int* cards, const wide::Menu& first, const wide::Menu& river,
              int total, int behind, const float* const* reach, vector<float>* out) const {
    float top[2]{};
    for (int p = 0; p < 2; ++p)
      for (int i = 0; i < tb.n[p]; ++i) top[p] = std::max(top[p], reach[p][i]);
    for (int p = 0; p < 2; ++p) out[p].assign(tb.n[p], 0.f);
    if (!(top[0] > 0) || !(top[1] > 0)) return;
    vector<float> w[2];
    for (int p = 0; p < 2; ++p) {
      w[p].resize(tb.n[p]);
      for (int i = 0; i < tb.n[p]; ++i) w[p][i] = std::max(reach[p][i] / top[p], 1e-6f);
    }
    const Exact e = solveExact(cards, tb.cards, w, total, behind, first, river, oracleIterations);
    for (int p = 0; p < 2; ++p)
      for (int i = 0; i < tb.n[p]; ++i) {
        const float x = oracleTarget == 0   ? e.best[p][i]
                        : oracleTarget == 1 ? e.value[p][i]
                                            : .5f * (e.best[p][i] + e.value[p][i]);
        out[p][i] = x * top[1 - p];
      }
  }
  void record(const float* const* reach, int total, int behind) {
    Sample s;
    s.index = dumpIndex++;
    std::copy_n(board, 4, s.board);
    s.pot = total;
    s.stack = behind;
    for (int p = 0; p < 2; ++p) {
      float top = 0;
      for (int i = 0; i < t.n[p]; ++i) top = std::max(top, reach[p][i]);
      if (!(top > 0)) return;
      s.cards[p] = t.cards[p];
      s.reach[p].resize(t.n[p]);
      for (int i = 0; i < t.n[p]; ++i) s.reach[p][i] = std::max(reach[p][i] / top, 1e-6f);
    }
    writeSample(dump, s, solveExact(s.board, s.cards, s.reach, total, behind, noBets(), lower[0],
                                    dumpIterations));
  }
  void deal(Dnode& d, const float* const* reach) {
    ++leafCalls;
    const int total = int(std::lround(2.0 * d.amount)), behind = stack - (total - pot) / 2;
    const double spr = double(behind) / total;
    if (dump && (recording || !training) && street == 1) record(reach, total, behind);
    if (street == 1) {
      if (mode == Oracle)
        oracle(t, board, noBets(), lower[0], total, behind, reach, d.v);
      else
        leafValues(t, net, reach, total, spr, work, d.v);
      return;
    }
    for (int p = 0; p < 2; ++p) std::fill(d.v[p].begin(), d.v[p].end(), 0.f);
    for (auto& x : turns) {
      narrow(x, reach);
      const float* sub[2] = {x.reach[0].data(), x.reach[1].data()};
      if (mode == Oracle)
        oracle(x.t, x.board, lower[0], lower[1], total, behind, sub, x.v);
      else
        leafValues(x.t, net, sub, total, spr, work, x.v);
      for (int p = 0; p < 2; ++p)
        for (size_t k = 0; k < x.index[p].size(); ++k) d.v[p][x.index[p][k]] += x.v[p][k];
    }
    for (int p = 0; p < 2; ++p)
      for (auto& v : d.v[p]) v *= 1.f / 45;
  }
  void run(int id, const float* r0, const float* r1) {
    Dnode& d = nodes[id];
    const float* reach[2] = {r0, r1};
    if (d.kind == Fold) {
      for (int p = 0; p < 2; ++p) {
        compatible(t, p, reach[1 - p], d.v[p].data());
        const float amount = p == d.actor ? -d.amount : d.amount;
        for (auto& x : d.v[p]) x *= amount;
      }
      return;
    }
    if (d.kind == Show || (d.kind == Deal && (d.forced || mode == Equity)))
      return runouts(reach, d.v, d.amount);
    if (d.kind == Deal) return deal(d, reach);
    const int u = d.actor, a = int(d.child.size()), n = t.n[u];
    float* mix = d.mix.data();
    const float* source = training ? d.regret.data() : d.sum.data();
    for (int i = 0; i < n; ++i) {
      float mass = 0;
      for (int j = 0; j < a; ++j) mass += std::max(source[size_t(j) * n + i], 0.f);
      for (int j = 0; j < a; ++j)
        mix[size_t(j) * n + i] =
            mass > 0 ? std::max(source[size_t(j) * n + i], 0.f) / mass : 1.f / a;
    }
    for (int j = 0; j < a; ++j) {
      for (int i = 0; i < n; ++i) d.pass[i] = reach[u][i] * mix[size_t(j) * n + i];
      run(d.child[j], u ? r0 : d.pass.data(), u ? d.pass.data() : r1);
    }
    for (int p = 0; p < 2; ++p) std::fill(d.v[p].begin(), d.v[p].end(), 0.f);
    const int m = t.n[1 - u];
    for (int j = 0; j < a; ++j) {
      const Dnode& c = nodes[d.child[j]];
      for (int i = 0; i < n; ++i) d.v[u][i] += mix[size_t(j) * n + i] * c.v[u][i];
      for (int i = 0; i < m; ++i) d.v[1 - u][i] += c.v[1 - u][i];
    }
    if (!training) return;
    for (int j = 0; j < a; ++j) {
      const Dnode& c = nodes[d.child[j]];
      float* regret = d.regret.data() + size_t(j) * n;
      float* sum = d.sum.data() + size_t(j) * n;
      for (int i = 0; i < n; ++i) {
        const float r = regret[i] + c.v[u][i] - d.v[u][i];
        regret[i] = r * (r > 0 ? pos : neg);
        sum[i] = avg * (sum[i] + reach[u][i] * mix[size_t(j) * n + i]);
      }
    }
  }
  // Discounted regret minimization, both players updated from the same pass.
  void step() {
    ++iteration;
    const double power = std::pow(double(iteration), 1.5);
    pos = float(power / (power + 1));
    neg = .5f;
    avg = float(std::pow(double(iteration) / (iteration + 1), 2));
    training = true;
    recording = std::find(dumpAt.begin(), dumpAt.end(), iteration) != dumpAt.end();
    run(0, weights[0].data(), weights[1].data());
    recording = false;
  }
  // Value of the average strategies inside the depth-limited game.
  double value(double& mass) {
    training = false;
    run(0, weights[0].data(), weights[1].data());
    vector<float> meet(t.n[0]);
    compatible(t, 0, weights[1].data(), meet.data());
    mass = 0;
    double v = 0;
    for (int i = 0; i < t.n[0]; ++i) {
      mass += double(weights[0][i]) * meet[i];
      v += double(weights[0][i]) * nodes[0].v[0][i];
    }
    return v / mass;
  }
  void print(const Dnode& d) const {
    const int u = d.actor, a = int(d.child.size()), n = t.n[u];
    std::cout << "{\"path\":";
    fresh::strings(d.path);
    std::cout << ",\"player\":" << u << ",\"actions\":";
    fresh::strings(d.labels);
    std::cout << ",\"rows\":[";
    for (int i = 0; i < n; ++i) {
      std::cout << (i ? ",[\"" : "[\"") << cardText(t.cards[u][i].a) << cardText(t.cards[u][i].b)
                << '"';
      double sum = 0;
      for (int j = 0; j < a; ++j) sum += d.sum[size_t(j) * n + i];
      for (int j = 0; j < a; ++j)
        std::cout << ',' << (sum > 0 ? d.sum[size_t(j) * n + i] / sum : 1. / a);
      std::cout << ']';
    }
    std::cout << "]}";
  }
};

long peakKiB() {
  struct rusage usage {};
  getrusage(RUSAGE_SELF, &usage);
  long peak = usage.ru_maxrss;
#ifdef __APPLE__
  peak /= 1024;
#endif
#ifdef __linux__
  if (std::FILE* status = std::fopen("/proc/self/status", "r")) {
    char text[256];
    while (std::fgets(text, sizeof(text), status))
      if (!std::strncmp(text, "VmHWM:", 6)) {
        const long own = std::strtol(text + 6, nullptr, 10);
        if (own > 0) peak = own;
        break;
      }
    std::fclose(status);
  }
#endif
  return peak;
}

// Request, one item per line: board (a turn, or a flop), out-of-position
// range, in-position range, pot, stack, iterations, soft budget in ms (0 for
// none), then four lines per street from the board's street to the river
// (out-of-position bets, in-position bets, raises, raise cap), the leaf
// ("equity", "net FILE" or "exact ITERATIONS best|value|mean"), and 1 to
// print every decision's average strategy.
int solve(int argc, char** argv) {
  string dumpPath;
  int dumpIterations = 300, dumpIndex = 0;
  vector<int> dumpAt;
  for (int i = 2; i < argc; ++i) {
    const string item = argv[i];
    if (item.rfind("dump=", 0) == 0)
      dumpPath = item.substr(5);
    else if (item.rfind("label=", 0) == 0)
      dumpIterations = std::stoi(item.substr(6));
    else if (item.rfind("index=", 0) == 0)
      dumpIndex = std::stoi(item.substr(6));
    else if (item.rfind("at=", 0) == 0)
      for (auto& x : fresh::split(item.substr(3), ',')) dumpAt.push_back(std::stoi(x));
    else
      require(false, "solve [dump=FILE] [label=ITERATIONS] [index=FIRST] [at=UPDATE,...]");
  }
  const auto start = std::chrono::steady_clock::now();
  auto ms = [&] {
    return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start)
        .count();
  };
  using wide::line;
  const string boardLine = line();
  int cards[4]{}, count = 0;
  {
    std::istringstream in(boardLine);
    string token;
    while (in >> token) {
      require(count < 4, "Expected a flop or a turn");
      cards[count++] = fresh::card(token);
    }
  }
  require(count >= 3, "Expected a flop or a turn");
  const fresh::Board b(boardLine, count);
  vector<Hand> hands[2];
  for (auto& hs : hands) hs = fresh::parseRange(line(), b);
  const int pot = fresh::count(line(), 10000000), stack = fresh::count(line(), 10000000);
  const int steps = fresh::count(line(), 1000000);
  const double budget = fresh::decimal(line());
  require(pot && stack && steps, "Bad solver controls");
  wide::Menu menus[3];
  for (int i = 0; i < 6 - count; ++i) {
    auto& m = menus[i];
    m.bets[0] = fresh::menu(line());
    m.bets[1] = fresh::menu(line());
    m.raises = fresh::menu(line());
    m.cap = fresh::count(line(), 32);
  }
  const auto leaf = fresh::split(line(), ' ');
  const bool rows = fresh::count(line(), 1);
  Net net;
  auto g = std::make_unique<Limited>();
  if (leaf[0] == "net") {
    require(leaf.size() == 2, "net FILE");
    net.load(leaf[1]);
    // A turn solve needs a network for the river deal under this river
    // menu. A flop solve needs one for the start of the turn under these
    // turn and river menus, written "TURN;RIVER".
    const auto trained = fresh::split(net.menu, ';');
    bool same = net.kind == (count == 4 ? "river" : "turn") && int(trained.size()) == 5 - count;
    for (int i = 0; same && i < 5 - count; ++i) same = sameMenu(parseMenu(trained[i]), menus[1 + i]);
    require(same, "The network was trained for another street or menu");
    g->net = &net;
    g->mode = Limited::Network;
  } else if (leaf[0] == "exact") {
    require(leaf.size() == 3, "exact ITERATIONS best|value|mean");
    g->oracleIterations = fresh::count(leaf[1], 100000);
    g->oracleTarget = leaf[2] == "best" ? 0 : leaf[2] == "value" ? 1 : 2;
    require(g->oracleIterations > 0 && (g->oracleTarget < 2 || leaf[2] == "mean"), "Bad leaf");
    g->mode = Limited::Oracle;
  } else
    require(leaf[0] == "equity" && leaf.size() == 1, "Unknown leaf");
  g->build(cards, count, hands, pot, stack, menus);
  if (!dumpPath.empty()) {
    require(count == 4 && dumpIterations > 0, "dump needs a turn tree");
    g->dump = std::fopen(dumpPath.c_str(), "ab");
    require(g->dump != nullptr, "Cannot open the dump file");
    g->dumpIterations = dumpIterations;
    g->dumpIndex = dumpIndex;
    g->dumpAt = dumpAt;
  }
  const double setup = ms();
  do g->step();
  while (g->iteration < steps && (!budget || ms() < budget));
  const double clock = ms();
  double mass = 0;
  const double ev = g->value(mass);
  if (g->dump) std::fclose(g->dump);
  double other = 0;
  for (int i = 0; i < g->t.n[1]; ++i) other += double(g->weights[1][i]) * g->nodes[0].v[1][i];
  other /= mass;
  require(std::isfinite(ev + other), "Nonfinite solution");
  std::cout << std::setprecision(9) << "{\"iterations\":" << g->iteration << ",\"ev\":["
            << pot * .5 + ev << ',' << pot * .5 + other << "],\"setup\":" << setup
            << ",\"clock\":" << clock << ",\"elapsed\":" << ms() << ",\"peakKiB\":" << peakKiB()
            << ",\"hands\":[" << g->t.n[0] << ',' << g->t.n[1] << "],\"decisions\":"
            << g->decisions << ",\"leaves\":" << g->leaves << ",\"leafCalls\":" << g->leafCalls
            << ",\"leaf\":\"" << leaf[0] << "\",\"dumped\":" << g->dumpIndex - dumpIndex
            << ",\"policies\":[";
  if (rows) {
    bool first = true;
    for (auto& d : g->nodes) {
      if (d.kind != Limited::Decision) continue;
      if (!first) std::cout << ',';
      first = false;
      g->print(d);
    }
  }
  std::cout << "]}\n";
  return 0;
}

int boards(int argc, char** argv) {
  require(argc == 5 || argc == 6, "boards SPLIT COUNT SEED [flop]");
  const int split = splitOf(argv[2]), count = std::stoi(argv[3]);
  const bool byFlop = argc == 6 && string(argv[5]) == "flop";
  require(argc == 5 || byFlop, "boards SPLIT COUNT SEED [flop]");
  Rng rng(mix64(std::stoull(argv[4])));
  for (int i = 0; i < count; ++i) {
    int board[4];
    drawBoard(rng, split, board, byFlop);
    std::cout << boardText(board, 4) << '\n';
  }
  return 0;
}
int classOf(int argc, char** argv) {
  require(argc == 3, "class BOARD");
  std::istringstream in(argv[2]);
  string token;
  int board[4]{}, count = 0;
  while (in >> token) {
    require(count < 4, "Expected three or four cards");
    board[count++] = fresh::card(token);
  }
  require(count >= 3, "Expected three or four cards");
  const fresh::Board check(argv[2], count);
  (void)check;
  std::cout << boardClass(board, count) << '\n';
  return 0;
}
}  // namespace vn
}  // namespace

int main(int argc, char** argv) try {
  const std::string mode = argc > 1 ? argv[1] : "";
  if (mode == "class") return vn::classOf(argc, argv);
  if (mode == "boards") return vn::boards(argc, argv);
  if (mode == "gen") return vn::generate(argc, argv);
  if (mode == "features") return vn::features(argc, argv);
  if (mode == "solve") {
    std::ios::sync_with_stdio(false);
    return vn::solve(argc, argv);
  }
  return riffleNativeMain(argc, argv);
} catch (const std::exception& e) {
  std::cerr << e.what() << '\n';
  return 1;
}
