"""What makes commands and writes them in `src/jsc/bindings/highway_brotli_quick.cpp`."""

from z3 import And, BoolVal, If, Implies, LShR, Or, UGE, ULE, ULT

from prover.ir.engine import Cut, Loop, Note
from prover.ir.memory import Pointer
from prover.ir.staged import resized

from .world import MARK, MAX_ROOM, PATH_END, PATHS, SYMBOLS, WORD, Generic, Step, least, local, most
from .world import number, order, symbol, up, weight, wide

NOW, SETTLED = ([f"state.{a}_{b}" for b in MARK] for a in ("now", "settled"))
LAST = [f"state.last{it}" for it in range(4)]


class Bits(Generic):
    windows = dict.fromkeys("ab", (2816, 4, 32, lambda a: 4 * a.size))

    def pre(self, s, a):
        facts = {"size": And(a.size & 7 == 0, ULE(a.size, 704))}
        return facts | self.w.all_(s, "*a", a.size) | self.w.all_(s, "*b", a.size)

    def cuts(self, a):
        return [Loop("i < size", lambda s: self.steps(s, self.lanes), up("i"), defined=["total", "sum"])]


class BitsOf(Step):
    """The first is for the input, the second for literals, and `bytes` counts from the first of them."""

    instances, long, options = 2, ["result"], {"variables": {"counts": local(1024, 4)}}

    def __init__(self, world, function):
        self.pointers = {"bytes": "literals"} if "ILm4E" in function.name else {}
        super().__init__(world, function)

    def any_value(self, s, name, size, variable):
        if name in self.pointers:
            return s.point(Pointer(self.targets[name].region, wide(variable) + 32, 34, 4))
        return super().any_value(s, name, size, variable)

    def pre(self, s, a):
        if self.template == [1]:
            return {"range": And(ULE(a.bytes, self.w.size), ULE(a.count, self.w.size - a.bytes))}
        first, room = LShR(a.bytes, 2), self.w.room - 8
        facts = {"range": And(a.bytes & 3 == 2, ULE(first, room), ULE(a.count, room - first))}
        return facts | self.w.all_(s, "literals", lambda it: ULT(it - first, a.count))

    def cuts(self, a):
        return [Loop("i += step)", lambda s: self.w.all_(s, "%counts", number(256)), up("i"))]


class Settle(Step):
    writes, sets = ["counts"], [*SETTLED, *LAST, "state.is_ready", "state.settled_bits", "state.flags"]
    options = {"variables": {"some": local(1024, 4)}}

    def pre(self, s, a):
        facts = {"some": And(a.state.now_commands != 0, a.state.is_ready == 0), "flag": ULE(a.is_end, 1)}
        return facts | self.w.symbols(s, a.state)

    def post(self, s, a, new, result):
        """The caller sets `is_ready` at the end."""
        old, new = a.state, new.state
        is_at = lambda mark: And([vars(new)[f"settled_{it}"] == vars(old)[f"{mark}_{it}"] for it in MARK])
        facts = {"settled": If(new.is_ready == 0, is_at("now"), is_at("settled")), "ready": ULE(new.is_ready, 1)}
        facts["some"] = new.settled_commands != 0
        facts["flags"] = new.flags | 1 == old.flags | 1
        return facts | self.w.tallied(s, type(new)(**vars(new) | {"is_ready": new.is_ready | a.is_end}))

    def cuts(self, a):
        w, now, settled = self.w, a.state.now_commands, a.state.settled_commands

        def adding(s):
            before = BoolVal(True), lambda it: If(ULT(it, resized(s["i"])), now, settled)
            facts = self.steps(s, self.lanes, s["i"], 1344)
            return facts | w.counted(s, a.state, before, (BoolVal(True), lambda _: now - settled))

        return [
            Loop("i += 16)", lambda s: {"i": self.small(s, "i")} | w.all_(s, "%some", number(256)), up("i")),
            Loop("i < 64;", lambda s: w.tallied(s, a.state), up("i")),
            Cut("if (state.settled.commands) {", lambda s: {"on": self.state(s).is_ready == 0} | w.tallied(s, a.state)),
            Loop("i += kLanes)", adding, up("i")),
        ]


class LongCommand(Step):
    long = ["result"]

    def pre(self, s, a):
        return {"lengths": And(ULE(a.insert, 1 << 24), order(2, a.copy, 1 << 24))}

    def post(self, s, a, new, result):
        return {"symbol": ULT(symbol(result), 704)}

    def cuts(self, a):
        is_in = lambda name: lambda s: {name: And(ULE(s[name], 1 << 24), ULT(s[f"{name}_code"], 24))}
        is_less = lambda name: lambda s: is_in(name)(s) | {"less": Or(s[f"{name}_code"] == 0, ULT(s[name], 1 << 24))}
        return [Loop(f"++{it}_code)", is_less(it), up(f"{it}_code")) for it in ("insert", "copy")]


