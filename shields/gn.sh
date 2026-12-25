#!/usr/bin/env bash
# Writes args.gn and runs gn gen for a development build, or a release build with
# SHIELDS_ARGS=args.release.gn. Usage: gn.sh [out dir name]
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
out="out/${1:-Default}"
cd "$root/build/${SHIELDS_TREE:-src}"
mkdir -p "$out"
# Later assignments win over earlier ones only for values gn allows to be reassigned,
# so drop everything the development overrides set before appending them.
python3 - "$out/args.gn" "$root/helium-chromium/flags.gn" "$root/flags.linux.gn" "$root/shields/${SHIELDS_ARGS:-args.dev.gn}" <<'PY'
import re, sys
args = {}
for name in sys.argv[2:]:
    for line in open(name, encoding='utf-8'):
        match = re.match(r'\s*([a-z0-9_]+)\s*=\s*(.+?)\s*$', line)
        if match:
            args[match[1]] = match[2]
open(sys.argv[1], 'w', encoding='utf-8').write(''.join(f'{k} = {v}\n' for k, v in args.items()))
PY
./buildtools/linux64/gn gen "$out" --fail-on-unused-args
