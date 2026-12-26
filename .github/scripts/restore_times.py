#!/usr/bin/env python3
"""Gives files back the fraction of a second that tar cut off, from `siso fs export`."""
import json
import os
import sys

SECOND = 10**9
restored = 0
state, old, new = sys.argv[1:4]
for entry in json.load(open(state, encoding='utf-8'))['entries']:
    time = int(entry.get('id', {}).get('mod_time', 0))
    path = entry['name'].replace(old, new, 1)
    if not time % SECOND or not os.path.lexists(path):
        continue
    info = os.lstat(path)
    if info.st_mtime_ns == time - time % SECOND:
        os.utime(path, ns=(info.st_atime_ns, time), follow_symlinks=False)
        restored += 1
print(f'restored the time of {restored} files')
