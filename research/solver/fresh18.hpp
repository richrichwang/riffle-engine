// Native cold-start entry point. Included inside native.cpp's anonymous
// namespace to use the same card rows, tree layout, kernel and scoring code.
// No saved games or pre-trained policies. Only discount powers are constants.
namespace fresh {
using std::string;
using std::vector;

string trim(const string& s) {
  const auto a = s.find_first_not_of(" \t\r\n");
  return a == string::npos ? "" : s.substr(a, s.find_last_not_of(" \t\r\n") - a + 1);
}
vector<string> split(const string& s, char sep) {
  vector<string> tokens;
  size_t start = 0;
  for (;;) {
    const auto end = s.find(sep, start);
    tokens.push_back(trim(s.substr(start, end - start)));
    if (end == string::npos) return tokens;
    start = end + 1;
  }
}
F decimal(const string& text) {
  require(!text.empty() && text.back() != '.' &&
              text.find_first_not_of("0123456789.") == string::npos,
          "Expected nonnegative decimal number");
  size_t n;
  const F value = std::stod(text, &n);
  require(std::isfinite(value) && n == text.size(), "Bad number");
  return value;
}
U32 count(const string& text, U32 max) {
  const F n = decimal(text);
  require(n <= max && n == std::floor(n), "Invalid count");
  return U32(n);
}
vector<F> menu(const string& s) {
  vector<F> sizes;
  if (s == "-" || s.empty()) return sizes;
  for (auto& token : split(s, ',')) {
    const F f = decimal(token);
    require(f > 0 && sizes.size() < 4094, "Invalid bet / raise menu");
    sizes.push_back(f);
  }
  return sizes;
}

U32 rank(char c) {
  const auto r = string("23456789TJQKA").find(c);
  require(r != string::npos, "Bad rank");
  return U32(r);
}
U16 card(const string& token) {
  require(token.size() == 2, "Required card like As");
  const auto suit = string("shdc").find(token[1]);
  require(suit != string::npos, "Bad suit");
  return 4 * rank(token[0]) + suit;
}
U32 highest(U32 bits) { return 31 - __builtin_clz(bits); }
U32 kickers(U32 bits, U32 n) {
  U32 result = 0;
  for (U32 i = 0; i < n; ++i) {
    const U32 h = highest(bits);
    result |= h << (16 - i * 4);
    bits ^= 1 << h;
  }
  return result;
}
int straight(U32 bits) {
  const U32 adjacent = bits & (bits << 1), run = adjacent & (adjacent << 2) & (bits << 4);
  return run ? int(highest(run)) : (bits & 0x100f) == 0x100f ? 3 : -1;
}

// Four multiplicity masks. Ranks use the same descending kicker order as river.ts.
struct Board {
  bool dead[52]{};
  U32 one = 0, two = 0, three = 0, four = 0, suit[4]{};

  U32 cards = 0;

