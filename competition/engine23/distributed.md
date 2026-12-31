# Distributed outcome sampling for Toss or Hold’em

This optional trainer uses the same game tree, legal wagers, per-deal random streams and population policies as `train.cpp`. Algorithm 2302 freezes its policy for a global batch. Each MPI rank handles a disjoint contiguous subset of deal IDs. All ranks combine statistics, regrets, strategy sums and clipped child-value observations before any policy change. Every rank then applies one regret floor per updated action and blends the mean baseline observation once. The batch size changes the learning rule. Benchmark its playing strength separately from the live updates in algorithm 2301.

## Build and check

Run in `competition/engine23` with a C++17 OpenMP compiler, an MPI toolchain providing at least `MPI_THREAD_FUNNELED`, and Python 3.

```sh
make distributed-test
make distributed-long-test
```

The default binaries go under `../../build/engine23/distributed/` and its `long/` subdirectory. For CPU alone, use `make distributed-cpu`. To enable the offload toolchain, set `DIST_OFFLOAD` in a fresh output directory and use `distributed-target` or `distributed-multi`. For a custom manual build, the following commands use a local `build/` directory.

```sh
mkdir -p build
flags="-std=c++17 -O2 -fopenmp -ffp-contract=off"
g++ $flags distributed.cpp -o build/cpu
mpicxx $flags -DRIFFLE_MPI distributed.cpp -o build/mpi
g++ $flags -DRIFFLE_TARGET distributed.cpp -o build/target
g++ $flags -DCLUSTER23 pack.cpp -o build/pack
python3 distributed_test.py build
```

The test forces the target kernel onto the host and verifies that a normal launch rejects this fallback. A compiler with an OpenMP target backend and compatible driver is needed for GPU use. For example, on a GCC installation with the NVPTX offload toolchain add `-foffload=nvptx-none` to the target build, set `OMP_TARGET_OFFLOAD=MANDATORY`, and leave `RIFFLE_TEST_HOST` unset. Combine `-DRIFFLE_MPI` and `-DRIFFLE_TARGET` with the MPI compiler for multiple accelerators. Pin each rank to a device with the job scheduler. By default each rank selects its global rank modulo visible device count. The target path runs trajectory sampling on the device, transfers the frozen model each batch, and reduces updates on the CPU. It supports `--cluster 0` only. A host test cannot establish hardware compatibility, throughput or GPU memory consumption.

## Train and serve

```sh
mpirun -np 2 build/mpi --hands 131072 --batch 2048 --seed 87914 \
  --cluster 2 --resolution 1 --population 15 --threads 1 --every 32 --out policy.sync
mpirun -np 2 build/mpi --resume policy.sync --hands 262144 --threads 1 \
  --out more.sync --export more.ckpt
build/pack more.ckpt more.bin
```

These examples use the manual build path. Use the same arguments on all ranks and give them access to the resume file. Only rank zero writes checkpoints. The cumulative target `--hands` ranges up to 10¹⁵, the global batch from 1 to 1,048,576 (default 8,192), and host workers from 1 to 256 per rank. Set `--every` in batches for intermediate checkpoints. Zero disables intermediate writes. The seed, population fraction (0–99 percent), resolution (1, 2, 4, 8, or 16), and cluster mode are fixed on resume. CPU and MPI support all modes, including joint distribution clusters (1) and calibrated discard ranking (2). Random guest policies do not contribute to the average learned strategy.

The compact checkpoint version packs algorithm 2302 and the batch size. Resume at a full batch boundary to match a continuous run. Stopping partway through a batch applies a shorter update. The trainer can initialize from a standard version 2310 checkpoint that holds floored regrets in its own precision. A 2301 or 2303 snapshot must first be migrated with `train --migrate`. Only an explicit `--export` creates a 2310 checkpoint for `pack` or a change of trainer. That export records the run as a synchronous history entry. The sync state files themselves carry no history. Keep the original sync checkpoint and its run metadata for continued distributed training.

The long variant (`-DRIFFLE_LONG`) uses algorithm 2304 with double-precision regrets and strategy sums and 64-bit counts. Storage rises from 64 to 128 bytes per model row. It accepts 2301 and 2303 inputs as well as its own synchronous snapshots. To migrate a compact synchronous run, export to 2301 first. The long trainer exports 2303, which needs the long version of `pack`. Both packers produce the same serving format.

## Reduction costs and validation

Each process holds a complete model, up to 4,096 trajectory logs, and a sparse map of local updates. Each batch communicates a packed set of touched rows followed by 52 doubles per active row in chunks of at most 8,192 rows. The set uses disjoint bit positions per rank up to 64 ranks and one counter per row beyond that. Nodes representing distinct histories have separate row ranges. A deal contributes at most once to each row.

Ordinary floating sums changed three sampled showdowns when repartitioning a pilot. Each contribution is now split into four signed integral limbs, rounded at 2⁻⁴⁸, with a guard at magnitude 2⁷⁵. Each limb is at most 2³¹ in magnitude. Batch sums stay within 2⁵¹ and are exactly representable as doubles across MPI reduction orders. Local trajectory math must also match for byte equality. Use equivalent compilers and floating-point options across hosts. Large batches increase both policy staleness and memory demand.

[Recorded checks](distributed.ndjson) compare whole checkpoint SHA-256 hashes for 65,536 deals in mode 0 and 8,192 each in modes 1 and 2. One CPU worker and two local MPI ranks matched in all three cases for both storage precisions. The mode 0 host target matched as well. The tests also compare a two-thread CPU checkpoint resumed on two ranks, check batch mismatch rejection, and verify that the standard packer requires explicit export. These short runs measure correctness on one shared machine. Times include reduction and final checkpoint writes. `rootKiB` is the rank-zero process peak on Linux. Multiple physical hosts and GPU hardware remain untested.
