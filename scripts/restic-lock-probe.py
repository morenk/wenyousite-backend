#!/usr/bin/env python3
"""仅输出固定分类，不记录原生锁、仓库路径或 restic 错误正文。"""
import json
import os
import re
import socket
import subprocess
import time


def read(deadline, *args):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise TimeoutError
    result = subprocess.run(["restic", "--no-lock", "--no-cache", *args],
                            capture_output=True, check=True, timeout=remaining)
    if result.stderr:
        raise ValueError("unexpected_diagnostics")
    return result.stdout


def classify():
    deadline = time.monotonic() + 8
    ids = read(deadline, "list", "locks").splitlines()
    if not ids:
        return "clear"
    if any(not re.fullmatch(rb"[0-9a-f]{64}", item) for item in ids):
        raise ValueError("invalid_listing")
    if len(ids) != 1:
        return "multiple"
    lock = json.loads(read(deadline, "cat", "lock", ids[0].decode("ascii")))
    pid, host, exclusive = lock["pid"], lock["hostname"], lock["exclusive"]
    if (type(pid) is not int or not 0 < pid < 2**31 or
            not isinstance(host, str) or not host or type(exclusive) is not bool):
        raise ValueError("invalid_owner")
    if host != socket.gethostname():
        return "foreign"
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return "orphan_exclusive" if exclusive else "orphan_shared"
    # PID 可能已复用，存在并不能证明持锁人身份。
    return "pid_present"


if __name__ == "__main__":
    try:
        print(classify())
    except (OSError, KeyError, ValueError, TypeError, subprocess.SubprocessError):
        raise SystemExit(1) from None
