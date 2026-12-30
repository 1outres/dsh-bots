from dsh_android_agent.commands import Result


class Clock:
    def __init__(self):
        self.time = 0.0

    def now(self):
        return self.time

    def sleep(self, seconds):
        self.time += seconds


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
