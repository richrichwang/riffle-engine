// 2023 variant of the existing competition evaluator. Reuse Riffle's C++
// card masks, ranking table, tie handling and private sampling stream.
#include "../../equity.cpp"

namespace {
bool red(int c) { return (c & 3) == 1 || (c & 3) == 2; }

int score(const Cards& h) {
  // Long runs can produce simultaneous flushes in two suits. The shared
  // 2026 evaluator is optimized for at most eight cards, so retain the best.
  int best = h.rank();
  for (auto m : h.suits) {
    if (__builtin_popcount(m) < 5) continue;
    const int s = table.straight[m] ? (8 << 20) | table.straight[m]
                                    : (5 << 20) | table.five[m];
    best = std::max(s, best);
  }
  return best;
}

double prior(int a, int b, double pressure) {
  if (!pressure) return 1.;
  const int x = a >> 2, y = b >> 2;
  const double quality = (x + y) / 24. + .32 * (x == y) +
                         .06 * (((a ^ b) & 3) == 0) + .03 * (std::abs(x-y) == 1);
  return .04 + std::exp(pressure * 6 * (quality - .72));
}
}  // namespace

extern "C" int rank_run(const int* ids, int n) {
  Cards h;
  for (int i = 0; i < n; ++i) h.add(ids[i]);
  return score(h);
}

extern "C" double river_share(const int* ids, int street, uint64_t seed,
                              double pre_bet, double post_bet) {
  Random rng{seed ? seed : 1};
  Cards hero, board;
  uint64_t dead = 0;
  for (int i = 0; i < 2 + street; ++i) {
    dead |= mask(ids[i]);
    hero.add(ids[i]);
    if (i >= 2) board.add(ids[i]);
  }
  struct Holding {
    int a, b, rank;
    double w;
  };
  Holding range[1225];
  int n = 0;
  double mass = 0.;
  for (int a = 0; a < 52; ++a) {
    if (dead & mask(a)) continue;
    for (int b = 0; b < a; ++b) {
      if (dead & mask(b)) continue;
      auto other = board;
      other.add(a);
      other.add(b);
      double w = prior(a, b, pre_bet);
      mass += w;
      range[n++] = {a, b, street ? score(other) : 0, w};
    }
  }
  if (post_bet > 0.) {
    std::sort(range, range+n, [](const Holding& a, const Holding& b) {
      return a.rank < b.rank;
    });
    double below = 0.;
    for (int i = 0; i < n;) {
      int end = i;
      double same = 0.;
      while (end < n && range[end].rank == range[i].rank) same += range[end++].w;
      const double percentile = (below + .5 * same) / mass;
      const double factor = .09 + std::exp(post_bet * 7 * (percentile - .85));
      while (i < end) range[i++].w *= factor;
      below += same;
    }
  }
  const bool terminal = street >= 5 && !red(ids[street+1]);
  const int fixed = terminal ? score(hero) : 0;
  double sum = 0., total = 0.;
  for (int i = 0; i < n; ++i) {
    auto [a,b,rank,w] = range[i];
    total += w;
    if (terminal) {
      sum += w * share(fixed, rank);
      continue;
    }
    // Condition on each possible hand. The game continues through every red
    // card at street five or later and stops on the next black card.
    for (int sample = 0; sample < 3; ++sample) {
      auto us = hero, them = board;
      them.add(a);
      them.add(b);
      uint64_t taken = dead | mask(a) | mask(b);
      int k = street, card;
      do {
        card = rng.draw(taken);
        us.add(card);
        them.add(card);
        ++k;
      } while (k < 5 || red(card));
      sum += w * share(score(us),score(them)) / 3.;
    }
  }
  return sum / total;
}