class FarDistance(Step):
    long = ["result"]

    def pre(self, s, a):
        facts = {"codes": And(ULE(a.postfix_bits, 3), a.direct_codes == self.w.direct_codes)}
        return facts | {"distance": order(1 << 23, a.distance, self.w.farthest, WORD - 1)}

    def post(self, s, a, new, result):
        return {"symbol": ULT(symbol(result), self.w.symbols_for(self.w.farthest, a.postfix_bits))}


class Encode(Step):
    members, writes, sets = ["inserts", "recent"], ["commands", "codes", "counts"], ["state.now_commands"]

    def lengths(self, s, from_, count):
        w, is_in = self.w, lambda it: ULT(it - from_, count)
        facts = w.all_(s, "path.starts", is_in, lambda _, it: order(2, it, 1 << 24), " are lengths")
        return facts | w.all_(s, "path.distances", is_in, lambda _, it: ULE(it & WORD - 1, w.farthest), " are near")

    def padding(self, s, to):
        names = " ".join(PATHS[:3])
        return self.w.each(s, names, lambda it: Implies(ULT(it - to, self.lanes), self.w.have(s, names, it)), " after")

    def pre(self, s, a):
        w, state, from_ = self.w, a.state, vars(a)["from"]
        facts = {"range": And(order(from_, PATH_END), ULE(a.count, PATH_END - from_), state.is_ready == 0)}
        now = state.now_commands
        facts["room"] = order(state.settled_commands, now, now + a.count, LShR(w.room, 1) - 8)
        facts |= self.lengths(s, from_, a.count) | w.all_(s, "inserts", a.count, lambda _, it: ULE(it, 1 << 24))
        facts |= w.all_(s, "inserts", a.count + self.lanes - 1 & -self.lanes, title=" are set")
        facts |= self.padding(s, from_ + a.count) | w.all_(s, "recent", 4 * a.count)
        return facts | w.far_enough() | w.coded(s, state, now) | w.tallied(s, state)

    def post(self, s, a, new, result):
        facts = {"added": new.state.now_commands == a.state.now_commands + a.count}
        return facts | self.w.coded(s, new.state, new.state.now_commands) | self.w.tallied(s, new.state)

    def cuts(self, a):
        w, state, from_ = self.w, a.state, vars(a)["from"]
        now, settled, postfix = state.now_commands, state.settled_commands, w.of_kind("postfix_bits", state)
        is_long = lambda insert, copy: Or(UGE(insert, 130), UGE(copy, 2118))

        def is_far(distance, code):
            past = (distance & WORD - 1) - w.direct_codes - 1
            return And(past >= 0, UGE(LShR(past, postfix) + 4, 1 << 24), ULT(code - 16, 575 - 16))

        def lanes(s):
            names = "insert copy distance symbol distance_symbol".split()
            for it, (insert, copy, distance, command, code) in enumerate(zip(*(s.lanes(it, 4) for it in names))):
                is_in, symbols = ULT(s["i"] + it, wide(a.count)), w.of_kind("distance_symbols", state)
                yield f"command {it}", Implies(is_in, Or(ULT(command, 704), is_long(insert, copy)))
                yield f"distance {it}", Implies(is_in, Or(ULT(code, symbols), is_far(distance, code)))

        def roughly(s, done):
            end, get = now + least(resized(s["i"]) + self.lanes, a.count), lambda *it: w.get(s, *it)
            is_left = lambda at, holds: And(UGE(at, now + resized(s[done])), holds)
            long_ = lambda at: is_left(at, is_long(get("inserts", at - now), get("path.starts", at - now + from_)))
            far = lambda at, it: is_left(at, is_far(get("path.distances", at - now + from_), resized(it)))
            facts = w.all_(s, "commands", end, lambda at, it: Or(ULT(symbol(it), 704), long_(at)))
            return facts | w.all_(s, "codes", end, lambda at, it: Or(w.is_code(state, it), far(at, it)))

        def counting(s):
            after = BoolVal(True), lambda _: now - settled + resized(s["i"])
            return {"i": ULE(s["i"], s["count"])} | w.counted(s, state, (settled != 0, lambda _: settled), after)

        encoding = lambda s: self.steps(s, self.lanes, s["i"], PATH_END) | w.coded(
            s, state, now + least(resized(s["i"]), a.count)
        )
        return [
            Loop("i += kLanes)", encoding, up("i")),
            Note("(commands + i));", lemmas=lambda s: dict(lanes(s))),
            Cut("const auto is_usual", lambda s: roughly(s, "i")),
            Loop("size_t j = i;", lambda s: {"j": order(s["i"], s["j"], s["count"])} | roughly(s, "j"), up("j")),
            Loop("i < count; ++i)", counting, up("i")),
        ]


