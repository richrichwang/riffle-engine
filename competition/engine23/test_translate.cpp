// Compile this file alone. Exercise opt-in action translation through the C ABI.
#include "kernel.cpp"
#include <initializer_list>
#include <iostream>
#include <set>

namespace {
using namespace toss;
using engine23::check;
using Log = std::vector<int>;  // (street, seat, cumulative commitment)
using Answer = std::array<int,12>;

// The test_prices.cpp deal. Both discards use slot 2.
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

struct Line {
  State s;
  Log log;
  // Positive wagers are true total commitments, on the grid or not.
  // 0 checks or calls. Discard streets take slot 2.
  explicit Line(std::initializer_list<int> codes) {
    for(int code:codes) {
      const bool toss=s.street==1||s.street==2;
      check(s.street<6 && (toss?code==2:code>=0),"bad test line");
      if(!toss&&code>0)log.insert(log.end(),{s.street,s.who,code});
      act(s,d,code);
    }
    check(s.street<6,"test line ended the hand");
  }
  Log in() const {return request(s,log);}
};

struct Reply {
  int code=0;
  Answer out{};
};

struct Audit {
  const void* book;
  const Index idx=index3();
  std::set<int> nodes{};

  Reply exact(const Log& in) const {
    Reply r;
    r.code=priced_action(book,in.data(),int(in.size()),r.out.data());
    return r;
  }
  Reply near(const Log& in,int bp) const {
    Reply r;
    r.code=priced_action_near(book,in.data(),int(in.size()),r.out.data(),bp);
    return r;
  }
  // Same node, row and probabilities. Raise amounts may be requoted.
  static bool sameRow(const Reply& a,const Reply& b) {
    bool ok=a.code==b.code && a.code!=-1 && a.code!=-3 && a.out[0]==b.out[0] &&
            a.out[9]==b.out[9] && a.out[10]==b.out[10];
    for(int i=5;i<9;i++)ok=ok&&a.out[i]==b.out[i];
    return ok;
  }
  static bool actions(const Reply& r,std::initializer_list<int> want) {
    int i=0;
    bool ok=r.out[0]==int(want.size());
    for(int code:want)ok=ok&&r.out[1+i++]==code;
    return ok;
  }

  // Every on-grid history must return exactly what the exact lookup returns.
  void sweep(const State& s,const Log& log) {
    if(s.street>=6)return;
    const Log in=request(s,log);
    const Reply base=exact(in);
    check(base.code>=0||base.code==-2,"on-grid history rejected by the exact lookup");
    check(nodes.insert(base.out[9]).second,"history visited twice");
    for(int bp:{1,5000}) {
      const Reply r=near(in,bp);
      bool ok=r.code==base.code && r.out[11]==0;
      for(int i=0;i<11;i++)ok=ok&&r.out[i]==base.out[i];
      check(ok,"translation changed an on-grid lookup");
    }
    if(s.street==1||s.street==2) {
      State child=s;
      act(child,d,2);
      sweep(child,log);
      return;
    }
    const Menu m=menu(d,s,idx);
    for(int i=0;i<m.n;i++) {
      const int code=m.action[i];
      if(code<0)continue;
      State child=s;
      Log history=log;
      if(code>0)history.insert(history.end(),{s.street,s.who,code});
      act(child,d,code);
      sweep(child,history);
    }
  }

