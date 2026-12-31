"""Memory of which it matters what it holds, to compare code with a specification."""

import z3
from z3 import And, BitVec, BitVecSort, BitVecVal, If, Implies, LShR, Or, UGT, ULE, ULT, ZeroExt

from .buffers import Ring
from .memory import Hostile, Tape
from .values import Value, concat, select


def below(count):
    return ~(BitVecVal(-1, 64) << count)


def is_same(a, b):
    """As two obligations, not one for each byte."""
    return And(ULE(a, b), ULE(b, a))


class Stream(Hostile):
    """Bits that do not change. `bits` has the `valid` ones from `position` on, which may be in front of the base."""

    names = ["position", "bits", "valid"]

    def enter(self, state):
        state.ghosts |= {it: Value.of(BitVec(f"{self.name}.{it}", 64)) for it in self.names}

    def known(self, state):
        return [state.ghosts[it].term for it in self.names]

    def reveal(self, state, address, value):
        position, bits, valid = self.known(state)
        count = z3.simplify(8 * (address - self.base) - position)
        state.establish("no bit is missing", And(len(value) == 8, ULT(count, 64), ULE(count, valid)))
        state.assume(bits == bits & below(count) | value.term << count & below(valid))
        state.ghosts |= {"bits": Value.of(bits | value.term << count), "valid": Value.of(BitVecVal(64, 64))}

    def skip(self, state, count):
        position, bits, valid = self.known(state)
        state.establish("the bits are there", ULE(count, valid))
        state.ghosts |= zip(self.names, map(Value.of, [position + count, LShR(bits, count), valid - count]))


class Fixed(Hostile):
    """Bytes that do not change."""

    def __init__(self, name, is_lazy=False):
        super().__init__(name)
        self.byte, self.is_lazy = z3.Function(f"{name}.byte", BitVecSort(64), BitVecSort(8)), is_lazy

    def has(self, state, address, byte):
        return Implies(self.holds(address, 1), byte == self.byte(address))

    def reveal(self, state, address, value):
        if not self.is_lazy:
            state.assume(And([self.has(state, address + at, it) for at, it in enumerate(value.lanes(1))]))


class Output(Ring):
    """What counts as initialized is what `byte` says it ought to be. The last lap counts as in front of the base."""

    def __init__(self, name, neighbors, on_store):
        """`on_store(state, address, size)` says more about `byte`."""
        super().__init__(name, neighbors)
        self.byte, self.on_store = z3.Function(f"{name}.byte", BitVecSort(64), BitVecSort(8)), on_store
        self.witness, self.index, self.loaded = (
            BitVec(f"{name}.{a}", b) for a, b in [("witness", 64), ("at", 64), ("is", 8)]
        )

    def enter(self, state):
        super().enter(state)
        state.ghosts["is right"] = Value.zero(1)

    def initialized_len(self, state, address, size):
        return BitVecVal(size, 64)

    def has(self, state, address, byte):
        is_new = And(ULE(self.base, address), ULT(address, state[self]))
        is_old = And(ULE(self.spoilt(state), address), ULE(state[self], address), ULT(address, self.lap_end))
        was = self.byte(address - (self.lap_end - self.base))
        return And(Implies(is_new, byte == self.byte(address)), Implies(is_old, byte == was))

    def reveal(self, state, address, value):
        """Of what is long, only the byte that gets to the witness."""
        has = And([it.has(state, address + self.index, self.loaded) for it in [self, *self.neighbors]])
        if len(value) > 16:
            state.rows[str(value.term)] = has
        for at, it in enumerate(value.lanes(1) if len(value) <= 16 else ()):
            state.assume(z3.substitute(has, (self.index, BitVecVal(at, 64)), (self.loaded, it)))

    def store(self, state, address, value):
        frontier, index = state[self], self.witness - address
        super().store(state, address, value)
        state.ghosts[self.name] = Value.of(frontier)
        state.establish("what is right stays", ULE(frontier, address))
        self.on_store(state, address, len(value))
        byte, is_hit = select(index, value.lanes(1)), ULT(index, len(value))
        wanted = [self.byte(address + at) for at in range(len(value))]
        if z3.is_const(value.term) and (has := state.rows.get(str(value.term))) is not None:
            byte = state.fresh("byte", 8)
            state.assume(Implies(is_hit, z3.substitute(has, (self.index, index), (self.loaded, byte))))
        else:
            state.assume(Implies(is_hit, self.byte(self.witness) == select(index, wanted)))
        is_right = If(byte == self.byte(self.witness), BitVecVal(1, 8), 0)
        state.ghosts["is right"] = Value.of(If(is_hit, is_right, state.ghosts["is right"].term))

    def advance(self, state, end):
        """What holds for the witness holds for all, as nothing else depends on it."""
        is_elsewhere = Or(UGT(state[self], self.witness), ULE(end, self.witness))
        state.require("the output is right", Or(is_elsewhere, state.ghosts["is right"].term != 0))
        state.ghosts |= {self.name: Value.of(end), "is right": Value.zero(1)}


