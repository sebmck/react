#!/usr/bin/env python3
"""Checks in which order run.py starts commands, in a queue of its own.

Each case lists commands as (when it's added, how, name, how long it takes), and the
order in which they have to start. A timing run must also never overlap with anything.
"""
import os
import subprocess
import sys
import tempfile
import time

RUN = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'run.py')
RECORD = 'import sys,time;f=open(sys.argv[1],"a");f.write(f"{time.time()} %s {sys.argv[2]}\\n")'

CASES = {
    'timing runs that wait go right after each other': (
        [(0, 'heavy', 'h1', 2), (1, 'timing', 't1', 1), (1.3, 'heavy', 'h2', 1),
         (1.6, 'timing', 't2', 1)],
        ['h1', 't1', 't2', 'h2'],
    ),
    'an urgent timing run goes before one that waits': (
        [(0, 'heavy', 'h1', 3), (1, 'timing', 't1', 1), (1.3, 'timing', 't2', 1),
         (1.6, 'urgent timing', 'u', 1)],
        ['h1', 'u', 't1', 't2'],
    ),
    'an urgent timing run goes next in a series': (
        [(0, 'timing', 't1', 3), (1, 'timing', 't2', 1), (1.3, 'heavy', 'h', 1),
         (1.6, 'urgent timing', 'u', 1)],
        ['t1', 'u', 't2', 'h'],
    ),
    'a timing run that waits joins after an urgent one': (
        [(0, 'urgent timing', 'u', 3), (1, 'heavy', 'h', 1), (1.3, 'timing', 't', 1)],
        ['u', 't', 'h'],
    ),
    'urgent work goes before the line, but not into a timing': (
        [(0, 'timing', 't', 3), (1, 'heavy', 'h', 1), (1.3, 'urgent heavy', 'u', 1)],
        [['t', 'u', 'h'], ['t', 'h', 'u']],
    ),
}


def run_case(commands):
    with tempfile.TemporaryDirectory() as folder:
        log = os.path.join(folder, 'log')
        start = time.time()
        processes = []
        for delay, how, name, duration in commands:
            time.sleep(max(0, start + delay - time.time()))
            script = '; '.join([
                f'{sys.executable} -c \'{RECORD % "start"}\' {log} {name}',
                f'sleep {duration}',
                f'{sys.executable} -c \'{RECORD % "end"}\' {log} {name}',
            ])
            env = {**os.environ, 'RUN_FOLDER': folder, 'URGENT': str(int('urgent' in how))}
            processes.append(subprocess.Popen(
                [sys.executable, RUN, how.split()[-1], 'sh', '-c', script],
                env=env, stderr=subprocess.DEVNULL))
        for process in processes:
            process.wait()
        # The process that keeps the locks notices that nobody waits.
        time.sleep(0.5)
        with open(log) as file:
            return [line.split()[1:] for line in file]


def find_overlap(events, commands):
    timings = {name for _, how, name, _ in commands if 'timing' in how}
    running = set()
    for event, name in events:
        if event == 'end':
            running.remove(name)
        else:
            if running and (name in timings or running & timings):
                return f'{name} started while {", ".join(running)} was running'
            running.add(name)
    return None


is_ok = True
for title, (commands, expected) in CASES.items():
    events = run_case(commands)
    order = [name for event, name in events if event == 'start']
    allowed = expected if isinstance(expected[0], list) else [expected]
    problem = find_overlap(events, commands)
    if problem is None and order not in allowed:
        problem = f'started as {", ".join(order)}'
    print(f'{"ok  " if problem is None else "FAIL"}  {title}'
          + ('' if problem is None else f': {problem}'))
    is_ok = is_ok and problem is None
sys.exit(0 if is_ok else 1)
