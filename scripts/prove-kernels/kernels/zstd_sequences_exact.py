"""The code of `zstd_sequences_*.py` does what `zstd_rfc.py` says, as long as its input does not change."""

from dataclasses import replace
from functools import partial

from z3 import And, BitVec, BitVecSort, BitVecVal, Extract, Function, If, Implies, LShR, Or, SignExt, Sum
from z3 import UGE, ULE, ULT, simplify

from prover.contents import Copy, Source, Words, is_same
from prover.engine import Cut, extended
from prover.values import Value, concat

from . import zstd_rfc as rfc
from . import zstd_sequences_arm64, zstd_sequences_x64
from .zstd_sequences import CODES, KINDS, bits, pick, wide

NUMBERS, REPEATS = ["literal_length", "offset_value", "match_length"], ["first", "second", "third"]
READS = [f"{name} {at}" for name in ("count", "word") for at in range(6)] + ["state bits", "end"]
# What sequences have, and where things stand in front of them.
TRACE = {
    it: Function(it, BitVecSort(64), BitVecSort(32)) for it in NUMBERS + REPEATS + KINDS + ["offset", "state_bits"]
}
TRACE |= {it: Function(it, BitVecSort(64), BitVecSort(64)) for it in ["position", "literals_at", "out_at"]}


class Trace:
    """All follows from the two groups, the offsets and the states at the entry. Sequences are counted down."""

    def __init__(self, first):
        self.first = first

    def __call__(self, name, index):
        return TRACE[name](simplify(self.first - index))

    def wide(self, names, index):
        return [wide(self(it, index)) for it in names]

    def are(self, names, index, values):
        return And([a == b for a, b in zip(self.wide(names, index), values, strict=True)])

    def resolves(self, i):
        repeats = rfc.repeats_after(*self.wide(["offset_value", "literal_length"], i), self.wide(REPEATS, i))
        return And(self.are(REPEATS, i + 1, repeats), self("offset", i) == self("first", i + 1))

    def advances(self, i):
        literals, out, a, b = self.wide(["literals_at", "out_at", "literal_length", "match_length"], i)
        return self.are(["literals_at", "out_at"], i + 1, [literals + a, out + a + b])

    def repeated(self, i):
        """Which offset is, where 4 is one less than the first."""
        value = self("offset_value", i)
        return If(ULT(3, value), 0, If(self("literal_length", i) == 0, value + 1, value))


class Word(rfc.Backwards):
    """Notes what is read."""

    def __init__(self, word, position):
        super().__init__(self, position)
        self.word, self.counts, self.positions = word, [], []

    def read(self, count):
        self.counts.append(count)
        return super().read(count)

    def __rshift__(self, by):
        self.positions.append(by)
        return LShR(self.word, by)


def shifts_add_up(word, total, first, second):
    is_sum = And(ULT(first, 64), ULT(second, 64), total == first + second)
    return Implies(is_sum, LShR(word, total) == LShR(LShR(word, first), second))


def trace(s):
    return Trace(s.ghosts["first"].term)


def constant(s, name):
    return s.ghosts[name].term.as_long()


class Meaning:
    """Of rows and sums."""

    def row(self, code, baseline, count, address):
        c = self.constants
        return code - count + (count << c["STATE_BITS_SHIFT"]) + ((address + 8 * baseline & 0xFFFF) << c["NEXT_SHIFT"])

    def code(self, kind, symbol):
        return rfc.at([self.constants[f"{kind}[{it}]"] for it in range(CODES[kind][0])], symbol)

    def numbers_in(self, sum_, unread):
        state_bits, found = bits(sum_, self.constants["STATE_BITS_SHIFT"], 8), {}
        unread = LShR(unread, wide(state_bits))
        for kind in ("LITERAL_LENGTH", "MATCH_LENGTH", "OFFSET"):
            count, prefix, _ = self.extra_bits_and_prefix(kind, sum_)
            found[kind] = (1 if prefix is None else prefix) << count | Extract(31, 0, unread) & (1 << count) - 1
            unread = LShR(unread, wide(count))
        return found["LITERAL_LENGTH"], found["OFFSET"], found["MATCH_LENGTH"] + 3, state_bits


