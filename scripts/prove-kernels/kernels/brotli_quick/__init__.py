"""`src/highway/brotli_quick.rs`, and the kernel that drives the others."""

import re
from copy import copy
from functools import lru_cache, partial
from itertools import accumulate
from types import SimpleNamespace

from z3 import And, BitVec, BitVecs, Bool, Concat, If, Implies, LShR, Not, Or, UGE, UGT, ULE, ULT

from prover.ir.engine import Cut, Loop, Note, NthLoop
from prover.ir.memory import Cells, ForAll, Pointer, Region, Struct, Unknown
from prover.ir.semantics import undefined
from prover.ir.staged import resized
from prover.values import Value, formula

from .. import highway
from . import commands, output, paths, search
from .world import FIRST_COMMAND, LONG, MAX_ROOM, MAX_WORD_ADDRESS, NAMESPACES, SCRATCH, SYMBOLS, TABLES
from .world import USUAL, WORD, Memory, Output, least, most, number, order, proofs, provided, steps, up
from .world import weight, wide

MARKS, HELD = {"*state": [range(0, 40, 4), range(40, 48), range(48, 56, 4)], "at": 8}, {"*state": [range(24, 36, 4)]}


class ParseHastily(search.LookBack):
    members, writes = [], [*SCRATCH, *SYMBOLS, *TABLES, "counts"]
    options = {"is_tidy": True}

    def __init__(self, world, function):
        self.sets = [*Memory.ghosts, *(f"state.{it}" for it in world.structs["state"][2])]
        super().__init__(world, function)

    def within(self, a, state, at):
        covered = And(order(a.state.now_covered, state.now_covered, a.end), order(a.at, at, a.end))
        facts = {"within": And(covered, Or(state.held_distance == 0, ULE(state.held_end, a.end)))}
        return facts | {"begun": self.w.begun(state)}

    def pre(self, s, a):
        return self.start(s, a) | {"hasty": And(self.w.shortcuts == 2, a.settings.grams1 == self.w.grams1)}

    def start(self, s, a):
        w, covered = self.w, a.state.now_covered
        facts = {"range": And(ULE(w.origin, a.at), order(80, w.size), ULE(a.end, least(w.size - 80, w.limit)))}
        facts["start"] = And(ULE(most(w.origin, w.dictionary_end), covered), ULE(a.end - covered, 1 << 24))
        facts["open"] = And(a.state.is_ready == 0, Or(w.radius == 0, w.dictionary_end == 0))
        return facts | self.within(a, a.state, a.at) | w.resting(s, a, a.state, a.at) | w.far_enough()

    def post(self, s, a, new, result):
        is_on = If(new.state.is_ready == 0, result == a.end, new.state.settled_covered != self.w.block_start)
        is_settled = Or(new.state.is_ready == 0, new.state.now_commands == 0, new.state.settled_commands != 0)
        facts = {"progress": And(is_on, is_settled)} | self.within(a, new.state, result)
        return facts | self.w.resting(s, new, new.state, result)

    def adapted(self, s):
        facts = {"state": self.w.facts(SimpleNamespace(state=self.state(s)))["always: state"]}
        return facts | {"defined": self.struct(s.copy(is_frozen=True), "state", self.w.state.region.anchor)[1]}

    def parsing(self, a, s, state=None):
        state, at = state or self.state(s), resized(s["at"])
        facts = {"open": And(self.small(s, "at"), state.is_ready == 0)} | self.adapted(s) | self.within(a, state, at)
        return facts | self.w.resting(s, self.ghosts(s), state, at)

    def weighed(self, s):
        state = self.state(s)
        return {"some": Or(s["pending"] == 0, state.held_distance != 0, ULT(wide(state.now_covered), s["at"]))}

    def going(self, a, s, extra=128):
        state, at = self.state(s), resized(s["at"])
        holds, covered = state.held_distance != 0, state.now_covered
        pending = at - least(at, If(holds, state.held_end, covered)) + If(holds, state.held_start - covered, 0)
        facts = {"light": And(ULT(pending, 48000 + extra), ULT(weight(state) + pending, 48000 + extra))}
        return self.parsing(a, s) | {"on": order(s["began"], at, a.end - 1)} | facts

    def holding(self, a, s):
        state, facts = self.state(s), self.going(a, s)
        is_near = Or(state.held_distance == 0, UGT(wide(state.held_end) + 256, s["at"]))
        return facts | {
            "held": And(self.w.is_held(state), is_near),
            "room": Or(self.w.room == MAX_ROOM, facts["room"].arg(0)),
        }

    def moved(self, a, s):
        state = self.state(s)
        return self.going(a, s) | {"near": Or(state.held_distance == 0, ULE(wide(state.held_end), s["at"] + 32))}

    def framing(self, s):
        at, length, limit = (resized(s[it]) for it in ("at", "length", "limit"))
        return {"chunk_start": at, "chunk_size": length, "covered": self.state(s).now_covered, "top": at + limit}

    def marking(self, s, stays=True):
        state = self.state(s)
        length = state.held_end - state.held_start
        is_long = And(state.held_distance != 0, stays, UGT(length, LONG))
        return {"mark": If(is_long, state.held_end, 0), "span": If(is_long, length, 0), "sides": state.flags & 17}

    def framed(self, a, s, spare=0):
        g, state = self.ghosts(s), self.state(s)
        facts = {"small": self.small(s, "from", "to")} | self.adapted(s) | self.w.frame(g) | self.w.tables(g, state)
        facts["top"] = order(g.chunk_start + g.chunk_size, g.top, least(a.end, g.chunk_start + g.chunk_size + 48))
        facts["budget"] = ULE(weight(state) + g.chunk_start + spare, g.covered + g.span + 48129 + LONG)
        return facts | {"credit": And(Or(state.word_credit == 0, self.w.tries_words), state.flags & 17 == s["sides"])}

    def is_kept(self, s, name):
        state, last = self.state(s), self.w.end_before(s, self.ghosts(s), name, resized(s["from"]), resized(s["to"]))
        start, end, distance = state.held_start, state.held_end, state.held_distance
        first = most(start, last)
        is_long = Or(UGE(last, s["mark"]), ULE(first + s["span"], end))
        is_in = And(order(first, first + 2, end, s["top"]), UGT(wide(end) + 256, s["at"]), is_long)
        return If(distance == 0, UGE(last, s["mark"]), And(is_in, self.w.is_copy(start, end, distance)))

    def cuts(self, a):
        w, tables = self.w, lambda s: self.w.tables(self.ghosts(s), self.state(s))

        def found(s):
            to, length, covered = (resized(s[it]) for it in ("to", "length", "ParseHastily.covered"))
            top = least(s["top"], s["chunk_start"] + length + 32)
            facts = {"length": And(order(1, s["length"], s["limit"]), ULE(covered, top))} | self.framed(a, s)
            return facts | search.appended(w, s, number(3), to, covered, s["chunk_start"] - 256, top)

        def nearer(s):
            return {"top": least(s["top"], resized(s["at"] + s["length"]) + 32), "chunk_size": resized(s["length"])}

        def path(s):
            return self.framed(a, s) | w.path(s, self.ghosts(s), "path", resized(s["from"]), resized(s["to"]), 0, True)

        return [
            Loop("while (at < end)", partial(self.parsing, a), up("at"), note=lambda s: {"began": resized(s["at"])}),
            Cut("if (!state.table_bits)", partial(self.going, a, extra=0), forget=MARKS),
            Cut("&& held.end >= at)", lambda s: self.holding(a, s) | tables(s), forget=MARKS),
            Cut("const bool is_probe", lambda s: self.moved(a, s) | tables(s), forget=MARKS),
            Note("const uint32_t gram", note=lambda s: self.framing(s) | self.marking(s)),
            Cut("state.is_dense = state", found, forget={"to": 8, "length": 8}, note=nearer),
            Cut("if (to != from && found", path, forget={"from": 8, "mark": 4, "span": 4}),
            Cut("if (to != from && path", path, forget={"to": 8}),
            Cut("if (to != from)", lambda s: path(s) | {"last": self.is_kept(s, "path")}, forget=HELD | {"to": 8}),
            Cut("const size_t open", lambda s: self.parsing(a, s) | {"on": UGT(s["at"], wide(s["began"]))}),
        ]


