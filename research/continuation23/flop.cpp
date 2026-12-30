// A local adapter over the production solver. Its CLI is compiled under a
// different name so this experiment never changes production solver behavior.
#define main riffle_native_main
#include "../solver/native.cpp"
#undef main

namespace {
using namespace wide;
using std::cout;
struct Scores {
  double ev,floor[2],gap;
  Scores(Solver& g,double mass) {
    double half=.5*g.rules.pot;
    ev=half+g.traverse<Solver::Value>(0)/mass;
    for(int i:{0,1})floor[i]=half-g.traverse<Solver::Best>(1-i)/mass;
    gap=half-.5*(floor[0]+floor[1]);
    const double eps=1e-5*(g.rules.pot+2*g.rules.stack);
    require(std::isfinite(ev+gap) && floor[0]<=ev+eps && floor[1]<=2*half-ev+eps,
            "Bad root response interval");
  }
  void emit(const char* name) const {
    cout<<",\""<<name<<"\":{\"ev0\":"<<ev<<",\"floor\":["<<floor[0]<<','
        <<floor[1]<<"],\"gap\":"<<gap<<"}";
  }
};

// Iterate just the average-strategy blocks below a particular public action.
// A board reached by multiple histories has disjoint per-history columns.
template<class Visitor>
void blocks(Play& node,Deal& d,Visitor& visit){
  if(!d.n[0] || !d.n[1])return;
  if(node.actor==-1){
    if(!node.forced)
      for(auto& next:d.next)blocks(node.children[0],*next,visit);
    return;
  }
  if(node.actor<0)return;
  const int p=node.actor;
  if(node.children.size()>1){
    const auto span=d.w[p]*node.children.size();
    const size_t offset=node.offset*d.w[p];
    require(!d.packed && offset+3*span<=d.state[p].size(),"Incompatible state layout");
    visit(p,d.state[p].data()+offset,span);
  }
  for(auto& child:node.children)blocks(child,d,visit);
}

struct Branch {
  Play* node;
  vector<double> post[2],raw[2];
  double mass=0,reach=0;

  Branch(Solver& g,const Path& slots,double noise):node(&g.root) {
    for(int p:{0,1}) {
      for(const auto& h:g.hands[p])post[p].push_back(h.weight);
      raw[p]=post[p];
    }
    for(auto slot:slots){
      const int p=node->actor,a=int(node->children.size());
      require(p>=0 && slot>=0 && slot<a && node->children[slot].actor>=0,
              "Observed line must stay on the flop and end at a decision");
      const int w=g.deal.w[p];
      for(int i=0;i<g.deal.n[p];++i){
        double q=1./a;
        if(a>1){
          const float* sums=g.deal.state[p].data()+(node->offset+2*a)*w+i;
          double total=0;
          for(int j=0;j<a;++j)total+=sums[j*w];
          if(total>1e-35)q=sums[slot*w]/total;
        }
        raw[p][i]*=q;
        post[p][i]*=(1-noise)*q+noise/a;
      }
      node=&node->children[slot];
    }
    for(auto& a:g.hands[0])for(auto& b:g.hands[1])
      if(a.a!=b.a && a.a!=b.b && a.b!=b.a && a.b!=b.b){
        mass+=a.weight*b.weight;
        reach+=raw[0][a.index]*raw[1][b.index];
      }
    require(mass>1e-20,"No compatible deal");
    reach=std::clamp(reach/mass,0.,1.);
    for(auto& seat:post){
      double sum=0;
      for(double x:seat)sum+=x;
      require(std::isfinite(sum)&&sum>0,"Empty posterior");
      double scale=0;
      for(double& x:seat)scale+=(x=std::max(1e-11,x/sum));
      for(double& x:seat)x/=scale;
    }
  }

