// Cross-check the trainer with the existing public-world rules and showdown
// implementation, perturbing hidden inputs without changing observations.
#define CLUSTER23
#include "../engine23/tree.hpp"
#include <cassert>
#include <cstdio>
#ifdef NDEBUG
#error Test requires assertions
#endif

static void play(int mode,int games) {
  using namespace toss;
  engine23::Tree tree(2,mode);
  Random rng{562123u};
  int nodes=0,fold=0,show=0,discards=0,allin=0;
  for(int i=0;i<games;i++) {
    Deal d=deal(rng);
    State state;
    engine23::Features f(d);
    int id=0;
    for(int step=0;;step++){
      assert(step<MAX_STEPS);
      const auto& v=tree.nodes.at(id);
      auto m=menu(d,state,tree.idx);
      assert(m.n==v.n && state.who==v.actor && state.street==v.street);
      assert(v.x==state.paid[v.actor] && v.y==state.paid[1-v.actor]);
      int code=f.bucket(v,d,tree);
#ifdef RIFFLE_FIRST_LUT
      if(mode&&v.street==1){
        int ref[3]{};
        auto* hand=d.cards+3*v.actor;
        int direct=mode==2 ? cluster23::lookupRanked(hand,d.cards+6,2,ref)
                           : cluster23::lookup(hand,d.cards+6,2,ref);
        assert(code==direct && std::equal(ref,ref+3,f.order[0]));
      }
#endif
      int nextBase=id+1==int(tree.nodes.size())?tree.rows:tree.nodes[id+1].base;
      assert(code>=0 && v.base+code<nextBase);
      Deal concealed{};
      // Zero out all future cards and hidden opposing cards. This reproduces
      // the memory available at a client query without constructing a deck.
      std::copy_n(d.cards+3*v.actor,3,concealed.cards+3*v.actor);
      if(v.street)std::copy_n(d.cards+6,2,concealed.cards+6);
      if(v.street>=4)concealed.cards[8]=d.cards[8];
      if(v.street>=5)concealed.cards[9]=d.cards[9];
      engine23::Features probe(concealed);
      for(int k=0;k<2;k++)if(state.exposed[k]>=0)
        probe.cards[2+k]=probe.exposed[k]=state.exposed[k];
      assert(code==probe.bucket(v,concealed,tree));
      int action=rng.next()%v.n;
      int physical=v.actions[action];
      if(v.tossing()) {
        int j=v.street-1;
        for(int k=0;k<3;k++)assert(f.order[j][k]==probe.order[j][k]);
        physical=f.order[j][action];
        assert(std::find(m.action,m.action+3,physical)!=m.action+3);
        f.tossCard(v,d,action);discards++;
      } else for(int k=0;k<v.n;k++)assert(m.action[k]==v.actions[k]);
      act(state,d,physical);
      nodes++;
      assert(state.exposed[0]==f.exposed[0] && state.exposed[1]==f.exposed[1]);
      id=v.next[action];
      if(id==-1) {
        assert(state.street==6 && showdown(d,state)==v.y*f.sign(d));
        show++;allin+=state.paid[0]==STACK;break;
      }
      if(id==-2) {
        assert(state.street==7 && state.result==(v.actor?1:-1)*v.x);
        fold++;break;
      }
      assert(id>=0 && state.street<6);
    }
  }
  assert(fold+show==games && allin>0 && discards%2==0);
  printf("mode %d, hands %d, checked decisions %d, folds %d, showdowns %d, all-ins %d, discards %d\n",mode,games,nodes,fold,show,allin,discards);
}
int main(){play(0,100000);play(1,2048);play(2,2048);}
