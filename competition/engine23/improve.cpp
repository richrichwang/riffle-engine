// One step of policy improvement against a fixed population. On the
// sampled line, roll out all actions with paired cards and future draws.
// Only advantages pooled by a visible information row survive training.
#include "play.hpp"
#include <algorithm>
struct Moment {
  uint64_t n=0;
  double sum[4]{},sq[4]{};
  std::atomic_flag lock=ATOMIC_FLAG_INIT;
};
int terminal(const Node& v,const Deal& d,const engine23::Features& a,int code){
  return code==-2?(v.actor?1:-1)*v.x:a.sign(d)*v.y;
}
int follow(const Tree& t,const Deal& d,Random rng,engine23::Features a,int id,int k,const Player** seats) {
  Coverage ignored;
  while(true){
    auto& v=t.nodes[id];
    if(v.tossing())a.tossCard(v,d,k);
    id=v.next[k];
    if(id<0)return terminal(v,d,a,id);
    auto& w=t.nodes[id];
    k=seats[w.actor]->choose(id,w,d,a,rng,t,ignored);
  }
}
uint64_t observe(const Player& source,const Player& opp,int hero,u64 id,Moment* moments) {
  Random rng{mix(id)};
  auto d=deal(rng);
  engine23::Features a(d);
  auto& t=source.book->tree;
  const Player* seats[]={&source,&opp};
  if(hero)std::swap(seats[0],seats[1]);
  int node=0;uint64_t observations=0;
  Coverage ignored;
  while(node>=0){
    auto& v=t.nodes[node];
    int k=seats[v.actor]->choose(node,v,d,a,rng,t,ignored);
    if(v.actor==hero) {
      int row=v.base+a.bucket(v,d,t);
      auto& b=source.book->rows[row];
      if(b!=Bin{}) {
        double p[4]{},ev=0;
        for(int j=0;j<v.n;j++){
          p[j]=(hero?-1:1)*follow(t,d,rng,a,node,j,seats);
          ev+=p[j]*b[j]/65535.;
        }
        auto& r=moments[row];
        while(r.lock.test_and_set(std::memory_order_acquire)) {}
        r.n++;
        for(int j=0;j<v.n;j++){
          double x=p[j]-ev;
          r.sum[j]+=x;r.sq[j]+=x*x;
        }
        r.lock.clear(std::memory_order_release);
        observations++;
      }
    }
    if(v.tossing())a.tossCard(v,d,k);
    node=v.next[k];
  }
  return observations;
}
int main(int argc,char** argv)try{
  check(argc>=8,"improve base.bin result.bin deals threads seed max_mix rival.bin ...");
  Player base(argv[1]);check(bool(base.book),"source must be a current policy");
  auto& src=*base.book;
  auto& t=src.tree;
  u64 n=std::stoull(argv[3]),seed=std::stoull(argv[5]);
  int threads=std::stoi(argv[4]);
  double alpha=std::stod(argv[6]);
  check(n>0 && n<=1000000000000ULL && threads>=1 && threads<=256 && seed && alpha>0 && alpha<=1,"bad parameters");
  std::vector<Player> rivals;
  for(int j=7;j<argc;++j)rivals.emplace_back(argv[j]);
  std::string out=argv[2];
  for(int j=1;j<argc;j++)if(j==1||j>=7)check(argv[j]!=out,"use a new output path");
  std::vector<Moment> m(t.rows);
  u64 observations=0,offset=(3ULL<<61)+(mix(seed)&((1ULL<<60)-1));
  double begin=omp_get_wtime();
#pragma omp parallel for num_threads(threads) schedule(dynamic,512) reduction(+:observations)
  for(u64 i=0;i<n;i++)observations+=observe(base,rivals[(i/2)%rivals.size()],i&1,offset+i,m.data());
  auto policy=src.rows;
  long changed[6]{};
  for(size_t i=0;i<t.nodes.size();++i){
    auto& v=t.nodes[i];
    int end=i+1<t.nodes.size()?t.nodes[i+1].base:t.rows;
    for(int j=v.base;j<end;j++){
      auto& z=m[j];double count=z.n;
      if(count<128)continue;
      double best=0;int action=-1;
      for(int k=0;k<v.n;k++){
        double mean=z.sum[k]/count;
        double se=std::sqrt(std::max(0.,z.sq[k]/count-mean*mean)/(count-1));
        // Diagnostic penalty, not a simultaneous confidence guarantee.
        double advantage=mean-3*se-50./count;
        if(advantage>best){best=advantage;action=k;}
      }
      if(action<0)continue;
      Cell c{};
      for(int k=0;k<v.n;k++)c.avg[k]=(1-alpha)*src.rows[j][k]/65535.+(k==action?alpha:0);
      double unused=0;
      policy[j]=pack(c,v.n,unused);
      changed[v.street]+=policy[j]!=src.rows[j];
    }
  }
  u64 hash=tag(src.h,policy);
  std::ofstream f(out+".part",std::ios::binary);
  f.write((const char*)&src.h,sizeof(src.h)).write((const char*)policy.data(),policy.size()*sizeof(Bin)).write((const char*)&hash,sizeof(hash));
  f.close();check(f.good(),"write failed");
  Book verify(out+".part");
  check(verify.rows==policy&&std::rename((out+".part").c_str(),out.c_str())==0,"verification failed");
  std::printf("{\"base\":%llu,\"sampled\":%llu,\"seed\":%llu,\"mixture\":%.6g,\"opponents\":%zu,\"observations\":%llu,\"changed\":[%ld,%ld,%ld,%ld,%ld,%ld],\"seconds\":%.3f}\n",
    (unsigned long long)src.h.hands,(unsigned long long)n,(unsigned long long)seed,alpha,
    rivals.size(),(unsigned long long)observations,changed[0],changed[1],changed[2],changed[3],changed[4],changed[5],omp_get_wtime()-begin);
}catch(std::exception& e){std::cerr<<e.what()<<"\n";return 1;}
