// Turn-to-river batches for the wide flop engine. The host validates the game,
// maps turn hands to stable strength order and allocates private wasm32 memory.
// Each call evaluates every river and every legal action for one turn history.
#include <wasm_simd128.h>
using U32 = unsigned;
using U16 = unsigned short;
using F = double;
using V = v128_t;
struct Combo {
  U16 a, b, twin, originalToSorted, weakerEnd, strongerStart;
};
struct Seat {
  U32 count, width, offset;
  Combo* rows;
  U16* parent;
  // Only the representative hands have training rows. On an aliased
  // board, physical[i].twin holds the representative strategy index
  // for this particular physical combo; rows[k].twin stays a blocker.
  U32 full;
  Combo* physical;
  U32 index(U32 i) const { return full == count ? i : physical[i].twin; }
};
struct Board {
  Seat seats[2];
  U32 copies;
  U16* extra[2];
};
// Strategy sums are always nonnegative. The optional short format uses
// all eight exponent bits and eight fraction bits. Keep regret precision
// unchanged; action selection in training never reads an average.
#ifdef SMALL_SUMS
using Sum = U16;
#else
using Sum = float;
#endif
struct Node {
  U32 actor, actions;
  Node* children;
  float* regret;
  Sum* sums;
  float* forecast;
  F amount;
};
static_assert(sizeof(Node) == 32 && sizeof(Board) == 68 && sizeof(Combo) == 12);
extern "C" unsigned char __heap_base;
extern "C" U32 base() { return (U32)&__heap_base; }
static Seat* seats;
static U32 width;
static bool compactMode;
static F discount, positiveFactor, negativeFactor, forecastWeight;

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
      const Combo& o = villain.physical[j];
      const F w = reach[villain.index(j++)];
      total += w;
      blocked[o.a] += w;
      blocked[o.b] += w;
    }
    out[k] = total - blocked[h.a] - blocked[h.b];
  }
  __builtin_memset(blocked, 0, sizeof(blocked));
  total = 0;
  j = villain.full;
  for (U32 k = hero.count; k-- > 0;) {
    const Combo& h = hero.rows[k];
    while (j > h.strongerStart) {
      const Combo& o = villain.physical[--j];
      const F w = reach[villain.index(j)];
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
  for (U32 i = 0; i < villain.full; ++i) {
    const U32 j = villain.physical[i].originalToSorted;
    const Combo& o = villain.physical[j];
    const F w = reach[villain.index(j)];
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

static inline V splat(F x) { return wasm_f64x2_splat(x); }
static inline V load(const F* p) { return wasm_v128_load(p); }
static inline void store(F* p, V x) { wasm_v128_store(p, x); }
static inline V add(V x, V y) { return wasm_f64x2_add(x, y); }
static inline V mul(V x, V y) { return wasm_f64x2_mul(x, y); }
static inline V positive(V x) { return wasm_f64x2_pmax(splat(0), x); }

static inline V read(const float* p) {
  return wasm_f64x2_promote_low_f32x4(wasm_v128_load64_zero(p));
}
template<bool packed>
static inline V policyRead(const float* p) {
  V bits = wasm_v128_load64_zero(p);
  if (packed) bits = wasm_v128_and(bits, wasm_i32x4_splat(0xffff0000));
  return wasm_f64x2_promote_low_f32x4(bits);
}
static inline void write(float* p, V v) {
  wasm_v128_store64_lane(p, wasm_f32x4_demote_f64x2_zero(v), 0);
}
#ifdef SMALL_SUMS
static inline V read(const U16* p) {
  V lanes = wasm_u32x4_extend_low_u16x8(wasm_v128_load32_zero(p));
  return wasm_f64x2_promote_low_f32x4(wasm_i32x4_shl(lanes, 15));
}
template<bool packed>
static inline V policyRead(const U16* p) { return read(p); }
static inline void write(U16* p, V v) {
  V bits = wasm_f32x4_demote_f64x2_zero(v);
  V lanes = wasm_u32x4_shr(wasm_i32x4_add(bits, wasm_i32x4_splat(0x4000)), 15);
  wasm_v128_store32_lane(p, wasm_u16x8_narrow_i32x4(lanes,lanes), 0);
}
#endif
static inline V sub(V a, V b) { return wasm_f64x2_sub(a, b); }
static inline V probability(V x, V y) {
  auto total = add(positive(x), positive(y));
  return wasm_v128_bitselect(wasm_f64x2_div(positive(x), total), splat(.5),
                             wasm_f64x2_gt(total, splat(0)));
}
template<bool packed>
static inline void update(float* r, Sum* s, float* forecast, V action, V result, V mass) {
  auto delta = sub(action, result);
  auto tiny = mul(splat(0x1p-44), wasm_f64x2_pmax(wasm_f64x2_abs(action), wasm_f64x2_abs(result)));
  delta = wasm_v128_and(delta, wasm_f64x2_gt(wasm_f64x2_abs(delta), tiny));
  V prev = wasm_v128_load64_zero(r);
  if (packed) prev = wasm_i32x4_shl(prev, 16);
  auto next = add(wasm_f64x2_promote_low_f32x4(prev), delta);
  auto value = mul(next, wasm_v128_bitselect(splat(positiveFactor), splat(negativeFactor),
                                             wasm_f64x2_gt(next, splat(0))));
  // Two independent bfloat16 lanes in each word. Round magnitude at the
  // midpoint before shifting and keep the reach-weighted average in f32.
  if (packed) {
    V reg = wasm_f32x4_demote_f64x2_zero(value);
    V pred = wasm_f32x4_demote_f64x2_zero(add(value, mul(splat(forecastWeight), delta)));
    V lanes = wasm_i32x4_shuffle(reg, pred, 0, 4, 1, 5);
    V rounded = wasm_i32x4_add(lanes, wasm_i32x4_splat(0x8000));
    V both = wasm_i16x8_shuffle(rounded, rounded, 1, 3, 5, 7, 1, 3, 5, 7);
    wasm_v128_store64_lane(r, both, 0);
  } else {
    write(r, value);
    // Only the next strategy sees the extrapolation. Keep the accumulator clean.
    if (forecastWeight > 0) write(forecast, add(value, mul(splat(forecastWeight), delta)));
  }
  write(s, mul(add(read(s), mass), splat(discount)));
}
// For a player facing a bet the first two actions are fold and call.
// Fold mass and showdown share the same opponent reach on the player's
// update. Finish the ascending sweep to obtain card removal for folds.
// On the opponent update accumulate the two different reaches in SIMD.
template <bool mine, bool aliases>
static inline void responseRows(Node& d, U32 u, const F* fold, const F* call, F* left, F* right) {
  const Seat& hero = seats[u];
  const Seat& villain = seats[1 - u];
  const F loss = (mine ? -1. : 1.) * d.children[0].amount;
  const F stake = d.children[1].amount;
  F blocked[52] = {}, total = 0;
  V paired[52], accum = splat(0);
  if (!mine) __builtin_memset(paired, 0, sizeof(paired));
  U32 j = 0;
  auto advance = [&](U32 end) {
    while (j < end) {
      const Combo& o = villain.physical[j];
      if (mine) {
        const F w = call[aliases ? o.twin : j];
        total += w;
        blocked[o.a] += w;
        blocked[o.b] += w;
      } else {
        const V v = wasm_f64x2_make(call[aliases ? o.twin : j], fold[aliases ? o.twin : j]);
        accum = add(accum, v);
        paired[o.a] = add(paired[o.a], v);
        paired[o.b] = add(paired[o.b], v);
      }
      ++j;
    }
  };
  for (U32 k = 0; k < hero.count; ++k) {
    const auto& h = hero.rows[k];
    advance(h.weakerEnd);
    right[k] = mine ? total - blocked[h.a] - blocked[h.b]
                    : wasm_f64x2_extract_lane(sub(sub(accum, paired[h.a]), paired[h.b]), 0);
  }
  advance(villain.full);
  F high[52] = {}, stronger = 0;
  for (U32 k = hero.count; k-- > 0;) {
    const auto& h = hero.rows[k];
    while (j > h.strongerStart) {
      const Combo& o = villain.physical[--j];
      const F w = call[aliases ? o.twin : j];
      stronger += w;
      high[o.a] += w;
      high[o.b] += w;
    }
    const F compatible =
        mine ? total - blocked[h.a] - blocked[h.b]
             : wasm_f64x2_extract_lane(sub(sub(accum, paired[h.a]), paired[h.b]), 1);
    const F f = (compatible + (h.twin == 65535 ? 0. : fold[h.twin])) * loss;
    const F c = (right[k] - (stronger - high[h.a] - high[h.b])) * stake;
    if (mine) {
      left[k] = f;
      right[k] = c;
    } else
      left[k] = f + c;
  }
  if (hero.width != hero.count) left[hero.count] = right[hero.count] = 0;
}
template <bool mine>
static inline void response(Node& d, U32 u, const F* fold, const F* call, F* left, F* right) {
  const Seat& q = seats[1-u];
  if (q.full == q.count) responseRows<mine, false>(d,u,fold,call,left,right);
  else responseRows<mine, true>(d,u,fold,call,left,right);
}
static inline bool facing(const Node& d) {
  return !d.children[0].actions && d.children[0].actor == d.actor && !d.children[1].actions &&
         d.children[1].actor == 2;
}

enum Mode { Train, Average, Best, Packed };
template <Mode mode>
static void walk(Node& d, U32 u, const F* own, const F* opp, F* out, F* layer);

// A check with two or three bet sizes, or a fold/call with one or two
// raises. Keep the full row in registers, propagate all opponent reaches
// in the same pass and update every action while the row EV is live.
template <U32 A, Mode mode>
static inline void trainMenu(Node& d, U32 u, const F* own, const F* opp, F* out, F* layer) {
  constexpr bool packed = mode == Packed;
  const Seat& seat = seats[d.actor];
  const bool mine = d.actor == u;
  const U32 n = seats[u].width, m = seat.width;
  float *r = d.regret + A * seat.offset;
  Sum *s = d.sums + A * seat.offset;
  float* source = !packed && d.forecast ? d.forecast + A * seat.offset : r;
  F *policy = layer + width, *values = policy + A * width, *child = values + A * width;
  for (U32 k = 0; k < m; k += 2) {
    V x[A], sum = splat(0);
    for (U32 j = 0; j < A; ++j) {
      x[j] = positive(policyRead<packed>(source + j * m + k));
      sum = add(sum, x[j]);
    }
    V valid = wasm_f64x2_gt(sum, splat(0));
    for (U32 j = 0; j < A; ++j) {
      V w = wasm_v128_bitselect(wasm_f64x2_div(x[j], sum), splat(1. / A), valid);
      store(policy + j * width + k, mine ? w : mul(load(opp + k), w));
    }
  }
  const bool pair = facing(d) && (packed || compactMode);
  if (!mine) {
    if (pair) response<false>(d, u, policy, policy + width, out, values);
    for (U32 j = pair ? 2 : 0; j < A; ++j) {
      walk<mode>(d.children[j], u, own, policy + j * width, j ? values : out, child);
      if (j)
        for (U32 k = 0; k < n; k += 2) store(out + k, add(load(out + k), load(values + k)));
    }
    return;
  }
  if (pair) response<true>(d, u, opp, opp, values, values + width);
  for (U32 j = pair ? 2 : 0; j < A; ++j) {
    if (d.children[j].actions)
      for (U32 k = 0; k < n; k += 2)
        store(layer + k, mul(load(own + k), load(policy + j * width + k)));
    walk<mode>(d.children[j], u, layer, opp, values + j * width, child);
  }
  for (U32 k = 0; k < n; k += 2) {
    V x[A], w[A], v = splat(0);
    for (U32 j = 0; j < A; ++j) {
      x[j] = load(values + j * width + k);
      w[j] = load(policy + j * width + k);
      V term = mul(x[j], w[j]);
      v = j ? add(v, term) : term;
    }
    store(out + k, v);
    for (U32 j = 0; j < A; ++j) {
      U32 i = j * n + k;
      update<packed>(r + i, s + i, source + i, x[j], v, mul(load(own + k), w[j]));
    }
  }
}

template <Mode mode>
static void walk(Node& d, U32 u, const F* own, const F* opp, F* out, F* layer) {
  constexpr bool packed = mode == Packed;
  constexpr bool train = mode == Train || packed;
  const auto n = seats[u].width;
  const auto a = d.actions;
  if (!a) {
    if (d.actor == 2)
      showdown(u, opp, out, d.amount);
    else
      compatible(u, opp, out, d.actor == u ? -d.amount : d.amount);
    if (n != seats[u].count) out[n - 1] = 0;
    return;
  }
  const bool mine = d.actor == u;
  const bool maximize = mode == Best && mine;
  const auto& seat = seats[d.actor];
  const auto size = seat.width;
  float* r = d.regret + seat.offset * a;
  Sum* s = d.sums + seat.offset * a;
  auto* source = [&]() {
    if constexpr (train) return !packed && d.forecast ? d.forecast + seat.offset * a : r;
    else return s;
  }();
  F *next = layer, *policy = next + width, *values = policy + width * a,
    *child = values + width * a;
  if (a == 2) {
    const bool leaf = mine && !d.children[0].actions && !d.children[1].actions;
    F* second = policy + width;
    if (!maximize && !leaf) {
      for (U32 k = 0; k < size; k += 2) {
        auto w = probability(policyRead<packed>(source + k), policyRead<packed>(source + size + k));
        if (mine) store(policy + k, w);
        if (!mine || train) {
          auto reach = load((mine ? own : opp) + k);
          store(next + k, mul(w, reach));
          store(second + k, mul(sub(splat(1), w), reach));
        }
      }
    }
    F *lhs = values, *rhs = values + width;
    const bool pair = train && (packed || compactMode) && facing(d);
    if (!mine) {
      if (pair) return response<false>(d, u, next, second, out, rhs);
      walk<mode>(d.children[0], u, own, next, out, child);
      walk<mode>(d.children[1], u, own, second, rhs, child);
      for (U32 k = 0; k < n; k += 2) store(out + k, add(load(out + k), load(rhs + k)));
      return;
    }
    if (pair)
      response<true>(d, u, opp, opp, lhs, rhs);
    else {
      walk<mode>(d.children[0], u, next, opp, lhs, child);
      walk<mode>(d.children[1], u, second, opp, rhs, child);
    }
    for (U32 k = 0; k < n; k += 2) {
      auto l = load(lhs + k), h = load(rhs + k);
      if (maximize) {
        store(out + k, wasm_f64x2_pmax(l, h));
        continue;
      }
      auto x = policyRead<packed>(source + k), y = policyRead<packed>(source + n + k);
      auto w = leaf ? probability(x, y) : load(policy + k);
      auto z = sub(splat(1), w);
      auto v = add(mul(w, l), mul(z, h));
      store(out + k, v);
      if constexpr (train) {
        auto reach = load(own + k);
        update<packed>(r + k, s + k, source + k, l, v, mul(w, reach));
        update<packed>(r + n + k, s + n + k, source + n + k, h, v, mul(z, reach));
      }
    }
    return;
  }
  if (train && a == 3) return trainMenu<3, mode>(d, u, own, opp, out, layer);
  if (train && a == 4) return trainMenu<4, mode>(d, u, own, opp, out, layer);
  // Arbitrary menus, including raises. Only the updating player needs
  // separate child values for regret matching.
  if (!maximize)
    for (U32 k = 0; k < size; k += 2) {
      V sum = splat(0);
      for (U32 j = 0; j < a; ++j) sum = add(sum, positive(policyRead<packed>(source + j * size + k)));
      for (U32 j = 0; j < a; ++j) {
        V x = positive(policyRead<packed>(source + j * size + k));
        store(policy + j * width + k, wasm_v128_bitselect(wasm_f64x2_div(x, sum), splat(1.0 / a),
                                                          wasm_f64x2_gt(sum, splat(0))));
      }
    }
  for (U32 j = 0; j < a; ++j) {
    F *mix = policy + j * width, *v = values + j * width;
    if (!mine || train)
      for (U32 k = 0; k < size; k += 2)
        store(next + k, mul(load((mine ? own : opp) + k), load(mix + k)));
    walk<mode>(d.children[j], u, mine ? next : own, mine ? opp : next, v, child);
    for (U32 k = 0; k < n; k += 2) {
      V x = load(v + k);
      if (mine && !maximize) x = mul(x, load(mix + k));
      if (j) x = maximize ? wasm_f64x2_pmax(load(out + k), x) : add(load(out + k), x);
      store(out + k, x);
    }
  }
  if constexpr (train) if (mine)
    for (U32 j = 0; j < a; ++j)
      for (U32 k = 0; k < n; k += 2) {
        auto i = j * n + k;
        update<packed>(r + i, s + i, source + i, load(values + j * width + k), load(out + k),
               mul(load(own + k), load(policy + j * width + k)));
      }
}

// The check/bet, fold/call river occurs in many different histories. For
// each hand propagate three showdown reaches and two fold reaches at once.
// SIMD lanes identify different terminal actions during the sweeps and
// adjacent private hands in the two policy updates.
template<bool packed> struct Binary {
  float *r;
  Sum* s;
  float* source;
  U32 n;
  Binary(Node& node, const Seat& seat)
      : r(node.regret + 2 * seat.offset),
        s(node.sums + 2 * seat.offset),
        source(!packed && node.forecast ? node.forecast + 2 * seat.offset : r),
        n(seat.width) {}
  V mix(U32 k) const { return probability(policyRead<packed>(source + k), policyRead<packed>(source + n + k)); }
  V apply(U32 k, V w, V reach, V l, V h) const {
    V z = sub(splat(1), w);
    V v = add(mul(w, l), mul(z, h));
    update<packed>(r + k, s + k, source + k, l, v, mul(w, reach));
    update<packed>(r + n + k, s + n + k, source + n + k, h, v, mul(z, reach));
    return v;
  }
};
static inline V lo(V x, V y) { return wasm_i64x2_shuffle(x, y, 0, 2); }
static inline V hi(V x, V y) { return wasm_i64x2_shuffle(x, y, 1, 3); }
static bool singleSize(const Node& d) {
  if (d.actor != 0 || d.actions != 2) return false;
  const Node* a = d.children;
  if (a[0].actions != 2 || a[1].actions != 2 || a[0].children[0].actor != 2) return false;
  const Node& b = a[0].children[1];
  return b.actions == 2 && !b.children[0].actions && b.children[1].actor == 2 &&
         !a[1].children[0].actions && a[1].children[1].actor == 2;
}
template <bool oop, bool packed>
static void fused(Node& d, const F* own, const F* opp, F* out, F* layer) {
  const Seat &hero = seats[oop ? 0 : 1], &villain = seats[oop ? 1 : 0];
  Node &afterCheck = d.children[0], &faceLead = d.children[1], &faceStab = afterCheck.children[1];
  Binary<packed> first(oop ? afterCheck : d, villain), second(oop ? faceLead : faceStab, villain);
  V *show = (V*)layer, *fold = show + width, *won = fold + width, *gain = won + width;
  F *called = (F*)(gain + width), *wonCall = called + width;
  for (U32 k = 0; k < villain.width; k += 2) {
    const V x = first.mix(k), y = second.mix(k), r = load(opp + k);
    V left = mul(x, r), right = mul(sub(splat(1), x), r);
    V foldBet = mul(y, oop ? r : left), callBet = mul(sub(splat(1), y), oop ? r : left);
    V b = oop ? right : callBet;
    show[k] = lo(left, b);
    show[k + 1] = hi(left, b);
    V f = oop ? right : foldBet, g = oop ? foldBet : right;
    fold[k] = lo(f, g);
    fold[k + 1] = hi(f, g);
    store(called + k, oop ? callBet : right);
  }
  // Compatible mass for both folds. Keep the original range summation order.
  V blocked[52] = {}, sum = splat(0);
  for (U32 k = 0; k < villain.count; k++) {
    U32 i = villain.rows[k].originalToSorted;
    const auto& o = villain.rows[i];
    V v = fold[i];
    sum = add(sum, v);
    blocked[o.a] = add(blocked[o.a], v);
    blocked[o.b] = add(blocked[o.b], v);
  }
  const V penalties = wasm_f64x2_make(faceStab.children[0].amount * (oop ? -1 : 1),
                                      faceLead.children[0].amount * (oop ? 1 : -1));
  for (U32 k = 0; k < hero.count; k++) {
    const auto& h = hero.rows[k];
    auto x = sub(sub(sum, blocked[h.a]), blocked[h.b]);
    if (h.twin != 65535) x = add(x, fold[h.twin]);
    gain[k] = mul(x, penalties);
  }
  const V amounts = wasm_f64x2_make(afterCheck.children[0].amount, faceStab.children[1].amount);
  F cards[52] = {};
  for (U32 pass = 0; pass < 2; pass++) {
    __builtin_memset(blocked, 0, sizeof(blocked));
    __builtin_memset(cards, 0, sizeof(cards));
    sum = splat(0);
    F total = 0;
    U32 j = pass ? villain.count : 0;
    for (U32 z = 0; z < hero.count; ++z) {
      U32 k = pass ? hero.count - 1 - z : z;
      const auto& h = hero.rows[k];
      U32 end = pass ? h.strongerStart : h.weakerEnd;
      while (j != end) {
        U32 idx = pass ? --j : j++;
        const auto& o = villain.rows[idx];
        V v = show[idx];
        F w = called[idx];
        sum = add(sum, v);
        total += w;
        blocked[o.a] = add(blocked[o.a], v);
        cards[o.a] += w;
        blocked[o.b] = add(blocked[o.b], v);
        cards[o.b] += w;
      }
      V x = sub(sub(sum, blocked[h.a]), blocked[h.b]);
      F y = total - cards[h.a] - cards[h.b];
      if (pass) {
        won[k] = mul(sub(won[k], x), amounts);
        wonCall[k] = (wonCall[k] - y) * faceLead.children[1].amount;
      } else {
        won[k] = x;
        wonCall[k] = y;
      }
    }
  }
  Binary<packed> a(oop ? d : afterCheck, hero), b(oop ? faceStab : faceLead, hero);
  for (U32 k = 0; k < hero.width; k += 2) {
    V x = a.mix(k), y = b.mix(k), r = load(own + k);
    V check = lo(won[k], won[k + 1]), stab = hi(won[k], won[k + 1]), lead = load(wonCall + k);
    V f = lo(gain[k], gain[k + 1]), g = hi(gain[k], gain[k + 1]);
    if (oop) {
      auto v = b.apply(k, y, mul(r, x), f, stab);
      store(out + k, a.apply(k, x, r, add(check, v), add(g, lead)));
    } else {
      auto v = a.apply(k, x, r, check, add(f, stab));
      store(out + k, add(v, b.apply(k, y, r, g, lead)));
    }
  }
}

// Before the first OOP update every river strategy is uniform, including
// the opponent's strategy. For one board/history the utility at every
// leaf is therefore an affine combination of just two vectors. Compute
// compatible mass and signed showdown mass once, then propagate scalar
// coefficients. The IP update immediately afterwards sees the trained
// OOP response and must use the ordinary alternating traversal.
struct Payoff {
  F win, fold;
  V eval(V w, V f) const { return add(mul(w,splat(win)),mul(f,splat(fold))); }
};
static Payoff opening(Node& d, const F* own, const F* win, const F* fold,
                      F self, F other, Payoff* stack) {
  const U32 a = d.actions;
  if (!a) {
    F x = d.amount * other;
    return d.actor == 2 ? Payoff{x,0} : Payoff{0,d.actor ? x : -x};
  }
  const bool mine = d.actor == 0;
  const F p = 1. / a, reach = mine ? self*p : self;
  Payoff v = {};
  for (U32 j=0; j<a; ++j) {
    const auto x = opening(d.children[j],own,win,fold,reach,mine ? other : other*p,stack+a);
    stack[j] = x;
    v.win += mine ? x.win*p : x.win;
    v.fold += mine ? x.fold*p : x.fold;
  }
  if (mine) {
    const auto& seat = seats[0];
    for (U32 k=0; k<seat.width; k+=2) {
      const V w = load(win+k), f = load(fold+k), value = v.eval(w,f);
      const V mass = mul(load(own+k),splat(reach * discount));
      for (U32 j=0; j<a; ++j) {
        const V x = stack[j].eval(w,f);
        V diff = sub(x,value);
        const V eps = mul(splat(0x1p-44),wasm_f64x2_pmax(wasm_f64x2_abs(x),wasm_f64x2_abs(value)));
        diff = wasm_v128_and(diff, wasm_f64x2_gt(wasm_f64x2_abs(diff),eps));
        const V r = mul(diff,wasm_v128_bitselect(splat(positiveFactor),splat(negativeFactor),
                                                  wasm_f64x2_gt(diff,splat(0))));
        const V pred = add(r,mul(splat(forecastWeight),diff));
        V pair = wasm_i32x4_shuffle(wasm_f32x4_demote_f64x2_zero(r),
                                    wasm_f32x4_demote_f64x2_zero(pred),0,4,1,5);
        pair = wasm_i32x4_add(pair,wasm_i32x4_splat(0x8000));
        const U32 idx = a*seat.offset + j*seat.width + k;
        wasm_v128_store64_lane(d.regret+idx,wasm_i16x8_shuffle(pair,pair,1,3,5,7,1,3,5,7),0);
        write(d.sums+idx,mass);
      }
    }
  }
  return v;
}

extern "C" void batch(Node* root, Board* boards, U32 count, U32 u, U32 mode, F* data, U32 stride,
                      F pos, F avg, F neg, F prediction, U32 compact) {
  const bool initial = compact == 2 && mode == Train && !u && root->actions;
  compactMode = compact;
  forecastWeight = mode == Train ? prediction : 0;
  width = stride;
  positiveFactor = pos;
  discount = avg;
  negativeFactor = neg;
  F *out = data + 2 * stride, *own = out + stride, *opp = own + stride, *v = opp + stride,
    *layer = v + stride;
  __builtin_memset(out, 0, stride * sizeof(F));
  const bool fast = mode == Train && singleSize(*root);
  for (U32 i = 0; i < count; ++i) {
    const Board& b = boards[i];
    seats = boards[i].seats;
    const Seat &p = seats[u], &q = seats[1 - u];
    if (mode == Train)
      for (U32 k = 0; k < p.full; ++k) own[p.index(k)] = data[p.parent[k]];
    for (U32 k = 0; k < q.full; ++k) opp[q.index(k)] = data[stride + q.parent[k]];
    if (initial) {
      F *win = layer, *fold = layer+stride;
      showdown(0,opp,win,1);
      compatible(0,opp,fold,1);
      if (p.width != p.count) win[p.count] = fold[p.count] = 0;
      // Existing scratch holds (1 + 2*actions) * stride doubles per level.
      // Reuse own layer after the two mass vectors. Stride is at least two.
      auto z = opening(*root,own,win,fold,1,1,reinterpret_cast<Payoff*>(fold+stride));
      for (U32 k=0; k<p.width; k+=2) store(v+k,z.eval(load(win+k),load(fold+k)));
    } else if (fast && p.full == p.count && q.full == q.count) {
      if (compact && prediction > 0) {
        if (!u) fused<true, true>(*root, own, opp, v, layer);
        else fused<false, true>(*root, own, opp, v, layer);
      } else {
        if (!u) fused<true, false>(*root, own, opp, v, layer);
        else fused<false, false>(*root, own, opp, v, layer);
      }
    } else if (mode == Train && compact && prediction > 0)
      walk<Packed>(*root, u, own, opp, v, layer);
    else if (mode == Train)
      walk<Train>(*root, u, own, opp, v, layer);
    else if (mode == Average)
      walk<Average>(*root, u, own, opp, v, layer);
    else
      walk<Best>(*root, u, own, opp, v, layer);
    for (U32 k = 0; k < p.full; ++k) out[p.parent[k]] += v[p.index(k)];
    for (U32 j = 0; j < b.copies; ++j)
      for (U32 k = 0; k < p.full; ++k) out[b.extra[u][p.full * j + k]] += v[p.index(k)];
  }
  for (U32 k = 0; k < stride; ++k) out[k] *= 1.0 / 44;
}
// A turn all-in has no remaining strategy. Count wins minus losses once
// per compatible private pair. Parent maps include each symmetry copy.
// Each cell is an exact integer in [-44,44]. The result must still be
// multiplied by the current opposing reach on every visit.
extern "C" void prepareAllIns(Board* boards, U32 count, float* matrix, U32 columns) {
  for (U32 i = 0; i < count; ++i) {
    const auto& b = boards[i];
    const Seat &p = b.seats[0], &q = b.seats[1];
    for (U32 c = 0; c <= b.copies; ++c) {
      const U16* pi = c ? b.extra[0] + (c - 1) * p.full : p.parent;
      const U16* qi = c ? b.extra[1] + (c - 1) * q.full : q.parent;
      for (U32 k = 0; k < p.full; ++k) {
        const Combo& h = p.physical[k];
        float* row = matrix + pi[k] * columns;
        for (U32 j = 0; j < q.full; ++j) {
          const Combo& other = q.physical[j];
          if ((h.a == other.a) | (h.a == other.b) | (h.b == other.a) | (h.b == other.b)) continue;
          row[qi[j]] += int(j < h.weakerEnd) - int(j >= h.strongerStart);
        }
      }
    }
  }
}
extern "C" void allIn(const float* matrix, U32 rows, U32 columns, U32 u, F* data, U32 stride,
                      F amount) {
  const F* opp = data + stride;
  F* out = data + 2 * stride;
  const F scale = amount / 44.;
  if (!u) {
    for (U32 k = 0; k < rows; ++k) {
      const float* row = matrix + k * columns;
      V acc = splat(0);
      for (U32 j = 0; j < columns; j += 2) acc = add(acc, mul(read(row + j), load(opp + j)));
      out[k] = (wasm_f64x2_extract_lane(acc, 0) + wasm_f64x2_extract_lane(acc, 1)) * scale;
    }
  } else {
    __builtin_memset(out, 0, columns * sizeof(F));
    for (U32 k = 0; k < rows; ++k) {
      if (opp[k] == 0) continue;
      const V mass = splat(opp[k]);
      const float* row = matrix + k * columns;
      for (U32 j = 0; j < columns; j += 2)
        store(out + j, sub(load(out + j), mul(mass, read(row + j))));
    }
    for (U32 j = 0; j < columns; j += 2) store(out + j, mul(load(out + j), splat(scale)));
  }
}
