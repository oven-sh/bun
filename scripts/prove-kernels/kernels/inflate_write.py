"""The cuts in `InflateWrite()`."""

from z3 import And, BitVecVal, Concat, Extract, If, Implies, Not, Or, SignExt, UGE, ULE, ULT, ZeroExt

from prover.ir.engine import Cut, Loop, Note, Return
from prover.ir.memory import ForAll
from prover.values import formula

# In bytes.
COLUMN, LANE, LAST_START, ZEROS, STOPS = 4 * 432, 16 * 432, 4 * 400, 4 * 408, 4 * 416
SEGMENT, LAST_SEGMENT = 16, 80
COPIED, STAGE_LEN, LAG, REACH, ROOM_MAX, TOKEN_MAX = 32, 256, 64, 1 << 15, 24_000, 510


def signed(term, bits=32):
    return SignExt(bits - term.size(), term)


def unmarked(target):
    return If(target < 0, ~target, target)


class Writing:
    def __init__(self, group, tokens, out, room, fields):
        self.group, self.tokens, self.out, self.room, self.fields = group, tokens, out, room, fields
        self.ours = getattr(out, "ours", out.start)

    def field(self, s, name):
        at, size = self.fields[name]
        return s.value("raw_sheet")[at : at + size].term

    def ring(self, s, name, at):
        return s.part("rings", name).read(s, at)

    def arguments(self, s):
        """All happens from `-offset` up to the end of the stage."""
        limit, stage, first, max_distance, offset, lap = (
            self.field(s, it) for it in "limit stage first max_distance offset lap".split()
        )
        is_ring = And(lap > REACH, lap < 2 * REACH, lap - offset + TOKEN_MAX + 2 * COPIED <= stage + STAGE_LEN + COPIED)
        words = [s.offset(it, self.tokens) for it in s.lanes("all", 8)]
        return {
            "limit": And(limit > 0, limit <= ROOM_MAX, ULE(signed(limit, 64), self.room)),
            "offset": And(offset >= 0, offset < 2 * REACH, -signed(offset, 64) >= self.out.start),
            "ours": Or(offset == 0, -signed(offset, 64) >= self.ours),
            "stage": And(stage >= limit + 2 * COPIED, stage < 2 * REACH, offset + stage + STAGE_LEN < 2 * REACH),
            "end": signed(stage, 64) + STAGE_LEN + COPIED <= self.out.stop,
            "ring": If(lap == 0, stage == limit + 2 * COPIED, And(self.out.initial is None, is_ring)),
            "first": And(first <= 0, first >= -REACH, first >= -offset - lap),
            "max_distance": And(max_distance > 0, max_distance <= REACH),
            "segments": And(
                [Or(self.is_in_lane(a, b), And(a == ZEROS, b == COLUMN)) for a, b in zip(words[::2], words[1::2])]
            ),
        } | self.sentinels(s)

    def is_in_lane(self, row, end):
        lanes = [And(ULE(row - it, LAST_START), ULE(end - it, LAST_START)) for it in range(0, 5 * LANE, LANE)]
        return And(row & 3 == 0, Or(lanes))

    def is_row_or_null(self, s, pointer):
        return Or(pointer == 0, ULE(s.offset(pointer, self.tokens), self.tokens.stop))

    def sentinels(self, s):
        def holds(at):
            token, row = self.tokens.read(s, at).term, If(ULT(at, COLUMN), at, at - COLUMN)
            return Implies(And(UGE(row, ZEROS), ULT(row, COLUMN)), token == If(ULT(row, STOPS), BitVecVal(0, 32), -1))

        return {"sentinels": ForAll(self.tokens, holds)}

    def initialized(self, s, end):
        stage, staged = signed(self.field(s, "stage"), 64), ZeroExt(56, s["staged_from"])
        is_staged = lambda at: And(at >= stage + staged, at < stage + STAGE_LEN + COPIED)
        return {"written": ForAll(self.out, lambda at: Or(at < signed(end, 64), is_staged(at)))}

    def can_write(self, s, source, target, end):
        """Once all in front of it is written."""
        limit, stage, offset, lap = (self.field(s, it) for it in "limit stage offset lap".split())
        is_plain = any(it.function.source_name == "Write<true>" for it in s.frames)
        from_ = signed(source) - 1 if is_plain else ZeroExt(16, source) - 1 - offset
        to, len_ = signed(unmarked(target)), signed(end - unmarked(target))
        is_fresh = from_ >= stage + ZeroExt(24, s["staged_from"])
        is_staged = And(from_ >= stage, from_ <= stage + STAGE_LEN, Or(len_ == 0, is_fresh))
        is_lapped = And(from_ > to, from_ < lap - offset)
        at_once = And(len_ <= COPIED, Or(from_ + len_ <= to, is_staged, is_lapped))
        carefully = And(len_ > 0, len_ <= TOKEN_MAX, Or(from_ < to, is_lapped))
        return And(unmarked(target) <= end, signed(end) <= limit, from_ >= -offset, If(target < 0, carefully, at_once))

    def can_write_at(self, s, at, end=None):
        source, target, next_ = (
            self.ring(s, "sources", at),
            self.ring(s, "targets", at),
            self.ring(s, "targets", at + 2),
        )
        is_defined = Not(formula((source + target).poison))
        return And(
            is_defined, self.can_write(s, source.term, target.term, unmarked(next_.term) if end is None else end)
        )

    def cursor(self, s):
        segment = s.offset("Write.segment", s.slot("all"))
        return segment, s.offset("Write.row", self.tokens), s.offset("Write.end", self.tokens)

    def groups_left(self, s):
        segment, row, _ = self.cursor(s)
        return ~Concat(Extract(7, 0, segment), Extract(15, 0, row))

    def stops_left(self, s):
        row = self.tokens.index(self.cursor(s)[1])
        tokens = [self.tokens.read(s, row + it // 2 * 4 + it % 2 * COLUMN).term for it in range(self.group + 1)]
        bits = [If(holds, BitVecVal(1, 1), 0) for it in tokens for holds in (it & 0xC0 == 0xC0, it != 0)]
        return Concat(self.groups_left(s), *bits, BitVecVal(0, 6))

    def is_staged(self, s, groups_back):
        return UGE(s["Write.at"] - 2 * self.group * groups_back, s["staged_from"])

    def between_groups(self, s):
        at, (position, *copies), rests = s["Write.at"], s.lanes("position", 2), s.lanes("rests", 2)
        segment, row, end = self.cursor(s)
        is_behind = And(end == COLUMN, Or([row == it for it in range(ZEROS, STOPS + 1, 2 * self.group)]))
        oldest = at - 4 * self.group - LAG
        ends = {it: None for it in range(0, LAG - 2, 2)} | {LAG - 2: position}
        return {
            "at": at & 2 * self.group - 1 == 0,
            "position": And(
                position >= 0, signed(position) <= self.field(s, "limit"), *(it == position for it in copies)
            ),
            "rests": ULE(rests[-1], 255),
            "numbers": And([it >= 0 for it in s.lanes("Write.number", 2)]),
            "literals": Or(self.is_staged(s, 2), And(rests[-1] == 0, s["Write.low"] == 0)),
            "segment": And(segment & SEGMENT - 1 == 0, ULE(segment, LAST_SEGMENT)),
            "row": Or(And(segment != LAST_SEGMENT, self.is_in_lane(row, end)), is_behind),
            "results": And([self.is_row_or_null(s, it) for it in (s["placed_row"], self.field(s, "last"))]),
            "pending": And([self.can_write_at(s, oldest + it, end) for it, end in ends.items()]),
        } | self.initialized(s, unmarked(self.ring(s, "targets", oldest).term))

    def before_reading(self, s):
        is_first = And(s["Write.at"] == 4 * self.group, s["staged_from"] == COPIED)
        stage = {"staged": Or(s["staged_from"] == 0, s["staged_from"] == 2 * self.group, is_first)}
        return stage | self.between_groups(s) | self.sentinels(s)

    def after_placing(self, s):
        sources, targets, rights, (new_position, *copies) = (
            s.lanes(f"Write.{it}", 2) for it in ("sources", "targets", "is_right", "new_position")
        )
        limit, goes_on, ends = self.field(s, "limit"), s["goes_on"], [*map(unmarked, targets[1:]), new_position]
        lanes = zip(rights, sources, targets, ends)
        return self.between_groups(s) | {
            "staged": And(Or(s["staged_from"] == 0, s["staged_from"] == 2 * self.group), self.is_staged(s, 1)),
            "new": And(
                new_position >= 0, ULE(s.lanes("new_rests", 2)[-1], 255), *(it == new_position for it in copies)
            ),
            "next numbers": And([it >= 0 for it in s.lanes("next_number", 2)]),
            "first target": unmarked(targets[0]) == s.lanes("position", 2)[0],
            "placed": And(
                [Implies(And(a != 0, signed(d) <= limit), self.can_write(s, b, c, d)) for a, b, c, d in lanes]
            ),
            "in order": And([it <= new_position for it in ends]),
            "goes_on": ULE(goes_on, 1),
            "all are right": And([Or(goes_on == 0, it != 0) for it in rights]),
            "it may go on": Or(goes_on == 0, And(signed(new_position) <= limit, self.cursor(s)[1] != STOPS)),
            "progress": ULE(self.stops_left(s), s["stops_left"]),
        }

    def literals(self, s):
        first = s.lanes("staged", 2)[0]
        holds = lambda at: self.ring(s, "literals", at).term == first + ZeroExt(8, at - 4 * self.group)
        return {"literals": ForAll(s.part("rings", "literals"), holds, BitVecVal(0, 8), is_clean=True)}

    def lengths(self, s):
        return {
            "lengths": And([And(ULE(it, TOKEN_MAX), Or(self.is_staged(s, 2), it == 0)) for it in s.lanes("len", 2)])
        }

    def sums(self, s):
        targets, (end, *copies) = s.lanes("Write.targets", 2), s.lanes("new_position", 2)
        return {
            "first": targets[0] == s.lanes("position", 2)[0],
            "sums": And([a + b == c for a, b, c in zip(targets, s.lanes("len", 2), targets[1:] + [end])]),
            "copies": And([it == end for it in copies]),
        }

    def no_overflow(self, s):
        ends = s.lanes("Write.targets", 2) + s.lanes("new_position", 2)[:1]
        small = {f"{at} is small": ULE(it, ROOM_MAX + TOKEN_MAX * at) for at, it in enumerate(ends)}
        return small | {f"{at} is in order": it <= ends[-1] for at, it in reversed(list(enumerate(ends)))}

    def next_target(self, s):
        return unmarked(self.ring(s, "targets", s["at"] + 2 * Extract(7, 0, s["token"]) + 2).term)

    def before_copying(self, s):
        from_, to, end = (s.offset(it, self.out) for it in ("from", "to", "end"))
        is_lapped = And(self.out.initial is None, from_ > to, from_ <= self.out.stop - TOKEN_MAX - 2 * COPIED)
        return {
            "to": And(to >= 0, to < end, end <= ROOM_MAX, end - to <= TOKEN_MAX),
            "end": And(end + 2 * COPIED <= signed(self.field(s, "stage"), 64), signed(self.next_target(s), 64) == end),
            "from": And(from_ >= self.out.start, Or(from_ >= 0, from_ >= self.ours), Or(from_ < to, is_lapped)),
        } | self.initialized(s, to)

    def copying(self, s):
        to = s.offset("to", self.out)
        return {"to": And(to >= s["start"], to < s.offset("end", self.out))} | self.initialized(s, to)

    def copying_far(self, s):
        return {"from": s.offset("from", self.out) == s.offset("to", self.out) - s["period"]} | self.copying(s)

    def rest(self, s):
        """Where it starts, and how long it is."""
        return s["placed"] - LAG, LAG + 2 * Extract(7, 0, s["more"])

    def before_rest(self, s):
        start, len_ = self.rest(s)
        last = self.ring(s, "targets", start + len_)
        holds = lambda at: Implies(ULT(at - start, len_), self.can_write_at(s, at))
        is_defined = lambda at: Implies(ULE(at - start, len_), Not(formula(self.ring(s, "targets", at).poison)))
        return {
            "more": ULT(s["more"], self.group),
            "pending": ForAll(s.part("rings", "sources"), holds, start),
            "defined": ForAll(s.part("rings", "targets"), is_defined, start),
            "last": signed(unmarked(last.term)) <= self.field(s, "limit"),
        } | self.initialized(s, unmarked(self.ring(s, "targets", start).term))

    def in_rest(self, s):
        (start, len_), written = self.rest(s), s["written"]
        progress = {"progress": And(written & 1 == 0, ULE(written - start, len_))}
        return progress | self.initialized(s, unmarked(self.ring(s, "targets", written).term))

    def cuts(self):
        numbers = lambda s: {"numbers": And([it >= 0 for it in s.lanes("next_number", 2)])}
        staged = lambda s: {
            "staged_from": If(
                ZeroExt(8, s["at"]) + 2 * self.group == ZeroExt(8, s["staged_from"]), s["at"], s["staged_from"]
            )
        }
        to_go = lambda s: ~s.offset("to", self.out)
        rest = "for (uint8_t written = placed - kLag;"
        return [
            Cut(
                "if (sheet->lap == 0 &&",
                self.arguments,
                forget={"raw_sheet": [range(8, 32, 4)], "all": [range(0, 80, 8)]},
                defined=["raw_sheet"],
            ),
            Cut("uint8_t* const out = sheet->out;"),
            Cut("uint32_t* row = segment->start;", self.literals, note=lambda s: {"staged_from": BitVecVal(COPIED, 8)}),
            Loop(
                "read(at - kGroupLen,",
                self.before_reading,
                self.stops_left,
                note=lambda s: {"stops_left": self.stops_left(s)},
            ),
            Loop("for (bool goes_on = place(", self.after_placing, self.groups_left),
            Note("read(at, next_low,", lemmas=lambda s: {"progress": ULT(self.stops_left(s), s["stops_left"])}),
            Note("bits = hn::Add(bits, bits);", note=staged),
            Return("const auto read = [&]", numbers, forget={"next_number": 2}),
            Cut("auto distance = hn::IfThenElse(", self.lengths, forget={"len": 2}),
            Cut(
                "sources = hn::Sub(targets, distance);",
                self.sums,
                forget={"Write.targets": 2, "new_position": 2},
                lemmas=self.no_overflow,
            ),
            Return(
                "const auto write = [&](uint8_t at, size_t token)", lambda s: self.initialized(s, self.next_target(s))
            ),
            Cut(
                "const size_t period = to - from;",
                self.before_copying,
                forget=dict.fromkeys(["from", "to", "end"], 8),
                note=lambda s: {"start": s.offset("to", self.out)},
            ),
            Loop("__builtin_prefetch(to + kAhead, 1);", self.copying_far, to_go),
            Loop("hn::StoreU(first, d, to);", self.copying, to_go),
            Cut(
                "uint32_t *stop = row +",
                cases=lambda s: [s["token"] == it for it in range(self.group)],
                forget={"token": 8},
            ),
            Return(
                "const auto get_past_stop =",
                lambda s: self.before_reading(s)
                | {"progress": Or(s.returned == 0, ULT(self.stops_left(s), s["stops_left"]))},
            ),
            Cut(rest, self.before_rest, forget={"more": 8}),
            Loop(rest, self.in_rest, lambda s: sum(self.rest(s)) - s["written"]),
        ]
