// Riffle's card kernel supports the eight-card showdown in Auction Hold'em.
#include "../../equity.cpp"

extern "C" void auction_equity(const int* cards, int holes, int street, int opp, int bid,
                               uint64_t seed, int samples, double pressure, double* result) {
  Cards us, board;
  uint64_t dead = 0;
  for (int i = 0; i < holes+street; i++) {
    us.add(cards[i]);
    if (i >= holes) board.add(cards[i]);
    dead |= mask(cards[i]);
  }
  struct Trial {int rank; double win, lose;};
  Trial rows[4096];
  Random rng{seed ? seed : 1};
  for (int i=0; i<samples; i++) {
    uint64_t used = dead;
    auto hero=us, villain=board;
    for (int j=0; j<opp; ++j) villain.add(rng.draw(used));
    // Estimate pressure from opponent strength on this street only.
    int rank = pressure && street ? villain.rank() : 0;
    for (int j=street; j<5; ++j) {
      int card = rng.draw(used);
      hero.add(card);
      villain.add(card);
    }
    if (bid) {
      int extra=rng.draw(used);
      auto boosted=hero;
      boosted.add(extra);
      rows[i].win=share(boosted.rank(),villain.rank());
      villain.add(extra);
      rows[i].lose=share(hero.rank(),villain.rank());
    } else {
      rows[i].win=rows[i].lose=share(hero.rank(),villain.rank());
    }
    rows[i].rank=rank;
  }
  if (pressure) std::sort(rows, rows+samples, [](const Trial& a,const Trial& b) {return a.rank < b.rank;});
  double mass=0, a=0, b=0;
  for(int i=0;i<samples;) {
    int next=i+1;
    while(next<samples && rows[next].rank==rows[i].rank) next++;
    double percentile = (i+next)*.5/samples;
    double w = .09 + std::exp(pressure*7*(percentile-.85));
    for(;i<next;i++) {
      mass+=w;
      a+=w*rows[i].win;
      b+=w*rows[i].lose;
    }
  }
  result[0]=a/mass;
  result[1]=b/mass;
}
