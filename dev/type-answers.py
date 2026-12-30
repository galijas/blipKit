"""Runs a command in a terminal and answers its questions, for test-install.sh.

Usage: type-answers.py no|vanish COMMAND...
"no" answers no to "Did it work?". "vanish" kills the command at that question,
as if the connection was lost.
"""
import os
import pty
import signal
import sys

what, command = sys.argv[1], sys.argv[2:]
pid, terminal = pty.fork()
if pid == 0:
    os.execvp(command[0], command)
seen = ''
while True:
    try:
        data = os.read(terminal, 4096).decode(errors='replace')
    except OSError:
        break
    if not data:
        break
    sys.stdout.write(data)
    seen += data
    for question, answer in (('Paste it', '\n'), ('Continue?', 'yes\n'), ('Did it work?', None)):
        if question in seen and seen.rstrip().endswith((':', ']')):
            seen = ''
            if answer:
                os.write(terminal, answer.encode())
            elif what == 'no':
                os.write(terminal, b'no\n')
            else:
                os.kill(pid, signal.SIGKILL)
os.waitpid(pid, 0)
