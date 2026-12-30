#pragma once
#include "game.hpp"
namespace toss {
struct Totals { u64 nodes=0, show=0, tosses=0; };
struct Visit {
  double inverse;
  int id, n, action;
  double q;
  int fold;
};
#if defined(RIFFLE_TARGET)
#pragma omp declare target
#endif
inline void add(double& out, double x) {
#if defined(RIFFLE_TARGET)
#pragma omp atomic update
#endif
  out+=x;
}
// One outcome-sampling trajectory. The traverser samples raises/checks/calls
// with exploration. Folding has known value, so we integrate it exactly.
// Opponent plays its current policy. No private cards enter opponent features.
#if defined(RIFFLE_TARGET)
inline Totals trajectory(const Index& idx, const Policy* policy, Delta* delta, u64 seed, u64 hand) {
#else
template<class Buffer>
inline Totals trajectory(const Index& idx, const Policy* policy, Buffer&& delta, u64 seed, u64 hand) {
#endif
  Random rng{trainSeed(seed,hand)};
  Deal d=deal(rng);
  State s;
  const int hero=hand&1;
  Visit path[MAX_STEPS];
  int depth=0;
  double inv=1.;
  Totals stats;
  while (s.street<6) {
    Menu m=menu(d,s,idx);
    auto& pi=policy[m.id];
    bool player=s.who==hero;
    int first=player && m.action[0]==-1;
    int n=m.n-first;
    double u=(rng.next()+.5)*0x1p-32;
    double mass=1;
    if(first) {
      mass=0;
      for(int i=first;i<m.n;++i) mass+=pi.p[i];
    }
    double scale=!player?1:(mass>0?.55/mass:0.);
    double uniform=!player?0:(mass>0?.45:1.)/n;
    int k=first;
    double q, left=1;
    for(;;++k) {
      q=k==m.n-1 ? left : pi.p[k]*scale+uniform;
      if(u<q || k==m.n-1) break;
      u-=q;
      left-=q;
    }
    if (player) {
      path[depth++]={inv,m.id,m.n,k,q,first ? -s.paid[hero] : 0};
      inv/=q;
    } else {
      // Opponent reach cancels its sampling probability, leaving 1/q_hero.
      for(int i=0;i<m.n;i++) add(delta[m.id].avg[i],inv*pi.p[i]);
    }
    ++stats.nodes;
    stats.tosses+=s.street==1||s.street==2;
    act(s,d,m.action[k]);
  }
  stats.show=s.street==6;
  double child=(hero?-1:1)*(stats.show?showdown(d,s):s.result);
  while(depth) {
    const auto& v=path[--depth];
    auto& pi=policy[v.id];
    auto& z=delta[v.id];
    int k=v.action;
    // A baseline fixed before the batch gives an unbiased action estimate
    // when corrected by the inverse probability of the sampled continuation.
    double estimates[4], ev=0;
    for(int i=0;i<v.n;i++) {
      double base=i==0 && v.fold?v.fold:pi.base[i];
      estimates[i]=base+(k==i?(child-base)/v.q:0.);
      ev+=pi.p[i]*estimates[i];
    }
    for(int i=0;i<v.n;i++) add(z.regret[i],(estimates[i]-ev)*v.inverse);
    add(z.value[k],child);
    add(z.count[k],1.);
    child=ev;
  }
  return stats;
}
#if defined(RIFFLE_TARGET)
#pragma omp end declare target
#endif
} // namespace toss
