#pragma once
#include "cluster.hpp"

namespace cluster23 {
// Public cards only. Predict exposure effects within the current triple.
constexpr int ND=64;
struct Profile {
  int x[ND]{};
  Profile(const Visible& v,const Sample& f,int n,int j) {
    const int rank=v.hand[j]>>2;
    const int suit=v.hand[j]&3;
    int paired=0,suited=0,dup=0,friendly=0;
    unsigned board=0,pocket=0;
    for(int i=0;i<n;i++) {
      paired+=rank==(v.board[i]>>2);
      suited+=suit==(v.board[i]&3);
      board|=1u<<(v.board[i]>>2);
    }
    for(int i=0;i<3;i++)if(i!=j){
      dup+=rank==(v.hand[i]>>2);
      friendly+=suit==(v.hand[i]&3);
      pocket|=1u<<(v.hand[i]>>2);
    }
    x[rank]=1;
    x[13+paired]=1;
    x[17+suited]=1;
    x[21+dup]=1;
    x[24+friendly]=1;
    x[27]=paired*rank;
    x[28]=suited*rank;
    x[29]=friendly*suited;
    x[30]=dup*paired;
    x[31]=dup*rank;
    x[32]=(paired>0 && dup>0);
    x[33]=(paired>0 && suited>0);
    x[34]=(paired!=0)*friendly;
    x[35]=(__builtin_popcount(board)<n)*rank;
    x[36]=rank*(__builtin_popcount(board&~((1u<<rank)-1u))==0);
    x[37]=__builtin_popcount(pocket&~((1u<<rank)-1u));
    x[38]=__builtin_popcount(board&~((1u<<rank)-1u));
    x[39]=(__builtin_popcount(pocket&board)>0);
    for(int z=-1;z<=8;z++) {
      unsigned mask=z<0?0x100fu:31u<<z;
      if(!(mask&(1u<<rank)) || paired)continue;
      int publicRanks=__builtin_popcount(board&mask);
      x[40+publicRanks]++;
      x[44+publicRanks]+=__builtin_popcount(pocket&mask);
    }
    int area=0;
    for(int k=0;k<16;k++) {
      area+=f.x[j].v[k];
      x[48+k]=(f.x[j].v[k]+8)/16;
    }
    // Keep a finer-grained mean estimate as well as CDF shape.
    x[48]=(area+8)/16;
  }
};
} // namespace cluster23
