// Lookahead for MIT Pokerbots 2026. Card IDs are 4 * rank + suit, deuce = 0.
#include <algorithm>
#include <cmath>
#include <cstdint>

namespace {
int high(unsigned m) { return 31 - __builtin_clz(m); }
struct Lookup {
  int five[8192]{}, straight[8192]{};
  Lookup() {
    for (unsigned m = 1; m < 8192; ++m) {
      int x = m;
      for (int shift = 16; x && shift >= 0; shift -= 4) {
        int r = high(x);
        five[m] |= r << shift;
        x ^= 1 << r;
      }
      unsigned run = m & (m << 1) & (m << 2) & (m << 3) & (m << 4);
      if (run)
        straight[m] = high(run);
      else if ((m & 0x100f) == 0x100f)
        straight[m] = 3;
    }
  }
};
const Lookup table;

struct Cards {
  unsigned suits[4]{};
  void add(int c) { suits[c & 3] |= 1u << (c >> 2); }
  int rank() const {
    auto a = suits[0], b = suits[1], c = suits[2], d = suits[3];
    unsigned all = a | b | c | d;
    // With at most eight cards, a flush and a full house can coexist.
    unsigned flush = 0;
    for (auto m : suits)
      if (__builtin_popcount(m) >= 5) flush = m;
    if (table.straight[flush]) return (8 << 20) | table.straight[flush];
    auto four = a & b & c & d;
    if (four) {
      int r = high(four);
      return (7 << 20) | (r << 4) | high(all ^ (1u << r));
    }
    auto three = (a & b & (c | d)) | (c & d & (a | b)),
         pairs = (a & b) | (c & d) | ((a | b) & (c | d));
    if (three) {
      int r = high(three);
      auto other = pairs ^ (1u << r);
      if (other) return (6 << 20) | (r << 4) | high(other);
    }
    if (flush) return (5 << 20) | table.five[flush];
    if (table.straight[all]) return (4 << 20) | table.straight[all];
    if (three) {
      int r = high(three);
      return (3 << 20) | (r << 8) | (table.five[all ^ three] >> 12);
    }
    if (pairs) {
      int r = high(pairs);
      pairs ^= 1u << r;
      all ^= 1u << r;
      if (pairs) {
        int second = high(pairs);
        return (2 << 20) | (r << 8) | (second << 4) | high(all ^ (1u << second));
      }
      return (1 << 20) | (r << 12) | (table.five[all] >> 8);
    }
    return table.five[all];
  }
};

struct Random {
  uint64_t state;
  uint32_t next() {
    state ^= state >> 12;
    state ^= state << 25;
    state ^= state >> 27;
    return (state * 2685821657736338717ULL) >> 32;
  }
  int draw(uint64_t& used) {
    for (;;) {
      int id = (uint64_t(next()) * 52) >> 32;
      uint64_t bit = 1ULL << id;
      if (!(used & bit)) {
        used |= bit;
        return id;
      }
    }
  }
};
double share(int us, int them) { return us > them ? 1 : us == them ? .5 : 0; }

// Smooth preflop likelihood for increasingly strong action. No player identifiers.
double pre(int a, int b, int c, double pressure) {
  if (!pressure) return 1;
  int x = a >> 2, y = b >> 2, z = c >> 2;
  double quality = (x + y + z) / 36. + .23 * ((x == y) + (x == z) + (y == z)) +
                   .045 * (((a ^ b) & 3) == 0 || ((a ^ c) & 3) == 0 || ((b ^ c) & 3) == 0);
  return .04 + std::exp(pressure * 6 * (quality - .72));
}
bool smallest(int a, int b, int c) { return (a >> 2) <= std::min(b >> 2, c >> 2); }
double observed(int a, int b, int t, double low, double pressure) {
  int ties = 1 + ((t >> 2) == (a >> 2)) + ((t >> 2) == (b >> 2));
  return pre(a, b, t, pressure) * (1 - low + (smallest(t, a, b) ? 3 * low / ties : 0));
}
int toss(const int* h, Random& rng, double low) {
  if (rng.next() >= low * 4294967296.) return rng.next() % 3;
  int i = 0;
  for (int j = 1; j < 3; j++)
    if ((h[j] >> 2) < (h[i] >> 2)) i = j;
  return i;
}
uint64_t mask(int card) { return 1ULL << card; }
}  // namespace

