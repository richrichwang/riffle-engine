#!/usr/bin/env bash
# Build only the externally supplied Shark CPU modules and seven-card evaluator.
set -euo pipefail
if [[ $# != 3 ]]; then
    echo 'Usage: peer20-build.sh path/to/shark-2.0 path/to/PokerHandEvaluator fresh-output-directory' >&2
    exit 2
fi
shark=$(realpath "$1")
pheval=$(realpath "$2")
scripts=$(realpath "$(dirname "$0")")
mkdir "$3"
cd "$3"

# Build from a closed set of reviewed source files. No GUI or install scripts.
mkdir source
while read -r digest file; do
    case "$file" in
        src/*) from=$shark ;;
        cpp/*) from=$pheval ;;
        *) exit 2 ;;
    esac
    mkdir -p "source/$(dirname "$file")"
    cp "$from/$file" "source/$file"
done < "$scripts/peer20.sha256"
(cd source && sha256sum -c "$scripts/peer20.sha256")

# Keep the local oneTBB library beside the executable.
cat > wheels.txt <<'WHEELS'
tbb==2023.3.0 --hash=sha256:ad884a8b7b2f7dcc80fbfc995b8d54778a73b1a2cbe7dcf9e867224ccfea25ed
tbb-devel==2023.3.0 --hash=sha256:2602d3b4b579f8fe3c462b87fe0c5edb4892662e5c00f8b1ca1bedccabb0103f
WHEELS
python3 -m pip download --no-deps --only-binary :all: --require-hashes -r wheels.txt
for wheel in *.whl; do
    python3 -m zipfile -e "$wheel" tbb
done
cd source
mkdir build
lib=$(realpath ../tbb/tbb-2023.3.0.data/data/lib)
common=(-O3 -ffast-math -march=native -DNDEBUG -Icpp/include)
cxx=(-std=c++20 "${common[@]}" -pthread -Icpp/include/phevaluator -Isrc
     -I../tbb/tbb_devel-2023.3.0.data/data/include)
for f in cpp/src/*.c; do
    gcc "${common[@]}" -c "$f" -o "build/$(basename "$f").o"
done
for f in cpp/src/*.cc src/*/*.cpp; do
    g++ "${cxx[@]}" -c "$f" -o "build/$(basename "$f").o"
done
g++ "${cxx[@]}" "$scripts/peer20.cpp" build/*.o -L"$lib" -Wl,-rpath,"$lib" -ltbb -ldl -lm -o ../shark
g++ "${cxx[@]}" -DPEER20_EXPORT "$scripts/peer20.cpp" build/*.o -L"$lib" -Wl,-rpath,"$lib" \
    -ltbb -ldl -lm -o ../export
