#pragma once
#include "../train22/game.hpp"
#include <array>
#include <vector>
#include <stdexcept>
#include <string>
#include <cmath>
#include <cstdint>
#ifdef CLUSTER23
#include "../cluster23/ranked.hpp"
#ifdef RIFFLE_FIRST_LUT
#include "../cluster23/first_lut.hpp"
#endif
#endif
namespace engine23 {
using namespace toss;
inline void check(bool ok,const std::string& msg){ if(!ok) throw std::runtime_error(msg); }
struct Node {
  int street,actor,x,y,base,n,actions[4]{},next[4]{};
  bool tossing() const {return street==1 || street==2;}
};
struct Tree {
  std::vector<Node> nodes;
  Index idx=index3();
  int rows=0, scale, learned;
  Tree(int res=2,int clusters=0):scale(res),learned(clusters){
    check(res==1||res==2||res==4||res==8||res==16,"resolution must be 1/2/4/8/16");
    check(clusters>=0&&clusters<=2,"feature mode");
#ifndef CLUSTER23
    check(!clusters,"rebuild with CLUSTER23");
#endif
    Deal example{{51,49,8,0,1,22,43,25,3,33}};
    build(example,State{});
  }
  int build(const Deal& d,State s){
    if(s.street==6)return -1;
    if(s.street==7)return -2;
    Menu m=menu(d,s,idx);
    int seat=s.who,k=nodes.size();
    Node v{s.street,seat,s.paid[seat],s.paid[1-seat],rows,m.n};
    rows+=s.street==0?PREF:v.tossing()?(learned?256:DISC):(learned?128:MADE)*scale;
    nodes.push_back(v);
    for(int i=0;i<m.n;i++){
      nodes[k].actions[i]=v.tossing()?i:m.action[i];
      // Card identities have no effect on the legal wagers. All three
      // discard actions lead to the same public betting history.
      if(v.tossing()&&i>0){ nodes[k].next[i]=nodes[k].next[0];continue; }
      State child=s;
      act(child,d,m.action[i]);
      int id=build(d,child); nodes[k].next[i]=id;
    }
    return k;
  }
};
struct Features {
  int order[2][3]{};
  int cards[6]{};
  int key[6][2]{};
  int exposed[2]{-1,-1};
  Features(const Deal& d) {
    cards[0]=d.cards[6];cards[1]=d.cards[7];
    cards[4]=d.cards[8];cards[5]=d.cards[9];
  }
  void tossCard(const Node& v,const Deal& d,int action){
    int j=v.street-1;
    cards[2+j]=exposed[j]=d.cards[v.actor*3+order[j][action]];
  }
  // Only cards visible to this player may be used when selecting a row.
  int bucket(const Node& v,const Deal& d,const Tree& tree) {
    int a=v.actor,j=v.street;
    int &cached=key[j][a];
    if(cached) return cached-1;
    auto h=d.cards+3*a;
    int b=0;
    if(!j) b=tree.idx.ids[h[0]][h[1]][h[2]]-1;
    else {
      State s; s.street=j; s.exposed[0]=exposed[0];s.exposed[1]=exposed[1];
#ifdef CLUSTER23
#ifdef RIFFLE_FIRST_LUT
      if(j==1&&tree.learned)b=cluster23::lookupFirst(h,cards,tree.learned==2,order[0]);
      else
#endif
      if(tree.learned==2) b=cluster23::lookupRanked(h,cards,j+1,v.tossing()?order[j-1]:nullptr);
      else if(tree.learned) b=cluster23::lookup(h,cards,j+1,v.tossing()?order[j-1]:nullptr);
      else
#endif
      b=v.tossing()?discardBucket(h,d,s,order[j-1]):madeBucket(h,d,s);
      if(j>=3 && tree.scale>1) {
        int hi=0, lo=13;
        for(int i=0;i<3;i++)if(h[i]!=exposed[1-a]) {
          hi=std::max(hi,h[i]>>2);lo=std::min(lo,h[i]>>2);
        }
        // Keep a private kicker refinement even on shared boards.
        int triangular=hi*(hi+1)/2+lo;  // 91 unordered rank pairs, including pairs.
        int fine=triangular<55?triangular*8/55:8+(triangular-55)*8/36;
        // Expose the strongest split first at low resolutions.
        b=b*tree.scale+fine*tree.scale/16;
      }
    }
    cached=b+1;
    return b;
  }
  int sign(const Deal& d) const {
    State s; s.paid[0]=1;s.exposed[0]=exposed[0];s.exposed[1]=exposed[1];
    return showdown(d,s);
  }
};
}
