#include "game.hpp"
#include <chrono>
#include <iomanip>
#include <iostream>
#include <map>
#include <numeric>
#ifdef __linux__
#include <sys/resource.h>
#endif

namespace preflop {
using Clock = std::chrono::steady_clock;
using Actions = std::array<double, maxActions>;
struct Node {
  int actor, width, offset, visit;
  std::array<int, maxActions> edges{}, child{};
  bool canCheck;
  std::string label(int a) const {
    if (edges[a] > 0) return "R" + std::to_string(edges[a]);
    return edges[a] < 0 ? "F" : canCheck ? "X" : "C";
  }
};

struct Stats {
  double sum = 0, square = 0;
  void add(double x) { sum += x; square += x*x; }
  double mean(int n) const { return sum/n; }
  double se(int n) const {
    return std::sqrt(std::max(0., square - sum*sum/n) / (double(n)*(n-1)));
  }
};

struct Solver {
  Config game;
  Dealer dealer;
  int cells = 0, infos = 0, root = -1;
  uint64_t traversals = 0;
  std::vector<Node> nodes;
  std::vector<Terminal> leaves;
  std::vector<float> regret;
  std::vector<double> responseMass;
  std::vector<double> average;
  std::vector<unsigned> visits;
  std::map<std::string, int> histories;
  int build(const State& s, const std::string& path) {
    if (s.actor < 0) {
      require(leaves.size() < 500000, "terminal limit; reduce menu or cap");
      leaves.emplace_back(s.paid, s.live, game.n);
      return -int(leaves.size());
    }
    auto actions = s.menu(game);
    int p = s.actor, n = int(actions.size()), count = dealer.ranges[p].buckets;
    require(nodes.size() < 250000 && cells + n * count <= 8000000,
            "tree limit; reduce menu, ranges or raise cap");
    int index = int(nodes.size());
    Node u{p,n,cells,infos,{},{},s.top == s.paid[p]};
    nodes.push_back(u);
    histories.emplace(path,index);
    cells += count*n;
    infos += count;
    for (int i = 0; i < n; ++i) {
      int a = actions[i];
      u.edges[i] = a;
      u.child[i] = build(s.after(game, a), path.empty() ? s.label(a) : path + "/" + s.label(a));
    }
    nodes[index] = u;
    return index;
  }

  void init() {
    for (int p = 0; p < game.n; ++p) require(!dealer.ranges[p].entries.empty(),"empty seat range");
    root = build(State(game),"");
    regret.assign(cells,0);
    average.assign(cells,0);
    visits.assign(infos,0);
  }

  Actions strategy(int i, int n) const {
    Actions a;
    double sum = 0;
    for (int j = 0; j < n; ++j) sum += regret[i+j];
    for (int j = 0; j < n; ++j) a[j] = sum ? regret[i+j]/sum : 1./n;
    return a;
  }

  template<typename T>
  static int select(const T* mass, int width, double draw) {
    for (int a = 0; a < width-1; ++a) if ((draw -= mass[a]) < 0) return a;
    return width-1;
  }

  // External sampling. Only chance and opponents are sampled. Regret
  // increments at the traverser's decision compare all legal continuations.
  double traverse(int id, const Deal& d, int seat, Rng& rng) {
    ++traversals;
    if (id < 0) return leaves[-1-id].payoff(seat,d.ranks);
    const Node& u = nodes[id];
    int k = d.bucket[u.actor], n = u.width, i = u.offset + n*k;
    if (u.actor != seat) {
      int a = select(strategy(i,n).data(),n,rng.uniform());
      return traverse(u.child[a],d,seat,rng);
    }
    ++visits[u.visit+k];
    Actions mix = strategy(i,n), ev;
    double value = 0;
    for (int j = 0; j < n; ++j) {
      ev[j] = traverse(u.child[j],d,seat,rng);
      value += mix[j] * ev[j];
    }
    for (int j = 0; j < n; ++j)
      regret[i+j] = float(std::max(0.,regret[i+j] + ev[j] - value));
    return value;
  }

  // A full public-tree sweep integrates a policy snapshot using only own
  // realization reach. Averaging at sampled visits would bias multiway nodes
  // towards lines where opponents' policies played through.
  void snapshot(int id, int p, const double* reach) {
    if (id < 0) return;
    const Node& u = nodes[id];
    if (u.actor != p) {
      for (int a = 0; a < u.width; ++a) snapshot(u.child[a],p,reach);
      return;
    }
    std::array<double,1326> next;
    int count = dealer.ranges[p].buckets;
    // Accumulate once per action using the same regret-matched distribution.
    for (int a = 0; a < u.width; ++a) {
      for (int k = 0, i = u.offset; k < count; ++k, i += u.width) {
        double sum = 0;
        for (int j = 0; j < u.width; ++j) sum += regret[i+j];
        next[k] = reach[k] * (sum ? regret[i+a]/sum : 1./u.width);
        average[i+a] += next[k];
      }
      snapshot(u.child[a],p,next.data());
    }
  }

