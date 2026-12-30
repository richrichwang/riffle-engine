#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <limits>
#include <stdexcept>
#include <string>
#include <vector>

// Already used by Riffle's competition module. Only rank order matters here.
extern "C" int hand_rank(const int* cards, int count);

namespace preflop {
constexpr int seats = 9, maxActions = 11; // fold, call/check, eight sizes, jam
using Chips = std::array<int, seats>;
using Values = std::array<double, seats>;
inline int bit(int p) { return 1 << p; }
inline int count(int mask) { return __builtin_popcount(unsigned(mask)); }
inline void require(bool ok, const char* msg) {
  if (!ok) throw std::invalid_argument(msg);
}

struct Config {
  int n = 0, sb = 1, bb = 2, cap = 2;
  bool shove = true;
  Chips stacks{};
  std::vector<int> sizes;
  void validate() const {
    require(n >= 2 && n <= seats && sb >= 1 && sb <= bb && bb <= 1000000, "invalid table or blinds");
    require(cap >= 0 && cap <= 8 && sizes.size() <= 8, "invalid raise menu or cap");
    for (int p = 0; p < n; ++p)
      require(stacks[p] >= 1 && stacks[p] <= 1000000, "invalid stack");
    int prev = 0;
    for (int bet : sizes) {
      require(bet > prev && bet <= 1000000, "raise-to sizes must increase");
      prev = bet;
    }
  }
};

struct State {
  Chips paid{}, lastPrice{};
  int live = 0, behind = 0, pending = 0, top = 0, increment = 0, raises = 0, actor = -1;

  void advance(int start, int n) {
    actor = -1;
    pending &= behind;
    if (count(live) == 1 || !pending) return;
    // When there is nobody left to raise against, cap the outstanding
    // obligation at the actual highest live contribution, even for a short BB.
    if (count(behind) == 1) {
      top = 0;
      for (int p = 0; p < n; ++p) if (live & bit(p)) top = std::max(top, paid[p]);
      if (paid[__builtin_ctz(unsigned(behind))] >= top) return;
    }
    for (int j = 0; j < n; ++j) {
      int p = (start + j) % n;
      if (pending & bit(p)) { actor = p; return; }
    }
    throw std::logic_error("empty action queue");
  }

  explicit State(const Config& g) {
    g.validate();
    top = increment = g.bb;
    lastPrice.fill(-1);
    live = (1 << g.n) - 1;
    behind = pending = live;
    paid[0] = std::min(g.sb, g.stacks[0]);
    paid[1] = std::min(g.bb, g.stacks[1]);
    for (int p = 0; p < 2; ++p) if (paid[p] == g.stacks[p]) behind &= ~bit(p);
    advance(2 % g.n, g.n);
  }

  // -1 fold, 0 check/call, positive means raise to that total investment.
  std::vector<int> menu(const Config& g) const {
    if (actor < 0) return {};
    std::vector<int> a;
    if (paid[actor] < top) a.push_back(-1);
    a.push_back(0);
    if (raises >= g.cap || count(behind) < 2 || g.stacks[actor] <= top) return a;
    // Multiple short shoves can cumulatively reopen an earlier caller.
    if (lastPrice[actor] >= 0 && top - lastPrice[actor] < increment) return a;
    for (int z : g.sizes)
      if (z >= top + increment && z <= g.stacks[actor]) a.push_back(z);
    if (g.shove && a.back() != g.stacks[actor]) a.push_back(g.stacks[actor]);
    return a;
  }
  std::string label(int action) const {
    if (action < 0) return "F";
    if (action > 0) return "R" + std::to_string(action);
    return paid[actor] == top ? "X" : "C";
  }
  // Called only with menu entries during tree construction.
  State after(const Config& g, int action) const {
    State t = *this;
    int me = bit(actor);
    t.pending &= ~me;
    if (action < 0) {
      t.live &= ~me;
      t.behind &= ~me;
    } else {
      if (action > 0) {
        ++t.raises;
        t.increment = std::max(increment, action - top);
        t.top = action;
        t.pending = behind & ~me;
      }
      t.lastPrice[actor] = t.paid[actor] = std::min(g.stacks[actor], t.top);
      if (t.paid[actor] == g.stacks[actor]) t.behind &= ~me;
    }
    t.advance(actor + 1, g.n);
    return t;
  }
};

// Read-only pot layers. A single-contributor layer automatically refunds an
// unmatched wager. Folded chips stay in the layer, folded hands cannot win.
struct Layer { int amount, eligible; };
struct Terminal {
  Chips paid;
  std::vector<Layer> pots;
  Terminal(const Chips& committed, int live, int n) : paid(committed) {
    if (count(live) == 1) {
      int total = 0;
      for (int p = 0; p < n; ++p) total += paid[p];
      pots.push_back({total, live});
      return;
    }
    int previous = 0;
    for (;;) {
      int next = std::numeric_limits<int>::max(), payers = 0;
      for (int p = 0; p < n; ++p) if (paid[p] > previous) {
        next = std::min(next, paid[p]);
        payers |= bit(p);
      }
      if (!payers) break;
      require((payers & live) != 0, "pot with no eligible player");
      pots.push_back({(next - previous) * count(payers), payers & live});
      previous = next;
    }
  }

