// Synchronous outcome-sampling MCCFR+ with sparse all-reduced deltas.
// The training kernel only reads a frozen policy. Neither ranks nor workers
// update the live policy until all contributions to a batch have arrived.
#ifdef RIFFLE_TARGET
#ifdef CLUSTER23
#error Device build supports --cluster 0 only
#endif
#else
#ifndef CLUSTER23
#define CLUSTER23
#endif
#endif
#ifdef RIFFLE_PLAIN_REGRET
#error The synchronous update floors every regret. There is no signed build.
#endif
#include "learn.hpp"
#include <charconv>
#include <omp.h>
#include <sys/resource.h>
#include <iostream>
#include <unordered_map>
#include <string>
#ifdef RIFFLE_MPI
#define OMPI_SKIP_MPICXX 1
#include <mpi.h>
#endif

namespace distributed23 {
using namespace engine23;
using std::string;
#ifdef RIFFLE_LONG
constexpr u64 version=2304;
#else
constexpr u64 version=2302;
#endif
struct Event {
  double v[4],child;
  int row,action;
};
struct Trace {
  int nodes,showdown,discards,guest,events;
  Event data[MAX_STEPS];
};
#ifdef RIFFLE_TARGET
#pragma omp declare target
// OpenMP devices receive flat arrays, never std::vectors or lock objects.
inline int hardwareBucket(const Node& v,const Deal& d,engine23::Features& a,
                          const Index& idx,int scale) {
  int who=v.actor,street=v.street;
  const int* h=d.cards+3*who;
  if(!street)return idx.ids[h[0]][h[1]][h[2]]-1;
  State s;s.street=street;
  s.exposed[0]=a.exposed[0];s.exposed[1]=a.exposed[1];
  if(v.tossing())return discardBucket(h,d,s,a.order[street-1]);
  int b=madeBucket(h,d,s);
  int hi=0,lo=13;
  for(int i=0;i<3;i++)if(h[i]!=a.exposed[1-who]){
    hi=std::max(hi,h[i]>>2); lo=std::min(lo,h[i]>>2);
  }
  int triangular=hi*(hi+1)/2+lo;
  int fine=triangular<55?triangular*8/55:8+(triangular-55)*8/36;
  return b*scale+fine*scale/16;
}
#endif
// One trajectory writes only to its own log. The hero integrates folding
// exactly, preserving the same sample path as the live asynchronous trainer.
inline void trajectory(Trace& out,const Node* nodes,const Cell* cells,
#ifdef RIFFLE_TARGET
                       const Index* index,int scale,
#else
                       const Tree* tree,
#endif
                       u64 id,u64 seed,int guests) {
  Random rng{trainSeed(seed,id)};
  const auto d=deal(rng);
  engine23::Features a(d);
  const int hero=id&1;
  int guest=uniform(rng)*100<guests?int(uniform(rng)*3):-1;
  out.nodes=out.showdown=out.discards=out.events=0; out.guest=guest>=0;
  Step path[MAX_STEPS];
  int top=0,node=0;
  double inv=1,child=0;
  for(;;){
    const Node& v=nodes[node];
    out.nodes++;
    bool us=v.actor==hero;
#ifdef RIFFLE_TARGET
    int row=v.base+hardwareBucket(v,d,a,*index,scale);
#else
    int row=v.base+a.bucket(v,d,*tree);
#endif
    const Cell& r=cells[row];
    Vector p{},b{};
    if(!us && guest>=0) p=population(guest,v,d,a);
    else {
      p=normalize(r.regret,v.n);
      if(us)for(int i=0;i<v.n;i++)b[i]=r.base[i];
      else {
        auto& e=out.data[out.events++];
        e.row=row;e.action=-1;
        for(int i=0;i<4;i++)e.v[i]=(1.+double(id)/1048576.)*inv*p[i];
      }
    }
    int first=us&&v.actions[0]==-1;
    double mass=0;
    for(int i=first;i<v.n;i++)mass+=p[i];
    double explore=us?(mass>0?.45:1.):0;
    double factor=mass>0?(1.-explore)/mass:0;
    double u=uniform(rng),q,left=1;
    int k=first;
    for(;;k++) {
      q=k+1==v.n?left:factor*p[k]+explore/(v.n-first);
      if(u<q || k+1==v.n)break;
      u-=q;left-=q;
    }
    if(us){path[top++]={inv,q,row,v.n,k,first?-v.x:0,p,b};inv/=q;}
    if(v.tossing()){a.tossCard(v,d,k);out.discards++;}
    node=v.next[k];
    if(node<0){
      if(node==-2)child=(us?-1:1)*v.x;
      else {out.showdown=1;child=(hero?-1:1)*a.sign(d)*v.y;}
      break;
    }
  }
  while(top) {
    const auto& s=path[--top];
    double est[4]{},ev=0;
    for(int i=0;i<s.n;i++){
      double base=(i==0 && s.fold)?s.fold:s.b[i];
      est[i]=base+(i==s.index?(child-base)/s.q:0.);
      ev+=est[i]*s.p[i];
    }
    Event& e=out.data[out.events++];
    e.action=s.index;e.row=s.row;e.child=std::clamp(child,-400.,400.);
    for(int i=0;i<4;i++)e.v[i]=i<s.n?(est[i]-ev)*s.inv:0;
    child=ev;
  }
}
#ifdef RIFFLE_TARGET
#pragma omp end declare target
#endif

// Split each update into four signed, integral limbs to keep MPI_SUM
// independent of its reduction order. Each limb has <=31 bits. No row
// occurs twice on one trajectory, so a 2^20-hand batch stays below 2^52.
// The smallest limb is rounded to units of 2^-48.
constexpr int stride=52;
using Change=std::array<double,stride>;
inline void contribute(Change& a,int k,double value){
  if(!value)return;
  if(!(std::abs(value)<0x1p75))throw std::runtime_error("update out of range");
  double* v=a.data()+4*k;
  constexpr double unit[3]={0x1p45,0x1p14,0x1p-17};
  for(int i=0;i<3;i++){
    double high=std::trunc(value/unit[i]);
    v[i]+=high;
    value-=high*unit[i];
  }
  v[3]+=std::round(value*0x1p48);
}
inline double combine(const double* a,int k){
  auto* v=a+4*k;
  return ((v[0]*0x1p45+v[1]*0x1p14)+v[2]*0x1p-17)+v[3]*0x1p-48;
}
struct Team {
  int rank=0,ranks=1;
  void sum(u64* p,int n)const {
#ifdef RIFFLE_MPI
    if(ranks>1)check(!MPI_Allreduce(MPI_IN_PLACE,p,n,MPI_UINT64_T,MPI_SUM,MPI_COMM_WORLD),"MPI counts");
#else
    (void)p;(void)n;
#endif
  }
  void sum(double* p,int n)const {
#ifdef RIFFLE_MPI
    if(ranks>1&&n) check(!MPI_Allreduce(MPI_IN_PLACE,p,n,MPI_DOUBLE,MPI_SUM,MPI_COMM_WORLD),"MPI deltas");
#else
    (void)p;(void)n;
#endif
  }
  void verify(u64 x)const {
    std::vector<u64> a(ranks);a[rank]=x;sum(a.data(),ranks);
    for(auto y:a)check(x==y,"ranks disagree on starting state or controls");
  }
};
struct Batch {
  std::unordered_map<int,Change> local;
  u64 stats[4]{};
  void add(const Trace& t){
    stats[0]+=t.nodes;stats[1]+=t.showdown;stats[2]+=t.discards;stats[3]+=t.guest;
    for(int i=0;i<t.events;i++) {
      const auto& e=t.data[i];auto& a=local[e.row];int k=e.action;
      for(int j=0;j<4;j++)contribute(a,(k<0?4:0)+j,e.v[j]);
      if(k>=0){contribute(a,8+k,e.child);a[48+k]++;}
    }
  }
  size_t sync(Model& m,const Team& t) {
    t.sum(stats,4);
    auto& s=m.h.stats;
    s.nodes+=stats[0];s.show+=stats[1];s.discards+=stats[2];s.guests+=stats[3];
    // For <=64 ranks each rank owns one bit per row. SUM on disjoint
    // bit planes is equivalent to an OR. Large teams use a count per row.
    int lanes=t.ranks<=64?64/t.ranks:1;
    int bits=t.ranks<=64?t.ranks:1;
    int own=t.ranks<=64?t.rank:0;
    std::vector<u64> flags((m.t.rows+lanes-1)/lanes);
    for(auto& a:local)flags[a.first/lanes]|=1ULL<<((a.first%lanes)*bits+own);
    t.sum(flags.data(),int(flags.size()));
    std::vector<int> keys;
    for(int i=0;i<int(flags.size());i++){
      auto word=flags[i];
      if(lanes==1){if(word)keys.push_back(i);continue;}
      while(word){
        int lane=__builtin_ctzll(word)/bits;
        keys.push_back(i*lanes+lane);
        word&=~(((1ULL<<bits)-1)<<(lane*bits));
      }
    }
    // Bounded message size independent of the number of touched rows.
    constexpr size_t chunk=8192;
    for(size_t first=0;first<keys.size();first+=chunk){
      int n=int(std::min(keys.size()-first,chunk));
      std::vector<double> data(stride*n);
      for(int i=0;i<n;i++) {
        auto it=local.find(keys[first+i]);
        if(it!=local.end())std::copy_n(it->second.data(),stride,data.data()+stride*i);
      }
      t.sum(data.data(),stride*n);
#pragma omp parallel for schedule(static)
      for(int i=0;i<n;i++){
        auto& row=m.cells[keys[first+i]];auto* z=data.data()+stride*i;
        for(int k=0;k<4;k++){
          row.regret[k]=std::max(0.,row.regret[k]+combine(z,k));
          row.avg[k]+=combine(z,k+4);
          if(z[k+48]>0){
            u64 visits=u64(z[k+48]);
            using Count=std::remove_reference_t<decltype(row.count[k])>;
            constexpr auto limit=std::numeric_limits<Count>::max();
            row.count[k]+=std::min<u64>(visits,limit-row.count[k]);
            // Aggregate clipped child observations before a single update.
            double blend=visits/(8.+std::min<u64>(120u,row.count[k])+visits-1.);
            row.base[k]+=(combine(z,k+8)/visits-row.base[k])*blend;
          }
        }
      }
    }
    return keys.size();
  }
};
u64 integer(const string& s) {
  u64 x=0;auto r=std::from_chars(s.data(),s.data()+s.size(),x);
  check(r.ec==std::errc()&&r.ptr==s.data()+s.size(),"bad number");return x;
}
int run(int argc,char** argv,const Team& team) {
  Meta h;h.scale=1;
  u64 hands=0,batch=8192,threads=1,every=0;
  string in,out,convert;
  bool configured=false,batchSet=false;
  Access how;
  for(int i=1;i<argc;i+=2){
    check(i+1<argc,"missing value");
    string key=argv[i],v=argv[i+1];
    if(key=="--resume")in=v;
    else if(key=="--out")out=v;
    else if(key=="--export")convert=v;
    else if(key=="--hands")hands=integer(v);
    else if(key=="--batch"){batch=integer(v);batchSet=true;}
    else if(key=="--threads")threads=integer(v);
    else if(key=="--every")every=integer(v);
    else {
      configured=true;
      if(key=="--cluster")h.learned=integer(v);
      else if(key=="--resolution")h.scale=integer(v);
      else if(key=="--seed")h.seed=integer(v);
      else if(key=="--population")h.guests=integer(v);
      else throw std::runtime_error("unknown argument "+key);
    }
  }
  if(!in.empty()){
    check(!configured,"resume preserves seed, population and abstraction");
    std::ifstream f(in,std::ios::binary);
    f.read((char*)&h,sizeof(h));
    check(f.good()&&h.magic==Meta{}.magic,"invalid state");
    // A trainer checkpoint must carry its lineage and hold floored regrets
    // in this precision. Model::load refuses anything else.
    if(h.version!=Meta{}.version&&!Model::legacy(h.version)){
      check(h.version>>32==version,"unknown algorithm");
      how.native=true;
      auto saved=h.version&0xffffffffULL;
      check(!batchSet || batch==saved,"resume preserves batch");
      batch=saved;
    }
  }
  check(h.scale<=16&&h.learned<=2&&h.guests<100&&h.seed,"invalid model");
  check(threads&&threads<=256&&batch&&batch<=1048576&&hands>h.hands&&hands<=1000000000000000ULL,
        "--threads 1..256 --batch 1..1048576 --hands cumulative_count");
  check(!out.empty()&&out!=convert&&(convert.empty()||convert!=in),"set different checkpoint and export paths");
  omp_set_dynamic(0);omp_set_num_threads(threads);
  int actual=0;
#pragma omp parallel
  {
#pragma omp single
    actual=omp_get_num_threads();
  }
  check(actual==int(threads),"team unavailable");
#ifdef RIFFLE_TARGET
  check(!h.learned,"offload requires cluster 0");
  int devices=omp_get_num_devices();
  const char* testEnv=std::getenv("RIFFLE_TEST_HOST");
  const bool testHost=testEnv&&string(testEnv)=="1";
  check(devices>0||testHost,"no OpenMP accelerator");
  if(devices)omp_set_default_device(team.rank%devices);
  int onHost=1;
#pragma omp target map(from:onHost)
  {onHost=omp_is_initial_device();}
  check(!onHost||testHost,"target fell back to CPU");
  const char* where=onHost?"host-test":"device";
#else
  const char* where="cpu";
#endif
  Model m(h);
  if(!in.empty())m.load(in,how);
  // Only --export writes this history. The state files have no lineage block.
  m.begin(kindSync,actual,team.ranks);
  m.h.version=(version<<32)|batch;
  team.verify(m.digest());team.verify(hands);
  auto* nodes=m.t.nodes.data();
  auto* cells=m.cells.data();
  const u64 seed=h.seed;
  int guests=int(h.guests);
  constexpr int tile=4096;
  std::vector<Trace> buffer(tile);
  Trace* trace=buffer.data();
  double start=omp_get_wtime();
  u64 steps=0,last=0;
  while(m.h.hands<hands) {
    auto curr=m.h.hands,n=std::min(batch,hands-curr);
    auto first=curr+(n*team.rank)/team.ranks;
    auto end=curr+(n*(team.rank+1))/team.ranks;
    Batch group;
#ifdef RIFFLE_TARGET
    auto* idx=&m.t.idx;
    int nodeCount=int(m.t.nodes.size()),rowCount=m.t.rows,scale=m.t.scale;
#pragma omp target data map(to:idx[0:1],nodes[0:nodeCount],cells[0:rowCount])
#endif
    {
      for(u64 pos=first;pos<end;pos+=tile) {
        int length=int(std::min<u64>(end-pos,tile));
#ifdef RIFFLE_TARGET
        int host=0;
#pragma omp target teams distribute parallel for map(from:trace[0:length],host) map(to:idx[0:1],nodes[0:nodeCount],cells[0:rowCount])
        for(int i=0;i<length;i++){
          if(i==0)host=omp_is_initial_device();
          trajectory(trace[i],nodes,cells,idx,scale,pos+i,seed,guests);
        }
        check(host==onHost,"unexpected offload fallback");
#else
#pragma omp parallel for schedule(static)
        for(int i=0;i<length;i++)
          trajectory(trace[i],nodes,cells,&m.t,pos+i,seed,guests);
#endif
        // Deterministic local accumulation in increasing hand order.
        for(int i=0;i<length;i++)group.add(trace[i]);
      }
    }
    last=group.sync(m,team);m.h.hands+=n;steps++;
    if(team.rank==0 && every && steps%every==0 && m.h.hands<hands)m.save(out);
  }
  auto digest=m.digest();team.verify(digest);
  if(!team.rank) {
    m.save(out);
    if(!convert.empty()) {
      m.h.version=Meta{}.version;
      m.history.back().last=m.h.hands;
      m.save(convert);
      m.h.version=(version<<32)|batch;
    }
    rusage mem{};getrusage(RUSAGE_SELF,&mem);
    auto& s=m.h.stats;
    std::cout<<"{\"algorithm\":"<<version<<",\"backend\":\""<<where<<"\",\"start\":"<<h.hands
      <<",\"hands\":"<<m.h.hands<<",\"nodes\":"<<s.nodes<<",\"showdowns\":"<<s.show
      <<",\"discards\":"<<s.discards<<",\"guests\":"<<s.guests<<",\"cluster\":"<<m.h.learned
      <<",\"scale\":"<<m.h.scale<<",\"batch\":"<<batch<<",\"updates\":"<<steps<<",\"ranks\":"<<team.ranks
      <<",\"workersPerRank\":"<<actual<<",\"lastActiveRows\":"<<last<<",\"digest\":\""<<std::hex<<digest
      <<std::dec<<"\",\"seconds\":"<<omp_get_wtime()-start<<",\"rootKiB\":"<<mem.ru_maxrss<<"}\n";
  }
  return 0;
}
} // namespace distributed23
int main(int argc,char** argv){
  distributed23::Team team;
#ifdef RIFFLE_MPI
  int support=0;
  MPI_Init_thread(&argc,&argv,MPI_THREAD_FUNNELED,&support);
  if(support<MPI_THREAD_FUNNELED){MPI_Abort(MPI_COMM_WORLD,1);return 1;}
  MPI_Comm_rank(MPI_COMM_WORLD,&team.rank);MPI_Comm_size(MPI_COMM_WORLD,&team.ranks);
#endif
  try {distributed23::run(argc,argv,team);}
  catch(const std::exception& e){
    std::cerr<<e.what()<<"\n";
#ifdef RIFFLE_MPI
    MPI_Abort(MPI_COMM_WORLD,1);
#endif
    return 1;
  }
#ifdef RIFFLE_MPI
  MPI_Finalize();
#endif
}