  void refine(Solver& g,const Scores& base,int steps,double tolerance) {
    size_t count=0;
    auto measure=[&](int,float*,size_t k){count+=k;};
    blocks(*node,g.deal,measure);
    g.account(count*sizeof(float));
    vector<float> saved;
    saved.reserve(count);
    auto clear=[&](int,float* v,size_t k){
      saved.insert(saved.end(),v+2*k,v+3*k);
      std::fill_n(v,3*k,0.f);
    };
    blocks(*node,g.deal,clear);
    vector<float> original[2];
    for(int p:{0,1}){
      original[p]=g.weights[p];
      std::copy(post[p].begin(),post[p].end(),g.weights[p].begin());
    }

    // The original queue was scheduled for all flop actions. The serial
    // depth-first traversal visits only the subtree and handles all runouts.
    g.top.jobs.clear();
    g.inner.clear();
    g.t=0;
    g.avgMass=0;
    // 'node' points inside a vector. Move construction preserves its address.
    Play whole=std::move(g.root);
    g.root=std::move(*node);
    for(int i=0;i<steps;++i)g.step();
    *node=std::move(g.root);
    g.root=std::move(whole);
    for(int p:{0,1})g.weights[p].swap(original[p]);

    Scores candidate(g,mass);
    candidate.emit("candidate");
    bool accept[2];
    for(int p:{0,1})accept[p]=base.floor[p]-candidate.floor[p]<=tolerance;
    size_t pos=0;
    auto restore=[&](int p,float* v,size_t k){
      require(pos+k<=saved.size(),"Strategy rollback failed");
      if(!accept[p])std::copy_n(saved.data()+pos,k,v+2*k);
      pos+=k;
    };
    blocks(*node,g.deal,restore);
    require(pos==saved.size(),"Strategy rollback length mismatch");
    Scores result(g,mass);
    result.emit("result");
    for(int p:{0,1})require(base.floor[p]-result.floor[p]<=tolerance+1e-8,
                             "Root policy guard failed");
    cout<<",\"accepted\":["<<accept[0]<<','<<accept[1]<<"],\"snapshotBytes\":"<<count*4;
  }
};

int runFlop(){
  auto start=Clock::now();
  Solver g;
  auto& r=g.rules;
  r.compact=false;
  r.lines=true;
  g.symmetry=false;
  g.predict=.25;
  g.alpha=1.2;
  g.gamma=4;
  g.ramp=6;
  fresh::Board board(line(),3);
  for(auto& hs:g.hands)hs=fresh::parseRange(line(),board);
  r.pot=fresh::count(line(),10000000);
  r.stack=fresh::count(line(),10000000);
  int steps=fresh::count(line(),1000000);
  int freshSteps=fresh::count(line(),1000000);
  bool expanded=fresh::count(line(),1);
  double rare=fresh::decimal(line()),noise=fresh::decimal(line()),tolerance=fresh::decimal(line());
  require(r.pot && r.stack && steps && freshSteps && rare<=1 && noise>=1e-6 && noise<=1,
          "Invalid flop settings");
  int lines=fresh::count(line(),10000);
  for(int i=0;i<lines;++i){
    Path path;
    int prev=0;
    for(const auto& token:fresh::split(line(),',')){
      int x=fresh::count(token,r.stack);
      require(x>=prev && path.size()<96,"Bad cumulative wager");
      if(x>prev){
        auto& allowed=r.wagers[path];
        if(std::find(allowed.begin(),allowed.end(),x)==allowed.end())allowed.push_back(x);
      }
      path.push_back(x);
      prev=x;
    }
    r.ends[path]=true;
  }
  Path slots;
  for(const auto& token:fresh::split(line(),','))slots.push_back(fresh::count(token,8192));
  require(!slots.empty() && slots.size()<=24,"Need a nonempty observed line");
  int requests=fresh::count(line(),256);
  vector<vector<string>> paths;
  while(requests--){
    auto query=line();
    paths.push_back(query.empty()?vector<string>{}:fresh::split(query,','));
  }
  g.init(board);
  for(int i=0;i<steps;++i)g.step();
  Branch branch(g,slots,noise);
  Scores base(g,branch.mass);
  auto reference=Clock::now();
  cout<<std::setprecision(15)<<std::boolalpha<<"{\"reach\":"<<branch.reach
      <<",\"boards\":["<<g.boards[0]<<','<<g.boards[1]<<','<<g.boards[2]<<"],\"posterior\":[";
  for(int p:{0,1}){
    cout<<(p?",[":"[");
    for(size_t i=0;i<branch.post[p].size();++i)cout<<(i?",":"")<<branch.post[p][i];
    cout<<"]";
  }
  cout<<"]";
  base.emit("base");
  if(expanded || branch.reach<=rare){
    cout<<",\"reason\":\""<<(expanded?"expanded":"rare")<<"\"";
    branch.refine(g,base,freshSteps,tolerance);
  }else{
    cout<<",\"reason\":\"common\",\"accepted\":[false,false],\"candidate\":null,\"snapshotBytes\":0";
    base.emit("result");
  }
  cout<<",\"baseMs\":"<<std::chrono::duration<double,std::milli>(reference-start).count()
      <<",\"extraMs\":"<<std::chrono::duration<double,std::milli>(Clock::now()-reference).count()
      <<",\"policies\":[";
  for(size_t i=0;i<paths.size();++i){
    if(i)cout<<',';
    g.inspect(paths[i]);
  }
  cout<<"]}\n";
  return 0;
}
}

int main() try {
  return runFlop();
}catch(const std::exception& e){
  std::cerr<<e.what()<<'\n';
  return 1;
}
