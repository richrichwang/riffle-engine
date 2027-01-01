#!/usr/bin/env python3
"""Train a value network on the rows written by `valuenet features`.

    python3 scripts/valuenet-train.py --train TRAIN.f32[,MORE.f32] --validation VAL.f32 --out NET.txt
        [--kind river] [--menu 0.5,1/0.5,1/0.75/1] [--hidden 64,64] [--epochs 30]
        [--batch 2048] [--rate 0.002] [--seed 1] [--target best|value|mean]
        [--samples N] [--max-gap 0.003] [--report FILE]
    python3 scripts/valuenet-train.py --load NET.txt --validation VAL.f32 [--report FILE]

numpy only. One row is one hand in one situation: nine bookkeeping columns,
then the features (research/solver/valuenet.cpp, `describe`). The network
predicts, per unit of opposing reach the hand can meet, how far the hand's
value is from its check-down value, in pots. Errors are reported in pots per
unit of opposing reach, the unit DeepStack reports.
"""
import argparse
import json
import math
import time

import numpy as np

SAMPLE, PLAYER, HAND, REACH, SHARE, BASE, BEST, VALUE, GAP, FIRST = range(10)
DELTA = 0.25  # Huber threshold for training, in pots


def load(path, max_gap, columns, samples=None):
    """Rows of one file, or of several joined by commas. `samples` keeps the first N situations of the first file."""
    parts = []
    for k, name in enumerate(path.split(",")):
        part = np.fromfile(name, dtype="<f4")
        assert part.size % columns == 0, "row width does not match --columns"
        part = part.reshape(-1, columns)
        if samples is not None and k == 0:
            part = part[np.isin(part[:, SAMPLE], np.unique(part[:, SAMPLE])[:samples])]
        parts.append(part)
    rows = np.concatenate(parts) if len(parts) > 1 else parts[0]
    total = len(np.unique(rows[:, SAMPLE]))
    keep = np.isfinite(rows).all(axis=1) & (rows[:, GAP] <= max_gap)
    rows = rows[keep]
    return rows, {"file": path, "samplesInFile": total, "samplesUsed": len(np.unique(rows[:, SAMPLE])),
                  "rows": len(rows)}


def target(rows, name):
    if name == "best":
        return rows[:, BEST]
    if name == "value":
        return rows[:, VALUE]
    return 0.5 * (rows[:, BEST] + rows[:, VALUE])


class Net:
    def __init__(self, weights, biases, mean, std):
        self.w, self.b, self.mean, self.std = weights, biases, mean, std

    @staticmethod
    def fresh(sizes, mean, std, rng):
        w = [(rng.standard_normal((a, b)) * math.sqrt(2.0 / a)).astype(np.float32) for a, b in zip(sizes, sizes[1:])]
        w[-1] *= 0.1
        return Net(w, [np.zeros(b, np.float32) for b in sizes[1:]], mean, std)

    def forward(self, x):
        acts = [x]
        for k, (w, b) in enumerate(zip(self.w, self.b)):
            z = acts[-1] @ w + b
            acts.append(z if k + 1 == len(self.w) else np.maximum(z, 0))
        return acts

    def predict(self, rows, chunk=65536):
        out = np.empty(len(rows), np.float32)
        for start in range(0, len(rows), chunk):
            x = (rows[start:start + chunk, FIRST:] - self.mean) / self.std
            out[start:start + chunk] = self.forward(x)[-1][:, 0]
        return out

    def save(self, path, kind, menu):
        text = lambda v: " ".join("%.9g" % x for x in np.asarray(v).ravel())
        with open(path, "w") as f:
            f.write("riffle-valuenet 1\nkind %s\nmenu %s\ninputs %d\nlayers %d\n" % (kind, menu, len(self.mean), len(self.w)))
            f.write("mean " + text(self.mean) + "\nstd " + text(self.std) + "\n")
            for w, b in zip(self.w, self.b):
                f.write("%d %d\n%s\n%s\n" % (w.shape[0], w.shape[1], text(w), text(b)))

    @staticmethod
    def read(path):
        tokens = open(path).read().split()
        assert tokens[0] == "riffle-valuenet" and tokens[1] == "1"
        kind, menu, inputs, layers = tokens[3], tokens[5], int(tokens[7]), int(tokens[9])
        at = 11
        mean = np.array(tokens[at:at + inputs], np.float32)
        at += inputs + 1
        std = np.array(tokens[at:at + inputs], np.float32)
        at += inputs
        w, b = [], []
        for _ in range(layers):
            a, c = int(tokens[at]), int(tokens[at + 1])
            at += 2
            w.append(np.array(tokens[at:at + a * c], np.float32).reshape(a, c))
            at += a * c
            b.append(np.array(tokens[at:at + c], np.float32))
            at += c
        assert at == len(tokens)
        return Net(w, b, mean, std), kind, menu