  explicit Board(const string& text, U32 n = 5) {
    require(n >= 3 && n <= 5, "Expected three to five public cards");
    std::istringstream input(text);
    string token;
    for (U32 i = 0; i < n; ++i) {
      require(bool(input >> token), "Too few board cards");
      const U16 c = card(token);
      require(!dead[c], "Duplicate board card");
      dead[c] = true;
      add(c);
    }
    require(!(input >> token), "Too many board cards");
  }
  void add(U16 c) {
    ++cards;
    const U32 bit = 1u << (c / 4);
    four |= three & bit;
    three |= two & bit;
    two |= one & bit;
    one |= bit;
    suit[c % 4] |= bit;
  }
  U32 score() const {
    for (auto s : suit) {
      if (__builtin_popcount(s) < 5) continue;
      const int high = straight(s);
      return high >= 0 ? (8 << 20) | (high << 16) : (5 << 20) | kickers(s, 5);
    }
    if (four) return (7 << 20) | (highest(four) << 16) | (highest(one ^ four) << 12);
    if (three) {
      const U32 t = highest(three), other = two ^ (1 << t);
      if (other) return (6 << 20) | (t << 16) | (highest(other) << 12);
    }
    const int high = straight(one);
    if (high >= 0) return (4 << 20) | (high << 16);
    if (three) return (3 << 20) | (highest(three) << 16) | (kickers(one ^ three, 2) >> 4);
    if (!two) return kickers(one, 5);
    const U32 p = highest(two), other = two ^ (1 << p);
    if (!other) return (1 << 20) | (p << 16) | (kickers(one ^ two, 3) >> 4);
    const U32 q = highest(other);
    return (2 << 20) | (p << 16) | (q << 12) | (highest(one ^ (1 << p) ^ (1 << q)) << 8);
  }
};

struct Class {
  U32 high, low;
  char kind;
  explicit Class(const string& text) {
    require(text.size() == 2 || text.size() == 3, "Invalid hand class");
    high = rank(text[0]);
    low = rank(text[1]);
    kind = text.size() == 2 ? 0 : text[2];
    require(high >= low && (!kind || (high != low && (kind == 's' || kind == 'o'))),
            "Invalid hand class");
  }
};

// Expand each class in the same order as rangeFromText. A later weight
// replaces an existing combo. Removing and re-adding it changes its order.
vector<Hand> parseRange(const string& range, const Board& board) {
  vector<Hand> entries;
  size_t positions[52 * 52]{};
  for (const auto& item : split(range, ',')) {
    if (item.empty()) continue;
    auto tokens = split(item, ':');
    require(tokens.size() <= 2, "Bad weight");
    F w = 1;
    if (tokens.size() == 2) {
      auto& value = tokens[1];
      const bool percent = !value.empty() && value.back() == '%';
      if (percent) value.pop_back();
      w = decimal(value) / (percent ? 100 : 1);
      require(w <= 1, "Weight outside [0,1]");
    }
    auto add = [&](U16 a, U16 b) {
      require(a != b, "Duplicate private card");
      if (board.dead[a] || board.dead[b]) return;
      if (a > b) std::swap(a, b);
      size_t& pos = positions[a * 52 + b];
      if (pos) {
        entries[pos - 1].weight = w;
        if (!w) pos = 0;
      } else if (w) {
        entries.push_back({a, b, 0, 0, w});
        pos = entries.size();
      }
    };
    auto group = [&](U32 high, U32 low, char kind) {
      for (U32 a = 0; a < 4; ++a)
        for (U32 b = 0; b < 4; ++b)
          if (high == low ? a < b : (a == b) == (kind == 's')) add(high * 4 + a, low * 4 + b);
    };
    auto expand = [&](Class c, bool plus) {
      if (c.high == c.low) {
        for (U32 r = c.low; r <= (plus ? 12 : c.low); ++r) group(r, r, 0);
      } else {
        for (char kind : {'s', 'o'})
          if (!c.kind || c.kind == kind)
            for (U32 r = c.low; r <= (plus ? c.high - 1 : c.low); ++r) group(c.high, r, kind);
      }
    };
    auto& body = tokens[0];
    require(!body.empty(), "Empty hand class");
    if (body == "random") {
      for (U16 a = 0; a < 52; ++a)
        for (U16 b = a + 1; b < 52; ++b) add(a, b);
    } else if (body.find('-') != string::npos) {
      const auto ends = split(body, '-');
      require(ends.size() == 2, "Invalid span");
      Class a(ends[0]), b(ends[1]);
      const bool pairs = a.high == a.low && b.high == b.low;
      require(pairs || (a.high == b.high && a.kind == b.kind && a.high != a.low && b.high != b.low),
              "Incompatible span endpoints");
      const auto hi = std::max(a.low, b.low);
      for (U32 r = std::min(a.low, b.low); r <= hi; ++r) {
        if (pairs) a.high = r;
        a.low = r;
        expand(a, false);
      }
    } else if (body.size() == 4 && body.back() != '+') {
      add(card(body.substr(0, 2)), card(body.substr(2)));
    } else {
      const bool plus = body.back() == '+';
      if (plus) body.pop_back();
      expand(Class(body), plus);
    }
  }
  vector<Hand> live;
  for (auto h : entries) {
    if (!h.weight) continue;
    // Flop and turn solvers defer hand ranking until the runout is complete.
    if (board.cards == 5) {
      Board b = board;
      b.add(h.a);
      b.add(h.b);
      h.rank = b.score();
    }
    h.index = U16(live.size());
    live.push_back(h);
  }
  require(!live.empty(), "No live hands");
  return live;
}

// Build only legal chip amounts, suppress duplicate actions after rounding
// or capping at the stack. DFS order matches the policy rows in Job::run.
struct Tree {
  Job& job;
  F half, stack;
  vector<F> bets[2], raises;
  U32 cap;
  size_t nodes = 1;
  vector<vector<string>> labels;
  vector<vector<string>> paths;

