#!/usr/bin/env python3
"""Proves properties of C++ and Rust functions in LLVM IR. See README.md."""

import argparse
import re
import signal
import sys
import time
from ctypes import ArgumentError
from dataclasses import replace
from inspect import getsource
from itertools import chain, combinations

from z3 import And, Not, Or, ULE, ULT, Z3Exception

import prove
from prove import parallel, report
from prover import proved, solve
from prover.build import ROOT
from prover.ir import difftest, replay
from prover.ir.engine import Run, line_of, location
from prover.ir.memory import Cells
from prover.ir.mutants import mutants
from prover.solve import SECONDS_MAX, check

# Offsets are small, unlike addresses.
solve.patience_with_integers = 1


def is_ours(place):
    return place and "/src/" in str(place[0]) and "/library/" not in str(place[0])


class Proof(prove.Proof):
    meaning = getsource(Cells.read) + getsource(Run.congruences)

    def __init__(self, kernel):
        self.run = getattr(kernel, "Run", Run)(kernel)

    def check(self, conditions, seconds):
        """With arrays."""
        result, values = check(conditions, seconds)
        while result == "sat" and (more := self.run.congruences(values)):
            conditions = [*conditions, *more.values()]
            result, values = check(conditions, seconds)
        return result

    def decide(self, obligation):
        verdict, given = super().decide(obligation), obligation.facts.keys()
        while verdict.result == "refuted" and (more := self.run.congruences(verdict.counterexample)):
            obligation = replace(obligation, facts=obligation.facts | more)
            result, values = check([*obligation.facts.values(), Not(obligation.goal)], 2)
            verdict = replace(verdict, result={"unsat": "proved", "sat": "refuted"}.get(result), counterexample=values)
            verdict = verdict if verdict.result else solve.prove(obligation)
        return replace(verdict, used=verdict.used & given)

    @property
    def blocks(self):
        return {it for path in self.run.paths for it in path.seen}

    def vacuities(self):
        """Code that is only safe because the assumptions contradict each other."""
        run, reached = self.run, set()
        is_wanted = lambda a, b: b in a.meeting_points and any(is_ours(location(a, it, True)) for it in a.blocks[b])
        wanted = {it for it in self.blocks if is_wanted(*it)}
        ends = [(it.anchor + it.low, it.anchor + it.high) for it in run.regions]
        layout = [it.position() for it in run.regions]
        layout += [Or(ULE(a[1], b[0]), ULE(b[1], a[0])) for a, b in combinations(ends, 2)]
        # It is faster to try one first.
        simple = [it.anchor == at << 40 for at, it in enumerate(run.regions, 1)]
        simple += [ULT(b - a, 1 << 38) for a, b in ends] + layout[: len(ends)]

        def is_possible(path):
            result = self.check([*path.facts.values(), *simple], seconds)
            return self.check([*path.facts.values(), *layout], seconds) if result == "unsat" else result

        key = lambda result, path, layout=And(layout): proved.claim(result + self.meaning, layout, path.facts)
        known = {a: [it for it in run.paths if proved.has(key(a, it))] for a in ("sat", "unsat", "unknown")}
        reached, live = reached.union(*(it.seen for it in known["sat"])), {it.node for it in known["sat"]}
        unknown, known = known["unknown"], set().union(*known.values())
        pending = sorted((it for it in run.paths if it not in known), key=lambda it: len(it.facts))
        is_news = lambda it: it.seen & wanted - reached or it.node not in live
        # What is hard tends to lead to dead code.
        for seconds in chain([20], (SECONDS_MAX for _ in solve.efforts())):
            while pending := list(filter(is_news, pending)):
                batch = {it.node: it for it in pending if it.node not in live}
                batch = batch or {min(it.seen & wanted - reached, key=hash): it for it in reversed(pending)}
                for path, result in parallel(is_possible, [*batch.values()]):
                    pending.remove(path)
                    proved.add(key(result, path))
                    unknown += [path] * (result == "unknown")
                    if result == "sat":
                        reached |= path.seen
                        live.add(path.node)
            problems = list(self.unreached(reached, live))
            pending, unknown = unknown * bool(problems), []
        yield from (f"unknown: {it}" if any(map(is_news, pending)) else it for it in problems)

    def unreached(self, reached, live):
        run = self.run
        # Not all cases that stay apart have to come by.
        place = lambda it: it.name.split(">" if run.kernel.covers_lines else None)[-1]
        passed = set(map(place, live))
        yield from (f"contradictory: {it.name}" for it in run.nodes.values() if place(it) not in passed)
        places = lambda function, label: set(filter(is_ours, (location(function, it, True) for it in function.blocks[label])))
        covered = set().union(*(places(*it) for it in reached)) if run.kernel.covers_lines else set()
        for function in {it[0] for it in self.blocks}:
            for label in function.meeting_points:
                lines = {line_of(*it) for it in places(function, label) - covered} - {"", "}"}
                is_dead = any(dead in it for dead in run.kernel.dead for it in lines)
                if (function, label) not in reached and lines and not is_dead:
                    yield f"not reached: {function.source_name} {label} {sorted(lines)}"

    def first_failure(self, change):
        signal.signal(signal.SIGALRM, signal.default_int_handler)
        signal.alarm(20 * SECONDS_MAX)
        try:
            return super().first_failure(change)
        except (LookupError, AttributeError, StopIteration, Z3Exception) as error:
            return f"no proof: the specification does not fit: {error}"
        except (KeyboardInterrupt, ArgumentError):
            return "unknown: out of time"

    def mutants(self):
        yield "no change", lambda run: run.enter()
        for name in self.run.preconditions:
            yield f"without the precondition `{name}`", lambda run, name=name: run.enter(name)
        for function, label in sorted(self.blocks, key=lambda it: (it[0].name, it[1])):
            for index, it in enumerate(
                function.blocks[label] if is_ours(function.location) or not function.module else ()
            ):
                for how, new in mutants(it):
                    place, (file, line) = (function, label, index, new), location(function, it) or (ROOT, 0)
                    text = it.text.partition(", !")[0][:80]
                    yield f"{file.name}:{line} `{text}` {how}", lambda run, place=place: run.replace(*place)


