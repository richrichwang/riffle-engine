// Compile this file alone. Exercise the same C ABI that the match player uses.
#include "kernel.cpp"
#include <map>
#include <set>
#include <iostream>

namespace {
using namespace toss;
using engine23::check;
using Log = std::vector<int>;  // (street, seat, cumulative commitment)
using Answer = std::array<int,11>;

// As Ad 4c / 2c 2d 7h / Qs 8d / 2s Td. Fix both discards at slot 2.
// Their identities affect features but cannot change the legal price tree.
constexpr Deal d{{51,49,8,0,1,22,43,25,3,33}};

Log request(const State& s,const Log& log) {
  const int n=s.street?s.street+1:0;
  Log in{n,s.who,s.paid[0],s.paid[1],int(log.size()/3)};
  for(int i=0;i<3;i++)in.push_back(d.cards[3*s.who+i]);
  for(int i=0;i<n;i++)in.push_back(boardCard(d,s,i));
  in.resize(14);
  in.insert(in.end(),log.begin(),log.end());
  return in;
}

struct Probe {
  int oldRow=-1,row=-1;
  bool visited=false;
  int callMass=0;
};

struct Audit {
  const engine23::Book& book;
  const engine23::Tree& t;
  std::set<int> nodes,rows,oldMerged;
  std::map<int,std::pair<Probe,Probe>> byPot;
  int pairs=0,used=0,example=0;

  explicit Audit(const engine23::Book& b):book(b),t(b.tree){}

  void reject(const Log& in,int expected) const {
    Answer out{};
    check(priced_action(&book,in.data(),int(in.size()),out.data())==expected,
          "unexpected handling of invalid observation or off-tree wager");
  }

  void checkExample(const State& s,const Log& log,Probe half,Probe full) {
    // SB to 4, BB to 12, call. BB bets 12 more on flop, call.
    // Check/check on turn. River pot 48. BB can bet 24 or 48.
    const Log line{0,0,4, 0,1,12, 3,1,24};
    if(log!=line)return;
    ++example;
    check(s.paid[0]==24 && half.oldRow==50683 && full.oldRow==50683,
          "48-chip regression fixture drifted");
    std::cout<<"pot 48, call thresholds 1/4 and 1/3, legacy row "<<half.oldRow
             <<", priced rows "<<half.row<<" and "<<full.row
             <<", call mass / 65535 (unvisited = -1): "
             <<(half.visited?half.callMass:-1)<<" and "<<(full.visited?full.callMass:-1)<<"\n";
    State facing=s;
    act(facing,d,48);
    Log in=request(facing,log);
    in[4]++;
    in.insert(in.end(),{5,1,48});
    // A legal 25-chip bet is off the trained grid. Do not round it down.
    in[3]=in.back()=49;
    reject(in,-1);
    in.back()=48; // Log and current commitments disagree.
    reject(in,-1);
    in[3]=48;
    Log earlier=in;
    earlier[16]=5; // An off-grid raise several streets ago, same current price.
    reject(earlier,-1);
    Log wrongStreet=in;
    wrongStreet[wrongStreet.size()-3]=4;
    reject(wrongStreet,-1);
    Log wrongSeat=in;
    wrongSeat[wrongSeat.size()-2]=0;
    reject(wrongSeat,-1);
    Log badCards=in;
    badCards[11]=17; // own public discard must match reconstructed private slot
    reject(badCards,-3);
    badCards=in;
    badCards[5]=badCards[6];
    reject(badCards,-3);
    in.pop_back();
    reject(in,-3);
  }

  Probe visit(State s,const Log& log,int id,engine23::Features f) {
    if(s.street>=6) {
      check(id==(s.street==6?-1:-2),"incorrect terminal");
      return {};
    }
    check(id>=0 && id<int(t.nodes.size()) && nodes.insert(id).second,
          "two different wager histories reached one node");
    const auto& v=t.nodes[id];
    const Menu m=menu(d,s,t.idx);  // independent legacy rules and abstraction
    check(v.street==s.street && v.actor==s.who && v.x==s.paid[s.who] &&
          v.y==s.paid[1-s.who] && m.n==v.n,"incorrect node commitments or menu");
    auto in=request(s,log);
    Answer out{};
    int result=priced_action(&book,in.data(),int(in.size()),out.data());
    int row=v.base+f.bucket(v,d,t);
    int end=(id+1<int(t.nodes.size()))?t.nodes[id+1].base:t.rows;
    check(row>=v.base && row<end && rows.insert(row).second,"overlapping rows");
    check((result==row||result==-2) && out[9]==id && out[10]==row && out[0]==m.n,
          "public history failed to recover training node and row");
    check((result==-2)==(book.rows[row]==engine23::Bin{}),"unvisited row misclassified");
    used+=(result>=0);
    Probe children[4];
    for(int i=0;i<m.n;i++) {
      const int code=v.tossing()?f.order[s.street-1][i]:m.action[i];
      check(code==out[i+1] && out[i+5]==book.rows[row][i],"action or probability changed");
      if(v.tossing()){
        check(v.next[i]==v.next[0],"discard identity modified legal prices");
        if(code!=2)continue;
      }
      State child=s;
      auto next=f;
      Log history=log;
      if(v.tossing()) next.tossCard(v,d,i);
      else if(code>0) history.insert(history.end(),{s.street,s.who,code});
      act(child,d,code);
      children[i]=visit(child,history,v.next[i],next);
    }
    const int x=s.paid[0],pot=2*x;
    if(s.street==5 && !s.moves && 3*x<STACK) {
      check(s.who==1 && x==s.paid[1] && m.action[1]==2*x && m.action[2]==3*x,
            "unexpected river opening menu");
      auto half=children[1],full=children[2];
      ++pairs;
      check(half.row>=0 && full.row>=0 && half.row!=full.row,"river prices merged");
      if(half.oldRow==full.oldRow)oldMerged.insert(pot);
      byPot.emplace(pot,std::make_pair(half,full));
      checkExample(s,log,half,full);
    }
    return {m.id,row,result>=0,out[6]};
  }

  void run() {
    visit(State{}, {}, 0, engine23::Features(d));
    check(nodes.size()==t.nodes.size() && nodes.size()==6909,"incomplete history traversal");
    check(byPot.size()==13 && oldMerged==std::set<int>{8,16,24,48,72,144,216} && example==1,
          "legacy collision regression");
    std::cout<<"pot,legacy_half,legacy_full,priced_half,priced_full (first history per pot)\n";
    for(const auto& [pot,branches]:byPot) {
      const auto& [half,full]=branches;
      std::cout<<pot<<','<<half.oldRow<<','<<full.oldRow<<','<<half.row<<','<<full.row<<'\n';
    }
    std::cout<<nodes.size()<<" wager histories, "<<used<<" populated rows on this deal, "
             <<pairs<<" river half/full pairs checked, legacy merges "<<oldMerged.size()
             <<"/"<<byPot.size()<<", priced merges 0/"<<byPot.size()<<"\n";
  }
};
} // namespace

int main(int argc,char** argv) {
  try {
    check(argc==2,"usage: test_prices POLICY.bin");
    uint64_t hands=0;
    auto mode=engine23::Book::header(argv[1]).learned;
    std::unique_ptr<void,decltype(&priced_close)> handle(
        priced_open(argv[1],mode,&hands),priced_close);
    check(handle!=nullptr && hands>0,"cannot load policy");
    Audit(*static_cast<const engine23::Book*>(handle.get())).run();
  } catch(const std::exception& e) {
    std::cerr<<e.what()<<"\n";
    return 1;
  }
}