  size_t add(Node& d, U32 u, F paid, F owed, U32 depth, vector<string>& path) {
    const bool facing = owed > paid;
    const U32 base = facing ? 2 : 1;
    vector<F> totals;
    const auto& sizes = facing ? raises : bets[u];
    if (depth < cap || !facing) {
      for (F fraction : sizes) {
        F amount = std::round(owed + fraction * (2 * (half + owed)));
        if (facing) amount = std::max(amount, owed + (owed - paid));
        amount = std::min(amount, stack);
        if (amount > owed && std::find(totals.begin(), totals.end(), amount) == totals.end())
          totals.push_back(amount);
      }
    }
    d.actor = u;
    d.actions = U32(base + totals.size());
    nodes += d.actions;
    job.cells += job.ranges[u].weights.size() * d.actions;
    job.rows += job.ranges[u].hands.size() * d.actions;
    require(nodes <= 100000 && job.cells <= (1u << 22), "Fresh river tree too large");
    job.decisions.push_back(&d);
    job.levels.push_back(std::make_unique<Node[]>(d.actions));
    d.children = job.levels.back().get();
    vector<string> names = facing ? vector<string>{"fold", "call"} : vector<string>{"check"};
    for (F amount : totals)
      names.push_back((facing ? "raise to " : "bet ") + std::to_string(U32(amount)));
    labels.push_back(names);
    paths.push_back(path);
    size_t below = 0;
    auto child = [&](U32 j, F a, F b, U32 level) {
      path.push_back(names[j]);
      below = std::max(below, add(d.children[j], 1 - u, a, b, level, path));
      path.pop_back();
    };
    if (facing) {
      d.children[0].actor = u;
      d.children[0].amount = half + paid;
    } else if (!u) {
      child(0, 0, 0, 0);
    }
    if (facing || u) {
      d.children[base - 1].actor = 2;
      d.children[base - 1].amount = half + owed;
    }
    for (U32 i = 0; i < totals.size(); ++i)
      child(i + base, owed, totals[i], facing ? depth + 1 : 0);
    return 1 + d.actions + below;
  }
};

void strings(const vector<string>& values) {
  std::cout << '[';
  for (size_t i = 0; i < values.size(); ++i) std::cout << (i ? ",\"" : "\"") << values[i] << '"';
  std::cout << ']';
}

void render(const Tree& tree, const vector<Hand> (&hands)[2]) {
  const auto& out = tree.job.answer;
  const F h = tree.half;
  const U32 mask = U32(out[3]);
  std::cout << std::setprecision(17)
            << "{\"iterations\":" << out[0] << ",\"policyIteration\":" << (mask & 0xfffff)
            << ",\"ev\":[" << h + out[4] << ',' << h - out[4]
            << "],\"floorEV\":[" << h - out[2] << ',' << h - out[1]
            << "],\"exploitability\":" << (out[1] + out[2]) / 2 << ",\"hands\":[";
  for (U32 u = 0; u < 2; ++u) {
    std::cout << (u ? ",[" : "[");
    for (auto& c : hands[u])
      std::cout << (c.index ? ",[" : "[") << c.a << ',' << c.b << ']';
    std::cout << ']';
  }
  std::cout << "],\"decisions\":[";
  size_t cursor = 5;
#ifdef RIFFLE_FAST_FORMAT
  vector<char> buffer;
#endif
  for (size_t i = 0; i < tree.job.decisions.size(); ++i) {
    const auto& d = *tree.job.decisions[i];
    std::cout << (i ? ",{" : "{") << "\"line\":";
    strings(tree.paths[i]);
    std::cout << ",\"player\":" << d.actor << ",\"actions\":";
    strings(tree.labels[i]);
    std::cout << ",\"rows\":[";
#ifdef RIFFLE_FAST_FORMAT
    // Numeric JSON rows dominate transfer cost. Write each node in one
    // operation using the shortest decimal that round-trips to the same F.
    buffer.resize(hands[d.actor].size() * (3 + d.actions * 32));
    char* start = buffer.data();
    char* end = start + buffer.size();
    for (auto& c : hands[d.actor]) {
      if (c.index) *start++ = ',';
      *start++ = '[';
      for (U32 j = 0; j < d.actions; ++j) {
        if (j) *start++ = ',';
        auto converted = std::to_chars(start, end, out[cursor++]);
        require(converted.ec == std::errc{}, "Policy conversion failed");
        start = converted.ptr;
      }
      *start++ = ']';
    }
    std::cout.write(buffer.data(), start - buffer.data());
#else
    for (auto& c : hands[d.actor]) {
      std::cout << (c.index ? ",[" : "[");
      for (U32 j = 0; j < d.actions; ++j) std::cout << (j ? "," : "") << out[cursor++];
      std::cout << ']';
    }
#endif
    std::cout << "]}";
  }
  std::cout << "]}\n";
}
// In one alternating update the opponent strategy stays fixed. Compute
// reaches once in pre-order, evaluate several terminal branches in parallel,
// and update in reverse order. Each lane keeps exactly the scalar hand order.
struct Sweep {
#ifdef __AVX__
  static constexpr U32 lanes = 4;
#else
  static constexpr U32 lanes = 2;
#endif
  using Batch = F __attribute__((vector_size(lanes * sizeof(F))));
  struct Terminal {
    const F* reach;
    F* dest;
    F amount;
  };
  struct Decision {
    Node* d;
    const F* own;
    F* dest;
    F* values;
  };
  struct Reach {
    const F* src;
    const F* policy;
    F* dest;
    U32 width;
  };
  vector<Reach> reaches;
  U32 player;
  vector<F> scratchSpace;
  vector<Decision> order;
  vector<Terminal> folds, showdowns;