  double payoff(int p, const Chips& ranks) const {
    double result = -paid[p];
    for (auto pot : pots) if (pot.eligible & bit(p)) {
      int ties = 1;
      for (int m = pot.eligible & ~bit(p); m; m &= m - 1) {
        int other = ranks[__builtin_ctz(unsigned(m))];
        if (other > ranks[p]) { ties = 0; break; }
        if (other == ranks[p]) ++ties;
      }
      if (ties) result += double(pot.amount) / ties;
    }
    return result;
  }
};

struct Rng {
  uint64_t state;
  uint64_t next() {
    uint64_t x = (state += 0x9e3779b97f4a7c15ULL);
    x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9ULL;
    x = (x ^ (x >> 27)) * 0x94d049bb133111ebULL;
    return x ^ (x >> 31);
  }
  double uniform() { return (next() >> 11) * 0x1.0p-53; }
  int card(uint64_t& dead) {
    for (;;) {
      uint64_t x = next();
      if (x < uint64_t(-52) % 52) continue;
      int c = x % 52;
      uint64_t b = uint64_t(1) << c;
      if (!(dead & b)) { dead |= b; return c; }
    }
  }
};

struct Combo { int a, b, bucket; double cdf; };
struct Range {
  std::vector<Combo> entries;
  int buckets = 0;
  std::array<short,52*52> key{};
  bool uniform = true;
  double firstWeight = 0;
  bool fullDeck() const { return uniform && entries.size() == 1326; }
  void add(int a, int b, int k, double w) {
    require(0 <= a && a < b && b < 52 && k >= 0 && k < 1326 &&
            w > 0 && w <= 1, "invalid combo, bucket or weight");
    if (entries.empty()) firstWeight = w;
    uniform = uniform && (firstWeight == w);
    require(key[52*a+b] == 0,"duplicate combo");
    key[52*a+b] = short(k + 1);
    double last = entries.empty() ? 0 : entries.back().cdf;
    require(w + last > last, "weight below supported precision");
    entries.push_back({a,b,k,last + w});
    buckets = std::max(buckets, k + 1);
  }
  const Combo& sample(Rng& r) const {
    const double x = r.uniform() * entries.back().cdf;
    auto i = std::upper_bound(entries.begin(), entries.end(), x,
                              [](double u, const Combo& e) { return u < e.cdf; });
    return i == entries.end() ? entries.back() : *i;
  }
};

struct Deal {
  Chips bucket{}, ranks{};
  int hole[seats][2]{};
  int board[5]{};
};
struct Dealer {
  Range ranges[seats];
  uint64_t attempts = 0;
  bool direct = true;
  Deal draw(Rng& rng, int n) {
    Deal d;
    for (int tries = 0; tries < 100000; ++tries) {
      ++attempts;
      uint64_t used = 0;
      int p = 0;
      for (; p < n; ++p) {
        if (direct && ranges[p].fullDeck()) continue;
        const Combo& h = ranges[p].sample(rng);
        uint64_t mask = (uint64_t(1) << h.a) | (uint64_t(1) << h.b);
        if (used & mask) break; // Reject the entire tuple, not just this seat.
        used |= mask;
        d.bucket[p] = h.bucket;
        d.hole[p][0] = h.a;
        d.hole[p][1] = h.b;
      }
      if (p != n) continue;
      // Equal-weight full ranges leave the same number of legal completions
      // after every compatible weighted tuple. Deal those seats last.
      if (direct) for (p = 0; p < n; ++p) if (ranges[p].fullDeck()) {
        int a = rng.card(used), b = rng.card(used);
        if (a > b) std::swap(a,b);
        d.hole[p][0] = a;
        d.hole[p][1] = b;
        d.bucket[p] = ranges[p].key[52*a+b] - 1;
      }
      int cards[7];
      for (int j = 0; j < 5; ++j) d.board[j] = cards[j] = rng.card(used);
      for (p = 0; p < n; ++p) {
        cards[5] = d.hole[p][0];
        cards[6] = d.hole[p][1];
        d.ranks[p] = hand_rank(cards, 7);
      }
      return d;
    }
    throw std::runtime_error("no compatible deal in 100000 attempts; check range overlap");
  }
};
}  // namespace preflop
