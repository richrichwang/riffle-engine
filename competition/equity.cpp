// Lookahead for MIT Pokerbots 2026. Card IDs are 4 * rank + suit, deuce = 0.
#include <algorithm>
#include <cmath>
#include <cstdint>

namespace {
#ifdef RIFFLE_TARGET
#pragma omp declare target
#endif
int high(unsigned m) { return 31 - __builtin_clz(m); }
#ifdef RIFFLE_TARGET
// Device path avoids copying a dynamically initialized global lookup table.
struct DeviceFive {
  int operator[](unsigned m) const {
    int v=0;
    for(int shift=16; m && shift>=0; shift-=4) {
      int r=high(m);
      v|=r<<shift;
      m^=1u<<r;
    }
    return v;
  }
};
struct DeviceStraight {
  int operator[](unsigned m) const {
    unsigned run=m&(m<<1)&(m<<2)&(m<<3)&(m<<4);
    return run ? high(run) : (m&0x100f)==0x100f ? 3 : 0;
  }
};
struct DeviceRanks { DeviceFive five; DeviceStraight straight; };
constexpr DeviceRanks table{};
#else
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
#endif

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
#ifdef RIFFLE_TARGET
#pragma omp end declare target
#endif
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
// The second discarder sees exactly three public cards and its own three.
// Use shared scores so permuting the choices only permutes probabilities.
constexpr int width = 36;
struct Features {
  double x[width]{};
  Features(const int* h, const int* b, int k) {
    const int r = h[k] >> 2, s = h[k] & 3;
    x[r] = 1;
    int dup = 0, suited = 0, pair = 0, same = 0;
    unsigned ranks = 0;
    for (int j = 0; j < 3; ++j) {
      pair += (b[j] >> 2) == r;
      same += (b[j] & 3) == s;
      ranks |= 1u << (b[j] >> 2);
      if (j != k) {
        dup += (h[j] >> 2) == r;
        suited += (h[j] & 3) == s;
      }
    }
    // The exposed first discard can
    // carry different information from the two random public cards.
    x[13 + pair] = 1;
    x[17 + same] = 1;
    x[21 + dup] = 1;
    x[24 + suited] = 1;
    x[27] = ((b[2] >> 2) == r);
    x[28] = ((b[2] & 3) == s);
    x[29] = (__builtin_popcount(ranks) < 3) * r / 12.;
    x[30] = (pair != 0) * r / 12.;
    x[31] = (same >= 2) * r / 12.;
    x[32] = (dup != 0) * r / 12.;
    x[33] = (suited != 0) * same / 3.;
    unsigned windows = 0;
    for (int j = -1; j <= 8; ++j) {
      unsigned window = j < 0 ? 0x100f : (31u << j);
      if ((window & (1u << r)) && !pair) {
        int shared = __builtin_popcount(ranks & window);
        windows += shared >= 2;
        x[35] += shared == 3;
      }
    }
    x[34] = windows;
  }
  double score(const double* weights) const {
    double result = 0;
    for (int i = 0; i < width; ++i) result += weights[i] * x[i];
    return result;
  }
};

void probabilities(const double* scores, double* p) {
  double high = *std::max_element(scores, scores + 3), mass = 0;
  for (int i = 0; i < 3; ++i) mass += p[i] = std::exp(scores[i] - high);
  for (int i = 0; i < 3; ++i) p[i] /= mass;
}

// Distilled with competition/price21/train_reply.cpp. Each score depends
// only on the replying player's cards and the three cards they can see.
constexpr double reply_weights[width] = {
    3.46982979787, 2.81637563405, 2.22601945787, 1.61953457933,
    1.19353239803, 0.723986205453, 0.18032152694, -0.492485684826,
    -1.42253940175, -1.72362586646, -2.28036236562, -2.73250090466,
    -3.57808537623, 5.30533102199, -1.60098564882, -3.67327765098,
    -0.031067722193, 3.80442398595, 2.4906054823, -1.41886075608,
    -4.87616871217, -0.61582161507, 0.61582161507, -9.54097911787e-18,
    -0.0524174126583, 0.0524174126583, -7.65988834861e-16, 0.176539104711,
    0.0428025813822, -0.906077517886, 3.09613132195, 1.69920681145,
    0.0363703937732, 1.18841023297, -0.910366370341, -2.1126988721};

void response(const int* h, const int* public3, double low, double* p) {
  double scores[3];
  for (int i = 0; i < 3; ++i) scores[i] = Features(h, public3, i).score(reply_weights);
  probabilities(scores, p);
  // Leave some mass on the pre-existing lowest-card and uniform model.
  for (int i = 0; i < 3; ++i) {
    double prior = observed(h[(i+1)%3], h[(i+2)%3], h[i], low, 0) / 3.;
    p[i] = .7 * p[i] + .3 * prior;
  }
}

uint64_t mask(int card) { return 1ULL << card; }
}  // namespace

extern "C" int hand_rank(const int* cards, int count) {
  Cards h;
  for (int i = 0; i < count; ++i) h.add(cards[i]);
  return h.rank();
}

extern "C" void reply_distribution(const int* h, const int* board, double low, double* p) {
  response(h, board, low, p);
}

template<bool model>
static void calculate(const int* cards, int street, int seat, uint64_t seed, int samples,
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
      else if (!model || street == 0)
        us.add(h[toss(h, rng, low)]);
      for (int j = 0; j < 2; j++) {
        int v = rng.draw(used);
        us.add(v);
        them.add(v);
      }
      if (model && street == 2) {
        // The reply depends on which first card we expose. Reuse the same
        // hidden triplet and runout across all nine pairs of actions.
        int ranks[3];
        for (int j = 0; j < 3; ++j) {
          auto our = us;
          our.add(h[j]);
          ranks[j] = our.rank();
        }
        for (int j = 0; j < 3; ++j) {
          auto other = them;
          other.add(cards[j]);
          int vs = other.rank();
          int visible[] = {cards[3], cards[4], cards[j]};
          double p[3];
          response(h, visible, low, p);
          for (int k = 0; k < 3; ++k) sum[j] += w * p[k] * share(ranks[k], vs);
        }
        total += w;
        continue;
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
            if (model && seat == 1) {
              // Opponent replied second. Its exposed card sits at board[3].
              // Reweight legal holdings by this same response likelihood.
              int triplet[] = {a, b, shown};
              double p[3];
              response(triplet, cards + hole, low, p);
              w = pre(a, b, shown, pre_bet) * 3 * p[2];
            }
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

extern "C" void estimate(const int* cards, int street, int seat, uint64_t seed, int samples,
                         double low, double pre_bet, double post_bet, double* out) {
  calculate<false>(cards, street, seat, seed, samples, low, pre_bet, post_bet, out);
}

extern "C" void estimate_reply(const int* cards, int street, int seat, uint64_t seed, int samples,
                               double low, double pre_bet, double post_bet, double* out) {
  calculate<true>(cards, street, seat, seed, samples, low, pre_bet, post_bet, out);
}
