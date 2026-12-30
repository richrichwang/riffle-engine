// Build this translation unit instead of equity.cpp for the optional models.
#include "../equity.cpp"

namespace {
constexpr int bins = 5;
constexpr int stride = 52;

// Public strength on each original betting street. Include all legal
// opposing pairs as of that street, without dropping future runout cards.
void buckets(const int* x, int n, unsigned char* table) {
  struct Pair { int rank, id; } candidates[1035];
  uint64_t dead = mask(x[0]) | mask(x[1]);
  Cards board;
  for (int k = 2; k < n+2; ++k) {
    dead |= mask(x[k]);
    board.add(x[k]);
  }
  int count = 0;
  for (int a = 0; a < 52; ++a) if (!(dead & mask(a)))
    for (int b = 0; b < a; ++b) if (!(dead & mask(b))) {
      auto h = board;
      h.add(a);
      h.add(b);
      candidates[count++] = {h.rank(), a * stride + b};
    }
  std::sort(candidates, candidates+count,
            [](const Pair& a, const Pair& b){return a.rank < b.rank;});
  for (int i = 0; i < count;) {
    int end = i + 1;
    while (end < count && candidates[end].rank == candidates[i].rank) ++end;
    const auto bin = (i+end) * bins / (2*count);
    while (i < end) table[candidates[i++].id] = bin;
  }
}

// Coarse three-card strength before the board or discards.
int pre_bin(int a, int b, int c) {
  int ra = a>>2, rb = b>>2, rc = c>>2;
  int pair = (ra==rb) + (ra==rc) + (rb==rc);
  int suited = !((a^b)&3) || !((a^c)&3) || !((b^c)&3);
  int score = ra + rb + rc + 7*pair + 2*suited;
  return (score >= 15) + (score >= 19) + (score >= 23) + (score >= 27);
}
}

// x = two private cards followed by chronological public cards. The
// opponent's undiscarded cards have no input path to this function.
extern "C" void line_equity(const int* x, int n, int active, double low,
                            const double* factors, uint64_t seed, int repeats,
                            double* posterior, double* outcome) {
  unsigned char table[3][stride*stride];
  const int tossed = x[4+active];
  for (int j = 4; j <= n; ++j) buckets(x, j, table[j-4]);
  Random rng{seed ? seed : 1};
  Cards board, hero;
  uint64_t dead = 0;
  for (int i = 0; i < n+2; ++i) {
    dead |= mask(x[i]);
    hero.add(x[i]);
    if (i >= 2) board.add(x[i]);
  }
  double total = 0;
  if (n == 6) repeats = 1;
  for (int a = 0; a < 52; ++a) if (!(dead & mask(a)))
    for (int b = 0; b < a; ++b) if (!(dead & mask(b))) {
      int id = a*stride + b;
      double w = observed(a,b,tossed,low,0);
      if (active == 1) {
        int triplet[] = {a,b,tossed};
        double p[3];
        response(triplet, x+2, low, p);
        w = 3 * p[2];
      }
      w *= factors[pre_bin(a,b,tossed)];
      for (int j = 4; j <= n; ++j) w *= factors[bins*(j-3)+table[j-4][id]];
      posterior[id] = w;
      total += w;
      auto opponent = board;
      opponent.add(a);
      opponent.add(b);
      for (int rep = 0; rep < repeats; ++rep) {
        auto us = hero, them = opponent;
        uint64_t used = dead | mask(a) | mask(b);
        for (int k = n; k < 6; ++k) {
          int v = rng.draw(used);
          us.add(v);
          them.add(v);
        }
        int ours = us.rank(), theirs = them.rank();
        outcome[ours > theirs ? 0 : ours == theirs ? 1 : 2] += w / repeats;
      }
    }
  for (int i = 0; i < stride*stride; ++i) posterior[i] /= total;
  for (int i = 0; i < 3; ++i) outcome[i] /= total;
}

// Called only after an opponent has revealed two cards at showdown.
extern "C" void line_labels(const int* x, int active, int a, int b, int* labels) {
  unsigned char table[stride*stride];
  labels[0] = pre_bin(a,b,x[4+active]);
  for (int j = 4; j <= 6; ++j) {
    buckets(x,j,table);
    labels[j-3] = table[std::max(a,b)*stride + std::min(a,b)];
  }
}
