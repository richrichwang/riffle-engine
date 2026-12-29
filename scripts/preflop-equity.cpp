// Riffle heads-up all-in equities. Generates the checked-in table without input data.
// Build and run from the repository root as documented in research/solver/preflop.md.
#include <algorithm>
#include <array>
#include <cassert>
#include <cstdint>
#include <iostream>
#include <map>
#include <string>
#include <vector>

using std::array;
using std::vector;
using Counts = array<int, 13>;
using Score = uint32_t;
constexpr int boards = 1712304; // binomial(48,5)
constexpr int choose[5][6] = {{1}, {1,1}, {1,2,1}, {1,3,3,1}, {1,4,6,4,1}};
constexpr int category = 1 << 20;

int straight(int bits) {
    for (int r = 12; r >= 4; --r)
        if (((bits >> (r-4)) & 31) == 31) return r;
    return (bits & 0x100f) == 0x100f ? 3 : -1;
}

Score kickers(int bits, int n) {
    Score s = 0;
    for (int r = 12; r >= 0 && n; --r)
        if (bits & (1 << r)) { s = 16 * s + r; --n; }
    return s;
}

// Rank-based score with all flushes temporarily disabled.
Score rank_score(const Counts& c) {
    int mask = 0, pairs = 0, trips = -1;
    for (int r = 12; r >= 0; --r) {
        if (c[r]) mask |= 1 << r;
        if (c[r] >= 2) pairs |= 1 << r;
        if (c[r] >= 3 && trips < 0) trips = r;
    }
    if (trips >= 0) {
        // A quad can coexist with higher trips.
        for (int r = 12; r >= 0; --r)
            if (c[r] == 4) return 7 * category + 16 * r + kickers(mask ^ (1 << r), 1);
        if (int other = pairs ^ (1 << trips))
            return 6 * category + 16 * trips + kickers(other, 1);
    }
    if (int r = straight(mask); r >= 0) return 4 * category + r;
    if (trips >= 0) return 3 * category + 256 * trips + kickers(mask ^ (1 << trips), 2);
    if (__builtin_popcount(pairs) >= 2) {
        int top = kickers(pairs, 2);
        return 2 * category + 16 * top + kickers(mask ^ (1 << (top >> 4)) ^ (1 << (top & 15)), 1);
    }
    if (pairs) return category + 4096 * kickers(pairs, 1) + kickers(mask ^ pairs, 3);
    return kickers(mask, 5);
}

Score flush[8192];

struct Hand {
    int a, b;
    vector<array<int, 2>> combos;
    vector<Score> score;

    Hand(int a, int b, bool suited): a(a), b(b) {
        for (int x = 0; x < 4; ++x)
            for (int y = 0; y < 4; ++y)
                if (a == b ? x < y : suited == (x == y))
                    combos.push_back({4*a+x, 4*b+y});
    }
};

struct Board { array<int, 5> ranks{}, copies{}; int n = 0; };
vector<Board> ranks;
struct Correction { int index, suited, x, y; };
vector<Correction> extra[6];

void prepare() {
    for (int mask = 0; mask < 8192; ++mask)
        if (__builtin_popcount(mask) >= 5)
            flush[mask] = straight(mask) >= 0 ? 8 * category + straight(mask)
                                               : 5 * category + kickers(mask, 5);

    // Each board rank multiset occurs once. Also list every subset of distinct
    // ranks which could belong to the one possible suit with 3+ board cards.
    for (int a = 0; a < 13; ++a)
    for (int b = a; b < 13; ++b)
    for (int c = b; c < 13; ++c)
    for (int d = c; d < 13; ++d)
    for (int e = d; e < 13; ++e) {
        if (a == e) continue;
        Board board;
        for (int r : {a,b,c,d,e}) {
            if (!board.n || board.ranks[board.n-1] != r) board.ranks[board.n++] = r;
            ++board.copies[board.n-1];
        }
        for (int subset = 0; subset < (1 << board.n); ++subset) {
            int size = __builtin_popcount(subset);
            if (size < 3) continue;
            Correction item{int(ranks.size()), 0, 13, 13};
            for (int r = 0; r < board.n; ++r) {
                int includes = (subset >> r) & 1;
                if (includes) item.suited |= 1 << board.ranks[r];
                for (int k = includes; k < board.copies[r]; ++k)
                    (item.x == 13 ? item.x : item.y) = board.ranks[r];
            }
            extra[size].push_back(item);
        }
        ranks.push_back(board);
    }
    assert(ranks.size() == 6175);
}

