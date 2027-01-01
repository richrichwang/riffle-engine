// Kernel for the "search" modes of the MIT Pokerbots 2026 player.
// One translation unit: the candidate kernel (equity, belief, price table)
// plus Riffle's river DCFR kernel, which this file drives on the six-card
// board of Toss or Hold'em. Only public cards, the caller's own two cards and
// public action likelihoods cross this API. No opponent card has a path in.
#include "../engine23/kernel.cpp"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <vector>

// The solver keeps its state in file-level variables and exports short C
// names. Keep both private to this library.
#define RIFFLE_NATIVE
#pragma GCC visibility push(hidden)
namespace rsolve {
#include "../../research/solver/wasm/river.cpp"
}  // namespace rsolve

namespace search25 {
using rsolve::Combo;
using rsolve::Node;
constexpr int BINS = 5, PAIRS = 52 * 52, MAX_ACTIONS = 6, MAX_NODES = 4096, HEADER = 8;

inline uint64_t bit(int c) { return 1ULL << c; }

inline bool distinct(const int* cards, int n, uint64_t& seen) {
  for (int i = 0; i < n; ++i) {
    if (cards[i] < 0 || cards[i] > 51 || (seen & bit(cards[i]))) return false;
    seen |= bit(cards[i]);
  }
  return true;
}

// Made-hand percentile bins among every pair the first n public cards allow.
// Tied ranks share a bin, so the order of ties cannot matter.
void public_buckets(const int* board, int n, unsigned char* table) {
  struct Pair { int rank, id; };
  static thread_local Pair list[1326];
  uint64_t dead = 0;
  ::Cards shared;
  for (int k = 0; k < n; ++k) {
    dead |= bit(board[k]);
    shared.add(board[k]);
  }
  int count = 0;
  for (int a = 0; a < 52; ++a) if (!(dead & bit(a)))
    for (int b = 0; b < a; ++b) if (!(dead & bit(b))) {
      auto h = shared;
      h.add(a);
      h.add(b);
      list[count++] = {h.rank(), a * 52 + b};
    }
  std::sort(list, list + count, [](const Pair& x, const Pair& y) {
    return x.rank != y.rank ? x.rank < y.rank : x.id < y.id;
  });
  for (int i = 0; i < count;) {
    int end = i + 1;
    while (end < count && list[end].rank == list[i].rank) ++end;
    const unsigned char bin = (unsigned char)((i + end) * BINS / (2 * count));
    while (i < end) table[list[i++].id] = bin;
  }
}

// Likelihood that a seat holding {a, b, t} exposed t. Seat 1 tosses first
// and sees two public cards. Seat 0 replies and sees three.
double toss_weight(const int* board, int seat, int a, int b, double low) {
  const int t = board[3 - seat];
  if (seat == 1) return ::observed(a, b, t, low, 0);
  int triple[] = {a, b, t};
  double p[3];
  ::response(triple, board, low, p);
  return 3 * p[2];
}

// Public belief over one seat's two hidden cards on the river: the discard
// prior times one likelihood factor per betting street, by strength bin,
// normalised and then mixed with `floor` of the uniform range.
// factors = 5 preflop bins, then 5 each for the 4-, 5- and 6-card board.
int range(const int* board, int seat, double low, double floor, const double* factors,
          double* weights) {
  static thread_local unsigned char table[3][PAIRS];
  for (int j = 4; j <= 6; ++j) public_buckets(board, j, table[j - 4]);
  uint64_t dead = 0;
  for (int k = 0; k < 6; ++k) dead |= bit(board[k]);
  const int t = board[3 - seat];
  std::fill(weights, weights + PAIRS, 0.0);
  double total = 0;
  int count = 0;
  for (int a = 0; a < 52; ++a) if (!(dead & bit(a)))
    for (int b = 0; b < a; ++b) if (!(dead & bit(b))) {
      const int id = a * 52 + b;
      double w = toss_weight(board, seat, a, b, low) * factors[::pre_bin(a, b, t)];
      for (int j = 4; j <= 6; ++j) w *= factors[BINS * (j - 3) + table[j - 4][id]];
      weights[id] = w;
      total += w;
      ++count;
    }
  if (!(total > 0) || !std::isfinite(total)) return 0;
  for (int a = 0; a < 52; ++a) if (!(dead & bit(a)))
    for (int b = 0; b < a; ++b) if (!(dead & bit(b))) {
      double& w = weights[a * 52 + b];
      w = (1 - floor) * w / total + floor / count;
    }
  return count;
}

// One player's range in the layout the river kernel reads: hands in stable
// showdown order, weights padded to an even length.
struct Side {
  struct Hand { unsigned short a, b, index; int rank; double weight; };
  std::vector<Hand> hands;
  std::vector<Combo> combos;
  std::vector<double> weights;
  unsigned short lookup[PAIRS];

