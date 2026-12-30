#pragma once
#include "policy.hpp"
#include <iostream>
#include <omp.h>
#include <memory>
#include <charconv>
using namespace engine23;
struct Coverage { long long moves=0,empty=0; };
struct Player {
  std::unique_ptr<Book> book;
  std::vector<Bin> old;
  u64 hands;
  const Player* fallback=nullptr;
  int stages=63;
  Player(const std::string& file) {
    if(file.size()>=4 && file.substr(file.size()-4)==".old"){
      std::ifstream f(file,std::ios::binary);
      old.resize(ROWS);
      f.read((char*)&hands,sizeof(hands)).read((char*)old.data(),old.size()*sizeof(Bin));
      check(f.good()&&f.peek()==EOF,"invalid legacy input");
    }else {
      book=std::make_unique<Book>(file);hands=book->h.hands;
    }
  }
  int choose(int node,const Node& v,const Deal& d,engine23::Features& a,Random& rng,const Tree& driver,Coverage& stats)const {
    if(fallback && !(stages&(1<<v.street)))return fallback->choose(node,v,d,a,rng,driver,stats);
    const Bin* b;
    if(book) {
      b=&book->rows[book->tree.nodes[node].base+a.bucket(v,d,book->tree)];
    }else {
      State s;s.who=v.actor;s.street=v.street;s.paid[v.actor]=v.x;s.paid[1-v.actor]=v.y;
      s.exposed[0]=a.exposed[0];s.exposed[1]=a.exposed[1];
      // Reconstruct the legacy key from the actual action shape. Preflop
      // starts facing the big blind. Later four-way price responses have
      // kind 7. All other kinds depend only on price and arity.
      int row;
      if(v.tossing()){
        auto h=d.cards+3*v.actor;
        row=TOSS0+((v.street-1)*POT+potBin(v.y))*DISC+discardBucket(h,d,s,a.order[v.street-1]);
      }else{
        int kind=v.y==v.x?v.n-2:(v.n==2?(v.y==STACK?3:4):v.n==3?5:node==0?6:7);
        int loc=kind+KINDS*v.actor;
        auto h=d.cards+3*v.actor;
        row=!v.street?loc*PREF+driver.idx.ids[h[0]][h[1]][h[2]]-1:
          POST0+(((v.street-3)*POT+potBin(v.y))*2*KINDS+loc)*MADE+madeBucket(h,d,s);
      }
      b=&old[row];
    }
    double sample=uniform(rng);
    ++stats.moves;
    if(*b==Bin{}){++stats.empty;return int(sample*v.n);}
    double u=sample*65535;
    for(int i=0;i<v.n-1;i++){
      if(u<(*b)[i])return i;
      u-=(*b)[i];
    }
    return v.n-1;
  }
};
