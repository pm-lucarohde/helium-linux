#!/usr/bin/env bash
# Prepares build/src for development. Run inside the container: shields/run.sh shields/setup.sh
set -eo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
shopt -s expand_aliases
PS1=
set +u
source scripts/dev.sh

python3 "$_main_repo/utils/prune_binaries.py" --keep-build-dependencies "$_src_dir" "$_main_repo/pruning.list"
helium_resources
helium_version
___helium_mount
cd "$_src_dir"
quilt push -a --refresh
python3 "$_main_repo/utils/i18n_apply_shields.py" -t "$_src_dir"
