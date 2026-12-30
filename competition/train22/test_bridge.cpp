// Reconstruct observations after the owner no longer holds its public discard.
#include "kernel.cpp"
#include <cassert>
#include <iostream>

int main() {
  using namespace toss;
  Random rng{2026223};
  auto idx=index3();
  int tested=0;
  for(int i=0;i<100000;i++) {
    auto d=deal(rng);
    State s;
    while(s.street<6) {
      auto m=menu(d,s,idx);
      int n=s.street?s.street+1:0;
      int in[15]={n,s.who,s.paid[0],s.paid[1],s.moves,s.raises};
      int j=6;
      auto* h=d.cards+s.who*3;
      for(int k=0;k<3;k++)
        if(n<4 || h[k]!=s.exposed[1-s.who]) in[j++]=h[k];
      if(n>=4) in[j++]=s.exposed[1-s.who];
      assert(j==9);
      for(int k=0;k<n;k++) in[9+k]=boardCard(d,s,k);
      int out[5]{};
      assert(toss_menu(in,out)==m.id && m.n==out[0]);
      for(int k=0;k<m.n;k++) assert(out[k+1]==m.action[k]);
      ++tested;
      bool discard=s.street==1 || s.street==2;
      int k=i%3 && !discard ? int(m.action[0]==-1) : rng.next()%m.n;
      act(s,d,m.action[k]);
    }
  }
  std::cout<<"Matched "<<tested<<" legal public observations to training menus.\n";
}
