"""All sequences go through the stages in order, once. Each is known by how many are `left` before it is read."""

from dataclasses import replace
from functools import partial

from z3 import And, BitVec, BitVecSort, BitVecVal, If, Implies, Not, Or, UGE, ULE, ULT, Var

from prover.ir.engine import Calling, Cut, Note
from prover.values import congruence

from . import zstd_rfc as rfc
from .zstd_rust import for_all_processors
from .zstd_rust_exact import STARTS, Exact, Source, extended
from .zstd_rust_sequences import implied
from .zstd_sequences import KINDS, pick, wide
from .zstd_sequences_exact import NUMBERS, REPEATS, TRACE, Trace

READER = KINDS + ["position"]


class Padded(Trace):
    """By the place in the groups, if the first has `count` sequences, and others that `pad(name, place)` describes."""

    def __init__(self, behind, count, pad, shift=0):
        self.real, self.behind, self.count, self.pad, self.shift = (
            Trace(behind + count),
            Trace(behind),
            count,
            pad,
            shift,
        )

    def __call__(self, name, index):
        index += self.shift
        in_first = If(ULT(index, self.count), self.real(name, index), self.pad(self.behind, name, index))
        return If(ULT(BitVecVal(0, 64) + index, 8), in_first, self.behind(name, index - 8))


def filler(behind, name, _):
    if name in REPEATS + ["offset"]:
        return behind(name.replace("offset", "first"), 0)
    return BitVecVal({"state_bits": 0, "match_length": 3}.get(name, 1), TRACE[name].range().size())


def idler(offsets, behind, name, index):
    if name in STARTS:
        return behind(name, 0)
    return pick(offsets, index) if name == "offset" else BitVecVal(0, TRACE[name].range().size())


def in_place_of_trace(view, first):
    return [(it, view(name, first - Var(0, BitVecSort(64)))) for name, it in TRACE.items()]


def firsts(q):
    """Of those that were found, that wait, and that are to run."""
    found = q["left"] + q["found"]
    return found, found + q["waiting"], found + q["waiting"] + q["to_run"]


