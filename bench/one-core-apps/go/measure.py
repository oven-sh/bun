#!/usr/bin/env python3
import glob, json, os, subprocess
os.chdir(os.path.dirname(os.path.abspath(__file__)))
PERF = glob.glob("/usr/lib/linux-tools/*/perf")[0]  # the /usr/bin/perf wrapper has no match for this kernel
names = sorted(os.listdir("out"), key=lambda n: ("-" in n, n))

def run(cmd, **env):
    p = subprocess.run(["taskset", "-c", "28", PERF, "stat", "-x,", "-e", "instructions:u", *cmd],
                       env={**os.environ, **env}, capture_output=True, text=True, check=True)
    return json.loads(p.stdout) | {f[2]: float(f[0]) for f in (l.split(",") for l in p.stderr.splitlines())}

want = {n: run([os.environ.get("BUN", "bun"), f"../x/e-{n}.mjs"])["sum"] for n in names if "-" not in n}
runs = {(n, gc): [] for n in names for gc in ("100", "400")}
for _ in range(3):
    for (n, gc), l in runs.items():
        l.append(run(["out/" + n], GOGC=gc, GOMAXPROCS="1", CPU_MS="1"))
out = [f"PGO, GOAMD64=v3, GOMAXPROCS=1, CPU 28, best of 3. Load average {os.getloadavg()[0]:.0f}.",
       "ms: wall, timed region. cpu: user+system ms, timed region (best of the same 3).",
       "MB (VmHWM) and Minstr (instructions:u / 1e6): whole process, from the run with the best ms.", "",
       f"{'':12}{'GOGC=100':>30}{'GOGC=400':>30}", f"{'name':12}" + f"{'ms':>9}{'cpu':>7}{'MB':>6}{'Minstr':>8}" * 2 + "  sum"]
for n in names:
    line, sums = f"{n:12}", set()
    for gc in ("100", "400"):
        l = runs[n, gc]
        b = min(l, key=lambda r: r["ms"])
        sums |= {r["sum"] for r in l}
        line += f"{b['ms']:9.0f}{min(r['cpu-ms'] for r in l):7.0f}{b['rss']:6.0f}{b['instructions:u'] / 1e6:8.0f}"
    out.append(line + ("  match " if sums == {want[n.split("-")[0]]} else "  DIFFERS ") + " ".join(sums))
print(*out, sep="\n", file=open("results.txt", "w"))
print(*out, sep="\n")
