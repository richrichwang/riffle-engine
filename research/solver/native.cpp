// Local binary protocol with native.ts. No network, files or JSON dependencies.
// The one file read is /proc/self/status on Linux, for the wide solver's own peak memory.
// Each task owns its ranges, tree and training vectors. Thread-local pointers in
// the shared DCFR kernel are rebound before each board. Only the queue is shared.
#include <algorithm>
#include <array>
#include <map>
#include <chrono>
#include <sys/resource.h>
#if defined(__linux__)
#include <cstdio>
#include <cstdlib>
#include <cstring>
#endif
#if defined(_OPENMP)
#include <omp.h>
#endif
#if defined(__ARM_NEON)
#include <arm_neon.h>
#endif
#include <atomic>
#include <cmath>
#if defined(__GLIBCXX__) && _GLIBCXX_RELEASE >= 11
#include <charconv>
#define RIFFLE_FAST_FORMAT
#endif
#include <exception>
#include <future>
#include <iomanip>
#include <sstream>
#include <string>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <vector>

#define RIFFLE_NATIVE
#include "wasm/river.cpp"

namespace {
constexpr U32 version = 1001;
void require(bool valid, const char* reason) {
  if (!valid) throw std::runtime_error(reason);
}
F number() {
  F x;
  require(std::cin.read(reinterpret_cast<char*>(&x), sizeof(x)) && std::isfinite(x),
          "Truncated or non-finite native input");
  return x;
}
U32 integer(U32 maximum, U32 minimum = 0) {
  const F x = number();
  require(x >= minimum && x <= maximum && x == std::floor(x), "Native integer out of bounds");
  return static_cast<U32>(x);
}
struct Discount {
  F avg, rec, positive;
};
struct Config {
  U32 every;
  bool adaptive;
  U32 accelerated;
  F budget, target;
  std::vector<Discount> schedule;
};
struct Hand {
  U16 a, b, index;
  F rank, weight;
  U32 key() const { return std::min(a, b) * 52 + std::max(a, b); }
};
struct Range {
  std::vector<Hand> hands;
  std::vector<Combo> combos;
  std::vector<F> weights;
  U16 lookup[52 * 52];

  void read() {
    const U32 n = integer(1081, 1);
    hands.resize(n);
    for (U16 i = 0; i < n; ++i) {
      auto& h = hands[i];
      h.a = integer(51);
      h.b = integer(51);
      h.index = i;
      h.rank = number();
      h.weight = number();
      require(h.a != h.b && h.weight >= 0, "Invalid range");
    }
    sortHands();
  }
  void sortHands() {
    const auto n = hands.size();
    weights.resize((n + 1) & ~size_t{1});
    combos.resize(n);
    std::stable_sort(hands.begin(), hands.end(),
                     [](const Hand& a, const Hand& b) { return a.rank < b.rank; });
    std::fill_n(lookup, 52 * 52, U16(65535));
    for (U16 i = 0; i < n; ++i) {
      auto& h = hands[i];
      weights[i] = h.weight;
      require(lookup[h.key()] == 65535, "Duplicate hand");
      lookup[h.key()] = i;
      combos[h.index].originalToSorted = i;
    }
  }
  void prepare(const Range& other) {
    U16 lo = 0, hi = 0;
    const auto& opp = other.hands;
    for (size_t i = 0; i < hands.size(); ++i) {
      const auto& h = hands[i];
      while (lo < opp.size() && opp[lo].rank < h.rank) ++lo;
      while (hi < opp.size() && opp[hi].rank <= h.rank) ++hi;
      auto& c = combos[i];
      c.a = h.a;
      c.b = h.b;
      c.twin = other.lookup[h.key()];
      c.weakerEnd = lo;
      c.strongerStart = hi;
    }
  }
};

struct Job {
  Range ranges[2];
  Node first{};
  std::vector<std::unique_ptr<Node[]>> levels;
  std::vector<Node*> decisions;
  size_t cells = 0, temporary = 0, rows = 0;
  std::vector<F> answer;

