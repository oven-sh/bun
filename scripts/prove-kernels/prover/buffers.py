"""More kinds of memory, for data that points to other data and for buffers that are used again."""

import z3
from z3 import And, BitVec, BitVecVal, Bool, If, LShR, Not, Or, UGE, UGT, ULE, ULT

from .memory import Region, Struct, Table, Tape, clean_len, constant_part, guess_offset
from .values import Value, any_of, formula, select, variables


class Nested(Struct):
    """With regions of other kinds between its fields."""

    def __init__(self, name, fields, parts, scratch=(), align=1, contents=None):
        """`parts` are `(offset, room, region)`. The fields in `scratch` need not be initialized."""
        super().__init__(name, fields, align, contents)
        self.parts, self.scratch, self.part_by_offset = [it[2] for it in parts], scratch, {}
        for offset, room, part in parts:
            span = range(offset, offset + room)
            assert not any(at in self.field_at or at in self.part_by_offset for at in span)
            self.part_by_offset |= dict.fromkeys(span, part)
            part.base, part.end, part.size = self.base + offset, self.base + offset + room, BitVecVal(room, 64)
        self.end = self.base + max(*self.field_at, *self.part_by_offset) + 1
        self.size = self.end - self.base
        self.is_writable |= any(it.is_writable for it in self.parts)
        for name in scratch:
            for at in range(fields[name].offset, fields[name].cells.stop):
                self.initial.bytes[at] = (*self.initial.bytes[at][:2], Bool(f"{name}.poison"))

    def part_at(self, address):
        is_direct = self.variable.decl().name() in variables(address)
        return self.part_by_offset.get(constant_part(guess_offset(address, self)), self) if is_direct else self

    target_of = part_at

    def enter(self, state):
        super().enter(state)
        for it in self.parts:
            it.enter(state)

    def is_initialized(self, state, name):
        field = self.fields[name]
        return Not(formula(state.memory[self.name][field.offset : field.cells.stop].poison))

    def leave(self, state):
        for name in self.fields.keys() - self.scratch:
            state.require(f"{name} is initialized", self.is_initialized(state, name))
        for it in self.parts:
            it.leave(state)


class Rows(Table):
    """Of which the last bytes may be padding, and which may be pointers. Only the first `used` bytes are set."""

    def __init__(self, name, row_size, invariant, padding=0, target=None, used=None):
        super().__init__(name, row_size, None, 1, invariant)
        self.padding, self.target, self.used = padding, target, used

    def load(self, state, address, size):
        if self.used is not None:
            state.require(f"load is in what is set of {self.name}", ULT(address - self.base, self.used))
        value = super().load(state, address, size)
        if self.target:
            state.run.provenance[value.bytes[0][0].decl().name()] = {self.target}
        return value.poisoned([index >= self.row_size - self.padding for _, index, _ in value.bytes])


class Tables(Table):
    """Any number of tables of one size, which may be anywhere."""

    def __init__(self, name, row_size, table_size, invariant):
        super().__init__(name, row_size, None, 1, invariant)
        self.table_size, self.starts_at = table_size, z3.Function(f"{name}.starts_at", z3.BitVecSort(64), z3.BoolSort())

    def facts(self):
        return []

    def has_row_at(self, address):
        addends = address.children() if z3.is_app_of(address, z3.Z3_OP_BADD) else [address]
        is_row = lambda offset: And(ULT(offset, self.table_size), offset & (self.row_size - 1) == 0)
        return Or(
            [
                And(self.starts_at(it), is_row(address - it))
                for it in addends
                if z3.is_app_of(it, z3.Z3_OP_UNINTERPRETED)
            ]
        )


