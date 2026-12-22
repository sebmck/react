#!/usr/bin/env python3
"""Answers each line with a process id by the instructions it has used.

This is only for macOS. The number is that of the processor for all threads of
the process, so it doesn't include what else runs on the machine.
"""
import ctypes
import sys

library = ctypes.CDLL('/usr/lib/libSystem.dylib')
RUSAGE_INFO_V4 = 4
# struct rusage_info_v4 in <sys/resource.h>: a UUID, and then 64-bit numbers.
buffer = (ctypes.c_uint64 * 64)()
INSTRUCTIONS = 2 + 29

for line in sys.stdin:
    if library.proc_pid_rusage(int(line), RUSAGE_INFO_V4, buffer) != 0:
        sys.exit(f'There is no process {line.strip()}.')
    print(buffer[INSTRUCTIONS], flush=True)
