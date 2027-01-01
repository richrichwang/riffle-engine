// peers2-texas: TexasSolver behind the request layout of scripts/peers2/pfs-adapter.
// See research/solver/peers2.md. This file is this repository's own code; TexasSolver is
// linked from its checkout (see CMakeLists.txt) and none of it is copied here.
//
//   peers2-texas RESOURCES [no-isomorphism] [plain] < request
//
// What it does, in order:
//   1. loads TexasSolver's hand-rank dictionary (RESOURCES/compairer/card5_dic_sorted.txt);
//   2. loads the tree file with TexasSolver's own loader, builds both ranges hand by hand
//      from the request and constructs its solver: discounted CFR, no warm-up, no Monte
//      Carlo, suit isomorphism when both ranges treat the suits alike (what its console
//      does), the requested number of threads;
//   3. trains for exactly `iterations` updates with one report at the end, and reads that
//      report, and the report TexasSolver prints before the first update, from its output;
//   4. on request lists the loaded tree in the text of scripts/peers2-tree.mjs, checking
//      every payoff against the chips of the path that leads to it;
//   5. on request writes the average strategy at every decision of every runout, taken from
//      TexasSolver's own strategy dump.
//
// TexasSolver has no clock stop and prints no value for its own strategy. Its report is the
// best-response value of each seat, net of half the pot, so this prints
//   floorEV[seat] = pot / 2 - (best response of the other seat), exploitability = their mean.
// Times: `load` is step 1 and is outside the clock (it is the same 2.6 million lines for
// every tree); `setup` is step 2; `clock` is setup plus the "time used" TexasSolver prints
// for its updates. The two best-response passes are outside the clock, as scoring is for
// the other solvers.
//
// With a ninth number in the request, `checkEvery`, TexasSolver reports every that many
// updates, as its users run it (`set_print_interval 10` in its sample input), and with a
// tenth, `target` in chips, it stops at the first report at or below it (its `set_accuracy`).
// Its "time used" then includes the best-response passes of the earlier reports. Every line
// it prints is stamped as it is written, so each pass can be timed and taken out again:
// `trajectory` lists [updates, clock without the passes, clock with them, floor of seat 0,
// floor of seat 1, exploitability] per report, and `clock` leaves the passes out.
//
// `no-isomorphism` turns the suit isomorphism off: on some boards it changes TexasSolver's
// own figures (research/solver/peers2.md), and the audit then accepts the tree only without.
// `plain` expects payoffs without the runout-weight correction of scripts/peers2-texas.mjs.
#include <array>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iostream>
#include <map>
#include <memory>
#include <sstream>
#include <string>
#include <vector>

#include "Card.h"
#include "Deck.h"
#include "GameTree.h"
#include "compairer/Dic5Compairer.h"
#include "nodes/ActionNode.h"
#include "nodes/ChanceNode.h"
#include "nodes/ShowdownNode.h"
#include "nodes/TerminalNode.h"
#include "ranges/PrivateCards.h"
#include "solver/PCfrSolver.h"

using Clock = std::chrono::steady_clock;
using Node = std::shared_ptr<GameTreeNode>;

[[noreturn]] static void fail(const std::string& why) {
    std::fprintf(stderr, "peers2-texas: %s\n", why.c_str());
    std::exit(1);
}

static double ms(Clock::time_point from, Clock::time_point to) {
    return std::chrono::duration<double, std::milli>(to - from).count();
}

static std::vector<std::string> split(const std::string& text, char at) {
    std::vector<std::string> out;
    std::string part;
    std::istringstream in(text);
    while (std::getline(in, part, at))
        if (!part.empty()) out.push_back(part);
    return out;
}

static std::string join(const std::vector<std::string>& parts, const char* with) {
    std::string out;
    for (size_t i = 0; i < parts.size(); i++) out += (i ? with : "") + parts[i];
    return out;
}

static bool isCard(const std::string& t) {
    return t.size() == 2 && std::strchr("23456789TJQKA", t[0]) && std::strchr("cdhs", t[1]);
}

// Riffle's card number, as the export file writes it: rank * 4 + suit, suits c d h s.
static int cardByte(const std::string& t) {
    return int(std::strchr("23456789TJQKA", t[0]) - "23456789TJQKA") * 4 + int(std::strchr("cdhs", t[1]) - "cdhs");
}

