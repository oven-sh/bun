#!/usr/bin/env python3
"""Proves properties of the machine code of kernels. See README.md."""

import argparse
import importlib
import multiprocessing.connection
import os
import pkgutil
import random
import re
import sys
import time
from collections import Counter
from fnmatch import fnmatchcase
from itertools import combinations

from z3 import Or, ULE, Z3Exception, is_false

import kernels
from prover import difftest, monitor
from prover.build import TARGETS, rust_object
from prover.engine import NoProof, Run, Stuck
from prover.solve import check, prove


def parallel(function, items, is_destructive=False):
    """`(item, result)` in any order. Terms cannot be pickled, but forks inherit them."""
    fork, pending, busy = multiprocessing.get_context("fork"), list(range(len(items)))[::-1], {}

    def work(pipe):
        while (index := pipe.recv()) is not None:
            pipe.send(function(items[index]))

    def employ(pipe=None):
        if pipe and (is_destructive or not pending):
            pipe.send(None)
        if pending and (is_destructive or not pipe):
            pipe, other_end = fork.Pipe()
            fork.Process(target=work, args=[other_end], daemon=True).start()
            other_end.close()
        if pending:
            busy[pipe] = pending.pop()
            pipe.send(busy[pipe])

    for _ in os.sched_getaffinity(0):
        employ()
    while busy:
        for pipe in multiprocessing.connection.wait(busy):
            index, result = busy.pop(pipe), pipe.recv()
            employ(pipe)
            yield items[index], result


class Proof:
    def __init__(self, kernel):
        self.run = Run(kernel)
        # By the id of a goal: ids of facts from which it follows.
        self.lemmas = {}

    def decide(self, obligation):
        known = self.lemmas.setdefault(obligation.goal.get_id(), [])
        if verdict := next((it for it in known if it.used <= obligation.facts.keys()), None):
            return verdict
        verdict = prove(obligation, self.run.kernel.needs_congruence)
        known += [verdict] * (verdict.result == "proved")
        return verdict

    def verdicts(self, obligations):
        by_goal = {}
        for it in obligations:
            by_goal.setdefault(id(it) if is_false(it.goal) else it.goal.get_id(), []).append(it)
        for group, verdicts in parallel(lambda group: list(map(self.decide, group)), list(by_goal.values())):
            yield from zip(group, verdicts)

    def failures(self, only=""):
        for it, verdict in self.verdicts(it for it in self.run.obligations if only in f"{it.where}: {it.what}"):
            if verdict.result == "proved":
                self.lemmas.setdefault(it.goal.get_id(), []).append(verdict)
            else:
                values = "".join(f"\n      {a} = {b:#x}" for a, b in sorted(verdict.counterexample.items()) if only)
                yield f"{verdict.result}: {it.where}: {it.what}{values}"

    def vacuities(self):
        """Code that is only safe because the assumptions contradict each other."""
        run, code = self.run, self.run.kernel.code
        pairs = [(a, b) for a, b in combinations(run.regions, 2) if a.is_writable or b.is_writable]
        disjoint = [Or(ULE(a.end, b.base), ULE(b.end, a.base)) for a, b in pairs]
        reached, address = set(), code.start
        for path, result in parallel(lambda path: check([*path.facts.values(), *disjoint])[0], run.paths):
            if result == "sat":
                reached |= {pc for pc, _ in path.seen}
                continue
            name = f"{path.node.name} -> {run.place(path)} through {path.trail}"
            if not any(fnmatchcase(name, it) for it in run.kernel.dead_paths):
                yield f"{result}: {name}"
            elif run.kernel.has_dead_code:
                reached |= {pc for pc, _ in path.seen}
        while address < code.end:
            if address not in reached and run.instruction(address).mnemonic not in ("nop", "int3", "brk"):
                yield f"not reached: {address:#x} {run.instruction(address).text}"
            address = run.instruction(address).next

    def first_failure(self, change):
        try:
            change(self.run)
            for node in self.run.explore():
                for it in node.obligations:
                    if (result := self.decide(it).result) != "proved":
                        return f"{result}: {it.where}: {it.what}"
        except (NoProof, Stuck, NotImplementedError, LookupError, ValueError, AttributeError, Z3Exception) as error:
            return f"no proof: {error}"

    def mutants(self):
        """Descriptions, and what to do to the run."""
        for name in self.run.preconditions:
            yield f"without the precondition `{name}`", lambda run, name=name: run.enter(name)
        for address, it in sorted(self.run.instructions.items()):
            for how, new in self.run.kernel.isa.mutants(it):
                label, offset = self.run.label_before(address)
                yield f"{label}+{offset} `{it.text}` {how}", lambda run, new=new: run.replace(new)


