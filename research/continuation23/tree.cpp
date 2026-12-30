// River labels and policy audits on arbitrary public action trees. The
// Python bridge validates sizes, card conflicts, wager legality and topology.
#include "../value22/river.cpp"

extern "C" __attribute__((visibility("default"))) int river23(
    const int* cards, const int* hand, const double* w, int left, int right,
    double spr, int steps, int count, const int* spec, const double* amount,
    double* x, double* mass, int* ranks, double* values, double* sigma,
    int warm, int* used) {
  const int n = left + right;
  if (count < 2 || left < 1 || right < 1 || n > 2162 ||
      count > 8192 || n*count > 2000000 || steps < 0 || warm > steps) return -1;
  // Reuse the identical rank, blocker and equity feature calculations.
  if (encode(cards,hand,w,left,right,spr,0,x,mass,values,ranks)<0) return 0;
  Side sides[2];
  for (int i=0;i<n;++i) {
    auto& s=sides[i>=left];
    auto bits=(1ULL<<hand[i*2]) | (1ULL<<hand[i*2+1]);
    double oppMass=x[i*34+4];
    s.rows.push_back({bits,i,ranks[i],w[i],oppMass});
    s.sum+=w[i];
  }
  for (auto& s:sides)
    std::sort(s.rows.begin(),s.rows.end(),[](const Row& a,const Row& b){
      return a.strength<b.strength || (a.strength==b.strength && a.dead<b.dead);
    });
  for (int u=0;u<2;u++) {
    auto& s=sides[u];
    for (auto& r:s.rows) r.mass*=sides[1-u].sum;
    s.prepare(sides[1-u]);
    seat(u,U32(s.rows.size()),s.weights.data(),s.combos.data());
  }
  int stride=(std::max(left,right)+1)&~1;
  std::vector<Node> tree(count);
  // A root-to-leaf path consumes <= (number of edges + depth + 1) vectors.
  std::vector<double> buf((6*count+4)*stride);
  double* next=buf.data();
  int expected=1;
  for(int k=0;k<count;k++) {
    auto& d=tree[k];
    int actor=spec[3*k],first=spec[3*k+1],a=spec[3*k+2];
    if (actor<0 || actor>2 || a<0 || a>count || (!k && !a)) return -1;
    d.actor=actor;
    d.amount=amount[k];
    if(!a)continue;
    if (actor==2 || first!=expected || first<=k || first+a>count) return -1;
    expected+=a;
    d.children=&tree[first]; d.actions=a;
    d.policy=next; d.regret=next+a*stride;
    d.sums=next+2*a*stride; d.forecast=next+3*a*stride;
    next+=4*a*stride;
    if(!steps) {
      for(int j=0;j<a;j++) for(int h=0;h<int(seats[actor].count);h++)
        d.policy[j*seats[actor].width+h]=sigma[(first+j)*n+sides[actor].rows[h].index];
    }
  }
  if(expected!=count) return -1;
  ::begin(tree.data(),next);
  auto score=[&](double* out) {
    double gap=0;
    for(int best=0;best<2;best++) for(int u=0;u<2;u++) {
      double v=evaluate(u,best);
      if(best) gap+=v*.5;
      int j=0;
      for(const Row& h:sides[u].rows) {
        out[best*n+h.index]=h.mass ? .5+scratch[j]/h.mass : .5;
        ++j;
      }
    }
    return gap;
  };
  *used=0;
  if(steps) {
    for (int i=1;i<=steps;i++) {
      double pos=std::pow(i,1.4);
      step(std::pow(i/(i+1.),7),0.,pos/(1+pos),4,.3,.95);
      *used=i;
      if(i==warm || i==steps || (i>warm && i%64==0)) {
        policy(0);
        if(i==warm) score(values+2*n);
        if(i==steps || (i>warm && score(values)<.000005))break;
      }
    }
    for(int k=0;k<count;k++) {
      auto& d=tree[k];
      if (!d.actions)continue;
      int first=spec[3*k+1],u=d.actor;
      for(int j=0;j<int(d.actions);j++) for(int h=0;h<int(seats[u].count);h++)
        sigma[(first+j)*n+sides[u].rows[h].index]=d.policy[j*seats[u].width+h];
    }
  }
  score(values);
  return 1;
}
