"""The kinds of memory that a kernel may be given. What is writable overlaps with nothing else."""

from dataclasses import dataclass

import z3
from z3 import And, BitVec, BitVecVal, If, LShR, Not, Or, UGE, UGT, ULE, ULT, ZeroExt

from .values import Value, formula, known, select

# Nothing is mapped in so many bytes at the top of the address space.
TOP_GAP = 1 << 32


class Region:
    is_writable = False

    def __init__(self, name, size=None, align=1, base=None):
        self.name, low_bits = name, align.bit_length() - 1
        self.variable = BitVec(f"{name}.base", 64 - low_bits)
        self.base = z3.Concat(self.variable, BitVecVal(0, low_bits)) if low_bits else self.variable
        self.base = self.base if base is None else base
        # With the end for a variable, bounds are comparisons without sums.
        self.end = BitVec(f"{name}.end", 64) if size is None else self.base + size
        self.size = self.end - self.base
        # Names of the variables that point here.
        self.pointers = [f"{name}.base", f"{name}.end"]

    def facts(self):
        return [self.base != 0, ULE(self.base, self.end), self.size >= 0, ULE(self.end, -TOP_GAP)]

    def holds(self, address, size):
        return And(ULE(self.base, address), ULE(address, address + size), ULE(address + size, self.end))

    def part_at(self, address):
        """A guess."""
        return self

    def target_of(self, pointer):
        """The same for what is going to be computed from it."""
        return self

    def enter(self, state):
        pass

    def leave(self, state):
        pass


class Hostile(Region):
    """Initialized, and different each time it is read."""

    def __init__(self, name, **place):
        super().__init__(name, **place)
        self.neighbors = []

    def initialized_len(self, state, address, size):
        return BitVecVal(size, 64)

    def reveal(self, state, address, value):
        pass


class Tape(Hostile):
    """Output, which is initialized up to an address that only grows. Only `[floor, end)` may be written."""

    is_writable = only_grows = True

    def __init__(self, name, neighbors=(), **place):
        """What is computed from a pointer to it may point into `neighbors`."""
        super().__init__(name, **place)
        self.neighbors = list(neighbors)
        self.initialized, self.floor = BitVec(f"{name}.initialized", 64), BitVec(f"{name}.floor", 64)
        self.pointers.append(f"{name}.floor")

    def facts(self):
        order = [self.base, self.floor, self.initialized, self.end]
        return super().facts() + [ULE(a, b) for a, b in zip(order, order[1:])]

    def enter(self, state):
        state.ghosts[self.name] = Value.of(self.initialized)

    def got_to(self, address):
        return {self.name: Value.of(address)}

    def initialized_len(self, state, address, size):
        frontier = state[self]
        return If(ULE(frontier, address), 0, If(ULE(address + size, frontier), size, frontier - address))

    def store(self, state, address, value):
        state.establish(f"store is in {self.name}", And(self.holds(address, len(value)), ULE(self.floor, address)))
        frontier, clean = state[self], clean_len(value)
        end = address + clean
        state.require(f"{self.name} stays initialized", Or(clean == len(value), UGE(end, frontier)))
        state.ghosts[self.name] = Value.of(If(And(ULE(address, frontier), UGT(end, frontier)), end, frontier))


