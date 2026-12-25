#!/usr/bin/env bash
# Runs quilt in build/src with Helium's settings. Usage: run.sh shields/q.sh <quilt args>
set -eo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
shopt -s expand_aliases
source helium-chromium/devutils/set_quilt_vars.sh
export QUILT_PATCHES="$PWD/helium-chromium/patches" QUILT_SERIES="$PWD/helium-chromium/patches/series"
export QUILT_NO_DIFF_INDEX=1 EDITOR=true
cd "build/${SHIELDS_TREE:-src}"
quilt "$@"