class Exact(Meaning):
    def __init__(self, *arguments):
        super().__init__(*arguments)
        self.meaning = {}
        for kind, table in self.tables.items():
            parts = {"symbol": 6, "baseline": 9, "count": 4}.items()
            self.meaning[kind] = [Function(f"{kind}.{a}", BitVecSort(64), BitVecSort(b)) for a, b in parts]
            table.at = Function(f"{kind}.at", BitVecSort(64), BitVecSort(64))
            table.row, table.invariant = lambda _, at, it=table: it.at(at), partial(self.is_meant, kind)

    def buffers(self):
        literals, detached = Source("literals"), Source("detached")
        return Words("src"), literals, detached, Copy("out", [detached], [literals], self.reach, self.is_origin)

    # The first stage

    def meant(self, kind, address):
        return [wide(it(address)) for it in self.meaning[kind]]

    def is_meant(self, kind, row, address):
        symbol, *transition = self.meant(kind, address)
        meant = self.row(self.code(kind, symbol), *transition, self.tables[kind].base)
        return And(self.is_row(kind, row), symbol < CODES[kind][0], row == meant)

    def finder(self, s, lag, is_settled=False):
        rows = [s[a] if is_settled else simplify(s[a] + self.scaled(s[b])) for a, b in zip(self.ROWS, self.STATES)]
        return rows, simplify(s[self.LOADED] + lag), self.constants["REFILLED"] + s[self.SPARE]

    def is_at(self, t, i, rows, loaded, unread):
        states = [at == it.base + 8 * state for at, it, state in zip(rows, self.tables.values(), t.wide(KINDS, i))]
        return And(*states, t("position", i) == 8 * (loaded - self.src.base) + unread)

    def decoded(self, rows, loaded, unread):
        meant = list(map(self.meant, KINDS, rows))
        word = Word(self.src.word(loaded), unread)
        return word, rfc.numbers(word, *(it[0] for it in meant)), rfc.next_states(word, *(it[1:] for it in meant))

    def decodes(self, t, i, rows, loaded, unread):
        """With any word that has all the bits."""
        word, numbers, states = self.decoded(rows, loaded, unread)
        is_near = ULT(loaded - self.src.base + (1 << 60), 1 << 61)
        applies = And(self.is_at(t, i, rows, loaded, unread), ULE(unread, 64), word.position >= 0, is_near)
        facts = [t.are([name], i, [it]) for name, it in zip(NUMBERS + ["state_bits"], [*numbers, Sum(word.counts[3:])])]
        facts += [t.are([name], i + 1, [it]) for name, it in zip(KINDS, states)]
        facts.append(t("position", i + 1) == t("position", i) - unread + word.position)
        steps = [*zip(word.positions, word.positions[1:], word.counts[1:])]
        steps[2] = word.positions[2], word.position, Sum(word.counts[3:])
        return And([Implies(applies, it) for it in facts] + [shifts_add_up(word.word, *it) for it in steps])

    def reads(self, *finder):
        word = self.decoded(*finder)[0]
        return [*word.counts, *(LShR(word.word, it) for it in word.positions), Sum(word.counts[3:]), word.position]

    def reshaped(self, t, i, sum_, word, rows, loaded, reads):
        """The same in the shape of the code."""
        rows, counts, words, (state_bits, end) = dict(zip(KINDS, rows)), reads[:6], reads[6:12], reads[12:]
        shift = self.constants["STATE_BITS_SHIFT"]
        facts = [end == sum_ & 63, state_bits == wide(bits(sum_, shift, 8)), ULT(state_bits, 32)]
        facts += [words[5] == LShR(word, end), words[2] == LShR(words[5], state_bits)]
        facts += [words[at] == LShR(words[at + 1], counts[at + 1]) for at in (0, 1, 3, 4)]
        facts += [t("position", i + 1) == 8 * (loaded - self.src.base) + end, t.are(["state_bits"], i, [state_bits])]
        for at, kind in enumerate(["OFFSET", "MATCH_LENGTH", "LITERAL_LENGTH"]):
            count, prefix, _ = self.extra_bits_and_prefix(kind, sum_)
            number = ((1 if at == 0 else wide(prefix)) << counts[at]) + rfc.field(words[at], 0, counts[at])
            state = self.meant(kind, rows[kind])[1] + rfc.field(words[5 - at], 0, counts[5 - at])
            facts += [
                counts[at] == wide(count),
                counts[5 - at] == wide(bits(self.tables[kind].at(rows[kind]), shift, 8)),
            ]
            facts += [t.are([NUMBERS[KINDS.index(kind)]], i, [number + 3 * (at == 1)]), t.are([kind], i + 1, [state])]
        return {"sum": self.is_sum(sum_), "exact reads": And(facts)}

    def summed(self, progress):
        """`progress` says how many were found, and the lag."""

        def notes(s):
            unread = self.constants["REFILLED"] + s.ghosts["spare"].term
            return dict(zip(READS, self.reads(*self.finder(s, progress(s)[1])[:2], unread)))

        def invariant(s):
            (found, lag), reads = progress(s), [s.ghosts[it].term for it in READS]
            rows, loaded, _ = self.finder(s, lag)
            return self.reshaped(trace(s), 2 * self.group + found, s[self.SUM], s[self.WORD], rows, loaded, reads)

        return Cut(self.SUMMED, invariant, forget=(self.SUM, *READS), notes=notes)

    def before_sum(self, at, invariant, notes=lambda s: {}, **options):
        is_noted = lambda s: invariant(s) | {"exact spare": s.ghosts["spare"].term == s[self.SPARE]}
        return Cut(
            at, is_noted, forget=("right", "spare"), notes=lambda s: notes(s) | {"spare": s[self.SPARE]}, **options
        )

    def finds(self, s, t, count, *how):
        """Next, the one behind so many of the third group."""
        _, loaded, _ = finder = self.finder(s, *how)
        is_next = pick([self.is_at(t, 2 * self.group + it, *finder) for it in range(self.group + 1)], count)
        return {"exact finder": is_next, "exact word": s[self.WORD] == self.src.word(loaded)}

    def were_found(self, s, t, group, first, applies=lambda i: True):
        sums, unread = (s.field(self.sequences, f"{it}{group}") for it in ("sums", "bits"))
        facts = {}
        for i, at in enumerate(self.slots):
            *_, state_bits = numbers = self.numbers_in(sums[at], unread[at])
            facts[f"exact shift {i} of {group}"] = Implies(applies(i), ULT(state_bits, 32))
            for name, it in zip(NUMBERS + ["state_bits"], numbers):
                facts[f"exact {name} {i} of {group}"] = Implies(applies(i), it == t(name, first + i))
        return facts

    # The second stage

    def waiting(self, s, name, lanes):
        return {f"exact {name}": And([it == trace(s)(name, self.group + i) for i, it in enumerate(lanes)])}

    def has_repeats(self, t, i, lanes):
        return {"exact repeats": And([it == t(name, i) for it, name in zip(lanes[-4:], REPEATS)])}

    def all_resolve(self, s):
        return And([trace(s).resolves(self.group + i) for i in range(self.group)])

    def can_resolve(self, s, codes, new, is_open=lambda i: False):
        t, facts = trace(s), {}
        for i, (code, offset) in enumerate(zip(codes, new)):
            which, value, result = t.repeated(at := self.group + i), t("offset_value", at), t("offset", at)
            is_new = If(which == 4, Or(is_open(i), offset == result), offset == value - 3)
            facts[f"exact order {i}"] = And(code == Extract(1, 0, which), is_new)
        return facts

    def are_marked(self, s, masks):
        lanes = [it == If(trace(s).repeated(self.group + i) == 4, BitVecVal(-1, 32), 0) for i, it in enumerate(masks)]
        return {"exact marks": And(lanes)}

    def in_history(self, position):
        return If(position < 0, self.detached.end, self.out.base) + position

    def is_source(self, from_, to, offset, len_, chunk):
        """Of what is left of a match."""
        position = to - self.out.base - offset
        is_whole = If(position < 0, And(position >= -self.detached.size, position + len_ <= 0), offset >= chunk)
        return And(from_ == self.in_history(position), is_whole)

    def were_prepared(self, s, t, group, first, start, indices=range(8)):
        facts, fields = {}, [s.field(self.sequences, f"{it}{group}") for it in ("match_starts", "sources", "offsets")]
        for i in indices:
            flagged, source, offset = (it[i] for it in fields)
            match_start = flagged & 0x7FFF_FFFF
            lens = match_start - self.ends_of(s, group, i)[1], self.ends_of(s, group, i + 1)[1] - match_start
            for name, it in zip(["offset", "literal_length", "match_length"], [offset, *lens]):
                facts[f"exact {name} {i}"] = it == t(name, first + i)
            from_, to, len_ = start + SignExt(32, source), start + wide(match_start), wide(lens[1])
            is_source = self.is_source(from_, to, wide(offset), len_, If(len_ < self.chunk, len_, self.chunk))
            facts[f"exact source {i}"] = Or(flagged < 0, len_ == 0, is_source)
        return facts

    # The last stage

    def stride(self, s):
        return s[self.STRIDE]

    def reach(self, s, sources):
        t, i = trace(s), constant(s, "step")
        end = Sum(t.wide(["out_at", "literal_length"], i)) if self.literals in sources else t("out_at", i + 1)
        return end, self.chunk if sources else self.stride(s)

    def is_origin(self, s, to, from_):
        return self.is_origin_in(trace(s), constant(s, "step"), to, from_)

    def is_origin_in(self, t, i, to, from_):
        literals, start, literal_len, offset = t.wide(["literals_at", "out_at", "literal_length", "offset"], i)
        is_literal, at = rfc.origin(literal_len, offset, to - start)
        is_valid = rfc.is_valid(offset, self.detached.size + start - self.out.base + literal_len)
        is_match = And(is_valid, from_ == self.in_history(start - self.out.base + at))
        return And(ULE(start, to), ULT(to, t("out_at", i + 1)), If(is_literal, from_ == literals + at, is_match))

    def distant_match(self, s):
        start, literal_len, offset = trace(s).wide(["out_at", "literal_length", "offset"], constant(s, "step"))
        is_valid = rfc.is_valid(offset, self.detached.size + start - self.out.base + literal_len)
        is_source = self.is_source(s[self.FROM], s[self.TO], offset, s[self.MATCH_END] - s[self.TO], self.chunk)
        is_in_match = And(self.out.right(s) == s[self.TO], ULE(start + literal_len, s[self.TO]))
        return {"exact match": And(is_in_match, is_valid), "exact source": is_source}

    def short_period(self, s):
        period, to, end = s[self.STRIDE], s[self.TO], trace(s)("out_at", constant(s, "step") + 1)
        is_noted = And(s.ghosts["out period"].term == period, self.out.right(s) == to, s[self.MATCH_END] == end)
        is_source = And(s[self.FROM] == to - period, self.out.holds(to - period, period))
        has_room = And(ULE(s[self.OUT], to), ULE(to, end), self.out.holds(end, self.chunk))
        return {"exact period": And(is_noted, is_source, has_room)}

    def periodic_match(self, s):
        period, pattern = self.out.period(s) or 1, Value.join(s.regs[it] for it in self.PATTERN)
        stride = self.chunk - self.chunk % period if period < 16 else period
        wanted = concat([self.out.byte(s[self.TO] - period + at % period) for at in range(stride)])
        is_pattern = And(s[self.STRIDE] == stride, is_same(pattern[:stride].term, wanted))
        return {"exact match": self.out.right(s) == s[self.TO], "exact pattern": is_pattern}

    def has_matched(self, s):
        return self.out.right(s) == trace(s)("out_at", constant(s, "step") + 1)

    def after_match(self, at, invariant, *forget):
        return Cut(at, invariant, notes=lambda s: {"out period": BitVecVal(0, 64)}, forget=("right", *forget), depth=1)

    # The kernels

    def finished(self, kernel, overlap=None):
        name = kernel.name.split("/")[0].split("<")[0]
        kernel.cuts = [replace(it, forget=set(it.forget) - {self.out}) for it in kernel.cuts]
        more = getattr(self, f"exact_{name}")(overlap or int(kernel.name[-1]))
        return extended(kernel, *more, name=f"exact {kernel.name}", lemmas=[shifts_add_up], needs_congruence=False)

    def begin(self, s, first, *regions):
        s.ghosts |= {"first": Value.of(first), "step": Value.zero(1)} | dict.fromkeys(READS + ["spare"], Value.zero(8))
        return {"sizes": And(ULE(first, 1 << 33), *(ULE(it.size, 1 << 56) for it in regions))}

    def exact_prepare(self, running):
        t, repeats = Trace(BitVec("countdown", 64)), lambda s: s.field(self.sequences, "repeats")
        start = BitVec("waiting_start", 64)
        return (
            lambda s: self.begin(s, t.first, self.out, self.detached)
            | {"start": ULE(start - self.out.base, 1 << 57)}
            | self.were_found(s, t, 1 - running, self.group)
            | self.has_repeats(t, self.group, repeats(s)),
            self.exact_prepare_cuts(),
            lambda s: self.were_prepared(s, t, 1 - running, self.group, start)
            | self.has_repeats(t, 2 * self.group, repeats(s))
            | {"exact output": self.out.right(s) == self.out.floor},
        )

    def exact_overlap(self, overlap):
        def groups(s, t, repeats):
            running = self.running(s)
            return (
                self.were_prepared(s, t, running, 0, s[self.OUT])
                | self.were_found(s, t, 1 - running, self.group)
                | self.has_repeats(t, self.group, repeats)
                | {"exact starts": t.are(["literals_at", "out_at"], 0, [s[self.LITERALS], s[self.OUT]])}
            )

        def enter(s):
            facts = self.begin(s, overlap.surplus, self.src, self.out, self.detached) | groups(
                s, trace(s), s.field(self.sequences, "repeats")
            )
            return facts | self.finds(s, trace(s), 0, 0, True)

        def stepped(s, count):
            t, ends = trace(s), overlap.ends_of(s, count)
            facts = {"exact ends": And(self.out.right(s) == ends[1], t.are(["literals_at", "out_at"], count, ends))}
            facts |= self.were_found(s, t, self.running(s), 2 * self.group, lambda i: i == count - 1)
            return facts | self.finds(s, t, count, count)

        def between_groups(s):
            is_counted = trace(s).first == self.surplus_so_far(s)
            return {"exact count": is_counted} | groups(s, trace(s), s.lanes(self.REPEATS)) | stepped(s, 0)

        def given(s, count):
            return And(trace(s).advances(count), self.decodes(trace(s), 2 * self.group + count, *self.finder(s, count)))

        def postcondition(s):
            t, found, ran = Trace(s[self.SURPLUS]), wide(s[self.REACH] & 255), wide(LShR(s[self.REACH], 8))
            return (
                groups(s, t, s.field(self.sequences, "repeats"))
                | self.were_found(s, t, self.running(s), 2 * self.group, lambda i: ULT(i, found))
                | self.finds(s, t, found, found, True)
                | {"exact output": UGE(self.out.right(s), pick([t("out_at", i) for i in range(self.group)], ran))}
            )

        def step(at, count, invariant, notes=lambda s: {}):
            all_notes = lambda s: notes(s) | {"step": BitVecVal(count, 8)}
            return self.before_sum(at, invariant, all_notes, given=partial(given, count=count))

        periods = lambda s: [
            And(s[self.STRIDE] == it, s.ghosts["out period"].term == it) for it in range(1, self.chunk)
        ]
        repeat = lambda s: self.out.repeat(s, s[self.STRIDE], trace(s)("out_at", constant(s, "step") + 1))
        changing = "out period", "right", self.STRIDE, self.FROM, self.TO, self.MATCH_END
        cuts = [
            step("20", 0, between_groups, lambda s: {"first": self.surplus_so_far(s)}),
            *(step(f"5{i}", i + 1, partial(stepped, count=i + 1)) for i in range(self.group)),
            self.summed(lambda s: [constant(s, "step")] * 2),
            Cut("63.1", self.distant_match),
            Cut("64", self.short_period, None, periods, changing, repeat),
            Cut("67", self.periodic_match),
            *self.exact_prepare_cuts(),
            *self.exact_overlap_cuts(),
        ]
        return enter, cuts, postcondition


