"""What reworks lists of matches in `src/jsc/bindings/highway_brotli_quick.cpp`."""

from functools import partial
from types import SimpleNamespace

from z3 import And, If, Implies, LShR, Not, Or, UGE, UGT, ULE, ULT, simplify

from prover.ir.engine import Cut, Loop, Note, NthLoop
from prover.ir.memory import Mixed, Moved, Unknown
from prover.ir.semantics import bits_of, zeros_in_front
from prover.ir.staged import Stage, resized
from prover.values import Value, formula

from .search import follows
from .world import CHUNK, MARGIN, PATH_END, PATHS, Step, down, least, log2, most, number, order
from .world import by_induction, provided, up, wide

FIRST = number(2)
now = lambda s, names: [resized(s[it]) for it in names.split()]


class Rework(Step):
    """From `path` to `out`."""

    writes, options = PATHS[3:], {"is_tidy": True}
    # Of the paths.
    takes, makes = (), ()

    def pre(self, s, a):
        covered = a.state.now_covered if hasattr(a, "state") else a.at
        facts = self.w.frame(a) | {"from where": covered == a.covered}
        return facts | self.w.path(s, a, "path", vars(a)["from"], a.to, *self.takes)

    def post(self, s, a, new, result):
        return self.w.path(s, new, "out", FIRST, result, *self.makes)

    def last(self, s, a, count):
        return self.w.end_before(s, a, "out", FIRST, count)

    def made(self, s, a, count):
        return {"count": order(2, count, 2300)} | self.w.matches(s, a, "out", FIRST, count, *self.makes)

    def are_few(self, a, count, at, early):
        """Each takes two bytes."""
        return And(UGE(at + MARGIN, a.chunk_start), ULE(2 * (count - 2) + a.chunk_start, 2 * early + at + MARGIN))


class Absorb(Step):
    writes = PATHS[:3]

    def pre(self, s, a):
        facts = self.w.frame(a) | {"some": ULT(vars(a)["from"], a.to)}
        return facts | self.w.path(s, a, "path", vars(a)["from"], a.to, 0)

    def post(self, s, a, new, result):
        return self.w.path(s, a, "path", vars(a)["from"], result, 0)

    def cuts(self, a):
        w, from_, names = self.w, vars(a)["from"], " ".join(PATHS[:3])

        def outer(s):
            i, last = now(s, "i last")

            def is_left(it):
                match = w.get(s, "path.ends", If(it == i, last, it - 1)), *(w.get(s, part, it) for part in PATHS[:3])
                is_fine = follows(w, *match, most(a.covered, a.mark), a.chunk_start - 256, a.top)
                return Implies(order(i, it, a.to - 1), And(w.have(s, names, it), is_fine))

            facts = {"i": order(wide(from_), s["last"], s["i"] - 1, wide(a.to) - 1)} | self.post(s, a, a, last + 1)
            return facts | w.each(s, names, is_left, " left")

        def extending(s):
            (start, distance), first = now(s, "start distance"), w.get(s, "path.starts", resized(s["i"]))
            return {"start": And(ULE(s["start"], wide(first)), w.is_before(distance, start), ULE(s["back"], 32))}

        def dropping(s):
            is_earlier = ULE(w.get(s, "path.ends", resized(s["last"])), w.get(s, "path.ends", resized(s["began"])))
            return {"last": And(order(wide(from_), s["last"], s["began"]), is_earlier)}

        return [
            Loop("i < to;", outer, up("i"), note=lambda s: {"began": s["last"]}),
            Loop("start -= back)", extending, lambda s: s["start"] + s["back"], defined=["start", "back"]),
            Loop("while (last > from", dropping, lambda s: s["last"]),
        ]