class GatherCarefully(Step):
    writes, pointers = ["literals"], {"literals": "literals"}

    def pre(self, s, a):
        first, room = LShR(a.literals, 2), self.w.room - 40
        facts = {"range": order(vars(a)["from"], a.to, self.w.size)}
        facts["room"] = And(a.literals & 3 == 0, ULE(first, room), ULE(a.to - vars(a)["from"], room - first))
        return facts | self.w.all_(s, "literals", first)

    def post(self, s, a, new, result):
        return self.w.all_(s, "literals", LShR(a.literals, 2) + a.to - vars(a)["from"])

    def cuts(self, a):
        def invariant(s, least_=0):
            done = s["from"] - wide(vars(a)["from"])
            facts = {"from": order(wide(vars(a)["from"]), s["from"], s["to"] + 7)}
            facts["start"] = Or(UGE(s["from"], least_), UGE(s["from"], s["to"]))
            facts["at"] = s.offset("literals", self.w.parts["literals"]) == 32 + wide(a.literals) + 4 * done
            return facts | self.w.all_(s, "literals", LShR(a.literals, 2) + resized(done))

        return [
            Loop("(from < 2 ||", invariant, up("from")),
            Loop("from + 14 <=", lambda s: invariant(s, 2), up("from")),
            Loop("from < to; ++from)", invariant, up("from")),
        ]