struct Request {
    std::vector<std::string> board;
    double pot = 0, stack = 0;
    int iterations = 0, threads = 1, checkEvery = 0;
    double target = 0;
    bool wantTree = false;
    std::string exportPath, treeFile;
    std::vector<std::pair<std::string, double>> hands[2];  // seat 0 out of position
    std::vector<std::vector<std::string>> states;
};

static Request readRequest() {
    Request r;
    auto next = [](const char* what) {
        std::string line;
        if (!std::getline(std::cin, line)) fail(std::string("request ends before ") + what);
        return line;
    };
    r.board = split(next("board"), ' ');
    auto numbers = split(next("numbers"), ' ');
    if (numbers.size() < 8 || numbers.size() > 10) fail("expected: pot stack iterations budgetMs threads compress tree hold [checkEvery [target]]");
    r.pot = std::stod(numbers[0]);
    r.stack = std::stod(numbers[1]);
    r.iterations = std::stoi(numbers[2]);
    if (std::stod(numbers[3]) != 0) fail("TexasSolver cannot stop on a clock; ask for an update count");
    r.threads = std::stoi(numbers[4]);
    r.wantTree = std::stod(numbers[6]) != 0;
    if (numbers.size() > 8) r.checkEvery = std::stoi(numbers[8]);
    if (numbers.size() > 9) r.target = std::stod(numbers[9]);
    r.exportPath = next("export path");
    next("oop range");
    next("ip range");
    r.treeFile = next("tree file");
    for (auto& seat : r.hands) {
        int count = std::stoi(next("hand count"));
        for (int i = 0; i < count; i++) {
            auto row = split(next("hand"), ' ');
            if (row.size() != 2 || row[0].size() != 4) fail("bad hand row");
            seat.push_back({row[0], std::stod(row[1])});
        }
    }
    int lines = std::stoi(next("line count"));
    for (int i = 0; i < lines; i++) next("line");
    int states = std::stoi(next("state count"));
    for (int i = 0; i < states; i++) r.states.push_back(split(next("state"), ','));
    return r;
}

// One step along a path: the label Riffle gives each action of a decision, and the chips after it.
struct Step {
    std::vector<std::string> labels;
    std::vector<std::array<long, 2>> after;
    std::vector<int> kind;      // 0 fold, 1 check, 2 call, 3 bet, 4 raise
    std::vector<long> amount;   // chips put in on this street after a bet or raise
};

static Step stepsOf(ActionNode& node, long base, const std::array<long, 2>& chips) {
    Step s;
    int seat = 1 - node.getPlayer();
    for (GameActions& action : node.getActions()) {
        auto next = chips;
        long amount = 0;
        switch (action.getAction()) {
            case GameTreeNode::FOLD: s.labels.push_back("fold"); s.kind.push_back(0); break;
            case GameTreeNode::CHECK:
                if (chips[0] != chips[1]) fail("a check facing a bet");
                s.labels.push_back("check"); s.kind.push_back(1); break;
            case GameTreeNode::CALL:
                next[seat] = next[1 - seat];
                s.labels.push_back("call"); s.kind.push_back(2); break;
            case GameTreeNode::BET:
            case GameTreeNode::RAISE: {
                bool bet = action.getAction() == GameTreeNode::BET;
                next[seat] += std::lround(action.getAmount());
                amount = next[seat] - base;
                s.labels.push_back((bet ? "bet " : "raise to ") + std::to_string(amount));
                s.kind.push_back(bet ? 3 : 4);
                break;
            }
            default: fail("unexpected action in the tree");
        }
        s.after.push_back(next);
        s.amount.push_back(amount);
    }
    return s;
}

struct Lister {
    double half;
    bool compensated;
    std::vector<std::string> out;
    long decisions = 0, ends = 0;

    static bool same(double a, double b) { return std::fabs(a - b) <= 1e-9 * std::max(1.0, std::fabs(b)); }
    double factor(int cards) const { return compensated ? double(50 - cards) / double(48 - cards) : 1.0; }
    static std::string chipsText(const std::array<long, 2>& c) { return std::to_string(c[0]) + " " + std::to_string(c[1]); }

