"""Usage: count.py jit|interpreter|compiled <base bun> <new bun> [runs]

Compares the instructions of 33 programs that use no threads. Needs Linux perf, one kind of core, and setup.sh first.
"""
import json, os, statistics, subprocess, sys
from concurrent.futures import ThreadPoolExecutor

mode = sys.argv[1]
binaries = [os.path.abspath(path) for path in sys.argv[2:4]]
runs = int(sys.argv[4]) if len(sys.argv) > 4 else 5
os.chdir(os.path.dirname(os.path.abspath(__file__)))
steady = {"useConcurrentJIT": "0", "useConcurrentGC": "0", "numberOfGCMarkers": "1"}
steady |= {"percentCPUPerMBForFullTimer": "0", "percentCPUPerMBForEdenTimer": "0", "forceWeakRandomSeed": "1"}
options = {"jit": steady, "interpreter": steady | {"useJIT": "0"}, "compiled": {"useConcurrentGC": "0", "numberOfGCMarkers": "1"}}[mode]
env = {"PATH": os.environ["PATH"], "BUN_RUNTIME_TRANSPILER_CACHE_PATH": "0", "BUN_GC_TIMER_DISABLE": "1"} | {"BUN_JSC_" + k: v for k, v in options.items()}


def run(*command):
    return subprocess.run(command, env=env, capture_output=True, text=True, check=True)


def ratio(name):
    counts, sums = [], set()
    for binary in binaries:
        command = [binary, "p/" + name]
        if mode == "compiled":
            command = [f"out/{name}.exe"]
            run(binary, "compile", "p/" + name, "--outfile", command[0])
        results = [run("perf", "stat", "-x,", "-e", "instructions:u", *command) for _ in range(runs)]
        sums |= {json.loads(result.stdout)["sum"] for result in results}
        counts.append(statistics.median(int(result.stderr.splitlines()[-1].split(",")[0]) for result in results))
    assert len(sums) == 1, f"{name} gives different results"
    return counts[1] / counts[0]


names = sorted(os.listdir("p"))
ratios = list(ThreadPoolExecutor(8).map(ratio, names))
for name, value in [*zip(names, ratios), ("geometric mean", statistics.geometric_mean(ratios))]:
    print(f"{name:16} {value - 1:+.2%}")