  double roundError = 0;
  int unseen = 0;
  void freeze(bool quantize) {
    for (const auto& u : nodes) {
      int n = u.width;
      for (int k = 0; k < dealer.ranges[u.actor].buckets; ++k) {
        double* probs = &average[u.offset + n*k];
        double sum = std::accumulate(probs,probs+n,0.);
        for (int a = 0; a < n; ++a) probs[a] = sum ? probs[a] / sum : 1./n;
        unseen += visits[u.visit+k] == 0;
        if (quantize) {
          Actions parts;
          int q[maxActions], left = 255;
          for (int a = 0; a < n; ++a) {
            double v = probs[a] * 255;
            q[a] = int(v);
            parts[a] = v - q[a];
            left -= q[a];
          }
          while (left-- > 0) {
            int a = std::max_element(parts.begin(),parts.begin()+n) - parts.begin();
            ++q[a];
            parts[a] = -1;
          }
          double tv = 0;
          for (int a = 0; a < n; ++a) {
            tv += std::abs(probs[a] - q[a]/255.);
            probs[a] = q[a]/255.;
          }
          roundError = std::max(roundError,.5*tv);
        }
      }
    }
  }

  // Sample a pure opponent/chance realization but expand *all* deviations.
  // A terminal contributes to the last own action on its path. This leaves
  // the intervening decisions of opponents integrated out by sampling.
  void collect(int id, const Deal& d, int p, Rng& rng, int last = -1) {
    if (id < 0) {
      if (last >= 0) responseMass[last] += leaves[-1-id].payoff(p,d.ranks);
      return;
    }
    const Node& u = nodes[id];
    int i = u.offset + d.bucket[u.actor]*u.width;
    if (u.actor != p) {
      int j = select(&average[i],u.width,rng.uniform());
      collect(u.child[j],d,p,rng,last);
      return;
    }
    for (int j = 0; j < u.width; ++j) collect(u.child[j],d,p,rng,i+j);
  }

  // Perfect recall gives each own infoset one parent own action (or none).
  // Fold child optima back into that action, never across private buckets.
  void optimize(int id, int p, int parent = -1, int stride = 0) {
    if (id < 0) return;
    const Node& u = nodes[id];
    if (u.actor != p) {
      for (int j = 0; j < u.width; ++j) optimize(u.child[j],p,parent,stride);
      return;
    }
    for (int j = 0; j < u.width; ++j) optimize(u.child[j],p,u.offset+j,u.width);
    for (int k = 0; k < dealer.ranges[p].buckets; ++k) {
      int i = u.offset + k*u.width;
      double best = *std::max_element(&responseMass[i],&responseMass[i]+u.width);
      if (parent >= 0) responseMass[parent + k*stride] += best;
      // Prefer the frozen mixture among tied optima, including unvisited rows.
      double mass = 0;
      for (int j = 0; j < u.width; ++j)
        if (responseMass[i+j] == best) mass += average[i+j];
      for (int j = 0; j < u.width; ++j)
        regret[i+j] = responseMass[i+j] == best ? (mass ? float(average[i+j]) : 1.f) : 0.f;
    }
  }

  // At evaluation, each unilateral alternative gets the identical cards and
  // public-node random numbers. The learned response never sees hidden cards.
  const Terminal& play(const Deal& d, uint64_t seed, int alternate) const {
    int id = root;
    while (id >= 0) {
      const Node& u = nodes[id];
      int i = u.offset + u.width*d.bucket[u.actor];
      Rng local{seed ^ (0xd2b74407b1ce6e93ULL*uint64_t(id + 1))};
      int a = alternate == u.actor
          ? select(strategy(i,u.width).data(),u.width,local.uniform())
          : select(&average[i],u.width,local.uniform());
      id = u.child[a];
    }
    return leaves[-1-id];
  }

  Stats value[seats], deviation[seats];
  double trainSeconds = 0;
  uint64_t trainAttempts = 0, trainTraversals = 0;
  int snapshots = 0;
  void solve(uint64_t seed, int deals, int responses, int tests, int stride, bool compact) {
    Rng train{seed}, respond{seed ^ 0x6cdf1fc4950b8914ULL}, eval{seed ^ 0x80e66832cce5c172ULL};
    auto start = Clock::now();
    int prior = 0;
    for (int it = 1; it <= deals; ++it) {
      auto d = dealer.draw(train,game.n);
      traverse(root,d,(it-1)%game.n,train);
      if (it%stride == 0 || it == deals) {
        ++snapshots;
        std::array<double,1326> weight;
        weight.fill(double(it-prior)*it);
        for (int p = 0; p < game.n; ++p) snapshot(root,p,weight.data());
        prior = it;
      }
    }
    freeze(compact);
    trainAttempts = dealer.attempts;
    trainTraversals = traversals;
    trainSeconds = std::chrono::duration<double>(Clock::now()-start).count();
    if (responses) {
      responseMass.assign(cells,0);
      for (int p = 0; p < game.n; ++p) {
        for (int it = 0; it < responses; ++it) {
          auto d = dealer.draw(respond,game.n);
          collect(root,d,p,respond);
        }
        optimize(root,p);
      }
    }
    for (int it = 0; it < tests; ++it) {
      auto d = dealer.draw(eval,game.n);
      uint64_t shared = eval.next();
      const auto& base = play(d,shared,-1);
      double check = 0;
      for (int p = 0; p < game.n; ++p) {
        double ev = base.payoff(p,d.ranks);
        check += ev;
        value[p].add(ev);
        if (responses)
          deviation[p].add(play(d,shared,p).payoff(p,d.ranks)-ev);
      }
      require(std::abs(check)<1e-6,"chip conservation failed");
    }
  }