    void showdown(const Node& node, const std::array<long, 2>& chips, double scale, const std::vector<std::string>& path) {
        auto end = std::dynamic_pointer_cast<ShowdownNode>(node);
        if (chips[0] != chips[1]) fail("showdown with unequal chips at " + join(path, ","));
        // Row of the winner; each row is [in position, out of position].
        auto inPosition = end->get_payoffs(ShowdownNode::NOTTIE, 0);
        auto outOfPosition = end->get_payoffs(ShowdownNode::NOTTIE, 1);
        auto tie = end->get_payoffs(ShowdownNode::TIE, -1);
        double oop = (half + chips[0]) * scale, ip = (half + chips[1]) * scale;
        if (!same(inPosition[0], oop) || !same(inPosition[1], -oop) || !same(outOfPosition[0], -ip) || !same(outOfPosition[1], ip) || tie[0] != 0 || tie[1] != 0)
            fail("showdown payoffs differ at " + join(path, ","));
        out.push_back(join(path, ",") + "|showdown|" + chipsText(chips));
        ends++;
    }

    void walk(const Node& node, long base, const std::array<long, 2>& chips, std::vector<std::string>& path, double scale, int cards) {
        if (node->getType() != GameTreeNode::ACTION) fail("expected a decision at " + join(path, ","));
        auto decision = std::dynamic_pointer_cast<ActionNode>(node);
        if (GameTreeNode::gameRound2int(node->getRound()) != cards - 2) fail("wrong street at " + join(path, ","));
        int seat = 1 - decision->getPlayer();
        Step step = stepsOf(*decision, base, chips);
        out.push_back(join(path, ",") + "|" + std::to_string(seat) + "|" + join(step.labels, ",") + "|" + chipsText(chips));
        decisions++;
        for (size_t i = 0; i < step.labels.size(); i++) {
            Node child = decision->getChildrens()[i];
            path.push_back(step.labels[i]);
            if (step.kind[i] == 0) {
                if (child->getType() != GameTreeNode::TERMINAL) fail("a fold that does not end the hand");
                auto payoff = std::dynamic_pointer_cast<TerminalNode>(child)->get_payoffs();
                double loss = (half + chips[seat]) * scale;
                // [in position, out of position]
                if (!same(payoff[1 - seat], -loss) || !same(payoff[seat], loss)) fail("fold payoffs differ at " + join(path, ","));
                out.push_back(join(path, ",") + "|fold " + std::to_string(seat) + "|" + chipsText(chips));
                ends++;
            } else if (child->getType() == GameTreeNode::ACTION) {
                walk(child, base, step.after[i], path, scale, cards);
            } else if (child->getType() == GameTreeNode::SHOWDOWN) {
                if (cards != 5) fail("showdown before the river at " + join(path, ","));
                showdown(child, step.after[i], scale, path);
            } else if (child->getType() == GameTreeNode::CHANCE) {
                double inner = scale;
                int dealt = cards;
                Node below = child;
                while (below->getType() == GameTreeNode::CHANCE) {
                    if (dealt >= 5 || GameTreeNode::gameRound2int(below->getRound()) != dealt - 1) fail("wrong street of a dealt card at " + join(path, ","));
                    inner *= factor(dealt);
                    dealt++;
                    below = std::dynamic_pointer_cast<ChanceNode>(below)->getChildren();
                }
                if (below->getType() == GameTreeNode::SHOWDOWN) {
                    // All in before the river: every remaining card is dealt, then the hands are shown.
                    if (dealt != 5) fail("a runout that stops before the river at " + join(path, ","));
                    showdown(below, step.after[i], inner, path);
                } else {
                    if (dealt != cards + 1) fail("two cards dealt before a decision at " + join(path, ","));
                    path.push_back("/");
                    walk(below, step.after[i][0], step.after[i], path, inner, dealt);
                    path.pop_back();
                }
            } else {
                fail("unexpected end at " + join(path, ","));
            }
            path.pop_back();
        }
    }
};

static std::string jsonList(const std::vector<std::string>& items) {
    std::string out = "[";
    for (size_t i = 0; i < items.size(); i++) out += (i ? ",\"" : "\"") + items[i] + "\"";
    return out + "]";
}

static std::string number(double x) {
    char text[64];
    std::snprintf(text, sizeof text, "%.9g", x);
    return text;
}

static long peakKiB() {
    std::ifstream status("/proc/self/status");
    std::string line;
    while (std::getline(status, line))
        if (line.rfind("VmHWM:", 0) == 0) return std::stol(line.substr(6));
    return 0;
}

struct Report {
    double best[2] = {NAN, NAN};  // best response of [in position, out of position], net of half the pot
    double used = NAN;            // the "time used" printed with it, ms
    double pass = 0;              // how long its best-response pass took, ms
    bool complete() const { return !std::isnan(best[0]) && !std::isnan(best[1]); }
};