class CopyMatches(Step):
    writes = PATHS[3:]

    def arguments(self, s, values, without=None):
        """With the state in which it leaves the memory."""
        a = super().arguments(s, values, without)
        a.after, (from_, to, end) = s.copy(), (self.w.scaled(it, 4) for it in (vars(a)["from"], a.to, a.to + a.count))
        for source, part in zip(*([self.w.parts[it] for it in names] for names in (PATHS[:3], PATHS[3:]))):
            rest = Unknown(str(s.fresh("rest", 1)), None)
            new = Mixed(lambda at: ULT(at, end), Moved(s.content(source), from_ - to), rest)
            a.after.memory[part] = Mixed(lambda at: ULT(at, to), s.content(part), new)
        return a

    def pre(self, s, a):
        is_in = lambda it: And(ULE(it, PATH_END), ULE(a.count, PATH_END - it))
        return {"from": is_in(vars(a)["from"]), "to": is_in(a.to)}

    def call(self, s, it, values):
        after = self.arguments(s, values).after
        Stage.call(self, s, it, values)
        s.memory |= {part: after.memory[part] for part in map(self.w.parts.get, self.writes)}

    def copied(self, s, a, count):
        def is_same(name, it):
            one, other = (self.w.cell(state, name, it) for state in (s, a.after))
            same = And(one.term == other.term, formula(one.poison) == formula(other.poison))
            return Implies(ULT(it, a.to + count), same)

        return {name: self.w.each(s, name, partial(is_same, name))[name] for name in self.writes}

    def proved(self, s, a, new, result):
        return self.copied(s, a, a.count)

    def cuts(self, a):
        is_in = lambda s: {"i": Or(s["i"] == 0, ULT(s["i"], s["count"]))}
        return [Loop("out.starts + to + i)", lambda s: is_in(s) | self.copied(s, a, resized(s["i"])), up("i"))]


