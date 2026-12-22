#!/usr/bin/env python3
"""Shares one machine between everyone who works on it, so that timings are right.

  run.py heavy <command>    Tests, builds and random apps. Only a few run at once.
  run.py low <command>      The same, but only starts when nobody else waits.
  run.py timing <command>   Anything that measures time. Nothing else runs then.

Commands start in the order they came. One that takes too long is stopped, because
all the others wait for it: a timing run after 4 minutes, the others after 20.

Most of the machine is idle while a timing run waits for everything else to be done.
So the timing runs that wait at that moment go right after each other.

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
FOLDER = os.environ.get('RUN_FOLDER', '/tmp/react-run-slots')
# A new timing run doesn't join the others after this, because everyone else waits.
MAX_TIMING_SERIES = 10 * 60
# If no timing run starts for this long, the machine isn't kept quiet anymore.
MAX_TIMING_PAUSE = 5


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


def take(name):
    lock = open_lock(name)
    fcntl.flock(lock, fcntl.LOCK_EX)
    return lock


def take_when_nothing_urgent_waits(name):
    while True:
        urgent, lock = open_lock('timing-urgent'), open_lock(name)
        is_taken = try_lock(urgent) and try_lock(lock)
        os.close(urgent)
        if is_taken:
            return lock
        os.close(lock)
        time.sleep(0.2)


def find_series():
    """Returns the process that keeps the machine quiet and since when, or none."""
    series = open_lock('timing-series')
    try:
        if try_lock(series):
            return None
        keeper, start = os.pread(series, 100, 0).split()
        return int(keeper), float(start)
    finally:
        os.close(series)


def start_series(slots):
    """Takes all slots, for a new process that has them while timing runs wait."""
    for slot in slots:
        fcntl.flock(slot, fcntl.LOCK_EX)
    series = take('timing-series')
    is_ready, set_ready = os.pipe()
    if os.fork() != 0:
        os.close(set_ready)
        os.read(is_ready, 1)
        for lock in [*slots, series, is_ready]:
            os.close(lock)
        return
    # This process lives longer than the command, so it can't keep anything else open,
    # such as its output or the locks of this timing run.
    os.setsid()
    os.ftruncate(series, 0)
    os.pwrite(series, f'{os.getpid()} {time.time()}'.encode(), 0)
    kept = {*slots, series, set_ready}
    for file in range(1024):
        if file not in kept:
            try:
                os.close(file)
            except OSError:
                pass
    os.close(set_ready)
    last_run = time.time()
    while True:
        lines = [open_lock('timing-gate'), open_lock('timing-urgent')]
        running = open_lock('timing-running')
        if not try_lock(running):
            last_run = time.time()
        # A timing run that waits may be behind a command that waits for a slot. Then
        # it can't start before this process ends.
        is_stuck = time.time() - last_run > MAX_TIMING_PAUSE
        if is_stuck or all([try_lock(line) for line in lines]):
            os._exit(0)
        for lock in [*lines, running]:
            os.close(lock)
        time.sleep(0.2)


def wait_until_quiet(slots, is_urgent):
    """Waits for its turn, and until nothing else runs. Returns what it has to keep."""
    if is_urgent:
        locks = [take('timing-urgent'), take('timing-running')]
        if find_series() is None:
            start_series(slots)
        return locks
    line = take('timing-gate')
    gate = None
    while True:
        running = take_when_nothing_urgent_waits('timing-running')
        series = find_series()
        if series is not None:
            keeper, start = series
            if gate is not None or time.time() - start < MAX_TIMING_SERIES:
                break
            os.kill(keeper, signal.SIGTERM)
            # Otherwise an urgent one could start now, and still count on it.
            os.close(take('timing-series'))
        elif gate is not None:
            start_series(slots)
            # Something urgent may have come meanwhile, and goes first.
            os.close(running)
            continue
        # Stand in line with everything else.
        os.close(running)
        gate = take('gate')
    if gate is not None:
        os.close(gate)
    return [line, running]


if len(sys.argv) < 3 or sys.argv[1] not in TIME_LIMITS:
    sys.exit(__doc__)
kind, command = sys.argv[1], sys.argv[2:]
is_urgent = os.environ.pop('URGENT', '') == '1'
minutes = float(os.environ.pop('MINUTES', TIME_LIMITS[kind] / 60))
os.makedirs(FOLDER, exist_ok=True)
start = time.time()

slots = [open_lock(f'slot-{i}') for i in range(SLOTS)]
if kind == 'timing':
    timing_locks = wait_until_quiet(slots, is_urgent)
    # Let the machine calm down.
    time.sleep(3)
else:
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
    slot = wait_for_slot(slots)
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
