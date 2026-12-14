"""Test probe for the process sandbox (tests/sandbox-spool-permissions.test.ts, slice 1.1a).

Started by ProcessSandboxRunner in place of the real entry point, exactly as the real one is
(``python3 -I -S probe.py <job directory>``). It reads the name of one probe from ``probe.txt`` in the
job directory (or, when started through ``run()``, from the input file the request names), tries what
the probe names, and writes what happened to ``result.json``, which is not a contract result. It never
prints. Every probe reports facts (numbers, error names), never file contents.
"""

import ctypes
import errno
import json
import os
import resource
import socket
import sys
import time

PR_GET_PDEATHSIG = 2
CLONE_NEWUSER = 0x10000000


def err_name(e):
    return errno.errorcode.get(e.errno, str(e.errno)) if isinstance(e, OSError) and e.errno else type(e).__name__


def identity(_job_dir, _arg):
    status = {}
    with open("/proc/self/status", encoding="ascii") as f:
        for line in f:
            key, _, value = line.partition(":")
            if key in ("NoNewPrivs", "CapInh", "CapPrm", "CapEff", "CapBnd", "CapAmb", "Seccomp"):
                status[key] = value.strip()

    def limit(r):
        return list(resource.getrlimit(r))

    return {
        "uid": os.getuid(),
        "euid": os.geteuid(),
        "gid": os.getgid(),
        "egid": os.getegid(),
        "groups": os.getgroups(),
        "status": status,
        "rlimits": {
            "as": limit(resource.RLIMIT_AS),
            "cpu": limit(resource.RLIMIT_CPU),
            "fsize": limit(resource.RLIMIT_FSIZE),
            "nofile": limit(resource.RLIMIT_NOFILE),
            "core": limit(resource.RLIMIT_CORE),
            "nproc": limit(resource.RLIMIT_NPROC),
        },
        "isolated": sys.flags.isolated,
        "no_site": sys.flags.no_site,
        "env": sorted(os.environ.keys()),
        "umask": oct(os.umask(0o007)),
        "pdeathsig": pdeathsig(),
        "cwd": os.getcwd(),
        "job_dir": _job_dir,
    }


def pdeathsig():
    """The parent-death signal of this process (PR_GET_PDEATHSIG), 0 when none is set."""
    value = ctypes.c_int(0)
    ctypes.CDLL(None, use_errno=True).prctl(PR_GET_PDEATHSIG, ctypes.byref(value), 0, 0, 0)
    return value.value


def net(_job_dir, _arg):
    out = {}
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(3)
    try:
        s.connect(("1.1.1.1", 80))
        out["connect"] = "connected"
    except OSError as e:
        out["connect"] = err_name(e)
    finally:
        s.close()
    try:
        socket.getaddrinfo("example.com", 443)
        out["dns"] = "resolved"
    except socket.gaierror as e:
        out["dns"] = "gaierror"
        out["dns_code"] = e.errno
    except OSError as e:
        out["dns"] = err_name(e)
    out["interfaces"] = sorted(name for _, name in socket.if_nameindex())
    return out


def unix(_job_dir, path):
    """Connects to one Unix socket on a file-system path."""
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(3)
    try:
        s.connect(path)
        return {"connect": "connected"}
    except OSError as e:
        return {"connect": err_name(e)}
    finally:
        s.close()


def unix_host(job_dir, _arg):
    """Tries every Unix socket path the test listed in hostsockets.txt (the host's /proc/net/unix)."""
    with open(os.path.join(job_dir, "hostsockets.txt"), encoding="utf-8") as f:
        paths = [line.rstrip("\n") for line in f if line.strip()]
    reached = []
    for path in paths:
        addr = "\0" + path[1:] if path.startswith("@") else path
        for kind in (socket.SOCK_STREAM, socket.SOCK_DGRAM, socket.SOCK_SEQPACKET):
            s = socket.socket(socket.AF_UNIX, kind)
            s.settimeout(1)
            try:
                s.connect(addr)
                reached.append(path)
                break
            except OSError:
                pass
            finally:
                s.close()
    return {"total": len(paths), "reached": reached}


def userns(_job_dir, _arg):
    """Tries to create a user namespace (which would give back every capability inside it)."""
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.unshare(CLONE_NEWUSER) == 0:
        return {"newuser": "ok"}
    return {"newuser": errno.errorcode.get(ctypes.get_errno(), str(ctypes.get_errno()))}


def procview(_job_dir, _arg):
    """Which processes this one can see in /proc: live ones, and any of another user.

    A zombie of the sandbox user (an earlier job's process that init has not reaped yet) may still be
    listed; it runs nothing, so only live processes count as seen."""
    try:
        pids = [n for n in os.listdir("/proc") if n.isdigit()]
    except OSError as e:
        return {"proc": err_name(e)}
    live, foreign = [], 0
    for pid in pids:
        try:
            with open(f"/proc/{pid}/status", encoding="utf-8") as f:
                fields = dict(line.split(":", 1) for line in f if ":" in line)
        except OSError:
            continue
        if int(fields["Uid"].split()[0]) != os.getuid():
            foreign += 1
        if fields["State"].strip()[:1] != "Z":
            live.append(pid)
    return {
        "pids": len(live),
        "self_only": live == [str(os.getpid())],
        "init_visible": "1" in pids,
        "foreign": foreign,
    }


