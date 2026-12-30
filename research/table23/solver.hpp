#pragma once
#include "game.hpp"
#include <chrono>
#include <string>
#include <unordered_map>
#include <vector>

namespace table23 {
using Clock=std::chrono::steady_clock;
using Mix=std::array<double,maxActions>;
struct Metric {
  double sum=0,sq=0;
  void add(double v){sum+=v; sq+=v*v;}
  double mean(int n) const { return sum/n; }
  double se(int n) const { return std::sqrt(std::max(0.,sq-sum*sum/n)/(double(n)*(n-1))); }
};

inline std::string card(int c) {
  return std::string(1,"23456789TJQKA"[c/4])+"shdc"[c%4];
}
// No hidden cards or future streets appear in a player's key. All wager
// histories are exact, so price and sizes never alias inside an abstraction.
inline std::string observation(const Game& g,const Deal& d,int seat,int round) {
  int a=d.hole[seat][0], b=d.hole[seat][1], n=cardsOn[round];
  if(g.exact) {
    auto text=card(b)+card(a);
    if(n) text+="@";
    for(int i=0;i<n;++i) text+=card(d.board[i]);
    return text;
  }
  if(!round) {
    std::string key=card(b).substr(0,1)+card(a).substr(0,1);
    if(a/4!=b/4) key+=(a%4==b%4?'s':'o');
    return key;
  }
  int holding[7]={a,b}, suits[4]{},high=-1;
  unsigned mask=0,pub=0;
  for(int i=0;i<n;++i) {
    holding[2+i]=d.board[i];
    ++suits[d.board[i]%4];
    pub|=1u<<(d.board[i]/4);
    high=std::max(high,d.board[i]/4);
  }
  mask=pub|(1u<<(a/4))|(1u<<(b/4));
  bool fd=false,sd=false;
  if(round<3) {
    for(int i=0;i<4;++i) {
      int own=(a%4==i)+(b%4==i);
      fd|=own && suits[i]+own==4;
    }
    mask=(mask<<1)|(mask>>12);
    pub=(pub<<1)|(pub>>12);
    for(int i=0;i<=9;++i) {
      auto window=31u<<i;
      sd|=count(mask&window)==4 && (mask&window)!=(pub&window);
    }
  }
  const int score=hand_rank(holding,n+2),category=score>>20;
  // Top pair / overpair differs from a board pair or underpair.
  const int relative=category==1 ? (score>>12&15)>=high :
                     category==0 ? b/4>high :
                     round==3 && score==hand_rank(d.board,5) ? 0 : 1;
  return "m"+std::to_string(category)+"r"+std::to_string(relative)+
         (fd?"f":"")+(sd?"s":"");
}

inline std::string append(const std::string& path,const State& state,int amount) {
  return path.empty()?state.label(amount):path+"/"+state.label(amount);
}
inline int select(const Mix& p,int n,double u) {
  for(int j=0;j<n-1;++j) if((u-=p[j])<0) return j;
  return n-1;
}
struct Info {
  int seat,street;
  uint64_t updates=0,last=0;
  std::vector<int> actions;
  bool check;
  std::vector<double> reg,total;
  Info(const State& s,int j,const std::vector<int>& choices):
    seat(s.actor),street(j),actions(choices),check(s.top==s.paid[s.actor]),
    reg(choices.size()),total(choices.size()) {}
  std::string label(int i) const {
    int a=actions[i];
    return a>0 ? "R"+std::to_string(a) : a<0 ? "F" : check ? "X" : "C";
  }
  // Lazy exact time integral of this row's behavior. A row without
  // previous updates has uniform historical strategy.
  void integrate(uint64_t t,const Mix& p) {
    double weight=(t-last)*(.5*double(t+last+1));
    for(size_t a=0;a<reg.size();++a) total[a]+=weight*p[a];
    last=t;
  }
};
inline Mix behavior(int n,const Info* info,bool frozen) {
  Mix pi{};
  if(info) {
    auto& mass=frozen?info->total:info->reg;
    double sum=std::accumulate(mass.begin(),mass.end(),0.);
    if(sum>0) {
      for(int i=0;i<n;++i) pi[i]=mass[i]/sum;
      return pi;
    }
  }
  for(int i=0;i<n;++i) pi[i]=1./n;
  return pi;
}

// Copy only the sampled action returns into a bounded side table. Primary
// training still sees its original policies and exactly the same random draws.
struct PoolRow {
  uint64_t samples=0;
  Mix advantages{};
  void observe(const Mix& values,int n) {
    ++samples;
    double base=std::accumulate(values.begin(),values.begin()+n,0.)/n;
    for(int a=0;a<n;++a) advantages[a]+=values[a]-base;
  }
  Mix policy(int n) const {
    Mix out{};
    double sum=0;
    for(int a=0;a<n;++a) sum+=out[a]=std::max(0.,advantages[a]);
    if(!sum) return behavior(n,nullptr,true);
    for(int a=0;a<n;++a) out[a]/=sum;
    return out;
  }
};

// The call is capped by our actual stack. Exclude chips we cannot win
// from the contestable pot, including uncalled portions of an overbet.
// Preserve seat, live-player and queue counts, and every action's cost.
inline std::string poolKey(const Game& g,const State& s,int street,const Deal& d,
                           const std::vector<int>& moves) {
  int p=s.actor, matched=std::min(s.top,g.core.stacks[p]);
  int due=matched-s.paid[p],contestable=g.deadPot+due;
  for(int i=0;i<g.core.n;++i)contestable+=std::min(s.paid[i],matched);
  auto key=observation(g,d,p,street);
  for(int i:{street,p,count(s.live),count(s.pending),due,contestable,g.pot(s)})
    key+="/"+std::to_string(i);
  for(int a:moves) key+="/"+std::to_string(a>0?a-s.paid[p]:a);
  return key;
}

struct Solver {
  Game g;
  BoardDealer dealer;
  Payoffs payouts;
  State initial;
  std::unordered_map<std::string,Info> rows;
  int limit=300000,poolLimit=0;
  std::unordered_map<std::string,PoolRow> pool;
  uint64_t pooled[4]{},poolMissed=0,controlHit[4]{},controlQueries[4]{},controlFallback[4]{};
  Metric controlPressure,pooledPressure,pressureDelta,controlPassive,pooledPassive,passiveDelta;
  uint64_t reached[4]{},hit[4]{},trainVisits[4]{},sampledLeaves=0;
  uint64_t saturated=0,attempts=0;
  Metric fees,utility[seats],net[seats],knockout[seats],passive[seats],pressure[seats];
  double seconds=0;
  explicit Solver(const Game& cfg):g(cfg),payouts(g),initial(g.start()){}
  Solver(const Solver&)=delete;
  Solver& operator=(const Solver&)=delete;

