#pragma once
#include "learn.hpp"
namespace engine23 {
using Bin=std::array<uint16_t,4>;
constexpr u64 POLICY=0x334b434150464952ULL;
inline u64 tag(const Meta& h,const std::vector<Bin>& v) {
  u64 sum=14695981039346656037ULL;
  auto add=[&](const void* base,size_t n){
    auto p=static_cast<const unsigned char*>(base);
    for(size_t i=0;i<n;++i)sum=(sum^p[i])*1099511628211ULL;
  };
  add(&h,sizeof(h));add(v.data(),v.size()*sizeof(Bin));return sum;
}
inline void validate(Meta h) {
  check(h.magic==POLICY && h.version==2301 && h.hands && h.hands<=1000000000000000ULL &&
        h.scale<=16 && h.learned<=2 && h.guests<100 && h.seed,"invalid policy");
}
struct Book {
  Meta h;
  Tree tree;
  std::vector<Bin> rows;
  static Meta header(const std::string& file) {
    std::ifstream f(file,std::ios::binary);
    Meta m;f.read((char*)&m,sizeof(m));check(f.good(),"missing policy "+file);
    validate(m);return m;
  }
  explicit Book(const std::string& file):h(header(file)),tree(h.scale,h.learned),rows(tree.rows) {
    std::ifstream f(file,std::ios::binary);
    u64 sum=0;
    f.seekg(sizeof(h));f.read((char*)rows.data(),rows.size()*sizeof(Bin)).read((char*)&sum,sizeof(sum));
    check(f.good()&&f.peek()==EOF&&h.rows==rows.size()&&sum==tag(h,rows),"corrupt policy");
    for(size_t i=0;i<tree.nodes.size();++i) {
      auto& v=tree.nodes[i];
      int end=i+1<tree.nodes.size()?tree.nodes[i+1].base:tree.rows;
      for(int j=v.base;j<end;j++){
        auto& b=rows[j];int mass=0;
        for(int k=0;k<4;k++){check(k<v.n||b[k]==0,"invalid action");mass+=b[k];}
        check(mass==0||mass==65535,"bad probability mass");
      }
    }
  }
};
inline Bin pack(const Cell& c,int n,double& maxTV) {
  double sum=0;
  for(int i=0;i<n;i++)sum+=c.avg[i];
  check(std::isfinite(sum) && sum>=0,"bad averages");
  Bin b{};
  if(!sum)return b;
  double rem[4],tv=0;
  int need=65535;
  for(int i=0;i<n;i++){
    double x=c.avg[i]*65535./sum;
    b[i]=(uint16_t)x;rem[i]=x-b[i];need-=b[i];
  }
  check(need>=0&&need<=n,"rounding error");
  for(int i=0;i<need;i++) {
    int j=int(std::max_element(rem,rem+n)-rem);b[j]++;rem[j]=-1;
  }
  for(int i=0;i<n;i++)tv+=std::abs(c.avg[i]/sum-b[i]/65535.);
  maxTV=std::max(maxTV,tv*.5);
  return b;
}
}
