#include "policy.hpp"
#include <iostream>
using namespace engine23;
int main(int argc,char** argv)try{
  check(argc==3&&std::string(argv[1])!=argv[2],"pack checkpoint policy");
  // Only the averages are exported, so any regret rule is read. The policy
  // format has no field for the rule: the line printed below is the record.
  Access reader;reader.reader=true;
  Model m(Model::header(argv[1]));m.load(argv[1],reader);
  std::vector<Bin> out(m.t.rows);
  double tv[6]{};
  int used=0;
  for(size_t i=0;i<m.t.nodes.size();i++){
    auto& v=m.t.nodes[i];
    int end=i+1<m.t.nodes.size()?m.t.nodes[i+1].base:m.t.rows;
    for(int j=v.base;j<end;j++) {
      out[j]=pack(m.cells[j],v.n,tv[v.street]);
      used+=out[j]!=Bin{};
    }
  }
  check(used>0,"empty policy");
  Meta h=m.h;h.magic=POLICY;h.version=2301;
  u64 sum=tag(h,out);
  std::string file=argv[2],temp=file+".tmp";
  std::ofstream f(temp,std::ios::binary);
  f.write((const char*)&h,sizeof(h)).write((const char*)out.data(),out.size()*sizeof(Bin)).write((const char*)&sum,sizeof(sum));
  f.close();check(f.good(),"write policy");
  Book decoded(temp);
  check(decoded.rows==out && std::rename(temp.c_str(),file.c_str())==0,"reload failed");
  std::printf("{\"hands\":%llu,\"learned\":%d,\"rows\":%d,\"served\":%d,\"bytes\":%zu,\"tv\":[%.12g,%.12g,%.12g,%.12g,%.12g,%.12g],\"extraLossChips\":%.12g,"
    "\"rule\":\"%s\",\"ruleSource\":\"%s\",\"precision\":\"%s\",\"segments\":%zu,\"checkpoint\":\"%s\",\"policy\":\"%s\"}\n",
    (unsigned long long)h.hands,m.t.learned,m.t.rows,used,sizeof(h)+out.size()*sizeof(Bin)+sizeof(sum),
    tv[0],tv[1],tv[2],tv[3],tv[4],tv[5],800*(2*(tv[0]+tv[3]+tv[4]+tv[5])+std::max(tv[1],tv[2])),
    ruleName(m.lineage.rule),m.lineage.declared?"declared":"trainer",precisionName(m.history.back().precision),m.history.size(),
    hexOf(m.source).c_str(),hexOf(fileDigest(file)).c_str());
}catch(std::exception& e){std::cerr<<e.what()<<"\n";return 1;}