class Emit(Encode):
    """The first two matches may be the halves of one with `bonus` bytes or more."""

    writes, sets = [*PATHS[:3], *Encode.members, *SYMBOLS, "counts"], [*NOW, *LAST]
    # How many commands it adds to the matches.
    more = 0

    def arguments(self, s, values, without=None):
        a = super().arguments(s, values, without)
        a.last_end = self.w.end_before(s, a, "path", vars(a)["from"], a.to)
        return a

    def bonus(self, a):
        return a.bonus

    def frame(self, s, a):
        w, state, from_ = self.w, a.state, vars(a)["from"]
        is_short = ULE(weight(state) + (a.top - a.covered), w.room - 40)
        fits = ULE(state.now_literals + (a.top - a.covered), w.room - 40 + a.span + self.bonus(a))
        facts = {
            "range": order(1 + self.more, from_, a.to, PATH_END),
            "covered": And(state.now_covered == a.covered, order(w.dictionary_end, a.covered, a.top, w.size)),
            "size": And(ULE(a.top - a.covered, 1 << 24), state.is_ready == 0),
            "mark": If(a.mark == 0, a.span == 0, And(order(a.covered + 1, a.mark, a.top), ULE(a.span, a.top))),
            "room": Or(is_short, And(fits, ULE(state.now_commands + a.to - from_ + self.more, LShR(w.room, 1) - 8))),
        }
        return facts | w.far_enough() | w.symbols(s, state)

    def is_placed(self, s, a, from_, it, first):
        before, end = self.w.end_before(s, a, "path", from_, it), self.w.get(s, "path.ends", it)
        is_in = And(order(a.covered, a.top), order(before, first, first + 2, end, a.top), ULE(before + 18, self.w.size))
        saves = Implies(ULT(before, a.mark), If(UGE(end, a.mark), ULE(first + a.span, end), ULE(end + a.span, a.top)))
        is_long = order(first + a.bonus, self.w.get(s, "path.ends", from_ + 1), a.top)
        is_half = And(Or(it != from_, is_long), Or(it != from_ + 1, first == before))
        return And(self.w.has(s, "path.ends", it), is_in, UGE(before, a.covered), saves, Or(a.bonus == 0, is_half))

    def pending(self, s, a, from_, done, is_final=lambda *_: True):
        def holds(it):
            start, end, distance = (self.w.get(s, part, it) for part in PATHS[:3])
            is_near = If(is_final(it), ULE(distance, self.w.farthest), self.w.is_copy(start, end, distance))
            first = most(start, self.w.end_before(s, a, "path", from_, it))
            is_known = Or(is_near, And(self.w.tries_words, self.w.is_word(distance)))
            is_known = And(self.w.have(s, "path.starts path.distances", it), is_known)
            return Implies(And(ULE(done, it), ULT(it, a.to)), And(self.is_placed(s, a, from_, it, first), is_known))

        facts = {"bonus": Or(a.bonus == 0, And(a.mark == 0, ULE(from_ + 2, a.to), ULE(a.bonus, a.top)))}
        return facts | self.w.each(s, " ".join(PATHS[:3]), holds)

    def pre(self, s, a):
        return self.frame(s, a) | self.pending(s, a, vars(a)["from"], vars(a)["from"])

    def post(self, s, a, new, result):
        old, new, added = a.state, new.state, a.last_end - a.covered
        saved, count = If(UGE(a.last_end, a.mark), a.span, 0) + self.bonus(a), a.to - vars(a)["from"]
        facts = {
            "covered": And(new.now_covered == a.last_end, order(a.covered, a.last_end, a.top)),
            "weight": And(ULE(weight(new), weight(old) + added), ULE(old.now_literals, new.now_literals)),
            "fewer": ULE(new.now_literals + saved, old.now_literals + added),
            "added": order(old.now_commands + count, new.now_commands, old.now_commands + count + self.more),
        }
        return self.w.symbols(s, new) | facts

    def cuts(self, a):
        w, state, from_ = self.w, a.state, vars(a)["from"]
        get = lambda s, it: w.get(s, "path.ends", it)
        ends = lambda s: {
            "ends": And(w.has(s, "path.ends", from_ - 1, a.covered.__eq__), get(s, a.to - 1) == a.last_end)
        }

        def measuring(s):
            done = least(resized(s["i"]), a.to - from_)
            is_placed = lambda at, it: self.is_placed(s, a, from_, from_ + at, get(s, from_ + at - 1) + it)
            facts = self.steps(s, self.lanes, s["i"], PATH_END) | ends(s) | self.lengths(s, from_, done)
            facts |= self.padding(s, a.to) | w.all_(s, "inserts", s["i"], title=" are set")
            facts |= w.all_(s, "path.ends", lambda it: ULT(it - from_, a.to - from_), title=" are set")
            return facts | w.all_(s, "inserts", done, is_placed) | self.pending(s, a, from_, from_ + done)

        def gathering(s):
            i, count, few = resized(s["i"]), resized(s["literal_count"]), s["few"]
            at, more = get(s, from_ + i - 1), count - state.now_literals
            facts = {"i": ULE(s["i"], s["count"]), "at": order(a.covered, at, a.top)}
            facts["count"] = order(wide(state.now_literals), s["literal_count"], wide(w.room - 40))
            facts["few"] = Or(few == 0, And(few == 9, UGE(at, 2)))
            facts["weight"] = ULE(more + 2 * i, at - a.covered)
            facts["fewer"] = Or(ULT(at, a.mark), ULE(more + a.span, at - a.covered))
            past = If(i == 1, get(s, from_ + 1), at)
            facts["bonus"] = Or(i == 0, a.bonus == 0, ULE(more + a.bonus, past - a.covered))
            return facts | w.gathered(s, state, state.now_commands + i, count) | w.all_(s, "recent", 4 * i)

        return [
            Loop("i += kLanes)", measuring, up("i")),
            Loop("few = 9)", gathering, up("i"), defined=["recent", "literal_count"]),
        ]


class EmitAll(Emit):
    sets, more = [*Emit.sets, "mark", "span", "bonus"], 1

    def bonus(self, a):
        return number(0)

    def pre(self, s, a):
        w, from_ = self.w, vars(a)["from"]
        is_read = lambda at, *_: ULE(w.end_before(s, a, "path", from_, at) + 18, w.size)
        return self.frame(s, a) | w.matches(s, a, "path", from_, a.to, None, True, w.tries_words, is_read)

    def cuts(self, a):
        w, first = self.w, vars(a)["from"]
        ghosts = lambda s: type(a)(**vars(a) | vars(self.ghosts(s)))

        def halving(s):
            is_long = UGE(w.get(s, "path.ends", first), a.mark)
            return {"mark": If(is_long, 0, a.mark), "span": If(is_long, 0, a.span), "bonus": If(is_long, a.span, 0)}

        def halved(s, is_final=lambda _: w.dictionary_end == 0):
            from_, new = resized(s["from"]), ghosts(s)
            is_moved = And(new.mark == 0, new.span == 0, new.bonus == a.span)
            facts = {"from": And(order(wide(first - 1), s["from"], wide(first)), Or(from_ == first, ULT(first, a.to)))}
            facts["ghosts"] = Or(is_moved, And(new.mark == a.mark, new.span == a.span, new.bonus == 0))
            facts["last"] = w.end_before(s, a, "path", from_, a.to) == a.last_end
            return facts | self.pending(s, new, from_, from_, is_final)

        def shifting(s):
            i = resized(s["i"])
            facts = {"i": order(s["from"], s["i"], s["to"])}
            facts["at"] = s["at"] == wide(w.end_before(s, a, "path", resized(s["from"]), i))
            return facts | halved(s, lambda it: Or(w.dictionary_end == 0, ULT(it, i)))

        return [
            Note("const uint32_t start =", note=lambda s: {"bonus": number(0)}),
            Note("[--from] = start;", note=halving),
            Cut("input.dictionary_end && i < to", halved),
            Loop("input.dictionary_end && i < to", shifting, up("i"), defined=["at"]),
        ]