  void plan(Node* d, const F* own, const F* opp, F* dest, F*& cursor) {
    const U32 a = d->actions;
    if (!a) {
      auto& leaves = d->actor == 2 ? showdowns : folds;
      leaves.push_back({opp, dest, d->actor == player ? -d->amount : d->amount});
      return;
    }
    const U32 m = seats[d->actor].width, n = seats[player].width;
    // First alternating pass starts with zero regrets for both seats.
    if (player == 0) std::fill_n(d->forecast, m * a, 1.0 / a);
    F* next = cursor;
    F* values = cursor + m * a;
    cursor += (m + n) * a;
    order.push_back({d, own, dest, values});
    for (U32 j = 0; j < a; ++j) {
      F* reach = next + j * m;
      if (d->actor != player || d->children[j].actions)
        reaches.push_back({d->actor == player ? own : opp, d->forecast + j * m, reach, m});
      plan(d->children + j, d->actor == player ? reach : own, d->actor == player ? opp : reach,
           values + j * n, cursor);
    }
  }

  void prepare(U32 u, size_t actions) {
    player = u;
    scratchSpace.resize((actions * 2 + 1) * width);
    F* cursor = scratchSpace.data() + width;
    plan(root, seats[u].weights, seats[1 - u].weights, scratchSpace.data(), cursor);
  }

