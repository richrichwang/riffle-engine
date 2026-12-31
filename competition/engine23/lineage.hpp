#pragma once
// What a version-2310 checkpoint records beyond the model state.
//
//   Meta      96 bytes, as before. Seed, trajectory counter, resolution,
//             feature mode, guest percentage, rows and counters live here.
//   Lineage   40 bytes: regret rule, cell precision, whether the rule was
//             recorded by the trainer or declared by an operator, and the
//             number of history segments.
//   Segment   128 bytes each, oldest first: one per training process.
//   u64       FNV-1a over Meta, Lineage and the segments.
//   cells     rows x 64 bytes (compact) or 128 bytes (double).
//   u64       FNV-1a over Meta and the cells, as in versions 2301 and 2303.
//
// Versions 2301 (compact) and 2303 (double) hold only Meta, cells and the
// final sum. They do not say which regret rule produced them, so nothing
// here infers it. An operator has to state it. See train.cpp.
#include "tree.hpp"
#include <algorithm>
#include <cstdio>
#include <cstring>
#include <fstream>
#ifndef RIFFLE_REVISION
#define RIFFLE_REVISION "unknown"
#endif
namespace engine23 {
constexpr u64 ruleFloored=0,ruleSigned=1;
constexpr u64 cellsCompact=0,cellsDouble=1;  // float32 and uint32, or double and uint64
constexpr u64 kindAsync=0;    // train: per-trajectory updates under row locks
constexpr u64 kindAdopted=1;  // a snapshot without lineage taken over as it stood
constexpr u64 kindSync=2;     // distributed: synchronous batches
#ifdef RIFFLE_PLAIN_REGRET
constexpr u64 buildRule=ruleSigned;
#else
constexpr u64 buildRule=ruleFloored;
#endif
#ifdef RIFFLE_LONG
constexpr u64 buildPrecision=cellsDouble;
#else
constexpr u64 buildPrecision=cellsCompact;
#endif
inline const char* ruleName(u64 r){return r==ruleSigned?"signed":"floored";}
inline const char* precisionName(u64 p){return p==cellsDouble?"double":"compact";}
inline int parseRule(const std::string& s) {
  check(s=="floored"||s=="signed","state the regret rule as floored or signed");
  return s=="signed";
}
using Digest=std::array<unsigned char,32>;
struct Sha256 {
  uint32_t s[8]={0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19};
  unsigned char block[64]{};
  u64 bytes=0;
  static uint32_t rot(uint32_t x,int n){return x>>n|x<<(32-n);}
  void compress(const unsigned char* p) {
    static const uint32_t k[64]={
      0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
      0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
      0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
      0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
      0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
      0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
      0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
      0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2};
    uint32_t w[64],v[8];
    for(int i=0;i<16;i++)w[i]=uint32_t(p[4*i])<<24|uint32_t(p[4*i+1])<<16|uint32_t(p[4*i+2])<<8|p[4*i+3];
    for(int i=16;i<64;i++)
      w[i]=w[i-16]+(rot(w[i-15],7)^rot(w[i-15],18)^w[i-15]>>3)+w[i-7]+(rot(w[i-2],17)^rot(w[i-2],19)^w[i-2]>>10);
    std::memcpy(v,s,sizeof(v));
    // One round. The eight working variables rotate through the arguments.
    auto step=[&](uint32_t a,uint32_t b,uint32_t c,uint32_t& d,uint32_t e,uint32_t f,uint32_t g,uint32_t& h,int i) {
      uint32_t x=h+(rot(e,6)^rot(e,11)^rot(e,25))+((e&f)^(~e&g))+k[i]+w[i];
      d+=x;h=x+(rot(a,2)^rot(a,13)^rot(a,22))+((a&b)^(a&c)^(b&c));
    };
    for(int i=0;i<64;i+=8) {
      step(v[0],v[1],v[2],v[3],v[4],v[5],v[6],v[7],i);step(v[7],v[0],v[1],v[2],v[3],v[4],v[5],v[6],i+1);
      step(v[6],v[7],v[0],v[1],v[2],v[3],v[4],v[5],i+2);step(v[5],v[6],v[7],v[0],v[1],v[2],v[3],v[4],i+3);
      step(v[4],v[5],v[6],v[7],v[0],v[1],v[2],v[3],i+4);step(v[3],v[4],v[5],v[6],v[7],v[0],v[1],v[2],i+5);
      step(v[2],v[3],v[4],v[5],v[6],v[7],v[0],v[1],i+6);step(v[1],v[2],v[3],v[4],v[5],v[6],v[7],v[0],i+7);
    }
    for(int i=0;i<8;i++)s[i]+=v[i];
  }
  void add(const void* data,size_t n) {
    auto p=static_cast<const unsigned char*>(data);
    size_t used=bytes%64;
    bytes+=n;
    if(used) {
      size_t take=std::min(n,64-used);
      std::memcpy(block+used,p,take);p+=take;n-=take;
      if(used+take<64)return;
      compress(block);
    }
    for(;n>=64;p+=64,n-=64)compress(p);
    std::memcpy(block,p,n);
  }
  Digest done() {
    u64 bits=bytes*8;
    unsigned char pad[72]={0x80},size[8];
    for(int i=0;i<8;i++)size[i]=bits>>(56-8*i);
    add(pad,(bytes%64<56?56:120)-bytes%64);add(size,8);
    Digest d;
    for(int i=0;i<32;i++)d[i]=s[i/4]>>(24-8*(i%4));
    return d;
  }
};
inline Digest fileDigest(const std::string& path) {
  std::ifstream f(path,std::ios::binary);
  check(f.good(),"cannot read "+path);
  std::vector<char> buffer(1<<20);
  Sha256 h;
  while(f.read(buffer.data(),buffer.size())||f.gcount())h.add(buffer.data(),f.gcount());
  return h.done();
}
inline std::string hexOf(const Digest& d) {
  std::string out;
  for(auto c:d){out+="0123456789abcdef"[c>>4];out+="0123456789abcdef"[c&15];}
  return out;
}
inline void fnv(u64& v,const void* base,size_t n) {
  auto p=static_cast<const unsigned char*>(base);
  for(size_t i=0;i<n;++i)v=(v^p[i])*1099511628211ULL;
}
constexpr u64 fnvStart=14695981039346656037ULL;
struct Segment {
  u64 first=0,last=0;  // cumulative trajectory counter at start and end
  u64 threads=0;       // workers per process. 0 means not recorded.
  u64 ranks=0;         // processes. 0 means not recorded.
  u64 kind=kindAsync;
  u64 precision=buildPrecision;
  // SHA-256 of the checkpoint file this process started from, all zero for
  // a start from nothing. For an adopted segment, the snapshot taken over.
  Digest parent{};
  // Revision of the binary that wrote the segment. For an adopted segment
  // that is the tool that took the snapshot over, not the one that made it.
  char revision[48]{};
  void stamp(){std::snprintf(revision,sizeof(revision),"%s",RIFFLE_REVISION);}
};
static_assert(sizeof(Segment)==128);
struct Lineage {
  u64 magic=0x564f525046464952ULL;  // RIFFPROV
  u64 rule=buildRule;
  u64 precision=buildPrecision;
  u64 declared=0;  // 1: an operator stated the rule for a snapshot that had none
  u64 segments=0;
};
static_assert(sizeof(Lineage)==40);
}
