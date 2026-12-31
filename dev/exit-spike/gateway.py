import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
FILES = os.path.join(HERE, "..", "..", "packages", "dsh-bots", "rows", "vm", "exit")
sys.path.insert(0, os.path.join(FILES, "agent"))

from dsh_exit_gateway.gateway import Gateway, Paths
from dsh_exit_gateway.program import perform
from dsh_exit_gateway.system import SystemClock, SystemCommands, ethernet_macs

paths = Paths(network="/run/dsh-exit/network", locked=os.path.join(FILES, "nft", "locked.nft"))
gateway = Gateway(SystemCommands(), paths, SystemClock(), ethernet_macs)
perform(sys.argv[1], sys.stdin.buffer, sys.stdout, gateway, paths.run)
