#include "solver.hpp"
#include <set>
#include <iostream>
#include <iomanip>
#ifdef __linux__
#include <sys/resource.h>
#endif

namespace table23 {
template<typename T> T read() {
  T x;
  require(bool(std::cin>>x),"bad table input");
  return x;
}
int integer(int lo,int hi) {
  int v=read<int>();
  require(v>=lo && v<=hi,"integer field out of range");
  return v;
}
void run() {
  std::ios::sync_with_stdio(false);
  Game g;
  auto& core=g.core;
  int n=core.n=integer(2,9);
  core.sb=read<int>();core.bb=read<int>();g.ante=read<int>();
  g.street=integer(0,3);g.deadPot=read<int>();
  g.rake=read<double>();g.rakeCap=read<double>();
  g.noFlopNoDrop=integer(0,1);
  g.tournament=integer(0,1);g.exact=integer(0,1);
  for(int j=0;j<cardsOn[g.street];++j) g.board[j]=integer(0,51);
  for(int p=0;p<n;++p) {
    core.stacks[p]=read<int>();
    if(g.tournament) { g.prizes[p]=read<double>();g.bounty[p]=read<double>(); }
  }
  for(auto& m:g.menus) {
    m.cap=integer(0,8);
    m.jam=integer(0,1);
    m.checkOnly=integer(0,(1<<n)-1);
    int num=integer(0,8);
    while(num--)m.sizes.push_back(read<double>());
  }
  Solver solve(g);
  for(int p=0;p<n;++p) {
    int k=integer(1,1326);
    for(int i=0;i<k;++i) {
      int a=integer(0,51),b=integer(0,51);
      for(int j=0;j<cardsOn[g.street];++j)
        require(g.board[j]!=a && g.board[j]!=b,"board blocker in range");
      solve.dealer.ranges[p].add(a,b,i,read<double>());
    }
  }
  int deals=integer(n,1000000000), tests=integer(2,1000000000), dev=integer(0,tests);
  require(dev!=1,"need multiple evaluation pairs");
  solve.limit=integer(1,1000000);
  int seed=integer(0,2147483647);
  int queries=integer(0,5000);
  std::set<std::string> requested;
  while(queries--) {
    auto q=read<std::string>();
    requested.insert(q=="-"?"":q);
  }
  std::cin>>std::ws;
  if(std::cin.peek()!=EOF) solve.poolLimit=integer(0,100000);
  bool exportPool=false;
  if(solve.poolLimit) {
    std::cin>>std::ws;
    if(std::cin.peek()!=EOF)exportPool=integer(0,1);
  }
  std::string extra;
  require(!(std::cin>>extra),"trailing input");
  solve.solve(deals,tests,dev,seed);
  auto& out=std::cout;
  out<<std::setprecision(14)<<"{";
#ifdef __linux__
  struct rusage stats{};
  if(!getrusage(RUSAGE_SELF,&stats)) out<<"\"peakKiB\":"<<stats.ru_maxrss<<",";
#endif
  out<<"\"trainSeconds\":"<<solve.seconds<<",\"trainAttempts\":"<<solve.attempts
    <<",\"trainingLeaves\":"<<solve.sampledLeaves<<",\"saturatedVisits\":"<<solve.saturated
    <<",\"rows\":"<<solve.rows.size()<<",\"fee\":"<<solve.fees.mean(tests)
    <<",\"seats\":[";
  for(int p=0;p<n;++p) {
    if(p)out<<",";
    out<<"{\"ev\":"<<solve.utility[p].mean(tests)<<",\"se\":"<<solve.utility[p].se(tests)
       <<",\"netChips\":"<<solve.net[p].mean(tests)<<",\"bounty\":"<<solve.knockout[p].mean(tests);
    if(g.tournament) out<<",\"initialIcm\":"<<solve.payouts.prior[p];
    if(dev) out<<",\"passiveGain\":"<<solve.passive[p].mean(dev)
               <<",\"passiveSE\":"<<solve.passive[p].se(dev)
               <<",\"pressureGain\":"<<solve.pressure[p].mean(dev)
               <<",\"pressureSE\":"<<solve.pressure[p].se(dev);
    out<<"}";
  }
  unsigned sizes[4]{};
  std::vector<const std::string*> keys;
  for(const auto& kv:solve.rows) {
    ++sizes[kv.second.street];
    if(requested.empty()) continue;
    auto path=kv.first.substr(0,kv.first.find(':'));
    if(requested.count("*") || requested.count(path)) keys.push_back(&kv.first);
  }
  require(keys.size()<=150000,"select fewer public histories for export");
  std::sort(keys.begin(),keys.end(),[](auto a,auto b){return *a<*b;});
  out<<"],\"streets\":[";
  for(int j=0;j<4;++j) {
    if(j)out<<",";
    out<<"{\"rows\":"<<sizes[j]<<",\"trainVisits\":"<<solve.trainVisits[j]
       <<",\"queries\":"<<solve.reached[j]<<",\"hits\":"<<solve.hit[j]<<"}";
  }
  size_t bytes=0;
  if(solve.poolLimit) {
    out<<"],\"pool\":{\"rows\":"<<solve.pool.size()<<",\"rejectedUpdates\":"<<solve.poolMissed;
    if(dev) {
      auto metric=[&](const char* name,const Metric& before,const Metric& after,const Metric& paired) {
        out<<",\""<<name<<"\":{\"control\":"<<before.mean(dev)<<",\"pooled\":"<<after.mean(dev)
           <<",\"delta\":"<<paired.mean(dev)<<",\"pairedSE\":"<<paired.se(dev)<<"}";
      };
      metric("pressure",solve.controlPressure,solve.pooledPressure,solve.pressureDelta);
      metric("passive",solve.controlPassive,solve.pooledPassive,solve.passiveDelta);
    }
    out<<",\"streets\":[";
    for(int j=0;j<4;++j) {
      if(j)out<<",";
      out<<"{\"controlQueries\":"<<solve.controlQueries[j]<<",\"controlHits\":"<<solve.controlHit[j]
         <<",\"controlFallback\":"<<solve.controlFallback[j]
         <<",\"fallbackHits\":"<<solve.pooled[j]<<"}";
    }
    out<<"]";
    if(exportPool) {
      std::vector<const std::string*> pk;
      for(const auto& kv:solve.pool) if(kv.second.samples>=2)pk.push_back(&kv.first);
      std::sort(pk.begin(),pk.end(),[](auto a,auto b){return *a<*b;});
      out<<",\"policies\":[";
      bool first=true;
      for(auto key:pk) {
        const auto& row=solve.pool.at(*key);
        int choices=int(std::count(key->begin(),key->end(),'/'))-7;
        require(choices>=2 && choices<=maxActions,"invalid pool key");
        auto pi=row.policy(choices);
        if(pi==behavior(choices,nullptr,true))continue;
        if(!first)out<<",";
        first=false;
        bytes+=key->size()+100+44*choices;
        require(bytes<=62000000,"export too large");
        out<<"{\"key\":\""<<*key<<"\",\"samples\":"<<row.samples<<",\"strategy\":[";
        for(int j=0;j<choices;++j)out<<(j?",":"")<<pi[j];
        out<<"]}";
      }
      out<<"]";
    }
    out<<"},";
  } else out<<"],";
  out<<"\"policies\":[";
  bool first=true;
  for(auto pk:keys) {
    std::string key=*pk;
    auto& u=solve.rows.at(key);
    size_t i=key.find(':');
    auto pi=behavior(int(u.actions.size()),&u,true);
    bytes+=key.size()+130+u.actions.size()*44;
    require(bytes<=62000000,"export too large");
    if(!first)out<<",";
    first=false;
    out<<"{\"history\":\""<<key.substr(0,i)<<"\",\"bucket\":\""<<key.substr(i+1)
       <<"\",\"seat\":"<<u.seat<<",\"street\":"<<u.street<<",\"updates\":"<<u.updates
       <<",\"actions\":[";
    for(size_t k=0;k<u.actions.size();++k) out<<(k?",":"")<<"\""<<u.label(k)<<"\"";
    out<<"],\"strategy\":[";
    for(size_t k=0;k<u.actions.size();++k) out<<(k?",":"")<<pi[k];
    out<<"]}";
  }
  out<<"]}\n";
}
}
int main() try {
  table23::run();
} catch(const std::exception& e) {
  std::cerr<<e.what()<<"\n";
  return 1;
}
