// Link only against the upstream solver core. Settings mirror the bundled
// flop-4bet-pot-1spr example. The turn variant deals 2d before training.
#include "game/holdem/holdem_parser.hpp"
#include "solver/cfr.hpp"
#include <chrono>
#include <cstdlib>
#include <iomanip>
#include <iostream>
#include <sys/resource.h>

int main(int argc, char** argv) {
  if (argc != 5) return 2;
  bool turn = std::string(argv[1]) == "turn";
  int steps = std::stoi(argv[2]), limit = std::stoi(argv[3]);
  using Clock = std::chrono::steady_clock;
  auto start = Clock::now();
  auto ms = [&] { return std::chrono::duration<double, std::milli>(Clock::now() - start).count(); };
  CardSet cards = buildCommunityCardsFromString(turn ? "9s,8h,3s,2d" : "9s,8h,3s").getValue();
  Holdem::Settings settings{};
  settings.startingCommunityCards = cards;
  settings.startingPlayerWagers = 50;
  settings.effectiveStackRemaining = 100;
  settings.useChanceCardIsomorphism = true;
  settings.numThreads = 1;
  auto a = Player::P0, b = Player::P1;
  settings.ranges[a] = buildRangeFromString("AA,KK,QQ,AK,AQs,A5s", cards).getValue();
  // Reorder whole classes without changing the set of deals. See the
  // comparison report for the original ordering and blocker check.
  const char* ip = std::string(argv[4]) == "original"
                       ? "QQ,JJ,TT,99,AKo,AQ,AJs,ATs,KQs,KJs,KTs,QJs,JTs,T9s"
                       : "JJ,TT,99,AJs,ATs,KQs,KJs,KTs,QJs,JTs,T9s,QQ,AKo,AQ";
  settings.ranges[b] = buildRangeFromString(ip, cards).getValue();
  for (auto p : {a, b})
    for (auto s : {Street::Flop, Street::Turn, Street::River})
      settings.betSizes[p][s].pushBack(50);
  Holdem game(settings);
  Tree tree;
  tree.buildTreeSkeleton(game);
  tree.initCfrVectors();
  StackAllocator<float> stack(1);
  double setup = ms();
  int t = 0;
  while (t < steps) {
    ++t;
    for (auto p : {a, b}) discountedCfr(p, game, getDiscountParams(1.5f, 0.f, 2.f, t), tree, stack);
    if (limit && ms() >= limit) break;
  }
  double clock = ms();
  double ev = expectedValue(a, game, tree, stack);
  double br0 = bestResponseEV(a, game, tree, stack);
  double br1 = bestResponseEV(b, game, tree, stack);
  double elapsed = ms();
  struct rusage usage {};
  getrusage(RUSAGE_SELF, &usage);
  int missed = 0;
  for (int i = 0; i < tree.rangeSize[a]; ++i)
    for (int j = 0; j < tree.rangeSize[b]; ++j)
      if (settings.ranges[a].hands[i] == settings.ranges[b].hands[j] &&
          (tree.sameHandIndexTable[a][i] != j || tree.sameHandIndexTable[b][j] != i))
        ++missed;
  std::cout << std::setprecision(12) << "{\"iterations\":" << t << ",\"setup\":" << setup
            << ",\"clock\":" << clock << ",\"elapsed\":" << elapsed
            << ",\"peakKiB\":" << usage.ru_maxrss << ",\"ev\":[" << 50 + ev << ',' << 50 - ev
            << "],\"floorEV\":[" << 50 - br1 << ',' << 50 - br0 << "],\"exploitability\":"
            << (br0 + br1) / 2 << ",\"hands\":[" << tree.rangeSize[a] << ',' << tree.rangeSize[b]
            << "],\"decisionNodes\":" << tree.getNumberOfDecisionNodes()
            << ",\"missingTwins\":" << missed << "}\n";
}
