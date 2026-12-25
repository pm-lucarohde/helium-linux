#!/usr/bin/env bash
# Merges Helium's Linux packaging and moves the submodule to the newest Shields commit.
# Usage: sync.sh           take that commit from the submodule's origin
#        sync.sh --local   sync the submodule itself too, needs no GitHub repositories
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
sub=helium-chromium

for repo in . "$sub"; do
  if [ -n "$(git -C "$repo" status --porcelain --ignore-submodules)" ]; then
    echo "commit or stash your changes in $repo first" >&2; exit 1
  fi
done
if [ "${1:-}" = --local ]; then
  (cd "$sub" && ./devutils/sync_shields.py --brave-core "${BRAVE_CORE:-../../brave-core}")
else
  git -C "$sub" fetch -q origin shields
  git -C "$sub" merge -q --ff-only FETCH_HEAD
fi

git fetch -q --no-recurse-submodules https://github.com/imputnet/helium-linux.git main
if ! git merge-base --is-ancestor FETCH_HEAD HEAD; then
  git log --format='- %h %s' HEAD..FETCH_HEAD
  # Upstream moves the submodule all the time, ours always wins.
  git merge -q --no-commit --no-ff FETCH_HEAD >/dev/null 2>&1 || true
  git add "$sub"
  if [ -n "$(git diff --name-only --diff-filter=U)" ]; then
    echo "resolve these conflicts, then commit:" >&2
    git diff --name-only --diff-filter=U >&2; exit 1
  fi
  git commit -q -m "Merge Helium's Linux packaging"
fi
git add "$sub"
git diff --cached --quiet || git commit -q -m "shields: update helium-chromium"
git log --oneline -1
