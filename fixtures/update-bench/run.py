#!/usr/bin/env python3
"""Shares one machine between everyone who works on it, so that timings are right.

  run.py heavy <command>    Tests, builds and random apps. Only a few run at once.
  run.py timing <command>   Anything that measures time. Nothing else runs then.

Commands start in the order they came. The locks belong to the command itself, so
they're released however it ends.
"""
import fcntl
import os
import sys
import time

# Most heavy commands use more than one core.
SLOTS = max(1, os.cpu_count() * 2 // 5)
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


if len(sys.argv) < 3 or sys.argv[1] not in ('heavy', 'timing'):
    sys.exit(__doc__)
kind, command = sys.argv[1], sys.argv[2:]
os.makedirs(FOLDER, exist_ok=True)
start = time.time()

# Whoever has the gate is next. A timing run keeps it, so that nothing starts.
gate = open_lock('gate')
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
for lock in locks:
    os.set_inheritable(lock, True)
os.execvp(command[0], command)
