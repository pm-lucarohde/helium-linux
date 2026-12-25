#!/usr/bin/env bash
# Runs a command in a network of its own that only has localhost, which is also its DNS server.
exec unshare -rnm bash -c '
  ip link set lo up
  echo 0 > /proc/sys/net/ipv4/ip_unprivileged_port_start
  files=$(mktemp -d)
  echo "nameserver 127.0.0.1" > "$files/resolv.conf"
  echo "hosts: files dns" > "$files/nsswitch.conf"
  chmod -R a+rX "$files"
  for name in resolv.conf nsswitch.conf; do
    mount --bind "$files/$name" "$(readlink -f "/etc/$name")"
  done
  # The browser expects to be a normal user.
  exec unshare --map-user='"$(id -u)"' --map-group='"$(id -g)"' "$@"' bash "$@"
