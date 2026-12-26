#!/bin/bash
set -euxo pipefail

# disk space on free runners is limited, let's make some
# space while waiting for build tree extraction to finish
sudo rm -rf /usr/local/lib/android \
            /usr/local/.ghcup \
            /usr/lib/jvm \
            /usr/lib/google-cloud-sdk \
            /usr/lib/dotnet \
            /usr/share/swift

# linking with ThinLTO can need more than the 16 GB of these runners
if sudo fallocate -l 8G /swapfile-build; then
    sudo chmod 600 /swapfile-build
    sudo mkswap /swapfile-build
    sudo swapon /swapfile-build
fi
free -h
df -h /
