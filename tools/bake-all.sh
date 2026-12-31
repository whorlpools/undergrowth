#!/bin/sh
# Runs the baker for every age, muzzle, pose and direction in parallel. Passes its arguments through (e.g. --art).
cd "$(dirname "$0")/.." || exit 1
for f in kitten adult kitten-short kitten-long adult-short adult-long; do for p in stand sit; do for d in E SE S NE N; do echo "$f-$p-$d"; done; done; done | xargs -P "${JOBS:-4}" -I{} node tools/bake.ts --only={} "$@"