  template <bool Show>
  void terminals(vector<Terminal>& leaves) {
    const Seat& hero = seats[player];
    const Seat& villain = seats[1 - player];
    size_t start = 0;
    for (; start + lanes <= leaves.size(); start += lanes) {
      Terminal* t = leaves.data() + start;
      const auto gather = [t](U32 i) {
        Batch x;
        for (U32 l = 0; l < lanes; ++l) x[l] = t[l].reach[i];
        return x;
      };
      Batch amount;
      for (U32 l = 0; l < lanes; ++l) amount[l] = t[l].amount;
      Batch blocked[52]{}, total{}, weaker[128];
      if (!Show) {
        for (U32 i = 0; i < villain.count; ++i) {
          const U32 j = villain.rows[i].originalToSorted;
          const Combo& o = villain.rows[j];
          Batch w = gather(j);
          total += w;
          blocked[o.a] += w;
          blocked[o.b] += w;
        }
        for (U32 k = 0; k < hero.count; ++k) {
          const Combo& h = hero.rows[k];
          Batch x = total - blocked[h.a] - blocked[h.b];
          if (h.twin != 65535) x += gather(h.twin);
          x *= amount;
          for (U32 l = 0; l < lanes; ++l) t[l].dest[k] = x[l];
        }
        continue;
      }
      U32 j = 0;
      for (U32 k = 0; k < hero.count; ++k) {
        const Combo& h = hero.rows[k];
        while (j < h.weakerEnd) {
          const Combo& o = villain.rows[j];
          Batch w = gather(j++);
          total += w;
          blocked[o.a] += w;
          blocked[o.b] += w;
        }
        weaker[k] = total - blocked[h.a] - blocked[h.b];
      }
      __builtin_memset(blocked, 0, sizeof(blocked));
      total = Batch{};
      j = villain.count;
      for (U32 k = hero.count; k-- > 0;) {
        const Combo& h = hero.rows[k];
        while (j > h.strongerStart) {
          const Combo& o = villain.rows[--j];
          Batch w = gather(j);
          total += w;
          blocked[o.a] += w;
          blocked[o.b] += w;
        }
        Batch x = (weaker[k] - (total - blocked[h.a] - blocked[h.b])) * amount;
        for (U32 l = 0; l < lanes; ++l) t[l].dest[k] = x[l];
      }
    }
    for (; start < leaves.size(); ++start) {
      auto& t = leaves[start];
      if (Show)
        showdown(player, t.reach, t.dest, t.amount);
      else
        compatible(player, t.reach, t.dest, t.amount);
    }
  }

  // Reach and value vectors are padded to two hands, but their boundaries
  // need not be aligned. Complete larger chunks first and leave no overread.
  template <class B>
  static inline B get(const F* src) {
    B x;
    __builtin_memcpy(&x, src, sizeof(B));
    return x;
  }
  template <class B>
  static inline void put(F* dest, B x) {
    __builtin_memcpy(dest, &x, sizeof(B));
  }
  template <class Op>
  static inline void hands(U32 n, Op op) {
    U32 k = 0;
#ifdef __AVX512F__
    using Wide = F __attribute__((vector_size(64)));
    for (; k + 8 <= n; k += 8) op(k, Wide{});
#endif
#ifdef __AVX__
    for (; k + lanes <= n; k += lanes) op(k, Batch{});
#endif
    for (; k < n; k += 2) op(k, V{});
  }

  // Keep the normalized prediction in forecast between half-steps. Policy
  // remains available to the shared checkpoint evaluator, which overwrites it
  // with the selected average. Thus no checkpoint needs to restore training rows.
  template <U32 A>
  static void update(const Decision& f, U32 n) {
    auto& d = *f.d;
    const U32 a = A ? A : d.actions;
    hands(n, [&](U32 k, auto zero) {
      using B = decltype(zero);
      B forecasts[A ? A : 1], total{};
      B x = get<B>(f.values + k) * get<B>(d.forecast + k);
      for (U32 j = 1; j < a; ++j) {
        const U32 i = k + j * n;
        x += get<B>(f.values + i) * get<B>(d.forecast + i);
      }
      put(f.dest + k, x);
      for (U32 j = 0; j < a; ++j) {
        const U32 i = k + j * n;
        const B change = get<B>(f.values + i) - x;
        const B raw = get<B>(d.regret + i) + change;
        const B r = raw * (raw > zero ? zero + lastPositive : zero + negativeFactor);
        put(d.regret + i, r);
        const B sum = get<B>(d.sums + i) + get<B>(f.own + k) * get<B>(d.forecast + i);
        put(d.sums + i, sum * averageDiscount);
        put(d.recent + i, get<B>(d.recent + i) * recentDiscount +
                              sum * (recentDiscount - averageDiscount));
        const B pred = r + change * prediction;
        const B p = pred > zero ? pred : zero;
        if constexpr (A)
          forecasts[j] = p;
        else
          put(d.forecast + i, p);
        total += p;
      }
      for (U32 j = 0; j < a; ++j) {
        const U32 i = k + j * n;
        const B p = A ? forecasts[j] : get<B>(d.forecast + i);
        put(d.forecast + i, total > zero ? p / total : zero + (1.0 / a));
      }
    });
  }

