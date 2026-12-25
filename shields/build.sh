#!/usr/bin/env bash
# Builds inside the container. Usage: build.sh [out dir name] [ninja targets/flags...]
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
out="${1:-Default}"; shift || true
cd "$root/build/${SHIELDS_TREE:-src}"
[ $# -gt 0 ] || set -- chrome
# Siso only looks for an override when it compiles a file, so changed overrides
# have to mark the file they replace as changed.
python3 - <<'PY'
import os
root = 'brave/chromium_src'
for folder, _, names in os.walk(root):
    for name in names:
        override = os.path.join(folder, name)
        original = os.path.relpath(override, root)
        if os.path.isfile(original) and not os.path.islink(original) and \
                os.stat(override).st_mtime > os.stat(original).st_mtime:
            os.utime(original)
PY
# Without this, Siso starts dozens of short Python steps on top of the jobs, which
# is more than the memory limit allows.
jobs="${SHIELDS_JOBS:-8}"
export SISO_LIMITS="local=$jobs,fastlocal=1"
# Siso needs about 2 GB and lets its garbage grow to 4 GB. A limit close to what it
# needs would keep all CPUs busy with collecting garbage.
export GOMEMLIMIT=3200MiB
SISO_PATH="$PWD/third_party/siso/cipd/siso" exec python3 third_party/depot_tools/autoninja.py \
    -C "out/$out" -j "$jobs" "$@"