class Join(Rework):
    writes, sets = [*PATHS, "seams"], ["state.flags", "seams", "special seams", "top", "span"]
    takes = makes = (0,)

    def pre(self, s, a):
        w, facts = self.w, {"limit": And(a.limit == a.top, ULE(a.limit, a.chunk_start + CHUNK + 32))}
        facts |= {"stop": order(a.limit, a.stop, w.size - 80), "some": order(4, vars(a)["from"] + 1, a.to)}
        facts |= {"use": w.seam_bits != 0, "seams": w.tables(a, a.state)["seams"]}
        return super().pre(s, a) | facts

    def post(self, s, a, new, result):
        facts = {"top": new.top == least(a.stop, a.limit + 16), "span": new.span == If(a.mark == 0, 0, a.span - 1)}
        facts |= {"flags": new.state.flags == a.state.flags | 8, "seams": self.w.tables(new, new.state)["seams"]}
        return facts | super().post(s, a, new, result)

    def cuts(self, a):
        w, from_, limit, out = self.w, vars(a)["from"], a.limit, lambda s, name, it: self.w.get(s, f"out.{name}", it)
        span = If(a.mark == 0, 0, a.span - 1)
        far = SimpleNamespace(**vars(a) | {"top": a.stop, "span": span})
        is_long = lambda start, end: Or(a.mark == 0, ULE(most(start, a.covered) + a.span, end))
        is_near = lambda it, at: And(w.is_before(it, at), ULE(it, w.max_backward), ULE(w.dictionary_end + it, at))

        def extended(s):
            def also(it, start, end, distance):
                is_in = And(ULE(start + 2, limit), Or(it == a.to - 1, ULE(end, limit)))
                return And(is_in, Or(it != from_, is_long(start, least(end, limit))))

            around = And([w.has(s, "path.distances", it) for it in (from_ - 2, from_ - 1)])
            return {"around": around} | w.matches(s, far, "path", from_, a.to, 0, also=also)

        def made(s, count, is_all=False):
            def also(it, start, end, distance):
                is_in = And(
                    ULE(self.last(s, a, it), limit), ULE(start, limit + 8), Or(it == count - 1, ULE(end, limit))
                )
                is_late = ULE(2 * (it - 2) + a.chunk_start, least(end, limit + 2) + 256)
                return And(is_in, Or(is_all, is_late), Or(it != 2, is_long(start, least(end, limit + 1))))

            facts = {"count": order(2, count, 2300), "start": w.has(s, "out.ends", 1, lambda it: it == a.covered)}
            facts["recent"] = And([w.has(s, "out.distances", it) for it in (0, 1)])
            return facts | w.matches(s, far, "out", FIRST, count, 0, also=also)

        def joining(s):
            count, next_ = now(s, "count next")
            last = out(s, "ends", count - 1)
            facts = {"next": And(self.small(s, "count", "next"), order(from_, next_, a.to))} | made(s, count)
            facts["on"] = Or(next_ == a.to, And(ULE(last, limit), ULE(last + 2, w.get(s, "path.ends", next_))))
            return facts | {"first": Or(count != 2, next_ == from_)}

        def meeting(s):
            count, next_ = now(s, "count next")
            start = out(s, "starts", count - 1)
            is_new = And(ULE(start, limit), Or(count != 3, is_long(start, limit)))
            facts = {"some": And(count != 2, UGT(next_, s["began"]))}
            return joining(s) | facts | {"past": Or(ULE(out(s, "ends", count - 1), limit), is_new)}

        def replaces(s, start, before):
            at, count = now(s, "at count")
            end = out(s, "ends", before - 1)
            is_in = Or(before == count, And(ULE(end, limit), ULE(start, limit + 1)))
            is_kept = Or(before != 2, is_long(start, least(at, limit) + 1))
            return And(order(2, before, count), ULE(end, at), is_in, is_kept)

        def chosen(s):
            (start, end, distance), (at, first, last) = s.lanes("chosen", 4), now(s, "at first last")
            facts = {"small": self.small(s, "first", "last"), "distance": is_near(distance, start)}
            facts |= {"range": order(start, at, at + 2, end), "replaces": replaces(s, start, first)}
            facts["first"] = If(s["first"] == s["count"], ULE(at, limit), distance != s["distance"])
            facts["last"] = order(resized(s["next"]), last, a.to)
            facts["follows"] = Or(last == a.to, ULE(end + 2, w.get(s, "path.ends", last)))
            return {"end": ULE(end, a.stop)} | provided(distance != 0, facts)

        def trying(s):
            is_good = lambda at, it: Or(s["good"] >> at & 1 == 0, ULT(wide(it - 1), s["reach"]))
            facts = {"good": And(ULT(s["good"], 1 << 16), *(is_good(*it) for it in enumerate(s.lanes("tried", 4))))}
            return facts | chosen(s)

        ending = lambda s: {"end": order(s["at"], s["end"], wide(a.stop))}
        before = lambda s: {"before": And(self.small(s, "before"), replaces(s, *now(s, "start before")))}
        after = lambda s: {"after": order(s["next"], s["after"], s["to"])}

        def weighed(s):
            facts = {"start": And(ULE(s["start"], s["at"]), is_near(s["other"], resized(s["start"])))}
            facts["same"] = Or(s["other"] != s["distance"], s["before"] == s["count"])
            return ending(s) | facts | before(s)

        def adding(s):
            (_, end, distance), (at, start, count) = s.lanes("chosen", 4), now(s, "at start count")
            last = out(s, "ends", count - 1)
            facts = {"small": self.small(s, "at", "start", "count")} | made(s, count)
            facts["range"] = And(order(last, start, at, end - 2), ULE(s["met"], at), is_near(distance, start))
            facts["limit"] = And(ULE(last, limit), ULE(start, limit + 8))
            facts["few"] = Or(count == 2, ULE(2 * (count - 3) + a.chunk_start, last + 256))
            return facts | {"long": Or(count != 2, is_long(start, least(at, limit) + 1))}

        def are_few(s):
            count, next_ = now(s, "count next")
            is_late = lambda it, end: ULE(2 * (count + it - next_ - 2) + a.chunk_start, least(end, limit + 2) + 256)
            out(s, "ends", count - 1)
            return by_induction(s, next_, a.to - 1, lambda s, it: is_late(it, w.get(s, "path.ends", it)))

        def copied(s):
            return {"some": And(self.small(s, "count"), s["count"] != 2)} | made(s, resized(s["count"]), True)

        tried = dict(forget={"tried": 4}, defined=["tried"])
        return [
            Cut("path.distances[to] = 0;", extended),
            Loop("while (next < to &&", joining, up("next"), note=lambda s: {"began": resized(s["next"])}, **tried),
            Loop("for (size_t at;", meeting, lambda s: ~out(s, "ends", resized(s["count"]) - 1), **tried),
            Cut("const size_t reach =", lambda s: {"latest": s.lanes("tried", 4)[4] == s["distance"]}, **tried),
            Loop("good &= good - 1)", trying, down("good"), forget={"chosen": 4}),
            Loop(
                "start -= back)",
                lambda s: {"start": ULE(s["start"], s["at"])} | ending(s),
                lambda s: 2 * s["start"] + LShR(s["back"], 5),
            ),
            Loop("--before)", before, down("before")),
            Cut("for (ptrdiff_t covered", weighed),
            Loop(
                "covered = path.ends[after++])",
                lambda s: chosen(s) | {"it": And(*ending(s).values())} | after(s),
                up("end"),
                forget={"chosen": 4},
            ),
            NthLoop("covered = path.ends[after++])", after, up("after")),
            Note("credit += best;", note=lambda s: {"met": resized(s["at"])}),
            Loop("at = std::max(at + 2, MatchEnd(", adding, up("at")),
            Cut("const bool failed", joining, **tried),
            Loop("i + 1 < to &&", lambda s: {"i": order(s["next"], s["i"], s["to"])}, up("i")),
            Note("CopyMatches(path, next", lemmas=are_few),
            Cut("ends[count - 2] + 2 }", copied, note=lambda s: {"top": least(a.stop, limit + 16), "span": span}),
        ]