class Pipeline(Exact):
    # Where the literals would start if none were skipped.
    first_literal = BitVec("first literal", 64)

    def __init__(self, arch):
        super().__init__(arch)
        leaves, self.specs = self.specs, {}
        self.src.original = self.src.originals[0] = self.d.src
        self.buffers.fixed["literals"] = self.first_literal
        self.views = {
            "exact Finder::find": lambda s, c: Trace(s["first found"]),
            "exact Group::prepare": lambda s, c: self.filled(s),
            "exact Group::run": lambda s, c: self.to_run(s, c["index"].as_long()),
            "exact run_exactly": lambda s, c: self.to_run(s, s["ran"].as_long()),
        }
        self.specify_reader_again(leaves)
        note = lambda c, name="self": lambda s: self.note(s, self.now(s, c, name))
        self.again("run_rest", lambda c, *cuts: [Note("let from = ", note=note(c)), *cuts])
        stopped = lambda q: {"stopped": Or(ULT(q["ran"], q["to_run"]), q["to_run"] | q["waiting"] | q["found"] == 0)}
        if arch == "x64":
            self.again("Sequences::overlap", lambda c, loop: [loop, Note("self.prepare();", note=note(c))])
            self.again("run_portably", partial(self.cuts, "self"), lambda c: stopped(c.new["self"]))
            self.again("with_avx2", partial(self.cuts, "sequences"), lambda c: stopped(c.new["sequences"]))
        either = lambda c: [Calling("9with_avx2"), Calling("run_portably")]
        cuts = partial(self.cuts, "sequences") if arch == "arm64" else either
        self.again("kernel::run", cuts, lambda c: stopped(c.new["sequences"]))
        starts = lambda c: [self.first_literal, self.d.out.base + c["position"]]
        is_first = lambda c: {"starts": Trace(c.old["reader"]["left"]).are(STARTS, 0, starts(c))}
        self.again("Sequences::new", precondition=is_first)
        is_idle = lambda q: And(q["ran"] == q["to_run"], q["waiting"] | q["found"] | q["left"] == 0)
        self.again("Sequences::into_reader", precondition=lambda c: {"through": is_idle(c.old["self"])})
        ways = lambda c: list(map(Cut, ["if !self.is_idle()", "self.reader.next()", "self.position += "]))
        self.again(
            "Sequences::take/on a tape", ways, self.has_taken, given=lambda c: Trace(c.old["self"]["left"]).advances(0)
        )
        is_rest = lambda c: {"literals": self.d.literals.base - c.old["_2"]["__1"] == self.first_literal}
        self.again(
            "Sequences::run/slice", None, lambda c: implied(self.is_usual(c), stopped(c.new["self"]), ""), is_rest
        )

    def again(self, name, cuts=None, postcondition=lambda c: {}, precondition=lambda c: {}, **changes):
        old = self.coarse[name]
        changes["uses"] = [it if it.startswith("asm") else f"exact {it}" for it in old.uses]
        changes["cuts"] = lambda c: cuts(c, *old.cuts(c)) if cuts else old.cuts(c)
        self.refine(name, precondition, postcondition, options=old.options | {"needs_congruence": False}, **changes)

    # Invariants

    def reads(self, q, left, position, are_states):
        t, fields = Trace(left), q.shape.fields
        unused = wide(q["unused_bits"]) if "unused_bits" in fields else 0
        is_pending = "found" in fields and Or(
            left != q["left"], q["found"] != 0, And(q["waiting"] != 0, q["is_prepared"] == 0)
        )
        is_end = position + unused == t("position", 0) + wide(t("state_bits", -1))
        return If(And(left == 0, Not(is_pending)), is_end, And(position == t("position", 0), are_states, unused == 0))

    def got_to(self, q, ran, b, frontier):
        return super().got_to(q, ran, b, frontier) | {"not beyond": ULE(frontier, self.d.out.end)}

    def can_read(self, q):
        facts = {"exact reader": self.reads(q, q["left"], q["bits_left"], Trace(q["left"]).are(KINDS, 0, q["states"]))}
        if "found" not in q.shape.fields:
            facts |= self.d.has_repeats(Trace(q["left"]), 0, q["repeats"])
        return super().can_read(q) | facts

    def can_find(self, finder, q, left=None):
        d, at = self.d, q["left"] if left is None else left
        rows = [a == it.base + 8 * b for a, it, b in zip(finder["rows"], d.tables.values(), Trace(at).wide(KINDS, 0))]
        position = 8 * (finder["loaded"] - d.src.base) + d.constants["REFILLED"] + finder["spare"]
        same = [congruence(TRACE[name], at, firsts(q)[0] - it) for name in READER for it in range(d.group + 1)]
        return (
            {"congruence of readers": And(same)}
            | super().can_find(finder, q, left)
            | {"exact finder": self.reads(q, at, position, And(rows))}
            | {"exact word": finder["word"] == d.src.word(finder["loaded"])}
        )

    def are_staged(self, q, d=None):
        d, (found, waiting, running), is_prepared = d or self.d, firsts(q), q["is_prepared"] != 0
        same = [
            congruence(TRACE[name], a, b)
            for name in STARTS + REPEATS
            for a, b in [(found, waiting), (waiting, running), (q["left"], found)]
        ]
        same += [congruence(TRACE["state_bits"], q["left"] + 1, found + 1)]

        def ready(group, first, count, positions):
            facts, t, starts = {}, Trace(first), [self.first_literal + positions[0], self.d.out.base + positions[1]]
            for i in range(d.group):
                ends = [a + wide(b) for a, b in zip(starts, d.ends_of(q, group, i + 1))]
                more = d.were_prepared(q, t, group, 0, d.out.base + positions[1], [i]) | {
                    "ends": t.are(STARTS, i + 1, ends)
                }
                facts |= implied(ULT(i, count), more, i)
            return facts

        def groups(r):
            behind = lambda positions, *ends: [a + wide(b) for a, b in zip(positions, d.ends_of(q, *ends))]
            starts = lambda first, a, b: Trace(first).are(STARTS, 0, [self.first_literal + a, self.d.out.base + b])
            second = behind(first := [q["literal_position"], q["position"]], r, q["to_run"])
            return (
                {"exact start": starts(running, *first)}
                | implied(True, ready(r, running, q["to_run"], first), "exact to run")
                | {"exact next start": starts(waiting, *second)}
                | implied(is_prepared, ready(1 - r, waiting, q["waiting"], second), "exact waiting")
                | {"exact end": Implies(is_prepared, starts(found, *behind(second, 1 - r, q["waiting"])))}
                | d.were_found(q, Trace(waiting), 1 - r, 0, lambda i: And(Not(is_prepared), ULT(i, q["waiting"])))
                | d.were_found(q, Trace(found), r, 0, lambda i: ULT(i, q["found"]))
            )

        repeats = [d.has_repeats(Trace(it), 0, q["repeats"])["exact repeats"] for it in (found, waiting)]
        facts = {"congruence": And(same)} | super().are_staged(q, d) | {"exact repeats": If(is_prepared, *repeats)}
        return facts | self.whichever_runs(q, groups)

    # Views

    def note(self, s, q):
        found, waiting, _ = firsts(q)
        offsets = {f"offset {at}": it for at, it in enumerate(q[f"offsets{q['running'].as_long()}"])}
        return offsets | {
            "first found": found,
            "first waiting": waiting,
            "waiting": q["waiting"],
            "to run": q["to_run"],
        }

    def filled(self, s):
        view = Padded(s["first found"], s["waiting"], filler)
        s.assume(And([it(i) for it in (view.real.resolves, view.real.advances) for i in range(self.d.group)]))
        s.require("fillers fit in", And([view.resolves(i) for i in range(self.d.group)]))
        return view

    def to_run(self, s, index):
        view = Padded(s["first waiting"], s["to run"], partial(idler, [s[f"offset {it}"] for it in range(8)]), index)
        places = s.fresh("to", 64), s.fresh("from", 64)
        s.require("idlers fit in", view.advances(0))
        s.require(
            "idlers idle",
            Implies(self.d.is_origin_in(view, 0, *places), self.d.is_origin_in(view.real, index, *places)),
        )
        return view

    def instance_of(self, kernel):
        first, count, surplus = (BitVec(it, 64) for it in ("countdown", "count", "surplus"))
        if kernel == "find":
            return [{"countdown": lambda s: s["first found"] + 16}]
        if kernel == "prepare":
            chosen = {"countdown": lambda s: s["first found"], "count": lambda s: self.filled(s).count}
            return chosen | {"out.floor": lambda s: s["out"]}, in_place_of_trace(
                Padded(first, count, filler, -8), first
            )
        view = Padded(surplus + 16, count, partial(idler, [BitVec(f"first.offsets[{it}]", 32) for it in range(8)]))
        return {"count": lambda s: [self.to_run(s, it) for it in range(8)][0].count}, in_place_of_trace(view, surplus)

    # Functions

    def cuts(self, name, c, turn, finding, found, preparing, prepared, overlapping, *others):
        now, note = lambda s: self.now(s, c, name), lambda s: self.note(s, self.now(s, c, name))
        so_far = lambda s: self.d.were_found(
            now(s), Trace(s["first found"]), now(s)["running"].as_long(), 0, lambda i: ULT(i, s["found"])
        )
        by_count = lambda s: [s["found"] == it for it in range(9)]
        finding = replace(extended(finding, so_far), cases=by_count, forget={"found": 8}, keeps_cases=True)
        overlapping.cases = self.by_value(c, name, "waiting", [8])[0]
        preparing.note = overlapping.note = note

        def moved(s):
            q = now(s)
            pairs = [(s["first waiting"], firsts(q)[1])]
            pairs += [(firsts(q)[2] - i, firsts(q)[1] + 8 - i) for i in range(9)]
            same = [congruence(it, a, b) for it in TRACE.values() for a, b in pairs]
            s.assume(And(*same, *(Trace(firsts(q)[1] + it).advances(i) for it in (8, q["to_run"]) for i in range(8))))
            return {}

        notes = [Note("self.find(&mut finder", note=note), Note("if self.position != position", note=moved)]
        forks = [
            Calling("6Finder4find", within="find"),
            Cut("self.move_on();", within="run_with"),
            Cut("self.to_run = GROUP;"),
        ]
        forks.append(Cut("0.. => some("))
        return [turn, finding, found, preparing, prepared, overlapping, *others, *notes, *forks]

    def specify_reader_again(self, leaves):
        def begins(c):
            source, t = Source(None, c.old["_2"]["__1"]), Trace(c["count"])
            states = t.are(KINDS, 0, [source.read(wide(self.d.logs[kind])) for kind in KINDS])
            is_end = Or(c["count"] != 0, t("state_bits", -1) == 0)
            is_usual = And(ULT(c["count"], 1 << 32), ULT(c.old["_2"]["__1"], 8 * self.d.src.size))
            repeats = t.are(REPEATS, 0, map(wide, c.old["_4"]["all"]))
            return {"first": And(is_usual, states, repeats, t("position", 0) == source.position, is_end)}

        def decodes(c):
            old, t = c.old["self"], Trace(c.old["self"]["left"])
            meant = [self.d.meant(a, self.d.tables[a].base + 8 * b) for a, b in zip(KINDS, old["states"])]
            source = Source(None, old["bits_left"])
            numbers, middle = rfc.numbers(source, *(it[0] for it in meant)), source.position
            states = rfc.next_states(source, *(it[1:] for it in meant))
            is_read = t.are(NUMBERS + ["state_bits"], 0, [*numbers, middle - source.position])
            is_next = And(is_read, t.are(READER, 1, [*states, source.position]), t.resolves(0))
            return Implies(And(old["left"] != 0, t.are(READER, 0, [*old["states"], old["bits_left"]])), is_next)

        def has_read(c):
            old, new = c.old["self"], c.new["self"]
            same = [congruence(TRACE[name], new["left"], old["left"] - it) for name in TRACE for it in (0, 1)]
            same += [congruence(TRACE["state_bits"], new["left"] + 1, old["left"] + it) for it in (0, 1)]
            facts = {"congruence": And(same)} | coarse(c) | {"sequence": self.is_sequence(c.new["_0"], old["left"])}
            return facts | {
                "at last": If(old["left"] == 0, new["bits_left"] == old["bits_left"], facts.pop("exact reader"))
            }

        def can_read(c):
            facts = self.can_read(c.old["self"])
            return facts | {"exact reader": Or(c.old["self"]["left"] == 0, facts["exact reader"])}

        leaves["exact Reader::new"].precondition = begins
        next_ = leaves["exact Reader::next"]
        coarse, next_.precondition, next_.postcondition, next_.given = next_.postcondition, can_read, has_read, decodes
        self.specs |= {it: leaves[it] for it in ("exact Reader::new", "exact Reader::next")}

    def is_sequence(self, option, index):
        numbers = map(wide, [option["literal_len"], option["match_len"], option["offset"]])
        return Or(option["tag"] == 0, Trace(index).are(["literal_length", "match_length", "offset"], 0, numbers))

    def has_taken(self, c):
        old, new, it = c.old["self"], c.new["self"], c.new["_0"]
        is_next = pick([self.is_sequence(it, firsts(old)[2] - ran) for ran in range(9)], old["ran"])
        is_idle = old["to_run"] | old["waiting"] | old["found"] == 0
        return {
            "the next": If(is_idle, self.is_sequence(it, old["left"]), is_next),
            "one less": firsts(new)[2] - new["ran"] == firsts(old)[2] - old["ran"] - wide(it["tag"]),
            "none": (it["tag"] == 0) == If(is_idle, old["left"] == 0, old["ran"] == old["to_run"]),
        }

    def is_usual(self, c):
        d, q = self.d, c.old["self"]
        ends = d.ends_of(q, q["running"].as_long(), q["ran"])
        has_literals = And(
            UGE(d.literals.size, d.chunk), ULE(c.old["_2"]["__1"], q["literal_position"] + wide(ends[0]))
        )
        return And(has_literals, ULE(q["position"] + wide(ends[1]), c.old["tape"]["initialized"]), self.are_settled())


def functions():
    return for_all_processors(Pipeline)
