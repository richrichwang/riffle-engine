// Test fixture. Rewrite a version-2310 checkpoint in the layout the trainer
// wrote before lineage existed: 2301 for compact cells, 2303 for double.
// The regret rule is dropped, as those files never held one. Written
// without learn.hpp so the tests read the layout a second, independent way.
#include <cstdint>
#include <cstdio>
#include <fstream>
#include <iostream>
#include <iterator>
#include <stdexcept>
#include <string>
#include <vector>
using u64=uint64_t;
static void check(bool ok,const char* what){if(!ok)throw std::runtime_error(what);}
static u64 fnv(u64 v,const std::vector<char>& b,size_t from,size_t n) {
  for(size_t i=from;i<from+n;i++)v=(v^(unsigned char)b[i])*1099511628211ULL;
  return v;
}
static u64 word(const std::vector<char>& b,size_t at) {
  u64 x=0;
  for(int i=7;i>=0;i--)x=x<<8|(unsigned char)b[at+i];
  return x;
}
int main(int argc,char** argv)try {
  check(argc==3,"test_snapshot new.ckpt old.ckpt");
  std::ifstream f(argv[1],std::ios::binary);
  std::vector<char> b((std::istreambuf_iterator<char>(f)),std::istreambuf_iterator<char>());
  const size_t meta=96,lineage=40,segment=128;
  check(b.size()>meta+lineage&&word(b,0)==0x3332454c46464952ULL&&word(b,8)==2310,"not a 2310 checkpoint");
  check(word(b,meta)==0x564f525046464952ULL,"no lineage block");
  const u64 rows=word(b,56),precision=word(b,meta+16),segments=word(b,meta+32);
  check(precision<=1&&segments&&segments<=1048576,"bad lineage");
  const size_t cells=meta+lineage+segment*segments+8,size=rows*(precision?128:64);
  check(b.size()==cells+size+8,"unexpected length");
  u64 version=precision?2303:2301;
  for(int i=0;i<8;i++)b[8+i]=char(version>>(8*i));
  u64 sum=fnv(fnv(14695981039346656037ULL,b,0,meta),b,cells,size);
  std::ofstream out(argv[2],std::ios::binary);
  out.write(b.data(),meta).write(b.data()+cells,size).write((const char*)&sum,sizeof(sum));
  out.close();
  check(out.good(),"write failed");
  std::printf("{\"version\":%llu,\"rows\":%llu,\"bytes\":%zu}\n",(unsigned long long)version,(unsigned long long)rows,meta+size+8);
}catch(std::exception& e){std::cerr<<e.what()<<"\n";return 1;}
