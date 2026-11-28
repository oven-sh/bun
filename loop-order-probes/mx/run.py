#!/usr/bin/env python3
"""Order matrix: run each probe N times on several runtimes, print distinct outputs.

usage: run.py N label=binary [label=binary ...] [--only substr] [--json out.json]
The first runtime is the reference (node). Output per probe: one line per runtime.
"""
import json, os, subprocess, sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

PROBES = [
    # (dir, argv after the runtime)
    ("/tmp/repro", ["order.js"]),
    ("/tmp/repro", ["close-order.js"]),
]
def add(d, names):
    for n in names:
        PROBES.append((d, n.split()))

add("/tmp/frame/p", """beforeexit.js c2.js c3.js c4.js c5.js c6.js cluster-cjs.js cluster-esm.mjs fetchcb.js http.js ka.js
p1.js p1b.js p4.js p5.js p6.js p7.js p8.js pair.js rej-imm.js rej.js serve.js tunnel.js tunnel2.js unref-imm.js unref.js
worker.js zero.js""".split())
for c in ["ipc-child-a.js", "ipc-child-b.js", "ipc-child-c.js", "ipc-child-d.js", "ipc-child-e.mjs", "ipc-child-f.mjs"]:
    PROBES.append(("/tmp/frame/p", ["ipc-parent.js", c]))
add("/tmp/layers", ["cc1.js", "cc2.js", "cc3.js"])
add("/tmp/probe-hybrid", """als-close.js child-stdout-close.js exit-first-imm.js exit-imm-io.js exit-imm-timer.js mp-close.js
par-imm-timer-slow.js par-imm-timer.js par-imm-top-slow.js par-imm-top.js par-late.js par-msg-phase.js reset.js srvhold.js
tls-wrap-close.js tls-wrap-trace.js""".split())
add("/tmp/blast-hybrid", """als-close.js tls-in-tls-abort.js tls-in-tls-path.js tls-transport-abort.js tls-transport-close.js
tls-transport-handle.js wrap-destroy.js wrap-eof.js wrap-reset.js""".split())
add("/tmp/lane-ref", ["lifo.js", "dgram-probe.js", "exit-probe.js"])
PROBES.append(("/tmp/candidates", ["hop.js"]))
PROBES.append(("/tmp/candidates", ["hop.js", "task"]))
add("/tmp/probe-fixes", ["n1.js", "n1b.js", "pool-timer-io.js", "rej-io-imm.js", "rej-io-timer.js", "hop-n2.js"])
for c in ["ipc-child-a2.js", "ipc-child-g.js", "ipc-child-h.js"]:
    PROBES.append(("/tmp/probe-fixes", ["ipc-parent.js", c]))
add("/tmp/refute-br", """err-imm.js err-imm2.js mp-io.js mp-task.js mp1.js mp2.js mp3.js mp1-esm.mjs rej-connect.js
rej-io-nolistener.js rej-io.js rej-io2.js rej-io3.js rej-io4.js rej-timer-nolistener.js rej-timer.js t1.js""".split())
PROBES.append(("/tmp/refute-br", ["ipc-parent.js", "ipc-child-sendfirst.js"]))

ENV = dict(os.environ, BUN_DEBUG_QUIET_LOGS="1")
for k in ("NO_PROXY", "no_proxy", "HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
    ENV.pop(k, None)

def run_once(binary, d, argv):
    try:
        p = subprocess.run([binary] + argv, cwd=d, env=ENV, capture_output=True, timeout=25)
        out = p.stdout.decode("utf8", "replace").strip().split("\n")
        tail = "|".join(x.strip() for x in out[-4:] if x.strip())
        if p.returncode != 0:
            err = p.stderr.decode("utf8", "replace").strip().split("\n")
            firsterr = next((l for l in err if "rror" in l), err[-1] if err else "")[:70]
            tail += f" [exit {p.returncode}{' ' + firsterr if firsterr else ''}]"
        return tail[:260]
    except subprocess.TimeoutExpired:
        return "[TIMEOUT]"

def main():
    n = int(sys.argv[1])
    rts, only, jout = [], None, None
    args = sys.argv[2:]
    i = 0
    while i < len(args):
        if args[i] == "--only": only = args[i + 1]; i += 2
        elif args[i] == "--json": jout = args[i + 1]; i += 2
        else:
            l, b = args[i].split("=", 1); rts.append((l, b)); i += 1
    probes = [p for p in PROBES if only is None or only in (p[0] + "/" + " ".join(p[1]))]
    jobs = [(pi, li, k) for pi in range(len(probes)) for li in range(len(rts)) for k in range(n)]
    def work(j):
        pi, li, k = j
        return j, run_once(rts[li][1], probes[pi][0], probes[pi][1])
    res = {}
    with ThreadPoolExecutor(max_workers=5) as ex:
        for j, out in ex.map(work, jobs):
            res.setdefault((j[0], j[1]), Counter())[out] += 1
    summary = {}
    for pi, (d, argv) in enumerate(probes):
        name = os.path.basename(d.rstrip("/")) + "/" + " ".join(argv)
        cells = []
        for li, (l, _) in enumerate(rts):
            c = res[(pi, li)]
            cells.append(" ~ ".join(f"{o} x{k}" if len(c) > 1 else o for o, k in c.most_common()))
        summary[name] = dict(zip([l for l, _ in rts], cells))
        ref = cells[0]
        flags = []
        for li in range(1, len(rts)):
            flags.append(("=" if cells[li] == ref else "!") + rts[li][0])
        print(f"{name}   [{' '.join(flags)}]")
        for li, (l, _) in enumerate(rts):
            print(f"    {l:8s} {cells[li]}")
    if jout:
        json.dump(summary, open(jout, "w"), indent=1)

main()
