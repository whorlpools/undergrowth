#!/bin/sh
# Runs the baker for every pose and direction in parallel. Passes its arguments through (e.g. --art).
cd "$(dirname "$0")/.." || exit 1
for p in stand sit; do for d in E SE S NE N; do echo "$p-$d"; done; done | xargs -P "${JOBS:-4}" -I{} node tools/bake.ts --only={} "$@"
