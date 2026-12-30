# Earlier native Hold’em timings

[Three samples](earlier-flop-timings.ndjson) came from the Riffle comparison archive on branch revision `69339cc` (Linux x86-64, nine workers, compact storage). Run 1 covered both boards. Run 2 repeated Q♠ J♥ 2♥. All runs measured Riffle alone on known trees.

Join each line to [the later run](../flops.ndjson) by `board` and `iterations`. The original JSON matched all other fields except the four measurements below. The archived [runner](../solve.mjs) and [opening policy](../root.json) also matched byte for byte.

- `setup` measures initialization in milliseconds.
- `clock` includes initialization and training in milliseconds.
- `elapsed` also includes scoring in milliseconds.
- `peakKiB` gives peak resident memory in KiB.

Host load varied. Use these samples to inspect timing variability. They cannot establish a speedup between revisions. The [reference guide](../README.md) describes the fixtures and reproduction steps.
