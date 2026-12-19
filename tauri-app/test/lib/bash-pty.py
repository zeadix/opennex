"""Isolated interactive Bash for terminal-wrap.mjs. No network listener."""
import base64
import fcntl
import json
import os
import pty
import select
import struct
import sys
import tempfile
import termios


def resize(fd, msg):
    size = struct.pack("HHHH", msg["rows"], msg["cols"], 0, 0)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, size)


def bridge(fd):
    pending = b""
    while True:
        ready, _, _ = select.select([fd, 0], [], [])
        if fd in ready:
            output = os.read(fd, 65536)
            if not output:
                break
            os.write(1, output)
        if 0 in ready:
            data = os.read(0, 65536)
            if not data:
                break
            pending += data
            while b"\n" in pending:
                line, pending = pending.split(b"\n", 1)
                msg = json.loads(line)
                if "cols" in msg:
                    resize(fd, msg)
                else:
                    os.write(fd, base64.b64decode(msg["data"]))


with tempfile.TemporaryDirectory() as home:
    pid, fd = pty.fork()
    if pid == 0:
        os.chdir(home)
        resize(0, json.loads(sys.argv[1]))
        env = dict(TERM="xterm-256color", HOME=home, PATH="/bin:/usr/bin",
                   LANG="C.UTF-8", HISTFILE="/dev/null", PS1=sys.argv[2])
        if "--prompt-hook" in sys.argv:
            from pathlib import Path
            env["PROMPT_COMMAND"] = (Path(__file__).resolve().parents[2] /
                                     "src-tauri/src/bash-prompt.sh").read_text()
        os.execve("/bin/bash", ["bash", "--norc", "--noprofile", "-i"], env)
    try:
        bridge(fd)
    finally:
        os.close(fd)
        os.waitpid(pid, 0)
