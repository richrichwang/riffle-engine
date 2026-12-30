// Research-only v2.0 checkpoint guard. Compile with accuracy21-build.py.
// At a checkpoint, temporarily reconstruct the omitted final action without
// destroying the live regret used as scratch. Save one COMPLETE average per
// seat based on that seat's bound. Restore before scoring the mixed profile.
struct AccuracyCheckpoints {
  vector<float> retired;
  vector<float> incumbent[2];
  double best[2]{};
  int selected[2]{};
  int checks = 0;
  size_t cursor = 0, index[2]{};
  enum Operation { Count, Preserve, Keep, Undo, Finish };

  template <Operation op>
  void visit(Deal& d, const Play& n, bool oop = false, bool ip = false) {
    if (n.actor == -1) {
      for (auto& k : d.next)
        if (k->n[0] && k->n[1]) visit<op>(*k, n.children.front(), oop, ip);
    } else if (n.actor >= 0) {
      const int u = n.actor, a = int(n.children.size()), w = d.w[u];
      if (a > 1) {
        float* r = d.state[u].data() + n.offset * w;
        float* s = d.packed ? r + (a - 1) * w : r + 2 * a * w;
        if constexpr (op == Count) {
          if (d.packed) cursor += w;
          index[u] += w * a;
        } else if constexpr (op == Preserve) {
          if (d.packed) {
            std::copy_n(s, w, retired.data() + cursor);
            cursor += w;
          }
        } else if constexpr (op == Undo) {
          if (d.packed) {
            std::copy_backward(s, s + (a - 1) * w, s + a * w);
            std::copy_n(retired.data() + cursor, w, s);
            cursor += w;
          }
        } else if (u ? ip : oop) {
          auto* m = incumbent[u].data() + index[u];
          if constexpr (op == Keep)
            std::copy_n(s, w * a, m);
          else
            std::copy_n(m, w * a, s);
          index[u] += w * a;
        }
      }
      for (const auto& v : n.children)
        if (v.actor >= -1) visit<op>(d, v, oop, ip);
    }
  }
  void checkpoint(Solver& g, bool last) {
    if (!checks && last) {
      g.finalize();
      selected[0] = selected[1] = g.t;
      return;
    }
    if (!checks) {
      visit<Count>(g.deal, g.root);
      g.account((cursor + index[0] + index[1]) * sizeof(float));
      retired.resize(cursor);
      for (int p : {0, 1}) incumbent[p].resize(index[p]);
    }
    cursor = 0;
    if (!last) visit<Preserve>(g.deal, g.root);
    g.finalize();
    double value[2] = {-g.traverse<Solver::Best>(1), -g.traverse<Solver::Best>(0)};
    bool replace[2]{};
    for (int p : {0, 1}) {
      replace[p] = !checks || value[p] >= best[p];
      if (replace[p]) {
        best[p] = value[p];
        selected[p] = g.t;
      }
      index[p] = 0;
    }
    ++checks;
    if (last) {
      visit<Finish>(g.deal, g.root, !replace[0], !replace[1]);
    } else {
      visit<Keep>(g.deal, g.root, replace[0], replace[1]);
      cursor = 0;
      visit<Undo>(g.deal, g.root);
    }
  }
};
