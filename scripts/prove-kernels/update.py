#!/usr/bin/env python3
"""Proves the code that has changed since proved.json was written, or all of it with `--all`, and writes it anew."""

import json
import os
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from queue import Queue

import prove
from prover import proved
from prover.build import BUILD, ROOT, run
from prover.proved import HERE

RECORD, STORE = HERE / "proved.json", BUILD / "proved"
# Of a job.
CORES, MINUTES_MAX = 4, 20


def hash_of(file):
    """As in test/internal/source-lints/prove-kernels-proved.test.ts."""
    lines = (it.strip(b" \t\r") for it in (ROOT / file).read_bytes().split(b"\n"))
    return sha256(b"\n".join(it for it in lines if not re.fullmatch(rb"|//.*(?<!\\)", it))).hexdigest()[:16]


def print_names(name):
    [module] = prove.specifications(name)
    names = [f"{name}:{it[0]}" for it in [*getattr(module, "functions", list)(), *getattr(module, "replays", list)()]]
    assert not (names and hasattr(module, "kernels")), "each module is for one of the tools"
    print(json.dumps(names + [it[0] for it in prove.named(module)]))


def prove_some(name, cores, *names):
    os.sched_setaffinity(0, json.loads(cores))
    sys.argv[1:] = ["--module", name, f"^({'|'.join(map(re.escape, names))})$"]
    tool = prove if hasattr(*prove.specifications(name), "kernels") else __import__("prove_ir")
    sys.exit(not (tool.main() and proved.is_complete))


def environment(job, **more):
    inherited = {a: b for a, b in os.environ.items() if not a.startswith("PROVE_")}
    return inherited | {"PROVE_BUILD_DIR": str(BUILD / job), "PYTHONHASHSEED": "0"} | more


def jobs_for(module):
    """Neighbors have obligations in common."""
    table = [it.split(maxsplit=1) for it in (HERE / "minutes.txt").read_text().splitlines()]
    jobs = []
    for name in json.loads(run(sys.executable, __file__, "names", module, env=environment(f"{module}.0"))):
        minutes = next(float(a) for a, b in table if re.match(b, name))
        if not jobs or jobs[-1][0] + minutes > MINUTES_MAX:
            jobs.append([0, module, f"{module}.{len(jobs)}"])
        jobs[-1][0] += minutes
        jobs[-1].append(name)
    return jobs


def main(is_all):
    record = json.loads(RECORD.read_text())
    hashes = lambda pattern: {it: hash_of(it) for it in record[pattern]}
    now = {it: hashes(it) for it in record}
    stale = [it for it in record if record[it] != now[it] or is_all]
    modules = [it.__name__[8:] for it in prove.specifications()]
    modules = [a for a in modules if any(re.fullmatch(b, a) for b in stale)]
    for it in ("selftest.py", "selftest_ir.py"):
        run(sys.executable, HERE / it, env=environment(it))
    STORE.mkdir(parents=True, exist_ok=True)
    earlier, cores, free = list(STORE.iterdir()), sorted(os.sched_getaffinity(0)), Queue()
    for at in range(count := max(len(cores) // CORES, 1)):
        free.put(cores[at::count])

    def fails(job):
        (_, module, name, *names), own, start = job, free.get(), time.time()
        more = {"PROVE_CACHE": f"{STORE}/{module}.{time.time_ns()}", "PROVE_RETRIES": "2", "PROVE_TIMEOUT": "600"}
        command = [sys.executable, __file__, "prove", module, json.dumps(own), *names]
        with open(BUILD / f"{name}.log", "w") as log:
            code = subprocess.run(command, env=environment(name, **more), stdout=log, stderr=log).returncode
        free.put(own)
        print(f"{log.name}: {'FAILED' if code else 'ok'} ({(time.time() - start) / 60:.0f} min)", flush=True)
        return code and module

    with ThreadPoolExecutor(free.qsize()) as pool:
        jobs = sorted(sum(pool.map(jobs_for, modules), []), reverse=True)
        print(f"{len(jobs)} jobs, {free.qsize()} at a time", flush=True)
        failed = set(filter(None, pool.map(fails, jobs)))
    for file in earlier:
        if file.stem in modules and file.stem not in failed:
            file.unlink()
    failed |= {a for a in modules for b in record if re.fullmatch(b, a) and hashes(b) != now[b]}
    for it in stale:
        if not any(re.fullmatch(it, module) for module in failed):
            record[it] = now[it]
        elif record[it] == now[it]:
            record[it] = dict.fromkeys(now[it])
    RECORD.write_text(json.dumps(record, indent=2) + "\n")
    sys.exit(f"not proved: {sorted(failed)}" if failed else 0)


if __name__ == "__main__":
    if command := {"names": print_names, "prove": prove_some}.get("".join(sys.argv[1:2])):
        command(*sys.argv[2:])
    elif sys.argv[1:] in ([], ["--all"]):
        main(len(sys.argv) > 1)
    else:
        sys.exit(__doc__)
