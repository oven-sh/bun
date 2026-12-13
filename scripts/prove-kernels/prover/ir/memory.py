"""Allocations, which have parts of several kinds. A pointer is an anchor plus a signed offset."""

from dataclasses import dataclass
from math import gcd
from typing import Callable

import z3
from z3 import And, BitVec, BitVecNumRef, BitVecVal, Bool, Extract, If, Implies, Not, Or, UGE, ULE, ULT

from ..memory import TOP_GAP
from ..proved import serial
from ..values import Value, formula, known, select
from .semantics import chosen, is_choice, picked, undefined

# Nothing is mapped in so many bytes at the bottom of the address space.
BOTTOM_GAP = 1 << 12
SIZE_MAX = 1 << 56


def word(number):
    return BitVecVal(number, 64) if isinstance(number, int) else number


def is_within(low, offset, size, high):
    if all(isinstance(it, int) for it in (low, offset, size, high)):
        return low <= offset <= high - size
    if isinstance(size, int):
        return And(low <= word(offset), word(offset) <= high - size)
    return And(low <= word(offset), word(offset) <= high, ULE(size, high - word(offset)))


class Region:
    """From the start of the first part to the end of the last."""

    # How far in front of a part the guess at an offset can be.
    slack = 0

    def __init__(self, name, *parts, align=1, depth=-1):
        """`depth` is that of the call with which it ends."""
        self.name, self.parts, self.align, self.depth = name, parts, align, depth
        self.anchor, self.low, self.high = BitVec(f"&{name}", 64), parts[0].start, parts[-1].stop
        for index, it in enumerate(parts):
            it.region, it.name = self, name if len(parts) == 1 else f"{name}.{it.name or index}"

    def shape(self):
        low, high = word(self.low), word(self.high)
        return And(-SIZE_MAX <= low, low <= 0, 0 <= high, high <= SIZE_MAX)

    def position(self):
        """A pointer to nothing may be anything but null."""
        start, end = self.anchor + self.low, self.anchor + self.high
        is_mapped = And(UGE(start, BOTTOM_GAP), ULE(start, self.anchor), ULE(self.anchor, end), ULE(end, -TOP_GAP))
        return And(self.anchor & (self.align - 1) == 0, start != 0, Or(word(self.low) == self.high, is_mapped))

    def any_offset(self, variable):
        return variable

    def holds(self, offset, size=0):
        return is_within(self.low, offset, size, self.high)


@dataclass(frozen=True)
class Pointer:
    region: Region | None
    offset: object
    # A guess at the offset: `start` plus a multiple of `stride`, up to `stop` if that is the end of an array.
    start: int
    stride: int = 0
    stop: int | None = None

    def joined(self, other, offset):
        stride = gcd(self.stride, other.stride, self.start - other.start)
        return Pointer(self.region, offset, min(self.start, other.start), stride)

    @property
    def part(self):
        parts, start = self.region.parts, self.start + self.region.slack * bool(self.stride)
        return parts[0] if len(parts) == 1 else next((it for it in parts if start < it.stop), parts[-1])


class Part:
    """What is known about it is `state.memory[part]`, if that can change."""

    initial = None

    def __init__(self, start, stop, is_writable, name):
        self.start, self.stop, self.is_writable, self.name = start, stop, is_writable, name

    def check(self, state, offset, size, is_store):
        what = f"{'store' if is_store else 'load'} is in {self.name}"
        holds = (self.is_writable or not is_store) and is_within(self.start, offset, size, self.stop)
        if holds is False:
            state.fail(what)
        if holds is not True:
            state.establish(what, holds)

    def cells(self, state, offset, size):
        """How many."""
        if size % self.cell_size:
            state.fail(f"whole cells of {self.name} are accessed")
        state.require(f"whole cells of {self.name} are accessed", word(offset - self.start) & (self.cell_size - 1) == 0)
        return size // self.cell_size

    def leave(self, state):
        pass


