"""Independent sequence-form reference for small river games. Reads one JSON game."""
import json
import sys

import numpy as np
from scipy.optimize import linprog
from scipy.sparse import coo_matrix, csr_matrix, hstack


class Flows:
    """One normalized realization plan per private hand, with perfect recall."""

    def __init__(self, n):
        self.n = n
        self.width = n
        self.rows = n
        self.entries = [(i, i, 1.0) for i in range(n)]
        self.nodes = {}

    def extend(self, node, previous):
        ids = np.arange(len(node["actions"]) * self.n).reshape(-1, self.n) + self.width
        self.width += ids.size
        self.nodes[node["id"]] = ids
        # Sum of a hand's outgoing sequences equals its preceding own sequence.
        # Opponent actions do not enter this constraint.
        for i in range(self.n):
            self.entries.append((self.rows, int(previous[i]), -1.0))
            for row in ids:
                self.entries.append((self.rows, int(row[i]), 1.0))
            self.rows += 1
        return ids

    def system(self):
        r, c, v = zip(*self.entries)
        rhs = np.zeros(self.rows)
        rhs[:self.n] = 1
        return coo_matrix((v, (r, c)), shape=(self.rows, self.width)).tocsr(), rhs

    def policies(self, plan):
        out = {}
        for node, ids in self.nodes.items():
            mass = np.maximum(0, plan[ids].T)
            total = mass.sum(axis=1, keepdims=True)
            probs = np.full_like(mass, 1 / ids.shape[0])
            np.divide(mass, total, out=probs, where=total > 1e-13)
            out[node] = probs.tolist()
        return out


def equilibrium(A, E, e, F, f):
    # max_x min_y x' A y   where Ex=e, Fy=f, x>=0, y>=0.
    # The inner minimization has dual max f'v subject to F'v <= A'x.
    width = E.shape[1]
    result = linprog(
        np.r_[np.zeros(width), -f],
        A_ub=hstack([-A.T, F.T], format="csr"),
        b_ub=np.zeros(F.shape[1]),
        A_eq=hstack([E, csr_matrix((len(e), len(f)))], format="csr"),
        b_eq=e,
        bounds=[(0, None)] * width + [(None, None)] * len(f),
        method="highs",
        options={"primal_feasibility_tolerance": 1e-9, "dual_feasibility_tolerance": 1e-9},
    )
    if not result.success:
        raise ValueError(result.message)
    return -result.fun, result.x[:width]


def solve(game):
    seats = [Flows(len(r)) for r in game["ranges"]]
    pairs = [
        (i, j, a["weight"] * b["weight"], np.sign(a["rank"] - b["rank"]))
        for i, a in enumerate(game["ranges"][0])
        for j, b in enumerate(game["ranges"][1])
        if not set(a["hand"]).intersection(b["hand"])
    ]
    i, j, weight, outcome = map(np.asarray, zip(*pairs))
    weight = weight / weight.sum()
    blocks = []

    def visit(node, prev):
        if node["kind"] == "decision":
            p = node["player"]
            ids = seats[p].extend(node, prev[p])
            for child, action in zip(node["children"], ids):
                nxt = list(prev)
                nxt[p] = action
                visit(child, nxt)
            return
        if node["kind"] == "fold":
            payoff = node["loss"] * (1 if node["folder"] else -1)
        else:
            payoff = outcome * node["amount"]
        blocks.append((prev[0][i], prev[1][j], weight * payoff))

    visit(game["root"], [np.arange(s.n) for s in seats])
    r, c, v = map(np.concatenate, zip(*blocks))
    A = coo_matrix((v, (r, c)), shape=tuple(s.width for s in seats)).tocsr()
    E, e = seats[0].system()
    F, f = seats[1].system()
    lo, x = equilibrium(A, E, e, F, f)
    neg_hi, y = equilibrium(-A.T, F, f, E, e)
    if abs(lo + neg_hi) > 1e-7:
        raise ValueError("The independent primal and dual game values disagree.")
    return {"ev": lo + game["pot"] / 2, "dualityGap": abs(lo + neg_hi),
            "strategies": {**seats[0].policies(x), **seats[1].policies(y)}}


if __name__ == "__main__":
    print(json.dumps(solve(json.load(sys.stdin)), allow_nan=False))