class Tapes(Region):
    """One behind the other."""

    is_writable = True

    def __init__(self, name, count, size):
        super().__init__(name, count * size)
        self.parts = [Tape(f"{name}{it}", size=size, base=self.base + it * size) for it in range(count)]
        self.part_size = size

    def facts(self):
        return super().facts() + [fact for it in self.parts for fact in it.facts()]

    def part_at(self, address):
        return self.parts[constant_part(address) // self.part_size % len(self.parts)]

    def enter(self, state):
        for it in self.parts:
            it.enter(state)


_prefixes = {}


def poisons_behind(clean, size):
    """With `clean <= size`."""
    poisons = [known(ULE(clean, index)) for index in range(size)]
    _prefixes[tuple(formula(it).get_id() for it in poisons)] = clean
    return poisons


def clean_len(value):
    """How many bytes there are in front of the first with poison."""
    if value.poison is False:
        return BitVecVal(len(value), 64)
    if (clean := _prefixes.get(tuple(formula(it).get_id() for it in value.poisons))) is not None:
        return clean
    clean = BitVecVal(len(value), 8)
    for index, poison in reversed(list(enumerate(value.poisons))):
        clean = If(formula(poison), index, clean)
    return ZeroExt(56, clean)


def load_from_any(state, regions, address, size):
    state.establish(
        f"load is in {' or '.join(it.name for it in regions)}", Or([it.holds(address, size) for it in regions])
    )
    *others, last = sorted(regions, key=lambda it: it.is_writable)
    clean = last.initialized_len(state, address, size)
    for it in others:
        clean = If(it.holds(address, size), it.initialized_len(state, address, size), clean)
    value = Value.of(state.fresh("load", 8 * size), poisons_behind(z3.simplify(clean), size))
    for it in regions:
        it.reveal(state, address, value)
    return value


class Table(Region):
    """Rows that do not change. All that is known is `invariant(row, address)`."""

    def __init__(self, name, row_size, size, align, invariant):
        super().__init__(name, size, align)
        self.row_size, self.invariant = row_size, invariant

    def row(self, state, address):
        return state.fresh("row", 8 * self.row_size)

    def has_row_at(self, address):
        return And(self.holds(address, self.row_size), (address - self.base) & (self.row_size - 1) == 0)

    def load(self, state, address, size):
        offset = guess_offset(address, self)
        within = constant_part(offset) % self.row_size
        start, key = z3.simplify(address - within), f"{self.name}[{z3.simplify(offset - within).get_id()}]"
        state.require("load is in one row", within + size <= self.row_size)
        if key in state.rows and f"&{key}" in state.rows:
            state.require("load is in the same row", start == state.rows[f"&{key}"])
        else:
            state.require(f"load is in {self.name}", self.has_row_at(start))
            state.rows[key], state.rows[f"&{key}"] = self.row(state, start), start
            state.assume(self.invariant(state.rows[key], start))
        return (Value.of(state.rows[key]) + Value.zero(size))[within : within + size]


@dataclass
class Field:
    offset: int
    cell_size: int
    count: int = 1
    is_writable: bool = False

    @property
    def cells(self):
        return range(self.offset, self.offset + self.cell_size * self.count, self.cell_size)


class Struct(Region):
    """Memory that only the kernel can change, tracked byte by byte. Only the fields can be accessed."""

    def __init__(self, name, fields, align=1, contents=None, is_initialized=True):
        size = max(it.cells.stop for it in fields.values())
        super().__init__(name, size, align)
        self.fields, self.is_writable = fields, any(it.is_writable for it in fields.values())
        self.field_at = {at: it for it in fields.values() for at in range(it.offset, it.cells.stop)}
        self.initial = Value.zero(size)
        for field_name, field in fields.items():
            for index, at in enumerate(field.cells):
                end = at + field.cell_size
                if contents is None:
                    term = BitVec(f"{name}.{field_name}[{index}]", 8 * field.cell_size)
                else:
                    term = BitVecVal(int.from_bytes(contents[at:end], "little"), 8 * field.cell_size)
                self.initial.bytes[at:end] = Value.of(term, not is_initialized).bytes

    def enter(self, state):
        state.memory[self.name] = self.initial

    def leave(self, state):
        is_initialized = Not(formula(state.memory[self.name].poison))
        state.require(f"{self.name} is initialized", self.initial.poison or is_initialized)

    def can_access(self, state, offset, size, is_store):
        fields = [self.field_at.get(at) for at in range(offset, offset + size)]
        return all(it and (it.is_writable or not is_store) for it in fields)

    def first_offset(self, state, field):
        return field.offset

    def locate(self, state, address, size, is_store):
        """Offsets, and the index of the one that `address` has."""
        what = f"{'store' if is_store else 'load'} is in {self.name}"
        offset = constant_offset(address, self)
        if offset is not None:
            offsets, index = [offset], None
        else:
            offset = guess_offset(address, self)
            field = self.field_at.get(constant_part(offset))
            if not field or size & (size - 1):
                state.fail(what)
            offsets = range(self.first_offset(state, field), field.cells.stop - size + 1, size)
            relative = z3.simplify(offset - offsets.start)
            index = LShR(relative, size.bit_length() - 1)
            is_cell = And(relative & (size - 1) == 0, ULT(index, len(offsets)))
            state.require(what, And(address == self.base + offset, is_cell))
        if not offsets or not all(self.can_access(state, it, size, is_store) for it in offsets):
            state.fail(what)
        return offsets, index

    def load(self, state, address, size):
        offsets, index = self.locate(state, address, size, False)
        choices = [state.memory[self.name][it : it + size] for it in offsets]
        if index is None:
            return choices[0]
        poison = known(select(index, [formula(it.poison) for it in choices]))
        return Value.of(select(index, [it.term for it in choices]), poison)

    def store(self, state, address, value):
        offsets, index = self.locate(state, address, len(value), True)
        bytes_ = list(state.memory[self.name].bytes)
        for number, at in enumerate(offsets):
            new, old = value, Value(bytes_[at : at + len(value)])
            if index is not None:
                new = Value.of(If(index == number, new.term, old.term), (new + old).poison)
            bytes_[at : at + len(value)] = new.bytes
        state.memory[self.name] = Value(bytes_)


class Stack(Struct):
    """Below the stack pointer at the entry. What is below the current one and the red zone can change at any time."""

    def __init__(self, size, red_zone):
        assert size % 16 == 0
        super().__init__("stack", {"slots": Field(0, 8, size // 8, True)}, 16, is_initialized=False)
        self.red_zone = red_zone

    def first_offset(self, state, field):
        return max(self.top(state) - self.red_zone, 0)

    def can_access(self, state, offset, size, is_store):
        return offset >= self.top(state) - self.red_zone and super().can_access(state, offset, size, is_store)

    def top(self, state):
        offset = constant_offset(state[state.isa.STACK_POINTER], self)
        if offset is None or offset > len(self.initial):
            state.fail("the stack pointer is in the stack")
        return offset

    def moved(self, state):
        top = self.top(state)
        state.require("the stack pointer is aligned", top % state.isa.STACK_ALIGN == 0)
        state[state.isa.STACK_POINTER], kept = self.base + top, max(top - self.red_zone, 0)
        state.memory[self.name] = self.initial[:kept] + state.memory[self.name][kept:]


def constant_part(term):
    parts = term.children() if z3.is_app_of(term, z3.Z3_OP_BADD) else [term]
    return sum(it.as_long() for it in parts if z3.is_bv_value(it))


def guess_offset(address, region):
    return z3.simplify(z3.substitute(address, (region.variable, BitVecVal(0, region.variable.size()))))


_offsets = {}


def constant_offset(address, region):
    """From the start of `region`, if that is the same wherever the region is."""
    key = (address.get_id(), region.variable.get_id())
    if key not in _offsets:
        offset, solver = guess_offset(address, region), z3.SolverFor("QF_BV")
        solver.add(address != region.base + offset)
        is_constant = z3.is_bv_value(offset) and solver.check() == z3.unsat
        _offsets[key] = offset.as_long() if is_constant else None
    return _offsets[key]