TMP_DIRS = ("/tmp", "/dev/shm", "/var/tmp")


def tmp_write(_job_dir, name):
    """Leaves a file in each shared temporary directory, for a later job to find."""
    out = {}
    for d in TMP_DIRS:
        try:
            with open(os.path.join(d, name), "w", encoding="ascii") as f:
                f.write("left by an earlier job")
            out[d] = "written"
        except OSError as e:
            out[d] = err_name(e)
    return out


def tmp_read(_job_dir, name):
    out = {}
    for d in TMP_DIRS:
        try:
            with open(os.path.join(d, name), encoding="ascii") as f:
                f.read()
            out[d] = "read"
        except OSError as e:
            out[d] = err_name(e)
    return out


def deep(job_dir, arg):
    """Builds a directory tree deeper than PATH_MAX inside the job directory, one chdir at a time."""
    os.chdir(job_dir)
    made = 0
    for _ in range(int(arg)):
        os.mkdir("d")
        os.chdir("d")
        made += 1
    return {"made": made}


def parent(job_dir, _arg):
    """Tries to use the directory above the job directory: list it, plant a file, move the job away."""
    up = os.path.dirname(os.path.abspath(job_dir))
    out = {}
    try:
        os.listdir(up)
        out["list"] = "ok"
    except OSError as e:
        out["list"] = err_name(e)
    try:
        fd = os.open(os.path.join(up, "planted-by-sandbox"), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o660)
        os.close(fd)
        out["plant"] = "ok"
    except OSError as e:
        out["plant"] = err_name(e)
    try:
        os.rename(job_dir, job_dir + ".moved")
        os.rename(job_dir + ".moved", job_dir)
        out["rename"] = "ok"
    except OSError as e:
        out["rename"] = err_name(e)
    return out


def read_file(_job_dir, path):
    try:
        with open(path, "rb") as f:
            f.read(1)
        return {"read": "ok"}
    except OSError as e:
        return {"read": err_name(e)}


def write_file(_job_dir, path):
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        os.close(fd)
        return {"write": "ok"}
    except OSError as e:
        return {"write": err_name(e)}


def memory(_job_dir, _arg):
    try:
        block = bytearray(1024 * 1024 * 1024)
        return {"allocated": len(block)}
    except MemoryError:
        return {"allocated": "MemoryError"}


def fsize(job_dir, _arg):
    limit = resource.getrlimit(resource.RLIMIT_FSIZE)[0]
    fd = os.open(os.path.join(job_dir, "big.bin"), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o660)
    written = 0
    try:
        chunk = b"\0" * 65536
        while written <= limit + len(chunk):
            written += os.write(fd, chunk)
        return {"written": written, "limit": limit}
    except OSError as e:
        return {"error": err_name(e), "written": written, "limit": limit}
    finally:
        os.close(fd)


def nofile(_job_dir, _arg):
    fds = []
    try:
        while len(fds) < 100000:
            fds.append(os.open("/dev/null", os.O_RDONLY))
        return {"opened": len(fds)}
    except OSError as e:
        return {"error": err_name(e), "opened": len(fds)}
    finally:
        for fd in fds:
            os.close(fd)


def cpu(_job_dir, _arg):
    n = 0
    while True:
        n += 1


def sleep(_job_dir, _arg):
    time.sleep(3600)
    return {}


def stray(_job_dir, _arg):
    """Leaves a child behind in a new session (outside the job's process group), then exits."""
    pid = os.fork()
    if pid == 0:
        os.setsid()
        time.sleep(3600)
        os._exit(0)
    return {"child": pid}


def spool(job_dir, _arg):
    """Reads what the worker wrote and leaves a result and an artifact directory, as a task would."""
    with open(os.path.join(job_dir, "input.txt"), "rb") as f:
        size = len(f.read())
    os.mkdir(os.path.join(job_dir, "artifacts"))
    with open(os.path.join(job_dir, "artifacts", "page-1.bin"), "wb") as f:
        f.write(b"\1" * 16)
    return {"input_bytes": size}


PROBES = {
    "identity": identity,
    "net": net,
    "unix": unix,
    "unixhost": unix_host,
    "userns": userns,
    "procview": procview,
    "tmpwrite": tmp_write,
    "tmpread": tmp_read,
    "deep": deep,
    "parent": parent,
    "read": read_file,
    "write": write_file,
    "memory": memory,
    "fsize": fsize,
    "nofile": nofile,
    "cpu": cpu,
    "sleep": sleep,
    "stray": stray,
    "spool": spool,
}


def probe_name(job_dir):
    """probe.txt when the test wrote one (spawnEntry); else the input file of request.json (run())."""
    direct = os.path.join(job_dir, "probe.txt")
    if os.path.exists(direct):
        path = direct
    else:
        with open(os.path.join(job_dir, "request.json"), encoding="utf-8") as f:
            path = os.path.join(job_dir, json.load(f)["input"]["file"]["name"])
    with open(path, encoding="ascii") as f:
        return f.read().strip().partition(" ")


def main(argv):
    os.umask(0o007)
    job_dir = argv[1]
    name, _, arg = probe_name(job_dir)
    out = PROBES[name](job_dir, arg)
    tmp = os.path.join(job_dir, "result.json.tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o660)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(out, f)
    os.rename(tmp, os.path.join(job_dir, "result.json"))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
