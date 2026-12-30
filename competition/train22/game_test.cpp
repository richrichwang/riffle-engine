// Local oracle and optional trace stream for test_rules.py.
#define RIFFLE_NO_MAIN
#include "train.cpp"
#include <cassert>
#include <set>
#ifdef NDEBUG
#error "Build this test with assertions enabled"
#endif

static void auditIndex(const Index& idx) {
  assert(idx.groups==PREF);
  std::set<int> ids;
  for(int a=0;a<52;++a) for(int b=0;b<a;++b) for(int c=0;c<b;++c) {
    int id=idx.ids[a][b][c];
    assert(id>0 && id<=PREF);
    ids.insert(id);
    int perm[]={0,1,2,3};
    do {
      auto rename=[&](int x){return (x&~3)|perm[x&3];};
      int x=rename(a),y=rename(b),z=rename(c);
      assert(idx.ids[x][y][z]==id && idx.ids[z][x][y]==id && idx.ids[y][z][x]==id);
      assert(idx.ids[y][x][z]==id && idx.ids[x][z][y]==id && idx.ids[z][y][x]==id);
    } while(std::next_permutation(perm,perm+4));
  }
  assert(ids.size()==PREF);
}

static void fixed() {
  // A royal flush on the six-card board must split. First discarder
  // exposes Qc and the second exposes Kc. Cards are rank * 4 + suit.
  Deal d{{44,1,6,40,2,7,32,36,48,20}};
  State s;
  for(int a:{400,0,0,0}) act(s,d,a);
  assert(s.street==6 && s.exposed[0]==40 && s.exposed[1]==44 && showdown(d,s)==0);
  d.cards[8]=49; d.cards[1]=48; // Ac retained by seat 0.
  assert(showdown(d,s)==400);
  std::swap(d.cards[1],d.cards[4]);
  assert(showdown(d,s)==-400);
  State f;
  act(f,d,-1); assert(f.result==-1 && f.street==7);
  f=State{}; act(f,d,4); act(f,d,-1); assert(f.result==2 && f.street==7);
}

static void privacy(const Index& idx,const State& s,const Deal& d,const Menu& m) {
  // Replace all unexposed opponent cards and as-yet undealt board cards.
  Deal other=d;
  u64 used=0;
  for(int x:d.cards) used|=1ULL<<x;
  int card=0;
  auto replace=[&](int j) {
    while(used&(1ULL<<card)) ++card;
    other.cards[j]=card++;
  };
  for(int j=3*(1-s.who);j<3*(2-s.who);++j)
    if(d.cards[j]!=s.exposed[0] && d.cards[j]!=s.exposed[1]) replace(j);
  if(s.street==0) { replace(6); replace(7); }
  if(s.street<4) replace(8);
  if(s.street<5) replace(9);
  auto k=menu(other,s,idx);
  assert(k.id==m.id && k.n==m.n);
  for(int i=0;i<m.n;++i) assert(k.action[i]==m.action[i]);
}

static void sampleTest(const Index& idx) {
  // Stress fold-only rows, tiny continuation mass (1-float(pFold)
  // rounds to zero), uniform and deterministic all-in profiles.
  std::vector<Policy> policies(ROWS);
  std::vector<Delta> delta(ROWS);
  for(int mode=0;mode<4;++mode) {
    for(int i=0;i<ROWS;++i) {
      Row row{};
      int n=arity(i);
      if(mode==1 || mode==2) row.regret[0]=1.;
      if(mode==2) row.regret[n-1]=1e-25;
      if(mode==3) row.regret[n-1]=1.;
      policies[i]=make(row,n);
    }
    std::fill(delta.begin(),delta.end(),Delta{});
    for(u64 h=0;h<25000;h++) {
      auto result=trajectory(idx,policies.data(),delta.data(),93017,h);
      assert(result.nodes>=1 && result.nodes<=MAX_STEPS);
      assert(result.tosses==0 || result.tosses==2);
      assert(result.show<=1 && (result.show==0 || result.tosses==2));
    }
    for(int i=0;i<ROWS;++i) for(int a=0;a<4;++a) {
      auto& r=delta[i];
      assert(std::isfinite(r.regret[a]) && std::isfinite(r.value[a]));
      assert(std::isfinite(r.avg[a]) && r.avg[a]>=0 && r.count[a]>=0);
      if(a>=arity(i)) assert(!r.count[a] && !r.value[a] && !r.regret[a] && !r.avg[a]);
    }
  }
}

