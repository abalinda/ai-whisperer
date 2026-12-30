"""Exercise the generated Mac command against a private tmux server and real PTY."""
import os
import pty
import select
import subprocess
import sys
import tempfile
import time

with tempfile.TemporaryDirectory(dir="/tmp") as tmp:
    os.environ.pop("TMUX", None)
    os.environ.pop("TMUX_PANE", None)
    os.environ.update(TMUX_TMPDIR=tmp, TERM="xterm-256color", HOME=tmp)

    def tmux(*args):
        return subprocess.check_output(["tmux", "-f", "/dev/null", *args], text=True).strip()

    def command(pid):
        return subprocess.check_output([sys.argv[1], pane, str(pid), created], text=True).strip()

    tmux("new-session", "-d", "-s", "synthetic")
    try:
        pane, pid, created = tmux("split-window", "-d", "-P", "-F", "#{pane_id} #{pid} #{session_created}").split()
        stale = subprocess.run(["/bin/sh", "-c", command(int(pid) + 1)], capture_output=True, timeout=5)
        assert stale.returncode == 1 and b"stale pane" in stale.stderr
        attach = command(pid)
        child, fd = pty.fork()
        if child == 0:
            os.execl("/bin/sh", "sh", "-c", attach)
        try:
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline:
                if select.select([fd], [], [], 0.25)[0]:
                    if not os.read(fd, 8192):
                        break
                    if tmux("list-clients", "-F", "#{pane_id}") == pane:
                        break
            assert tmux("list-clients", "-F", "#{pane_id}") == pane, "wrong pane or no client"
        finally:
            os.close(fd)
            os.waitpid(child, 0)
        assert tmux("has-session", "-t", "=synthetic") == ""
        print("Passed stale rejection, exact pane selection and session survival")
    finally:
        tmux("kill-server")
