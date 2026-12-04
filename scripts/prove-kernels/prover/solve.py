"""Decides obligations, from as few facts as it takes."""

import operator
import os
import re
import time
from dataclasses import dataclass
from itertools import islice, product

import bitwuzla
import z3

from . import integers, proved
from .values import variable, variables

SECONDS_MAX = int(os.environ.get("PROVE_TIMEOUT", 300))
UNSAT_ASSUMPTIONS = bitwuzla.Option.PRODUCE_UNSAT_ASSUMPTIONS
# A factor for all time limits, and the solver.
EFFORTS = [(1, os.environ.get("PROVE_SOLVER")), (4, None), (4, "z3")][: 1 + int(os.environ.get("PROVE_RETRIES", 0))]
effort = EFFORTS[0]


def efforts():
    """More with each turn, for what is still unknown."""
    global effort
    for effort in EFFORTS:
        yield effort is EFFORTS[-1]
    effort = EFFORTS[0]


def printed(condition):
    """`sexpr()` takes 50 times as long, but does not forget to quote names that start with a digit."""
    text = z3.Z3_benchmark_to_smtlib_string(condition.ctx_ref(), "", "ALL", "unknown", "", 0, None, condition.as_ast())
    unquoted = re.findall(r"^\(declare-fun (\d\S*) \(\) (?:Bool|\(_ BitVec (\d+))", text, re.M)
    pairs = [tuple(z3.BitVec(it, int(b)) if b else z3.Bool(it) for it in (a, f"|{a}|")) for a, b in unquoted]
    if pairs:
        return printed(z3.substitute(condition, *pairs))
    # Bitwuzla wants two arguments.
    return re.sub(r"\|[^|]*\||\((and|or) ", lambda it: it[0] + {"and": "true ", "or": "false "}.get(it[1], ""), text)


def parsed(conditions, seconds, *options):
    text, settings = printed(z3.And(True, True, *conditions)), bitwuzla.Options()
    settings.set(bitwuzla.Option.TIME_LIMIT_PER, int(1000 * seconds * effort[0]))
    settings.set(bitwuzla.Option.SEED, settings.get(bitwuzla.Option.SEED) * effort[0])
    for it in options:
        settings.set(it, True)
    parser = bitwuzla.Parser(bitwuzla.TermManager(), settings)
    parser.parse(re.sub(r"\((bv\w+)_i\b", r"(\1", text), True, False)
    return parser


def check(conditions, seconds=SECONDS_MAX):
    """`sat` with values by name, `unsat` or `unknown`."""
    if effort[1] == "z3":
        solver = z3.Solver()
        solver.set(timeout=int(1000 * seconds * effort[0]))
        solver.add(*conditions)
        result = str(solver.check())
        model = solver.model() if result == "sat" else []
        number = lambda it: it.as_long() if z3.is_bv(it) else int(z3.is_true(it))
        return result, {it.name(): number(model[it]) for it in model if not it.arity()}
    parser = parsed(conditions, seconds, bitwuzla.Option.PRODUCE_MODELS)
    result = str(parser.bitwuzla().check_sat())
    declared = [it for it in parser.get_declared_funs() if result == "sat" and not it.sort().is_fun()]
    return result, {it.symbol().strip("|"): int(parser.bitwuzla().get_value(it).value(10)) for it in declared}


def check_each(fact_sets, conditions, seconds):
    """With one solver, which learns from one for the next."""
    common = set.intersection(*map(set, fact_sets))
    all_ = {key: it for facts in fact_sets for key, it in facts.items()}
    guarded = [it if key in common else z3.Implies(z3.Bool(f"fact!{key}"), it) for key, it in all_.items()]
    parser = parsed(guarded + conditions, seconds)
    guards = {it.symbol(): it for it in parser.get_declared_funs()}
    return [str(parser.bitwuzla().check_sat(*(guards[f"fact!{a}"] for a in it.keys() - common))) for it in fact_sets]


@dataclass
class Verdict:
    result: str
    # Ids of the facts that sufficed.
    used: frozenset
    seconds: float
    counterexample: dict


def widenings(goal, facts):
    """Ever larger sets of facts: each time, those that bring in the fewest new variables."""
    names, chosen, rest = set(variables(goal)), {}, dict(facts)
    while True:
        chosen |= {key: it for key, it in rest.items() if variables(it) <= names}
        rest = {key: it for key, it in rest.items() if key not in chosen}
        yield dict(chosen)
        near = [variables(it) - names for it in rest.values() if variables(it) & names]
        if not near:
            break
        fewest = min(map(len, near))
        names.update(*(it for it in near if len(it) == fewest))
    if rest:
        yield facts


def is_excluded(condition, facts):
    """Without trying hard."""
    keys = [proved.claim(f"excluded: {it}", condition, facts) for it in (False, True)]
    if not any(map(proved.has, keys)):
        nearest = islice(widenings(condition, facts), 2)
        result = any((last := check([*it.values(), condition], 1)[0]) == "unsat" for it in nearest)
        return last != "unknown" and proved.add(keys[result]) or result
    return proved.has(keys[1])


# How much longer than the other method that with integers may take.
patience_with_integers = 10