class BrotliQuickParse(ParseHastily):
    def pre(self, s, a):
        return self.start(s, a)

    def settings(self, s):
        return self.struct(s.copy(is_frozen=True), "settings", s.address_of("settings"))[0]

    def adapted(self, s):
        it, w = self.settings(s), self.w
        facts = {"fine": it.grams0 == If(self.state(s).flags & 4 != 0, least(w.grams0, 4), w.grams0)}
        facts["grams"] = w.facts(SimpleNamespace(settings=it))["always: adapted grams"]
        return super().adapted(s) | facts

    def may_retry(self, s):
        return If(Or(self.state(s).is_barren != 0, UGT(self.settings(s).grams0, 4)), number(1), 0)

    def going(self, a, s, extra=128):
        return super().going(a, s, extra) | {"retry": ULE(self.may_retry(s), s["could retry"])}

    def cuts(self, a):
        w, may_retry, holding, going = self.w, self.may_retry, partial(self.holding, a), partial(self.going, a, extra=0)
        weighed = lambda s: {"full": Or(s["is_full"] == 0, self.state(s).now_commands != 0)} | self.weighed(s)

        def periodic(s):
            is_long = And(ULE(s["period"], 128), ULE(s["at"] + 512, s["end"]))
            is_free = And(is_long, ULE(wide(self.state(s).now_covered), s["at"]))
            return {"period": Or(ULE(s["period"], 16), self.state(s).held_distance != 0, is_free)}

        moved = lambda s: self.moved(a, s) | periodic(s) | {"first": ULE(s["first"], 80)}
        is_listed = lambda s: Or(self.state(s).is_barren != 0, w.is_sparse(self.state(s)))
        tables = lambda s: w.tables(self.ghosts(s), self.state(s))

        def indexed(s):
            state, facts = self.state(s), {"length": wide(s["chunk_size"]) == s["length"]}
            facts["sparse"] = (s["is_sparse"] != 0) == w.is_sparse(state)
            facts |= self.looked_up(s, state, state.is_barren != 0, s["chunk_start"], s["chunk_size"])
            return facts | moved(s) | tables(s)

        def ordered(s):
            first, chunk = If(s["is_sparse"] != 0, number(16), 0), SimpleNamespace(at=s["chunk_start"])
            facts = {"count": order(16, s["count"], 17 + 6 * 684)} | self.nodes(s, chunk, s["count"], first=first)
            return facts | provided(Not(is_listed(s)), w.stopped(s, s["chunk_size"]))

        marking = lambda s: self.marking(s, s["competes"] == 0) | {"was listed": If(is_listed(s), number(1), 0)}
        places = [SCRATCH[it][0] for it in ("path.starts", "out.starts")]
        is_at = lambda s, name, it: s.offset(name, w.parts["valid"]) == places[it]
        either = lambda s: [And(is_at(s, "path", it), is_at(s, "spare", 1 - it)) for it in range(2)]

        def path(s, *kind, spare=0):
            g, from_, to, facts = self.ghosts(s), resized(s["from"]), resized(s["to"]), self.framed(a, s, spare)
            for name, case in zip(["path", "out"], either(s)):
                facts |= {f"{name} {a}": b for a, b in provided(case, w.path(s, g, name, from_, to, *kind)).items()}
            return facts

        def chosen(s):
            facts = {"from": UGE(s["from"], 8), "long": Or(s["mark"] == 0, UGT(s["span"], LONG))}
            return facts | path(s, 0, spare=1)

        def checked(s):
            facts = {"walked": Or(is_listed(s), s["was listed"] == 0), "side": self.state(s).flags & 17 == s["sides"]}
            return self.adapted(s) | tables(s) | facts

        def kept(s):
            last = {f"{a} last": Implies(b, self.is_kept(s, a)) for a, b in zip(["path", "out"], either(s))}
            return path(s, None, True, w.tries_words) | last

        def emitted(s):
            state = self.state(s)
            state.held_start = most(state.held_start, state.now_covered)
            return {"more": ULE(s["before"], wide(state.now_literals))} | self.parsing(a, s, state)

        ghosts = {"from": 8, "to": 8, "mark": 4, "span": 4}
        paths = dict(cases=either, forget=ghosts | {"path": 8, "spare": 8, "top": 4})
        return [
            Loop(
                "while (at < end)",
                partial(self.parsing, a),
                lambda s: 2 * (s["end"] - s["at"]) + wide(may_retry(s)),
                note=lambda s: {"began": resized(s["at"]), "could retry": may_retry(s)},
            ),
            Cut("const size_t odd = now.literals", weighed),
            Cut("if (!now.commands && !state.is_barren)", going, forget=MARKS),
            Cut("const uint32_t last = state.last[0]", going, forget=MARKS),
            Cut("const uint32_t period =", going, forget=MARKS),
            Cut("size_t first = 0;", lambda s: holding(s) | periodic(s), forget=MARKS | {"period": 4}),
            Loop("i += kChunk)", lambda s: holding(s) | {"i": order(s["at"], s["i"], 1 << 32)}, up("i")),
            Cut("const size_t length = period", moved, forget=MARKS | {"first": 8}),
            Note("state.is_barren && is_prepared", note=self.framing),
            Cut("at, length, state.is_barren, state", moved),
            Cut("const ptrdiff_t dictionary_end", indexed),
            Note("const ptrdiff_t lowest", note=marking),
            Cut("Walk(input.bytes + at, std::min", lambda s: self.padded(s, s["chunk_start"], s["chunk_size"])),
            Cut("Path *path =", ordered, forget={"count": 8}),
            Cut("if (is_sparse && from < to", chosen, forget=ghosts),
            Cut("const size_t matched", chosen, forget=ghosts),
            Cut("settings.grams[0] > 4) &&"),
            Cut("held.distance = 0;", checked),
            Cut("bool repeats =", lambda s: path(s, 0), **paths, keeps_cases=True),
            Cut("if (repeats &&"),
            Cut("if (input.dictionary_end) {", lambda s: path(s, 16), **paths, joins_cases=True),
            Cut("if (state.word_credit &&", lambda s: path(s, 33, True), **paths),
            Cut("at += length;", lambda s: path(s, None, True, w.tries_words), **paths),
            Cut("const size_t before =", kept, cases=either, forget=paths["forget"] | HELD),
            Cut("before < kSome &&", emitted),
        ]


