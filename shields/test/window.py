#!/usr/bin/env python3
"""Clicks through the button and the panel in a real window and takes pictures.

Runs on a virtual screen. Usage, inside of the container:
xvfb-run -s "-screen 0 1100x900x24" python3 window.py <browser> <profile> <pictures> [flags]
"""
import ctypes
import http.server
import subprocess
import sys
import threading
import time

BROWSER, PROFILE, PICTURES, *FLAGS = sys.argv[1:]
PAGE = b'''<!doctype html><title>News</title><h1>News</h1><p>Text</p>
<div id=box style="width:300px;height:80px;background:#fc8">Element</div>
<script src="http://securepubads.g.doubleclick.net/tag/js/gpt.js"></script>
<script src="http://static.criteo.net/js/ld/publishertag.js"></script>
<img src="http://sb.scorecardresearch.com/p?c1=2">'''


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header('content-type', 'text/html')
        self.end_headers()
        self.wfile.write(PAGE)

    def log_message(self, *args):
        pass


server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
threading.Thread(target=server.serve_forever, daemon=True).start()

x11, xtst = ctypes.CDLL('libX11.so.6'), ctypes.CDLL('libXtst.so.6')
x11.XOpenDisplay.restype = ctypes.c_void_p
display = ctypes.c_void_p(x11.XOpenDisplay(None))


def click(x, y, button=1, pause=1.5):
    xtst.XTestFakeMotionEvent(display, -1, x, y, 0)
    x11.XSync(display, 0)
    time.sleep(0.3)
    for down in (1, 0):
        xtst.XTestFakeButtonEvent(display, button, down, 0)
        x11.XSync(display, 0)
        time.sleep(0.08)
    time.sleep(pause)


def picture(name):
    subprocess.run(['import', '-window', 'root', f'{PICTURES}/{name}.png'], check=True)


browser = subprocess.Popen([
    BROWSER, f'--user-data-dir={PROFILE}', '--no-first-run', '--ozone-platform=x11', '--no-sandbox',
    '--window-position=0,0', '--window-size=1100,900', '--lang=de',
    f'--host-resolver-rules=MAP * 127.0.0.1:{server.server_port}', *FLAGS, 'http://news.example/'
], stdout=subprocess.DEVNULL, stderr=open(f'{PICTURES}/window.log', 'w'))
time.sleep(14)
picture('window-0')
# Steps come from standard input: "click x y [button]", "picture name", "wait seconds",
# "film name x y": click and take 15 pictures right after it
for line in sys.stdin:
    command, *rest = line.split() or ['']
    if command == 'click':
        click(*map(int, rest))
    elif command == 'picture':
        picture(rest[0])
    elif command == 'film':
        click(int(rest[1]), int(rest[2]), pause=0)
        for i in range(15):
            subprocess.run(['import', '-window', 'root', '-crop', '440x700+660+30', '+repage',
                            f'{PICTURES}/window-film-{rest[0]}-{i:02}.png'], check=True)
    elif command == 'wait':
        time.sleep(float(rest[0]))
print('running' if browser.poll() is None else f'exited with {browser.returncode}')
browser.terminate()
