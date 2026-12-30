// Single shared library for the tournament bridge and fallback models.
#include "../belief22/kernel.cpp"
#define RIFFLE_HAVE_EQUITY
#include "game.hpp"

// No opposing cards, future board, or dealer seed are accepted here.
// in = street, seat, paid0, paid1, actions, wagers, hand[3], public[0..5].
extern "C" int toss_menu(const int* in,int* out) {
  using namespace toss;
  static const Index idx=index3();
  int n=in[0], a=in[1];
  if (n<0 || n==1 || n>6 || a<0 || a>1 || in[4]<0 || in[5]<0) return -1;
  Deal d{};
  State s;
  s.street=n?n-1:0;
  s.who=a;s.moves=in[4];s.raises=in[5];
  s.paid[0]=in[2];s.paid[1]=in[3];
  if(s.paid[a]<1 || s.paid[a]>s.paid[1-a] || s.paid[1-a]>400 ||
      (n!=2 && n!=3 && s.paid[a]==400)) return -1;
  u64 used=0;
  for(int i=0;i<3+n;++i) {
    int card=in[6+i];
    if(card<0 || card>=52) return -1;
    // The seat's exposed card is the third reconstructed private card.
    if(used & mask(card)) {
      if(n<4 || i!=6-a || card!=in[8]) return -1;
    }
    used|=mask(card);
    if (i<3) d.cards[3*a+i]=card;
    else if(i<5) d.cards[i+3]=card;
    else if(i<7) s.exposed[i-5]=card;
    else d.cards[i+1]=card;
  }
  if(n>=4 && s.exposed[1-a]!=in[8]) return -1;
  auto m=menu(d,s,idx);
  out[0]=m.n;
  for(int j=0;j<m.n;j++) out[j+1]=m.action[j];
  return m.id;
}