  void run() {
    const U32 n = seats[player].width;
    for (const auto& r : reaches) {
      hands(r.width, [&](U32 k, auto zero) {
        using B = decltype(zero);
        put(r.dest + k, get<B>(r.src + k) * get<B>(r.policy + k));
      });
    }
    terminals<false>(folds);
    terminals<true>(showdowns);
    for (auto it = order.rbegin(); it != order.rend(); ++it) {
      const auto& f = *it;
      Node& d = *f.d;
      if (d.actor != player) {
        hands(n, [&](U32 k, auto zero) {
          using B = decltype(zero);
          B x = get<B>(f.values + k);
          for (U32 i = k + n; i < n * d.actions; i += n) x += get<B>(f.values + i);
          put(f.dest + k, x);
        });
      } else if (d.actions == 2) {
        update<2>(f, n);
      } else if (d.actions == 3) {
        update<3>(f, n);
      } else if (d.actions == 4) {
        update<4>(f, n);
      } else {
        update<0>(f, n);
      }
    }
  }
};

struct FreshStep {
  Sweep sweep[2];
  size_t actions;
  void operator()(F average, F recent, F pos, U32 mode, F hint, F negative) {
    if (mode != 5 || width > 128 || actions * width > 16384) {
      step(average, recent, pos, mode, hint, negative);
      return;
    }
    averageDiscount = average;
    recentDiscount = recent;
    prediction = hint;
    negativeFactor = negative;
    lastPositive = pos;
    for (U32 u = 0; u < 2; ++u) {
      if (sweep[u].order.empty()) sweep[u].prepare(u, actions);
      sweep[u].run();
    }
    refresh = false;
  }
};

}  // namespace fresh

int runFresh(int argc, char** argv) {
  using namespace fresh;
  require((argc == 11 || argc == 12) && string(argv[1]) == "--fresh",
          "Usage: solve --fresh 'board' oop ip pot stack oopBets ipBets raises cap [iterations]");
  const Board board(argv[2]);
  vector<Hand> hands[2] = {parseRange(argv[3], board), parseRange(argv[4], board)};
  const F pot = count(argv[5], 1000000000), stack = count(argv[6], 1000000000);
  require(pot > 0 && stack > 0, "Positive integer pot and stack required");
  const U32 iterations = argc == 12 ? count(argv[11], 1000000) : 512;
  require(iterations >= 2, "At least two updates required");
  bool compatibleDeal = false;
  for (const auto& h : hands[0]) {
    for (const auto& o : hands[1]) {
      if (h.a != o.a && h.a != o.b && h.b != o.a && h.b != o.b) {
        compatibleDeal = true;
        break;
      }
    }
    if (compatibleDeal) break;
  }
  require(compatibleDeal, "No compatible pair of positive-weight hands");
  Job job;
  for (U32 u = 0; u < 2; ++u) {
    job.ranges[u].hands = hands[u];
    job.ranges[u].sortHands();
  }
  for (U32 u = 0; u < 2; ++u) job.ranges[u].prepare(job.ranges[1 - u]);
  Tree tree{job, pot / 2, stack, {menu(argv[7]), menu(argv[8])}, menu(argv[9]), count(argv[10], 32)};
  vector<string> path;
  job.temporary = (1 + tree.add(job.first, 0, 0, 0, 0, path)) *
                  std::max(job.ranges[0].weights.size(), job.ranges[1].weights.size());
  require(5 * job.cells + job.temporary <= (1u << 25), "Native scratch exceeds 256 MiB");
  Config cfg{25, false, 5, 0, -1, {}};
  cfg.schedule.reserve(iterations);
  for (U32 i = 1; i <= iterations; ++i) {
#ifdef RIFFLE_FIXED_SCHEDULE
    if (i <= sizeof(discounts) / sizeof(discounts[0])) {
      const auto& d = discounts[i - 1];
      cfg.schedule.push_back({d[0], d[1], d[2]});
      continue;
    }
#endif
    const F x = F(i) / (i + 1), factor = std::pow(F(i), 1.5);
    cfg.schedule.push_back({std::pow(x, 7), std::pow(x, 6), factor / (factor + 1)});
  }
  job.run(cfg, FreshStep{{}, tree.nodes - 1});
  render(tree, hands);
  return std::cout ? 0 : 1;
}
