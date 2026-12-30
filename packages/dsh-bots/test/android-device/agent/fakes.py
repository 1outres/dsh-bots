import shlex
from xml.sax.saxutils import quoteattr

from dsh_android_device.commands import Result


class Clock:
    def __init__(self):
        self.time = 0.0

    def now(self):
        return self.time

    def sleep(self, seconds):
        self.time += seconds


class Power:
    def __init__(self, now="running"):
        self.now = now

    def state(self):
        return self.now

    def start(self, _):
        started = self.now == "stopped"
        self.now = "running"
        return {"state": "running", "started": started}


class Commands:

    def __init__(self, answers):
        self.answers = answers
        self.calls = []
        self.timeouts = []

    def run(self, argv, timeout):
        line = " ".join(argv)
        self.calls.append(line)
        self.timeouts.append(timeout)
        for part, answer in self.answers.items():
            if part in line:
                value = answer(line) if callable(answer) else answer
                if isinstance(value, Result):
                    return value
                return Result(0, value if isinstance(value, bytes) else value.encode(), "")
        raise AssertionError(f"unexpected command: {line}")

    def sent(self, part):
        return [line for line in self.calls if part in line]


class Field:
    STALE_AFTER_S = 10

    def __init__(self, content="", hint="", password=False, seconds_per_key=0.6, cls="android.widget.EditText"):
        self.content = content
        self.hint = hint
        self.password = password
        self.seconds_per_key = seconds_per_key
        self.cls = cls
        self.focused = True
        self.sent = []

    def xml(self, _=None):
        shown = "\u2022" * len(self.content) if self.password else self.content
        flags = f'focused="{str(self.focused).lower()}" password="{str(self.password).lower()}"'
        return (f'<hierarchy><node class="android.widget.FrameLayout" focused="false" bounds="[0,0][9,9]"><node class="{self.cls}" '
                f'package="p" resource-id="p:id/f" enabled="true" text={quoteattr(shown or self.hint)} '
                f'hint={quoteattr(self.hint)} {flags} bounds="[0,0][9,9]"/></node></hierarchy>')

    def input(self, line):
        command = line.split("shell ", 1)[1]
        self.sent.append(command)
        words = shlex.split(command)
        if words[1] == "keyevent":
            self.content += "\n"
            return ""
        text = words[2].replace("%s", " ")
        self.content += text[:int(self.STALE_AFTER_S / self.seconds_per_key)]
        return ""