extern "C" int hand_rank(const int* cards, int count) {
  Cards h;
  for (int i = 0; i < count; ++i) h.add(cards[i]);
  return h.rank();
}

extern "C" void estimate(const int* cards, int street, int seat, uint64_t seed, int samples,
                         double low, double pre_bet, double post_bet, double* out) {
  Random rng{seed ? seed : 1};
  int hole = street <= 3 ? 3 : 2;
  uint64_t dead = 0;
  Cards hero, board;
  for (int i = 0; i < hole + street; i++) {
    dead |= mask(cards[i]);
    hero.add(cards[i]);
    if (i >= hole) board.add(cards[i]);
  }
  double sum[3]{}, total = 0;
  if (street < 4) {
    for (int i = 0; i < samples; i++) {
      uint64_t used = dead;
      // Preflop and first discarder have not yet seen the opponent's public card.
      int h[3] = {rng.draw(used), rng.draw(used), street == 3 ? cards[5] : rng.draw(used)};
      auto them = board, us = hero;
      if (!street) {
        for (int j = 0; j < 2; j++) {
          int v = rng.draw(used);
          us.add(v);
          them.add(v);
        }
      }
      for (auto v : h) them.add(v);
      double w = pre(h[0], h[1], h[2], pre_bet);
      if (street == 3)
        w = observed(h[0], h[1], h[2], low, pre_bet);
      else
        us.add(h[toss(h, rng, low)]);
      for (int j = 0; j < 2; j++) {
        int v = rng.draw(used);
        us.add(v);
        them.add(v);
      }
      int rank = us.rank();
      // Our exposed card is still available to us. Reuse the same hidden cards
      // and runout to estimate the cost of giving each candidate to the opponent.
      if (!street) {
        them.add(cards[toss(cards, rng, .85)]);
        sum[0] += w * share(rank, them.rank());
      } else
        for (int j = 0; j < 3; j++) {
          auto other = them;
          other.add(cards[j]);
          sum[j] += w * share(rank, other.rank());
        }
      total += w;
    }
  } else {
    // All possible holdings, no sampling of river opponents. Tilt by made-hand
    // percentile *before* dealing future cards, splitting rank ties equally.
    struct Holding {
      int a, b, score;
      double weight;
    };
    Holding range[1035];
    int n = 0;
    double mass = 0;
    int shown = cards[hole + 2 + seat];
    for (int a = 0; a < 52; ++a)
      if (!(dead & mask(a)))
        for (int b = 0; b < a; ++b)
          if (!(dead & mask(b))) {
            auto other = board;
            other.add(a);
            other.add(b);
            double w = observed(a, b, shown, low, pre_bet);
            mass += w;
            range[n++] = {a, b, post_bet ? other.rank() : 0, w};
          }
    if (post_bet) {
      std::sort(range, range + n, [](auto& a, auto& b) { return a.score < b.score; });
      double below = 0;
      for (int i = 0; i < n;) {
        int end = i;
        double same = 0;
        while (end < n && range[end].score == range[i].score) same += range[end++].weight;
        double percentile = (below + .5 * same) / mass;
        double factor = .09 + std::exp(post_bet * 7 * (percentile - .85));
        while (i < end) range[i++].weight *= factor;
        below += same;
      }
    }
    int hero_rank = hero.rank();
    for (int i = 0; i < n; i++) {
      auto [a, b, score, w] = range[i];
      auto other = board;
      other.add(a);
      other.add(b);
      if (street == 6)
        sum[0] += w * share(hero_rank, other.rank());
      else {
        int repeats = std::max(1, samples / n);
        for (int rep = 0; rep < repeats; ++rep) {
          auto us = hero, them = other;
          uint64_t used = dead | mask(a) | mask(b);
          for (int k = street; k < 6; ++k) {
            int v = rng.draw(used);
            us.add(v);
            them.add(v);
          }
          sum[0] += w * share(us.rank(), them.rank()) / repeats;
        }
      }
      total += w;
    }
  }
  for (int i = 0; i < 3; i++) out[i] = sum[i] / total;
}
