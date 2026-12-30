// Enumerate perfect-recall responses to fixed policies on small chance supports.
// At each node all worlds have the same action history and responder observations.
#include "game.hpp"
#include <array>
#include <cmath>
#include <iomanip>
#include <iostream>
#include <map>
#include <stdexcept>
#include <vector>
using namespace toss;

constexpr int N=7; // original, fully packed, followed by one packed stage at a time
using Weights=std::array<double,N>;
using Row=std::array<double,4>;
using Table=std::vector<Row>;
struct World { Deal d; State s; Weights reach; };
struct Result { Weights play{},best{}; };
using Group=std::vector<World>;
using Branches=std::map<int,Group>;
static Index ids=index3();
static Table raw(ROWS), packed(ROWS);
void check(bool ok) { if(!ok) throw std::runtime_error("response audit invariant"); }
Weights probability(int row,int k,int street) {
  Weights p;
  p.fill(raw[row][k]);
  p[1]=p[2+(street>1?street-1:street)]=packed[row][k];
  return p;
}
int observation(const World& before,const World& after,int code) {
  int street=before.s.street;
  // A discard reveals the card, never its slot in a hidden triple. Distinct
  // triples that expose the same card must enter the same information set.
  if(street==1 || street==2) return after.s.exposed[street-1];
  int key=(code+1)*4096;
  if(street!=after.s.street) {
    if(after.s.street==1) key+=1+52*after.d.cards[6]+after.d.cards[7];
    if(after.s.street==4) key+=1+after.d.cards[8];
    if(after.s.street==5) key+=1+after.d.cards[9];
  }
  return key;
}
Result walk(int hero,const Group& group);
Result aggregate(int hero,const Branches& branches) {
  Result out;
  for(const auto& entry:branches) {
    auto r=walk(hero,entry.second);
    for(int t=0;t<N;++t) {
      out.play[t]+=r.play[t];
      out.best[t]+=r.best[t];
    }
  }
  return out;
}
Result walk(int hero,const Group& group) {
  Result r;
  const auto& a=group.front();
  if(a.s.street>=6) {
    for(auto& w:group) {
      double chips=(hero?-1:1)*(w.s.street==6?showdown(w.d,w.s):w.s.result);
      for(int t=0;t<N;++t) r.best[t]+=w.reach[t]*chips;
    }
    r.play=r.best;
    return r;
  }
  if(a.s.who!=hero) {
    Branches next;
    for(auto& w:group) {
      auto m=menu(w.d,w.s,ids);
      for(int i=0;i<m.n;++i) {
        World child=w;
        auto p=probability(m.id,i,w.s.street);
        for(int t=0;t<N;t++) child.reach[t]*=p[t];
        act(child.s,w.d,m.action[i]);
        next[observation(w,child,m.action[i])].push_back(child);
      }
    }
    return aggregate(hero,next);
  }
  auto m=menu(a.d,a.s,ids);
  for(const auto& w:group) {
    auto other=menu(w.d,w.s,ids);
    check(other.id==m.id && other.n==m.n &&
          std::equal(m.action,m.action+m.n,other.action));
  }
  for(int i=0;i<m.n;++i) {
    Branches next;
    for(const auto& w:group) {
      World child=w;
      act(child.s,w.d,m.action[i]);
      next[observation(w,child,m.action[i])].push_back(child);
    }
    auto z=aggregate(hero,next);
    auto p=probability(m.id,i,a.s.street);
    for(int t=0;t<N;++t) {
      r.play[t]+=p[t]*z.play[t];
      // Maximize after summing hidden states, before revealing future cards.
      r.best[t]=i?std::max(r.best[t],z.best[t]):z.best[t];
    }
  }
  return r;
}

Result run(int hero,u64 key) {
  Random rng{mix(key)};
  u64 used=0;
  int deck[18];
  for(int& c:deck) c=rng.draw(used);
  Result r;
  // Two equiprobable triples per seat share one card. Two equally likely
  // outcomes on each public street, mutually disjoint from all private cards.
  for(int own:{0,1}) {
    Group group;
    for(int other:{0,1}) for(int flop:{0,1}) for(int turn:{0,1}) for(int river:{0,1}) {
      World w{};
      for(int j:{0,1}) {
        int from=5*j, alt=(hero==j?own:other);
        w.d.cards[j*3]=deck[from];
        w.d.cards[j*3+1]=deck[from+1+2*alt];
        w.d.cards[j*3+2]=deck[from+2+2*alt];
      }
      w.d.cards[6]=deck[10+flop*2]; w.d.cards[7]=deck[11+flop*2];
      w.d.cards[8]=deck[14+turn]; w.d.cards[9]=deck[16+river];
      w.reach.fill(1./32);
      group.push_back(w);
    }
    auto z=walk(hero,group);
    for(int t=0;t<N;++t) { r.play[t]+=z.play[t]; r.best[t]+=z.best[t]; }
  }
  return r;
}
void print(const Weights& v) {
  std::cout<<"[";
  for(int t=0;t<N;++t) std::cout<<(t?",":"")<<v[t];
  std::cout<<"]";
}
int main() {
  for(auto* table:{&raw,&packed}) {
    std::cin.read((char*)table->data(),sizeof(Row)*ROWS);
    check(std::cin.good());
    for(const auto& p:*table) {
      double sum=0;
      for(double v:p) { check(v>=0 && v<=1);sum+=v; }
      check(std::abs(sum-1)<1e-10);
    }
  }
  check(std::cin.peek()==EOF);
  std::cout<<std::setprecision(15);
  for(int key=28800;key<28808;++key) {
    auto a=run(0,key),b=run(1,key);
    for(int t=0;t<N;++t) {
      check(std::abs(a.play[t]+b.play[t])<1e-8);
      check(a.best[t]>=a.play[t]-1e-8 && b.best[t]>=b.play[t]-1e-8);
    }
    std::cout<<"{\"seed\":"<<key<<",\"ev0\":";print(a.play);
    std::cout<<",\"br0\":";print(a.best);
    std::cout<<",\"br1\":";print(b.best);
    std::cout<<"}"<<std::endl;
  }
}
