// Optional snapshot of every Shark average after the solve. Local binary format.
#include <fstream>
namespace {
struct Snapshot {
  std::ofstream out{"profile.bin", std::ios::binary};
  void integer(int value) { out.write(reinterpret_cast<char*>(&value), sizeof(value)); }
  void floats(const float* v, size_t n) {
    out.write(reinterpret_cast<const char*>(v), sizeof(float) * n);
  }
  void visit(Node* node) {
    if (node->get_node_type() == NodeType::TERMINAL_NODE) {
      auto* t = static_cast<TerminalNode*>(node);
      integer(2);
      integer(t->get_type());
      integer(t->get_pot());
      integer(t->get_last_to_act() - 1);
    } else if (node->get_node_type() == NodeType::CHANCE_NODE) {
      auto* c = static_cast<ChanceNode*>(node);
      integer(1);
      integer(c->get_num_children());
      for (int i = 0; i < c->get_num_children(); ++i) {
        const int card = c->get_card_at_index(i);
        integer(card ^ 3);  // cdhs to shdc
        visit(c->get_child(card));
      }
    } else {
      auto* a = static_cast<ActionNode*>(node);
      integer(0);
      integer(a->get_player() - 1);
      integer(a->get_num_actions());
      integer(a->get_num_hands());
      for (auto action : a->get_actions()) {
        integer(action.type);
        integer(action.amount);
      }
      auto avg = a->get_average_strat();
      floats(avg.data(), avg.size());
      for (auto& child : a->get_children()) visit(child.get());
    }
  }
};

void export_policy(Node* node, PreflopRangeManager& manager) {
  Snapshot s;
  s.out.exceptions(std::ios::badbit | std::ios::failbit);
  for (int p = 1; p <= 2; ++p) {
    auto hands = manager.get_preflop_combos(p);
    s.integer(hands.size());
    for (const auto& h : hands) {
      s.integer(int(h.hand1) ^ 3);
      s.integer(int(h.hand2) ^ 3);
      s.floats(&h.probability, 1);
    }
  }
  s.visit(node);
  s.out.close();
}
}  // namespace
