import os
import runpy
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..", "..", "android-device", "agent")]

runpy.run_module("dsh_phone_agent", run_name="__main__")