class BrotliQuickClose(Step):
    writes = EmitAll.writes
    sets = [*EmitAll.sets, *Settle.sets, "covered", "top"]
    sets += [f"state.{it}" for it in "favorite trust held_end held_distance literal_cost".split()]

    def extent(self, a):
        """Where it ends, and how many literals and commands it adds at the most."""
        state, holds = a.state, a.state.held_distance != 0
        end = most(a.end, If(holds, state.held_end, state.now_covered))
        literals = end - state.now_covered - If(holds, state.held_end - state.held_start, 0)
        return end, literals, If(holds, number(3), 1)

    def pre(self, s, a):
        w, state, (end, literals, commands) = self.w, a.state, self.extent(a)
        is_short = ULE(weight(state) + (end - state.now_covered), w.room - 128)
        fits = And(ULE(state.now_literals + literals, w.room - 40), ULE(state.now_commands + commands, 28000))
        facts = {
            "covered": And(order(w.dictionary_end, state.now_covered, w.size), w.ahead(state), w.begun(state)),
            "end": And(ULE(end, w.size), ULE(end - state.now_covered, 1 << 24), state.is_ready == 0),
            "held": And(w.is_held(state), Or(state.held_distance == 0, ULE(state.now_covered + 18, w.size))),
            "room": Or(is_short, And(fits, w.room == MAX_ROOM)),
        }
        return facts | w.far_enough() | w.symbols(s, state)

    def post(self, s, a, new, result):
        old, new, (end, literals, commands) = a.state, new.state, self.extent(a)
        facts = {
            "ready": And(new.is_ready == 1, new.held_distance == 0, new.flags | 1 == old.flags | 1),
            "covered": And(new.now_covered == end, self.w.ahead(new), self.w.begun(new)),
            "weight": ULE(weight(new), weight(old) + (end - old.now_covered) + 2),
            "fewer": ULE(new.now_literals, old.now_literals + literals),
            "added": order(old.now_commands, new.now_commands, old.now_commands + commands),
            "settled": Or(new.now_commands == 0, new.settled_commands != 0),
        }
        return self.w.symbols(s, new) | facts

    def cuts(self, a):
        w, old, (end, literals, commands) = self.w, a.state, self.extent(a)

        def extending(s):
            return {"held": And(w.is_held(self.state(s)), order(old.held_end, self.state(s).held_end, end))}

        def only(s):
            last = self.state(s).held_end
            return {"covered": old.now_covered, "top": last, "mark": last, "span": last - old.held_start}

        def emitted(s, done):
            new = self.state(s)
            facts = {"covered": And(order(old.now_covered, new.now_covered, end), new.held_distance == 0)}
            facts["ahead"] = w.ahead(new)
            facts["end"] = new.now_covered == end if done else end == most(a.end, new.now_covered)
            facts["weight"] = ULE(weight(new), weight(old) + (new.now_covered - old.now_covered) + 2 * done)
            facts["fewer"] = ULE(new.now_literals + (end - new.now_covered), old.now_literals + literals)
            facts["added"] = order(old.now_commands, new.now_commands, old.now_commands + commands + done - 1)
            return w.symbols(s, new) | facts

        return [
            Loop("while (held.end <", extending, lambda s: ~self.state(s).held_end),
            Note("EmitAll(", note=only),
            Cut("if (Mark& now =", lambda s: emitted(s, 0)),
            Cut("if (state.now.commands !=", lambda s: emitted(s, 1)),
        ]


STEPS = [Bits, BitsOf, Settle, LongCommand, FarDistance, Encode, GatherCarefully, Emit, EmitAll, BrotliQuickClose]