class Trail(Region):
    """Cells that are appended. What is known is what the last few of them hold."""

    is_writable = True

    def __init__(self, name, cell_size, count):
        super().__init__(name)
        self.cell_size, self.span, self.names = cell_size, cell_size * count, [f"{name}{it}" for it in range(count)]

    def enter(self, state):
        state.ghosts[self.name] = Value.of(self.base + self.span)
        state.ghosts |= {it: Value.of(BitVec(it, 8 * self.cell_size)) for it in self.names}

    def leave(self, state):
        state.require(f"{self.name} is initialized", Not(formula(any_of(state.ghosts[it].poison for it in self.names))))

    def cells(self, state):
        """Those in front of the address `state[self]`."""
        return [state.ghosts[it].term for it in self.names]

    def load(self, state, address, size):
        known_, offset = Value.join(state.ghosts[it] for it in self.names), address - (state[self] - self.span)
        is_known = And(ULE(offset, self.span - size), offset & (self.cell_size - 1) == 0)
        state.require(f"load is in {self.name}", And(self.holds(address, size), is_known))
        choices = [known_[at : at + size] for at in range(0, self.span - size + 1, self.cell_size)]
        index = LShR(offset, self.cell_size.bit_length() - 1)
        return Value.of(select(index, [it.term for it in choices]), any_of(it.poison for it in choices))

    def store(self, state, address, value):
        state.require(f"store is in {self.name}", self.holds(address, len(value)))
        end = address + len(value)
        stays, old = end == state[self], [state.ghosts[it] for it in self.names]
        state.require(f"{self.name} has no gap", Or(stays, end == state[self] + self.cell_size))
        kept = Value.join(Value.of(If(stays, a.term, b.term), (a + b).poison) for a, b in zip(old, old[1:]))
        assert len(value) >= self.cell_size
        state.ghosts |= zip(self.names, (kept[: self.span - len(value)] + value).split(self.cell_size))
        state.ghosts[self.name] = Value.of(end)


class Ring(Tape):
    """Also initialized from `spoilt`, above which nothing was written in this lap, to the end of the last lap.
    Only `[floor, ceiling)` may be written."""

    def __init__(self, name, neighbors=()):
        super().__init__(name, neighbors)
        self.ceiling, self.lap_end, self.first_spoilt = (
            BitVec(f"{name}.{it}", 64) for it in ("ceiling", "lap", "spoilt")
        )
        self.names = [name, f"{name}.spoilt"]

    def facts(self):
        return super().facts() + [ULE(self.ceiling, self.end)]

    def enter(self, state):
        super().enter(state)
        state.ghosts[self.names[1]] = Value.of(self.first_spoilt)

    def spoilt(self, state):
        return state.ghosts[self.names[1]].term

    def initialized_len(self, state, address, size):
        is_old = And(UGE(address, self.spoilt(state)), UGE(self.lap_end, state[self]))
        end = If(is_old, self.lap_end, state[self])
        return If(ULE(end, address), 0, If(ULE(address + size, end), size, end - address))

    def store(self, state, address, value):
        end, frontier, clean = address + len(value), state[self], clean_len(value)
        state.establish(
            f"store is in {self.name}", And(ULE(self.floor, address), ULT(address, end), ULE(end, self.ceiling))
        )
        stays = Or(UGT(address, frontier), And(clean == len(value), ULE(end, frontier)))
        state.ghosts[self.name] = Value.of(If(stays, frontier, address + clean))
        state.ghosts[self.names[1]] = Value.of(If(UGT(end, self.spoilt(state)), end, self.spoilt(state)))


class Sink(Region):
    """Can only be written to. What is known is whether that happened to one byte, which stands for any."""

    is_writable = True

    def __init__(self, name):
        super().__init__(name)
        self.witness = BitVec(f"{name}.witness", 64)

    def enter(self, state):
        state.ghosts[self.name] = Value.of(BitVec(f"{self.name}.is_set", 8))

    def is_initialized(self, state, start, end):
        return Or(state[self] != 0, ULT(self.witness, start), UGE(self.witness, end))

    def store(self, state, address, value):
        state.establish(f"store is in {self.name}", self.holds(address, len(value)))
        state.require(f"{self.name} stays initialized", Not(formula(value.poison)))
        state.ghosts[self.name] = Value.of(If(ULT(self.witness - address, len(value)), 1, state[self]))