  // Only accept a tree, never input-side pointers, node offsets or sizes for scratch.
  size_t readTree(Node& node, U32 depth, size_t& nodeBudget) {
    require(depth <= 128 && nodeBudget > 0, "Tree too deep or too many nodes");
    --nodeBudget;
    node.actor = integer(2);
    node.actions = integer(4096);
    if (node.actions == 0) {
      node.amount = number();
      return 0;
    }
    require(node.actor < 2 && node.actions <= nodeBudget, "Invalid decision");
    decisions.push_back(&node);
    auto& range = ranges[node.actor];
    cells += range.weights.size() * node.actions;
    rows += range.hands.size() * node.actions;
    levels.push_back(std::make_unique<Node[]>(node.actions));
    node.children = levels.back().get();
    size_t deepest = 0;
    for (U32 i = 0; i < node.actions; ++i)
      deepest = std::max(deepest, readTree(node.children[i], depth + 1, nodeBudget));
    return 1 + node.actions + deepest;
  }

  void read(size_t& nodeBudget, size_t& outputBudget) {
    for (auto& range : ranges) range.read();
    for (U32 u = 0; u < 2; ++u) ranges[u].prepare(ranges[1 - u]);
    temporary = (1 + readTree(first, 0, nodeBudget)) *
                std::max(ranges[0].weights.size(), ranges[1].weights.size());
    require(first.actions && 4 * cells + temporary <= (1u << 25),
            "Native task exceeds 256 MiB of training vectors");
    require(rows + 5 <= outputBudget, "Native batch output exceeds 128 MiB");
    outputBudget -= rows + 5;
  }

  void run(const Config& cfg) { run(cfg, step); }

  template <class Update>
  void run(const Config& cfg, Update&& update) {
    // Same padded cell threshold as river.ts, applied per job in a mixed batch.
    const bool predictive = cfg.accelerated >= 4;
    const bool tapered = cfg.accelerated == 5 && cells <= 4096;
    const U32 mode = tapered ? 5 : predictive ? 4 : cfg.accelerated;
    const U32 vectors = tapered ? 5 : cfg.adaptive || predictive ? 4 : 3;
    std::vector<F> storage(cells * vectors + temporary);
    for (U32 u = 0; u < 2; ++u) {
      auto& r = ranges[u];
      seat(u, r.hands.size(), r.weights.data(), r.combos.data());
    }
    F* p = storage.data();
    for (Node* d : decisions) {
      const size_t n = seats[d->actor].width * d->actions;
      d->policy = p;
      d->regret = p + n;
      d->sums = p + 2 * n;
      d->recent = cfg.adaptive || tapered ? p + 3 * n : nullptr;
      d->forecast = predictive ? p + (vectors - 1) * n : nullptr;
      p += n * vectors;
    }
    const F total = ::begin(&first, p);
    require(total > 0 && std::isfinite(total), "Range weights are outside numerical precision");
    F a = 0, b = 0;
    U32 t = 0, mask = 0;
    const bool refined = cfg.accelerated >= 2, stable = cfg.accelerated == 3;
    std::vector<F> snapshot;
    U32 saved = 0, savedMask = 0;
    F bestA = 0, bestB = 0;
    for (const auto& d : cfg.schedule) {
      update(d.avg, d.rec, d.positive, stable && t ? 2 : mode, predictive ? 0.3 : 0,
           predictive ? 0.95
           : refined  ? 0.25
                      : 0.5);
      ++t;
      const bool checkpoint =
          (stable || predictive)
              ? t >= 64 && (!(t & (t - 1)) || (!(t % 3) && !(t / 3 & (t / 3 - 1))))
              : refined && t >= 1024 && !(t & (t - 1));
      const bool test = cfg.target >= 0 && t % cfg.every == 0;
      if (t != cfg.schedule.size() && !test && !checkpoint) continue;
      policy(0);
      a = evaluate(0, 1);
      b = evaluate(1, 1);
      if (cfg.adaptive || tapered) {
        policy(3);
        const F ra = evaluate(0, 1), rb = evaluate(1, 1);
        mask = (rb - b < cfg.budget ? 1 : 0) | (ra - a < cfg.budget ? 2 : 0);
        if (mask != 3) policy(mask);
        if (mask & 2) a = ra;
        if (mask & 1) b = rb;
      }
      if (t == cfg.schedule.size() ||
          (test && ((a + b) / 2 <= cfg.target || (saved && (bestA + bestB) / 2 <= cfg.target))))
        break;
      if (checkpoint && (!saved || a + b < bestA + bestB)) {
        bestA = a;
        bestB = b;
        saved = t;
        savedMask = mask;
        snapshot.resize(cells);
        F* dest = snapshot.data();
        for (Node* d : decisions)
          dest = std::copy_n(d->policy, d->actions * seats[d->actor].width, dest);
      }
    }
    // Up to 1M iterations fit in 20 bits. Keep the two alternate-average
    // flags above them when the saved strategy can use both powers.
    if (refined) {
      mask = t + (mask << 20);
      if (saved && bestA + bestB < a + b) {
        mask = saved + (savedMask << 20);
        a = bestA;
        b = bestB;
        const F* src = snapshot.data();
        for (Node* d : decisions) {
          const auto n = d->actions * seats[d->actor].width;
          std::copy_n(src, n, d->policy);
          src += n;
        }
      }
    }
    answer.reserve(rows + 5);
    answer = {F(t), a, b, F(mask), evaluate(0, 0)};
    for (Node* d : decisions) {
      const auto& s = seats[d->actor];
      for (U32 i = 0; i < s.count; ++i) {
        const U32 k = s.rows[i].originalToSorted;
        for (U32 j = 0; j < d->actions; ++j) answer.push_back(d->policy[j * s.width + k]);
      }
    }
    require(std::all_of(answer.begin(), answer.end(), [](F x) { return std::isfinite(x); }),
            "Non-finite native solution");
  }
};
#include "fresh18.hpp"
#include "wideNative.hpp"
}  // namespace

