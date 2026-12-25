#!/usr/bin/env bash
# Applies patches of brave-core to the source tree, as part of the topmost quilt patch.
# Usage: run.sh shields/apply-brave.sh <name without .patch>...
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
tree="build/${SHIELDS_TREE:-src}"
for name in "$@"; do
    patch="/brave-core/patches/$name.patch"
    [ -f "$patch" ] || { echo "no such patch: $name"; continue; }
    files=$(sed -n 's#^+++ b/##p' "$patch")
    # shellcheck disable=SC2086
    shields/q.sh add $files >/dev/null || true
    patch -d "$tree" -p1 --no-backup-if-mismatch -r - -i "$patch" || echo "CONFLICT: $name"
done