def report(title, problems):
    start, problems = time.time(), list(problems)
    print(f"  {title}: {'FAILED' if problems else 'ok'} ({time.time() - start:.0f} s)", flush=True)
    for it in problems:
        print(f"    {it}")
    return not problems


def try_mutants(proof, pattern, sample):
    chosen, fates = [it for it in proof.mutants() if re.search(pattern, it[0])], Counter()
    chosen = random.Random(0).sample(chosen, min(sample or len(chosen), len(chosen)))
    for (description, _), failure in parallel(lambda it: proof.first_failure(it[1]), chosen, True):
        print(f"    {description}: {failure or 'SURVIVED'}", flush=True)
        fates[(failure or "survived").partition(":")[0]] += 1
    print(f"  mutants: {dict(fates)}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kernel", nargs="?", default="", help="a pattern for the names of the kernels")
    parser.add_argument("--only", default="", help="part of the names of obligations, to see counterexamples")
    parser.add_argument("--list", action="store_true", help="print the code")
    parser.add_argument("--binary", action="append", default=[], help="a file that has to have the same code")
    parser.add_argument("--states", type=int, default=400, help="to compare each instruction on")
    parser.add_argument("--mutants", nargs="?", const="", help="try those whose description matches")
    parser.add_argument("--sample", type=int, help="so many of the mutants")
    parser.add_argument("--monitor", choices=TARGETS, help="print a RUSTC_WRAPPER that has contracts checked")
    options, is_ok, compared = parser.parse_args(), True, set()
    modules = [importlib.import_module(f"kernels.{it.name}") for it in pkgutil.iter_modules(kernels.__path__)]
    if arch := options.monitor:
        modules = [it for it in modules if hasattr(it, "SITES") and options.kernel in it.__name__]
        wanted = [it for module in modules for it in module.kernels() if it.isa.__name__.endswith(arch)]
        sites = {it.name: it for module in modules for it in module.SITES}
        return print(monitor.build(arch, wanted, list(sites.values())))
    for module in modules:
        if not hasattr(module, "kernels"):
            continue
        for kernel in module.kernels():
            if not re.search(options.kernel, name := f"{module.__name__[8:]}:{kernel.isa.__name__[7:]}:{kernel.name}"):
                continue
            proof, isa = Proof(kernel), kernel.isa
            run = proof.run
            print(f"{name}: {len(run.instructions)} instructions, {len(run.nodes)} cuts, {len(run.paths)} paths")
            if options.list:
                for address, it in sorted(run.instructions.items()):
                    print("  {}+{}".format(*run.label_before(address)), it.text)
                continue
            is_ok &= report(f"{'some of ' * bool(options.only)}{len(run.obligations)} obligations", proof.failures(options.only))
            if options.only:
                continue
            files = [kernel.image.reference, *map(rust_object, kernel.targets), *options.binary]
            missing = (it for it in files if not kernel.image.copies_in(it, isa, kernel.code))
            is_ok &= report(f"the code is in {', '.join(map(os.path.basename, files))}", missing)
            new = {isa.relocated(it, 0, 0, 0).code: it for it in run.instructions.values()}
            is_ok &= report("all paths are feasible", proof.vacuities())
            new, harness = [it for code, it in new.items() if code not in compared], difftest.build_harness(isa)
            compared |= {isa.relocated(it, 0, 0, 0).code for it in new}
            results = parallel(lambda it: difftest.difference(isa, harness, it, options.states), new)
            wrong = (f"{it.text}: {difference}" for it, difference in results if difference)
            is_ok &= report(f"{len(new)} more encodings act like the processor", wrong)
            if options.mutants is not None:
                try_mutants(proof, options.mutants, options.sample)
    sys.exit(not is_ok)


if __name__ == "__main__":
    main()
