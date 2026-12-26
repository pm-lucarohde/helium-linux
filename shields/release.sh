#!/usr/bin/env bash
# Builds the version for everyday use from the patched sources in build/src.
# Works in a copy, because domain and name substitution change the sources.
# Usage: release.sh prepare | build | install
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
export SHIELDS_TREE=release-src SHIELDS_ARGS=args.release.gn
tree="build/$SHIELDS_TREE"
target="${SHIELDS_INSTALL:-build/release/helium-shields}"

case "${1:-}" in
  prepare)
    [ ! -e "$tree" ] || { echo "$tree exists already, delete it first" >&2; exit 1; }
    mkdir "$tree.new"
    # Copies share their contents with the original until they change.
    find build/src -mindepth 1 -maxdepth 1 ! -name out ! -name .pc -print0 |
      xargs -0 -P 6 -n 4 cp -a --reflink=auto -t "$tree.new"
    mv "$tree.new" "$tree"
    # shellcheck disable=SC2016
    ./shields/run.sh bash -c '
      set -eo pipefail
      python3 helium-chromium/utils/mount.py mount "build/$SHIELDS_TREE" | tail -n 1
      if find "build/$SHIELDS_TREE/brave" -type l | grep -q .; then echo "still has links to the repository" >&2; exit 1; fi
      source scripts/shared.sh
      setup_environment
      _src_dir="$_build_dir/$SHIELDS_TREE" _namesubs_cache="$_build_dir/$SHIELDS_TREE-namesubs.tar"
      apply_domsub; helium_substitution; helium_apply_translations | tail -n 1; helium_version
      shields/gn.sh' ;;
  build)
    ./shields/run.sh shields/build.sh Default chrome ;;
  install)
    mkdir -p "$target/locales"
    while read -r file; do
      [ "$file" != chromedriver ] || continue
      # The xdg scripts are not part of the sources, the system has its own.
      case "$file" in xdg-*) [ -e "$tree/out/Default/$file" ] || { echo "left out: $file"; continue; } ;; esac
      cp -r --remove-destination "$tree/out/Default/$file" "$target/"
    done < package/runtime-files.txt
    cp "$tree"/out/Default/locales/*.pak "$target/locales/"
    cp package/helium-wrapper.sh "$target/helium-wrapper"
    # Own profile, so that the one of an installed Helium stays as it is.
    cat > "$target/helium-shields" <<'START'
#!/bin/sh
here="$(dirname "$(readlink -f "$0")")"
profile="${XDG_CONFIG_HOME:-$HOME/.config}/helium-shields"
# Crash reports would otherwise go to the folder of an installed Helium.
export BREAKPAD_DUMP_LOCATION="$profile/Crash Reports"
exec "$here/helium-wrapper" --user-data-dir="$profile" "$@"
START
    chmod +x "$target/helium-shields" "$target/helium-wrapper"
    ln -sf helium "$target/chrome"
    du -sh "$target" ;;
  *) sed -n 2,4p "$0"; exit 1 ;;
esac
