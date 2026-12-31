from dsh_android_device import hierarchy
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
        self.argvs = []
        self.timeouts = []
        self.kills = 0

    def kill(self):
        self.kills += 1

    def run(self, argv, timeout, lasts=0):
        line = " ".join(argv)
        self.argvs.append(argv)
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


def node(depth=0, states=(), bounds=(0, 0, 9, 9), **parts):
    names = {"cls": "class", "package": "package", "resource_id": "id", "text": "text", "name": "name"}
    assert set(parts) <= set(names)
    return {"depth": depth, "bounds": list(bounds), "states": list(states),
            **{wire: parts.get(name, "") for name, wire in names.items()}}


STILL = {"format": "jpeg", "width": 480, "height": 1067, "bytes": 2, "data": "/9g=", "secure": False,
         "screen": {"width": 1080, "height": 2400}}


class Helper:
    def __init__(self, nodes=()):
        self.nodes = nodes
        self.typed = []
        self.pressed = []
        self.notes = []
        self.held = "held"
        self.stops = 0
        self.prepared = 0
        self.shoot = lambda: STILL

    def still(self):
        return self.shoot()

    def read(self):
        return hierarchy.parse(self.nodes() if callable(self.nodes) else self.nodes)

    def prepare(self):
        self.prepared += 1

    def glance(self):
        return self.read()

    def type(self, text, replace):
        self.typed.append((text, replace))
        return self.notes

    def keys(self, text):
        self.pressed.append(text)

    def clipboard(self, limit):
        return {"text": self.held[:limit], "length": len(self.held)}

    def set_clipboard(self, text):
        self.held = text

    def stop(self):
        self.stops += 1
