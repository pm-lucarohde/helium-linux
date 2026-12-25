#!/usr/bin/env bash
# Builds inside the container. Usage: build.sh [out dir name] [ninja targets/flags...]
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
out="${1:-Default}"; shift || true
cd "$root/build/${SHIELDS_TREE:-src}"
[ $# -gt 0 ] || set -- chrome
SISO_PATH="$PWD/third_party/siso/cipd/siso" exec python3 third_party/depot_tools/autoninja.py \
    -C "out/$out" -j "${SHIELDS_JOBS:-13}" "$@"
