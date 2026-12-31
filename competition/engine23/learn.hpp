#pragma once
#include "tree.hpp"
#include <atomic>
#include <fstream>
#include <cstring>
#include <cstdio>
#include <limits>
#include <type_traits>

namespace engine23 {
template<class Real,class Count> struct alignas(64) Storage {
  Real regret[4]{},avg[4]{};
  float base[4]{};
  Count count[4]{};
};
using Compact=Storage<float,uint32_t>;
static_assert(sizeof(Compact)==64);
#ifdef RIFFLE_LONG
struct alignas(64) Cell {
  double regret[4]{},avg[4]{};
  float base[4]{};
  uint64_t count[4]{},reserved[2]{};
};
static_assert(sizeof(Cell)==128);
constexpr uint64_t checkpointVersion=2303;
#else
using Cell=Compact;
constexpr uint64_t checkpointVersion=2301;
#endif
using Vector=std::array<float,4>;
struct Step {
  double inv,q;
  int row,n,index,fold;
  Vector p,b;
};
struct Stats {
  u64 nodes=0,show=0,discards=0,guests=0;
};
struct Meta {
  u64 magic=0x3332454c46464952ULL,version=checkpointVersion,seed=231217,hands=0,scale=2,learned=0,guests=15,rows=0;
  Stats stats;
};
struct Model {
  Meta h;
  Tree t;
  std::vector<Cell> cells;
  std::vector<std::atomic<bool>> locks;
  explicit Model(Meta m):h(m),t(m.scale,m.learned),cells(t.rows),locks(t.rows){
    check(m.guests<100 && m.seed && m.scale<=16 && m.learned<=2,"invalid settings");
    h.rows=t.rows;
    for(auto& v:locks)v.store(false);
  }
  void enter(int i) {
    while(locks[i].exchange(true,std::memory_order_acquire)){
      while(locks[i].load(std::memory_order_relaxed)) {
#if defined(__x86_64__)
        __builtin_ia32_pause();
#endif
      }
    }
  }
  void leave(int i){locks[i].store(false,std::memory_order_release);}
  u64 digest()const{
    u64 v=14695981039346656037ULL;
    auto add=[&](const void* base,size_t n){
      auto p=static_cast<const unsigned char*>(base);
      for(size_t i=0;i<n;++i)v=(v^p[i])*1099511628211ULL;
    };
    add(&h,sizeof(h));add(cells.data(),cells.size()*sizeof(Cell));return v;
  }
  void save(const std::string& path)const {
    auto sum=digest();
    std::ofstream f(path+".part",std::ios::binary);
    f.write((const char*)&h,sizeof(h)).write((const char*)cells.data(),sizeof(Cell)*cells.size()).write((const char*)&sum,sizeof(sum));
    f.close();
    check(f.good()&&std::rename((path+".part").c_str(),path.c_str())==0,"checkpoint write failed");
  }
  static Meta header(const std::string& path) {
    std::ifstream f(path,std::ios::binary);
    Meta m;
    f.read((char*)&m,sizeof(m));
    check(f.good()&&m.magic==Meta{}.magic&&(m.version==checkpointVersion || m.version==2301)&&m.scale<=16&&m.learned<=2&&m.hands<=1000000000000000ULL,"invalid checkpoint");
    return m;
  }
  void load(const std::string& path) {
    std::ifstream f(path,std::ios::binary);
    u64 sum=0;
    f.read((char*)&h,sizeof(h));
    check(f.good()&&h.scale==u64(t.scale)&&h.learned==u64(t.learned)&&h.rows==cells.size()&&
          h.seed&&h.guests<100,"checkpoint mismatch");
#ifdef RIFFLE_LONG
    if(h.version==2301) {
      u64 hash=14695981039346656037ULL;
      auto add=[&](const void* p,size_t n){
        auto q=static_cast<const unsigned char*>(p);
        for(size_t i=0;i<n;i++)hash=(hash^q[i])*1099511628211ULL;
      };
      add(&h,sizeof(h));
      Compact c;
      for(auto& r:cells){
        f.read((char*)&c,sizeof(c));add(&c,sizeof(c));
        for(int j=0;j<4;j++){
          r.regret[j]=c.regret[j];r.avg[j]=c.avg[j];r.base[j]=c.base[j];r.count[j]=c.count[j];
        }
      }
      f.read((char*)&sum,sizeof(sum));
      check(f.good()&&f.peek()==EOF&&hash==sum,"bad source checkpoint");
      h.version=checkpointVersion;
      return;
    }
#endif
    f.read((char*)cells.data(),sizeof(Cell)*cells.size()).read((char*)&sum,sizeof(sum));
    check(f.good()&&f.peek()==EOF&&sum==digest(),"checkpoint mismatch");
  }
};
// Regret matching on the positive part. With the default per-trajectory
// floor every stored regret is already nonnegative, so this is unchanged.
// RIFFLE_PLAIN_REGRET keeps signed cumulative regrets instead of flooring
// each sampled update. Benchmark the two learning rules separately.
template<class Real> inline Vector normalize(const Real* r,int n) {
  double sum=0;
  for(int i=0;i<n;i++)sum+=std::max<double>(r[i],0);
  Vector p{};
  for(int i=0;i<n;i++)p[i]=sum>0?std::max<double>(r[i],0)/sum:1./n;
  return p;
}
inline double uniform(Random& rng){return (rng.next()+.5)*0x1p-32;}
// Deliberately diverse fixed policies. Their actions never update our
// average strategy, only the sampled counterfactual values of the learner.
inline Vector population(int kind, const Node& v, const Deal& d, const Features& a) {
  Vector p{};
  if(v.tossing()) {
    if(kind==1)return {1.f/3,1.f/3,1.f/3,0};
    int best=0;
    auto order=a.order[v.street-1];
    for(int i=1;i<3;i++)if(d.cards[3*v.actor+order[i]]/4<d.cards[3*v.actor+order[best]]/4)best=i;
    p[best]=1;return p;
  }
  auto h=d.cards+3*v.actor;
  float strength=.20f+.015f*((h[0]>>2)+(h[1]>>2)+(h[2]>>2));
  if(v.street>=3){
    State s;s.street=v.street;s.exposed[0]=a.exposed[0];s.exposed[1]=a.exposed[1];
    strength=std::min(.94f,.12f+.09f*(madeBucket(h,d,s)/8));
  }
  bool due=v.x<v.y;
  float odds=(v.y-v.x)/(2.f*v.y);
  float value=kind==0?.70f:kind==1?.94f:.43f;
  float pass=due?(strength < odds+(kind==0?.20f:kind==1?-.16f:.02f) ? .85f:.04f):0;
  float push=(v.n>1+due ? (strength>=value?.84f:kind==2?.35f:.04f) :0)*(1-pass);
  if(due)p[0]=pass;
  p[due]=1-pass-push;
  if(push>0) {
    p[due+1]=push*.8f;p[v.n-1]+=push*.2f;
  }
  return p;
}
inline Stats trainOne(Model& m, u64 id,double weight) {
  Random rng{trainSeed(m.h.seed,id)};
  const Deal d=deal(rng);
  Features a(d);
  const int hero=id&1;
  int guest=uniform(rng)*100<m.h.guests?int(uniform(rng)*3):-1;
  Stats z;
  z.guests=guest>=0;
  Step path[MAX_STEPS];
  int top=0,node=0;
  double inv=1,child=0;
  for(;;) {
    auto& v=m.t.nodes[node];
    ++z.nodes;
    bool us=v.actor==hero;
    int row=v.base+a.bucket(v,d,m.t);
    Vector p{},b{};
    if(!us && guest>=0)p=population(guest,v,d,a);
    else {
      m.enter(row);
      auto& r=m.cells[row];
      p=normalize(r.regret,v.n);
      if(us)std::memcpy(b.data(),r.base,sizeof(r.base));
      else for(int i=0;i<v.n;i++) r.avg[i]+=weight*inv*p[i];
      m.leave(row);
    }
    // Integrate a known fold exactly. Importance-sample the other actions.
    int first=us && v.actions[0]==-1;
    double total=0;
    for(int i=first;i<v.n;++i)total+=p[i];
    double explore=us?(total>0?.45:1.):0;
    double scale=total>0?(1.-explore)/total:0;
    double u=uniform(rng), q, left=1;
    int k=first;
    for(;;k++) {
      q=(k+1==v.n)?left:scale*p[k]+explore/(v.n-first);
      if(u<q || k+1==v.n)break;
      u-=q;left-=q;
    }
    if(us) {
      path[top++]={inv,q,row,v.n,k,first?-v.x:0,p,b};
      inv/=q;
    }
    if(v.tossing()){a.tossCard(v,d,k);++z.discards;}
    node=v.next[k];
    if(node<0){
      if(node==-2)child=(us?-1:1)*v.x;
      else {
        ++z.show;
        child=(hero?-1:1)*a.sign(d)*v.y;
      }
      break;
    }
  }
  while(top) {
    auto& s=path[--top];double e[4],ev=0;
    for(int i=0;i<s.n;i++){
      double base=(i==0 && s.fold)?s.fold:s.b[i];
      e[i]=base+(i==s.index?(child-base)/s.q:0.);
      ev+=e[i]*s.p[i];
    }
    m.enter(s.row);
    auto& r=m.cells[s.row];
#ifdef RIFFLE_PLAIN_REGRET
    for(int i=0;i<s.n;i++)r.regret[i]=r.regret[i]+(e[i]-ev)*s.inv;
#else
    for(int i=0;i<s.n;i++)r.regret[i]=std::max(0.,r.regret[i]+(e[i]-ev)*s.inv);
#endif
    int k=s.index;
    if(r.count[k]!=std::numeric_limits<std::remove_reference_t<decltype(r.count[k])>>::max())r.count[k]++;
    r.base[k]+= (std::clamp(child,-400.,400.)-r.base[k]) / (8.+std::min<u64>(120u,r.count[k]));
    m.leave(s.row);
    child=ev;
  }
  return z;
}
}