  void fill(const int* board, const double* belief) {
    uint64_t dead = 0;
    ::Cards shared;
    for (int k = 0; k < 6; ++k) {
      dead |= bit(board[k]);
      shared.add(board[k]);
    }
    hands.clear();
    for (int a = 0; a < 52; ++a) if (!(dead & bit(a)))
      for (int b = 0; b < a; ++b) if (!(dead & bit(b))) {
        const double w = belief[a * 52 + b];
        if (!(w > 0)) continue;
        auto h = shared;
        h.add(a);
        h.add(b);
        hands.push_back({(unsigned short)a, (unsigned short)b, (unsigned short)hands.size(),
                         h.rank(), w});
      }
    const size_t n = hands.size();
    std::stable_sort(hands.begin(), hands.end(),
                     [](const Hand& x, const Hand& y) { return x.rank < y.rank; });
    weights.assign((n + 1) & ~size_t{1}, 0.0);
    combos.assign(n, Combo{});
    std::fill_n(lookup, PAIRS, (unsigned short)65535);
    for (size_t i = 0; i < n; ++i) {
      const auto& h = hands[i];
      weights[i] = h.weight;
      lookup[h.a * 52 + h.b] = (unsigned short)i;
      combos[h.index].originalToSorted = (unsigned short)i;
    }
  }
  void prepare(const Side& other) {
    size_t lo = 0, hi = 0;
    const auto& opp = other.hands;
    for (size_t i = 0; i < hands.size(); ++i) {
      const auto& h = hands[i];
      while (lo < opp.size() && opp[lo].rank < h.rank) ++lo;
      while (hi < opp.size() && opp[hi].rank <= h.rank) ++hi;
      auto& c = combos[i];
      c.a = h.a;
      c.b = h.b;
      c.twin = other.lookup[h.a * 52 + h.b];
      c.weakerEnd = (unsigned short)lo;
      c.strongerStart = (unsigned short)hi;
    }
  }
};

// Scratch columns one traversal needs below a node, as the river kernel
// lays them out: one reach column and one value column per action per level.
size_t depth(const Node& node) {
  if (!node.actions) return 0;
  size_t deepest = 0;
  for (unsigned i = 0; i < node.actions; ++i)
    deepest = std::max(deepest, depth(node.children[i]));
  return 1 + node.actions + deepest;
}
}  // namespace search25
#pragma GCC visibility pop

// labels[0] = preflop bin of the three original cards {a, b, third}.
// labels[j-3] = public strength bin of {a, b} on the j-card board, j = 4..n.
// Returns the number of labels written, or -1 for invalid cards.
extern "C" int search_labels(const int* board, int n, int a, int b, int third, int* labels) {
  using namespace search25;
  if (!board || !labels || !(n == 0 || (n >= 4 && n <= 6))) return -1;
  uint64_t seen = 0;
  int own[] = {a, b};
  if (!distinct(board, n, seen) || !distinct(own, 2, seen)) return -1;
  if (third < 0 || third > 51 || third == a || third == b) return -1;
  labels[0] = ::pre_bin(a, b, third);
  static thread_local unsigned char table[PAIRS];
  for (int j = 4; j <= n; ++j) {
    public_buckets(board, j, table);
    labels[j - 3] = table[std::max(a, b) * 52 + std::min(a, b)];
  }
  return n < 4 ? 1 : n - 2;
}