  void run() {
    sweep(State{}, {});
    check(nodes.size()==6909,"incomplete history traversal");
    std::cout<<nodes.size()<<" on-grid histories: translated lookups identical at 1 and 5000 bp\n";

    // SB to 4, BB to 12, call. BB bets 12 on the flop, call. Turn checks.
    // River pot 48. Supported bets are 24 and 48, to 48 and 72.
    const Reply half=exact(Line{4,12,0,2,2,24,0,0,0,48}.in());
    const Reply full=exact(Line{4,12,0,2,2,24,0,0,0,72}.in());
    check(actions(half,{-1,0,144,400}) && actions(full,{-1,0,216,400}) &&
          half.out[10]!=full.out[10],"river fixture drifted");

    // A 25-chip bet. Call price 25/98 against 24/96, a gap of 51.02 bp.
    const Log bet25=Line{4,12,0,2,2,24,0,0,0,49}.in();
    check(exact(bet25).code==-1 && near(bet25,0).code==-1 && near(bet25,51).code==-1,
          "off-grid wager accepted without a sufficient tolerance");
    Reply r=near(bet25,52);
    check(sameRow(r,half) && actions(r,{-1,0,147,400}) && r.out[11]==1,
          "25-chip bet did not follow the half-pot row at its true price");
    std::cout<<"river 25 into 48: exact -1, 51 bp -1, 52 bp row "<<r.out[10]
             <<" (half-pot row "<<half.out[10]<<"), pot raise quoted to "<<r.out[3]<<"\n";

    // Nearest call price changes sides at the harmonic mean of 48 and 72, 57.6.
    r=near(Line{4,12,0,2,2,24,0,0,0,57}.in(),5000);
    check(sameRow(r,half) && actions(r,{-1,0,171,400}),"bet to 57 should follow half pot");
    r=near(Line{4,12,0,2,2,24,0,0,0,58}.in(),5000);
    check(sameRow(r,full) && actions(r,{-1,0,174,400}),"bet to 58 should follow full pot");

    // A 2-chip bet has a call price of 2/52. The half-pot row is 2115.4 bp away.
    const Log bet2=Line{4,12,0,2,2,24,0,0,0,26}.in();
    check(near(bet2,500).code==-1 && near(bet2,2115).code==-1 && sameRow(near(bet2,2116),half),
          "tolerance does not bound the price gap");
    std::cout<<"river 33 and 34 into 48 follow half and full pot; a 2-chip bet needs 2116 bp\n";

    // An early off-grid raise no longer hides the rest of the hand. SB to 5
    // (500 bp from the raise to 4), then the same pot fractions as above.
    const Line early{5,15,0,2,2,30,0,0,0,60};
    const Log open5=early.in();
    check(early.s.paid[0]==30 && early.s.paid[1]==60 && exact(open5).code==-1 &&
          near(open5,499).code==-1,"early off-grid raise accepted too easily");
    r=near(open5,500);
    check(sameRow(r,half) && actions(r,{-1,0,180,400}) && r.out[11]==1,
          "later decision did not recover after an early off-grid raise");
    std::cout<<"SB to 5 then on-grid fractions: exact -1, 500 bp row "<<r.out[10]
             <<", pot raise quoted to "<<r.out[3]<<" for true commitments 30 and 60\n";
    // The exact-lookup regression in test_prices.cpp: off-grid raise, then familiar commitments.
    Log familiar=Line{4,12,0,2,2,24,0,0,0,48}.in();
    familiar[16]=5;
    check(exact(familiar).code==-1 && sameRow(near(familiar,500),half),
          "translated history did not reach the familiar node");

    // A true all-in follows only the all-in branch, even where another
    // raise has a nearer price. SB to 6, pot raises, then BB moves in.
    const Reply jam=exact(Line{4,12,0,2,2,36,0,108,0,400}.in());
    const Log shove=Line{6,18,0,2,2,54,0,162,0,400}.in();
    r=near(shove,5000);
    check(actions(jam,{-1,0}) && sameRow(r,jam) && actions(r,{-1,0}) && r.out[11]==2 &&
          sameRow(near(shove,834),jam) && near(shove,833).code==-1,
          "all-in was not kept on the all-in branch");

    // Still fail closed.
    Log bad=open5;
    bad[3]=61;  // Log and current commitments disagree.
    check(near(bad,5000).code==-1,"inconsistent commitments accepted");
    bad=open5;
    bad[3]=bad.back()=30;  // A wager must exceed the opposing commitment.
    check(near(bad,5000).code==-1,"non-raise accepted");
    const Line fourBet{4,12,36};  // The tree stops at two raises per street.
    check(exact(fourBet.in()).code==-1 && near(fourBet.in(),5000).code==-1,
          "third raise accepted");
    bad=open5;
    bad[5]=bad[6];
    check(near(bad,5000).code==-3 && near(open5,-1).code==-3 && near(open5,5001).code==-3,
          "invalid observation or tolerance accepted");
    std::cout<<"all-in kept on the all-in branch; inconsistent, capped and invalid requests rejected\n";
  }
};
} // namespace

int main(int argc,char** argv) {
  try {
    check(argc==2,"usage: test_translate POLICY.bin");
    uint64_t hands=0;
    auto mode=engine23::Book::header(argv[1]).learned;
    std::unique_ptr<void,decltype(&priced_close)> handle(
        priced_open(argv[1],mode,&hands),priced_close);
    check(handle!=nullptr && hands>0,"cannot load policy");
    Audit{handle.get()}.run();
  } catch(const std::exception& e) {
    std::cerr<<e.what()<<"\n";
    return 1;
  }
}
