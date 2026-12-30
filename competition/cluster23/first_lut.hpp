#pragma once
#include "ranked.hpp"
#include <stdexcept>
#include <cstddef>

// First discard only. A bitset over 169 public board classes and
// C(52,3) unordered canonical private triples indexes dense 16-bit records.
namespace cluster23::first {
constexpr int hands=22100, keys=169*hands, blocks=(keys+63)/64;
constexpr int offset=32, entries=offset+blocks*12;
constexpr uint64_t magic=0x3154535249463352ULL;
constexpr uint64_t revision=1; // bump when changing sampling or order semantics
constexpr uint64_t fnvStart=14695981039346656037ULL;
inline uint64_t hash(const char* s,size_t n,uint64_t h=fnvStart) {
  for(size_t i=0;i<n;i++)h=(h^uint8_t(s[i]))*1099511628211ULL;
  return h;
}
inline constexpr uint64_t fingerprint() {
  uint64_t h=fnvStart;
  for(auto& code:book2)for(auto x:code.v)h=(h^x)*1099511628211ULL;
  for(auto x:correction[0])for(int j=0;j<4;j++)
    h=(h^uint8_t(uint32_t(x)>>(8*j)))*1099511628211ULL;
  return h;
}
template<int N> inline constexpr uint64_t read(const char* p) {
  uint64_t x=0;
  for(int i=0;i<N;i++)x|=uint64_t(uint8_t(p[i]))<<(8*i);
  return x;
}
inline int address(const Visible& v) {
  int x=v.board[0],y=v.board[1],lo=std::min(x,y)/4,hi=std::max(x,y)/4;
  int board=((x^y)&3)?hi*13+lo:lo*13+hi;
  int a=v.hand[0],b=v.hand[1],c=v.hand[2];
  return hands*board+c*(c-1)*(c-2)/6+b*(b-1)/2+a;
}
inline void require(bool ok){if(!ok)throw std::runtime_error("invalid first-discard table");}
struct Packed {
  const char* bytes;
  int size;
  int index(int key) const {
    const char* p=bytes+offset+12*(key>>6);
    const uint64_t word=read<8>(p),bit=1ULL<<(key&63);
    if(!(word&bit))return -1;
    return int(read<4>(p+8))+__builtin_popcountll(word&(bit-1));
  }
  int lookup(const int* h,const int* b,bool ranked,int* order) const {
    Visible v(h,b,2);
    int i=index(address(v));
    require(i>=0&&i<size);
    const char* record=bytes+entries+2*i;
    if(order){
      int id=(uint8_t(record[1])>>(ranked?3:0))&7;
      require(id<6);
      for(int j=0;j<3;j++)order[j]=v.original[combinations[id][j]];
    }
    return uint8_t(record[0]);
  }
};
// Full validation is part of binary import and header generation.
struct View:Packed {
  View(const char* data,size_t length):Packed{data,0}{
    require(length>=entries+8 && read<8>(data)==magic && read<8>(data+8)==revision);
    require(read<8>(data+16)==fingerprint() && read<8>(data+24)<=keys);
    size=int(read<8>(data+24));
    require(length==size_t(entries+2*size+8));
    require(hash(data,length-8)==read<8>(data+length-8));
    int total=0;
    for(int i=0;i<blocks;i++){
      const char* p=data+offset+12*i;
      require(read<4>(p+8)==unsigned(total));
      total+=__builtin_popcountll(read<8>(p));
    }
    require(total==size);
    for(int i=0;i<size;i++){
      unsigned p=uint8_t(data[entries+2*i+1]);
      require((p&7)<6 && (p>>3)<6);
    }
  }
};
} // namespace cluster23::first
#ifdef RIFFLE_FIRST_LUT
#include "first23_data.hpp"
namespace cluster23::first {
// The generator already checked every record, directory offset and digest.
// Bind this embedded object to the exact codebooks at compile time.
static_assert(read<8>(blob)==magic && read<8>(blob+8)==revision);
static_assert(read<8>(blob+16)==fingerprint(),"regenerate the first-discard table");
static_assert(read<8>(blob+24)<=keys && sizeof(blob)==entries+2*read<8>(blob+24)+9);
inline constexpr Packed frozen{blob,int(read<8>(blob+24))};
}
namespace cluster23 {
inline int lookupFirst(const int* h,const int* b,bool ranked,int* order) {
  return first::frozen.lookup(h,b,ranked,order);
}
}
#endif
