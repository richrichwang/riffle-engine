// Independent harness for a local Shark 2.0 source checkout.
// Use the public callback so every timed stop includes both CFR updates.
#include "hands/PreflopRange.hh"
#include "solver/Solver.hh"
#include "tree/GameTree.hh"
#include "tree/Nodes.hh"
#include "trainer/DCFR.hh"
#include "Helper.hh"
#include <algorithm>
#include <chrono>
#include <iomanip>
#include <iostream>
#include <string>
#include <sys/resource.h>
#ifdef PEER20_EXPORT
#include "peer20-export.cpp"
#endif

using Clock = std::chrono::steady_clock;
struct Finished {};

static std::vector<float> sizes() {
  int n;
  std::cin >> n;
  std::vector<float> values(n);
  for (auto& v : values) std::cin >> v;
  return values;
}

int main() {
  const auto start = Clock::now();
  auto millis = [&] {
    return std::chrono::duration<double, std::milli>(Clock::now() - start).count();
  };
  int street, pot, stack, limit, budget;
  std::cin >> street;
  std::vector<Card> board;
  std::string word;
  for (int i = 0; i < street; ++i) {
    std::cin >> word;
    board.emplace_back(word);
  }
  std::cin >> word;
  PreflopRange oop{word};
  std::cin >> word;
  PreflopRange ip{word};
  std::cin >> pot >> stack >> limit >> budget;
  TreeBuilderSettings config{oop, ip, 2, board, stack, pot, 1, 1.f};
  config.remove_donk_bets = false;
  config.use_isomorphism = true;
  config.raise_cap = -1;  // Both games end at the stack before any cap binds.
  DCFR::compress_strategy = street == 3;
  for (auto* menu : {&config.bet_sizing.flop, &config.bet_sizing.turn, &config.bet_sizing.river}) {
    menu->bet_sizes = sizes();
    menu->raise_sizes = sizes();
  }
  if (!std::cin || limit <= 0 || budget < 0) return 2;
  tbb::global_control single{tbb::global_control::max_allowed_parallelism, 1};
  PreflopRangeManager ranges{oop.preflop_combos, ip.preflop_combos, board};
  GameTree tree{config};
  auto root = tree.build();
  ParallelDCFR trainer{ranges, board, pot, 2, 1};
  int steps = 0;
  const double setup = millis();
  double clock = setup;
  // A large ceiling keeps optional periodic scoring outside the timed loop.
  try {
    trainer.train(root.get(), 1000000, -1.f, [&](int step, int, float exploit) {
      if (exploit >= 0.f) throw std::runtime_error("Unexpected intermediate scoring");
      steps = step;
      clock = millis();
      if (steps == limit || (budget && clock >= budget)) throw Finished{};
    });
    return 3;
  } catch (const Finished&) {
  }

  BestResponse scorer{ranges};
  int hands[2]{};
  float br[2]{};
  for (int p = 0; p < 2; ++p) {
    const auto hero = ranges.get_preflop_combos(1 + p);
    const auto rival = ranges.get_preflop_combos(2 - p);
    std::vector<int> identical(hero.size(), -1);
    for (size_t i = 0; i < hero.size(); ++i) {
      if (!CardUtility::overlap(hero[i], board)) ++hands[p];
      auto it = std::find(rival.begin(), rival.end(), hero[i]);
      if (it != rival.end()) identical[i] = static_cast<int>(it - rival.begin());
    }
    br[p] = scorer.get_best_response_ev(root.get(), 1 + p, 2 - p, hero, rival, board, identical);
  }
  const double elapsed = millis();
#ifdef PEER20_EXPORT
  export_policy(root.get(), ranges);
#endif
  const auto stats = tree.getTreeStats();
  rusage usage{};
  getrusage(RUSAGE_SELF, &usage);
  std::cout << std::setprecision(12)
            << "{\"iterations\":" << steps << ",\"clock\":" << clock << ",\"setup\":" << setup
            << ",\"elapsed\":" << elapsed << ",\"peakKiB\":" << usage.ru_maxrss
            << ",\"hands\":[" << hands[0] << ',' << hands[1]
            << "],\"nodes\":[" << stats.flop_action_nodes << ',' << stats.turn_action_nodes
            << ',' << stats.river_action_nodes << "],\"floorEV\":[" << pot / 2. - br[1]
            << ',' << pot / 2. - br[0] << "],\"exploitability\":" << (double(br[0]) + br[1]) / 2
            << "}\n";
}
