// Re-score a complete Shark policy in Riffle, then exchange one seat.
#define main riffle_cli
#include "../research/solver/native.cpp"
#undef main
#include <fstream>
#include <set>

namespace {
using namespace wide;
struct Reader {
  std::ifstream in{"profile.bin", std::ios::binary};
  int nodes = 0, terminals = 0;
  size_t rows = 0, probs = 0;
  int hands[2]{};
  RangeMap index[2];
  vector<float> weights[2];
  int number() {
    int n;
    in.read(reinterpret_cast<char*>(&n), sizeof(n));
    return n;
  }
  vector<float> floats(size_t count) {
    vector<float> v(count);
    in.read(reinterpret_cast<char*>(v.data()), count * sizeof(float));
    return v;
  }

  void ranges(Solver& s) {
    in.exceptions(std::ios::failbit | std::ios::badbit);
    for (int p : {0, 1}) {
      hands[p] = number();
      require(hands[p] > 0 && hands[p] <= 1326, "Invalid range size");
      for (int i = 0; i < hands[p]; ++i) {
        int a = number(), b = number();
        require(a >= 0 && a < 52 && b >= 0 && b < 52, "Invalid hand");
        require(index[p](a,b) < 0, "Duplicate combo");
        index[p](a,b) = i;
        weights[p].push_back(floats(1)[0]);
      }
      for (auto h : s.hands[p]) {
        const auto i = index[p](h.a,h.b);
        require(i >= 0 && h.weight == weights[p][i], "Weight mismatch");
      }
    }
  }

  void visit(Deal& d, const Play& n, std::array<int,4> perm) {
    int type = number();
    if (n.actor <= -2) {
      require(type == 2, "Expected terminal");
      int kind = number(), pot = number(), actor = number();
      require(pot == 2 * n.amount, "Terminal pot mismatch");
      if (n.actor < -2) require(kind == 1 && n.actor == -3-actor, "Fold mismatch");
      else require(kind == (d.street == 2 ? 2 : 0), "Showdown mismatch");
      ++terminals;
      return;
    }
    if (n.actor == -1) {
      require(type == 1 && number() == int(d.next.size()), "Chance mismatch");
      std::set<Deal*> seen;
      for (size_t k = 0; k < d.next.size(); ++k) {
        int card = number();
        Deal* child = nullptr;
        auto sub = perm;
        for (auto& next : d.next) for (const auto& cp : next->copies) {
          if (cp.card / 4 * 4 + perm[cp.card % 4] == card) {
            child = next.get();
            for (int j = 0; j < 4; ++j) sub[j] = perm[change(j,cp.card%4,cp.swap%4)];
          }
        }
        require(child && seen.insert(child).second, "Duplicate or missing board");
        visit(*child, n.children[0], sub);
      }
      return;
    }
    ++nodes;
    int p = n.actor, a = n.children.size();
    require(type == 0 && number() == p && number() == a && number() == hands[p],
            "Action count, player or range mismatch");
    for (const auto& label : n.labels) {
      int action = number(), chips = number();
      string test = action == 0 ? "fold" : action == 1 ? "check" : action == 2 ? "call" :
                    (action == 3 ? "bet " : "raise to ") + std::to_string(chips);
      require(label == test, "Action label mismatch");
    }
    auto values = floats(hands[p] * a);
    auto map = [&](int c) { return c / 4 * 4 + perm[c % 4]; };
    if (a > 1) {
      const int w = d.w[p];
      float* avg = d.state[p].data() + w * (n.offset + (d.packed ? a-1 : 2*a));
      for (int i = 0; i < d.n[p]; ++i) {
        auto& h = d.rows[p][i];
        int j = index[p](map(h.a),map(h.b));
        require(j >= 0, "Missing hand");
        double total = 0;
        for (int k = 0; k < a; ++k) {
          float prob = values[k*hands[p]+j];
          require(prob >= 0 && prob <= 1.00001, "Invalid frequency");
          total += prob;
          avg[k*w+i] = prob;
        }
        require(std::abs(total-1) < .00001, "Unnormalized strategy");
        ++rows;
        probs += a;
      }
    }
    for (auto& child : n.children) visit(d, child, perm);
  }
};

void exchange(Deal& d, Deal& e) {
  d.state[1].swap(e.state[1]);
  for (size_t i=0; i<d.next.size(); ++i) exchange(*d.next[i],*e.next[i]);
}

void replay() {
  int n, pot, stack, steps;
  string cards, oop, ip;
  std::cin >> n >> pot >> stack >> steps >> oop >> ip;
  for (int i=0;i<n;++i) {
    string card;
    std::cin >> card;
    cards += (i ? " " : "") + card;
  }
  fresh::Board board(cards,n);
  Solver r, s;
  for (auto* engine : {&r,&s}) {
    engine->rules.initial = n-3;
    engine->rules.pot = pot;
    engine->rules.stack = stack;
    engine->hands[0] = fresh::parseRange(oop,board);
    engine->hands[1] = fresh::parseRange(ip,board);
  }
  for (int i=n-3; i<3; ++i) {
    string bets, raises;
    std::cin >> bets >> raises;
    auto& m = r.rules.menus[i];
    m.bets[0] = m.bets[1] = fresh::menu(bets);
    m.raises = fresh::menu(raises);
    m.cap = 32;
    s.rules.menus[i] = m;
  }
  r.balanced = true;
  r.predict = n==3 ? .2f : 0;
  r.alpha = n==3 ? 1.5 : 1.4;
  r.gamma = 5;
  r.ramp = n==3 ? 16 : 32;
  r.init(board);
  s.init(board);
  double mass=0;
  for (auto a : r.hands[0]) for (auto h : r.hands[1])
    if (a.a!=h.a && a.b!=h.a && a.a!=h.b && a.b!=h.b) mass += a.weight*h.weight;
  for (int i=0; i<steps; ++i) r.step();
  r.finalize();
  Reader snapshot;
  snapshot.ranges(s);
  snapshot.visit(s.deal,s.root,{0,1,2,3});
  require(snapshot.in.peek() == EOF,"Trailing data");
  std::cout << std::setprecision(12) << "{\"nodes\":" << snapshot.nodes
            << ",\"terminals\":" << snapshot.terminals << ",\"rows\":" << snapshot.rows
            << ",\"probabilities\":" << snapshot.probs;
  const double half=pot/2.;
  for (auto* engine : {&r,&s}) {
    std::cout << (engine==&r ? ",\"riffleFloor\":[" : ",\"sharkFloor\":[")
              << half-engine->traverse<Solver::Best>(1)/mass << ','
              << half-engine->traverse<Solver::Best>(0)/mass << ']';
  }
  exchange(r.deal,s.deal);
  double oopEV = half + r.traverse<Solver::Value>(0)/mass;
  double ipEV = half - s.traverse<Solver::Value>(0)/mass;
  std::cout << ",\"riffleEV\":[" << oopEV << ',' << ipEV << "],\"edge\":"
            << (oopEV+ipEV-pot)/2 << "}\n";
}
}  // namespace

int main() { replay(); }