class Filling(Rework):
    structs = {"recent": (16, 8, {"last": (0, 8), "second": (8, 8)})}
    sets, makes = ["recent.last", "recent.second"], (16,)

    def arguments(self, s, values, without=None):
        a = super().arguments(s, values, without)
        a.last_end = self.last(s, a, a.count)
        return a

    def are_recent(self, a, all_, at):
        return And([Or(it == a.recent.last, it == a.recent.second, self.w.is_before(it, at)) for it in all_])


class AddRuns(Filling):
    def runs(self, a, left):
        facts = {}
        for name, distance in [("first", "distances.coerce0"), ("second", "distances.coerce1")]:
            bits = vars(a)[name] & left
            facts[f"{name} runs"] = bits & ~(bits << 1 | LShR(bits, 1)) == 0
            facts[name] = Or(bits == 0, self.w.is_before(vars(a)[distance], a.at + zeros_in_front(bits_of(bits))))
        return facts

    def end(self, a):
        return a.at + 1 + log2(a.first | a.second)

    def pre(self, s, a):
        facts = {"at": order(a.last_end, a.at, self.end(a), a.top), "apart": a.first & a.second == 0}
        facts["early"] = And(ULE(a.count, 2280), Or(UGE(a.at + MARGIN, a.chunk_start), a.count == 2))
        facts["before"] = Or(UGE(a.last_end, a.mark), ULE(self.end(a) + a.span, a.top))
        return self.w.frame(a) | self.made(s, a, a.count) | facts | self.runs(a, -1)

    def added(self, s, a, count, last, second):
        end = self.last(s, a, count)
        is_same = And(end == a.last_end, last == a.recent.last, second == a.recent.second)
        is_new = And(order(a.at + 2 * (count - a.count), end, self.end(a)), self.w.is_before(last, end))
        facts = {"more": order(a.count, count, a.count + 16), "end": If(count == a.count, is_same, is_new)}
        facts["on"] = Or(count == a.count, ULE(a.last_end, self.last(s, a, count - 1)))
        return self.made(s, a, count) | facts | {"recent": self.are_recent(a, [second], end)}

    def post(self, s, a, new, result):
        return self.added(s, a, result, new.recent.last, new.recent.second)

    def cuts(self, a):
        def invariant(s):
            count, recent = resized(s["count"]), s.words("recent", 2)
            done = If(count == a.count, 0, self.last(s, a, count) - a.at)
            facts = {"small": And(self.small(s, "count"), *(ULT(it, 1 << 32) for it in recent))}
            facts |= self.added(s, a, count, *map(resized, recent))
            return facts | {"left": s["left"] == (a.first | a.second) & -1 << done} | self.runs(a, s["left"])

        return [Loop("left;)", invariant, down("left"))]


class FillGap(Filling):
    structs, sets = Filling.structs | {"at": (8, 8, {"it": (0, 8)})}, [*Filling.sets, "at.it", "state.stride"]

    def is_open(self, a):
        return ULE(a.at.it + a.least, a.end)

    def pre(self, s, a):
        facts = {"at": order(a.last_end, a.at.it, a.end, a.top), "least": order(2, a.least, 32)}
        facts["reach"] = And([ULE(it, self.w.reach) for it in (a.state.stride, a.recent.last, a.recent.second)])
        facts["open"] = Implies(self.is_open(a), And(UGE(a.last_end, a.mark), self.are_few(a, a.count, a.at.it, 17)))
        return self.w.frame(a) | self.made(s, a, a.count) | facts

    def filled(self, s, a, count, at, stride, *recent):
        facts = {"at": And(order(a.at.it, at, a.end), order(a.last_end, self.last(s, a, count), at))}
        facts["few"] = If(self.is_open(a), self.are_few(a, count, at, 17), And(count == a.count, at == a.at.it))
        facts["recent"] = And(self.are_recent(a, recent, at), ULE(stride, self.w.reach))
        return self.made(s, a, count) | facts

    def post(self, s, a, new, result):
        facts = self.filled(s, a, result, new.at.it, new.state.stride, new.recent.last, new.recent.second)
        return facts | {"closed": Not(self.is_open(new))}

    def cuts(self, a):
        def invariant(s):
            (at,), recent = s.words("at", 1), s.words("recent", 2)
            facts = {"small": And([ULT(it, 1 << 32) for it in (at, *recent, s["count"])])}
            count, stride = resized(s["count"]), self.state(s).stride
            return facts | self.filled(s, a, count, resized(at), stride, *map(resized, recent))

        def tried(s):
            (at,), facts = s.words("at", 1), {"stride": ULE(self.state(s).stride, self.w.reach)}
            for name, it in zip(["first", "second"], s.lanes("tried", 8)):
                is_before = self.w.is_before(resized(it), resized(at) + zeros_in_front(bits_of(s[name])))
                facts[name] = And(ULT(it, 1 << 32), Or(s[name] == 0, is_before))
            return facts

        return [
            Loop("while (at + least", invariant, lambda s: ~s.words("at", 1)[0]),
            Cut("const size_t length", tried, forget={"tried": 8, "first": 4, "second": 4}),
        ]