  void output(const std::vector<std::string>& paths, int tests, int responses) const {
    auto& o = std::cout;
    o << std::setprecision(12) << "{";
#ifdef __linux__
    struct rusage stats{};
    if (!getrusage(RUSAGE_SELF,&stats)) o << "\"peakKiB\":" << stats.ru_maxrss << ",";
#endif
    o << "\"decisions\":" << nodes.size() << ",\"terminals\":" << leaves.size()
      << ",\"infosets\":" << infos << ",\"unvisited\":" << unseen
      << ",\"actionSlots\":" << cells << ",\"maxRoundingTV\":" << roundError
      << ",\"trainAttempts\":" << trainAttempts << ",\"trainNodeVisits\":" << trainTraversals
      << ",\"trainSeconds\":" << trainSeconds << ",\"snapshots\":" << snapshots << ",\"seats\":[";
    for (int p = 0; p < game.n; ++p) {
      if (p) o << ',';
      o << "{\"ev\":" << value[p].mean(tests) << ",\"se\":" << value[p].se(tests);
      if (responses)
        o << ",\"deviationGain\":" << deviation[p].mean(tests)
          << ",\"deviationSE\":" << deviation[p].se(tests);
      o << '}';
    }
    o << "],\"policies\":[";
    bool first = true;
    int budget = 1000000;
    auto emit = [&](const std::string& key, int id) {
      const auto& u = nodes[id];
      int nb = dealer.ranges[u.actor].buckets;
      budget -= u.width * nb;
      require(budget >= 0, "output too large; query specific histories");
      if (!first) o << ',';
      first = false;
      o << "{\"history\":\"" << key << "\",\"seat\":" << u.actor << ",\"actions\":[";
      for (int j = 0; j < u.width; ++j) {
        if (j) o << ',';
        o << '"' << u.label(j) << '"';
      }
      o << "],\"rows\":[";
      for (int k = 0; k < nb; ++k) {
        if (k) o << ',';
        o << '[' << visits[u.visit+k];
        for (int j = 0; j < u.width; ++j) o << ',' << average[u.offset + k*u.width+j];
        o << ']';
      }
      o << "]}";
    };
    for (const auto& path : paths) {
      if (path == "*") {
        for (const auto& h : histories) emit(h.first,h.second);
      } else {
        if (path.empty() && root < 0) continue;
        auto h = histories.find(path);
        require(h != histories.end(),"requested history is not a decision in this tree");
        emit(h->first,h->second);
      }
    }
    o << "]}\n";
  }
};

template<class T> T read() {
  T value;
  require(bool(std::cin >> value),"malformed or missing parameter");
  return value;
}

void run() {
  std::ios::sync_with_stdio(false);
  Solver s;
  auto& g = s.game;
  g.n = read<int>(); g.sb = read<int>(); g.bb = read<int>();
  g.cap = read<int>(); g.shove = read<int>() != 0;
  int sizes = read<int>();
  require(sizes >= 0 && sizes <= 8,"too many sizes");
  while (sizes--) g.sizes.push_back(read<int>());
  require(g.n >= 2 && g.n <= seats,"invalid seat count");
  for (int p = 0; p < g.n; ++p) {
    g.stacks[p] = read<int>();
    int count = read<int>();
    require(count > 0 && count <= 1326,"invalid range length");
    while (count--) {
      int a = read<int>(), b = read<int>(), k = read<int>();
      double w = read<double>();
      s.dealer.ranges[p].add(a,b,k,w);
    }
  }
  int deals = read<int>(), responses = read<int>(), tests = read<int>(), stride = read<int>();
  s.dealer.direct = read<int>() != 0;
  int seed = read<int>(), compact = read<int>(), query = read<int>();
  require(deals >= g.n && deals <= 1000000000 && responses >= 0 && responses <= 1000000000 &&
          tests >= 2 && tests <= 1000000000 && stride >= 1 && seed >= 0 &&
          (compact == 0 || compact == 1) && query >= 0 && query <= 50000, "invalid solve controls");
  std::vector<std::string> paths;
  while (query--) {
    auto key = read<std::string>();
    paths.push_back(key == "-" ? "" : key);
  }
  std::string extra;
  require(!(std::cin >> extra), "trailing input");
  s.init();
  s.solve(seed,deals,responses,tests,stride,compact);
  s.output(paths,tests,responses);
}
}  // namespace preflop
int main() {
  try {
    preflop::run();
    return 0;
  } catch (const std::exception& e) {
    std::cerr << e.what() << '\n';
    return 1;
  }
}
