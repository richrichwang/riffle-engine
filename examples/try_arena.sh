#!/bin/sh
# From the extracted Riffle source directory, run sh examples/try_arena.sh.
set -eu
cd "$(dirname "$0")/../competition/engine23" || {
    echo "Extract the complete Riffle v3.0.0 source archive and retry." >&2
    exit 1
}
for book in field.bin priced.bin; do
    if [ ! -s "$book" ]; then
        echo "Missing competition/engine23/$book. Extract the complete source archive." >&2
        exit 1
    fi
done
if ! command -v make >/dev/null || ! command -v "${CXX:-g++}" >/dev/null; then
    echo "Install GNU Make and a C++17 compiler with OpenMP support, such as g++." >&2
    exit 1
fi
arena=../../build/engine23/arena
if ! make -s OUT=../../build/engine23 "$arena"; then
    echo "Build failed. Check C++17 and OpenMP support and write access to build/." >&2
    exit 1
fi
echo "Field vs priced, 10,000 deals played in both seats (20,000 hands)."
echo "Positive bb100 favors field. The se value is the paired standard error."
echo "This short simulation compares raw policies without match bankroll decisions."
exec "$arena" field.bin priced.bin 10000 1 239102
