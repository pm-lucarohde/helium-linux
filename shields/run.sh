#!/usr/bin/env bash
# Runs a command in the development container with the repo mounted at /repo.
# CPUs 8, 10, 20 and 22 are left out: they raise machine check errors on this workstation.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cpus="${SHIELDS_CPUS:-0-7,9,11-19,21,23}"
tty=(); [ -t 0 ] && tty=(-t)
# The build tools ignore SIGTERM, so the container has to be killed explicitly.
# Otherwise it outlives a stopped script. Finished build steps are kept.
name="helium-shields-$$"
trap 'podman kill "$name" >/dev/null 2>&1 || true' EXIT
trap 'exit 143' INT TERM HUP

# The memory limit and the OOM score make a build fail before it can take down the desktop.
taskset -c "$cpus" podman run --rm -i "${tty[@]}" --init --oom-score-adj=1000 --name "$name" --userns=keep-id \
    --memory="${SHIELDS_MEMORY:-10g}" --memory-swap="${SHIELDS_MEMORY_SWAP:-12g}" \
    --security-opt label=disable --shm-size=2g \
    -v "$root:/repo" -v "$root/../brave-core:/brave-core:ro" \
    -e SHIELDS_TREE -e SHIELDS_JOBS -e SHIELDS_ARGS \
    -w /repo helium-shields-dev:latest taskset -c "$cpus" "$@" <&0 &
wait $!
