// Paired, on-policy matches in the training game (before any bot overrides).
#define RIFFLE_NO_MAIN
#include "train.cpp"

using Strategies=std::vector<std::array<double,4>>;
Strategies average(const string& file,u64& hands) {
  Header h;
  Rows rows(ROWS);
  if(file!="-") load(file,h,rows);
  hands=h.hands;
  Strategies out(ROWS);
  for(int i=0;i<ROWS;i++) {
    auto& row=rows[i];
    int n=arity(i);
    double sum=0;
    for(int j=0;j<n;j++) sum+=row.avg[j];
    for(int j=0;j<n;j++) out[i][j]=sum?row.avg[j]/sum:1./n;
  }
  return out;
}

int play(const Index& idx,const Deal& d,Random rng,const Strategies& a,const Strategies& b) {
  State s;
  while(s.street<6) {
    auto m=menu(d,s,idx);
    auto& p=(s.who?b:a)[m.id];
    double r=(rng.next()+.5)*0x1p-32;
    int j=0;
    while(j<m.n-1 && r>=p[j]) r-=p[j++];
    act(s,d,m.action[j]);
  }
  return s.street==6?showdown(d,s):s.result;
}

int main(int argc,char** argv) try {
  require(argc==6,"arena candidate.ckpt rival.ckpt|- pairs threads seed");
  u64 n=number(argv[3]), t=number(argv[4]), seed=number(argv[5]), ca,cb;
  require(t>0 && t<=256 && n>1 && n<=10000000000ULL && seed && seed<=UINT64_MAX-n,"invalid parameters");
  auto idx=index3();
  auto a=average(argv[1],ca), b=average(argv[2],cb);
  int64_t sum=0, squares=0;
#pragma omp parallel for num_threads(t) schedule(static) reduction(+:sum,squares)
  for(u64 i=0;i<n;i++) {
    Random rng{mix(0x8000000000000000ULL | ((mix(seed)&0x3fffffffffffffffULL)+i))};
    auto d=deal(rng);
    int diff=play(idx,d,rng,a,b)-play(idx,d,rng,b,a);
    sum+=diff;
    squares+=diff*diff;
  }
  // 2 hands per pair, 2 chips per big blind.
  double ev=double(sum)/n, se=std::sqrt(std::max(0.,double(squares)/n-ev*ev)/(n-1));
  std::cout<<std::setprecision(10)<<"{\"candidate\":"<<ca<<",\"rival\":"<<cb
           <<",\"pairs\":"<<n<<",\"seed\":"<<seed<<",\"bb100\":"<<25*ev
           <<",\"se\":"<<25*se<<"}\n";
} catch(std::exception& e) { std::cerr<<e.what()<<'\n';return 1; }
