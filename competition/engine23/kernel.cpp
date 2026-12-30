#include "../train22/kernel.cpp"
#define CLUSTER23
#include "policy.hpp"
#include <memory>
namespace engine23 {

// Every raise records public street, acting seat and total commitment.
// All intervening actions follow uniquely from the rules. Off-tree raises
// fail closed to the equity player instead of rounding away their prices.
inline int locate(const Tree& t,int j,int seat,int paid0,int paid1,const int* moves,int count){
  int id=0,k=0;
  while(id>=0) {
    auto& v=t.nodes[id];
    if(k==count&&v.street==j&&v.actor==seat&&
        v.x==(seat?paid1:paid0)&&v.y==(seat?paid0:paid1))return id;
    if(v.street>j || (k<count&&moves[3*k]<v.street))return -1;
    int code=0;
    if(!v.tossing() && k<count && moves[3*k]==v.street && moves[3*k+1]==v.actor){
      code=moves[3*k+2];if(code<=v.y)return -1;
      k++;
    }
    int i=0;
    while(i<v.n && v.actions[i]!=code)++i;
    if(i==v.n)return -1;
    id=v.next[i];
  }
  return -1;
}
}
extern "C" void* priced_open(const char* path,int clustered,uint64_t* hands) {
  using namespace engine23;
  if(!path||!hands)return nullptr;
  try {
    auto b=std::make_unique<Book>(path);
    if(b->tree.learned!=clustered)return 0;
    *hands=b->h.hands;
    return b.release();
  }catch(...){return 0;}
}
extern "C" void priced_close(void* handle){delete static_cast<engine23::Book*>(handle);}
// Arguments contain only our cards and public history. Return codes
// -1 off-tree, -2 untrained row, -3 invalid observation.
extern "C" int priced_action(const void* handle,const int* in,int length,int* out){
  auto deployed=static_cast<const engine23::Book*>(handle);
  using namespace engine23;
  if(!deployed||!in||!out||length<14)return -3;
  int n=in[0],seat=in[1],p=in[2],q=in[3],k=in[4];
  if(n<0||n==1||n>6||seat<0||seat>1||p<1||p>400||q<1||q>400||k<0||k>8||length!=14+3*k)return -3;
  const Tree& t=deployed->tree;
  int id=locate(t,n?n-1:0,seat,p,q,in+14,k);
  if(id<0)return -1;
  Deal d{};u64 seen=0;
  for(int i=0;i<n+3;++i) {
    int c=in[5+i];
    if(c<0||c>51)return -3;
    if(n>=4 && i==6-seat){if(c!=in[7])return -3;}
    else if(seen&mask(c))return -3;
    seen|=mask(c);
    if(i<3)d.cards[3*seat+i]=c;
    else if(i<5)d.cards[3+i]=c;
    else if(i>=7)d.cards[i+1]=c;
  }
  engine23::Features a(d);
  if(n>=3)a.cards[2]=a.exposed[0]=in[10];
  if(n>=4)a.cards[3]=a.exposed[1]=in[11];
  auto& v=t.nodes[id];int row=v.base+a.bucket(v,d,t);
  auto& b=deployed->rows[row];
  out[0]=v.n;out[9]=id;out[10]=row;
  for(int j=0;j<v.n;j++){
    out[1+j]=v.tossing()?a.order[v.street-1][j]:v.actions[j];out[5+j]=b[j];
  }
  return b==Bin{}?-2:row;
}
