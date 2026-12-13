"""What earlier runs have established, by a hash of the claim. `PROVE_CACHE` is the file to add to. Those next to it are read too."""

import os
import re
from hashlib import blake2b
from importlib.metadata import version
from pathlib import Path

import z3

HERE, SIZE = Path(__file__).resolve().parent.parent, 16
# The simplifier sorts their arguments by age or name.
COMMUTATIVE = {getattr(z3, f"Z3_OP_{it}") for it in "AND OR EQ DISTINCT XOR BADD BMUL BAND BOR BXOR".split()}


def hashed(*parts):
    parts = [it if isinstance(it, bytes) else str(it).encode() for it in parts]
    return blake2b(b"".join(b"%d:%b" % (len(it), it) for it in parts), digest_size=SIZE).digest()


_digests, _operators, _serials, _numbered = {}, {}, {}, {}


def digest(term):
    """Unlike the id, it is the same in all runs."""
    stack = [term]
    while term.get_id() not in _digests:
        children = stack[-1].children()
        if missing := [it for it in children if it.get_id() not in _digests]:
            stack += missing
            continue
        top = stack.pop()
        if (operator := top.decl()).get_id() not in _operators:
            text = operator.sexpr() if children else re.sub(r"#\d{9}", lambda it: _numbered[it[0]], top.sexpr())
            _operators[operator.get_id()] = hashed(operator.kind(), operator.params(), text, top.sort().sexpr())
        parts = [_digests[it.get_id()] for it in children]
        parts = sorted(parts) if operator.kind() in COMMUTATIVE else parts
        _digests[top.get_id()] = hashed(_operators[operator.get_id()], *parts)
    return _digests[term.get_id()]


def serial(term):
    """For names of variables. Sums are much easier to compare in the order in which they were made."""
    key = digest(term).hex()
    _numbered[_serials.setdefault(key, f"#{len(_serials):09}")] = key
    return _serials[key]


def contents(*patterns):
    """Of files, along with the versions of the packages."""
    pins = [it.partition("==") for it in (HERE / "requirements.txt").read_text().split()]
    files = sorted(it for pattern in patterns for it in HERE.glob(pattern))
    return hashed(*(version(it[0]) for it in pins), *(it.read_bytes() for it in files))


DECIDERS = contents("prove*.py", "prover/solve.py", "prover/integers.py", "prover/values.py", "prover/proved.py")
PROVER = contents("prove*.py", "prover/**/*.py", "prover/*.c", "prover/*.json")


def claim(what, goal, facts):
    """With `facts` by id."""
    facts = (_digests.get(a) or digest(b) for a, b in facts.items())
    return path and hashed(DECIDERS, what, digest(goal), b"".join(sorted(facts)))


def read(file):
    data = file.read_bytes()
    return {data[at : at + SIZE] for at in range(0, len(data), SIZE)}


_own, _all, is_complete = set(), set(), True
if path := os.environ.get("PROVE_CACHE"):
    _file = open(path, "ab", 0)
    _own, _all = read(Path(path)), set().union(*map(read, Path(path).parent.iterdir()))


def add(key):
    if path and key not in _own:
        _own.add(key)
        _file.write(key)


def has(key):
    """What is still of use gets into the new file as well."""
    if key in _all:
        add(key)
    return key in _own