class X64(Exact, zstd_sequences_x64.X64):
    SUM, SUMMED = "rax", "mov r8w, word ptr [r8 + r11*8 + 2]"
    scaled = staticmethod(lambda state: 8 * state)

    def exact_prepare_cuts(self):
        def numbers(s):
            values = [1 << count | it & (1 << count) - 1 for count, it in zip(s.lanes("ymm2"), s.lanes("ymm6"))]
            lanes = zip(NUMBERS, [s.lanes("ymm3"), values, s.lanes("ymm5")])
            return {a: b for it in lanes for a, b in self.waiting(s, *it).items()}

        def resolvable(s, *more):
            codes = [Extract(at + 1, at, s["rcx"]) for at in (0, 2, 4, 6, 16, 18, 20, 22)]
            return self.can_resolve(s, codes, s.lanes("ymm6"), *more)

        def decrementing(s):
            lanes = [
                Or(it == 0, s["ebx"] & 1 << i != 0, s["ebx"] & (1 << i) - 1 == 0)
                for i, it in enumerate(s.lanes("ymm0"))
            ]
            facts = self.are_marked(s, s.lanes("ymm0")) | {"exact rounds": And(lanes)}
            return facts | resolvable(s, lambda i: s["ebx"] & 1 << i != 0)

        offsets = lambda s: self.waiting(s, "offset", s.lanes("ymm1")) | self.has_repeats(trace(s), 16, s.lanes("ymm9"))
        return [
            Cut("vpsllvd ymm2, ymm10, ymm2", numbers, given=self.all_resolve),
            Cut("24", decrementing, forget=("rcx", "ymm0")),
            Cut("25", resolvable),
            Cut("vpslld ymm2, ymm2, 0x10", offsets),
        ]

    def exact_overlap_cuts(self):
        return [
            Cut("63.0", lambda s: {"exact literals": self.out.right(s) == s["rdi"] + s["rax"]}),
            Cut("62", lambda s: {"exact literals": self.out.right(s) == s["rdi"] + s["r8"]}, forget=("right",)),
            self.after_match("69", self.may_have_matched, "flags"),
        ]

    def may_have_matched(self, s):
        is_started = UGE(self.out.right(s), trace(s)("out_at", constant(s, "step")))
        return {"exact end": If(s.lanes("flags", 1)[0] != 0, is_started, self.has_matched(s))}

    def exact_find(self, running):
        t, end = Trace(BitVec("countdown", 64)), BitVec("end", 64)

        def progress(s, is_settled=True):
            facts = self.were_found(s, t, running, 2 * self.group, lambda i: ULT(i, end - s["rdi"]))
            facts |= self.finds(s, t, end - s["rdi"], 0, is_settled)
            rows = zip(self.finder(s, 0, is_settled)[0], self.tables.values())
            is_same = And(
                s["rax"] == BitVec("rax.0", 64), *(a == b.base + BitVec(f"{b.name}.state", 64) for a, b in rows)
            )
            return facts | {"exact finder": If(BitVec("found", 64) == end, is_same, facts["exact finder"])}

        counts = lambda s: [s["rdi"] == end - it for it in range(self.group)] + [s["rdi"] == 0]
        given = lambda s: self.decodes(t, 2 * self.group + end - s["rdi"], *self.finder(s, 0))
        cuts = [self.before_sum("22", partial(progress, is_settled=False), cases=counts, given=given)]
        return (
            lambda s: self.begin(s, t.first, self.src) | progress(s),
            cuts + [self.summed(lambda s: (end - s["rdi"], 0))],
            progress,
        )