int main(int argc,char** argv) {
  Index idx=index3();
  auditIndex(idx); fixed(); sampleTest(idx);
  int emit=argc>1?int(number(argv[1])):0;
  int hands=100000;
  assert(emit>=0 && emit<=hands);
  int show=0, folds=0, discards=0, raises=0, ties=0, deepest=0;
  Random rng{889159};
  for(int trial=0;trial<hands;++trial) {
    auto d=deal(rng);
    u64 used=0;
    for(int x:d.cards) {
      assert(x>=0 && x<52 && !(used&(1ULL<<x)));
      used|=1ULL<<x;
      if(trial<emit) std::cout<<x<<' ';
    }
    State s;
    int depth=0;
    while(s.street<6) {
      assert(++depth<=MAX_STEPS);
      const auto m=menu(d,s,idx);
      assert(m.id>=0 && m.id<ROWS && m.n>=2 && m.n<=4 && m.n==arity(m.id));
      privacy(idx,s,d,m);
      int a=s.who, x=s.paid[a], y=s.paid[1-a];
      assert((a==0 || a==1) && x<=y && x>0 && y<=STACK);
      bool discard=s.street==1 || s.street==2;
      if(discard) {
        assert(m.n==3 && a==2-s.street && x==y);
        int bits=0;
        for(int i=0;i<3;++i) {
          assert(0<=m.action[i] && m.action[i]<3);
          bits|=1<<m.action[i];
        }
        assert(bits==7);
        ++discards;
      } else {
        assert((m.action[0]==-1)==(x<y));
        assert(m.action[x<y]==0);
        for(int i=1+(x<y);i<m.n;++i) {
          int z=m.action[i];
          assert(z<=STACK && z>=std::min(STACK,y+std::max(2,y-x)));
          assert(z>m.action[i-1] && s.raises<2 && y<STACK);
        }
      }
      // Mix uniformly random actions with long checkdowns and repeated raises.
      int k=rng.next()%m.n;
      if(!discard && trial%4==0) k=(x<y);
      if(!discard && trial%4==1) k=(m.n>1+(x<y) ? 1+(x<y) : (x<y));
      int action=m.action[k];
      raises+=!discard && action>0;
      if(trial<emit) {
        std::cout<<s.street<<' '<<a<<' '<<s.paid[0]<<' '<<s.paid[1]<<' '<<k<<' '<<m.n<<' ';
        for(int i=0;i<m.n;++i) std::cout<<m.action[i]<<' ';
      }
      act(s,d,action);
    }
    deepest=std::max(deepest,depth);
    int net=s.result;
    if(s.street==6) {
      ++show;
      assert(s.paid[0]==s.paid[1] && s.exposed[0]>=0 && s.exposed[1]>=0);
      net=showdown(d,s);
      assert(net==0 || std::abs(net)==s.paid[0]);
      ties+=net==0;
    } else {
      ++folds;
      assert(s.street==7 && std::abs(net)==std::min(s.paid[0],s.paid[1]));
    }
    if(trial<emit) std::cout<<s.street<<' '<<net<<'\n';
  }
  assert(raises>100000 && folds>10000 && ties>100 && show>40000 && discards>100000);
  std::cerr<<"Paths "<<hands<<", showdowns "<<show<<", ties "<<ties<<", folds "<<folds
           <<", discards "<<discards<<", raises "<<raises<<", max steps "<<deepest<<"\n";
}