STEPS = [*search.STEPS, *paths.STEPS, *commands.STEPS, ParseHastily, BrotliQuickParse, *output.STEPS]
ENTRIES = [search.BrotliQuickIndex, BrotliQuickParse, commands.BrotliQuickClose]
ENTRIES += [output.BrotliQuickWrite]
# Where the symbols start in `work`.
SYMBOLS_AT = 64 * (170 + 3210)
NEW = "format: &'static Format, last: &[u32; 4], words: bool) -> Compressor { Compressor::new(format, *last, words"
MAKERS = {"first": f"({NEW}, Spare::default()) }}", "next": f"(old: Compressor, {NEW}, old.into_spare()) }}"}
modules = lru_cache(None)(partial(highway.modules, name="brotli_quick", functions=MAKERS))
long = lambda it: Concat(BitVec(f"high half of {it}", 32), it)


class Compressor:
    """The arrays of the world are parts of two allocations, whose sizes are ghosts."""

    def __init__(self, build, namespace, best):
        self.modules = rust, module = modules(build)
        self.w = w = Memory(module, USUAL)
        size, align, fields = rust.layout("brotli_quick::Compressor")
        nested = {it: w.structs[it][2] for it in ("settings", "state")}
        nested |= dict.fromkeys(["tables", "work"], {"capacity": (0, 8), "start": (8, 8), "len": (16, 8)})
        nested["layout"] = {"tag": (0, 8), "origin": (8, 8), "dictionary_end": (16, 8)}
        for name, inner in nested.items():
            start = fields.pop(name)[0]
            fields |= {f"{name}.{a}": (start + b, c) for a, (b, c) in inner.items()}
        self.it = Struct("self", (size, align, fields), is_writable=True)
        self.format, self.input = (Struct(it, rust.layout(f"brotli_quick::{it}")) for it in ("Format", "Input"))
        self.memory, self.settings = Struct("memory", w.structs["memory"]), Struct("settings", w.structs["settings"])
        self.vec = Struct("vec", (24, 8, nested["work"]), is_writable=True)
        self.position, capacity, self.len = BitVecs("position vec.capacity vec.len", 64)
        self.before = least(LShR(self.position, 3), self.len)
        w.parts["output"] = Region("output", Output(-self.before, capacity - self.before, 0)).parts[0]
        w.parts["bytes"].stop = w.parts["bytes"].region.high = long(w.size)
        self.allocations = {"tables": (highway.noise("tables", 4, 4), 4), "work": (w.state, 64)}
        w.state.check, w.state.region.high = partial(self.check, w.state.check), SYMBOLS_AT
        # The invariant tells whether these are initialized.
        for part, (start, size) in [(w.state, (0, 96)), (self.it, (fields["layout.origin"][0], 16))]:
            part.initial[start : start + size] = [
                (*it[:2], Bool(f"no {part.name}")) for it in part.initial[start:][:size]
            ]
            part.leave = lambda s: None
        self.contracts = {a: partial(self.call, b) for a, b in steps(ENTRIES, w, module, namespace)}
        external = {"___rust_alloc": self.allocate, "___rust_dealloc": self.free, "_v2": lambda *_: None}
        external["___rust_realloc"] = lambda s, *_: s.fail("nothing moves")
        self.contracts |= {it: b for a, b in external.items() for it in rust.declared if it.endswith(a)}
        self.best = best

    def check(self, check, s, *access):
        check(s, *access)
        s.require("it is allocated", UGE(s["work size"], 128))

    def renew(self, s, align, size):
        [name] = [a for a, (_, b) in self.allocations.items() if b == align.term.as_long()]
        if name == "tables":
            s.ghosts |= {a + b: Value.zero(4) for a in ("", "special ") for b in TABLES}
        else:
            s.memory |= {self.w.parts[it]: Unknown("", True) for it in (*SYMBOLS, "counts")}
            s.set_slot(self.w.state, undefined(128).bytes)
        old, s.ghosts[f"{name} size"] = s[f"{name} size"], Value.of(size)
        return old, self.allocations[name][0].region.anchor

    def allocate(self, s, it, values):
        is_refused = s.fresh("is_refused", 1) == 1
        old, start = self.renew(s, values[1], If(is_refused, 0, values[0].term))
        s.require("the last one is gone", old == 0)
        return Value.of(If(is_refused, 0, start))

    def free(self, s, it, values):
        old, start = self.renew(s, values[2], wide(number(0)))
        s.require("it is an allocation", And(values[0].term == start, values[1].term == old, old != 0))

    def table_sizes(self, w):
        used = [If(ULT(a, w.table_count), wide((4 << b) + 128), 0) for a, b in enumerate(w.array("table_bits"))]
        return [*(wide((4 << it) + 128) for it in (w.prepared_bits, w.landmark_bits, w.seam_bits)), *used]

    def call(self, step, s, it, values):
        """With pointers to the arrays of the world."""
        w, named = self.w, step.named(values)
        if "memory" in named:
            address = lambda at: s.point(s.moved(s.pointer(named["memory"].term), at))
            real = {a: s.load(address(b), 8, 8) for a, (b, _) in self.memory.fields.items()}
            s.require("the pointers are defined", Not(formula(Value.join(real.values()).poison)))
            is_at = lambda value, part, at: s.offset(value.term, part) == at
            *starts, end = accumulate(self.table_sizes(w), initial=0)
            s.require("the tables fit", ULE(end, s["tables size"]))
            for name, start, size in zip(TABLES, starts, self.table_sizes(w)):
                s.require(f"{name} is there", Or(size == 0, is_at(real[name], self.allocations["tables"][0], start)))
                s.require(f"{name} has the size", size == w.parts[name].stop)
            *starts, end = accumulate((w.parts[it].region.high for it in SYMBOLS), initial=SYMBOLS_AT)
            s.require("the arrays fit", ULE(end, s["work size"]))
            for name, start in zip(SYMBOLS, starts):
                s.require(f"{name} is there", is_at(real[name], w.state, start + w.zero(w.parts[name])))
            scratch = "both" if "both" in named else "scratch"
            s.require("the scratch is there", is_at(named[scratch], w.state, SYMBOLS_AT - w.scratch.high))
            s.require("words", is_at(real["words"], w.parts["words.first_four"], 0))
            s.require("dictionary", is_at(real["dictionary"], w.parts["dictionary"], 0))
            s.require("contexts", is_at(real["contexts"], self.format, self.format.fields["contexts"][0]))
            named |= {"memory": Value.of(self.memory.region.anchor), scratch: Value.of(w.scratch.anchor)}
        if "out" in named:
            s.require("there is space", ULE(wide(w.space), w.parts["output"].stop))
        result = step.call(s, it, list(named.values()))
        s.run.assume_all(s, lambda s: self.filled(self.len) if "out" in named else {})
        return result

    def filled(self, len_):
        return {"filled": ForAll(self.w.parts["output"], lambda at: at < len_ - self.before)}

    def invariant(self, s, part=None):
        part, w = part or self.it, copy(self.w)
        get, ghosts = partial(s.field, part), SimpleNamespace(**{it: s[it] for it in w.ghosts})
        is_defined = lambda it, names: And(
            [Not(formula(Value(s.memory[it][a : a + b]).poison)) for a, b in map(it.fields.get, names)]
        )
        vars(w).update({it: get(f"settings.{it}") for it in self.settings.fields})
        w.origin, w.dictionary_end = resized(get("layout.origin")), resized(get("layout.dictionary_end"))
        w.room, w.limit = resized(get("room")), resized(least(get("limit"), WORD))
        w.block_start = resized(get("block_start"))
        w.reach = If(w.dictionary_end != 0, WORD - 1, w.max_backward)
        is_paused, has_layout, layout = (
            get("room") == 0,
            get("layout.tag") == 1,
            ["layout.origin", "layout.dictionary_end"],
        )
        kept = SimpleNamespace(**{it: resized(get(f"state.{it}")) for it in w.state.fields})
        live = SimpleNamespace(**{it: resized(s.field(w.state, it)) for it in w.state.fields})
        w.tries_words = If(is_paused, kept.word_credit, live.word_credit) != 0
        facts = {"defined": And(is_defined(part, part.fields.keys() - layout), ULE(get("layout.tag"), 1))}
        facts["layout"] = Implies(has_layout, is_defined(part, layout))
        facts["format"] = get("format") == self.format.region.anchor
        for name, (first, size) in self.allocations.items():
            capacity, start = get(f"{name}.capacity"), get(f"{name}.start")
            is_empty = And(get(f"{name}.len") == 0, ULT(capacity, 1 << 50), size * capacity == s[f"{name} size"])
            facts[f"{name} vec"] = And(is_empty, start == If(capacity == 0, size, first.region.anchor))
        always = lambda state: w.facts(SimpleNamespace(state=state))
        valid = {a: b for a, b in always(kept).items() if a[8:] not in ("input", "room", "state")}
        valid["fit"] = ULE(sum(self.table_sizes(w)), s["tables size"])
        valid["near"], last_word = w.has_symbols_for(w.max_backward), w.first_word + MAX_WORD_ADDRESS - 1
        valid["far"] = Implies(w.tries_words, And(w.first_word >= 0, w.has_symbols_for(w.max_backward + last_word)))
        facts |= provided(w.table_count != 0, valid)
        counts = [kept.now_commands, kept.now_literals, kept.settled_commands, kept.settled_literals]
        paused = {"nothing": And([it == 0 for it in (*counts, kept.held_distance, kept.is_ready)])}
        paused["kept tables"] = Or(w.table_count == 0, kept.table_bits == 0, And(*w.tables(ghosts, kept).values()))
        paused["kept prepared"] = w.prepared(ghosts, kept)["prepared"]
        facts |= provided(is_paused, paused | {"kept": always(kept)["always: state"]})
        active = {"live": And(is_defined(w.state, w.state.fields), always(live)["always: state"], w.table_count != 0)}
        active["space"] = And(ULT(get("room"), WORD), always(live)["always: room"], ULT(get("parsed"), WORD))
        active["lines"] = ULE(SYMBOLS_AT + 8 * FIRST_COMMAND + 15 * get("room"), s["work size"])
        active["block"] = And(
            ULE(get("block_start"), wide(live.settled_covered)), Or(live.is_ready != 0, w.begun(live))
        )
        active["ready"] = Or(live.is_ready == 0, live.settled_commands != 0)
        active["known"] = Or(live.held_distance == 0, And(has_layout, *(ULT(get(it), WORD) for it in layout)))
        active["early"] = Or(UGE(get("parsed"), 32), live.held_distance == 0)
        return facts | provided(Not(is_paused), active | w.resting(s, ghosts, live, most(resized(get("parsed")), 32)))

    def prepare(self, s, has_tables=True, has_work=True):
        """Returns what the variables of the world stand for."""
        w, anchor = self.w, lambda it: it.region.anchor
        s.ghosts |= {it: Value.of(BitVec(it, 32)) for it in w.ghosts}
        for (name, (part, size)), has_it in zip(self.allocations.items(), [has_tables, has_work]):
            s.ghosts[f"{name} size"] = Value.of(BitVec(f"{name} size", 64))
            s.set_field(self.it, f"{name}.start", anchor(part) if has_it else wide(number(size)))
        for it in self.settings.fields:
            s.set_field(self.it, f"settings.{it}", vars(w)[it])
        for it in self.memory.fields:
            part = w.targets[f"memory.{it}"]
            s.set_field(self.memory, it, s.point(Pointer(part.region, w.zero(part), w.zero(part))).term)
        fields = {self.it: {"format": anchor(self.format), "room": long(w.room), "block_start": long(w.block_start)}}
        fields[self.format] = {
            "words": anchor(w.parts["words.first_four"]),
            "dictionary": anchor(w.parts["dictionary"]),
        }
        fields[self.input] = {"bytes": Concat(long(w.size), anchor(w.parts["bytes"])), "origin": long(w.origin)}
        fields[self.input] |= {"dictionary_end": long(w.dictionary_end), "base": w.base}
        fields[self.input]["stream_offset"] = w.stream_offset
        fields[self.vec] = {"start": s.point(Pointer(w.parts["output"].region, -self.before, 0)).term}
        for struct, terms in fields.items():
            for name, term in terms.items():
                s.set_field(struct, name, term)
        words = If(w.tries_words, w.first_word + MAX_WORD_ADDRESS - 1, 0)
        return {
            "positions": And([it.region.position() for it, _ in self.allocations.values()]),
            "limit is": w.limit == resized(least(s.field(self.it, "limit"), WORD)),
            "tries_words is": w.tries_words == (s.field(w.state, "word_credit") != 0),
            "farthest is": w.farthest == w.max_backward + most(w.dictionary_end, words),
            "space is": w.space
            == 14 * s.field(w.state, "settled_commands") + 2 * s.field(w.state, "settled_literals") + 4224,
            "vec": ULE(self.len, s.field(self.vec, "capacity")),
        } | self.filled(self.len)

    def kernel(self, name, enter, postcondition, cuts=(), others=(), dead=()):
        [symbol] = filter(re.compile(rf"(_RNv.*brotli_quick.*\d|prove_){name}").fullmatch, self.modules[0].bodies)
        parts = [self.it, self.format, self.input, self.memory, self.settings, self.vec, *others]
        parts += [*self.w.parts.values(), *(it for it, _ in self.allocations.values())]
        options = dict(best=self.best, contracts=self.contracts, dead=dead, may_panic=True)
        return highway.kernel(self.modules, symbol, parts, enter, cuts, postcondition, **options)

    def method(self, name, arguments, *case):
        """It is paused if an allocation is missing, or else `max_written()` would return."""
        is_probe = name == "max_written"

        def enter(s):
            facts = self.prepare(s, *case)
            if case and not is_probe:
                s.set_field(self.it, "room", wide(number(0)))
            s.call(self.it, *(vars(self).get(it, BitVec(it, 64)) for it in arguments.split()))
            if "input" not in arguments:
                facts["no input"] = And([vars(self.w)[it] == 0 for it in self.w.structs["input"][2] if it != "bytes"])
            return facts | self.invariant(s.copy(is_frozen=True))

        def postcondition(s):
            len_, start = s.field(self.vec, "len"), s.offset(s.field(self.vec, "start"), self.w.parts["output"])
            is_same = And(start == -self.before, s.field(self.vec, "capacity") == BitVec("vec.capacity", 64))
            facts = {"vec": And(is_same, ULE(len_, s.field(self.vec, "capacity")))} | self.filled(len_)
            if name in ("parse", "close"):
                end, ready, is_none = BitVec("end", 64), s.result[:8].term, s.result[8:9].term == 2
                is_on = And(ULT(long(self.w.block_start), ready), ULE(ready, end))
                is_done = s.field(self.it, "parsed") == end
                facts["progress"] = If(is_none, is_done, is_on) if name == "parse" else Or(ready == end, is_on)
            return facts | self.invariant(s) | {"active": not (case and is_probe)}

        counts = Cut("let mut tables =", cases=lambda s: [self.w.table_count == it for it in (1, 2, 3)])
        cuts = [counts] * (name in CALLERS and not case)
        return self.kernel(name, enter, postcondition, cuts, dead=[""] * bool(case))

    def maker(self, name, *case):
        new, last = Struct("new", (self.it.stop, 64, self.it.fields), is_writable=True), highway.noise("last", 16, 4)
        new.initial = undefined(new.stop).bytes

        def enter(s):
            facts = self.prepare(s, *case)
            s.call(new, *[self.it] * (name == "next"), self.format, last, resized(BitVec("words", 1), 8))
            return facts | self.invariant(s.copy(is_frozen=True))

        return self.kernel(name, enter, lambda s: self.invariant(s, new), others=[new, last])

    def looks_binary(self):
        enter = lambda s: s.call(self.w.parts["bytes"], long(self.w.size)) or {}
        loop = Loop("i + 16 < length", lambda s: {"i": ULT(s["i"], 1 << 60)}, up("i"))
        return self.kernel("looks_binary", enter, lambda s: {}, [loop])

    def new_format(self):
        """What the world says about the words and the contexts."""
        cells = lambda it: Cells(it.start, it.stop - it.start, it.cell_size, True, False, it.name)
        given = [*self.w.parts["words.packed"].region.parts, self.w.parts["contexts"]]
        *words, contexts = fixed = [cells(it) if getattr(it, "invariant", None) else copy(it) for it in given]
        Region("given words", *words, align=32), Region("given contexts", contexts)
        new, named = highway.result(self.format.stop, 8), {a.name: (a, b) for a, b in zip(given, fixed)}

        def checked(s, name, is_in):
            rule, part = named[name]
            return {name: ForAll(part, lambda at: Implies(is_in(wide(at)), rule.invariant(part.read(s, at).term)))}

        def invariant(name, variable, s):
            (start, left), part = s.lanes(variable, 8), named[name][1]
            done, size = s.offset(start, part) - part.start, part.stop - part.start
            facts = {"rest": And(ULE(left, size), ULE(done, size), done + part.cell_size * left == size)}
            facts |= checked(s, "words.omit_last", lambda at: ULT(15 - at, done)) if "forms" in name else {}
            return facts | checked(s, name, lambda at: ULT(at, done))

        def postcondition(s):
            (words_at, dictionary), copied = Value(s.memory[new][:16]).lanes(8), Value(s.memory[new][16:])
            facts = {"contexts": And(highway.is_defined(s, new), *map(given[-1].invariant, copied.lanes(1)))}
            facts["same"] = And(
                s.offset(words_at, words[0]) == 0, s.offset(dictionary, self.w.parts["dictionary"]) == 0
            )
            for name in ("words.packed", "words.transforms", "words.omit_last"):
                facts |= checked(s, name, lambda _: True)
            return facts

        loops = enumerate({"contexts": "all", "words.packed": "all1", "words.transforms": "all2"}.items())
        left = lambda variable, s: s.lanes(variable, 8)[1]
        cuts = [NthLoop("while let [first", partial(invariant, *b), partial(left, b[1]), number=a) for a, b in loops]
        enter = lambda s: s.call(new, words[0], self.w.parts["dictionary"], contexts) or {}
        return self.kernel("Format3new", enter, postcondition, cuts, [new, *fixed])


CALLERS = {"index": "input start end", "parse": "input end", "close": "input end", "write": "length vec position"}
METHODS = CALLERS | dict.fromkeys(["pause", "max_written", "forget_distances", "shrink"], "")
METHODS |= {"configure": "settings", "resume": "start end"}


def functions():
    yield from proofs(STEPS)
    for (target, arch, best), namespace in zip(highway.TARGETS, NAMESPACES):
        for checks in ("on", "off"):
            make = lambda how, *rest, it=(f"{arch}-checks-{checks}", namespace, best): how(Compressor(*it), *rest)
            all_ = {"looks_binary": [Compressor.looks_binary], "new_format": [Compressor.new_format]}
            all_["first"] = Compressor.maker, "first", 0, 0
            for case in [(), (0, 0), (0, 1), (1, 0)]:
                end = "".join(f".{it}" for it in case)
                all_ |= {a + end: (Compressor.method, a, b, *case) for a, b in METHODS.items()}
                all_["next" + end] = Compressor.maker, "next", *case
            # The others are the same as for AVX2.
            for name in [*CALLERS, "looks_binary"] if target == "ssse3" else all_:
                yield f"{name}/{checks}/{target}", partial(make, *all_[name])
