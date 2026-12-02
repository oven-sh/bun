"""For specifications that work on numbers as well as on terms of 64 bits."""

from itertools import accumulate

import z3

from .values import select


def If(holds, a, b):
    if isinstance(holds, bool):
        return a if holds else b
    return z3.If(holds, *(z3.BitVecVal(it, 64) if isinstance(it, int) else it for it in (a, b)))


def And(*conditions):
    return all(conditions) if all(isinstance(it, bool) for it in conditions) else z3.And(conditions)


def at(table, index):
    if isinstance(index, int):
        return table[index]
    return select(index, [z3.BitVecVal(it, 64) if isinstance(it, int) else it for it in table])


def field(bits, start, count):
    return bits >> start & (1 << count) - 1


def starts(first, extra_bits):
    return list(accumulate((1 << it for it in extra_bits[:-1]), initial=first))
