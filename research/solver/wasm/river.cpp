// Freestanding wasm32 DCFR. The host validates cards, constructs the betting tree,
// and leases private scratch memory for this solve. Nothing crosses the JS
// boundary during a traversal. Player vectors are in stable showdown order.
#ifdef RIFFLE_NATIVE
#include "../nativeSimd.hpp"
#define RIFFLE_LOCAL thread_local
#else
#include <wasm_simd128.h>
#define RIFFLE_LOCAL
#endif

using U32 = unsigned;
using U16 = unsigned short;
using F = double;
using V = v128_t;
struct Combo {
  U16 a, b, twin, originalToSorted, weakerEnd, strongerStart;
};
struct Seat {
  U32 count, width;
  F* weights;
  Combo* rows;
};
// wasm.ts lays out the same records in little-endian memory. Zero actions
// indicates a terminal, with actor 2 for showdown or the folder for a fold.
struct Node {
  U32 actor, actions;
  Node* children;
  // recent is the optional second average. The forecast never enters an average.
  F *policy, *regret, *sums, *recent, *forecast;
  F amount;
};
#ifndef RIFFLE_NATIVE
static_assert(sizeof(Node) == 40 && sizeof(Combo) == 12);
extern "C" unsigned char __heap_base;
extern "C" U32 base() { return (U32)&__heap_base; }
#endif
static RIFFLE_LOCAL Seat seats[2];
static RIFFLE_LOCAL Node* root;
static RIFFLE_LOCAL F* scratch;
static RIFFLE_LOCAL U32 width;
static RIFFLE_LOCAL bool refresh, opening;
static RIFFLE_LOCAL F prediction;
static RIFFLE_LOCAL F negativeFactor, deals, averageDiscount, recentDiscount, lastPositive = 1.0;

extern "C" void seat(U32 u, U32 n, F* w, Combo* data) { seats[u] = {n, (n + 1) & ~1u, w, data}; }

// Preserve original range order for every scalar reduction in the TS reference.
// The second sweep starts at the *strongest* hand. Leave tied ranks out of both.
static inline void showdown(U32 u, const F* reach, F* out, F amount) {
  const auto& hero = seats[u];
  const auto& villain = seats[1 - u];
  F blocked[52] = {};
  F total = 0;
  U32 j = 0;
  for (U32 k = 0; k < hero.count; ++k) {
    const Combo& h = hero.rows[k];
    while (j < h.weakerEnd) {
      const Combo& o = villain.rows[j];
      const F w = reach[j++];
      total += w;
      blocked[o.a] += w;
      blocked[o.b] += w;
    }
    out[k] = total - blocked[h.a] - blocked[h.b];
  }
  __builtin_memset(blocked, 0, sizeof(blocked));
  total = 0;
  j = villain.count;
  for (U32 k = hero.count; k-- > 0;) {
    const Combo& h = hero.rows[k];
    while (j > h.strongerStart) {
      const Combo& o = villain.rows[--j];
      const F w = reach[j];
      total += w;
      blocked[o.a] += w;
      blocked[o.b] += w;
    }
    out[k] = (out[k] - (total - blocked[h.a] - blocked[h.b])) * amount;
  }
}

static void compatible(U32 u, const F* reach, F* out, F amount) {
  const auto& hero = seats[u];
  const auto& villain = seats[1 - u];
  F blocked[52] = {};
  F total = 0;
  for (U32 i = 0; i < villain.count; ++i) {
    const U32 j = villain.rows[i].originalToSorted;
    const Combo& o = villain.rows[j];
    const F w = reach[j];
    total += w;
    blocked[o.a] += w;
    blocked[o.b] += w;
  }
  for (U32 k = 0; k < hero.count; ++k) {
    const Combo& h = hero.rows[k];
    // Include the identical combination once after subtracting both cards.
    const F twin = h.twin == 65535 ? 0.0 : reach[h.twin];
    out[k] = (total - blocked[h.a] - blocked[h.b] + twin) * amount;
  }
}

// Initialize only the first policy. Zero regrets and average accumulators
// stay untouched. Split a fixed amount of aggression among legal sizes.
static void initializePolicy(Node& d, U32 u) {
  const U32 a = d.actions, n = seats[u].width;
  if (!a) return;
  if (d.actor == u) {
    const bool facing = !d.children[0].actions && d.children[0].actor == u;
    for (U32 j = 0; j < n; ++j) {
      if (a == 1) {
        d.policy[j] = 1;
        continue;
      }
      F e = j < seats[u].count && scratch[j] > 0 ? 0.5 * (1 + scratch[width + j] / scratch[j])
                                                 : 0.5;
      e = e < 0 ? 0 : e > 1 ? 1 : e;
      const F tail = __builtin_fabs(e - 0.38) * 1.8;
      const F b = 0.45 * (0.25 + 1.5 * tail);
      const F bet = b > 0.99 ? 0.99 : b;
      const F raise = a == 2 ? 0 : 0.2 * (0.2 + 2 * tail * tail);
      const F f = 0.9 - 1.2 * e;
      const F fold = (1 - raise) * (f < 0.01 ? 0.01 : f);
      d.policy[j] = facing ? fold : 1 - bet;
      for (U32 k = 1; k < a; ++k)
        d.policy[k * n + j] =
            facing ? (k == 1 ? 1 - fold - raise : raise / (a - 2)) : bet / (a - 1);
    }
  }
  for (U32 k = 0; k < a; ++k) initializePolicy(d.children[k], u);
}

