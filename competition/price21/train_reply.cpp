// Train from counterfactual showdown shares. Neither private opponent cards
// nor future runouts are features. This is a supervised model of a responder.
#include "../equity.cpp"
#include <cstdio>
#include <vector>
#include <cassert>

namespace {
struct Example {
  int cards[6];
  double value[3];
};
Example sample(Random& random, int trials) {
  Example e{};
  uint64_t dead = 0;
  for (auto& c : e.cards) c = random.draw(dead);
  estimate(e.cards, 3, 0, random.next() + 1ULL, trials, .60, 0, 0, e.value);
  return e;
}

int best(const double* x) {
  return int(std::max_element(x, x + 3) - x);
}

void train(double* weights) {
  Random rng{2026122921};
  std::vector<Example> rows;
  for (int i = 0; i < 64000; ++i) rows.push_back(sample(rng, 768));
  for (int epoch = 0; epoch < 12; ++epoch) {
    double rate = .08 / (1 + epoch);
    for (const auto& e : rows) {
      const int *h = e.cards, *b = h + 3;
      Features f[] = {{h,b,0}, {h,b,1}, {h,b,2}};
      double logits[3], p[3];
      for (int i = 0; i < 3; ++i) logits[i] = f[i].score(weights);
      probabilities(logits, p);
      for (int i = 0; i < 3; ++i)
        for (int k = 0; k < width; ++k)
          weights[k] += rate * ((i == best(e.value)) - p[i]) * f[i].x[k];
    }
  }
}

void evaluate(const double* w) {
  Random rng{2026122922};
  constexpr int n = 6000;
  int agree[2]{};
  double cost[3]{}, stochastic = 0, blended = 0;
  for (int j = 0; j < n; ++j) {
    Example e = sample(rng, 4096);
    int* h = e.cards;
    double a[3], p[3];
    int low = 0;
    for (int i = 0; i < 3; ++i) {
      if ((h[i] >> 2) < (h[low] >> 2)) low = i;
      a[i] = Features(h, h+3, i).score(w);
    }
    probabilities(a, p);
    double live[3];
    response(h, h+3, .60, live);
    double top = e.value[best(e.value)];
    agree[0] += top == e.value[low];
    agree[1] += top == e.value[best(a)];
    cost[0] += top - e.value[low];
    cost[1] += top - e.value[best(a)];
    for (int i = 0; i < 3; ++i) {
      cost[2] += (top - e.value[i]) / 3;
      stochastic += p[i] * (top - e.value[i]);
      blended += live[i] * (top - e.value[i]);
    }
  }
  std::printf("Examples %d, best move matches (incl ties) lowest %d, learned %d\n", n, agree[0], agree[1]);
  std::printf("Mean share cost vs sampled best: lowest %.7f, learned %.7f, random %.7f, softmax %.7f, live blend %.7f\n",
              cost[0]/n, cost[1]/n, cost[2]/n, stochastic/n, blended/n);
}
} // namespace

int main() {
  double weights[width]{};
  train(weights);
  for (int i = 0; i < width; ++i) {
    std::printf("%s%.12g", i ? ", " : "", weights[i]);
    assert(std::abs(weights[i] - reply_weights[i]) < 1e-8);
  }
  std::puts("");
  evaluate(weights);
}
