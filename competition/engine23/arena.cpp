// Fresh paired deal streams. A separate policy supplies each seat. Same
// dealing and betting menu for exact-history and legacy 2026 tables.
#include "play.hpp"
int play(const Tree& t,const Deal& d,Random rng,const Player& sb,const Player& bb,Coverage& aStats,Coverage& bStats) {
  engine23::Features a(d);int id=0;
  while(true) {
    const auto& v=t.nodes[id];
    int k=(v.actor?bb:sb).choose(id,v,d,a,rng,t,v.actor?bStats:aStats);
    if(v.tossing())a.tossCard(v,d,k);
    id=v.next[k];
    if(id==-2)return (v.actor?1:-1)*v.x;
    if(id==-1)return a.sign(d)*v.y;
  }
}
int main(int argc,char** argv)try{
  check(argc==6||argc==7,"arena candidate.bin rival.bin|rival.old pairs threads seed [candidate street mask]");
  Player ca(argv[1]),cb(argv[2]);
  check(bool(ca.book),"candidate must be a current policy");
  if(argc==7){
    ca.stages=std::stoi(argv[6]);
    check(ca.stages>=0&&ca.stages<=63,"invalid street mask");
    ca.fallback=&cb;
  }
  const auto& t=ca.book->tree;
  const u64 n=std::stoull(argv[3]),seed=std::stoull(argv[5]);
  int threads=std::stoi(argv[4]);
  check(n>=2&&n<=10000000000ULL&&threads>=1&&threads<=256&&seed,"bad arena controls");
  long long sum=0,sq=0,w=0,l=0,m1=0,m2=0,e1=0,e2=0;double start=omp_get_wtime();
#pragma omp parallel for num_threads(threads) schedule(static) reduction(+:sum,sq,w,l,m1,m2,e1,e2)
  for(u64 i=0;i<n;i++){
    Random rng{mix(0x8000000000000000ULL | ((mix(seed)&0x3fffffffffffffffULL)+i))};
    auto d=deal(rng);
    Coverage c,r;
    int a=play(t,d,rng,ca,cb,c,r),b=play(t,d,rng,cb,ca,r,c);
    int diff=a-b;
    m1+=c.moves;e1+=c.empty;m2+=r.moves;e2+=r.empty;
    sum+=diff;sq+=diff*diff;w+=diff>0;l+=diff<0;
  }
  double mean=double(sum)/n,se=std::sqrt(std::max(0.,double(sq)/n-mean*mean)/(n-1));
  std::printf("{\"stages\":%d,\"candidate\":%llu,\"cluster\":%d,\"rival\":%llu,\"rivalCluster\":%d,\"pairs\":%llu,\"seed\":%llu,\"bb100\":%.9f,\"se\":%.9f,\"wins\":%lld,\"losses\":%lld,\"moves\":[%lld,%lld],\"empty\":[%lld,%lld],\"seconds\":%.4f}\n",
    ca.stages,(unsigned long long)ca.hands,t.learned,(unsigned long long)cb.hands,cb.book?cb.book->tree.learned:-1,(unsigned long long)n,(unsigned long long)seed,25*mean,25*se,w,l,m1,m2,e1,e2,omp_get_wtime()-start);
}catch(std::exception& e){std::cerr<<e.what()<<"\n";return 1;}