def train(rows, y, sizes, epochs, batch, rate, seed, log):
    rng = np.random.default_rng(seed)
    raw = rows[:, FIRST:]
    mean = raw.mean(axis=0).astype(np.float32)
    std = raw.std(axis=0).astype(np.float32)
    std[std < 1e-4] = 1.0
    x = ((raw - mean) / std).astype(np.float32)
    share = rows[:, SHARE].astype(np.float32)
    net = Net.fresh([x.shape[1], *sizes, 1], mean, std, rng)
    params = net.w + net.b
    first = [np.zeros_like(p) for p in params]
    second = [np.zeros_like(p) for p in params]
    n, step = len(x), 0
    total = epochs * math.ceil(n / batch)
    started = time.time()
    for epoch in range(epochs):
        order = rng.permutation(n)
        loss = 0.0
        for start in range(0, n, batch):
            idx = order[start:start + batch]
            acts = net.forward(x[idx])
            err = (acts[-1][:, 0] - y[idx]) * share[idx]
            small = np.abs(err) <= DELTA
            loss += float(np.where(small, 0.5 * err * err, DELTA * (np.abs(err) - 0.5 * DELTA)).sum())
            grad = (np.clip(err, -DELTA, DELTA) * share[idx] / len(idx))[:, None]
            grads_w, grads_b = [], []
            for k in reversed(range(len(net.w))):
                grads_w.append(acts[k].T @ grad)
                grads_b.append(grad.sum(axis=0))
                if k:
                    grad = (grad @ net.w[k].T) * (acts[k] > 0)
            grads = grads_w[::-1] + grads_b[::-1]
            step += 1
            now = rate * (0.05 + 0.95 * 0.5 * (1 + math.cos(math.pi * step / total)))
            for p, g, m, v in zip(params, grads, first, second):
                m *= 0.9
                m += 0.1 * g
                v *= 0.999
                v += 0.001 * g * g
                p -= now * (m / (1 - 0.9 ** step)) / (np.sqrt(v / (1 - 0.999 ** step)) + 1e-8)
        log("epoch %d training Huber %.6f  %.0f s" % (epoch + 1, loss / n, time.time() - started))
    return net


def errors(e):
    a = np.abs(e)
    return {"mae": float(a.mean()), "rmse": float(np.sqrt((e * e).mean())),
            "huber": float(np.where(a <= 1, 0.5 * e * e, a - 0.5).mean()),
            "p95": float(np.quantile(a, 0.95)), "max": float(a.max())}


def evaluate(net, rows, name):
    """Errors in pots per unit of opposing reach, on every hand of every situation."""
    y, share, reach = target(rows, name), rows[:, SHARE], rows[:, REACH]
    pred = net.predict(rows)
    _, group = np.unique(rows[:, SAMPLE], return_inverse=True)
    weight = reach * share
    pairs = np.bincount(group, weight)
    # The same shift the solver applies: both ranges' values must sum to zero.
    shift = np.bincount(group, weight * pred) / pairs
    kinds = {"network": (pred - y) * share, "networkZeroSum": (pred - shift[group] - y) * share,
             "checkDown": -y * share}
    out = {"rows": int(len(rows)), "situations": int(pairs.size), "target": name}
    for key, e in kinds.items():
        out[key] = errors(e)
        # Weighted by each player's own reach: the error in a range's value.
        out[key]["reachWeightedMae"] = float((reach * np.abs(e)).sum() / reach.sum())
    out["labelZeroSumGap"] = float(np.abs(np.bincount(group, weight * y) / pairs).mean())
    deep = rows[:, -3]  # stack / (stack + pot)
    out["byStack"] = {}
    for label, low, high in (("under half a pot", 0, 1 / 3), ("half to two pots", 1 / 3, 2 / 3), ("over two pots", 2 / 3, 1.01)):
        pick = (deep >= low) & (deep < high)
        if pick.any():
            out["byStack"][label] = {k: float(np.abs(e[pick]).mean()) for k, e in kinds.items()}
            out["byStack"][label]["rows"] = int(pick.sum())
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--train")
    ap.add_argument("--validation", required=True)
    ap.add_argument("--out")
    ap.add_argument("--load")
    ap.add_argument("--kind", default="river")
    ap.add_argument("--menu", default="0.5,1/0.5,1/0.75/1")
    ap.add_argument("--hidden", default="64,64")
    ap.add_argument("--epochs", type=int, default=30)
    ap.add_argument("--batch", type=int, default=2048)
    ap.add_argument("--rate", type=float, default=0.002)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--target", default="best", choices=["best", "value", "mean"])
    ap.add_argument("--samples", type=int)
    ap.add_argument("--max-gap", type=float, default=0.003)
    ap.add_argument("--columns", type=int, default=46)
    ap.add_argument("--report")
    args = ap.parse_args()
    log = lambda text: print(text, flush=True)
    report = {"arguments": vars(args)}
    val, report["validationData"] = load(args.validation, args.max_gap, args.columns)
    if args.load:
        net, kind, menu = Net.read(args.load)
        report["kind"], report["menu"] = kind, menu
    else:
        rows, report["trainingData"] = load(args.train, args.max_gap, args.columns, args.samples)
        sizes = [int(x) for x in args.hidden.split(",") if x]
        started = time.time()
        net = train(rows, target(rows, args.target), sizes, args.epochs, args.batch, args.rate, args.seed, log)
        report["trainingSeconds"] = time.time() - started
        report["parameters"] = int(sum(w.size for w in net.w) + sum(b.size for b in net.b))
        report["training"] = evaluate(net, rows, args.target)
        if args.out:
            net.save(args.out, args.kind, args.menu)
    report["validation"] = evaluate(net, val, args.target)
    text = json.dumps(report, indent=1)
    if args.report:
        with open(args.report, "w") as f:
            f.write(text + "\n")
    v = report["validation"]
    log("validation: %d situations, %d hands; mean absolute error %.4f pot (zero-sum %.4f, check-down alone %.4f); Huber %.5f"
        % (v["situations"], v["rows"], v["network"]["mae"], v["networkZeroSum"]["mae"], v["checkDown"]["mae"], v["networkZeroSum"]["huber"]))


if __name__ == "__main__":
    main()
