#pragma once
// Map the kernel's two-lane operations to GCC/Clang vectors (x86-64, arm64).
// Comparison lanes are all bits set or zero. memcpy avoids alias/alignment UB.
using v128_t = double __attribute__((vector_size(16)));
using Mask = long long __attribute__((vector_size(16)));
static inline v128_t wasm_f64x2_splat(double x) { return v128_t{x, x}; }
static inline v128_t wasm_v128_load(const double* p) {
  v128_t v;
  __builtin_memcpy(&v, p, 16);
  return v;
}
static inline void wasm_v128_store(double* p, v128_t x) { __builtin_memcpy(p, &x, 16); }
static inline v128_t wasm_f64x2_add(v128_t x, v128_t y) { return x + y; }
static inline v128_t wasm_f64x2_sub(v128_t x, v128_t y) { return x - y; }
static inline v128_t wasm_f64x2_mul(v128_t x, v128_t y) { return x * y; }
static inline v128_t wasm_f64x2_div(v128_t x, v128_t y) { return x / y; }
static inline v128_t wasm_f64x2_pmax(v128_t x, v128_t y) { return x < y ? y : x; }
static inline v128_t wasm_f64x2_gt(v128_t x, v128_t y) {
  auto mask = x > y;
  v128_t v;
  __builtin_memcpy(&v, &mask, 16);
  return v;
}
static inline v128_t wasm_v128_bitselect(v128_t x, v128_t y, v128_t m) {
  Mask mask;
  __builtin_memcpy(&mask, &m, 16);
  return mask ? x : y;
}
