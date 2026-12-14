"""TEMA sandbox entry point (docs/plans/stage-1.md, section E.3; first version, slice 1.1a).

Runs one job: reads ``request.json`` from the job's spool directory, runs the task, writes
``result.json`` there, and exits. The contract is ``src/platform/sandbox/contract.ts``; Node validates
every result again before anything is stored.

Started by the worker's process runner as ``python3 -I -S main.py <job directory>``: isolated mode
(no environment variables, no user site, no current directory on the path) and no ``site`` import, so
only the standard library is reachable. The runner has already put the process in a network namespace
without network, under an unprivileged user with no supplementary groups and no new privileges, and
under the resource limits of the request. This file adds none of that; it must not need any of it.

Only the ``echo`` task exists: it returns a UTF-8 text file as one chunk. The real tasks arrive in
slice 1.9 (``tasks/``). A failure is reported as a code from the contract, never as a message: no text
from the input crosses back except the echoed chunk itself, and nothing is printed.
"""

import errno
import hashlib
import json
import os
import re
import sys

CONTRACT_VERSION = 1
REQUEST_FILE = "request.json"
RESULT_FILE = "result.json"
# The worker's own limit on request.json; the request holds IDs, names, hashes and numbers only.
MAX_REQUEST_BYTES = 64 * 1024
FILE_NAME_RE = re.compile(r"^[a-z0-9_.-]{1,64}$")
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
JOB_ID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
# What the spool rules prescribe for files the sandbox creates (mode 0660 in a setgid directory).
SPOOL_UMASK = 0o007


class Failure(Exception):
    """A contract failure code (SANDBOX_FAILURES in contract.ts)."""

    def __init__(self, reason):
        super().__init__(reason)
        self.reason = reason


def read_file(job_dir, name, max_bytes):
    """Reads a regular file of the job directory without following a link, at most max_bytes."""
    if not FILE_NAME_RE.match(name) or name in (".", ".."):
        raise Failure("contract_violation")
    fd = os.open(os.path.join(job_dir, name), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        st = os.fstat(fd)
        if not (st.st_mode & 0o170000 == 0o100000):
            raise Failure("contract_violation")
        if st.st_size > max_bytes:
            raise Failure("output_cap")
        chunks = []
        remaining = st.st_size
        while remaining > 0:
            chunk = os.read(fd, min(remaining, 1 << 20))
            if not chunk:
                break
            chunks.append(chunk)
            remaining -= len(chunk)
        return b"".join(chunks)
    finally:
        os.close(fd)


def task_echo(job_dir, request):
    ref = request["input"]["file"]
    limits = request["limits"]
    data = read_file(job_dir, ref["name"], limits["maxOutputBytes"])
    if len(data) != ref["sizeBytes"] or hashlib.sha256(data).hexdigest() != ref["sha256"]:
        raise Failure("contract_violation")
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        raise Failure("corrupt") from None
    if len(text) > limits["maxSegmentChars"] or limits["maxSegments"] < 1:
        raise Failure("output_cap")
    return {
        "parser": "echo",
        "parserVersion": "1",
        "pageCount": 1,
        "flags": [],
        "chunks": [
            {
                "ordinal": 1,
                "locator": {"kind": "typed", "paragraph": 1},
                "text": text,
                "hidden": False,
                "flags": [],
            }
        ],
    }


TASKS = {"echo": task_echo}


def load_request(job_dir):
    raw = read_file(job_dir, REQUEST_FILE, MAX_REQUEST_BYTES)
    request = json.loads(raw.decode("utf-8"))
    if (
        not isinstance(request, dict)
        or request.get("v") != CONTRACT_VERSION
        or not isinstance(request.get("jobId"), str)
        or not JOB_ID_RE.match(request["jobId"])
        or not isinstance(request.get("kind"), str)
    ):
        raise Failure("contract_violation")
    file_ref = request.get("input", {}).get("file") if isinstance(request.get("input"), dict) else None
    if not isinstance(file_ref, dict) or not SHA256_RE.match(str(file_ref.get("sha256", ""))):
        raise Failure("contract_violation")
    return request


def write_result(job_dir, result):
    """Writes result.json: a new file, mode 0660 under the umask, renamed into place when complete."""
    body = json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    temp = os.path.join(job_dir, RESULT_FILE + ".tmp")
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o666)
    try:
        view = memoryview(body)
        while view:
            written = os.write(fd, view)
            view = view[written:]
    finally:
        os.close(fd)
    os.rename(temp, os.path.join(job_dir, RESULT_FILE))


def failure_reason(error):
    if isinstance(error, Failure):
        return error.reason
    if isinstance(error, MemoryError):
        return "resource_limit"
    if isinstance(error, OSError) and error.errno in (errno.EFBIG, errno.EMFILE, errno.ENFILE, errno.ENOSPC):
        return "resource_limit"
    if isinstance(error, (ValueError, KeyError, TypeError)):
        return "contract_violation"
    return "internal_error"


def main(argv):
    os.umask(SPOOL_UMASK)
    if len(argv) != 2:
        return 64
    job_dir = argv[1]
    job_id = None
    kind = None
    try:
        request = load_request(job_dir)
        job_id, kind = request["jobId"], request["kind"]
        task = TASKS.get(kind)
        if task is None:
            raise Failure("unsupported_type")
        result = {"v": CONTRACT_VERSION, "jobId": job_id, "kind": kind, "status": "ok", "output": task(job_dir, request)}
    except BaseException as error:  # noqa: BLE001 - every failure becomes a code, never a message
        if isinstance(error, (KeyboardInterrupt, SystemExit)):
            raise
        if job_id is None or kind is None:
            return 65
        result = {"v": CONTRACT_VERSION, "jobId": job_id, "kind": kind, "status": "failed", "reason": failure_reason(error)}
    try:
        write_result(job_dir, result)
    except BaseException as error:  # noqa: BLE001
        if isinstance(error, (KeyboardInterrupt, SystemExit)):
            raise
        # The full result could not be written (for example over the file-size limit): say why, briefly.
        try:
            os.unlink(os.path.join(job_dir, RESULT_FILE + ".tmp"))
        except OSError:
            pass
        failed = {"v": CONTRACT_VERSION, "jobId": job_id, "kind": kind, "status": "failed", "reason": failure_reason(error)}
        try:
            write_result(job_dir, failed)
        except BaseException:  # noqa: BLE001
            return 70
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
