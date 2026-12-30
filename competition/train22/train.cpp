#include "sample.hpp"
#include <chrono>
#include <cstdio>
#include <fstream>
#include <iostream>
#include <iomanip>
#include <limits>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>
#include <charconv>
#include <omp.h>
#include <sys/resource.h>
#ifdef RIFFLE_MPI
#define OMPI_SKIP_MPICXX 1
#include <mpi.h>
#endif
using namespace toss;
using std::string;
using Clock = std::chrono::steady_clock;
constexpr u64 MAGIC=0x524946464c453232ULL;
struct Header {
  u64 magic=MAGIC,version=VERSION,rows=ROWS,seed=93847,hands=0,epoch=0,nodes=0,show=0,tosses=0,batch=262144;
};
struct Row { double regret[4]{}, avg[4]{}, baseline[4]{}; };
static_assert(sizeof(Delta)==16*sizeof(double));
static_assert(sizeof(Totals)==3*sizeof(u64));

int arity(int id) {
  if(id>=TOSS0 && id<POST0) return 3;
  int kind=id<TOSS0?(id/PREF)%KINDS:((id-POST0)/MADE)%KINDS;
  constexpr int sizes[]={2,3,4,2,2,3,4,4};
  return sizes[kind];
}
void require(bool ok,const string& what) { if(!ok) throw std::runtime_error(what); }
u64 number(const string& s) {
  u64 x=0;
  auto r=std::from_chars(s.data(),s.data()+s.size(),x);
  require(r.ec==std::errc() && r.ptr==s.data()+s.size(),"invalid integer: "+s);
  return x;
}
using Rows=std::vector<Row>;
u64 checksum(const Header& h,const Rows& rows) {
  u64 v=14695981039346656037ULL;
  auto digest=[&](const void* data,size_t n) {
    auto p=static_cast<const unsigned char*>(data);
    for(size_t i=0;i<n;i++) v=(v^p[i])*1099511628211ULL;
  };
  digest(&h,sizeof(h)); digest(rows.data(),ROWS*sizeof(Row));
  return v;
}
void save(const string& path,const Header& h,const Rows& rows) {
  auto tmp=path+".partial";
  std::ofstream f(tmp,std::ios::binary);
  auto sum=checksum(h,rows);
  f.write((char*)&h,sizeof(h)).write((char*)rows.data(),ROWS*sizeof(Row)).write((char*)&sum,sizeof(sum));
  f.close();
  require(f.good() && std::rename(tmp.c_str(),path.c_str())==0,"checkpoint write failed");
}
void load(const string& path,Header& h,Rows& rows) {
  std::ifstream f(path,std::ios::binary);
  u64 sum=0;
  f.read((char*)&h,sizeof(h)).read((char*)rows.data(),ROWS*sizeof(Row)).read((char*)&sum,sizeof(sum));
  require(f.good() && f.peek()==EOF && h.magic==MAGIC && h.version==VERSION && h.rows==ROWS
          && h.batch && sum==checksum(h,rows),"invalid or truncated checkpoint");
}
Policy make(const Row& r,int n) {
  double sum=0;
  for(int i=0;i<n;i++) sum+=r.regret[i];
  Policy p;
  for(int i=0;i<n;i++) {
    p.p[i]=sum>0?r.regret[i]/sum:1./n;
    p.base[i]=r.baseline[i];
  }
  return p;
}
void update(Row& r, const Delta& z, int n, double weight) {
  for(int i=0;i<n;i++) {
    r.regret[i]=std::max(0.,r.regret[i]+z.regret[i]);
    r.avg[i]+=z.avg[i]*weight;
    if(z.count[i]) {
      double v=std::clamp(z.value[i]/z.count[i],-400.,400.);
      r.baseline[i]+=(v-r.baseline[i])*(z.count[i]/(z.count[i]+8.));
    }
  }
}

#ifdef RIFFLE_TARGET
// Identical sampler with atomics into a rank-private buffer. MPI, when
// enabled, reduces these deltas on the host before clipping any regrets.
void targetBatch(const Index& idx,Policy* pi,Delta* deltas,u64 begin,u64 end,
                 u64 seed,u64& nodes,u64& show,u64& tosses) {
  std::fill_n(deltas,ROWS,Delta{});
  const Index* ids=&idx;
  u64 a=0,b=0,c=0;
#pragma omp target teams distribute parallel for map(to:ids[0:1],pi[0:ROWS]) map(tofrom:deltas[0:ROWS]) reduction(+:a,b,c)
  for(u64 i=begin;i<end;i++) {
    auto stats=trajectory(*ids,pi,deltas,seed,i);
    a+=stats.nodes;b+=stats.show;c+=stats.tosses;
  }
  nodes=a;show=b;tosses=c;
}
#endif

