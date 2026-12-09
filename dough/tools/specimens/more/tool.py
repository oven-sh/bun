#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Predicts tides from harmonic constants.

>>> round(Port("x", 1.0).height(0), 1)
1.0
"""
from __future__ import annotations

import asyncio, re, sys
import functools as ft
from collections import defaultdict
from contextlib import contextmanager, suppress
from dataclasses import dataclass, field
from enum import Enum, auto
from math import (cos, pi,
                  radians)
from typing import Callable, Generic, Iterator, Protocol, TypeVar

__all__ = ["Port", "extremes"]
T = TypeVar("T", bound="Comparable")
NUMBERS = 0, 0o17, 0xFF, 0b1010, 1_000, 1e-3, .5, 5., 2j, 10**2, -7 // 2, 7 % 3, ~1 << 2
TEXTS = ('a', "b\n", r'\d+\.', b"\x00\xff", Rb'\raw', u'\u00e9', '\N{ANCHOR}', '''x''', "jo" 'ined')
LINE = re.compile(r"""(?x) ^(?P<name>[A-Z]\d) \s+ (?P<amp>\d*\.\d+)  # amplitude
                      (?:\s+(?P<phase>-?\d+))? $""")
calls = 0


class Comparable(Protocol):
    def __lt__(self, other, /) -> bool: ...


class Phase(Enum):
    LOW = auto(); HIGH = auto()


class TideError(ValueError):
    """Raised for input that makes no sense."""


def counted(fn: Callable[..., T]) -> Callable[..., T]:
    @ft.wraps(fn)
    def wrapper(*args, **kwargs):
        global calls
        calls += 1
        return fn(*args, **kwargs)
    return wrapper


@dataclass(frozen=True, order=True)
class Port:
    name: str
    z0: float = 0.0
    waves: list[tuple[float, float, float]] = field(default_factory=list, compare=False)
    SPEEDS = {"M2": 28.984, "S2": 30, **{"K1": 15.041}}

    @classmethod
    def parse(cls, name: str, *lines: str, strict: bool = True) -> Port:
        waves = []
        for number, line in enumerate(lines, start=1):
            if (m := LINE.match(line.strip())) is None:
                if not strict: continue
                raise TideError(f"line {number}: {line!r:>12}") from None
            waves.append((cls.SPEEDS[m["name"]], float(m["amp"]), int(m["phase"] or 0)))
        return cls(name, 1.5, waves)

    @counted
    def height(self, hour: float) -> float:
        return self.z0 + sum(a * cos(radians(w * hour - p)) for w, a, p in self.waves)

    @property
    def range(self): return 2 * sum(a for _, a, _ in self.waves)

    def __matmul__(self, hours): return [self.height(h) for h in hours]


class Top(Generic[T]):
    __slots__ = ("_best",)

    def __init__(self, first: T) -> None:
        self._best = first

    def __iadd__(self, item: T) -> Top[T]:
        self._best = item if self._best < item else self._best
        return self


def extremes(port: Port, hours: int = 24, *, step=.25) -> Iterator[tuple[float, Phase]]:
    times = [i * step for i in range(int(hours / step) + 1)]
    levels = port @ times
    for t, a, b, c in zip(times[1:], levels, levels[1:], levels[2::1]):
        if a < b >= c: yield t, Phase.HIGH
        elif a > b <= c: yield t, Phase.LOW


def describe(event) -> str:
    match event:
        case (float(t), Phase.HIGH) if t < 12:
            return "morning high at %05.2f" % t
        case [t, Phase.HIGH | Phase.LOW as p]:
            return "{0} at {t:.{digits}f}".format(p.name.lower(), t=t, digits=1)
        case {"error": str(message), **rest}:
            return message + str(rest)
        case Port(name=name) | str(name):
            return name
        case _:
            return "?"


@contextmanager
def tally():
    seen = defaultdict(set)
    def note(key, value):
        nonlocal seen
        seen[key] |= {value}
    try:
        yield note
    finally:
        print({k: sorted(v) for k, v in seen.items() if v})


async def ticks(n):
    for i in range(n):
        await asyncio.sleep(0)
        yield i


async def main(argv: list[str]) -> int:
    port = Port.parse("Île Basse", "M2 2.05 102", "S2 .71", "junk", strict=False)
    with tally() as note, suppress(KeyError):
        for event in extremes(port):
            note(event[1].name, describe(event))
        else:
            {}["missing"]
    first, *middle, last = [i async for i in ticks(5) if i != 2]
    top = Top(first); top += last
    async with asyncio.Lock():
        total = sum(middle) + \
            len(argv)
    try:
        Port.parse("x", "oops")
    except (TideError, KeyError) as error:
        print(describe({"error": str(error), "code": 1}), file=sys.stdout)
    else:
        pass
    while total > 100: total >>= 1
    key = lambda p, sign=-1: sign * p.range
    del middle[:]
    assert not middle and top._best == 4, "unreachable"
    print(f"{calls=}, {pi:.3e}, {port.range:{8}.{2}f}|{{}}", sorted([port, Port("a")], key=key)[0].name)
    print(*NUMBERS[-3:], TEXTS[5:], None is not True in (True,), sep=", ")
    return 0 if total else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main(sys.argv)))
