#!/usr/bin/env bash
# Runs a command in the development container with the repo mounted at /repo.
# CPUs 8, 10, 20 and 22 are left out: they raise machine check errors on this workstation.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cpus="${SHIELDS_CPUS:-0-7,9,11-19,21,23}"
tty=(); [ -t 0 ] && tty=(-t)
# --init passes signals on, otherwise the container outlives a stopped script.
# The memory limit makes a build fail before it can take down the desktop.
exec taskset -c "$cpus" podman run --rm -i "${tty[@]}" --init --userns=keep-id \
    --memory="${SHIELDS_MEMORY:-9g}" --memory-swap="${SHIELDS_MEMORY_SWAP:-11g}" \
    --security-opt label=disable --shm-size=2g \
    -v "$root:/repo" -v "$root/../brave-core:/brave-core:ro" \
    -e SHIELDS_TREE -e SHIELDS_JOBS \
    -w /repo helium-shields-dev:latest taskset -c "$cpus" "$@"
