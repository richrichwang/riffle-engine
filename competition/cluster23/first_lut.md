# Complete first-discard lookup

The optional table caches exactly one decision in Toss or Hold’em. The first discarder sees an unordered three-card hand and two public cards. It contains a cluster ID and both physical action mappings for every such state, using the same trained centers and deterministic sampled rollouts as the direct C++ implementation. It does not cache the second discard or later streets. The cache changes neither the policy format nor the available information. Use it with a policy trained in the matching cluster mode.

## Build from the project root

```sh
make -C competition/cluster23 lut JOBS=2
make -C competition/cluster23 lut-check JOBS=2
make -C competition/cluster23 lut-training
```

The first command generates `build/cluster23/first23.bin` and embeds the verified data in `build/cluster23/first23_data.hpp`. The second exhaustively verifies both the address space and the outputs, then exercises the engine. The third trains both modes with and without the table and checks checkpoint bytes. To use a published binary, add `LUT_FILE=/absolute/path/first23.bin` to each command and use a fresh output directory. The reference SHA-256 is `756c3f2829be42825cfd9f0140d78dc10e675e09c30d8c6b9427c8748256cbcf`.

For a separate engine build, point the compiler to the generated header. Give this build its own output directory so existing binaries compiled without the macro cannot be reused.

```sh
make -C competition/engine23 OUT=../../build/engine23-lut \
  CXXFLAGS="-O3 -DRIFFLE_FIRST_LUT -I$(pwd)/build/cluster23" all
```

The compiled player has no runtime dependency on a file path. `CLUSTER23` and `RIFFLE_FIRST_LUT` together enable this lookup only in modes 1 and 2. Mode 0 keeps its direct path. The regular engine builds are unchanged.

## Representation and integrity

- The 169 public classes distinguish rank pairs, suited cards and offsuit cards. After suit canonicalization, an ascending triple of IDs a, b, c has combinatorial index C(c,3) + C(b,2) + a. The maximum address space is 169 × 22,100.
- A 64-bit occupancy mask plus a 32-bit count of earlier entries per block of 64 addresses maps a canonical state to a compact entry by population count. This uses 700,296 directory bytes. The first byte of each entry is its cluster. The second holds two three-bit permutation numbers. They map canonical private indices back to the original physical cards via the caller’s suit and card permutation.
- A 32-byte header identifies the schema, sampling revision, trained model fingerprint and entry count. A trailing 64-bit checksum detects accidental corruption. The importer checks byte counts, every rank offset, permutation bounds, fingerprint and checksum before embedding. The generated header checks the schema, expected size and model fingerprint at compile time. Regenerate when changing the representation, trained centers, calibration weights or sampling. Changes to the sampling algorithm also require incrementing the revision in `first_lut.hpp`.
- The [generator](first_generate.cpp) produced 1,286,792 entries in 32.47 seconds with two workers. A second build without `-march=native` reproduced the binary and header byte for byte in 29.39 seconds of generation. The binary is 3,273,920 bytes (3.12 MiB). The octal-escaped header is larger as text and is only needed during compilation.

## Verification and measured costs

The [test](first_test.cpp) visits all 25,989,600 legal physical states, checks that every address resolves and verifies each canonical entry’s orbit size using the permutations of indistinguishable suits. For one physical representative of each orbit, it compares all three action indices and the cluster against both direct functions. It also checks 6,144 reordered queries and rejects seven deliberately damaged imports. The binary read from disk must match the embedded bytes.

[Run records](first_lut.ndjson) come from a shared AMD EPYC 9V74 machine with GCC 14.2, `-O3 -march=native -ffp-contract=off`. Cold measurements are first calls made inside 21 newly launched processes, excluding process startup and with no attempt to empty the operating system page cache. Median 12.45 µs, range 9.47–33.43 µs. To repeat each measurement, run `build/cluster23/first_test --cold`.

| First-discard lookup | Mode 1 | Mode 2 |
|---|---:|---:|
| Warm table | 60.7 ns | 55.2 ns |
| Direct reference | 45.84 µs | 45.31 µs |

Each entry is the median of five single-threaded batches of 8,192 mixed random inputs after a warmup. The paired output checksums matched. Host contention matters here. An earlier run on the same machine measured 22.20 and 27.02 µs for the two direct paths. These are per-decision measurements. Training still evaluates the second discard, later betting streets, regrets and checkpoints.

The [training comparison](first_training.py) ran four pairs per mode, alternating which executable ran first. Each member trained 16,384 fresh trajectories with one worker, seed 812994, resolution 1 and a 15% population mix. The trainer timer includes the checkpoint write. Every checkpoint within a mode was byte-identical across repeats and builds.

| Training | Median direct | Median table | Ratio of medians |
|---|---:|---:|---:|
| Mode 1 | 1.719 s | 0.887 s | 1.94× |
| Mode 2 | 1.721 s | 1.255 s | 1.37× |

The runs were short and varied considerably. For example, individual table runs in mode 1 took 0.50 to 1.42 seconds. Repeat on the target hardware for capacity planning. The table preserves the sampled abstraction exactly. It does not improve that abstraction’s poker accuracy.