// The river belief over one seat's hidden pair, as search_river builds it.
// weights has 2,704 entries indexed by larger card * 52 + smaller card.
// Returns the number of legal pairs, 0 when the weights degenerate, -1 for invalid input.
extern "C" int search_range(const int* board, int seat, double low, double floor,
                            const double* factors, double* weights) {
  using namespace search25;
  uint64_t seen = 0;
  if (!board || !factors || !weights || seat < 0 || seat > 1 || !distinct(board, 6, seen) ||
      !(low >= 0 && low < 1) || !(floor >= 0 && floor <= 1))
    return -1;
  return range(board, seat, low, floor, factors, weights);
}

// Solve one river subgame and return the caller's own strategy.
//   board      six public cards in the order they appeared
//   hero       the caller's two private cards; seat = its seat (0 small blind, 1 big blind)
//   params     low[2], floor[2]: discard prior and uniform share of each seat's range
//   factors    20 per seat: likelihood of that seat's earlier actions by strength bin
//   tree       4 ints per node: actor, actions, amount, first child. A decision has
//              actor 0 or 1 and its children are consecutive. A leaf has zero actions:
//              actor 2 is a showdown, actor 0 or 1 is that seat folding, and amount is
//              what the winner takes from the loser. Node 0 is the root.
//   flags      1 = also measure exploitability, 2 = also value the caller's hand
//   out        [0] iterations run, [1] milliseconds, [2] exploitability in chips or -1,
//              [3] value of the caller's hand in chips or 0, [4], [5] hands in each range,
//              then 6 per node: the caller's action probabilities at its own decisions.
// Returns the iterations run, or a negative code for invalid input.
extern "C" int search_river(const int* board, const int* hero, int seat, const double* params,
                            const double* factors, const int* tree, int count, int iterations,
                            double budget_ms, int flags, double* out) {
  using namespace search25;
  using Clock = std::chrono::steady_clock;
  const auto started = Clock::now();
  if (!board || !hero || !params || !factors || !tree || !out) return -1;
  if (seat < 0 || seat > 1 || count < 1 || count > MAX_NODES || iterations < 1 ||
      iterations > 100000 || !(budget_ms > 0))
    return -1;
  uint64_t seen = 0;
  if (!distinct(board, 6, seen) || !distinct(hero, 2, seen)) return -2;
  for (int s = 0; s < 2; ++s)
    if (!(params[s] >= 0 && params[s] < 1) || !(params[2 + s] >= 0 && params[2 + s] <= 1))
      return -1;

  static thread_local std::vector<double> belief[2];
  static thread_local Side sides[2];
  const int key = std::max(hero[0], hero[1]) * 52 + std::min(hero[0], hero[1]);
  for (int s = 0; s < 2; ++s) {
    belief[s].resize(PAIRS);
    if (!range(board, s, params[s], params[2 + s], factors + 20 * s, belief[s].data())) return -3;
  }
  // The caller's real hand always belongs to its own range.
  if (!(belief[seat][key] > 0)) belief[seat][key] = 1e-9;
  for (int s = 0; s < 2; ++s) sides[s].fill(board, belief[s].data());
  for (int s = 0; s < 2; ++s) sides[s].prepare(sides[1 - s]);
  if (sides[0].hands.empty() || sides[1].hands.empty()) return -3;

  // Rebuild the tree with consecutive children, refusing anything else.
  static thread_local std::vector<Node> nodes;
  nodes.assign(count, Node{});
  std::vector<char> parents(count, 0);
  size_t cells = 0;
  for (int i = 0; i < count; ++i) {
    const int actor = tree[4 * i], actions = tree[4 * i + 1], amount = tree[4 * i + 2],
              first = tree[4 * i + 3];
    Node& v = nodes[i];
    if (actions == 0) {
      if (actor < 0 || actor > 2 || amount <= 0 || amount > 400) return -4;
      v.actor = actor;
      v.amount = amount;
      continue;
    }
    if (actor < 0 || actor > 1 || actions < 1 || actions > MAX_ACTIONS || first <= i ||
        first + actions > count)
      return -4;
    for (int j = 0; j < actions; ++j)
      if (parents[first + j]++) return -4;
    v.actor = actor;
    v.actions = actions;
    v.children = &nodes[first];
    cells += sides[actor].weights.size() * actions;
  }
  for (int i = 1; i < count; ++i)
    if (parents[i] != 1) return -4;
  if (!nodes[0].actions) return -4;

  const size_t width = std::max(sides[0].weights.size(), sides[1].weights.size());
  static thread_local std::vector<double> storage;
  storage.assign(cells * 4 + (1 + depth(nodes[0])) * width, 0.0);
  for (unsigned u = 0; u < 2; ++u)
    rsolve::seat(u, (unsigned)sides[u].hands.size(), sides[u].weights.data(),
                 sides[u].combos.data());
  double* p = storage.data();
  for (auto& v : nodes) {
    if (!v.actions) continue;
    const size_t n = sides[v.actor].weights.size() * v.actions;
    v.policy = p;
    v.regret = p + n;
    v.sums = p + 2 * n;
    v.recent = nullptr;
    v.forecast = p + 3 * n;
    p += 4 * n;
  }
  const double deals = rsolve::begin(&nodes[0], p);
  if (!(deals > 0) || !std::isfinite(deals)) return -3;

  // Predictive discounted CFR, the river solver's schedule: averages weighted
  // by t^7, positive regrets by t^1.5 / (t^1.5 + 1), negative kept at 0.95,
  // forecast step 0.3. The clock is read between iterations only.
  int t = 0;
  auto elapsed = [&] {
    return std::chrono::duration<double, std::milli>(Clock::now() - started).count();
  };
  while (t < iterations) {
    ++t;
    const double power = std::pow((double)t, 1.5);
    rsolve::step(std::pow(t / (t + 1.0), 7.0), 0, power / (power + 1), 4, 0.3, 0.95);
    if (elapsed() >= budget_ms) break;
  }
  rsolve::policy(0);

  const unsigned row = sides[seat].lookup[key];
  const size_t own = sides[seat].weights.size();
  std::fill(out, out + HEADER + (size_t)count * MAX_ACTIONS, 0.0);
  for (int i = 0; i < count; ++i) {
    const Node& v = nodes[i];
    if (!v.actions || (int)v.actor != seat) continue;
    for (unsigned j = 0; j < v.actions; ++j)
      out[HEADER + i * MAX_ACTIONS + j] = v.policy[j * own + row];
  }
  out[2] = -1;
  if (flags & 1) out[2] = (rsolve::evaluate(0, 1) + rsolve::evaluate(1, 1)) / 2;
  if (flags & 2) {
    rsolve::evaluate(seat, 0);
    const auto& other = sides[1 - seat];
    double mass = 0;
    for (size_t i = 0; i < other.hands.size(); ++i) {
      const auto& o = other.hands[i];
      if (o.a != hero[0] && o.a != hero[1] && o.b != hero[0] && o.b != hero[1])
        mass += other.weights[i];
    }
    out[3] = mass > 0 ? rsolve::scratch[row] / mass : 0;
  }
  out[0] = t;
  out[4] = (double)sides[0].hands.size();
  out[5] = (double)sides[1].hands.size();
  out[1] = elapsed();
  for (size_t i = 0; i < HEADER + (size_t)count * MAX_ACTIONS; ++i)
    if (!std::isfinite(out[i])) return -5;
  return t;
}
