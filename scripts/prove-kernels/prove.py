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

from z3 import And, Or, ULE, Z3Exception, is_false

import kernels
from prover import build, difftest, monitor, proved
from prover.build import TARGETS, rust_object
from prover.engine import NoProof, Run, Stuck
from prover.solve import check, check_each, efforts, prove


def parallel(function, items, is_destructive=False):
    """`(item, result)` in any order. Terms cannot be pickled, but forks inherit them. Nor are they freed before the exit."""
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
    # What else than its terms the truth of an obligation depends on.
    meaning = ""
    # By the id of a goal: ids of facts from which it follows. Instances and targets have most in common.
    lemmas = {}

    def __init__(self, kernel):
        self.run = Run(kernel)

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
        key = lambda it: proved.claim(self.meaning, it.goal, it.facts)
        unknown = [it for it in self.run.obligations if only in f"{it.where}: {it.what}" and not proved.has(key(it))]
        for is_last in efforts():
            pending, unknown = unknown, []
            for it, verdict in self.verdicts(pending):
                if verdict.result == "proved":
                    self.lemmas.setdefault(it.goal.get_id(), []).append(verdict)
                    proved.add(key(it))
                    if verdict.seconds > 100:
                        print(f"  slow: {it.where}: {it.what} ({verdict.seconds:.0f} s)", flush=True)
                elif verdict.result == "unknown":
                    unknown.append(it)
                else:
                    is_last, values = True, sorted(verdict.counterexample.items()) * bool(only)
                    yield f"refuted: {it.where}: {it.what}" + "".join(f"\n      {a} = {b:#x}" for a, b in values)
            for it in unknown:
                if is_last:
                    yield f"unknown: {it.where}: {it.what}"
                else:
                    print(f"  once more: {it.where}: {it.what}", flush=True)
            unknown *= not is_last

    def feasibilities(self, layout):
        """`(path, result)`"""
        key = lambda result, path, layout=And(layout): proved.claim(result, layout, path.facts)
        results = {it: a for it in self.run.paths for a in ("sat", "unsat") if proved.has(key(a, it))}
        pending = [it for it in self.run.paths if it not in results]
        # It is faster to try one layout first, and neighbors have most facts in common.
        simple = layout + [it.base == at << 32 for at, it in enumerate(self.run.regions, 1)]
        follows = lambda path, others: any(path.facts.keys() < it.facts.keys() for it in others)
        longest = [it for it in pending if not follows(it, pending)]
        batches = [longest[at : at + 16] for at in range(0, len(longest), 16)]
        for batch, found in parallel(lambda batch: check_each([it.facts for it in batch], simple, 20), batches):
            results |= {a: b for a, b in zip(batch, found) if b == "sat"}
        feasible = [a for a, b in results.items() if b == "sat"]
        results |= {it: "sat" for it in pending if it not in results and follows(it, feasible)}
        for _ in efforts():
            rest = [it for it in pending if results.get(it, "unknown") == "unknown"]
            results |= parallel(lambda path: check([*path.facts.values(), *layout])[0], rest)
        for it in pending:
            proved.add(key(results[it], it))
        return results.items()

    def vacuities(self):
        """Code that is only safe because the assumptions contradict each other."""
        run, code = self.run, self.run.kernel.code
        pairs = [(a, b) for a, b in combinations(run.regions, 2) if a.is_writable or b.is_writable]
        disjoint = [Or(ULE(a.end, b.base), ULE(b.end, a.base)) for a, b in pairs]
        reached, address = set(), code.start
        for path, result in self.feasibilities(disjoint):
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
    start, problems = time.time(), [print(f"    {it}", flush=True) for it in problems]
    print(f"  {title}: {'FAILED' if problems else 'ok'} ({time.time() - start:.0f} s)", flush=True)
    return not problems


def specifications(only=None):
    names = [only] if only else [it.name for it in pkgutil.iter_modules(kernels.__path__)]
    return [importlib.import_module(f"kernels.{it}") for it in names]


def explored(name, proof, kernel):
    """`None` if the specification does not fit."""
    compiled = len(build.fingerprints)
    try:
        return proof(kernel)
    except (NoProof, NotImplementedError) as error:
        print(f"{name}: FAILED\n    no proof: {error!r}", flush=True)
    finally:
        assert len(build.fingerprints) == compiled, "ci.py only sees what is compiled to make the kernel"


def missing_from(kernel, files):
    return [it for it in files if not kernel.image.copies_in(it, kernel.isa, kernel.code)]


def named(module):
    for it in module.kernels() if hasattr(module, "kernels") else ():
        yield f"{module.__name__[8:]}:{it.isa.__name__[7:]}:{it.name}", it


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
    parser.add_argument("--module", help="of kernels/, not to compile the code for all others")
    parser.add_argument("--only", default="", help="part of the names of obligations, to see counterexamples")
    parser.add_argument("--list", action="store_true", help="print the code")
    parser.add_argument("--binary", action="append", default=[], help="a file that has to have the same code")
    parser.add_argument("--states", type=int, default=400, help="to compare each instruction on")
    parser.add_argument("--mutants", nargs="?", const="", help="try those whose description matches")
    parser.add_argument("--sample", type=int, help="so many of the mutants")
    parser.add_argument("--monitor", choices=TARGETS, help="print a RUSTC_WRAPPER that has contracts checked")
    options, is_ok, compared = parser.parse_args(), True, set()
    modules = specifications(options.module)
    if arch := options.monitor:
        modules = [it for it in modules if hasattr(it, "SITES") and options.kernel in it.__name__]
        wanted = [it for module in modules for it in module.kernels() if it.isa.__name__.endswith(arch)]
        sites = {it.name: it for module in modules for it in module.SITES}
        return not print(monitor.build(arch, wanted, list(sites.values())))
    for module in modules:
        for name, kernel in named(module):
            if not re.search(options.kernel, name):
                continue
            proof, isa = explored(name, Proof, kernel), kernel.isa
            if not proof:
                is_ok = False
                continue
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
            is_ok &= report(f"the code is in {', '.join(map(os.path.basename, files))}", missing_from(kernel, files))
            new = {isa.relocated(it, 0, 0, 0).code: it for it in run.instructions.values()}
            is_ok &= report("all paths are feasible", proof.vacuities())
            new, harness = [it for code, it in new.items() if code not in compared], difftest.build_harness(isa)
            compared |= {isa.relocated(it, 0, 0, 0).code for it in new}
            results = parallel(lambda it: difftest.difference(isa, harness, it, options.states), new, True)
            wrong = (f"{it.text}: {difference}" for it, difference in results if difference)
            is_ok &= report(f"{len(new)} more encodings act like the processor", wrong)
            if options.mutants is not None:
                try_mutants(proof, options.mutants, options.sample)
    return is_ok


if __name__ == "__main__":
    sys.exit(not main())
