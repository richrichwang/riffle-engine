// Thin, file-free bridge to Riffle's native river kernel. Training uses the
// check/shove subgame. A zero iteration count requests features only.
#include <algorithm>
#include <array>
#include <cmath>
#include <vector>

#define RIFFLE_NATIVE
#include "../solver/wasm/river.cpp"

extern "C" int hand_rank(const int* cards, int count);
namespace {
constexpr int B = 8;

struct Row {
  unsigned long long dead;
  int index, strength;
  double w, mass = 0, win = 0, tie = 0;
  double equity() const { return mass ? (win + .5*tie)/mass : .5; }
};
struct Side {
  std::vector<Row> rows;
  std::vector<Combo> combos;
  std::vector<double> weights;
  double sum = 0;

  void prepare(const Side& opp) {
    const int n = int(rows.size());
    weights.resize(n + (n&1));
    combos.resize(n);
    unsigned short lo = 0, hi = 0;
    for (int i = 0; i < n; ++i) {
      const Row& h = rows[i];
      auto& c = combos[i];
      c.a = __builtin_ctzll(h.dead);
      c.b = 63 - __builtin_clzll(h.dead);
      c.twin = 65535;
      c.originalToSorted = i; // input for the kernel is already in strength order
      while (lo < opp.rows.size() && opp.rows[lo].strength < h.strength) ++lo;
      while (hi < opp.rows.size() && opp.rows[hi].strength <= h.strength) ++hi;
      for (auto j = lo; j < hi; ++j)
        if (h.dead == opp.rows[j].dead) c.twin = j;
      c.weakerEnd = lo;
      c.strongerStart = hi;
      weights[i] = h.w;
    }
  }
};

// The first player's chip EV is .5 + the kernel's zero-sum EV in pot units.
// Read vector outputs before evaluating the other player.
double solve(Side* sides, double spr, int steps, double* out) {
  const int n = int(std::max(sides[0].rows.size(),sides[1].rows.size()) + 1) & ~1;
  std::vector<double> buf(42*n);
  F* next = buf.data();
  Node start{}, edges[8]{};
  auto pair = [&](Node& d, U32 actor, Node* children) {
    d.actor = actor;
    d.actions = 2;
    d.children = children;
    d.policy = next;
    d.regret = next+2*n;
    d.sums = next+4*n;
    d.forecast = next+6*n;
    next += 8*n;
  };
  pair(start, 0, edges);
  pair(edges[0], 1, edges+2);  // check
  pair(edges[1], 1, edges+4);  // facing a shove
  edges[2].actor = 2;
  edges[2].amount = .5;
  pair(edges[3], 0, edges+6);  // check, shove
  for (int i : {4,6}) {
    edges[i].actor = i == 4 ? 1 : 0;
    edges[i].amount = .5;
    edges[i+1].actor = 2;
    edges[i+1].amount = .5 + spr;
  }
  for (int u = 0; u < 2; ++u) {
    sides[u].prepare(sides[1-u]);
    auto& s = sides[u];
    seat(u, U32(s.rows.size()), s.weights.data(), s.combos.data());
  }
  ::begin(&start,next);
  double gap = 0;
  for (int i = 1; i <= steps; ++i) {
    const double pos = std::pow(i,1.4);
    step(std::pow(i/(i+1.),7),0.,pos/(1+pos),4,.3,.95);
    if (i == steps || i%64 == 0) {
      policy(0);
      gap = (evaluate(0,1)+evaluate(1,1))*.5;
      if (gap < .000005) break;
    }
  }
  for (int u = 0; u < 2; ++u) {
    evaluate(u, 0);
    int i = 0;
    for (const Row& h : sides[u].rows) {
      out[h.index] = h.mass ? .5 + scratch[i]/h.mass : .5;
      ++i;
    }
  }
  return gap;
}

// Ordered equity distributions incorporate position, board texture and the
// weights of hands that remain viable after removing the current combo.
void features(const Side& own, const Side& opp, int seat, double spr, double* data) {
  double ownHist[B]{}, oppHist[B]{};
  auto bin = [](double q) { return std::clamp(int(q*B),0,B-1); };
  for (const auto& h : own.rows) ownHist[bin(h.equity())] += h.w/own.sum;
  for (const auto& h : opp.rows) oppHist[bin(h.equity())] += h.w/opp.sum;
  for (const auto& h : own.rows) {
    double* row = data + (10+3*B)*h.index;
    row[0] = seat;
    row[1] = spr;
    row[2] = h.equity();
    row[3] = h.mass ? h.tie/h.mass : 0;
    row[4] = h.mass/opp.sum;
    row[5] = h.w/own.sum;
    row[6] = row[7] = 0;
    for (const auto& y : own.rows) {
      row[6] += (y.strength < h.strength) * y.w/own.sum;
      row[7] += (y.strength == h.strength) * y.w/own.sum;
    }
    row[8] = h.equity() <= 1e-12;
    row[9] = h.equity() >= 1-1e-12;
    std::copy_n(ownHist,B,row+10);
    std::copy_n(oppHist,B,row+10+B);
    auto* blocked = row+10+2*B;
    std::fill_n(blocked,B,0.);
    for (const auto& y : opp.rows)
      if (y.dead & h.dead) blocked[bin(y.equity())] += y.w/opp.sum;
  }
}
} // namespace

// Python passes already-validated array lengths and card IDs. Every output
// row is in the original concatenated [oop,ip] order. Dead mass is zero.
extern "C" __attribute__((visibility("default"))) double encode(
    const int* cards, const int* hand, const double* weight, int left, int right,
    double spr, int steps, double* x, double* mass, double* value, int* ranks) {
  Side sides[2];
  int c[7];
  std::copy_n(cards,5,c);
  for (int i = 0; i < left+right; ++i) {
    Side& s = sides[i >= left];
    c[5] = hand[2*i]; c[6] = hand[2*i+1];
    unsigned long long bits = (1ULL<<c[5]) | (1ULL<<c[6]);
    ranks[i] = hand_rank(c,7);
    s.rows.push_back({bits,i,ranks[i],weight[i]});
    s.sum += weight[i];
  }
  for (auto& s : sides)
    std::sort(s.rows.begin(), s.rows.end(), [](const Row& a, const Row& b) {
      return a.strength < b.strength || (a.strength == b.strength && a.dead < b.dead);
    });
  double total = 0;
  for (auto& a : sides[0].rows)
    for (auto& b : sides[1].rows) {
      if (a.dead & b.dead) continue;
      a.mass += b.w; b.mass += a.w;
      if (a.strength > b.strength) a.win += b.w;
      else if (a.strength < b.strength) b.win += a.w;
      else {a.tie += b.w; b.tie += a.w;}
      total += a.w*b.w;
    }
  if (!(total>0)) return -1;
  for (int u = 0; u < 2; ++u) {
    for (const auto& h : sides[u].rows) mass[h.index] = h.w*h.mass/total;
    features(sides[u],sides[1-u],u,spr,x);
  }
  return steps ? solve(sides,spr,steps,value) : 0;
}