def decide(conditions, seconds_max=SECONDS_MAX):
    """Two methods take turns."""
    as_integers = "unknown"
    for seconds in [it for it in (0.1, 1, 10) if it < seconds_max] + [seconds_max]:
        result, model = check(conditions, seconds)
        if result == "unknown" == as_integers:
            result, model = integers.check(conditions, min(patience_with_integers * seconds, seconds_max) * effort[0])
            as_integers = result
        if result in ("sat", "unsat"):
            return result, model
    return "unknown", {}


def objections(model, facts):
    """Some of the facts that do not go with the values, or `None` if that is hard to tell."""
    values = z3.Model()
    for name, value in model.items():
        term = variable(name)
        values.update_value(term, term.sort().cast(bool(value) if z3.is_bool(term) else value))
    left = {key: values.eval(it) if variables(it) & model.keys() else it for key, it in facts.items()}
    if broken := [key for key, it in left.items() if z3.is_false(it)]:
        return broken
    left = {key: it for key, it in left.items() if not z3.is_true(it)}
    near = [key for key in left if variables(facts[key]) & model.keys()]
    names = set().union(*(variables(left[key]) for key in near))
    small = ([key for key in near if len(variables(left[key])) <= most] for most in (1, 2))
    for keys in (*small, near, [key for key, it in left.items() if variables(it) <= names], left):
        parser = parsed([z3.Implies(z3.Bool(f"fact!{it}"), left[it]) for it in keys], 10, UNSAT_ASSUMPTIONS)
        guards = [it for it in parser.get_declared_funs() if it.symbol().startswith("fact!")]
        if (result := str(parser.bitwuzla().check_sat(*guards))) == "unsat":
            return [int(it.symbol()[5:]) for it in parser.bitwuzla().get_unsat_assumptions()]
    return [] if result == "sat" else None


def refined(negated, chosen, facts):
    """Adds facts that rule out one counterexample after the other."""
    for _ in range(40):
        result, model = decide([*chosen.values(), negated], 5)
        more = result == "sat" and objections(model, {key: it for key, it in facts.items() if key not in chosen})
        if not more:
            return "unknown" if more is None else result, chosen
        chosen = chosen | {key: facts[key] for key in more}
    return "unknown", chosen


_plain, _applied = {}, {}


def without_functions(condition):
    """With a variable for each application, which forgets that the same arguments have the same result."""
    if condition.get_id() not in _plain:
        pending, seen, pairs = [condition], set(), []
        while pending:
            if (it := pending.pop()).get_id() not in seen:
                seen.add(it.get_id())
                if it.num_args() and z3.is_app_of(it, z3.Z3_OP_UNINTERPRETED):
                    pairs.append((it, z3.Const(name := f"applied!{it.get_id()}", it.sort())))
                    _applied[name] = it
                else:
                    pending += it.children()
        _plain[condition.get_id()] = z3.substitute(condition, *pairs)
    return _plain[condition.get_id()]


def links(goal, facts):
    """For applications that no fact is about."""
    if wanted := variables(goal) & _applied.keys():
        known = set().union(*map(variables, facts)) & _applied.keys()
        for a, b in product(map(_applied.get, wanted - known), map(_applied.get, known | wanted)):
            if a.decl().eq(b.decl()):
                yield without_functions(z3.simplify(z3.Or(a == b, *map(operator.ne, a.children(), b.children()))))


def attempt(goal, all_facts, seconds_max, is_refined):
    negated, nearest = z3.Not(goal), None
    # What makes a path infeasible tends to be its last turn.
    topic = [goal, *all_facts.values()][-1 if z3.is_false(goal) else 0]
    for facts in widenings(topic, all_facts):
        nearest = facts if nearest is None else nearest
        if len(facts) > len(nearest) + 60 and not is_refined:
            is_refined, (result, chosen) = True, refined(negated, nearest, all_facts)
            # Variables are looked up by name, which kernels share.
            if result == "sat":
                result, chosen = decide([*all_facts.values(), negated], seconds_max)[0], all_facts
            if result != "unknown":
                return result, chosen
        result = decide([*facts.values(), negated], seconds_max)[0]
        if result != "sat":
            break
    return result, facts


def prove(obligation, needs_congruence=True):
    start, goal, given = time.time(), obligation.goal, obligation.facts
    plain_goal, plain = without_functions(goal), {key: without_functions(it) for key, it in given.items()}
    has_functions = needs_congruence and not (
        plain_goal.eq(goal) and all(it.eq(given[key]) for key, it in plain.items())
    )
    result, facts = attempt(goal, given, 1, True) if has_functions else ("unknown", {})
    if result == "unknown":
        plain = {it.get_id(): it for it in links(plain_goal, plain.values())} | plain
        result, facts = attempt(plain_goal, plain, SECONDS_MAX, False)
        if result != "unsat" and has_functions:
            result, facts = attempt(goal, given, SECONDS_MAX, True)
    result = {"unsat": "proved", "sat": "refuted"}.get(result, result)
    model = check([*facts.values(), z3.Not(goal)], 20)[1] if result == "refuted" else {}
    result = "unknown" if result == "refuted" and not model and facts else result
    return Verdict(result, frozenset(facts.keys() & given.keys()), time.time() - start, model)
