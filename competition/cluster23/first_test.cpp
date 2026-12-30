#include "../train22/game.hpp"
#include "first_lut.hpp"
#include <array>
#include <cassert>
#include <cstdio>
#include <fstream>
#include <omp.h>
#include <vector>
#include <sys/resource.h>
#ifdef NDEBUG
#error Tests require assertions
#endif
namespace c=cluster23;
namespace f=cluster23::first;
struct Query { int h[3],b[2]; };
template<bool ranked,bool fast> inline int lookup(const Query& q) {
  int a[3]{};
  int id=fast?c::lookupFirst(q.h,q.b,ranked,a):
    ranked?c::lookupRanked(q.h,q.b,2,a):c::lookup(q.h,q.b,2,a);
  return id|(a[0]<<8)|(a[1]<<10)|(a[2]<<12);
}
static void check(const Query& q) {
  assert((lookup<false,true>(q)==lookup<false,false>(q)));
  assert((lookup<true,true>(q)==lookup<true,false>(q)));
}
template<bool ranked,bool fast> static double ns(const std::vector<Query>& samples,int count,
                                               uint64_t& checksum) {
  // Warm the code path and report median wall time on a mixed random batch.
  std::vector<double> times;
  uint64_t sum=0;
  for(int pass=0;pass<6;pass++){
    uint64_t v=f::fnvStart;
    double start=omp_get_wtime();
    for(int i=0;i<count;i++){
      const auto& q=samples[(i+pass*1733)%samples.size()];
      v=(v^lookup<ranked,fast>(q))*1099511628211ULL;
    }
    double elapsed=omp_get_wtime()-start;
    if(pass)times.push_back(elapsed*1e9/count);
    sum^=v;
  }
  checksum=sum;
  std::sort(times.begin(),times.end());
  return times[times.size()/2];
}
template<bool ranked> static void bench(const std::vector<Query>& samples) {
  uint64_t direct=0,fast=0;
  double a=ns<ranked,true>(samples,8192,fast);
  double b=ns<ranked,false>(samples,8192,direct);
  assert(fast==direct);
  std::printf("{\"mode\":%d,\"timedQueriesPerPass\":8192,\"medianPasses\":5,\"tableNs\":%.3f,"
              "\"directNs\":%.3f,\"ratio\":%.3f,\"sameChecksum\":true}\n",ranked?2:1,a,b,b/a);
  std::fflush(stdout);
}
static int multiplicity(const c::Visible& v) {
  int stabilizer=1;
  for(int i=0;i<4;i++){
    int previous=v.equivalent[i]&((1<<i)-1);
    stabilizer*=1+__builtin_popcount(previous);
  }
  return 24/stabilizer;
}
int main(int argc,char** argv) {
  assert(argc==2);
  Query initial{{51,49,8},{43,25}};
  double start=omp_get_wtime();
  auto result=lookup<true,true>(initial);
  double init=omp_get_wtime()-start;
  assert((result==lookup<true,false>(initial)));
  std::printf("{\"firstCallMs\":%.6f,\"bytes\":%zu}\n",init*1000,sizeof(f::blob)-1);
  std::fflush(stdout);
  if(!std::strcmp(argv[1],"--cold"))return 0;
  std::ifstream file(argv[1],std::ios::binary);
  std::vector<char> bytes(sizeof(f::blob)-1);
  file.read(bytes.data(),bytes.size());
  assert(file.good() && file.peek()==EOF && !std::memcmp(bytes.data(),f::blob,bytes.size()));
  auto rejected=[&](size_t n){
    try{f::View invalid(bytes.data(),n);return false;}catch(const std::exception&){return true;}
  };
  assert(rejected(bytes.size()-1));
  for(int k:{0,8,16,f::offset,f::entries,int(bytes.size()-1)}){
    bytes[k]^=1;assert(rejected(bytes.size()));bytes[k]^=1;
  }
  f::View table(bytes.data(),bytes.size());
  std::vector<Query> samples(65536);
  Random rng{0x999acd53u};
  for(auto& q:samples) {
    uint64_t used=0;
    for(int& x:q.h)x=rng.draw(used);
    for(int& x:q.b)x=rng.draw(used);
  }
  bench<false>(samples);
  bench<true>(samples);
  int shuffled=0;
  for(int i=0;i<1024;i++)for(auto& perm:c::combinations){
    Query q=samples[i];
    for(int k=0;k<3;k++)q.h[k]=samples[i].h[perm[k]];
    if(i&1)std::swap(q.b[0],q.b[1]);
    check(q);
    shuffled++;
  }
  // Scan all disjoint physical states. For every occupied slot independently
  // verify its expected orbit size from the suit-permutation stabilizer.
  std::vector<uint8_t> seen(table.size);
  std::vector<Query> reps(table.size);
  int states=0,unique=0;
  for(int z=2;z<52;z++)for(int r=1;r<z;r++)for(int l=0;l<r;l++)
    for(int j=1;j<52;j++)for(int i=0;i<j;i++){
      if(i==l||i==r||i==z||j==l||j==r||j==z)continue;
      Query q{{l,r,z},{i,j}};
      c::Visible v(q.h,q.b,2);
      int slot=table.index(f::address(v));
      assert(slot>=0&&slot<table.size&&seen[slot]<24);
      if(!seen[slot]++){reps[slot]=q;unique++;}
      states++;
    }
  assert(states==22100*1176&&unique==table.size);
  std::printf("{\"physicalStates\":%d,\"canonicalStates\":%d,\"shuffled\":%d,"
              "\"missing\":0,\"corruptionsRejected\":7,\"binaryRoundTrip\":true}\n",states,unique,shuffled);
  std::fflush(stdout);
  double begin=omp_get_wtime();
#pragma omp parallel for schedule(static)
  for(int i=0;i<unique;i++){
    auto& q=reps[i];
    c::Visible v(q.h,q.b,2);
    assert(multiplicity(v)==seen[i]);
    check(q);
  }
  rusage mem{};getrusage(RUSAGE_SELF,&mem);
  std::printf("{\"referenceChecks\":%d,\"clusterAndOrderMismatches\":0,\"workers\":%d,"
              "\"seconds\":%.6f,\"peakKiB\":%ld}\n",unique*2,omp_get_max_threads(),
              omp_get_wtime()-begin,mem.ru_maxrss);
}
