## Start with one decision

[**Download Riffle 3.0.0**](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-3.0.0.zip), extract it and run `python3 examples/try_strategy.py` from the extracted folder. The demo uses Python 3.10+ and a bundled policy. To explore a strategy without a terminal, download [Playbook](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-Playbook.html) and open it in a browser.

### What changed

- Riffle now distinguishes different pot odds on the same hand. The main competition run reached 4,294,967,296 sampled trajectories including folds.
- Four trained policies, calibrated public discards, opponent inference and an experimental ensemble are included. Use `legacy` to replay the older 3.22B table. The default remains `match`.
- The Node package adds an experimental 2–9 seat Hold’em module. The source includes continuation models and independent checks against published examples.

### Choose a download

| For | File |
| --- | --- |
| Solving Hold’em | [Node package](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/riffle-engine-3.0.0.tgz) or [Python wheel](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/riffle_engine-3.0.0-py3-none-any.whl). Both require Node 24.2+. |
| Deploying or comparing policies | [Models](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-Models-3.0.0.zip) |
| Continuing training | [Main checkpoints](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-Checkpoints-3.0.0.zip), [wide run](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-Wide-3.0.0.zip) and [training history](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-Training-History-3.0.0.zip) |
| Reviewing the evidence | [Benchmarks](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-Benchmarks-3.0.0.zip), [file inventory](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/manifest-3.0.0.json) and [SHA-256 checksums](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/SHA256SUMS) |

The ensemble won 39/40 confirmation matches against two public opponents. The incumbent won 34/40. The paired chip-rate interval includes zero. The 328-match study did not include an MIT champion. Commercial comparisons use published examples.

[Install and resume training](https://github.com/richrichwang/riffle-engine/blob/v3.0.0/README.md) · [Methods and results](https://github.com/richrichwang/riffle-engine/blob/v3.0.0/UPGRADES.md) · [License](https://github.com/richrichwang/riffle-engine/blob/v3.0.0/LICENSE)