class Words(Hostile):
    """Bytes that do not change, and are read so many at a time."""

    def __init__(self, name, word_size=8, **place):
        super().__init__(name, **place)
        self.word, self.word_size = (
            z3.Function(f"{name}.{word_size}", BitVecSort(64), BitVecSort(8 * word_size)),
            word_size,
        )

    def reveal(self, state, address, value):
        state.require("words are read", len(value) % self.word_size == 0 and self.holds(address, len(value)))
        value.bytes = Value.join(Value.of(self.word(address + at)) for at in range(0, len(value), self.word_size)).bytes


class Source(Hostile):
    """For a `Copy`. It does not change."""

    def reveal(self, state, address, value):
        state.rows[f"{value.term} is from"] = address
        state.rows[f"{value.term} is right in {self.name}"] = self.right(state)

    def right(self, state):
        return self.end


class Copy(Source, Tape):
    """`byte` says what all memory holds in the end. The tape does so up to `right`. All counts as initialized."""

    only_grows = False

    def __init__(self, name, neighbors, sources, reach, is_origin):
        """`reach(state, sources)` limits what a store gets right, and `is_origin(state, to, from)` defines `byte`."""
        super().__init__(name, neighbors)
        self.byte, self.reach, self.is_origin = z3.Function("byte", BitVecSort(64), BitVecSort(8)), reach, is_origin
        self.sources, self.ghost = [self, *neighbors, *sources], "right"

    def enter(self, state):
        state.ghosts |= self.got_to(self.floor) | dict.fromkeys(["out period", "periods end"], Value.zero(8))

    def got_to(self, address):
        return {self.name: Value.of(BitVecVal(-1, 64)), self.ghost: Value.of(address)}

    def initialized_len(self, state, address, size):
        return BitVecVal(size, 64)

    def right(self, state):
        return state.ghosts[self.ghost].term

    def repeat(self, state, period, end):
        """Returns notes."""
        at = state.fresh("witness", 64)
        is_next = And(ULE(self.right(state), at), ULT(at, end))
        state.require("the output repeats itself", Implies(is_next, self.is_origin(state, at, at - period)))
        return {"out period": period, "periods end": end}

    def period(self, state):
        """If it is known."""
        return it.as_long() if z3.is_bv_value(it := state.ghosts["out period"].term) else 0

    def reveal(self, state, address, value):
        super().reveal(state, address, value)
        if size := min(self.period(state), len(value)):
            state.require("the period is right", And(self.holds(address, size), ULE(address + size, self.right(state))))
            state.assume(value[:size].term == concat([self.byte(address + at) for at in range(size)]))

    def store(self, state, address, value):
        period, old, count = self.period(state), self.right(state), state.fresh("count", 8)
        ends = {it: state.rows.get(f"{value.term} is right in {it.name}") for it in self.sources * (not period)}
        ends = {it: end for it, end in ends.items() if end is not None}
        end, most = self.reach(state, ends.keys())
        new = If(ULE(end, old), old, If(ULE(end, address + most), end, address + most))
        state.establish("what is right stays", And(ULE(old, address), self.holds(address, len(value))))
        state.establish("nothing is left out", Or(new == old, And(address == old, ULE(new - old, len(value)))))
        state.assume(ZeroExt(56, count) == new - old)
        state.establish(
            "the count is right",
            If(ULE(end, address + most), ULE(ZeroExt(56, count), most), ZeroExt(56, count) == most),
        )
        if ends:
            at = state.fresh("index", 8)
            to, from_ = address + ZeroExt(56, at), state.rows[f"{value.term} is from"] + ZeroExt(56, at)
            is_right = Or([And(ULE(source.base, from_), ULT(from_, end)) for source, end in ends.items()])
            state.require(
                "the output is right", Implies(ULT(at, count), And(is_right, self.is_origin(state, to, from_)))
            )
        else:
            first = lambda bytes_: concat([If(ULT(at, count), it, 0) for at, it in enumerate(bytes_)])
            wanted, earlier = ([self.byte(address + at - it) for at in range(len(value))] for it in (0, period))
            state.require("the period lasts", Or(new == old, ULE(new, state.ghosts["periods end"].term)))
            state.assume(is_same(first(wanted), first(earlier)))
            state.require("the output is right", is_same(first(value.lanes(1)), first(wanted)))
        state.ghosts[self.ghost] = Value.of(new)

    def fill(self, state, address, size, is_right, source):
        """From an address, or with a byte."""
        period, end, at = state.ghosts["out period"].term, state.ghosts["periods end"].term, state.fresh("index", 64)
        state.require("nothing is left out", address == self.right(state))
        if source.size() == 8:
            is_last = And(
                state.rows[f"{source} is from"] == address - 1,
                state.rows[f"{source} is right in {self.name}"] == address,
            )
            state.require("the output is right", And(is_last, period == 1, ULE(address + size, end)))
        else:
            repeats = And(source == address - period, ULE(address + size, end))
            is_origin = Or(repeats, self.is_origin(state, address + at, source + at))
            state.require("the output is right", Implies(ULT(at, size), And(is_right(at), is_origin)))
        state.ghosts |= {
            self.ghost: Value.of(address + size),
            "out period": Value.of(If(size == period, 2 * period, period)),
        }