  Info* query(const State& s,int round,const Deal& d,const std::string& path,
              const std::vector<int>& moves,bool create) {
    auto id=path+":"+observation(g,d,s.actor,round);
    auto it=rows.find(id);
    if(it!=rows.end()) {
      require(it->second.seat==s.actor && it->second.street==round &&
              moves==it->second.actions,"ambiguous information set");
      return &it->second;
    }
    if(!create) return nullptr;
    if(int(rows.size())>=limit) { ++saturated; return nullptr; }
    return &rows.try_emplace(std::move(id),s,round,moves).first->second;
  }
  // External sampling. Chance is drawn once, opponents are sampled, and
  // the traverser expands every action at a trained row. A saturated table
  // freezes unseen rows to uniform, with the event count exposed to callers.
  double train(const State& s,int round,const Deal& d,int hero,Rng& rng,
               const std::string& path,int tick) {
    if(s.actor<0) { ++sampledLeaves;return payouts.pay(s,d.ranks,round).utility[hero]; }
    ++trainVisits[round];
    auto m=g.actions(s,round);
    int n=int(m.size());
    Info* info=n>1 ? query(s,round,d,path,m,s.actor==hero) : nullptr;
    auto pi=behavior(n,info,false);
    auto next=[&](int a) {
      int street=round;
      auto t=g.step(s,street,m[a]);
      return train(t,street,d,hero,rng,append(path,s,m[a]),tick);
    };
    if(!info || s.actor!=hero) return next(select(pi,n,rng.uniform()));
    // unordered_map rehashing leaves pointers to existing rows valid.
    info->integrate(tick,pi);
    ++info->updates;
    Mix ev{};
    double value=0;
    for(int a=0;a<n;++a) {ev[a]=next(a);value+=ev[a]*pi[a];}
    for(int a=0;a<n;++a) info->reg[a]=std::max(0.,info->reg[a]+ev[a]-value);
    if(poolLimit) {
      auto key=poolKey(g,s,round,d,m);
      auto row=pool.find(key);
      if(row!=pool.end()) row->second.observe(ev,n);
      else if(int(pool.size())<poolLimit) pool[std::move(key)].observe(ev,n);
      else ++poolMissed;
    }
    return value;
  }
  Settlement play(const Deal& d,uint64_t draws,int alternate=-1,bool aggressive=false,bool control=false) {
    int street=g.street;
    State s=initial;
    std::string path;
    // A paired random stream indexed by the seat and its own decision count.
    int seen[seats]{};
    while(s.actor>=0) {
      auto moves=g.actions(s,street);
      int n=int(moves.size()),a=0;
      if(n>1) {
        if(s.actor==alternate) {
          a=aggressive && moves.back()>0 ? n-1 : moves[0]==-1;
        } else {
          auto row=query(s,street,d,path,moves,false);
          auto pi=behavior(n,row,true);
          bool served=false;
          if((!control || alternate<0) && !row && poolLimit) {
            auto it=pool.find(poolKey(g,s,street,d,moves));
            if(it!=pool.end() && it->second.samples>=2) {
              auto estimate=it->second.policy(n);
              served=estimate!=pi;
              if(!control)pi=estimate;
            }
          }
          if(alternate<0) {
            if(control) {
              ++controlQueries[street];controlHit[street]+=row!=nullptr;
              controlFallback[street]+=served;
            }
            else {++reached[street];hit[street]+=row!=nullptr;pooled[street]+=served;}
          }
          Rng r{draws^(0xd2b74407b1ce6e93ULL*(1+128*s.actor+seen[s.actor]++))};
          a=select(pi,n,r.uniform());
        }
      }
      path=append(path,s,moves[a]);
      s=g.step(s,street,moves[a]);
    }
    return payouts.pay(s,d.ranks,street);
  }
  void solve(int deals,int tests,int deviations,uint64_t seed) {
    Rng rng{seed},eval{seed^0xb11a442cda38609bULL};
    int n=g.core.n;
    require(!poolLimit || (!g.exact && !g.tournament && !g.rake && poolLimit>0 && poolLimit<=100000),
            "pooling requires compact, unraked cash play");
    for(int p=0;p<n;++p) require(!dealer.ranges[p].entries.empty(),"empty range");
    auto start=Clock::now();
    for(int i=1;i<=deals;++i) {
      auto d=dealer.draw(rng,g);
      train(initial,g.street,d,(i-1)%n,rng,"",i);
    }
    for(auto& kv:rows) {
      auto& row=kv.second;
      row.integrate(deals,behavior(int(row.actions.size()),&row,false));
    }
    seconds=std::chrono::duration<double>(Clock::now()-start).count();
    attempts=dealer.attempts;
    for(int i=0;i<tests;++i) {
      auto d=dealer.draw(eval,g);
      uint64_t draws=eval.next();
      auto result=play(d,draws);
      Settlement control{};
      if(poolLimit)control=play(d,draws,-1,false,true);
      double baseAttack=0,attack=0,basePass=0,pass=0;
      fees.add(result.fee);
      double balance=result.fee;
      for(int p=0;p<n;++p) {
        balance+=result.chips[p];
        utility[p].add(result.utility[p]);
        net[p].add(result.chips[p]);
        knockout[p].add(result.award[p]);
        if(i<deviations) {
          double a=play(d,draws,p,false).utility[p]-result.utility[p];
          double b=play(d,draws,p,true).utility[p]-result.utility[p];
          passive[p].add(a);
          pressure[p].add(b);
          if(poolLimit) {
            pass+=a;attack+=b;
            basePass+=play(d,draws,p,false,true).utility[p]-control.utility[p];
            baseAttack+=play(d,draws,p,true,true).utility[p]-control.utility[p];
          }
        }
      }
      if(poolLimit && i<deviations) {
        controlPressure.add(baseAttack/n);pooledPressure.add(attack/n);
        pressureDelta.add((attack-baseAttack)/n);
        controlPassive.add(basePass/n);pooledPassive.add(pass/n);
        passiveDelta.add((pass-basePass)/n);
      }
      require(std::abs(balance-g.deadPot)<1e-6,"chip conservation failure");
    }
  }
};
} // namespace table23