static F weighted(U32 u, const F* values) {
  const auto& s = seats[u];
  F result = 0;
  for (U32 i = 0; i < s.count; ++i) {
    const U32 k = s.rows[i].originalToSorted;
    result += values[k] * s.weights[k];
  }
  return result;
}

extern "C" F begin(Node* first, F* temp) {
  root = first;
  // Reused kernels must start like a fresh module before the first normalize.
  lastPositive = 1;
  opening = false;
  refresh = true;
  scratch = temp;
  width = seats[0].width > seats[1].width ? seats[0].width : seats[1].width;
  compatible(0, seats[1].weights, scratch, 1);
  deals = weighted(0, scratch);
  return deals;
}

static inline V splat(F x) { return wasm_f64x2_splat(x); }
static inline V load(const F* p) { return wasm_v128_load(p); }
static inline void store(F* p, V x) { wasm_v128_store(p, x); }
static inline V add(V x, V y) { return wasm_f64x2_add(x, y); }
static inline V mul(V x, V y) { return wasm_f64x2_mul(x, y); }
static inline V positive(V x) { return wasm_f64x2_pmax(splat(0), x); }

// Legacy schedules apply the discount on the next iteration’s first normalization.
// The second seat must still see the *undiscounted* new regrets of the first.
template <bool Discount>
static inline V read(F* p) {
  V x = load(p);
  if (Discount) {
    x = mul(x, wasm_v128_bitselect(splat(lastPositive), splat(0.5), wasm_f64x2_gt(x, splat(0))));
    store(p, x);
  }
  return positive(x);
}

template <bool Discount>
static void normalize(Node& d, F* source) {
  const U32 n = seats[d.actor].width;
  const U32 a = d.actions;
  F* dest = d.policy;
  V uniform = splat(1.0 / a);
  for (U32 k = 0; k < n; k += 2) {
    if (a == 2 || a == 3) {
      V x = read<Discount>(source + k);
      V y = read<Discount>(source + n + k);
      V z = a == 3 ? read<Discount>(source + n * 2 + k) : splat(0);
      V sum = add(add(x, y), z);
      V valid = wasm_f64x2_gt(sum, splat(0));
      store(dest + k, wasm_v128_bitselect(wasm_f64x2_div(x, sum), uniform, valid));
      store(dest + n + k, wasm_v128_bitselect(wasm_f64x2_div(y, sum), uniform, valid));
      if (a == 3)
        store(dest + n * 2 + k, wasm_v128_bitselect(wasm_f64x2_div(z, sum), uniform, valid));
    } else {
      V sum = splat(0);
      for (U32 j = k; j < n * a; j += n) sum = add(sum, read<Discount>(source + j));
      V valid = wasm_f64x2_gt(sum, splat(0));
      for (U32 j = k; j < n * a; j += n)
        store(dest + j, wasm_v128_bitselect(wasm_f64x2_div(positive(load(source + j)), sum),
                                            uniform, valid));
    }
  }
}