// Everything TexasSolver prints, line by line, with the time each line was finished.
struct Stamped : std::streambuf {
    Clock::time_point origin = Clock::now();
    std::vector<std::pair<double, std::string>> lines;
    std::string current;
    int_type overflow(int_type c) override {
        if (traits_type::eq_int_type(c, traits_type::eof())) return traits_type::not_eof(c);
        if (c == '\n') {
            lines.push_back({ms(origin, Clock::now()), current});
            current.clear();
        } else {
            current.push_back(char(c));
        }
        return c;
    }
    std::streamsize xsputn(const char* text, std::streamsize n) override {
        for (std::streamsize i = 0; i < n; i++) overflow(traits_type::to_int_type(text[i]));
        return n;
    }
};

int main(int argc, char** argv) {
    if (argc < 2) fail("usage: peers2-texas RESOURCES [no-isomorphism] [plain] < request");
    bool compensated = true, isomorphism = true;
    for (int i = 2; i < argc; i++) {
        if (std::string(argv[i]) == "plain") compensated = false;
        else if (std::string(argv[i]) == "no-isomorphism") isomorphism = false;
        else fail(std::string("unknown option ") + argv[i]);
    }
    Request r = readRequest();
    if (r.iterations < 2) fail("at least two updates (TexasSolver reports at multiples of an interval)");
    // It reports after update 1 + a multiple of its interval. One report at the end unless checks are asked for.
    int interval = r.checkEvery > 0 ? r.checkEvery : r.iterations - 1;
    if ((r.iterations - 1) % interval != 0) fail("the update count must be 1 + a multiple of checkEvery");
    int first = int(r.board.size());
    if (first != 3 && first != 4) fail("flop and turn trees only");

    // Everything TexasSolver prints goes here; the last line of real output is ours.
    Stamped said;
    std::streambuf* console = std::cout.rdbuf(&said);

    auto t0 = Clock::now();
    std::vector<std::string> ranks = split("2,3,4,5,6,7,8,9,T,J,Q,K,A", ','), suits = split("c,d,h,s", ',');
    Deck deck(ranks, suits);
    auto compairer = std::make_shared<Dic5Compairer>(std::string(argv[1]) + "/compairer/card5_dic_sorted.txt", 2598961);
    auto t1 = Clock::now();

    auto tree = std::make_shared<GameTree>(r.treeFile, deck);
    std::vector<int> board;
    for (auto& card : r.board) board.push_back(Card::strCard2int(card));
    // TexasSolver's player 0 is in position.
    std::vector<PrivateCards> range[2];
    for (int seat = 0; seat < 2; seat++)
        for (auto& [name, weight] : r.hands[seat])
            range[1 - seat].push_back(PrivateCards(Card::strCard2int(name.substr(0, 2)), Card::strCard2int(name.substr(2, 2)), float(weight)));
    // Suit isomorphism is only sound when a range gives every suit pattern of a hand class the same weight.
    bool alike = true;
    uint64_t boardBits = Card::boardInts2long(board);
    for (auto& seat : range) {
        std::map<int, float> held;
        for (auto& hand : seat) held[hand.hashCode()] = hand.weight;
        std::map<int, float> ofClass;
        for (int a = 0; a < 52; a++)
            for (int b = 0; b < a; b++) {
                if ((Card::boardInt2long(a) | Card::boardInt2long(b)) & boardBits) continue;
                auto found = held.find(a * 52 + b);
                float weight = found == held.end() ? 0.0f : found->second;
                int key = ((a / 4) * 13 + b / 4) * 2 + (a % 4 == b % 4);
                auto seen = ofClass.find(key);
                if (seen == ofClass.end()) ofClass[key] = weight;
                else if (seen->second != weight) alike = false;
            }
    }
    if (!isomorphism) alike = false;
    // Its accuracy is in percent of the pot; zero never stops it.
    float accuracy = r.target > 0 ? float(100.0 * r.target / r.pot) : 0.0f;
    PCfrSolver solver(tree, range[0], range[1], board, compairer, deck, r.iterations, false, interval, "",
                      "discounted_cfr", Solver::MonteCarolAlg::NONE, -1, accuracy, alike, r.threads);
    auto t2 = Clock::now();
    solver.train();
    auto t3 = Clock::now();
    std::cout.rdbuf(console);

    // A report: a line of dashes (printed after its clock was read and before its best-response
    // pass), "Iter: N", "player P exploitability X" twice, "time used: S" (after the pass).
    std::map<int, Report> reports;
    int at = -1;
    double dashes = NAN;
    for (auto& [when, line] : said.lines) {
        if (line.rfind("-----", 0) == 0) dashes = when;
        else if (line.rfind("Iter: ", 0) == 0) at = std::stoi(line.substr(6));
        else if (line.rfind("player ", 0) == 0 && line.find(" exploitability ") == 8 && at >= 0) reports[at].best[line[7] - '0'] = std::stod(line.substr(24));
        else if (line.rfind("time used: ", 0) == 0 && at > 0 && !std::isnan(dashes)) {
            reports[at].used = std::stod(line.substr(11)) * 1000;
            reports[at].pass = when - dashes;
        }
    }
    if (!reports.count(0) || !reports[0].complete()) fail("no report before the first update");
    int last = reports.rbegin()->first;
    for (auto& [count, report] : reports)
        if (!report.complete() || (count > 0 && std::isnan(report.used))) fail("an incomplete report at update " + std::to_string(count));
    if (last == 0 || (r.target <= 0 && last != r.iterations) || (r.checkEvery <= 0 && reports.size() != 2))
        fail("no report after update " + std::to_string(r.iterations));
    // "time used" runs from before the first update and is read before the pass of its own
    // report, so it holds the passes of every earlier report. Take those out for the clock.
    double passes = 0, used = NAN, wall = NAN;
    std::string trajectory;
    double halfPot = r.pot / 2;
    for (auto& [count, report] : reports) {
        if (count == 0) continue;
        used = report.used - passes;
        wall = report.used;
        if (!trajectory.empty()) trajectory += ",";
        trajectory += "[" + std::to_string(count) + "," + number(ms(t1, t2) + used) + "," + number(ms(t1, t2) + wall) + "," +
                      number(halfPot - report.best[0]) + "," + number(halfPot - report.best[1]) + "," +
                      number((report.best[0] + report.best[1]) / 2) + "]";
        passes += report.pass;
    }
    bool reached = r.target > 0 && (reports[last].best[0] + reports[last].best[1]) / 2 <= r.target;
    double half = r.pot / 2;
    auto reportText = [&](Report& x) {
        return "\"floorEV\":[" + number(half - x.best[0]) + "," + number(half - x.best[1]) + "],\"exploitability\":" + number((x.best[0] + x.best[1]) / 2);
    };
    double setup = ms(t1, t2);
    std::vector<std::string> out;
    out.push_back("\"iterations\":" + std::to_string(last) + ",\"stop\":\"" + (reached ? "target" : "count") + "\"");
    out.push_back("\"load\":" + number(ms(t0, t1)) + ",\"setup\":" + number(setup) + ",\"clock\":" + number(setup + used) +
                  ",\"elapsed\":" + number(ms(t1, t3)) + ",\"peakKiB\":" + std::to_string(peakKiB()));
    out.push_back(reportText(reports[last]));
    if (r.checkEvery > 0)
        out.push_back("\"checkEvery\":" + std::to_string(r.checkEvery) + ",\"checkMs\":" + number(passes - reports[last].pass) +
                      ",\"wall\":" + number(setup + wall) + ",\"trajectory\":[" + trajectory + "]");
    out.push_back("\"start\":{" + reportText(reports[0]) + "}");
    out.push_back("\"threads\":" + std::to_string(r.threads) + ",\"isomorphism\":" + (alike ? "true" : "false") +
                  ",\"compensated\":" + (compensated ? "true" : "false") + ",\"treeFrom\":\"tree file\"");
    out.push_back("\"hands\":[" + std::to_string(r.hands[0].size()) + "," + std::to_string(r.hands[1].size()) + "]");

    if (r.wantTree) {
        Lister lister{half, compensated};
        std::vector<std::string> path;
        lister.walk(tree->getRoot(), 0, {0, 0}, path, 1.0, first);
        out.push_back("\"tree\":" + jsonList(lister.out));
        // The ranges as the solver was given them, read back from its own hand objects.
        std::string text = "\"ranges\":[";
        for (int seat = 0; seat < 2; seat++) {
            text += seat ? ",{" : "{";
            auto& hands = range[1 - seat];
            for (size_t i = 0; i < hands.size(); i++)
                text += std::string(i ? "," : "") + "\"" + hands[i].toString() + "\":" + number(hands[i].weight);
            text += "}";
        }
        out.push_back(text + "]");
    }

    if (r.exportPath != "-") {
        // TexasSolver's own dump of the average strategy, every street; it undoes the suit isomorphism itself.
        json dump = solver.dumps(false, 3);
        std::ofstream file(r.exportPath, std::ios::binary);
        auto u32 = [&](uint32_t v) { file.write(reinterpret_cast<const char*>(&v), 4); };
        auto i32 = [&](int32_t v) { file.write(reinterpret_cast<const char*>(&v), 4); };
        auto bytes = [&](int a, int b, int c, int d) { char v[4] = {char(a), char(b), char(c), char(d)}; file.write(v, 4); };
        file.write("PFS1", 4);
        std::vector<std::string> keys[2];
        for (int seat = 0; seat < 2; seat++) {
            u32(uint32_t(r.hands[seat].size()));
            for (auto& [name, weight] : r.hands[seat]) {
                char pair[2] = {char(cardByte(name.substr(0, 2))), char(cardByte(name.substr(2, 2)))};
                file.write(pair, 2);
                keys[seat].push_back(PrivateCards(Card::strCard2int(name.substr(0, 2)), Card::strCard2int(name.substr(2, 2)), 1).toString());
            }
        }
        u32(uint32_t(r.states.size()));
        long rows = 0;
        std::vector<float> block;
        for (auto& state : r.states) {
            const json* at = &dump;
            Node node = tree->getRoot();
            std::array<long, 2> chips = {0, 0};
            long base = 0;
            int cards = first;
            for (auto& token : state) {
                if (isCard(token)) {
                    if (node->getType() != GameTreeNode::CHANCE) fail("a card where no card is dealt");
                    at = &at->at("dealcards").at(token);
                    node = std::dynamic_pointer_cast<ChanceNode>(node)->getChildren();
                    cards++;
                    base = chips[0];
                    continue;
                }
                if (node->getType() != GameTreeNode::ACTION) fail("an action where nobody acts");
                auto decision = std::dynamic_pointer_cast<ActionNode>(node);
                Step step = stepsOf(*decision, base, chips);
                size_t i = 0;
                while (i < step.labels.size() && step.labels[i] != token) i++;
                if (i == step.labels.size()) fail("no action " + token + " on " + join(state, ","));
                at = &at->at("childrens").at(decision->getActions()[i].toString());
                node = decision->getChildrens()[i];
                chips = step.after[i];
            }
            if (node->getType() != GameTreeNode::ACTION) fail("no decision at " + join(state, ","));
            auto decision = std::dynamic_pointer_cast<ActionNode>(node);
            int seat = 1 - decision->getPlayer();
            Step step = stepsOf(*decision, base, chips);
            const json& strategy = at->at("strategy");
            auto named = strategy.at("actions").get<std::vector<std::string>>();
            if (named.size() != step.labels.size()) fail("the dump has other actions at " + join(state, ","));
            for (size_t i = 0; i < named.size(); i++)
                if (named[i] != decision->getActions()[i].toString()) fail("the dump orders actions differently at " + join(state, ","));
            const json& table = strategy.at("strategy");
            size_t actions = named.size(), hands = keys[seat].size();
            bytes(seat, int(actions), cards, 0);
            i32(int32_t(chips[0]));
            i32(int32_t(chips[1]));
            for (size_t i = 0; i < actions; i++) {
                bytes(step.kind[i], 0, 0, 0);
                i32(int32_t(step.amount[i]));
            }
            block.assign(actions * hands, 0.0f);
            for (size_t h = 0; h < hands; h++) {
                auto found = table.find(keys[seat][h]);
                if (found == table.end()) continue;  // a hand that holds a board card
                if (found->size() != actions) fail("a strategy row of the wrong length");
                for (size_t i = 0; i < actions; i++) block[i * hands + h] = (*found)[i].get<float>();
                rows++;
            }
            file.write(reinterpret_cast<const char*>(block.data()), std::streamsize(block.size() * 4));
        }
        file.close();
        if (!file) fail("could not write the export");
        out.push_back("\"exported\":{\"decisions\":" + std::to_string(r.states.size()) + ",\"chanceNodes\":0,\"rows\":" + std::to_string(rows) + "}");
    }

    std::cout << "\nPEERS2 {" << join(out, ",") << "}" << std::endl;
    return 0;
}
