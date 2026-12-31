#pragma once
#include "lineage.hpp"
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
#else
using Cell=Compact;
#endif
// 2310 carries a lineage block for both precisions. 2301 (compact) and 2303
// (double) are the earlier layouts without one.
constexpr uint64_t checkpointVersion=2310;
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
// How a caller may open a checkpoint. The default is the strict one: same
// regret rule and same precision as this build, lineage present.
struct Access {
  bool reader=false;  // only the averages are read: any rule, and the double build may read compact cells
  bool widen=false;   // the operator asked for compact cells to continue in double precision
  int declared=-1;    // the operator's statement of the rule of a 2301 or 2303 snapshot
  bool native=false;  // the caller validated its own version tag (distributed.cpp)
};
struct Model {
  Meta h;
  Tree t;
  std::vector<Cell> cells;
  std::vector<std::atomic<bool>> locks;
  Lineage lineage;
  std::vector<Segment> history;
  Digest source{};  // SHA-256 of the file load() read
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
    u64 v=fnvStart;
    fnv(v,&h,sizeof(h));fnv(v,cells.data(),cells.size()*sizeof(Cell));return v;
  }
  // Start the segment written by this process.
  void begin(u64 kind,u64 threads,u64 ranks) {
    Segment s;
    s.first=s.last=h.hands;s.threads=threads;s.ranks=ranks;s.kind=kind;s.parent=source;s.stamp();
    history.push_back(s);
  }
  void save(const std::string& path)const {
    check(h.version!=checkpointVersion||!history.empty(),"checkpoint without history");
    auto sum=digest();
    std::ofstream f(path+".part",std::ios::binary);
    f.write((const char*)&h,sizeof(h));
    if(h.version==checkpointVersion) {
      Lineage l=lineage;
      l.segments=history.size();
      u64 head=fnvStart;
      fnv(head,&h,sizeof(h));fnv(head,&l,sizeof(l));fnv(head,history.data(),history.size()*sizeof(Segment));
      f.write((const char*)&l,sizeof(l)).write((const char*)history.data(),history.size()*sizeof(Segment)).write((const char*)&head,sizeof(head));
    }
    f.write((const char*)cells.data(),sizeof(Cell)*cells.size()).write((const char*)&sum,sizeof(sum));
    f.close();
    check(f.good()&&std::rename((path+".part").c_str(),path.c_str())==0,"checkpoint write failed");
  }
  static bool legacy(u64 version){return version==2301||version==2303;}
  static Meta header(const std::string& path) {
    std::ifstream f(path,std::ios::binary);
    Meta m;
    f.read((char*)&m,sizeof(m));
    check(f.good()&&m.magic==Meta{}.magic&&(m.version==checkpointVersion || legacy(m.version))&&m.scale<=16&&m.learned<=2&&m.hands<=1000000000000000ULL,"invalid checkpoint");
    return m;
  }
  // Read Meta and the lineage block. Leaves the stream at the first cell.
  static void head(std::ifstream& f,Meta& m,Lineage& l,std::vector<Segment>& past) {
    f.read((char*)&m,sizeof(m));
    check(f.good()&&m.magic==Meta{}.magic,"invalid checkpoint");
    if(m.version!=checkpointVersion)return;
    u64 sum=0,expect=fnvStart;
    f.read((char*)&l,sizeof(l));
    check(f.good()&&l.magic==Lineage{}.magic&&l.rule<=ruleSigned&&l.precision<=cellsDouble&&l.declared<=1&&
          l.segments&&l.segments<=1048576,"invalid checkpoint lineage");
    past.resize(l.segments);
    f.read((char*)past.data(),past.size()*sizeof(Segment)).read((char*)&sum,sizeof(sum));
    fnv(expect,&m,sizeof(m));fnv(expect,&l,sizeof(l));fnv(expect,past.data(),past.size()*sizeof(Segment));
    check(f.good()&&sum==expect,"corrupt checkpoint lineage");
    for(auto& s:past)check(s.kind<=kindSync&&s.precision<=cellsDouble&&s.first<=s.last&&!s.revision[sizeof(s.revision)-1],"invalid checkpoint lineage");
  }
  void load(const std::string& path,Access how={}) {
    source=fileDigest(path);
    std::ifstream f(path,std::ios::binary);
    lineage=Lineage{};history.clear();
    head(f,h,lineage,history);
    check(h.scale==u64(t.scale)&&h.learned==u64(t.learned)&&h.rows==cells.size()&&
          h.seed&&h.guests<100,"checkpoint mismatch");
    if(legacy(h.version)) {
      check(!how.reader&&!how.native&&how.declared>=0,
            "this snapshot does not record its regret rule. Migrate it with the trainer for its rule and precision: --migrate FILE --legacy-rule floored|signed --out NEW");
      lineage.rule=how.declared;lineage.precision=h.version==2303;lineage.declared=1;
      Segment s;
      s.last=h.hands;s.kind=kindAdopted;s.precision=lineage.precision;s.parent=source;s.stamp();
      history.push_back(s);
    }else if(h.version==checkpointVersion)
      check(how.declared<0,"this checkpoint records its regret rule. Remove --legacy-rule");
    else {
      // A synchronous state file. It has no lineage block. Its updates are
      // floored by construction and it is only read by its own precision.
      check(how.native,"invalid checkpoint");
      if(h.hands){
        Segment s;
        s.last=h.hands;s.kind=kindSync;s.parent=source;
        history.push_back(s);
      }
    }
    check(how.reader||lineage.rule==buildRule,std::string("this checkpoint holds ")+ruleName(lineage.rule)+
          " regrets and this build keeps "+ruleName(buildRule)+" regrets. Use the matching trainer");
    const bool same=lineage.precision==buildPrecision;
    check(same||lineage.precision==cellsCompact,"this checkpoint is double precision. Use the long build");
    check(same||how.reader||how.widen,"this checkpoint is compact and this build is double precision. "
          "Use the compact trainer, or state the conversion with --from-precision compact");
    check(!how.widen||!same,"--from-precision compact needs a compact checkpoint and a long build");
    u64 sum=0,hash=fnvStart;
    fnv(hash,&h,sizeof(h));
    if(same) {
      f.read((char*)cells.data(),sizeof(Cell)*cells.size());
      fnv(hash,cells.data(),sizeof(Cell)*cells.size());
    }else {
      Compact c;
      for(auto& r:cells){
        f.read((char*)&c,sizeof(c));fnv(hash,&c,sizeof(c));
        for(int j=0;j<4;j++){
          r.regret[j]=c.regret[j];r.avg[j]=c.avg[j];r.base[j]=c.base[j];r.count[j]=c.count[j];
        }
      }
    }
    f.read((char*)&sum,sizeof(sum));
    check(f.good()&&f.peek()==EOF&&hash==sum,"checkpoint mismatch");
    if(!how.native)h.version=checkpointVersion;
    lineage.precision=buildPrecision;
  }
};
// One JSON object for any trainer checkpoint, whichever build reads it. The
// state sum is verified. "state" is that sum: equal states give equal values
// whatever their lineage. A 2301 or 2303 snapshot reports "unrecorded".
inline std::string describe(const std::string& path) {
  const auto sha=hexOf(fileDigest(path));
  std::ifstream f(path,std::ios::binary);
  Meta m;Lineage l;std::vector<Segment> past;
  Model::head(f,m,l,past);
  const bool old=Model::legacy(m.version);
  check(old||m.version==checkpointVersion,"invalid checkpoint");
  const u64 precision=old?m.version==2303:l.precision;
  u64 hash=fnvStart,sum=0,left=m.rows;
  fnv(hash,&m,sizeof(m));
  std::vector<char> buffer(size_t(precision==cellsDouble?128:64)<<13);
  while(left&&f.good()) {
    size_t n=size_t(std::min<u64>(left,8192))*(precision==cellsDouble?128:64);
    f.read(buffer.data(),n);fnv(hash,buffer.data(),n);left-=std::min<u64>(left,8192);
  }
  f.read((char*)&sum,sizeof(sum));
  check(f.good()&&f.peek()==EOF&&hash==sum,"checkpoint mismatch");
  char state[17];std::snprintf(state,sizeof(state),"%016llx",(unsigned long long)sum);
  auto n=[](u64 x){return std::to_string(x);};
  std::string out="{\"sha256\":\""+sha+"\",\"version\":"+n(m.version)+",\"seed\":"+n(m.seed)+",\"hands\":"+n(m.hands)+
    ",\"resolution\":"+n(m.scale)+",\"cluster\":"+n(m.learned)+",\"population\":"+n(m.guests)+",\"rows\":"+n(m.rows)+
    ",\"rule\":\""+(old?"unrecorded":ruleName(l.rule))+"\",\"ruleSource\":\""+(old?"none":l.declared?"declared":"trainer")+
    "\",\"precision\":\""+precisionName(precision)+"\",\"state\":\""+state+"\",\"history\":[";
  for(size_t i=0;i<past.size();i++) {
    auto& s=past[i];
    out+=std::string(i?",":"")+"{\"first\":"+n(s.first)+",\"last\":"+n(s.last)+",\"threads\":"+n(s.threads)+",\"ranks\":"+n(s.ranks)+
      ",\"kind\":\""+(s.kind==kindAsync?"async":s.kind==kindSync?"sync":"adopted")+"\",\"precision\":\""+precisionName(s.precision)+
      "\",\"parent\":"+(s.parent==Digest{}?"null":"\""+hexOf(s.parent)+"\"")+",\"revision\":\"";
    for(const char* c=s.revision;*c;c++)out+=(*c>=32&&*c<127&&*c!='"'&&*c!='\\')?*c:'?';
    out+="\"}";
  }
  return out+"]}";
}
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
