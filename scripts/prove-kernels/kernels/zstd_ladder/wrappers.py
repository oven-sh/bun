"""The safe functions, and the invariants of their types. ASSUMED: panics abort."""

from itertools import combinations
from types import SimpleNamespace

from z3 import And, BitVec, BitVecs, Bool, BoolVal, Concat, If, Implies, Not, Or, ULE, ULT

from prover.ir.engine import Cut, Loop
from prover.ir.memory import ForAll, Partial, Pointer, Region, Struct, Unknown, clauses
from prover.values import Value, formula, select

from ..highway import Vec, bytes_, noise
from .world import number, order, wide

OK, ANY = -1, wide(BitVec("any table", 4))


def memory(name, size):
    """And the capacity."""
    capacity = BitVec(f"{name}.capacity", 64)
    return Region(name, Partial(0, size * capacity, 0), align=size).parts[0], capacity


class Ladder:
    def __init__(self, world, name, is_writable=True):
        self.w, self.name, (self.entries, self.capacity) = world, name, memory(f"{name} memory", 4)
        fields = {"capacity": (0, 8), "start": (8, 8), "len": (16, 8), "layout": (24, 344)}
        self.struct = Struct(f"{name} ladder", (368, 8, fields), {"layout": 4}, is_writable)
        self.entries.is_writable, self.parts = is_writable, [self.struct, self.entries]

    def enter(self, s):
        s.set_field(self.struct, "capacity", self.capacity)
        s.set_field(self.struct, "start", self.entries.region.anchor)

    def seen(self, s, layout):
        """By the world."""
        s = s.copy(is_frozen=True)
        s.memory[self.w.parts[self.name]] = Value.zero(8).bytes + layout + Value.zero(4).bytes
        return s

    def tables(self, s, part, applies, count=None):
        w, count = self.w, self.w.field(s, f"{self.name}.count") if count is None else count
        start, log = select(ANY, w.tables(s, self.name)), select(ANY, w.rungs(s, self.name, "log"))
        return ForAll(part, lambda at: And(applies, ULT(ANY, count), ULT(at - start, 4 << log)))

    def is_laid_out(self, s):
        get, rungs = lambda it: self.w.field(s, f"{self.name}.{it}"), lambda it: self.w.rungs(s, self.name, it)
        each = enumerate(zip(rungs("len"), rungs("log"), rungs("room_log")))
        first = And(order(20, get("index_bits"), 28), order(3, get("len_min"), get("len0"), 8), get("spacing0") == 0)
        others = [Implies(ULT(n, get("count")), And(order(3, a, 96), order(b, c, 26))) for n, (a, b, c) in each]
        return And(ULE(get("count"), 11), Or(get("count") == 0, first), *others)

    def fits(self, s, len_, count=None):
        w, start = self.w, select(ANY, self.w.tables(s, self.name))
        is_in = order(start, start + (4 << select(ANY, w.rungs(s, self.name, "room_log"))), 4 * len_)
        if count is None:
            return And(w.is_ladder(s, self.name), Implies(ULT(ANY, w.field(s, f"{self.name}.count")), is_in))
        return Implies(ULT(ANY, count), is_in)

    def invariant(self, s, *others):
        """It may have got other memory."""
        capacity, start, len_ = (s.field(self.struct, it) for it in ("capacity", "start", "len"))
        seen, places = self.seen(s, s.memory[self.struct][24:368]), [(self.entries, self.capacity), *others]
        is_there = [And(start == a.region.anchor, capacity == b) for a, b in places]
        facts = {self.name: And(order(len_, capacity, 1 << 50), Or(capacity == 0, *is_there), self.is_laid_out(seen))}
        facts[f"{self.name} fits"] = And(clauses(Implies(len_ != 0, self.fits(seen, len_))))
        return facts | {a.name: self.tables(seen, a, And(len_ != 0, b)) for (a, _), b in zip(places, is_there)}