class FindPromising(Rework):
    members = ["seconds", "equal", "other", "promising"]
    writes = [*members, *PATHS[:3]]

    def pre(self, s, a):
        facts = {"recent": And([self.w.is_before(vars(a)[f"recent.coerce{it}"], a.covered) for it in "01"])}
        facts["others"] = And(a.bytes == 0, ULE(a.is_binary, 1))
        return self.w.frame(a) | facts | self.w.path(s, a, "path", vars(a)["from"], a.to, 0)

    def bits(self, a, end):
        done = end - vars(a)["from"] - 1
        return self.w.written("promising", 0, wide(If(done > 0, LShR(done - 1, 3) + 8, 0)))

    def found(self, s, a):
        return self.seconds(s, a, a.to) | self.bits(a, a.to)

    def seconds(self, s, a, end):
        is_before = lambda at, it: self.w.is_before(it, self.w.get(s, "path.ends", at - 1))
        return self.w.all_(s, "seconds", lambda it: And(UGT(it, vars(a)["from"]), ULT(it, end)), is_before)

    def post(self, s, a, new, result):
        return self.found(s, a) | self.w.path(s, a, "path", vars(a)["from"], a.to, 0)

    def cuts(self, a):
        def invariant(s):
            i = resized(s["i"])
            at = self.w.end_before(s, a, "path", vars(a)["from"], i - 1)
            recent = [And(ULT(it, 1 << 32), self.w.is_before(resized(it), at)) for it in s.lanes("recent", 8)]
            facts = {"i": order(s["from"] + 1, s["i"], PATH_END + 1), "recent": And(recent)}
            return facts | self.seconds(s, a, i) | set_(s, "equal other", i)

        def set_(s, names, end, back=0):
            is_in = lambda it: And(UGT(it + back, vars(a)["from"]), ULT(it, end))
            return self.w.each(s, names, lambda it: Implies(is_in(it), self.w.have(s, names, it)), " are set")

        def padded(s):
            facts = set_(s, "equal other seconds", a.to + 8) | set_(s, " ".join(PATHS[:3]), a.to + 8, 1)
            return facts | self.seconds(s, a, a.to) | self.w.path(s, a, "path", vars(a)["from"], a.to, 0)

        def judging(s):
            facts = {"i": And(s["i"] - s["from"] & 7 == 1, order(s["from"], s["i"], PATH_END + 8))}
            return facts | self.bits(a, resized(s["i"]))

        return [
            Loop("i < to; ++i)", invariant, up("i"), defined=["recent"]),
            Cut("i < to; i += 8)", padded),
            Loop("i < to; i += 8)", judging, up("i")),
        ]