int main(int argc, char** argv) try {
  std::ios::sync_with_stdio(false);
  std::cin.tie(nullptr);
  // The wide modes take one optional argument, --memory-mib=N: the storage limit in MiB
  // (2048 without it). It changes nothing else about a solve.
  size_t wideLimit = 2048;
  bool wideArgs = argc == 2;
  if (argc == 3 && std::string(argv[1]).rfind("--wide", 0) == 0) {
    const std::string option = argv[2], name = "--memory-mib=";
    require(option.rfind(name, 0) == 0, "Unknown option after a wide mode");
    const std::string digits = option.substr(name.size());
    require(!digits.empty() && digits.size() <= 7 &&
                digits.find_first_not_of("0123456789") == std::string::npos,
            "Invalid --memory-mib");
    wideLimit = std::stoul(digits);
    require(wideLimit >= 1 && wideLimit <= 1048576, "Invalid --memory-mib");
    wideArgs = true;
  }
  if (wideArgs && std::string(argv[1]) == "--wide-damped") return wide::run(wide::Compact, true, wideLimit);
  if (wideArgs && std::string(argv[1]) == "--wide-float32-damped")
    return wide::run(wide::Float32, true, wideLimit);
  if (wideArgs && std::string(argv[1]) == "--wide") return wide::run(wide::Compact, false, wideLimit);
  if (wideArgs && std::string(argv[1]) == "--wide-float32")
    return wide::run(wide::Float32, false, wideLimit);
  if (wideArgs && std::string(argv[1]) == "--wide-compact16")
    return wide::run(wide::Compact16, false, wideLimit);
  if (wideArgs && std::string(argv[1]) == "--wide-compact16-damped")
    return wide::run(wide::Compact16, true, wideLimit);
  if (argc > 1) return runFresh(argc, argv);
  require(integer(version) == version, "Native protocol mismatch, rebuild native solver");
  const U32 count = integer(1024, 1);
  const U32 threads = integer(256, 1);
  Config cfg{};
  cfg.every = integer(1000000, 1);
  const U32 mode = integer(6);
  cfg.adaptive = mode == 1;
  cfg.accelerated = mode >= 2 ? mode - 1 : 0;
  cfg.budget = number();
  cfg.target = number();
  cfg.schedule.resize(integer(1000000, 1));
  for (auto& d : cfg.schedule) d = {number(), number(), number()};
  size_t nodeBudget = 1000000, outputBudget = 1u << 24;
  std::vector<Job> jobs(count);
  for (auto& job : jobs) job.read(nodeBudget, outputBudget);

  std::atomic<U32> next{0};
  std::vector<std::future<void>> workers;
  for (U32 i = 0; i < std::min(count, threads); ++i) {
    workers.push_back(std::async(std::launch::async, [&] {
      for (;;) {
        const U32 index = next.fetch_add(1);
        if (index >= count) return;
        jobs[index].run(cfg);
      }
    }));
  }
  for (auto& worker : workers) worker.get();
  for (const auto& job : jobs)
    std::cout.write(reinterpret_cast<const char*>(job.answer.data()),
                    job.answer.size() * sizeof(F));
  return std::cout ? 0 : 1;
} catch (const std::exception& e) {
  std::cerr << e.what() << '\n';
  return 1;
}
