"""A point in the execution of LLVM IR on terms, and the instructions that have to do with memory."""

import re
from contextlib import suppress
from dataclasses import replace
from math import gcd

import z3
from z3 import And, BitVec, BitVecNumRef, BitVecVal, If, Not, Or, SignExt, ULE, ULT

from .. import engine
from ..engine import NoProof, Stuck
from ..memory import constant_part
from ..values import Value, any_of, formula, known, variables
from . import semantics
from .memory import Bytes, Cells, Either, Hostile, Pointer, Region, word
from .parse import plain
from .semantics import COMPARISONS, POISON, as_lanes, chosen, number, product_fits, undefined, wrapped

REPLAYED_AT = 1 << 32


class Frame:
    def __init__(self, function, values):
        self.function, self.values, self.label, self.index = function, values, function.entry, 0
        # Parts that end with the call, and how often it has forked at the end of each block.
        self.parts, self.forks = [], {}

    def copy(self):
        other = Frame(self.function, dict(self.values))
        other.label, other.index, other.parts, other.forks = self.label, self.index, list(self.parts), dict(self.forks)
        return other

    @property
    def instruction(self):
        return self.function.blocks[self.label][self.index]


class State:
    assume, require, establish, fail = (getattr(engine.State, it) for it in ["assume", "require", "establish", "fail"])

    def __init__(self, run, node):
        self.run, self.node, self.frames, self.result, self.tags = run, node, [], None, ()
        self.memory, self.facts, self.variants, self.ghosts = {}, {}, {}, {}
        # Parts whose list of bytes is not shared, and the blocks that were entered since the last fork.
        self.owned, self.seen, self.is_frozen = set(), set(), False

    def copy(self, is_frozen=False):
        """Reading from one that is frozen does not add facts."""
        other = type(self)(self.run, self.node)
        other.frames, other.result, other.tags = [it.copy() for it in self.frames], self.result, self.tags
        other.memory, other.facts, other.variants = dict(self.memory), dict(self.facts), dict(self.variants)
        other.ghosts, other.seen, other.is_frozen, self.owned = dict(self.ghosts), set(self.seen), is_frozen, set()
        return other

    # For specifications.

    @property
    def rows(self):
        """Notes on variables from `fresh()`."""
        return self.run.notes

    def slot(self, name):
        """Of a variable in the innermost call that has it, or in that of `function.variable`.

        `variable'` hides another one, `*variable` is what it points at, and `for` the iterator of the loop that starts here.
        """
        if name in self.ghosts:
            return None, name
        if name == "for":
            operands = (a.value for it in self.frame.function.blocks[self.frame.label] for a in it.operands)
            name = next(it for it in operands if re.fullmatch(r"iter\d*", str(it)))
        if name[0] == "%":
            return len(self.frames) - 1, name[1:]
        if name[0] == "*":
            return self.pointer(self[name[1:]]).part
        function, _, name = name.rpartition(".")
        pattern = re.compile(re.escape(name.rstrip("'")) + r"(\.addr|\d*)")
        for depth, frame in reversed(list(enumerate(self.frames))):
            if function in ("", frame.function.source_name.partition("<")[0]):
                names = filter(pattern.fullmatch, frame.values)
                regions = {it: self.run.locals.get((depth, frame.function, it)) for it in names}
                if live := {key: it.parts[0] for key, it in regions.items() if it and it.parts[0] in self.memory}:
                    return live.get(name) or list(live.values())[-1]
                if name in regions and not regions[name]:
                    return depth, name
        raise NoProof(f"no variable `{name}` at {self.run.place(self)}")

    def value(self, name):
        if (name := getattr(name, "name", name)) in self.ghosts:
            return self.ghosts[name]
        if parts := self.frame.function.variables.get((self.frame.label, name)):
            return Value.join(self.frame.values[it] for _, it in sorted(parts.items()))
        key = self.slot(name)
        return Value(list(self.memory[key])) if isinstance(key, Bytes) else self.frames[key[0]].values[key[1]]

    def __getitem__(self, name):
        return self.value(name).term

    def lanes(self, name, size):
        return self.value(name).lanes(size)

    def offset(self, pointer, part):
        """From the anchor. Takes a variable or a term."""
        return z3.simplify((self[pointer] if isinstance(pointer, str) else pointer) - part.region.anchor)

    @property
    def returned(self):
        """At a `Return`."""
        return self.operand(self.frame.instruction.operands[0]).term

    def address_of(self, name):
        return self.point(Pointer(self.slot(name).region, 0, 0)).term

    def words(self, pointer, count):
        """At which a variable or a term points."""
        pointer = self.pointer(self[pointer] if isinstance(pointer, str) else pointer)
        return pointer.part.load(self, pointer, 8 * count, 8).lanes(8)

    def part(self, *names):
        """Of a local variable that `Kernel.variables` describes."""
        return next(it for it in self.memory if it.region.depth >= 0 and it.name.endswith("%" + ".".join(names)))

    def field(self, struct, name):
        at, size = struct.fields[name]
        cells = Value(self.memory[struct][at : at + size]).lanes(struct.cell_sizes.get(name, size))
        return cells if name in struct.cell_sizes else cells[0]

    def set_field(self, struct, name, term):
        at, size = struct.fields[name]
        self.content(struct, to_change=True)[at : at + size] = Value.of(term).bytes

    def call(self, *arguments):
        """The function to prove, with terms and parts to point at."""
        as_value = lambda it: Value.of(it) if z3.is_expr(it) else self.point(Pointer(it.region, it.start, it.start))
        self.enter(self.run.kernel.function, list(map(as_value, arguments)))

    # For instructions.

    @property
    def frame(self):
        return self.frames[-1]

    @property
    def masks_hide(self):
        return self.run.kernel.masks_hide

    def fresh(self, what, bits):
        self.node.count += 1
        return BitVec(f"{self.node.prefix}/{self.node.count}/{what}", bits)

    compares_bits = False

    def bits_of_float(self, float_):
        """SMT-LIB only has the opposite."""
        bits = self.fresh("float", float_.ebits() + float_.sbits())
        self.assume(semantics.as_float(bits) == float_)
        return bits

    def violates(self, what, condition):
        """Unless the code is optimized or may discard the result, that is a defect even if it is not used."""
        function = self.frame.function
        if not self.masks_hide and (function.module.is_optimized or self.frame.instruction.result in function.optional):
            return known(condition)
        if condition is not False:
            self.require(what, Not(condition))
        return False

    def content(self, part, to_change=False):
        if part not in self.memory and part.region.depth >= 0:
            self.fail(f"{part.name} is alive")
        if to_change and part not in self.owned:
            self.owned.add(part)
            self.memory[part] = list(self.memory.get(part, part.initial))
        return self.memory.get(part, part.initial)

    def renew(self, region):
        self.owned -= set(region.parts)
        self.memory |= {it: it.initial for it in region.parts}

    def end(self, parts):
        self.owned -= set(parts)
        for it in parts:
            self.memory.pop(it, None)

    def point(self, pointer, poison=False):
        run, is_constant = self.run, isinstance(pointer.offset, int)
        if not (is_constant and (term := run.addresses.get(pointer)) is not None):
            term = z3.simplify(pointer.region.anchor + pointer.offset if pointer.region else word(pointer.offset))
            run.pointers[term.get_id()] = pointer
            run.addresses |= {pointer: term} if is_constant else {}
        return Value([(term, it, poison) for it in range(8)])

    def pointer(self, term):
        """Whichever region it is taken for, the address is the same."""
        pointers = self.run.pointers
        if term.get_id() not in pointers:
            pointers[term.get_id()] = self.taken_apart(term)
        return pointers[term.get_id()]

    def taken_apart(self, term):
        if isinstance(term, BitVecNumRef):
            return Pointer(None, term.as_signed_long(), 0)
        if semantics.is_choice(term):
            a, b = self.pointer(term.arg(1)), self.pointer(term.arg(2))
            region = a.region or b.region
            if region and all(it.region is region if it.region else isinstance(it.offset, int) for it in (a, b)):
                offsets = [word(it.offset) if it.region else it.offset - region.anchor for it in (a, b)]
                return (a if a.region else b).joined(b if b.region else a, z3.simplify(If(term.arg(0), *offsets)))
        addends = term.children() if z3.is_app_of(term, z3.Z3_OP_BADD) else []
        for index, it in enumerate(addends):
            if (base := self.pointer(it)).region:
                first = addends[0].as_signed_long() if isinstance(addends[0], BitVecNumRef) else 0
                return self.moved(self.moved(base, first), term - it - first, 1)
        return Pointer(None, term, 0)

    @staticmethod
    def moved(pointer, by, stride=0, count=None):
        """`by` a number, or some multiple of `stride` in an array of `count` elements."""
        offset = pointer.offset + by
        if not isinstance(offset, int):
            offset = z3.simplify(offset)
            offset = offset.as_signed_long() if isinstance(offset, BitVecNumRef) else offset
        if isinstance(offset, int):
            offset = (offset + (1 << 63)) % (1 << 64) - (1 << 63)
            return Pointer(pointer.region, offset, offset)
        if isinstance(by, int):
            start = pointer.start + by
            if by < 0 and pointer.stride and pointer.region and len(pointer.region.parts) > 1:
                low, high = pointer.part.start, pointer.part.stop
                if isinstance(low, int) and not (isinstance(high, int) and high - low < -by):
                    start = max(start, low + (start - low) % pointer.stride)
            return replace(pointer, offset=offset, start=start)
        stop = pointer.start + stride * count if count and not pointer.stride else pointer.stop
        return replace(pointer, offset=offset, stride=gcd(pointer.stride, stride), stop=stop)

    def operand(self, it):
        if it.kind == "local":
            return self.frame.values[it.value]
        if it not in self.run.constants:
            self.run.constants[it] = self.constant(it)
        return self.run.constants[it]

    def constant(self, it):
        if it.kind == "int":
            return wrapped(BitVecVal(it.value, it.type.bits))
        if it.kind == "global":
            return self.point(Pointer(self.run.global_(self, it.value), 0, 0))
        if it.kind == "expression":
            return self.compute(it.value, list(map(self.constant, it.value.operands)))
        if it.kind == "bytes":
            words = (it.value[at : at + 8] for at in range(0, len(it.value), 8))
            return Value.join(Value.of(BitVecVal(int.from_bytes(a, "little"), 8 * len(a))) for a in words)
        if it.kind == "zero":
            return Value.zero(it.type.size)
        value = undefined(it.type.size, POISON if it.kind == "poison" else semantics.UNDEF)
        for index, member in enumerate(it.value or ()):
            at = it.type.member(index)[0]
            value.bytes[at : at + member.type.size] = self.constant(member).bytes
        return value

    @staticmethod
    def computes(it):
        return True

    def compute(self, it, values):
        if it.opcode == "getelementptr":
            return self.element(it, *values)
        if it.opcode == "icmp" and it.operands[0].type.kind == "ptr":
            return self.compare(it.detail, *values)
        if it.opcode == "icmp" and it.operands[0].type.text == "i64" and it.detail == "eq" and not it.flags:
            if (known_ := self.run.pointers.get(values[0].term.get_id())) in self.run.addresses and known_.region:
                return self.compare(it.detail, *values)
        if it.opcode in ("ptrtoint", "ptrtoaddr", "inttoptr"):
            if len(values[0]) != 8 or it.type.size != 8:
                raise NotImplementedError(it.text)
            if region := self.pointer(values[0].term).region:
                self.assume(region.position())
            if it.opcode == "inttoptr" and hasattr(region, "exposed"):
                self.assume((address := self.fresh("address", 64)) == values[0].term)
                return self.point(Pointer(region.exposed, address, 0), values[0].poison)
            return values[0]
        if it.opcode == "urem" and self.node and self.run.kernel.is_replay:
            values[0] = Value.of(z3.substitute(values[0].term, (self.run.regions[0].anchor, word(REPLAYED_AT))))
        is_plain = it.type.bits == 64 and not it.flags and self.node
        if it.opcode in ("udiv", "urem") and is_plain and self.run.kernel.names_quotients:
            (x, by), poison = (value.term for value in values), (values[0] + values[1]).poison
            if isinstance(by, BitVecNumRef) and by.as_long().bit_count() > 1 and not isinstance(x, BitVecNumRef):
                return Value.of(self.divided(x, by)[it.opcode == "urem"], poison)
        if semantics.name_of(it) not in semantics.SEMANTICS:
            raise NotImplementedError(f"no semantics for `{it.text}`")
        return semantics.execute(self, it, values)

    def divided(self, x, by):
        """Quotient and remainder, in terms of multiplication."""
        quotient = self.fresh("quotient", 64)
        self.assume(And(ULE(quotient, z3.UDiv(-1, by)), ULE(quotient * by, x), ULT(x - quotient * by, by)))
        return quotient, x - quotient * by

    def element(self, it, base, *indices):
        poison, type_, broken = any_of(value.poison for value in (base, *indices)), None, []
        first = pointer = self.pointer(base.term)
        if it.type.kind != "ptr" or "nusw" in it.flags:
            raise NotImplementedError(it.text)
        if self.masks_hide and it.flags:
            self.require("no poison comes of it", Not(formula(poison)))
        for operand, index in zip(it.operands[1:], indices):
            index, before = number(index, operand.type.bits), pointer
            if isinstance(index, BitVecNumRef):
                index = index.as_signed_long()
                by, type_ = type_.member(index) if type_ else (index * it.detail.stride, it.detail)
                pointer, fits = self.moved(before, by), abs(by) < 1 << 63
            else:
                count, type_ = (type_.count, type_.element) if type_ else (None, it.detail)
                index = SignExt(64 - index.size(), index)
                by, fits = index * type_.stride, product_fits(index, word(type_.stride), True)
                pointer = self.moved(before, by, type_.stride, count)
                if not count and pointer.stride and (ahead := constant_part(z3.simplify(index))) < 1 << 31:
                    pointer = replace(pointer, start=pointer.start + ahead * type_.stride)
            if isinstance(by, int) and by == 0:
                continue
            if "inbounds" in it.flags:
                stays = (
                    [fits, first.region.holds(before.offset), first.region.holds(pointer.offset)]
                    if first.region
                    else [False]
                )
                stays.append("nuw" not in it.flags or by >= 0)
                broken += [("inbounds", And(index != 0, Not(it))) for it in stays if it is not True]
            elif "nuw" in it.flags:
                start, end = self.point(before).term, self.point(pointer).term
                broken.append(("nuw", Not(And(fits, by >= 0, ULE(start, end)))))
        if pointer is first:
            return base
        poisons = [self.violates(f"getelementptr {a}", And(Not(formula(poison)), b)) for a, b in broken]
        return self.point(pointer, any_of([poison, *poisons]))

    def compare(self, predicate, left, right):
        """Without the anchors where that makes no difference."""
        a, b, plainly = self.pointer(left.term), self.pointer(right.term), COMPARISONS[predicate](left.term, right.term)
        is_equality, region = predicate in ("eq", "ne"), a.region or b.region
        if a.region and a.region is b.region and predicate[0] != "s":
            applies = is_equality or And(region.holds(a.offset), region.holds(b.offset))
            holds = COMPARISONS[predicate.replace("u", "s")](word(a.offset), word(b.offset))
        elif a.region and is_equality and isinstance(b.offset, int) and (b.region, b.offset) == (None, 0):
            applies, holds = region.holds(a.offset), z3.BoolVal(predicate == "ne")
        else:
            applies, holds = False, plainly
        if known(applies) is not True:
            self.assume(And([it.region.position() for it in (a, b) if it.region]))
        return wrapped(If(applies, holds, plainly), (left + right).poison)

    def locate(self, address, size, align, is_store):
        if address.poison is not False:
            self.require("the address is defined", Not(formula(address.poison)))
        pointer = self.pointer(address.term)
        if not pointer.region:
            self.fail(f"{'store' if is_store else 'load'} is in a region")
        self.require_alignment(pointer, align)
        pointer.part.check(self, pointer.offset, size, is_store)
        return pointer

    def require_alignment(self, pointer, align):
        is_relative = not pointer.region or align <= pointer.region.align
        holds = align == 1 or (pointer.offset if is_relative else self.point(pointer).term) & (align - 1) == 0
        if holds is not True:
            self.require(f"the address is a multiple of {align}", holds)

    def load(self, address, size, align, lane_size=None):
        if size == 0:
            return Value([])
        if ways := self.either_way(address.term):
            result = None
            for state, term in ways:
                holds = And([it for key, it in state.facts.items() if key not in self.facts])
                with suppress(Stuck):
                    value = state.load(Value.of(term, address.poison), size, align, lane_size)
                    result = chosen(holds, value, result or value)
            return result or self.fail("load is in a region")
        pointer = self.locate(address, size, align, False)
        return pointer.part.load(self, pointer, size, lane_size or gcd(size, 8))

    def load_masked(self, size, address, mask, others):
        self.require("the mask is defined", Not(formula(mask.poison)))
        lanes = others.split(size)
        for index, holds in enumerate(map(semantics.truth, mask.split(1))):
            state = self.copy()
            state.assume(holds)
            with suppress(Stuck):
                at = self.point(self.moved(self.pointer(address.term), index * size), address.poison)
                lanes[index] = chosen(holds, state.load(at, size, 1), lanes[index])
        return Value.join(lanes)

    def store(self, address, value, align):
        if len(value):
            pointer = self.locate(address, len(value), align, True)
            self.require_lifetime(value, pointer.region.depth)
            pointer.part.store(self, pointer, value)

    def require_lifetime(self, value, depth):
        """The next call at the same depth gets the same regions, so pointers to them must not get out."""
        if depth < len(self.frames) - 1:
            for term in {id(it[0]): it[0] for it in value.bytes}.values():
                if term.size() == 64 and any(self.run.depths.get(it, -1) > depth for it in variables(term)):
                    self.fail("the pointer does not outlive what it points to")

    def load_typed(self, it, address):
        type_ = it.type
        if type_.text == "i1":
            return self.promised(self.load(address, 1, 1), plain("i8"), {"range": "02"})
        if type_.lane.bits == 1:
            return semantics.cast(self.load(address, type_.stored_size, it.align), plain("i8"), type_)
        if type_.lane.bits % 8:
            raise NotImplementedError(it.text)
        value = self.load(address, type_.size, it.align, type_.lane.size if type_.lane.bits else None)
        value, module = as_lanes(value, type_.lane.size) if type_.lane.bits else value, self.frame.function.module
        numbers = lambda name: re.findall(r"i\d+ (-?\d+)", module.metadata[it.metadata[name]])
        promises = {name: numbers(name) for name in ("noundef", "nonnull", "range", "align") if name in it.metadata}
        promises |= {"align": int(promises["align"][0])} if "align" in promises else {}
        return self.promised(value, type_, promises)

    def promised(self, value, type_, attributes):
        """Checks what attributes say. Vectors are loaded from memory that is not all initialized."""
        if "noundef" in attributes and type_.bits and value.poison is not False:
            self.require("noundef", Not(formula(value.poison)))
            value = value.poisoned([False] * len(value))
        if value.poison is True:
            return value
        if "range" in attributes:
            limits = [int(it) for it in attributes["range"] if it[-1].isdigit() and it[0] != "i"]
            for lane in value.split(type_.lane.size):
                term = number(lane, type_.lane.bits)
                self.require("range", Or([ULT(term - a, b - a) for a, b in zip(limits[::2], limits[1::2])]))
        if type_.kind == "ptr" and attributes:
            for state, term in self.either_way(value.term) or [(self, value.term)]:
                state.require_validity(term, attributes)
        return value

    def require_validity(self, term, attributes):
        pointer, size = self.pointer(term), int(attributes.get("dereferenceable", "0")[0])
        holds = bool(pointer.region) and pointer.region.holds(pointer.offset, size)
        if size and holds is not True:
            self.require("dereferenceable", holds)
        elif "nonnull" in attributes and holds is not True:
            self.require("nonnull", semantics.truth(self.compare("ne", Value.of(term), Value.zero(8))))
        self.require_alignment(pointer, attributes.get("align", 1))

    def either_way(self, term):
        """For a choice of pointers to several regions or arrays, states in which it is made."""
        if not semantics.is_choice(term):
            return []
        if self.pointer(term).region:
            parts = {it.part for it in map(self.pointer, term.children()[1:]) if it.region}
            if [type(it) for it in parts] != [Cells, Cells]:
                return []
        ways = []
        for holds, it in [(term.arg(0), term.arg(1)), (Not(term.arg(0)), term.arg(2))]:
            state = self.copy()
            state.assume(holds)
            ways += state.either_way(it) or [(state, it)]
        return ways

    def copy_bytes(self, to, from_, size, may_overlap):
        a, b = self.pointer(to.term), self.pointer(from_.term)
        self.require("the size is defined", Not(formula(size.poison)))
        if a.region is b.region and not may_overlap:
            distance = word(a.offset - b.offset)
            self.require("no overlap", Or(distance == 0, And(ULE(size.term, distance), ULE(size.term, -distance))))
        is_small = isinstance(size.term, BitVecNumRef) and size.term.as_long() <= 64
        if a.region and b.region and a.part is b.part and type(a.part) is Cells and not is_small:
            self.locate(from_, size.term, 1, False), self.locate(to, size.term, 1, True)
            return a.part.copy_within(self, a.offset, b.offset, size.term)
        if isinstance(size.term, BitVecNumRef):
            return self.store(to, self.load(from_, size.term.as_long(), 1), 1)
        is_clean = self.span(from_, size.term, False).initialized(self)
        self.span(to, size.term, True).fill(self, a.offset, size.term, lambda it: is_clean(b.offset + it), from_.term)

    def set_bytes(self, to, byte, size):
        self.require("the size is defined", Not(formula(size.poison)))
        has_cells = (pointer := self.pointer(to.term)).region and hasattr(pointer.part, "fill_with")
        if not isinstance(size.term, BitVecNumRef) or has_cells and 32 < size.term.as_long() < 1 << pointer.part.bits:
            if hasattr((pointer := self.locate(to, size.term, 1, True)).part, "fill_with"):
                return pointer.part.fill_with(self, pointer.offset, size.term, byte)
            is_clean = Not(formula(byte.poison))
            return self.span(to, size.term, True).fill(
                self, self.pointer(to.term).offset, size.term, lambda _: is_clean, byte.term
            )
        if count := size.term.as_long():
            self.store(to, Value.of(z3.RepeatBitVec(count, byte.term), byte.poison), 1)

    def span(self, address, size, is_store):
        part = self.locate(address, size, 1, is_store).part
        if not isinstance(part, Hostile):
            raise NoProof(f"the size of an access to {part.name} is not constant at {self.run.place(self)}")
        return part

    def allocate(self, name, type_, align):
        frame, depth, run = self.frame, len(self.frames) - 1, self.run
        if isinstance(region := run.kernel.variables.get(name), Region):
            assert depth == 0 and region.high == type_.stride and region.align <= align
            return self.point(Pointer(region, 0, 0))
        if (key := (depth, frame.function, name)) not in run.locals:
            parts = run.kernel.variables.get(name, lambda: [Bytes(0, undefined(type_.stride), True)])
            parts = run.kernel.variables.get(f"{frame.function.source_name}.{name}", parts)()
            run.locals[key] = Region(f"{len(run.locals)}%{name}", *parts, align=align, depth=depth)
            run.depths[f"&{run.locals[key].name}"] = depth
            assert run.locals[key].high == type_.stride
        frame.parts += run.locals[key].parts
        if name not in frame.function.scoped:
            self.renew(run.locals[key])
        return self.point(Pointer(run.locals[key], 0, 0))

    def enter(self, function, arguments):
        if any(it.function is function for it in self.frames):
            raise NoProof("recursion")
        self.frames.append(Frame(function, {}))
        self.seen.add((function, function.entry))
        for it, value in zip(function.parameters, arguments, strict=True):
            value = self.promised(value, it.type, it.attributes)
            if type_ := it.attributes.get("byval"):
                content, value = self.load(value, type_.size, 1), self.allocate(it.value, type_, it.attributes["align"])
                self.store(value, content, 1)
            self.frame.values[it.value] = value

    def jump(self, label):
        frame = self.frame
        phis = [it for it in frame.function.blocks[label] if it.opcode == "phi"]
        frame.values |= {it.result: self.operand(it.operands[it.detail.index(frame.label)]) for it in phis}
        frame.label, frame.index = label, len(phis)
        self.seen.add((frame.function, label))

    # For where paths meet.

    def slots(self):
        """All that is made of bytes."""
        for depth, frame in enumerate(self.frames):
            yield from (((depth, name), it.bytes) for name, it in frame.values.items())
        yield from (((None, name), it.bytes) for name, it in self.ghosts.items())
        yield from ((part, it) for part, it in self.memory.items() if isinstance(part, Bytes))

    def set_slot(self, key, bytes_):
        """`None` drops it."""
        if isinstance(key, Bytes):
            place = self.memory
            self.owned.discard(key)
        else:
            place, key = self.ghosts if key[0] is None else self.frames[key[0]].values, key[1]
        if bytes_ is None:
            del place[key]
        else:
            place[key] = bytes_ if place is self.memory else Value(bytes_)

    def merge(self, holds, other):
        """Becomes itself if `holds`, and else the other."""
        others = dict(other.slots())
        for key, mine in list(self.slots()):
            if (theirs := others.get(key)) is not mine:
                self.set_slot(key, theirs and self.merged(holds, mine, theirs))
        for part, mine in list(self.memory.items()):
            if part not in other.memory:
                del self.memory[part]
            elif not isinstance(part, Bytes) and mine is not other.memory[part]:
                self.memory[part] = Either(holds, mine, other.memory[part])
        mine, self.facts = self.facts, {key: it for key, it in self.facts.items() if key in other.facts}
        self.assume(And([Or(Not(holds), it) for key, it in mine.items() if key not in other.facts]))
        self.assume(And([Or(holds, it) for key, it in other.facts.items() if key not in mine]))
        self.frame.forks |= {key: max(it, self.frame.forks.get(key, 0)) for key, it in other.frame.forks.items()}

    def merged(self, holds, mine, theirs):
        result = []
        for a, b in semantics.pieces(Value(mine), Value(theirs)):
            if not all(x is y for x, y in zip(a.bytes, b.bytes)):
                both = [(*it,) for it in chosen(holds, a, b).bytes]
                self.run.choices |= {id(it[0]): (holds, *it) for it in zip(both, a.bytes, b.bytes)}
                a = Value(both)
            result += a.bytes
        return result

    def knows(self, condition):
        """`True`, `False` or `None`, at a glance."""
        for answer in (True, False):
            if all(it.get_id() in self.facts for it in engine.conjuncts(condition if answer else Not(condition))):
                return answer

    def decider(self):
        """For what has been merged, a function that returns what it was made of, as far as that is known by now."""
        choices, answers = self.run.choices, {}

        def decided(it):
            while choice := (it.holds, it, it.first, it.second) if type(it) is Either else choices.get(id(it)):
                if id(choice[0]) not in answers:
                    answers[id(choice[0])] = self.knows(choice[0])
                if answers[id(choice[0])] is None:
                    break
                it = choice[2 if answers[id(choice[0])] else 3]
            return it

        return decided

    def unmerge(self):
        decided = self.decider()
        for key, bytes_ in list(self.slots()):
            if not self.run.choices.keys().isdisjoint(map(id, bytes_)):
                self.set_slot(key, list(map(decided, bytes_)))
        self.memory |= {part: decided(it) for part, it in self.memory.items() if type(it) is Either}

    def slots_like(self, others):
        """Merged again, where that makes them the same."""
        decided = self.decider()
        for key, mine in self.slots():
            theirs = others.get(key, mine)
            yield key, mine if mine is theirs else [b if decided(b) is a else a for a, b in zip(mine, theirs)]