class Repeat(FindPromising):
    post = Rework.post
    writes, sets = [*PATHS, *FindPromising.members], ["state.stride", "state.repeats_after"]
    takes, makes = (0,), (16,)

    def pre(self, s, a):
        return Rework.pre(self, s, a) | {"stop": order(a.chunk_start, a.begin, a.chunk_start, a.stop, a.top)}

    def cuts(self, a):
        w, first = self.w, vars(a)["from"]

        def common(s, are_before):
            count, at = now(s, "count at")
            facts = {"small": self.small(s, "count", "at"), "stride": ULE(self.state(s).stride, w.reach)}
            is_fine = lambda it: And(ULE(it, wide(w.reach)), Implies(are_before, w.is_before(resized(it), at)))
            facts["recent"] = And([is_fine(it) for it in s.lanes("recent", 8)])
            return facts | self.made(s, a, count)

        def few(s):
            count, at = now(s, "count at")
            is_first = And(s["from"] == wide(first), count == 2)
            facts = {"mark": Or(is_first, UGE(self.last(s, a, count), a.mark))}
            return facts | {"few": Or(count == 2, self.are_few(a, count, at, 17))}

        def repeating(s):
            count, at, from_ = now(s, "count at from")
            facts = {"from": order(wide(first), s["from"], s["to"])} | common(s, s["has_stride"] == 0) | few(s)
            is_in = order(a.covered, at, w.end_before(s, a, "path", first, from_))
            return facts | {"at": And(at == self.last(s, a, count), is_in)}

        def filled(s):
            count, at, start = now(s, "count at start")
            facts = {"gap": order(a.covered, self.last(s, a, count), at, start, at + 31)}
            return common(s, True) | facts | few(s)

        def replaced(s):
            at, start, end, distance, from_ = now(s, "at start end distance from")
            given = w.get(s, "path.ends", from_)
            facts = {"small": self.small(s, "start", "end", "distance"), "distance": w.is_before(distance, start)}
            facts["range"] = And(order(at, start, at + 32), order(start + 2, end, given, end + 1))
            is_long = And(ULE(start + a.span, end), distance > 0, w.can_be_copied(start, end, distance), end == given)
            return facts | {"long": Or(a.mark == 0, from_ != first, is_long)}

        def ready(s):
            count, start, end, from_ = now(s, "count start end from")
            last = self.last(s, a, count)
            facts = {"last": And(ULE(last, start), Or(from_ == first, UGE(last, a.mark)))}
            facts["recent"] = And([And(ULT(it, 1 << 32), w.is_before(resized(it), end)) for it in s.lanes("recent", 8)])
            facts |= {"few": self.are_few(a, count + 1, end, 17), "count is small": self.small(s, "count")}
            return self.made(s, a, count) | replaced(s) | facts

        def added(s):
            count, at = now(s, "count at")
            facts = {"at": at == self.last(s, a, count), "few": And(UGE(at, a.mark), self.are_few(a, count, at, 17))}
            return common(s, True) | facts

        def skipping(s):
            count, from_, skipped = now(s, "count from skipped")
            s.establish("lemma", ULT(s["skipped"], s["to"] - s["next"]))
            holds = lambda it, end: And(ULE(resized(s["at"]), end), self.are_few(a, count + it - from_, end, 17))
            return by_induction(s, from_, from_ + skipped, lambda s, it: holds(it, w.get(s, "path.ends", it)))

        recent = dict(forget={"recent": 8}, defined=["recent"])
        found = lambda s: provided(s["has_stride"] == 0, self.found(s, a)) | w.path(s, a, "path", first, a.to, 0)
        return [
            Loop("i < 16; i += 2)", variant=up("i")),
            Cut("from < to; ++from)", lambda s: {"flag": ULE(s["has_stride"], 1)} | found(s)),
            Loop("from < to; ++from)", repeating, up("from"), **recent),
            Cut("const size_t gap =", filled, **recent),
            Cut("const uint32_t left =", replaced, forget={"start": 8, "end": 8, "distance": 8}),
            Cut("out.starts[count] = start;", ready, **recent),
            Cut("if (const size_t next", added, **recent),
            Note("CopyMatches(path, next", lemmas=skipping),
        ]


class SplitAtDictionaryEnd(Rework):
    takes, makes = (16,), (33, True)

    def cuts(self, a):
        def invariant(s):
            (count, at, from_), first = now(s, "count at from"), vars(a)["from"]
            last, done = self.last(s, a, count), from_ - first
            facts = {"from": And(order(wide(first), s["from"], s["to"]), self.small(s, "count", "at"))}
            facts["at"] = at == self.w.end_before(s, a, "path", first, from_)
            facts |= self.made(s, a, count) | {"last": And(ULE(last, at), Or(ULT(at, a.mark), UGE(last, a.mark)))}
            return facts | {"few": Or(self.are_few(a, count, at, 34), And(ULE(count - 2, 2 * done), ULE(done, 16)))}

        return [Loop("from < to;", invariant, up("from"))]


