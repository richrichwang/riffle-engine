// Shrink the noisy exact-history averages toward v22's pooled estimates.
// Store independent rows at every price, even where the prior is shared.
#include "policy.hpp"
#include <iostream>
using namespace engine23;
int main(int argc,char** argv)try{
  check(argc==5,"transfer input.ckpt prior.old prior_weight output.bin");
  check(std::string(argv[4])!=argv[1]&&std::string(argv[4])!=argv[2],"use a fresh output");
  Access reader;reader.reader=true;
  Model m(Model::header(argv[1]));m.load(argv[1],reader);
  check(!m.t.learned,"class order differs, cannot transfer into clustered policy");
  std::ifstream f(argv[2],std::ios::binary);
  u64 hands=0;
  std::vector<Bin> prior(ROWS);
  f.read((char*)&hands,sizeof(hands)).read((char*)prior.data(),prior.size()*sizeof(Bin));
  check(f.good() && f.peek()==EOF && hands==3221225472ULL,"missing prior");
  double k=std::stod(argv[3]);check(std::isfinite(k)&&k>0,"prior weight");
  long used=0,cold=0;
  std::vector<Bin> out(m.t.rows);
  double tv[6]{};
  for(size_t i=0;i<m.t.nodes.size();++i) {
    auto& v=m.t.nodes[i];
    int kind=v.y==v.x?v.n-2:v.n==2?(v.y==STACK?3:4):v.n==3?5:i==0?6:7;
    int loc=kind+KINDS*v.actor;
    int end=i+1<m.t.nodes.size()?m.t.nodes[i+1].base:m.t.rows;
    for(int j=v.base;j<end;j++) {
      int key=!v.street?loc*PREF+(j-v.base):v.tossing()?
        TOSS0+((v.street-1)*POT+potBin(v.y))*DISC+(j-v.base):
        POST0+(((v.street-3)*POT+potBin(v.y))*2*KINDS+loc)*MADE+(j-v.base)/m.t.scale;
      const auto& b=prior[key];
      auto& c=m.cells[j];
      if(b!=Bin{}){
        double total=0,seen=0;int sum=0;
        for(int a=0;a<v.n;a++){total+=c.avg[a];seen+=c.count[a];sum+=b[a];}
        check(sum==65535,"wrong arity");
        if(!total)++cold;
        double w=total?seen/(seen+k):0.;
        for(int a=0;a<v.n;a++)c.avg[a]=(1-w)*b[a]/65535.+(total?w*c.avg[a]/total:0.);
        used++;
      }
      out[j]=pack(c,v.n,tv[v.street]);
    }
  }
  Meta h=m.h;h.magic=POLICY;h.version=2301;
  u64 sum=tag(h,out);std::string path=argv[4];
  std::ofstream dst(path+".part",std::ios::binary);
  dst.write((const char*)&h,sizeof(h)).write((const char*)out.data(),out.size()*sizeof(Bin)).write((const char*)&sum,sizeof(sum));
  dst.close();check(dst.good(),"write error");Book decoded(path+".part");
  check(decoded.rows==out&&std::rename((path+".part").c_str(),path.c_str())==0,"verification");
  std::cout<<"{\"hands\":"<<h.hands<<",\"prior\":"<<hands<<",\"weight\":"<<k<<",\"pooled\":"<<used<<",\"priorOnly\":"<<cold<<"}\n";
}catch(std::exception& e){std::cerr<<e.what()<<"\n";return 1;}