class Arm64(Exact, zstd_sequences_arm64.Arm64):
    SUM, SUMMED = "x12", "lsr x1, x1, x12"
    scaled = staticmethod(lambda state: state << 3)

    def exact_prepare_cuts(self):
        both = lambda s, a, b: s.lanes(f"v{a}") + s.lanes(f"v{b}")

        def numbers(s):
            lanes = zip(NUMBERS, [both(s, 18, 19), [it + 3 for it in both(s, 22, 24)], both(s, 20, 21)])
            codes = [it == Extract(15, 0, trace(s).repeated(self.group + i)) for i, it in enumerate(s.lanes("v2", 2))]
            return {a: b for it in lanes for a, b in self.waiting(s, *it).items()} | {"exact codes": And(codes)}

        def resolvable(s, *more):
            codes = [Extract(at + 1, at, s[it]) for it in ("x13", "x14") for at in (0, 2, 4, 6)]
            facts = {"orders": And(ULT(s["x13"], 256), ULT(s["x14"], 256))}
            return facts | self.can_resolve(s, codes, both(s, 22, 24), *more)

        def decrementing(s):
            marks = both(s, 16, 17)
            return self.are_marked(s, marks) | resolvable(s, lambda i: Sum(marks[i:]) >= s["w12"])

        offsets = lambda s: self.waiting(s, "offset", both(s, 26, 27)) | self.has_repeats(trace(s), 16, s.lanes("v15"))
        return [
            Cut("umaxv h3, v2.8h", numbers, given=self.all_resolve),
            Cut("24", decrementing, forget=("x13", "x14", "v16", "v17")),
            Cut("25", resolvable, forget=("x13", "x14")),
            Cut("stp q26, q27, [x21, #0xe0]", offsets),
        ]

    def exact_overlap_cuts(self):
        reached = lambda s: If(ULE(s["x12"], s["x15"] + self.chunk), s["x12"], s["x15"] + self.chunk)
        return [
            Cut("62", lambda s: {"exact literals": self.out.right(s) == reached(s)}),
            self.after_match("mov w9, #1", lambda s: {"exact end": self.has_matched(s)}),
        ]


def kernels():
    yield from zstd_sequences_x64.kernels(X64)
    yield from zstd_sequences_arm64.kernels(Arm64)
