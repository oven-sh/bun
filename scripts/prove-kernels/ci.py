#!/usr/bin/env python3
"""What .github/workflows/prove-kernels.yml runs: `plan`, then `prove <shard>` for each shard. See README.md."""

import json
import os
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from fnmatch import fnmatchcase
from pathlib import Path

import prove
from prover import build, proved
from prover.build import BUILD, ROOT, run
from prover.proved import HERE, hashed

WORKFLOW = ROOT / ".github/workflows/prove-kernels.yml"
STORE, PLAN = BUILD / "proved", BUILD / "proved/plan.json"
TESTS = ["selftest", "selftest_ir"]
# Of a shard, on four cores that are faster than those of a runner.
MINUTES_MAX = 45
# Changes to these are too frequent to look at each. The schedule catches up with them.
UNWATCHED = ("src/bun_core/", "vendor/", "build/")
env = os.environ


def fetch(run_id):
    """Returns whether the run got as far as handing on what was known before."""
    folder = BUILD / f"run-{run_id}"
    subprocess.run(["gh", "run", "download", str(run_id), "--repo", env["GITHUB_REPOSITORY"], "--dir", folder])
    files = [it.replace(STORE / it.name) for it in list(folder.rglob("*.*"))]
    return PLAN in files


def fetch_earlier():
    """Only from runs of code that somebody who may push has pushed, and for `main` only from `main`."""
    repository = env["GITHUB_REPOSITORY"]
    own = [env["GITHUB_HEAD_REF"]] * (env.get("HEAD_REPOSITORY") == repository)
    for branch in ["main", *own]:
        path = f"repos/{repository}/actions/workflows/{WORKFLOW.name}/runs"
        runs = json.loads(run("gh", "api", "-X", "GET", path, "-f", f"branch={branch}", "-f", "per_page=100"))
        runs = [it for it in runs["workflow_runs"] if (it["head_repository"] or {}).get("full_name") == repository]
        runs = [it for it in runs if it["event"] != "pull_request" or branch != "main"]
        any(fetch(it["id"]) and it["status"] == "completed" for it in runs[:30])


def child(command, module, *arguments, **more):
    """Paths get into the IR, so each module has the same directory everywhere."""
    more |= {"PROVE_BUILD_DIR": str(BUILD / module), "PYTHONHASHSEED": "0"}
    command = [sys.executable, __file__, command, module, *arguments]
    return subprocess.Popen(command, env=env | more, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)


def describe(name):
    """The kernels, each with a key for all that its proof depends on."""
    tools = proved.PROVER, build.compilers(), (ROOT / "vendor/highway/.ref").read_bytes(), Path(__file__).read_bytes()
    if name in TESTS:
        return {"keys": {name: hashed(*tools, proved.contents(f"{name}.*")).hex()}, "code": {}}
    [module], names = prove.specifications(name), []
    for it, make, *_ in [*getattr(module, "functions", list)(), *getattr(module, "replays", list)()]:
        names.append(f"{name}:{it}")
        make()
    assert not (names and hasattr(module, "kernels")), "each module is for one of the tools"
    missing = []
    for it, kernel in prove.named(module):
        names.append(it)
        missing += prove.missing_from(kernel, map(build.rust_object, kernel.targets))
    used = sorted(it.__file__ for key, it in sys.modules.items() if key.startswith("kernels."))
    key = hashed(*tools, *(Path(it).read_bytes() for it in used), *sorted(build.fingerprints), missing)
    return {"keys": {it: hashed(key, it).hex() for it in names}, "code": {a: [*b] for a, b in build.fingerprints.items()}}


def described(module):
    out = (process := child("describe", module)).communicate()[0]
    return sys.exit(f"::error title=no proof::{module} does not fit\n{out}") if process.returncode else json.loads(out)


def check_paths(files):
    """A change to one of them has to start the workflow."""
    patterns = re.findall(r'^      - "(.*)"', WORKFLOW.read_text(), re.M)
    files = {os.path.relpath(it, ROOT) for it in files if it.startswith(str(ROOT))}
    if missing := [a for a in files if not a.startswith(UNWATCHED) and not any(fnmatchcase(a, b) for b in patterns)]:
        sys.exit(f"::error::`paths` in {WORKFLOW.name} lacks {missing}")


