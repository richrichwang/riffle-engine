"""Sequence-form protected strategy compression with contiguous strength buckets."""
import math
from itertools import groupby

import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp
from scipy.sparse import coo_matrix, csr_matrix, hstack, vstack

from . import run, verify


class Flow:
    def __init__(self, hands):
        self.n = len(hands)
        self.width = self.rows = self.n
        self.entries = [(i, i, 1.) for i in range(self.n)]
        self.decisions = []

    def add(self, node, previous, line):
        idx = self.width + np.arange(len(node["actions"]) * self.n).reshape(-1, self.n)
        self.width += idx.size
        self.decisions.append((dict(line=line, actions=node["actions"]), idx))
        for i in range(self.n):
            self.entries.append((self.rows, previous[i], -1.))
            self.entries.extend((self.rows, a[i], 1.) for a in idx)
            self.rows += 1
        return idx

    def system(self):
        r, c, data = zip(*self.entries)
        rhs = np.zeros(self.rows)
        rhs[:self.n] = 1.
        return coo_matrix((data, (r, c)), shape=(self.rows, self.width)).tocsr(), rhs


def search(c, time_limit):
    if not math.isfinite(time_limit) or time_limit <= 0:
        raise ValueError("Expected a positive time limit")
    seat, retain = c.get("seat", 0), c.get("retain", .99)
    if seat not in (0, 1) or not 0 < retain <= 1:
        raise ValueError("Use seat 0 or 1 and retention in (0, 1]")
    game = run("model", c)
    hero, other = [game["ranges"][p] for p in (seat, 1 - seat)]
    if len(hero) * len(other) * len(game["strategies"]) > 2_000_000:
        raise ValueError("Exact program too large. Use compress() for this tree.")

    def compatible(a, b):
        return not {a["hand"][:2], a["hand"][2:]}.intersection([b["hand"][:2], b["hand"][2:]])

    hero = sorted((a for a in hero if any(compatible(a, b) for b in other)),
                  key=lambda a: (a["rank"], a["code"]))
    pairs = [(i, j, a["weight"] * b["weight"], np.sign(a["rank"] - b["rank"]))
             for i, a in enumerate(hero) for j, b in enumerate(other) if compatible(a, b)]
    ii, jj, weights, sign = map(np.asarray, zip(*pairs))
    weights = weights / weights.sum()
    x, y = Flow(hero), Flow(other)
    half = game["pot"] / 2
    blocks, y_reach = [], [np.ones(y.n)]

    def visit(node, u, v, reach, path):
        if node["kind"] != "decision":
            payoff = (sign * node["amount"] if node["kind"] == "showdown" else
                      node["loss"] * (-1 if node["folder"] == seat else 1))
            blocks.append((u[ii], v[jj], weights * payoff))
        elif node["player"] == seat:
            ids = x.add(node, u, path)
            for a, child in enumerate(node["children"]):
                visit(child, ids[a], v, reach, path + [node["actions"][a]])
        else:
            ids = y.add(node, v, path)
            reached = np.asarray(game["strategies"][node["id"]]).T * reach
            y_reach.extend(reached)
            for a, child in enumerate(node["children"]):
                visit(child, u, ids[a], reached[a], path + [node["actions"][a]])

    visit(game["root"], np.arange(x.n), np.arange(y.n), np.ones(y.n), [])
    r, col, data = map(np.concatenate, zip(*blocks))
    A = coo_matrix((data, (r, col)), shape=(x.width, y.width)).tocsr()
    E, e = x.system()
    F, f = y.system()
    # Variables: hero realization x, free dual v of the responder and one
    # binary z per adjacent hand boundary. A big-M of exactly 1 suffices.
    nz = x.n - 1
    width = x.width + y.rows + nz
    zero = csr_matrix
    rows = [hstack([E, zero((x.rows, y.rows + nz))]),
            hstack([-A.T, F.T, zero((y.width, nz))]),
            hstack([zero((1, x.width)), csr_matrix(f), zero((1, nz))]),
            hstack([csr_matrix(A @ np.concatenate(y_reach)), zero((1, y.rows + nz))])]
    edges = []
    for _, ids in x.decisions:
        for a in ids:
            for k in range(nz):
                for d in [1, -1]:
                    h = len(edges) // 3
                    edges.extend([(h, a[k], d), (h, a[k + 1], -d),
                                  (h, x.width + y.rows + k, -1)])
    if edges:
        h, w, v = zip(*edges)
        rows.append(coo_matrix((v, (h, w)), shape=(len(edges) // 3, width)))

    def target(ev):
        return ev - (1 - retain) * abs(ev) - half

    floor, fixed = (target(game[key][seat]) for key in ("floorEV", "ev"))
    lower = np.r_[e, np.full(y.width, -np.inf), floor, fixed, np.full(len(edges)//3, -np.inf)]
    upper = np.r_[e, np.zeros(y.width), np.inf, np.inf, np.zeros(len(edges)//3)]
    obj = np.r_[np.zeros(x.width + y.rows), np.ones(nz)]
    bounds = Bounds(np.r_[np.zeros(x.width), np.full(y.rows, -np.inf), np.zeros(nz)],
                    np.r_[np.ones(x.width), np.full(y.rows, np.inf), np.ones(nz)])
    res = milp(obj, integrality=obj, bounds=bounds,
               constraints=LinearConstraint(vstack(rows), lower, upper),
               options={"time_limit": time_limit, "mip_rel_gap": 0.0})
    if res.x is None:
        raise RuntimeError("No feasible incumbent. Increase time_limit or use compress(). " + res.message)
    cuts = np.r_[0, np.cumsum(res.x[x.width + y.rows:] > .5)]
    rules = []
    for _, members in groupby(range(x.n), key=lambda i: cuts[i]):
        group = list(members)
        values = []
        for _, ids in x.decisions:
            flow = np.maximum(0, res.x[ids[:, group]].mean(axis=1))
            values.append((flow / flow.sum() if flow.sum() > 1e-12 else
                           np.ones(len(flow)) / len(flow)).tolist())
        rules.append(dict(hands=[hero[i]["hand"] for i in group], rows=values))
    book = dict(format="riffle-1", seat=seat, board=game["board"], denominator=0,
                pot=game["pot"], stack=game["stack"],
                decisions=[d for d, _ in x.decisions], rules=rules)
    certificate = verify(c, book)
    if not certificate["pass"]:
        raise RuntimeError("Numerical candidate failed replay. No plan was certified.")
    bound = getattr(res, "mip_dual_bound", None)
    proven = bool(res.success and res.status == 0)
    return dict(book=book, certificate=certificate, ruleCount=len(rules),
                lowerBound=len(rules) if proven else (1 if bound is None or not math.isfinite(bound)
                                                      else max(1, math.ceil(bound - 1e-6) + 1)),
                minimumProven=proven, status=res.message)