def replays(kernel, inputs):
    program, seen = replay.compiled(kernel, len(inputs[0])), set()
    for _, (difference, blocks) in parallel(lambda it: replay.difference(kernel, program, it), inputs, True):
        seen |= blocks
        yield from [difference] * bool(difference)
    functions = [it.function(name) for it in kernel.modules for name in {a for a, _ in seen} & it.bodies.keys()]
    ours = {(it.name, label) for it in functions if is_ours(it.location) for label in it.meeting_points}
    print(f"  {len(ours & seen)} of {len(ours)} blocks were run")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kernel", nargs="?", default="", help="a pattern for the names of the kernels")
    parser.add_argument("--module", help="of kernels/, not to compile the code for all others")
    parser.add_argument("--only", help="part of the names of obligations, to see counterexamples")
    parser.add_argument("--mutants", nargs="?", const="", help="try those whose description matches")
    parser.add_argument("--sample", type=int, help="so many mutants or replays")
    options, is_ok, code, machine_code = parser.parse_args(), True, set(), set()
    for module in prove.specifications(options.module):
        for name, kernel in module.functions() if hasattr(module, "functions") else ():
            if not re.search(options.kernel, name := f"{module.__name__[8:]}:{name}"):
                continue
            start, proof = time.time(), prove.explored(name, Proof, kernel())
            if not proof:
                is_ok = False
                continue
            run, count = proof.run, sum(len(function.blocks[label]) for function, label in proof.blocks)
            print(f"{name}: {count} instructions, {len(run.nodes)} cuts ({time.time() - start:.0f} s)", flush=True)
            is_ok &= report(f"{'some of ' * bool(options.only)}{len(run.obligations)} obligations", proof.failures(options.only or ""))
            if options.mutants is not None:
                prove.try_mutants(proof, options.mutants, options.sample)
            elif options.only is None:
                is_ok &= report("all code is reached", proof.vacuities())
                machine_code |= {a for a, _ in proof.blocks if not a.module}
                code |= {(a.module, it) for a, b in proof.blocks if a.module for it in a.blocks[b] if run.State.computes(it)}
        for name, kernel, data in module.replays() if hasattr(module, "replays") else ():
            if re.search(options.kernel, name := f"{module.__name__[8:]}:{name}"):
                is_ok &= report(name, replays(kernel(), list(map(data, range(options.sample or 12)))))
    for block in machine_code:
        is_ok &= report("the machine code acts like the processor", block.differences(parallel))
    for module in {it[0] for it in code}:
        used = [it for where, it in code if where is module]
        title = f"the instructions of {module.path.name} act as in LLVM and on {module.target}"
        is_ok &= report(title, difftest.differences(module, used, parallel))
    return is_ok


if __name__ == "__main__":
    sys.exit(not main())