#ifndef RIFFLE_TARGET
// Keep thread-private sums in first-touch order. No moves or precision
// changes when a new slab is needed. Merge in the same order as dense mode.
class SparseDeltas {
  static constexpr int PAGE = 256;
  static_assert(ROWS < 65536);
  std::vector<uint16_t> slot = std::vector<uint16_t>(ROWS);
  std::vector<std::unique_ptr<Delta[]>> pages;
  int used = 0;
  Delta& at(int k) { return pages[k/PAGE][k%PAGE]; }
public:
  Delta& operator[](int id) {
    if(!slot[id]) {
      if(used == int(pages.size())*PAGE)
        pages.push_back(std::make_unique<Delta[]>(PAGE));
      slot[id] = ++used;
      at(used-1) = Delta{};
    }
    return at(slot[id]-1);
  }
  const Delta* get(int id) {
    return slot[id] ? &at(slot[id]-1) : nullptr;
  }
  void reset() {
    std::fill(slot.begin(),slot.end(),0);
    used=0;
  }
};
#endif

int train(int argc,char** argv,int rank,int world) {
  Header h;
  u64 target=0,threads=std::min(omp_get_max_threads(),256),every=100;
  string out,in;
#ifndef RIFFLE_TARGET
  string layout="auto";
#endif
  bool setSeed=false,setBatch=false;
  for(int i=1;i<argc;i+=2) {
    string arg=argv[i];
    require(i+1<argc,"expected value for "+arg);
    string v=argv[i+1];
    if(arg=="--out") out=v;
#ifndef RIFFLE_TARGET
    else if(arg=="--layout") layout=v;
#endif
    else if(arg=="--resume") in=v;
    else if(arg=="--hands") target=number(v);
    else if(arg=="--threads") threads=number(v);
    else if(arg=="--seed") { h.seed=number(v);setSeed=true; }
    else if(arg=="--batch") { h.batch=number(v);setBatch=true; }
    else if(arg=="--every") every=number(v);
    else throw std::runtime_error("unknown option "+arg);
  }
  require(threads>0 && threads<=256 && !out.empty() && every>0,"--threads 1..256 --hands N --out checkpoint [--resume file]");
  Rows rows(ROWS);
  if(!in.empty()) {
    require(!setBatch && !setSeed,"resume preserves seed and batch");
    load(in,h,rows);
  }
  require(h.batch>0 && h.batch<=1000000000 && target>h.hands && target<=1000000000000000ULL,"invalid batch or cumulative hand target");
  require(h.seed && h.seed <= std::numeric_limits<u64>::max()-target,"choose a positive seed with room for all hands");
  auto idx=index3();
  require(idx.groups==PREF,"preflop index");
  omp_set_dynamic(0);
  omp_set_num_threads(threads);
  int actual=0;
#pragma omp parallel
  {
#pragma omp single
    actual=omp_get_num_threads();
  }
  require(actual==int(threads),"worker count unavailable");
  std::vector<Policy> policy(ROWS);
  for(int i=0;i<ROWS;i++) policy[i]=make(rows[i],arity(i));
  std::vector<Delta> total(ROWS);
#ifndef RIFFLE_TARGET
  require(layout=="auto" || layout=="dense" || layout=="sparse","--layout auto|dense|sparse");
  bool sparse=layout=="sparse" || (layout=="auto" && actual>32);
  std::vector<std::vector<Delta>> workers(sparse ? 0 : actual);
  std::vector<SparseDeltas> compact(sparse ? actual : 0);
  if(!sparse) {
#pragma omp parallel for schedule(static)
    for(int t=0;t<actual;++t) workers[t].resize(ROWS);
  }
#else
  bool fallback=std::getenv("RIFFLE_TEST_HOST")!=nullptr;
  int devices=omp_get_num_devices();
  require(devices>0 || fallback,"GPU offload device unavailable");
  if(devices) omp_set_default_device(rank%devices);
  int host=1;
#pragma omp target map(from:host)
  { host=omp_is_initial_device(); }
  require(!host || fallback,"offload unavailable, refusing silent CPU fallback");
  std::cerr<<(host?"test on host":"accelerator")<<" target, rank "<<rank<<"\n";
#endif
  auto started=Clock::now();
  u64 before=h.hands;
  while(h.hands<target) {
    u64 batch=std::min(target-h.hands,h.batch), first=h.hands+batch*rank/world;
    u64 last=h.hands+batch*(rank+1)/world;
    u64 nodes=0,show=0,tosses=0;
#ifndef RIFFLE_TARGET
#pragma omp parallel for schedule(static) reduction(+:nodes,show,tosses)
    for(u64 hand=first;hand<last;++hand) {
      int t=omp_get_thread_num();
      auto z=sparse ? trajectory(idx,policy.data(),compact[t],h.seed,hand)
                    : trajectory(idx,policy.data(),workers[t].data(),h.seed,hand);
      nodes+=z.nodes;show+=z.show;tosses+=z.tosses;
    }
#pragma omp parallel for schedule(static)
    for(int j=0;j<ROWS;++j) {
      Delta x{};
      for(int t=0;t<actual;++t) {
        const Delta* ptr=sparse ? compact[t].get(j) : &workers[t][j];
        if(!ptr) continue;
        const auto& z=*ptr;
        for(int i=0;i<4;i++) {
          x.regret[i]+=z.regret[i]; x.avg[i]+=z.avg[i];
          x.count[i]+=z.count[i]; x.value[i]+=z.value[i];
        }
        if(!sparse) workers[t][j]=Delta{};
      }
      total[j]=x;
    }
    if(sparse) {
#pragma omp parallel for schedule(static)
      for(int t=0;t<actual;++t) compact[t].reset();
    }
#else
    targetBatch(idx,policy.data(),total.data(),first,last,h.seed,nodes,show,tosses);
#endif
    Totals stats{nodes,show,tosses};
#ifdef RIFFLE_MPI
    if(world>1) {
      MPI_Allreduce(MPI_IN_PLACE,total.data(),ROWS*16,MPI_DOUBLE,MPI_SUM,MPI_COMM_WORLD);
      MPI_Allreduce(MPI_IN_PLACE,&stats,3,MPI_UINT64_T,MPI_SUM,MPI_COMM_WORLD);
    }
#endif
    h.nodes+=stats.nodes;h.show+=stats.show;h.tosses+=stats.tosses;
    h.hands+=batch;
    ++h.epoch;
#pragma omp parallel for schedule(static)
    for(int i=0;i<ROWS;i++) {
      int n=arity(i);
      update(rows[i],total[i],n,double(h.epoch)/h.batch);
      policy[i]=make(rows[i],n);
    }
    if(!rank && (h.hands==target || h.epoch%every==0)) {
      save(out,h,rows);
      double wall=std::chrono::duration<double>(Clock::now()-started).count();
      rusage memory{};getrusage(RUSAGE_SELF,&memory);
      int covered=0;
      for(auto& r:rows) covered+=r.avg[0]+r.avg[1]+r.avg[2]+r.avg[3]>0;
      std::cout << std::setprecision(10) << "{\"hands\":"<<h.hands<<",\"start\":"<<before
       <<",\"seconds\":"<<wall<<",\"dealsPerSecond\":"<<(h.hands-before)/wall
       <<",\"epoch\":"<<h.epoch<<",\"batch\":"<<h.batch<<",\"nodes\":"<<h.nodes
       <<",\"showdowns\":"<<h.show<<",\"discards\":"<<h.tosses<<",\"workersPerRank\":"<<actual
       <<",\"ranks\":"<<world<<",\"rootPeakKiB\":"<<memory.ru_maxrss<<",\"usedRows\":"<<covered
       <<",\"seed\":"<<h.seed<<"}"<<std::endl;
    }
  }
  return 0;
}
#ifndef RIFFLE_NO_MAIN
int main(int argc,char** argv) {
  int rank=0,world=1;
#ifdef RIFFLE_MPI
  int provided=0;
  MPI_Init_thread(&argc,&argv,MPI_THREAD_FUNNELED,&provided);
  if(provided < MPI_THREAD_FUNNELED) {
    std::cerr<<"MPI does not support a threaded process\n";
    MPI_Abort(MPI_COMM_WORLD,1);
    return 1;
  }
  MPI_Comm_rank(MPI_COMM_WORLD,&rank);MPI_Comm_size(MPI_COMM_WORLD,&world);
#endif
  try {
    train(argc,argv,rank,world);
  } catch(const std::exception& e) {
    std::cerr<<e.what()<<'\n';
#ifdef RIFFLE_MPI
    MPI_Abort(MPI_COMM_WORLD,1);
#endif
    return 1;
  }
#ifdef RIFFLE_MPI
  MPI_Finalize();
#endif
}
#endif