def allocator(rust, fresh, capacity):
    def reserve(s, it, arguments):
        """For an empty vec, for which old memory is as good as new."""
        vec, len_, more, _, size = arguments
        s.require("it is empty", And(len_.term == 0, size.term == fresh.region.align))
        is_ok = Bool("is ok")
        s.assume(If(is_ok, ULE(more.term, capacity), capacity == s.load(vec, 8, 8).term))
        s.store(vec, Value.of(capacity) + Value.of(fresh.region.anchor), 8)
        return Value.of(If(is_ok, number(OK), 0)) + Value.zero(8)

    def fill(s, it, arguments):
        to, len_, value = arguments
        s.set_bytes(to, Value.of(s.fresh("byte", 8), value.poison), Value.of(4 * len_.term, len_.poison))

    names = {"17try_reserve_exact": reserve, "9spec_fill": fill, "9drop_glue": lambda *_: None}
    names["21do_reserve_and_handle"] = lambda s, *_: s.fail("there is room")
    return {a: c for a in rust.bodies for b, c in names.items() if b in a}


def apart(*parts):
    """`allocator()` does not hand out what is in use."""
    return {"apart": And(*(it.region.position() for it in parts), parts[0].region.anchor != parts[1].region.anchor)}


def has_room(w, capacity):
    return {"work": And(Or(capacity == 0, ULE(w.work.high // 64, capacity)), ULT(capacity, 1 << 50))}


def run(w, step, own, other, work, places, found=None):
    """The contract of a kernel, for real memory."""

    def call(s, it, values):
        t, parts = s.copy(is_frozen=True), w.parts
        t.memory[parts["r"]] = s.load(values[0], parts["r"].stop, 8).bytes
        get, addresses = lambda it: w.field(t, f"r.{it}"), {"r": values[0]}
        for name, field in [("own", "ladder")] + [("other", "attached")] * bool(s.pointer(get("attached")).region):
            addresses[name] = Value.of(get(field))
            t.memory[parts[name]] = s.load(addresses[name], parts[name].stop, 8).bytes
        t.memory.setdefault(parts["other"], parts["other"].initial)
        w.end, w.start, w.older_len, w.room = map(get, ["end", "start", "older_len", "room"])
        w.parser, w.has_other, w.may_store = t.field(parts["r"], "parser"), BoolVal("other" in addresses), BoolVal(True)
        a = SimpleNamespace(to=values[-1].term)
        # A ladder ends with 4 bytes of padding.
        defined = [Not(formula(Value(t.memory[parts[it]][: None if it == "r" else -4]).poison)) for it in addresses]
        facts = (
            {"defined": And(*defined, w.has_other == (get("attached") != 0), ULT(w.start, 1 << 32))}
            | w.facts(t, step.searches)
            | step.pre(t, a)
        )
        for pointer, size, part in [
            (values[1].term, w.work.high, work),
            *((get(a), b(get), c) for a, (b, c) in places.items()),
        ]:
            offset = s.offset(pointer, part)
            facts[part.name] = Or(
                number(size) == 0, And(part.region.holds(offset, size), offset & part.region.align - 1 == 0)
            )
        for ladder in [own, other][: len(addresses) - 1]:
            start = w.field(t, f"{ladder.name}.entries") == ladder.entries.region.anchor
            facts[ladder.name] = And(start, ladder.fits(t, s.field(ladder.struct, "len")))
            facts[ladder.entries.name] = ladder.tables(t, ladder.entries, True)
        s.run.require_all(s, "precondition", lambda _: facts)
        for name, address, size in step.places(t, a):
            t.set_field(
                parts[name.partition(".")[0]], name.partition(".")[2], step.any_value(t, name, size, s.fresh).term
            )
        for name, address in addresses.items():
            s.store(address, Value(t.memory[parts[name]]), 8)
        s.memory |= {it: Unknown("", None) for it in [own.entries, work, *[found] * bool(found)]}
        written = {"found": ForAll(found, lambda at: at < w.written(t))} if found else {}
        s.run.assume_all(
            s, lambda _: w.facts(t, step.searches) | written | {"tables": own.tables(t, own.entries, True)}
        )
        return Value.of(s.fresh("result", 64)) if it.type.size else None

    return call


def search(kernel, rust, w, steps, has_other=False):
    own, other, work, found = Ladder(w, "own"), Ladder(w, "other", False), Vec("work", 64, False), Vec("found", 12)
    Region("work memory", work.part, align=64), Region("found", found.part, align=4)
    given, (count, index) = Struct("Search", rust.layout("zstd_ladder::Search")), BitVecs("hint_count index", 64)
    prefix, older, hints = bytes_("prefix"), bytes_("older"), noise("hints", 12 * count, 4)
    counts, repeats = noise("counts", 1536, 4, True), noise("repeats", 12, 4, True)
    w.parts["found"], invariant = found.part, lambda s: own.invariant(s) | found.invariant(s)
    places = {"prefix": (lambda get: get("end"), prefix), "older": (lambda get: get("older_len"), older)}
    places |= {"hints": (lambda get: 12 * get("hint_count"), hints), "counts": (lambda _: 1536, counts)}
    places["found"] = lambda get: 12 * get("room"), found.part

    def enter(s):
        own.enter(s), other.enter(s)
        for it in (work, found):
            s.set_field(it.struct, "start", s.point(Pointer(it.part.region, it.part.start, 0)).term)
        for name, part, len_ in [
            ("prefix", prefix, prefix.stop),
            ("older", older, older.stop),
            ("hints", hints, count),
        ]:
            s.set_field(given, name, Concat(len_, part.region.anchor))
        s.set_field(given, "attached", Concat(index, other.struct.region.anchor if has_other else number(0)))
        s.call(own.struct, given, work.struct, counts, repeats, found.struct)
        facts = {"small": And(ULT(count, 1 << 50), ULT(found.capacity, 1 << 50), ULE(s.field(given, "parser"), 6))}
        return facts | apart(other.struct, own.struct) | has_room(w, work.capacity) | other.invariant(s) | invariant(s)

    len_, entries = lambda s: s.lanes("older'", 8)[1], BitVec("other ladder.len", 64)
    kinds = lambda s: [len_(s) == 0, entries == 0, And(len_(s) != 0, entries != 0)]

    def is_tail(s):
        is_in = And(order(8, len_(s), 1 << 30), ULE(len_(s), older.stop))
        return {"older": Or(len_(s) == 0, And(is_in, s.offset(s.lanes("older'", 8)[0], older) + len_(s) == older.stop))}

    cuts = [Cut("let mut tables = Tables", is_tail, None, kinds, {"older'": [range(8, 16, 8)]}, keeps_cases=True)]
    contracts = {a: run(w, b, own, other, work.part, places, found.part) for a, b in steps if "Search" in a}
    parts = [*own.parts, *other.parts, given, prefix, older, hints, counts, repeats]
    parts += [work.struct, work.part, found.struct, found.part]
    return kernel("search", parts, enter, cuts, invariant, contracts=contracts, dead=["it.layout"] * (not has_other))


def search_both(*rest):
    return search(*rest, True)


def fill(kernel, rust, w, steps):
    own, work, prefix = Ladder(w, "own"), Vec("work", 64, False), bytes_("prefix")
    Region("work memory", work.part, align=64)
    places = {"prefix": (lambda get: get("end"), prefix), "older": (lambda get: get("older_len"), prefix)}

    def enter(s):
        own.enter(s)
        s.set_field(work.struct, "start", work.part.region.anchor)
        s.call(own.struct, prefix, prefix.stop, *BitVecs("from to", 64), BitVec("index", 32), work.struct)
        return has_room(w, work.capacity) | own.invariant(s)

    contracts = {a: run(w, b, own, None, work.part, places) for a, b in steps if "4FillE" in a}
    return kernel("fill", [*own.parts, prefix, work.struct, work.part], enter, [], own.invariant, contracts=contracts)


def default(kernel, rust, w, steps):
    own, work = Ladder(w, "own"), Vec("work", 64).struct
    made = lambda s: own.invariant(s) | {"work": And(s.field(work, "capacity") == 0, s.field(work, "len") == 0)}
    return kernel("default", [*own.parts, work], lambda s: s.call(own.struct, work) or {}, [], made)


def make_work(kernel, rust, w, steps):
    work, fresh = Vec("work", 64).struct, memory("fresh", 64)
    invariant = lambda s: has_room(w, s.field(work, "capacity")) | {"empty": s.field(work, "len") == 0}
    enter = lambda s: s.call(work) or invariant(s) | {"small": ULT(fresh[1], 1 << 50)}
    return kernel("make_work", [work, fresh[0]], enter, [], invariant, contracts=allocator(rust, *fresh))


def reset(kernel, rust, w, steps):
    own, count = Ladder(w, "own"), BitVec("count", 64)
    rungs = Struct("rungs", (22, 1, {"all": (0, 22)}), {"all": 1})
    rungs.region.high = 2 * count

    def enter(s):
        own.enter(s)
        s.call(own.struct, rungs, count, *BitVecs("reach room next", 32))
        return {"count": ULT(count, 1 << 50)} | own.invariant(s)

    return kernel("reset", [*own.parts, rungs], enter, [], own.invariant, may_panic=True)


def copy_from(kernel, rust, w, steps):
    own, other, fresh = Ladder(w, "own"), Ladder(w, "other", False), memory("fresh", 4)

    def enter(s):
        own.enter(s), other.enter(s)
        s.call(own.struct, other.struct)
        return {"small": ULT(fresh[1], 1 << 50)} | apart(own.entries, fresh[0]) | own.invariant(s) | other.invariant(s)

    parts, cuts = [*own.parts, *other.parts, fresh[0]], [Cut("self.entries.extend_from_slice(")]
    return kernel("copy_from", parts, enter, cuts, lambda s: own.invariant(s, fresh), contracts=allocator(rust, *fresh))


def make_room(kernel, rust, w, steps):
    own, fresh, logs = Ladder(w, "own"), memory("fresh", 4), noise("logs", 4, 4)
    seen = lambda s, name: own.seen(s, s.value(name).bytes)
    rungs, count = lambda s, name, field: w.rungs(seen(s, name), "own", field), lambda s: w.field(
        seen(s, "old"), "own.count"
    )
    starts = lambda s, name: w.tables(seen(s, name), "own")
    powers = list(combinations([1 << it for it in range(4, 15)], 2))

    def enter(s):
        own.enter(s)
        s.call(own.struct, logs)
        return {"small": ULT(fresh[1], 1 << 50)} | apart(own.entries, fresh[0]) | own.invariant(s)

    def planning(s):
        at, _, done, left = s.lanes("iter", 8)
        facts = {"at": And(at == s.address_of("new") + 24 * done, ULE(done, count(s)), left == count(s) - done)}
        each = zip(*(rungs(s, a, b) for b in ("log", "room_log") for a in ("old", "new")))
        for n, (old, new, was, room) in enumerate(each):
            facts[n] = If(
                ULT(n, done),
                And(order(4, new, room, 26), Or(new == old, order(old, new, 14))),
                And(new == old, room == was),
            )
        return facts | {
            "len": And(ULE(s["len"], done << 26), 4 * s["len"] == select(done, starts(s, "new"))),
            "fits": own.fits(seen(s, "new"), s["len"], done),
            "ends": And(ends(s, done)),
        }

    def ends(s, done):
        return [Implies(ULT(n, done), ULE(it, 4 * s["len"])) for n, it in enumerate(starts(s, "new")[1:])]

    def place(s):
        return {"where": select(ANY, starts(s, "new")), "size": 4 << select(ANY, rungs(s, "new", "log"))}

    def target_of(s, done):
        return ForAll(fresh[0], lambda at: And(ULT(ANY, done), ULT(at - s["where"], s["size"])))

    def grown(s):
        logs = enumerate(zip(rungs(s, "old", "log"), rungs(s, "new", "log")))
        return [Implies(ULT(n, count(s)), Or(new == old, order(old, new, 14))) for n, (old, new) in logs]

    def copied(s, done, started):
        words = s.lanes("iter'", 8)
        is_at = lambda name, at, _, next_: And(
            at == s.address_of(name) + 24 * started, 4 * next_ == select(started, starts(s, name))
        )
        facts = {"at": And(order(done, started, count(s)), is_at("old", *words[:3]), is_at("new", *words[3:6]))}
        facts["sums"] = And(
            ULE(words[2], started << 26), ULE(words[5], started << 26), own.fits(seen(s, "new"), words[5], started)
        )
        return facts | {"copied": target_of(s, done)}

    def target(s):
        [call] = [it for block in s.frame.function.blocks.values() for it in block if "9spec_fill" in it.text]
        return [s.operand(it).term for it in call.operands[:2]]

    def ranges(s):
        (from_, some), (to, more), done = s.lanes("from", 8), target(s), s["done"] - 1
        start, is_source = s.offset(from_, own.entries), from_ != 0
        facts = {
            "to": And(
                more == s["len_to"], order(16, more, 1 << 26), fresh[0].region.holds(s.offset(to, fresh[0]), 4 * more)
            )
        }
        sizes = Or(some == more, *(And(some == a, more == b) for a, b in powers))
        start_, size = s["where"], s["size"]
        facts["table"] = Implies(done == ANY, And(s.offset(to, fresh[0]) == start_, 4 * more == size))
        facts["behind"] = Implies(ULT(ANY, done), order(start_, start_ + size, s.offset(to, fresh[0])))
        facts["from"] = Implies(is_source, And(sizes, start & 3 == 0, own.entries.region.holds(start, 4 * some)))
        at = s.fresh("at", 64)
        facts["source"] = s.is_frozen or Implies(
            And(is_source, done == ANY, ULT(at, 4 * some)), own.entries.initialized(s)(start + at)
        )
        return facts | copied(s, done, s["done"])

    def known(s):
        """What `ranges()` has found."""
        from_, some = s.lanes("from", 8)
        old, is_in = s.content(own.entries), lambda at, done=s["done"] - 1: And(
            from_ != 0, done == ANY, ULT(at - s.offset(from_, own.entries), 4 * some)
        )
        s.memory[own.entries] = Unknown("", None, (*old.facts, is_in))
        return {}

    def spreading(s):
        (done, end), (to, _, each) = s.lanes("iter", 8), s.words("self", 5)[2:]
        filled = ForAll(
            fresh[0], lambda at: And(s["done"] - 1 == ANY, ULT(at - s.offset(to, fresh[0]), 4 * done * each))
        )
        return {
            "done": ULE(done, end),
            "filled": filled,
            "copied": target_of(s, s["done"] - 1),
        }

    is_full = lambda s: BitVec("own ladder.len", 64) != 0
    source = lambda s: {"source": own.tables(seen(s, "old"), own.entries, is_full(s))}
    each = lambda get: lambda s: [get(s) == it for it in range(12)]
    sizes = lambda s: [And(s.lanes("from", 8)[1] == a, s["len_to"] == b) for a, b in powers]
    cuts = [
        Loop(
            "for (number, rung) in",
            planning,
            lambda s: s.lanes("iter", 8)[3],
            each(lambda s: s.lanes("iter", 8)[2]),
            {"new": [range(it + 8, it + 16, 4) for it in range(0, 288, 24)]},
        ),
        Cut(
            "let old_len =",
            lambda s: {
                "fits": And(
                    ULT(s["len"], 1 << 30),
                    *clauses(If(count(s) == 0, s["len"] == 0, own.fits(seen(s, "new"), s["len"]))),
                    *grown(s),
                    *ends(s, count(s)),
                )
            },
            note=lambda s: {"done": number(0), "turn": number(0)} | place(s),
        ),
        Cut(
            "if len == old_len {",
            lambda s: {a: order(b, s[a], b) for a, b in place(s).items()},
            forget={"where": 8, "size": 8},
        ),
        Loop(
            "for (from, to) in",
            lambda s: copied(s, s["done"], s["done"]) | source(s) | {"turn": order(s["turn"], s["done"], s["turn"])},
            lambda s: ~s["turn"],
            each(lambda s: s["done"]),
            note=lambda s: {it: s[it] + 1 for it in ("done", "turn")},
            joins_cases=True,
        ),
        Cut("match from {", lambda s: {"turn": s["done"] == s["turn"]} | ranges(s) | source(s), note=known),
        Cut("Some(from) if from.len()"),
        Cut("(to.chunks_mut(", cases=sizes, keeps_cases=True, within="make_room"),
        Loop("", spreading, lambda s: ~s.lanes("iter", 8)[0], within="fold"),
    ]
    return kernel(
        "make_room",
        [*own.parts, fresh[0], logs],
        enter,
        cuts,
        lambda s: own.invariant(s, fresh),
        contracts=allocator(rust, *fresh),
    )


ALL = [search, search_both, fill, default, make_work, reset, copy_from, make_room]
