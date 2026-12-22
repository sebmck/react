#!/usr/bin/env python3
"""Answers each line with a process id by the instructions it has used.

The number is that of the processor for all threads of the process, so it doesn't
include what else runs on the machine. Only the difference between two answers means
something. On Linux, it starts at 0 with the first question about a process.

Linux needs `perf`, and `sudo` for it without a password, because reading the
counters is only for administrators there.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile

INTERVAL_MS = 50
# Only on a Mac: also the time, cycles and energy, as JSON.
IS_EVERYTHING = sys.argv[1:] == ['all']


def create_mac_reader():
    import ctypes

    library = ctypes.CDLL('/usr/lib/libSystem.dylib')
    rusage_info_v6 = 6
    # struct rusage_info_v6 in <sys/resource.h>: a UUID, and then 64-bit numbers.
    buffer = (ctypes.c_uint64 * 80)()
    timebase = (ctypes.c_uint32 * 2)()
    library.mach_timebase_info(timebase)

    def read(process_id):
        if library.proc_pid_rusage(process_id, rusage_info_v6, buffer) != 0:
            sys.exit(f'There is no process {process_id}.')
        if not IS_EVERYTHING:
            return buffer[31]
        return json.dumps({
            # In the program and in the system.
            'nanoseconds': (buffer[2] + buffer[3]) * timebase[0] / timebase[1],
            'instructions': buffer[31],
            'cycles': buffer[32],
            'nanojoules': buffer[42],
        })

    return read


class PerfCounter:
    """Runs `perf stat` until the process is gone.

    It prints what was used since its last line, and that adds up to the total. For an
    exact number, it stops counting, and two lines later there's nothing left to add.
    New threads of the process are counted too.
    """

    def __init__(self, process_id):
        self.process_id = process_id
        self.total = 0
        folder = tempfile.mkdtemp()
        control_path = os.path.join(folder, 'control')
        ack_path = os.path.join(folder, 'ack')
        os.mkfifo(control_path)
        os.mkfifo(ack_path)
        # Opened for both directions, so that this doesn't wait for the other side.
        self.control = os.fdopen(os.open(control_path, os.O_RDWR), 'wb', 0)
        self.ack = os.fdopen(os.open(ack_path, os.O_RDWR), 'rb', 0)
        self.perf = subprocess.Popen(
            [
                'sudo', '-n', 'perf', 'stat', '-e', 'instructions:u',
                '-p', str(process_id), '-x', ',', '-I', str(INTERVAL_MS),
                '-D', '-1', '--control', f'fifo:{control_path},{ack_path}',
            ],
            # It writes its numbers there.
            stderr=subprocess.PIPE,
            text=True,
            # Ctrl+C is only for this script.
            start_new_session=True,
        )
        self.read_line()
        # Both sides have opened these, so they don't need a name anymore.
        shutil.rmtree(folder)
        self.send('enable')

    def send(self, command):
        self.control.write(command.encode() + b'\n')
        answer = b''
        while not answer.endswith(b'\n'):
            answer += self.ack.read(1)

    def read_line(self):
        for line in self.perf.stderr:
            fields = line.strip().split(',')
            if len(fields) > 3 and fields[3].startswith('instructions'):
                # If the process did nothing, there's a text instead of a number.
                self.total += int(fields[1]) if fields[1].isdigit() else 0
                return
            if line.strip() and not line.startswith('Events'):
                sys.stderr.write(line)
        sys.exit(f'perf can\'t count what process {self.process_id} does.')

    def read(self):
        self.send('disable')
        # Lines from before this can still be there, so it needs one that's empty.
        previous = None
        while previous != self.total:
            previous = self.total
            self.read_line()
            self.read_line()
        self.send('enable')
        return self.total


def create_linux_reader():
    counters = {}

    def read(process_id):
        if process_id not in counters:
            counters[process_id] = PerfCounter(process_id)
        return counters[process_id].read()

    return read


read_counter = (
    create_mac_reader() if sys.platform == 'darwin' else create_linux_reader()
)
for request in sys.stdin:
    print(read_counter(int(request)), flush=True)