int points(Score x, Score y) { return int(x > y) * 2 + int(x == y); }

// Twice the wins plus the ties. Enumerating suit assignments only for private
// hands leaves at most nine distinct pairs of private rank masks in clubs.
int64_t matchup(const Hand& a, const Hand& b) {
    Counts remaining{};
    remaining.fill(4);
    for (int r : {a.a,a.b,b.a,b.b}) --remaining[r];
    std::map<array<int,2>,int> profiles;
    int deals = 0;
    for (auto x : a.combos)
        for (auto y : b.combos) {
            if (x[0]==y[0] || x[0]==y[1] || x[1]==y[0] || x[1]==y[1]) continue;
            auto clubs = [](auto h) {
                int mask = 0;
                for (int card : h) if (card%4 == 0) mask |= 1 << (card/4);
                return mask;
            };
            ++profiles[{clubs(x),clubs(y)}];
            ++deals;
        }

    int64_t total = 0;
    int nboards = 0;
    for (size_t i = 0; i < ranks.size(); ++i) {
        const auto& r = ranks[i];
        int ways = 1;
        for (int j = 0; j < r.n; ++j) ways *= choose[remaining[r.ranks[j]]][r.copies[j]];
        nboards += ways;
        total += ways * points(a.score[i], b.score[i]);
    }
    assert(nboards == boards);
    total *= deals;

    // Replace rank-only results on flush boards. The four choices of suit
    // have equal aggregate counts by symmetry and disjoint board sets.
    for (auto [masks, count] : profiles) {
        auto [u,v] = masks;
        int blocked = u | v;
        array<int,14> off;
        for (int i = 0; i < 13; ++i) off[i] = remaining[i] - 1 + ((blocked >> i) & 1);
        off[13] = 1;
        int need = 5 - std::max(__builtin_popcount(u),__builtin_popcount(v));
        int delta = 0;
        for (int size = need; size <= 5; ++size)
            for (const auto& f : extra[size]) {
                if (f.suited & blocked) continue;
                int ways = f.x == f.y && f.x != 13 ? choose[off[f.x]][2] : off[f.x] * off[f.y];
                Score x = a.score[f.index], y = b.score[f.index];
                Score fx = std::max(x, flush[f.suited | u]), fy = std::max(y, flush[f.suited | v]);
                delta += ways * (points(fx,fy) - points(x,y));
            }
        total += int64_t(4) * count * delta;
    }
    assert(0 < total && total < int64_t(deals) * 2 * boards);
    return total;
}

int main() {
    prepare();
    vector<Hand> hands;
    for (int i = 12; i >= 0; --i)
        for (int j = 12; j >= 0; --j)
            hands.emplace_back(std::max(i,j), std::min(i,j), i > j);

    for (auto& hand : hands) {
        for (const auto& r : ranks) {
            Counts c{};
            for (int k = 0; k < r.n; ++k) c[r.ranks[k]] = r.copies[k];
            ++c[hand.a]; ++c[hand.b];
            hand.score.push_back(rank_score(c));
        }
    }
    int answers[169][169]{};
    #pragma omp parallel for schedule(dynamic)
    for (int i = 1; i < 169; ++i)
        for (int j = 0; j < i; ++j) answers[i][j] = matchup(hands[i], hands[j]);

    std::cout << "// Generated by scripts/preflop-equity.cpp. Lower triangle, twice wins plus ties.\n"
              << "// prettier-ignore\nexport const preflopPoints = new Uint32Array([\n";
    int k = 0;
    for (int i = 1; i < 169; ++i)
        for (int j = 0; j < i; ++j)
            std::cout << answers[i][j] << ',' << (++k%10 ? "" : "\n");
    std::cout << "\n]);\n";
}
