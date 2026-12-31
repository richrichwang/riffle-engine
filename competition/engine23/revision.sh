#!/bin/sh
# Print the code revision the engine23 Makefile stamps into the trainers.
# Run from competition/engine23. Uncommitted changes under competition/
# append -dirty. Outside a git checkout the answer is "unknown".
r=$(git rev-parse HEAD 2>/dev/null) || { echo unknown; exit 0; }
[ -z "$(git status --porcelain -- .. 2>/dev/null)" ] || r=$r-dirty
echo "$r"
