#!/usr/bin/env python3
"""Shares one machine between everyone who works on it, so that timings are right.

  run.py heavy <command>    Tests, builds and random apps. Only a few run at once.
  run.py low <command>      The same, but only starts when nobody else waits.
  run.py timing <command>   Anything that measures time. Nothing else runs then.

Commands start in the order they came. One that takes too long is stopped, because
all the others wait for it: a timing run after 4 minutes, the others after 20.

  URGENT=1     Go before everyone who waits. Never while something is measured.
  MINUTES=30   Another limit, for example to measure many things in one go.
"""
import fcntl
import os
import signal
import subprocess
import sys
import time

# Most heavy commands use more than one core, but not all the time.
SLOTS = max(1, os.cpu_count() * 3 // 5)
TIME_LIMITS = {'heavy': 20 * 60, 'low': 20 * 60, 'timing': 4 * 60}
FOLDER = '/tmp/react-run-slots'


def open_lock(name):
    return os.open(os.path.join(FOLDER, name), os.O_CREAT | os.O_RDWR, 0o644)


def try_lock(lock):
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return True
    except BlockingIOError:
        return False


def wait_for_slot(slots):
    while True:
        for slot in slots:
            if try_lock(slot):
                return slot
        time.sleep(0.2)


if len(sys.argv) < 3 or sys.argv[1] not in TIME_LIMITS:
    sys.exit(__doc__)
kind, command = sys.argv[1], sys.argv[2:]
is_urgent = os.environ.pop('URGENT', '') == '1'
minutes = float(os.environ.pop('MINUTES', TIME_LIMITS[kind] / 60))
os.makedirs(FOLDER, exist_ok=True)
start = time.time()

# Whoever has the gate is next. A timing run keeps it, so that nothing starts.
gate = open_lock('gate')
if is_urgent:
    # The gate only decides who's next. The slots still keep timings alone.
    pass
elif kind == 'low':
    # This only works if nobody else has the gate, or waits for it.
    while not try_lock(gate):
        time.sleep(1)
else:
    fcntl.flock(gate, fcntl.LOCK_EX)
slots = [open_lock(f'slot-{i}') for i in range(SLOTS)]
if kind == 'timing':
    for slot in slots:
        fcntl.flock(slot, fcntl.LOCK_EX)
    locks = [gate, *slots]
    # Let the machine calm down.
    time.sleep(3)
else:
    locks = [wait_for_slot(slots)]
    os.close(gate)

waited = time.time() - start
if waited > 5:
    print(f'run.py: waited {waited:.0f} s', file=sys.stderr)

# It gets its own group, so that what it started stops with it.
process = subprocess.Popen(command, start_new_session=True)


def stop(*_):
    try:
        os.killpg(process.pid, signal.SIGTERM)
    except ProcessLookupError:
        pass


for name in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
    signal.signal(name, stop)
try:
    code = process.wait(minutes * 60)
except subprocess.TimeoutExpired:
    print(f'run.py: stopped after {minutes:.0f} minutes, split it', file=sys.stderr)
    stop()
    process.wait()
    code = 124
sys.exit(code if code >= 0 else 128 - code)