class AddWords(Rework):
    members, options = ["keys", "results", "around", "stops"], {}
    writes, sets = [*PATHS, *members, "valid", "list", "first", "previous", "distances"], ["state.word_credit"]
    takes, makes = (33, True), (None, True, True)

    def pre(self, s, a):
        length = a.end - a.begin
        facts = {"chunk": And(a.begin == a.chunk_start, order(a.begin, a.end, a.top), ULE(length, CHUNK))}
        return super().pre(s, a) | facts | self.w.stopped(s, length)

    def cuts(self, a):
        w, first, length, lanes = self.w, vars(a)["from"], a.end - a.begin, self.lanes
        get, whole = w.get, lambda s: s["found"] + lanes - 1 & -lanes
        is_size = lambda it: Or(it & 31 == 0, ULE((it & 31) - 4, 20))
        positions = lambda s, count: w.all_(s, "list", s[count], lambda _, it: ULT(it, length))
        is_position = lambda it: ULT(LShR(it, 16), length)
        is_result = lambda it: And(is_size(it), Or(LShR(it, 17) == 0, ULE(LShR(it, 17) + 2, it & 31)))
        results = lambda s: w.all_(s, "results", s["found"], lambda _, it: is_result(it))
        are_transforms = lambda it: And([ULT(byte, 121) for byte in Value.of(it).lanes(1)])
        stop_of = (
            lambda s, it: get(s, "list", it) + a.begin + (get(s, "results", it) & 31) - LShR(get(s, "results", it), 17)
        )

        def marking(s):
            return {"i": order(s["from"], s["i"], s["to"])} | w.stopped(s, length)

        def looking(s):
            i, found, count = now(s, "i found count")
            is_key = lambda at, it: If(ULT(at, found), And(ULT(it, 1 << 17), is_size(it)), is_position(it))
            facts = {"i": order(s["long_count"], s["found"], s["i"], 2048)} | positions(s, "found") | results(s)
            facts |= w.all_(s, "keys", lambda it: Or(ULT(it, found), And(UGE(it, i), ULT(it, count))), is_key)
            return facts | w.all_(s, "previous", s["long_count"], lambda _, it: ULT(it, found))

        def closed(s):
            ends = [(first - 1, a.covered), (a.to, a.end + 2), (a.to + 1, a.end + 2)]
            facts = {"ends": And([w.has(s, "path.ends", at, end.__eq__) for at, end in ends])}
            facts |= w.all_(s, "path.starts", lambda it: ULT(it - a.to, lanes), lambda _, it: it == a.end, " after")
            return facts | w.path(s, a, "path", first, a.to, 33, True)

        def followed(s, count):
            def holds(at, it):
                part, index = w.parts["around"], simplify(w.scaled(at, 16), som=True)
                cells = Value.join(part.read(s, index + 4 * lane) for lane in range(4))
                before, *ends, _ = cells.lanes(4)
                same = [b == get(s, "path.ends", it + a - 1) for a, b in enumerate([before, *ends])]
                is_in = And([ULE(end, a.top + 2) for end in ends])
                is_late = And(order(a.mark, before, a.top), Or(it != a.to, ends[0] == ends[1]), ULE(ends[1], a.top + 2))
                return And(order(first, it, a.to), Not(formula(cells.poison)), *same, Or(it == a.to, is_in), is_late)

            return w.all_(s, "first", count, holds) | w.all_(s, "keys", count, lambda _, it: are_transforms(it))

        def following(s):
            return {"i": ULE(s["i"], s["found"]), "next": order(s["from"], s["next"], s["to"])} | followed(s, s["i"])

        def stopping(s):
            is_in = lambda it: ULT(it - 1, least(*now(s, "i found")))
            facts = self.steps(s, lanes, s["i"], whole(s)) | {"none": w.has(s, "stops", 0)}
            return facts | w.all_(s, "stops", is_in, lambda at, it: it == stop_of(s, at - 1))

        def is_good(s, it):
            start, stop, follower, next_ = (
                get(s, *b) for b in [("distances", it), ("stops", it + 1), ("first", it), ("keys", it)]
            )
            is_free = And(order(a.mark, get(s, "path.ends", follower - 1), start), UGE(start + 1, a.begin))
            is_before = And(order(first, follower, next_, a.to), ULE(stop + 2, get(s, "path.ends", next_)))
            return And(is_free, is_before, order(start, start + 2, stop, a.top), w.is_word(get(s, "results", it)))

        is_set = lambda s, it: And(w.have(s, "distances first keys results", it), w.has(s, "stops", it + 1))

        def weighing(s):
            i, found = now(s, "i found")
            left = least(i, found)
            facts = self.steps(s, lanes, s["i"], whole(s)) | w.all_(s, "results", left, lambda _, it: is_result(it))
            facts |= w.all_(s, "keys", left, lambda _, it: are_transforms(it))
            facts |= w.all_(s, "stops", lambda it: ULT(it - 1, left), lambda at, it: it == stop_of(s, at - 1))
            is_done = lambda it: And(UGE(it, i), ULT(it, found))
            facts |= w.all_(s, "distances", is_done, lambda at, it: And(is_set(s, at), Or(it == 0, is_good(s, at))))
            return facts | {"none": w.has(s, "stops", 0)}

        def after(s, it):
            """Where the next word may start, and which match follows."""
            word = get(s, "previous", it - 1)
            return If(it == 0, 1, get(s, "stops", word + 1)), If(it == 0, first, get(s, "keys", word))

        def used(s):
            def fits(at, it):
                free, next_ = after(s, at)
                is_after = And(UGE(get(s, "distances", it), free), UGE(get(s, "first", it), next_))
                return And(ULT(it, resized(s["found"])), is_after, is_set(s, it), is_good(s, it))

            return w.all_(s, "previous", s["used"], fits)

        def choosing(s):
            free, next_ = after(s, resized(s["used"]))
            facts = {"i": order(s["used"], s["i"], s["found"]), "free": And(s["free"] == wide(free), free != 0)}
            return facts | {"next": s["next"] == wide(next_)} | used(s)

        def chosen(s):
            count, found = now(s, "used found")
            facts = {"end": And(w.has(s, "previous", count, found.__eq__), w.has(s, "first", found, a.to.__eq__))}
            return {"used": ULE(s["used"], s["found"])} | facts | used(s)

        def few(next_, count, last):
            return Or(self.are_few(a, count, last, 34), And(count - 2 == next_ - first, ULE(count - 2, 33)))

        def merging(s):
            k, next_, written = now(s, "k next written")
            is_done, (free, follower), last = s["k"] == s["used"] + 1, after(s, k), self.last(s, a, written)
            count = written - If(is_done, number(1), 0)
            facts = {"k": And(ULE(s["k"], s["used"] + 1), self.small(s, "written"))} | self.made(s, a, count)
            facts["done"] = Implies(is_done, UGE(self.last(s, a, count), a.mark))
            going = {"next": And(s["next"] == wide(follower), order(first, next_, a.to))}
            going["defined"] = Not(formula(s.value("next").poison))
            going["last"] = If(k == 0, written == 2, And(last == free, UGE(last, a.mark)))
            going["follows"] = Or(k == 0, ULE(last + 2, get(s, "path.ends", next_)))
            return facts | provided(Not(is_done), going | {"few": few(next_, written, last)})

        def copying(s):
            next_, written, follower = *now(s, "next written"), get(s, "first", resized(s["i"]))
            holds = lambda s, it: few(it + 1, written + it + 1 - next_, get(s, "path.ends", it))
            by_induction(s, next_, follower - 1, holds)
            return {"last end": self.last(s, a, written)}

        def copied(s):
            written, follower = resized(s["written"]), get(s, "first", resized(s["i"]))
            last = If(s["before"] == 0, s["last end"], get(s, "path.ends", follower - 1))
            facts = {"small": self.small(s, "written"), "same": self.last(s, a, written) == last}
            return facts | self.made(s, a, written) | {"few": few(follower, written, last)}

        return [
            Loop("i = from; i < to; ++i)", marking, up("i")),
            Loop(
                "begin + i < end;",
                lambda s: self.steps(s, 4 * lanes, s["looked_up"], s["i"], CHUNK) | positions(s, "looked_up"),
                up("i"),
                defined=["looked_up"],
            ),
            Loop(
                "i < looked_up;",
                lambda s: {"i": order(s["count"], s["i"], s["looked_up"])}
                | w.all_(s, "keys", s["count"], lambda _, it: is_position(it)),
                up("i"),
            ),
            Loop("std::min(count, kMaxWords)", looking, up("i"), defined=["found", "long_count"]),
            Loop("i < long_count;", results, up("i")),
            Cut("uint16_t* const followers", closed),
            Loop("before; i < found", following, up("i")),
            Loop("next += before =", lambda s: {"next": order(s["from"], s["next"], s["to"])}, up("next")),
            Loop("i < found; i += kLanes)", stopping, up("i")),
            Loop("/ kLanes * kLanes; i;)", weighing, down("i")),
            Loop("free = 1, next", choosing, up("i"), defined=["used", "free", "next"]),
            Cut("size_t written =", chosen),
            Loop("k <= used", merging, up("k"), defined=["written"]),
            Note("CopyMatches(path, next", note=copying),
            Cut("out.starts[written] =", copied, defined=["written"]),
        ]


STEPS = [Absorb, CopyMatches, Join, AddRuns, FillGap, FindPromising, Repeat, SplitAtDictionaryEnd, AddWords]
