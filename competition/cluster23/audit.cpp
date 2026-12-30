// Evaluate abstractions without running CFR. Both methods get identical labels,
// training states, hidden-card priors, sample budgets and holdout observations.
#include "../train22/game.hpp"
#include "ranked.hpp"
#include <algorithm>
#include <cassert>
#include <cstdio>
#include <vector>
namespace c=cluster23;
struct Row {
  double sums[3][16]{};
  int visits=0;
};
struct Code {
  int id=0, option[3]{};
};
struct Example {
  Code old,now,ranked;
  c::Sample truth{};
};
static Example example(int n,uint64_t seed,bool held) {
  Random rng{c::avalanche(seed)};
  auto d=toss::deal(rng);
  int b[6]={d.cards[6],d.cards[7],d.cards[3],d.cards[4],d.cards[8],d.cards[9]};
  if(n>=4)b[2+(seed&1)]=d.cards[1];
  toss::State s;
  s.street=n-1;
  s.exposed[0]=b[2];s.exposed[1]=b[3];
  Example e;
  auto& t=e.old;
  t.id=n<=3?toss::discardBucket(d.cards,d,s,t.option):toss::madeBucket(d.cards,d,s);
  assert(0<=t.id && t.id<(n<=3?toss::DISC:toss::MADE));
  c::Visible v(d.cards,b,n);
  auto f=c::features(v,n);
  auto m=c::closest(f,c::codes(n),n);
  e.ranked.id=m.id;
  if(n<=3)c::rankExposure(v,f,m,n,e.ranked.option);
  e.now.id=m.id;
  if(n<=3)for(int j=0;j<3;j++) {
    int mapped=std::find(v.original,v.original+3,t.option[j])-v.original;
    assert(mapped<3);
    t.option[j]=mapped;
    e.now.option[j]=c::combinations[m.perm][j];
  }
  e.truth=held?c::features<96,64>(v,n,0x824f31):c::features<24,16>(v,n,0x337654);
  return e;
}
struct Evaluator {
  Row model[257]{};
  int width,dim;
  Evaluator(int n):width(n<=3?3:1),dim(n==6?8:16){}
  void add(const Code& m,const c::Sample& truth) {
    for(int id:{m.id,256}) {
      auto& row=model[id];
      row.visits++;
      for(int j=0;j<width;j++) for(int i=0;i<dim;i++)
        row.sums[j][i]+=truth.x[m.option[j]].v[i]/255.;
    }
  }
  struct Loss {double error,regret;};
  int hits=0;
  Loss apply(const Code& m,const c::Sample& truth) {
    const bool hit=model[m.id].visits;
    hits+=hit;
    auto& row=model[hit?m.id:256];
    double error=0,oracle=-2,winning=-2,actual=0;
    for(int j=0;j<width;j++) {
      double target=1,estimate=1;
      for(int i=0;i<dim;i++) {
        double y=truth.x[m.option[j]].v[i]/255.;
        double pred=row.sums[j][i]/row.visits;
        error+=std::abs(y-pred);
        target-=y/dim;
        estimate-=pred/dim;
      }
      oracle=std::max(oracle,target);
      if(estimate>winning){winning=estimate;actual=target;}
    }
    return {error/(width*dim),oracle-actual};
  }
};
struct Stats {
  double a=0,b=0,sq=0;
  void add(double x,double y){a+=x;b+=y;sq+=(x-y)*(x-y);}
  void show(int n)const{
    double se=std::sqrt(std::max(0.,sq/n-((a-b)/n)*((a-b)/n))/(n-1));
    printf("{\"legacy\":%.9f,\"learned\":%.9f,\"differenceSE\":%.9f}",a/n,b/n,se);
  }
};
int main(int argc,char** argv) {
  bool confirm=argc==2 && std::strcmp(argv[1],"--confirm")==0;
  assert(argc==1||confirm);
  constexpr int train=16384, test=4096;
  for(int n=2;n<=(confirm?3:6);n++){
    std::vector<Example> data(train+test);
#pragma omp parallel for schedule(static)
    for(int i=0;i<train+test;i++)data[i]=example(n,(confirm?82000000ULL:50000000ULL)+1000000ULL*n+i,i>=train);
    Evaluator old(n),now(n),ranked(n);
    for(int i=0;i<train;i++) {
      auto& e=data[i];
      old.add(e.old,e.truth);now.add(e.now,e.truth);ranked.add(e.ranked,e.truth);
    }
    Stats shape,choice,otherShape,otherChoice;
    for(int i=train;i<train+test;i++) {
      auto& e=data[i];
      auto a=old.apply(e.old,e.truth),b=now.apply(e.now,e.truth);
      auto r=ranked.apply(e.ranked,e.truth);
      otherShape.add(a.error,r.error);
      otherChoice.add(a.regret,r.regret);
      shape.add(a.error,b.error);
      choice.add(a.regret,b.regret);
    }
    printf("{\"cards\":%d,\"train\":%d,\"test\":%d,\"legacyHits\":%d,\"learnedHits\":%d,\"meanAbsError\":",n,train,test,old.hits,now.hits);
    shape.show(test);
    if(n<=3){printf(",\"discardLoss\":");choice.show(test);
      printf(",\"rankedShape\":");otherShape.show(test);
      printf(",\"rankedLoss\":");otherChoice.show(test);
    }
    puts("}");fflush(stdout);
  }
}
