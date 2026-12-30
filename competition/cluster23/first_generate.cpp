#include "../train22/game.hpp"
#include "first_lut.hpp"
#include <cstdio>
#include <fstream>
#include <vector>
#include <omp.h>
namespace c=cluster23;
namespace f=cluster23::first;
using Bytes=std::vector<char>;
static void write(Bytes& v,uint64_t value,int n){
  for(int i=0;i<n;i++)v.push_back(char(uint8_t(value>>(8*i))));
}
static Bytes generate() {
  std::vector<uint16_t> dense(f::keys,UINT16_MAX);
  int n=0;
#pragma omp parallel for schedule(dynamic) reduction(+:n)
  for(int k=0;k<169;k++){
    int x=k/13,y=k%13;
    int b[2]={x<y?4*x+3:4*y+2,x<y?4*y+3:4*x+3};
    int key=k*f::hands;
    for(int z=2;z<52;z++)for(int r=1;r<z;r++)for(int l=0;l<r;l++,key++){
      int h[3]={l,r,z};
      if(l==b[0]||l==b[1]||r==b[0]||r==b[1]||z==b[0]||z==b[1])continue;
      c::Visible v(h,b,2);
      if(!std::equal(h,h+3,v.hand))continue;
      if(f::address(v)!=key)std::abort();
      auto a=c::features(v,2);
      auto m=c::closest(a,c::codes(2),2);
      int order[3]{},perm=0;
      c::rankExposure(v,a,m,2,order);
      while(perm<6&&!std::equal(order,order+3,c::combinations[perm]))perm++;
      if(perm==6)std::abort();
      dense[key]=m.id|(m.perm<<8)|(perm<<11);
      n++;
    }
  }
  Bytes out;
  out.reserve(f::entries+2*n+8);
  write(out,f::magic,8);write(out,f::revision,8);write(out,f::fingerprint(),8);write(out,n,8);
  int prefix=0;
  for(int i=0;i<f::blocks;i++){
    uint64_t mask=0;
    for(int j=0;j<64&&64*i+j<f::keys;j++)
      if(dense[64*i+j]!=UINT16_MAX)mask|=1ULL<<j;
    write(out,mask,8);write(out,prefix,4);
    prefix+=__builtin_popcountll(mask);
  }
  for(auto v:dense)if(v!=UINT16_MAX)write(out,v,2);
  write(out,f::hash(out.data(),out.size()),8);
  return out;
}
static Bytes load(const std::string& file) {
  std::ifstream input(file,std::ios::binary|std::ios::ate);
  auto n=input.tellg();
  f::require(n>0&&n<=f::entries+2*f::keys+8);
  Bytes v(static_cast<size_t>(n));
  input.seekg(0);
  input.read(v.data(),n);
  f::require(input.good());
  return v;
}
int main(int argc,char** argv) try {
  auto start=omp_get_wtime();
  if(argc!=3)throw std::runtime_error("first_generate --build output.bin or --embed input.bin");
  std::string cmd=argv[1],file=argv[2];
  if(cmd=="--build") {
    auto v=generate();
    f::View view(v.data(),v.size());
    std::string temp=file+".part";
    std::ofstream output(temp,std::ios::binary);
    output.write(v.data(),v.size());output.close();
    f::require(output.good()&&load(temp)==v&&std::rename(temp.c_str(),file.c_str())==0);
    std::printf("{\"generated\":%d,\"bytes\":%zu,\"workers\":%d,\"seconds\":%.6f}\n",
                view.size,v.size(),omp_get_max_threads(),omp_get_wtime()-start);
  } else if(cmd=="--embed"){
    auto v=load(file);
    f::View view(v.data(),v.size());
    std::puts("#pragma once\nnamespace cluster23::first { alignas(64) inline constexpr char blob[] =");
    for(size_t i=0;i<v.size();i++){
      if(i%64==0)std::putchar('"');
      std::printf("\\%03o",unsigned(uint8_t(v[i])));
      if(i%64==63||i+1==v.size())std::puts("\"");
    }
    std::puts("; }");
    f::require(!std::fflush(stdout)&&!std::ferror(stdout));
  } else throw std::runtime_error("expected --build or --embed");
} catch(const std::exception& e){std::fprintf(stderr,"%s\n",e.what());return 1;}