class Hostile(Part):
    """Initialized, and different each time it is read. All cells fit the invariant."""

    def __init__(self, start, stop, is_writable=False, cell_size=1, invariant=None, name=""):
        super().__init__(start, stop, is_writable, name)
        self.cell_size, self.invariant = cell_size, invariant

    def load(self, state, pointer, size, lane_size):
        lane_size = self.cell_size if self.invariant else lane_size
        lanes = [state.fresh(self.name, 8 * lane_size) for _ in range(size // lane_size)]
        if self.invariant and self.cells(state, pointer.offset, size):
            state.assume(And([self.invariant(it) for it in lanes]))
        return Value.join(map(Value.of, lanes))

    def store(self, state, pointer, value):
        state.require(f"{self.name} stays initialized", Not(formula(value.poison)))
        if self.invariant and self.cells(state, pointer.offset, len(value)):
            state.require(f"invariant of {self.name}", And([self.invariant(it) for it in value.lanes(self.cell_size)]))

    def initialized(self, state):
        return lambda at: z3.BoolVal(True)

    def fill(self, state, offset, size, is_clean, source=None):
        index = state.fresh("index", 64)
        state.require(f"{self.name} stays initialized", Implies(ULT(index, size), is_clean(index)))
        state.require(f"invariant of {self.name}", self.invariant is None)


class Bytes(Part):
    """Tracked one by one."""

    def __init__(self, start, initial, is_writable=False, name=""):
        super().__init__(start, start + len(initial), is_writable, name)
        self.initial = initial.bytes

    def candidates(self, state, pointer, size):
        """Offsets into the part, and the index of the one that it is."""
        start, stride = pointer.start - self.start, pointer.stride or size
        first, stop = (start % stride, self.stop) if pointer.stop is None else (start, min(pointer.stop, self.stop))
        offsets, relative = range(first, stop - self.start - size + 1, stride), pointer.offset - (self.start + first)
        index = z3.simplify(z3.UDiv(relative, stride))
        if not offsets or first < 0:
            state.fail(f"an element of {self.name} is accessed")
        state.require(
            f"an element of {self.name} is accessed", And(z3.URem(relative, stride) == 0, ULT(index, len(offsets)))
        )
        return offsets, index

    def load(self, state, pointer, size, lane_size):
        content = state.content(self)
        if isinstance(pointer.offset, int):
            return Value(content[pointer.offset - self.start : pointer.offset - self.start + size])
        offsets, index = self.candidates(state, pointer, size)
        return picked(index, [Value(content[it : it + size]) for it in offsets])

    def store(self, state, pointer, value):
        content, size = state.content(self, to_change=True), len(value)
        if isinstance(pointer.offset, int):
            content[pointer.offset - self.start : pointer.offset - self.start + size] = value.bytes
            return
        offsets, index = self.candidates(state, pointer, size)
        for number, at in enumerate(offsets):
            content[at : at + size] = chosen(index == number, value, Value(content[at : at + size])).bytes

    def leave(self, state):
        pairs = zip(self.initial, state.content(self))
        state.require(f"{self.name} stays initialized", And([Not(formula(b[2])) for a, b in pairs if a[2] is False]))


class Struct(Bytes):
    """With a variable for each cell of each field."""

    def __init__(self, name, layout, cell_sizes={}, is_writable=False):
        size, align, self.fields = layout
        initial, self.cell_sizes = undefined(size), cell_sizes
        for field, (at, size) in self.fields.items():
            cell = cell_sizes.get(field, size)
            for index in range(size and size // cell):
                variable = BitVec(f"{name}.{field}" + f"[{index}]" * (cell != size), 8 * cell)
                initial.bytes[at + index * cell : at + (index + 1) * cell] = Value.of(variable).bytes
        super().__init__(0, initial, is_writable)
        Region(name, self, align=align)


# What is known about the parts below is a chain of these.


@dataclass(eq=False)
class Unknown:
    name: str
    # `None` if that depends on the cell.
    has_poison: bool | None
    # Functions of an index that return what holds for it.
    facts: tuple = ()


@dataclass(eq=False)
class Written:
    earlier: object
    offset: object
    size: object
    # Of the distance from `offset`.
    at: Callable
    has_poison: bool | None = None


class Copied(Written):
    """`at` is the offset from where, in the same part."""


@dataclass(eq=False)
class Either:
    holds: object
    first: object
    second: object

    @property
    def has_poison(self):
        return False if self.first.has_poison is self.second.has_poison is False else None


class Mixed(Either):
    """`holds` is a function of the index."""


@dataclass(eq=False)
class Moved:
    """What a part of the same shape has so much further on."""

    source: object
    by: object

    @property
    def has_poison(self):
        return self.source.has_poison


def look_up(node, at, choose, in_unknown):
    while isinstance(node, Written):
        distance = z3.simplify(at - node.offset)
        is_in, new = known(ULT(distance, node.size)), node.at
        if isinstance(node, Copied):
            new = lambda it: look_up(node.earlier, z3.simplify(node.at + it), choose, in_unknown)
        if is_in is True:
            return new(distance)
        if is_in is not False:
            return choose(is_in, new(distance), look_up(node.earlier, at, choose, in_unknown))
        node = node.earlier
    if isinstance(node, Either):
        holds = node.holds(at) if isinstance(node, Mixed) else node.holds
        return choose(holds, *(look_up(it, at, choose, in_unknown) for it in (node.first, node.second)))
    if isinstance(node, Moved):
        return look_up(node.source, z3.simplify(at + node.by), choose, in_unknown)
    return in_unknown(node, at)


class Cells(Part):
    """An array that only the code changes. Indices count bytes from its start, and have as few bits as it takes."""

    def __init__(self, start, size, cell_size, is_initialized=True, is_writable=True, name=""):
        """`is_initialized` is `None` if that depends on the cell."""
        super().__init__(start, start + size, is_writable, name)
        self.cell_size, self.bits, self.is_initialized = cell_size, (size - 1).bit_length(), is_initialized

    @property
    def initial(self):
        return Unknown(self.name, None if self.is_initialized is None else not self.is_initialized)

    def index(self, offset):
        return z3.simplify(Extract(self.bits - 1, 0, word(offset - self.start)), elim_sign_ext=True)

    def has_cell_at(self, index):
        return And(ULE(index, self.stop - self.start - self.cell_size), index & (self.cell_size - 1) == 0)

    def read(self, state, index):
        def in_unknown(node, index):
            if node.has_poison:
                return undefined(self.cell_size)
            name = f"{node.name}[{index if isinstance(index, BitVecNumRef) else serial(index)}]"
            cell, poison = BitVec(name, 8 * self.cell_size), node.has_poison is None and Bool(f"{name}.poison")
            state.run.reads[name] = node.name, index, cell
            state.run.reads[f"{name}.poison"] = f"{node.name}.poison", index, poison
            for fact in node.facts * (not state.is_frozen):
                state.assume(fact(index))
            return Value.of(cell, poison)

        return look_up(state.content(self), z3.simplify(index), chosen, in_unknown)

    def load(self, state, pointer, size, lane_size):
        index = self.index(pointer.offset)
        if size < self.cell_size:
            within = (pointer.start - self.start) % self.cell_size // size * size
            self.cells(state, pointer.offset - within, self.cell_size)
            return self.read(state, index - within)[within : within + size]
        count = self.cells(state, pointer.offset, size)
        return Value.join(self.read(state, index + it * self.cell_size) for it in range(count))

    def store(self, state, pointer, value):
        if len(value) == 1 << self.bits:
            self.store(state, pointer, value[: self.cell_size])
            pointer, value = state.moved(pointer, self.cell_size), value[self.cell_size :]
        if len(value) < self.cell_size:
            within = (pointer.start - self.start) % self.cell_size // len(value) * len(value)
            pointer = state.moved(pointer, -within)
            old = self.load(state, pointer, self.cell_size, self.cell_size)
            value = old[:within] + value + old[within + len(value) :]
        self.cells(state, pointer.offset, len(value))
        cells, earlier = value.split(self.cell_size), state.content(self)

        def at(distance):
            if isinstance(distance, BitVecNumRef):
                return cells[distance.as_long() // self.cell_size]
            return picked(z3.UDiv(distance, self.cell_size), cells)

        if self.is_initialized:
            state.require(f"{self.name} stays initialized", Not(formula(value.poison)))
            cells = [it.poisoned([False] * len(it)) for it in cells]
        is_clean = earlier.has_poison is False and (self.is_initialized or value.poison is False)
        state.memory[self] = Written(earlier, self.index(pointer.offset), len(value), at, False if is_clean else None)

    def copy_within(self, state, to, from_, size):
        is_whole = (word(to - self.start) | word(from_ - self.start) | size) & self.cell_size - 1 == 0
        state.require(f"a part of {self.name} is copied", And(is_whole, ULT(size, 1 << self.bits)))
        earlier, size = state.content(self), z3.simplify(Extract(self.bits - 1, 0, size))
        state.memory[self] = Copied(earlier, self.index(to), size, self.index(from_), earlier.has_poison)

    def fill_with(self, state, offset, size, byte):
        is_whole = (word(offset - self.start) | size) & self.cell_size - 1 == 0
        state.require(
            f"a part of {self.name} is set", And(is_whole, ULT(size, 1 << self.bits), Not(formula(byte.poison)))
        )
        earlier, size = state.content(self), z3.simplify(Extract(self.bits - 1, 0, size))
        cell = Value.join([byte] * self.cell_size)
        state.memory[self] = Written(
            earlier, self.index(offset), size, lambda _: cell, False if earlier.has_poison is False else None
        )


class Pointers(Cells):
    """Into the region of the part `target`. The cells count from the offset `zero`."""

    def __init__(self, count, target, zero=0, start=0, is_initialized=False, **options):
        super().__init__(start, 8 * count, 8, is_initialized, **options)
        self.target, self.zero = target, zero

    def load(self, state, pointer, size, lane_size):
        assert size == 8
        cell = super().load(state, pointer, size, lane_size)
        # The guess leaves room for steps back.
        return state.point(Pointer(self.target.region, cell.term + self.zero, self.zero + 64, 1), cell.poison)

    def store(self, state, pointer, value):
        super().store(state, pointer, Value.of(state.offset(value.term, self.target) - self.zero, value.poison))


class Partial(Hostile):
    """Initialized in front of `floor`, which is where it gets writable, and wherever it was written to."""

    def __init__(self, start, stop, floor, name="", ours=None):
        """What is in front of `ours` is none of our business."""
        super().__init__(start, stop, True, name=name)
        self.floor, self.ours, self.loaded = floor, start if ours is None else ours, {}

    @property
    def initial(self):
        return Unknown("", None)

    def initialized(self, state):
        node = state.content(self)
        in_unknown = lambda node, at: If(at < self.floor, at >= self.ours, Or([it(at) for it in node.facts]))
        return lambda at: look_up(node, word(at), If, in_unknown)

    def load(self, state, pointer, size, lane_size):
        is_clean = self.initialized(state)
        poisons = [known(Not(is_clean(pointer.offset + it))) for it in range(size)]
        self.loaded[tuple(formula(it).get_id() for it in poisons)] = lambda it: is_clean(pointer.offset + it)
        return super().load(state, pointer, size, lane_size).poisoned(poisons)

    def store(self, state, pointer, value):
        poisons = list(map(formula, value.poisons))
        is_clean = lambda distance: Not(select(distance, poisons))
        if not all(isinstance(it, bool) for it in value.poisons):
            is_clean = self.loaded.get(tuple(it.get_id() for it in poisons), is_clean)
        self.fill(state, pointer.offset, len(value), is_clean)

    def fill(self, state, offset, size, is_clean, source=None):
        state.require(f"store is above the floor of {self.name}", Or(size == 0, word(offset) >= self.floor))
        state.memory[self] = Written(state.content(self), offset, size, is_clean)


@dataclass
class ForAll:
    """A condition: `holds(index)` for all cells, or the bytes of a `Partial` for which `holds(offset)` are initialized."""

    part: Part
    holds: Callable
    # To prove it for one index after the other, from this one on.
    origin: object = None
    # No cell has poison.
    is_clean: bool = False
    # To prove it separately for each lane of the vector that was stored last.
    by_lanes: bool = False

    def fact(self, at):
        return self.holds(at) if isinstance(self.part, Hostile) else Implies(self.part.has_cell_at(at), self.holds(at))

    def goals(self, state):
        part = self.part
        if isinstance(part, Hostile):
            at = state.fresh("at", 64)
            return [Implies(And(at >= getattr(part, "floor", 0), self.holds(at)), part.initialized(state)(at))]
        if self.origin is None:
            indices = [state.fresh("index", part.bits)]
        else:
            indices = [z3.simplify(self.origin + it) for it in range(0, 1 << part.bits, part.cell_size)]
        is_fine = lambda it: And(self.holds(it), Not(formula(self.is_clean and part.read(state, it).poison)))
        goals, last = [Implies(part.has_cell_at(it), is_fine(it)) for it in indices], state.content(part)
        if (
            self.by_lanes
            and isinstance(last, Written)
            and isinstance(last.size, int)
            and last.size <= 8 * part.cell_size
        ):
            lanes = [z3.simplify(last.offset + it) for it in range(0, last.size, part.cell_size)]
            goals = [Implies(And([indices[0] != it for it in lanes]), goals[0])]
            goals += [Implies(part.has_cell_at(it), is_fine(it)) for it in lanes]
        return [it for goal in goals for it in clauses(goal)]


def clauses(condition):
    if z3.is_and(condition):
        return [it for child in condition.children() for it in clauses(child)]
    if z3.is_implies(condition):
        return [Implies(condition.arg(0), it) for it in clauses(condition.arg(1))]
    if is_choice(condition):
        holds, first, second = condition.children()
        return clauses(Implies(holds, first)) + clauses(Implies(Not(holds), second))
    return [condition]