enum Mode { Train, Accelerated, Predictive, Tapered, Best, Average };
template <Mode mode>
static void walk(Node& d, U32 u, const F* own, const F* opp, F* out, F* layer) {
  constexpr bool predicts = mode == Predictive || mode == Tapered;
  constexpr bool training = mode == Train || mode == Accelerated || predicts;
  const U32 n = seats[u].width;
  const U32 a = d.actions;
  if (!a) {
    if (d.actor == 2)
      showdown(u, opp, out, d.amount);
    else
      compatible(u, opp, out, d.actor == u ? -d.amount : d.amount);
    if (n != seats[u].count) out[n - 1] = 0;
    return;
  }
  if (mode == Train) {
    if (u == 0)
      normalize<true>(d, d.regret);
    else if (d.actor == 0)
      normalize<false>(d, d.regret);
  }
  // With the discount fused into the actor's own update, only the
  // opponent's rows have changed since the previous half-step. Seat 0
  // also needs fresh rows on entry and after reading an average policy.
  if ((mode == Accelerated || predicts) && !(opening && u == 0) &&
      (d.actor != u || (refresh && u == 0)))
    normalize<false>(d, predicts ? d.forecast : d.regret);
  F* next = layer;
  F* values = next + width;
  F* deeper = values + a * width;
  if (d.actor != u) {
    const U32 m = seats[d.actor].width;
    for (U32 j = 0; j < a; ++j) {
      const F* p = d.policy + j * m;
      for (U32 k = 0; k < m; k += 2) store(next + k, mul(load(opp + k), load(p + k)));
      walk<mode>(d.children[j], u, own, next, j == 0 ? out : values, deeper);
      if (j != 0)
        for (U32 k = 0; k < n; k += 2) store(out + k, add(load(out + k), load(values + k)));
    }
    return;
  }
  for (U32 j = 0; j < a; ++j) {
    Node& child = d.children[j];
    const F* p = d.policy + j * n;
    if (training && child.actions)
      for (U32 k = 0; k < n; k += 2) store(next + k, mul(load(own + k), load(p + k)));
    walk<mode>(child, u, next, opp, values + j * width, deeper);
  }
  for (U32 k = 0; k < n; k += 2) {
    V result = mode == Best ? load(values + k) : mul(load(values + k), load(d.policy + k));
    for (U32 j = 1; j < a; ++j) {
      V v = load(values + j * width + k);
      if (mode == Best)
        result = wasm_f64x2_pmax(result, v);
      else
        result = add(result, mul(v, load(d.policy + j * n + k)));
    }
    store(out + k, result);
  }
  if (training) {
    for (U32 j = 0; j < a; ++j) {
      for (U32 k = 0; k < n; k += 2) {
        U32 i = j * n + k;
        V change = wasm_f64x2_sub(load(values + j * width + k), load(out + k));
        V updated = add(load(d.regret + i), change);
        if (mode == Accelerated || predicts)
          updated = mul(updated, wasm_v128_bitselect(splat(lastPositive), splat(negativeFactor),
                                                     wasm_f64x2_gt(updated, splat(0))));
        store(d.regret + i, updated);
        if (predicts) store(d.forecast + i, add(updated, mul(splat(prediction), change)));
        V mass = mul(load(own + k), load(d.policy + i));
        const V accumulated = add(load(d.sums + i), mass);
        store(d.sums + i, mul(accumulated, splat(averageDiscount)));
        if (mode == Tapered)
          store(d.recent + i, add(mul(load(d.recent + i), splat(recentDiscount)),
                                  mul(accumulated, splat(recentDiscount - averageDiscount))));
        if (mode == Train && d.recent)
          store(d.recent + i, mul(add(load(d.recent + i), mass), splat(recentDiscount)));
      }
    }
  }
}

// Discount factors come from Math.pow in the caller to preserve exact
// checkpoints across host implementations of the power function.
extern "C" void step(F average, F recent, F positiveFactor, U32 accelerated, F hint, F negative) {
  averageDiscount = average;
  recentDiscount = recent;
  if (accelerated) {
    // 3 requests an equity-based opening. Subsequent steps use mode 2.
    opening = accelerated == 3;
    if (opening)
      for (U32 u = 0; u < 2; ++u) {
        compatible(u, seats[1 - u].weights, scratch, 1);
        showdown(u, seats[1 - u].weights, scratch + width, 1);
        initializePolicy(*root, u);
      }
    prediction = hint;
    negativeFactor = negative;
    lastPositive = positiveFactor;
    for (U32 u = 0; u < 2; ++u) {
      if (accelerated == 5)
        walk<Tapered>(*root, u, seats[u].weights, seats[1 - u].weights, scratch, scratch + width);
      else if (accelerated == 4)
        walk<Predictive>(*root, u, seats[u].weights, seats[1 - u].weights, scratch,
                         scratch + width);
      else
        walk<Accelerated>(*root, u, seats[u].weights, seats[1 - u].weights, scratch,
                          scratch + width);
    }
    refresh = false;
    return;
  }
  for (U32 u = 0; u < 2; ++u)
    walk<Train>(*root, u, seats[u].weights, seats[1 - u].weights, scratch, scratch + width);
  lastPositive = positiveFactor;
}

static void loadAverage(Node& d, U32 recentMask) {
  if (!d.actions) return;
  normalize<false>(d, (recentMask & (1u << d.actor)) ? d.recent : d.sums);
  for (U32 i = 0; i < d.actions; ++i) loadAverage(d.children[i], recentMask);
}

extern "C" void policy(U32 mask) {
  loadAverage(*root, mask);
  refresh = true;
}
extern "C" F evaluate(U32 u, U32 best) {
  if (best)
    walk<Best>(*root, u, seats[u].weights, seats[1 - u].weights, scratch, scratch + width);
  else
    walk<Average>(*root, u, seats[u].weights, seats[1 - u].weights, scratch, scratch + width);
  return weighted(u, scratch) / deals;
}
