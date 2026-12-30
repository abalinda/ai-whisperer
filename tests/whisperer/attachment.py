"""Exercise the generated Mac command against a private tmux server and real PTY."""
import os
import pty
import select
import subprocess
import sys
import tempfile
import time

os.environ.update(CMUXTERM_REPO_ROOT=os.getcwd())
subprocess.run([sys.argv[1]], check=True)
with tempfile.TemporaryDirectory(dir="/tmp") as tmp:
    os.environ.pop("TMUX", None)
    os.environ.pop("TMUX_PANE", None)
    os.environ.update(TMUX_TMPDIR=tmp, TERM="xterm-256color", HOME=tmp)

    def tmux(*args):
        return subprocess.check_output(["tmux", "-f", "/dev/null", *args], text=True).strip()

    def command(pid):
        return subprocess.check_output([sys.argv[1], pane, str(pid), created, tmp], text=True).strip()

    def commit(text):
        subprocess.run(["git", "-C", tmp, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
                        "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-qm", text], check=True)

    def snapshot():
        subprocess.run(["node", "whisperer/bridge/bridge.mjs", "--once"], check=True, timeout=10)

    subprocess.run(["git", "-C", tmp, "init", "-q"], check=True)
    commit("First")
    os.environ.update(SHELL="/bin/sh")
    tmux("new-session", "-d", "-s", "synthetic", "-c", tmp)
    try:
        pane, pid, created = tmux("split-window", "-c", tmp, "-d", "-P", "-F", "#{pane_id} #{pid} #{session_created}").split()
        snapshot()
        wrong = subprocess.run([sys.argv[1], pane, str(int(pid) + 1), created, tmp], capture_output=True, timeout=5)
        assert wrong.returncode == 1, "reused pane ID must fail closed"
        old = command(pid)
        commit("Second")
        stale = subprocess.run(["/bin/sh", "-c", old], capture_output=True, timeout=5)
        assert stale.returncode == 1 and b"stale pane" in stale.stderr
        snapshot()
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
        print("Passed reused-pane and changed-revision rejection, exact pane selection and session survival")
    finally:
        tmux("kill-server")
