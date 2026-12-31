#include "learn.hpp"
#include <charconv>
#include <chrono>
#include <iostream>
#include <omp.h>
#include <sys/resource.h>
using namespace engine23;
using std::string;
u64 integer(const string& s){
  u64 x=0;
  auto r=std::from_chars(s.data(),s.data()+s.size(),x);
  check(r.ec==std::errc()&&r.ptr==s.data()+s.size(),"invalid number");
  return x;
}
int main(int argc,char** argv)try{
  Meta h;string out,in,rule,from;
  u64 target=0,threads=1,interval=67108864;
  bool config=false,training=false,migrate=false;
  for(int j=1;j<argc;j+=2) {
    check(j+1<argc,"missing value");
    string a=argv[j],v=argv[j+1];
    if(a=="--describe") {
      check(argc==3,"--describe takes one checkpoint and no other flag");
      std::cout<<describe(v)<<"\n";
      return 0;
    }
    if(a=="--resume"||a=="--migrate"){check(in.empty(),"one source checkpoint");in=v;migrate=a=="--migrate";}
    else if(a=="--out")out=v;
    else if(a=="--legacy-rule")rule=v;
    else if(a=="--from-precision")from=v;
    else if(a=="--hands"){target=integer(v);training=true;}
    else if(a=="--threads"){threads=integer(v);training=true;}
    else if(a=="--every"){interval=integer(v);training=true;}
    else {
      config=true;
      if(a=="--seed")h.seed=integer(v);
      else if(a=="--resolution")h.scale=integer(v);
      else if(a=="--population")h.guests=integer(v);
      else if(a=="--cluster")h.learned=integer(v);
      else throw std::runtime_error("unknown flag "+a);
    }
  }
  // Statements about the source checkpoint. Neither is ever inferred.
  Access how;
  check(in.empty()?rule.empty()&&from.empty():true,"--legacy-rule and --from-precision describe a source checkpoint");
  if(!rule.empty())how.declared=parseRule(rule);
  if(!from.empty()){check(from=="compact","--from-precision takes compact");how.widen=true;}
  if(!in.empty()) {
    check(!config,"resume preserves model settings");
    h=Model::header(in);
  }
  if(migrate) {
    // Rewrite a checkpoint under the stated conversions. No training.
    check(!training&&!out.empty()&&out!=in,"--migrate takes --out and the statements about its source, nothing else");
    check(how.declared>=0||how.widen,"--migrate needs --legacy-rule floored|signed, --from-precision compact, or both");
    Model m(h);
    m.load(in,how);
    m.save(out);
    std::cout<<describe(out)<<"\n";
    return 0;
  }
  check(target>h.hands&&target<=1000000000000000ULL&&interval&&threads>=1&&threads<=256&&!out.empty(),"check hands, workers, interval and output");
  omp_set_dynamic(0);
  omp_set_num_threads(threads);
  int actual=0;
#pragma omp parallel
  {
#pragma omp single
    actual=omp_get_num_threads();
  }
  check(actual==int(threads),"team unavailable");
  Model m(h);
  if(!in.empty())m.load(in,how);
  m.begin(kindAsync,actual,1);
#ifdef _OPENMP
  const long runtime=_OPENMP;
#else
  const long runtime=0;
#endif
  auto start=std::chrono::steady_clock::now();
  while(m.h.hands<target) {
    u64 first=m.h.hands,n=std::min(interval,target-first);
    u64 nodes=0,show=0,discard=0,guests=0;
#pragma omp parallel for schedule(dynamic,2048) reduction(+:nodes,show,discard,guests)
    for(u64 i=first;i<first+n;i++){
      double weight=1.+double(i)/1048576.;
      auto z=trainOne(m,i,weight);
      nodes+=z.nodes;show+=z.show;discard+=z.discards;guests+=z.guests;
    }
    m.h.hands+=n;
    m.history.back().last=m.h.hands;
    auto& s=m.h.stats;s.nodes+=nodes;s.show+=show;s.discards+=discard;s.guests+=guests;
    m.save(out);
    int live=0,visited=0;
    for(auto& r:m.cells){
      live+=r.avg[0]+r.avg[1]+r.avg[2]+r.avg[3]>0;
      visited+=bool(r.count[0]|r.count[1]|r.count[2]|r.count[3]);
    }
    double duration=std::chrono::duration<double>(std::chrono::steady_clock::now()-start).count();
    rusage mem{};getrusage(RUSAGE_SELF,&mem);
    std::printf("{\"hands\":%llu,\"start\":%llu,\"seconds\":%.6f,\"rate\":%.1f,\"nodes\":%llu,\"show\":%llu,\"discards\":%llu,\"populationDeals\":%llu,\"rows\":%d,\"live\":%d,\"visited\":%d,\"threads\":%d,\"learned\":%d,\"scale\":%d,\"KiB\":%ld,\"rule\":\"%s\",\"precision\":\"%s\",\"segments\":%zu,\"openmp\":%ld,\"revision\":\"%s\"}\n",
     (unsigned long long)m.h.hands,(unsigned long long)h.hands,duration,(m.h.hands-h.hands)/duration,
     (unsigned long long)s.nodes,(unsigned long long)s.show,(unsigned long long)s.discards,(unsigned long long)s.guests,
     m.t.rows,live,visited,actual,m.t.learned,m.t.scale,mem.ru_maxrss,
     ruleName(buildRule),precisionName(buildPrecision),m.history.size(),runtime,m.history.back().revision);
    std::fflush(stdout);
  }
}catch(std::exception& e){std::cerr<<e.what()<<"\n";return 1;}
