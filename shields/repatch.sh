#!/usr/bin/env bash
# Applies patches that changed in a sync to build/src. Files that end up the same
# keep their time, so that only what really changed is built again.
# Usage: repatch.sh pop    before the sync, takes back all patches
#        repatch.sh push   after it, applies them and generates the build files
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
times() {
  python3 - "$1" build/times.json <<'PY'
import hashlib, json, os, pathlib, re, sys
tree = pathlib.Path('build/src')
def state(path):
    return [hashlib.sha256(path.read_bytes()).hexdigest(), path.stat().st_mtime_ns]
if sys.argv[1] == 'save':
    names = set()
    for patch in pathlib.Path('helium-chromium/patches').rglob('*.patch'):
        names.update(re.findall(r'^\+\+\+ b/(\S+)', patch.read_text(encoding='utf-8', errors='replace'), re.M))
    files = {n: state(tree / n) for n in names if (tree / n).is_file() and not (tree / n).is_symlink()}
    pathlib.Path(sys.argv[2]).write_text(json.dumps(files))
else:
    changed = []
    for name, (digest, mtime) in json.loads(pathlib.Path(sys.argv[2]).read_text()).items():
        path = tree / name
        if path.is_file() and state(path)[0] == digest:
            os.utime(path, ns=(mtime, mtime))
        else:
            changed.append(name)
    print(f'{len(changed)} files changed:', *changed[:40], sep='\n  ')
PY
}
case "${1:-}" in
  pop) times save; ./shields/run.sh shields/q.sh pop -a >/dev/null; echo "all patches taken back" ;;
  push)
    ./shields/run.sh bash -c '
      set -e
      python3 helium-chromium/utils/mount.py mount --symlink build/src | tail -n 1
      if ! shields/q.sh push -a > build/push.log 2>&1; then tail -n 25 build/push.log; exit 1; fi
      python3 helium-chromium/utils/i18n_apply_shields.py -t build/src
      shields/gn.sh'
    times restore ;;
  *) sed -n 2,6p "$0"; exit 1 ;;
esac