def sharded(names):
    """Neighbors have builds and obligations in common."""
    table = [it.split(maxsplit=1) for it in (HERE / "minutes.txt").read_text().splitlines()]
    minutes = {name: next(float(a) for a, b in table if re.match(b, name)) for name in names}
    count = int(sum(minutes.values()) // MINUTES_MAX) + 1
    shards, each, done = {}, sum(minutes.values()) / count, 0
    for name, it in minutes.items():
        shards.setdefault(int((done + it / 2) / each), {}).setdefault(name.partition(":")[0], []).append(name)
        done += it
    return {f"{index} {' '.join(it)}": it for index, it in shards.items()}


def plan():
    STORE.mkdir(parents=True, exist_ok=True)
    if "GITHUB_RUN_ID" in env and env.get("FROM_SCRATCH") != "true":
        fetch_earlier()
    names = [*TESTS, *(it.__name__[8:] for it in prove.specifications())]
    names = [it for it in names if re.search(env.get("PROVE_MODULES", ""), it)]
    with ThreadPoolExecutor(len(os.sched_getaffinity(0))) as pool:
        modules = dict(zip(names, pool.map(described, names)))
    check_paths(file for it in modules.values() for files in it["code"].values() for file in files)
    stored = {it: {key.hex() for key in proved.read(it)} for it in STORE.iterdir()}
    done = set().union(*stored.values())
    wanted = {name: [a for a, b in it["keys"].items() if b not in done] for name, it in modules.items()}
    for file, keys in stored.items():
        if not wanted.get(module := file.name.partition(".")[0]):
            if keys.isdisjoint(modules.get(module, {"keys": {}})["keys"].values()):
                file.unlink()
    shards = sharded(sum(wanted.values(), []))
    PLAN.write_text(json.dumps({"modules": modules, "shards": shards}))
    for name, it in shards.items():
        print(f"{name}: {sum(map(len, it.values()))} kernels")
    with open(env.get("GITHUB_OUTPUT", os.devnull), "a") as file:
        print(f"shards={json.dumps([*shards])}", file=file)


def part(name, plan_, shard):
    plan_ = json.loads(Path(plan_).read_text())
    module = plan_["modules"][name]
    names = [it for it in plan_["shards"][shard][name] if not proved.has(bytes.fromhex(module["keys"][it]))]
    if name in TESTS:
        print(run(sys.executable, HERE / f"{name}.py", env=env | {"PROVE_CACHE": "", "PROVE_RETRIES": "0"}))
    else:
        sys.argv[1:] = ["--module", name, f"^({'|'.join(map(re.escape, names))})$"]
        tool = prove if hasattr(*prove.specifications(name), "kernels") else __import__("prove_ir")
        if not tool.main():
            sys.exit(1)
    names = [it for it in names if proved.is_complete or not re.search("avx512|AVX3", it)]
    # Not if this machine has other headers or compilers than the one that made the plan.
    for it in names * (build.fingerprints.keys() <= module["code"].keys()):
        proved.add(bytes.fromhex(module["keys"][it]))


def prove_shard(shard):
    STORE.mkdir(parents=True, exist_ok=True)
    if "GITHUB_RUN_ID" in env:
        fetch(env["GITHUB_RUN_ID"])
    failed = []
    for module in json.loads(PLAN.read_text())["shards"][shard]:
        file = STORE / f"{module}.{env.get('ARTIFACT') or time.time_ns()}"
        process = child("part", module, PLAN, shard, PROVE_CACHE=str(file), PROVE_RETRIES="2", PROVE_TIMEOUT="600")
        for line in process.stdout:
            print(re.sub(r"^    (refuted|unknown|no proof): ", r"::error title=\1::\1: ", line), end="", flush=True)
        failed += [module] * bool(process.wait())
    sys.exit(f"not proved: {failed}" if failed else 0)


if __name__ == "__main__":
    commands = {"plan": plan, "prove": prove_shard, "part": part, "describe": lambda it: print(json.dumps(describe(it)))}
    commands[sys.argv[1]](*sys.argv[2:])
