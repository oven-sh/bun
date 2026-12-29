"""What holds for the data of `src/highway/unzstd/sequences`, whatever the processor."""

from dataclasses import replace
from functools import partial, reduce

from z3 import And, BitVec, BitVecVal, Extract, If, Implies, LShR, Or, SignExt, UGE, ULE, ULT, ZeroExt
from z3 import is_false, simplify

from prover.build import ROOT, Probe, Site
from prover.engine import Cut, Kernel, NoProof
from prover.memory import TOP_GAP, Field, Hostile, Struct, Table, Tape, constant_offset

KINDS = ["LITERAL_LENGTH", "OFFSET", "MATCH_LENGTH"]
GROUP_FIELDS = {"sums": 8, "bits": 8, "ends": 4, "match_starts": 4, "sources": 4, "offsets": 4}

# How many there are, and those that the decoder uses.
CODES = {
    "LITERAL_LENGTH": (36, "literal_lengths(&format::LITERAL_LENGTH_BASES, &format::LITERAL_LENGTH_BITS)"),
    "OFFSET": (32, "OFFSETS"),
    "MATCH_LENGTH": (53, "match_lengths(&format::MATCH_LENGTH_BASES, &format::MATCH_LENGTH_BITS)"),
}

PROBES = [
    Probe(
        "unzstd/sequences/tables.rs",
        {
            it: it
            for it in "STATE_BITS_SHIFT NEXT_SHIFT BUDGET_SHIFT EXTRA_BITS_MAX LONG_LEN FILLER REFILLED".split() + KINDS
        }
        | {
            f"{it}[{k}]": f"{it}[{k}]"
            for it in ["LOG_MAX", "EXTRA_BITS_SHIFT", "PREFIX_SHIFT", "FIRST_ROW"]
            for k in KINDS
        }
        | {
            f"rows_align[{k}]": "1 << (align_of::<Tables>() | core::mem::offset_of!(Tables, rows)"
            f" + 8 * FIRST_ROW[{k}]).trailing_zeros()"
            for k in KINDS
        }
        | {f"{k}[{i}]": f"Codes::{codes}.rows[{i}]" for k, (count, codes) in CODES.items() for i in range(count)},
        f'#[path = "{ROOT}/src/zstd/decoder/format.rs"] mod format;',
    ),
    Probe(
        "unzstd/sequences/mod.rs",
        {it: it for it in "GROUP GROUP_BYTES_MAX CHUNK REACH_MAX SOURCE_MAX".split()}
        | {f"SLOTS[{i}]": f"SLOTS[{i}]" for i in range(8)}
        | {f"Group.{it}": f"core::mem::offset_of!(Group, {it})" for it in GROUP_FIELDS}
        | {
            "Group.size": "size_of::<Group>()",
            "Sequences.align": "align_of::<Sequences<'_>>()",
            "Sequences.groups": "core::mem::offset_of!(Sequences<'_>, groups)",
            "Sequences.repeats": "core::mem::offset_of!(Sequences<'_>, reader.repeats)",
        },
    ),
]


def slice_(name, expression):
    return {f"{name}.base": f"{expression}.as_ptr()", f"{name}.end": f"{expression}.as_ptr_range().end"}


def sites(file, instance="0"):
    """The regions are what the safe function borrows."""
    tables = {}
    for kind in KINDS:
        table = f"self.reader.tables[{kind}]"
        tables[f"{kind}.base"], tables[f"{kind}.log"] = f"{table}.first_row({kind})", f"{table}.log({kind})"
        tables[f"{kind}.end"] = f"{table}.first_row({kind}).wrapping_add(1 << {table}.log({kind}))"
    borrowed = slice_("src", "self.reader.src") | slice_("literals", "literals") | slice_("detached", "detached")
    borrowed |= {"out.base": "tape.start", "out.end": "tape.start.wrapping_add(tape.capacity)"}
    borrowed |= {"sequences.base": "&raw const *self"}
    position = "sequences.waiting_position()"
    frame = {"frame.base": "&raw const *frame", "CONSTANTS.base": "&raw const CONSTANTS", "span": "sequences.span()"}
    frame |= {"ORDERS.base": "&raw const ORDERS", "lag": f"{position}.saturating_sub(super::REACH_MAX)"}
    prepare = {"waiting_start": f"frame.out.wrapping_add({position})", "out.floor": "frame.out", "instance": "0"}
    run = [Site("unzstd/sequences/mod.rs:run", borrowed | tables)]
    return [
        Site(f"{file}:prepare", frame | prepare, run),
        Site(f"{file}:overlap", frame | {"running": "sequences.running % 2", "instance": instance}, run),
    ]


def bits(term, start, count):
    return ZeroExt(32 - count, Extract(start + count - 1, start, term))


def wide(term):
    return ZeroExt(64 - term.size(), term)


def pick(cells, index):
    """The last if it is out of range."""
    if isinstance(index, int):
        return cells[index]
    return simplify(reduce(lambda rest, at: If(index == at, cells[at], rest), range(len(cells) - 1), cells[-1]))


class Data:
    """Subclasses say what is where on a processor."""

    rest_of_gap = BitVecVal(0, 64)

    def __init__(self, image, writable, span=None):
        """`writable(group, field)`, where the group is `None` for the offsets to repeat."""
        c = self.constants = image.values
        self.group, self.chunk = c["GROUP"], c["CHUNK"]
        self.slots = [c[f"SLOTS[{i}]"] for i in range(self.group)]
        self.span = BitVec("span", 64) if span is None else BitVecVal(span, 64)
        self.src, self.literals, self.detached, self.out = self.buffers()
        self.logs = {kind: BitVec(f"{kind}.log", 32) for kind in KINDS}
        self.tables = {
            kind: Table(kind, 8, None, c[f"rows_align[{kind}]"], lambda row, _, kind=kind: self.is_row(kind, row))
            for kind in sorted(KINDS, key=c.get)
        }
        fields = {
            f"{name}{group}": Field(self.offset_of(group, name), size, self.group, writable(group, name))
            for group in (0, 1)
            for name, size in GROUP_FIELDS.items()
        }
        fields["repeats"] = Field(c["Sequences.repeats"], 4, self.group, writable(None, "repeats"))
        self.sequences = Struct("sequences", fields, c["Sequences.align"])
        # `Reach`, and how much of the tape is out of it.
        self.reach_len, self.gap, self.lag = BitVec("reach.len", 32), BitVec("reach.gap", 32), BitVec("lag", 64)
        self.out_end = BitVec("out_end", 64)
        contents = image.static("sequences::ORDERS")[1]
        self.orders = Struct("ORDERS", {"orders": Field(0, 8, len(contents) // 8)}, 1, contents)
        address, contents = image.static("sequences::kernel::CONSTANTS")
        fields = {name: Field(c[f"Constants.{name}"], *shape) for name, shape in self.CONSTANTS.items()}
        self.numbers = Struct("CONSTANTS", fields, c["Constants.align"], contents)
        self.statics = {address: self.numbers}
        fields = {name: Field(c[f"Frame.{name}"], *shape) for name, shape in self.FRAME.items()}
        self.frame = Struct("frame", fields, c["Frame.align"])

    def buffers(self):
        detached = Hostile("detached")
        return Hostile("src"), Hostile("literals"), detached, Tape("out", [detached])

    @classmethod
    def probe(cls):
        values = {f"Frame.{it}": f"offset_of!(Frame, {it})" for it in cls.FRAME}
        values |= {f"Constants.{it}": f"offset_of!(Constants, {it})" for it in cls.CONSTANTS}
        return Probe(cls.FILE, values | {f"{it}.align": f"align_of::<{it}>()" for it in ("Frame", "Constants")})

    def fill_frame(self, s):
        values = {
            "last_detached": self.reach_len - 1,
            "last_detached_span": self.reach_len - 2 * self.chunk,
            "reach.detached_len": self.reach_len,
            "gap": self.gap,
            "reach.gap": self.gap,
            "orders": self.orders.base,
            "constants": self.numbers.base,
            "literals_end": self.literals.end - self.chunk,
            "out_end": self.out_end,
            "loaded_min": self.src.base + self.constants["GROUP_BYTES_MAX"],
            "span": Extract(8 * self.FRAME["span"][0] - 1, 0, self.span),
            "out": self.out.base,
            "detached_len": self.detached.size,
            "detached_end": self.detached.end,
            "rest_of_gap": self.rest_of_gap,
        }
        for name in values.keys() & self.FRAME.keys():
            s.set_field(self.frame, name, values[name])

    def pointer_to(self, group):
        return self.sequences.base + self.offset_of(group, self.POINTED_AT)

    def running(self, s):
        for group in (0, 1):
            if constant_offset(s[self.GROUP], self.sequences) == self.offset_of(group, self.POINTED_AT):
                return group
        raise NoProof("no pointer to a group")

    def either_runs(self, s):
        return [s[self.GROUP] == self.pointer_to(it) for it in (0, 1)]

    def offset_of(self, group, name):
        c = self.constants
        return c["Sequences.groups"] + group * c["Group.size"] + c[f"Group.{name}"]

    def extra_bits_and_prefix(self, kind, row):
        c = self.constants
        prefix_bits = {"LITERAL_LENGTH": 4, "OFFSET": 0, "MATCH_LENGTH": 5}[kind]
        fields = [(c[f"EXTRA_BITS_SHIFT[{kind}]"], 5), (c[f"PREFIX_SHIFT[{kind}]"], prefix_bits)]
        used = sum((1 << count) - 1 << start for start, count in fields)
        return bits(row, *fields[0]), bits(row, *fields[1]) if prefix_bits else None, used

    def is_short(self, extra_bits, prefix):
        return And(ULE(extra_bits, 16), ULE(prefix + 1 << extra_bits, self.constants["LONG_LEN"]))

    def is_row(self, kind, row, address=None, log=None):
        """Of a table that was filled where it is, or at `address`."""
        c, log = self.constants, self.logs[kind] if log is None else log
        state_bits = bits(row, c["STATE_BITS_SHIFT"], 8)
        next_ = bits(row, c["NEXT_SHIFT"], 16) - bits(self.tables[kind].base if address is None else address, 0, 16)
        extra_bits, prefix, used = self.extra_bits_and_prefix(kind, row)
        budget = SignExt(c["BUDGET_SHIFT"] - 32, Extract(63, c["BUDGET_SHIFT"], row))
        if prefix is None:
            pays = And(budget >= -1, budget <= c["EXTRA_BITS_MAX"] - extra_bits)
        else:
            pays = -budget == If(self.is_short(extra_bits, prefix), extra_bits, c["EXTRA_BITS_MAX"] + 1)
        unused = (1 << c["BUDGET_SHIFT"]) - (1 << 32) & ~used
        leads_to_rows = And(ULE(state_bits, log), next_ & 7 == 0, ULE(LShR(next_, 3) + (1 << state_bits), 1 << log))
        return And(leads_to_rows, row & unused == 0, pays)

    def is_finished_row(self, kind, row, address, log):
        """With what only the Rust needs."""
        is_aligned = address & self.constants[f"rows_align[{kind}]"] - 1 == 0
        has_few_bits = kind == "OFFSET" or ULE(self.extra_bits_and_prefix(kind, row)[0], 16)
        return And(self.is_row(kind, row, address, log), is_aligned, has_few_bits)

    def low_address(self, kind):
        return Extract(15, 0, self.tables[kind].base)

    def tables_have_sizes(self):
        return {
            f"{kind} has a size": And(
                ULE(self.logs[kind], self.constants[f"LOG_MAX[{kind}]"]), table.size == 8 << wide(self.logs[kind])
            )
            for kind, table in self.tables.items()
        }

    def are_rows(self, addresses):
        return {f"a row of {it.name}": it.has_row_at(at) for it, at in zip(self.tables.values(), addresses)}

    def is_sum(self, sum_):
        (a, a_prefix, _), (b, _, _), (c, c_prefix, _) = (self.extra_bits_and_prefix(it, sum_) for it in KINDS)
        is_in_budget = ULE(a + b + c, self.constants["EXTRA_BITS_MAX"])
        return And(self.is_short(a, a_prefix), self.is_short(c, c_prefix), is_in_budget)

    def are_found(self, s, group, count=None):
        """The first `count` of the group."""
        sums = s.field(self.sequences, f"sums{group}")
        applies = lambda index: True if count is None else ULT(index, count)
        return {f"sum {i} of {group}": Implies(applies(i), self.is_sum(sums[at])) for i, at in enumerate(self.slots)}

    def ends_of(self, s, group, count):
        """In the literals and in the output."""
        ends = pick([BitVecVal(0, 32)] + s.field(self.sequences, f"ends{group}"), count)
        return bits(ends, 0, 16), bits(ends, 16, 16)

    def is_prepared(self, s, group, start):
        """To be run at the address `start`."""
        facts = {"the first is not empty": self.ends_of(s, group, 1)[1] != 0}
        last = self.ends_of(s, group, self.group)
        for i in range(self.group):
            facts |= {f"{i} {name}": it for name, it in self.can_run(s, group, i, start).items()}
            facts[f"{i} is in the group"] = And([ULE(a, b) for a, b in zip(self.ends_of(s, group, i + 1), last)])
        return facts

    def is_special(self, s, group, i):
        return pick(s.field(self.sequences, f"match_starts{group}"), i) < 0

    def source_at(self, start, source):
        return start + SignExt(32, source)

    def can_run(self, s, group, i, start):
        (literal_start, out_start), (literal_end, end) = self.ends_of(s, group, i), self.ends_of(s, group, i + 1)
        flagged, source = (pick(s.field(self.sequences, f"{it}{group}"), i) for it in ("match_starts", "sources"))
        match_start = flagged & 0x7FFF_FFFF
        literal_len, match_len = match_start - out_start, end - match_start
        from_ = self.source_at(start, source)
        first_chunk = If(ULT(match_len, self.chunk), match_len, self.chunk)
        is_in_history = And(ULE(self.out.base, from_), ULT(from_, start))
        is_on_tape = And(Or(source >= 0, is_in_history), source <= match_start - first_chunk)
        return {
            "is in order": And(ULE(out_start, match_start), ULE(match_start, end)),
            "has its literals": literal_end == literal_start + literal_len,
            "is short": Or(flagged < 0, And(ULE(literal_len, self.chunk), ULE(wide(match_len), self.span))),
            "has a source": Or(flagged < 0, is_on_tape, self.detached.holds(from_, 2 * self.chunk)),
        }

    def is_gap(self):
        limit = self.constants["REACH_MAX"] // 2
        return And(SignExt(32, self.gap) == self.detached.end - self.out.base, self.gap < limit, self.gap > -limit)

    def chosen_rest_of_gap(self):
        return self.rest_of_gap

    def reach_is_sound(self):
        reach_len, limit = wide(self.reach_len), self.constants["REACH_MAX"]
        return {
            "the reach is detached": And(ULE(reach_len, self.detached.size), ULE(reach_len, limit // 4)),
            "the reach is near": Or(reach_len == 0, And(self.lag == 0, self.is_gap())),
        }

    def reaches(self, reach, start):
        """For a group at the address `start`."""
        position = start - self.out.base
        return And(
            ULE(self.out.base, start),
            ULE(self.lag, position),
            wide(reach) == position - self.lag + wide(self.reach_len),
        )

    def can_be_repeated(self, offsets):
        return And([it >= 0 for it in offsets])

    def can_load(self, address):
        return self.src.holds(address, 8)

    def enter_tables(self, s):
        for register, table in zip(self.ROWS, self.tables.values()):
            s[register] = table.base + BitVec(f"{table.name}.state", 64)
        s[self.LOADED] = self.src.base + BitVec("loaded", 64)
        return self.tables_have_sizes() | self.settled_rows(s)

    def settled_rows(self, s):
        return self.are_rows(s[it] for it in self.ROWS) | {"spare": ULT(s[self.SPARE], 8)}

    def next_rows(self, s):
        pages = [LShR(s[a] ^ it.base, 16) == 0 for a, it in zip(self.ROWS, self.tables.values())]
        rows = self.are_rows(s[a] + 8 * s[b] for a, b in zip(self.ROWS, self.STATES))
        return rows | {"only the low bits change": And(pages), "spare": ULT(s[self.SPARE], 8)}

    # Lemmas for the second stage.

    def are_lengths(self, literal_lens, match_lens):
        long_len = self.constants["LONG_LEN"]
        return {
            "literal lengths": And([ULT(it, long_len) for it in literal_lens]),
            "match lengths": And([And(it != 0, ULT(it, long_len + 3)) for it in match_lens]),
        }

    def add_up(self, ends, literal_lens, match_lens):
        lanes = list(zip([BitVecVal(0, 32)] + ends, ends, literal_lens, match_lens))
        return {
            "literal ends": And([bits(to, 0, 16) == bits(from_, 0, 16) + a for from_, to, a, _ in lanes]),
            "ends": And([bits(to, 16, 16) == bits(from_, 16, 16) + a + b for from_, to, a, b in lanes]),
        }

    def finished(self, kernel, overlap=None):
        """For subclasses that have more to say."""
        return kernel

    @classmethod
    def prepare(cls, image, code, running):
        waiting, start = 1 - running, BitVec("waiting_start", 64)
        d = cls(image, lambda group, name: group != running and name not in ("sums", "bits"))

        def enter(s):
            d.fill_frame(s)
            s[d.FRAME_FOR_PREPARE], s[d.GROUP] = d.frame.base, d.pointer_to(running)
            return (
                d.are_found(s, waiting)
                | d.reach_is_sound()
                | {"reach": d.reaches(s[d.REACH], start)}
                | {"the reach is limited": ULE(s[d.REACH], d.constants["REACH_MAX"])}
                | {"span": Or(d.span == d.chunk, d.span == 2 * d.chunk)}
                | {"repeats": d.can_be_repeated(s.field(d.sequences, "repeats"))}
            )

        def postcondition(s):
            return d.is_prepared(s, waiting, start) | {"repeats": d.can_be_repeated(s.field(d.sequences, "repeats"))}

        regions = [d.sequences, d.frame, d.orders, d.out, d.detached]
        kernel = Kernel(f"prepare/{running}", d.ISA, image, code, regions, [enter], d.prepare_cuts(), postcondition)
        return d.finished(replace(kernel, statics=d.statics, stack_size=d.STACK_FOR_PREPARE))


class Overlap:
    """All stages at once."""

    def __init__(self, d):
        self.d, self.out, self.chunk = d, d.out, d.chunk
        self.surplus, self.first = BitVec("surplus", 64), BitVec("running", 1)
        self.first_literals = d.literals.base + BitVec("literal_position", 64)
        fields = ["ends", "match_starts", "sources", "offsets"]
        self.at_first = {it: [BitVec(f"first.{it}[{i}]", 32) for i in range(d.group)] for it in fields}

    def ends_of(self, s, count):
        """As addresses."""
        ends = self.d.ends_of(s, self.d.running(s), count)
        return s[self.d.LITERALS] + wide(ends[0]), s[self.d.OUT] + wide(ends[1])

    def groups(self, s, left):
        """At the entry, between groups and at the exit."""
        d, out, running = self.d, self.out, self.d.running(s)
        literals, start, done = s[d.LITERALS], s[d.OUT], self.surplus + d.group - left
        now = {it: s.field(d.sequences, f"{it}{running}") for it in self.at_first}
        is_untouched = [a == b for it in now for a, b in zip(now[it], self.at_first[it])]
        is_untouched += [self.first == running, done == 0, literals == self.first_literals]
        has_moved = And(UGE(done, d.group), ULE(start, d.out_end), ULE(literals, d.literals.end))
        return (
            d.is_prepared(s, running, start)
            | d.are_found(s, 1 - running)
            | {
                "literals": And(ULE(self.first_literals, literals), ULE(literals, -TOP_GAP)),
                "out": And(ULE(out.floor, start), ULE(start, out.end)),
                "left": ULE(left, self.surplus + d.group),
                "it moves on with the position": If(start == out.floor, And(is_untouched), has_moved),
                "groups are short": ULE(LShR(literals - self.first_literals, 13), done),
            }
        )

    def enter(self, s, running):
        d, out = self.d, self.out
        d.fill_frame(s)
        for name, cells in self.at_first.items():
            s.set_field(d.sequences, f"{name}{running}", cells)
        s[d.GROUP], s[d.OUT], s[d.LITERALS], s[d.SURPLUS] = (
            d.pointer_to(running),
            out.floor,
            self.first_literals,
            self.surplus,
        )
        has_slack = And(ULE(d.out_end, out.end), ULE(d.out_end + 2 * d.chunk, out.end))
        end, limit = d.out_end - out.base, d.constants["REACH_MAX"]
        return (
            d.enter_overlap(s)
            | d.enter_tables(s)
            | self.groups(s, self.surplus + d.group)
            | d.reach_is_sound()
            | {
                "reach": d.reaches(s[d.REACH], self.ends_of(s, d.group)[1]),
                "the end is within reach": And(ULE(out.base, d.out_end), ULE(end, d.lag + limit * 5 // 4)),
                "two chunks follow the end": Or(d.out_end == out.base, has_slack),
                "no literals are missing": ULE(d.literals.base, self.first_literals),
                "a chunk of literals": UGE(d.literals.size, d.chunk),
                "loaded": d.can_load(s[d.LOADED]),
                "a group is left": ULE(self.surplus, -1 - d.group),
                "repeats": d.can_be_repeated(s.field(d.sequences, "repeats")),
            }
        )

    def between_groups(self, s):
        d = self.d
        reach, *others = s.lanes(d.REACHES)
        return (
            d.between_groups(s)
            | self.groups(s, d.surplus_so_far(s) + d.group)
            | self.stepped(s, 0)
            | {
                "reach": d.reaches(reach, self.ends_of(s, d.group)[1]),
                "one reach": And([it == reach for it in others]),
                "a group is left": ULE(d.surplus_so_far(s), self.surplus),
                "repeats": d.can_be_repeated(s.lanes(d.REPEATS)),
            }
        )

    def stepped(self, s, count):
        """With so many found and run."""
        d = self.d
        facts = {"loaded": d.can_load(s[d.LOADED] + count), "written": UGE(s[self.out], self.ends_of(s, count)[1])}
        if count:
            facts["can go back"] = ULE(d.src.base + 7 * (d.group - count), s[d.LOADED] + count)
            facts["found"] = d.is_sum(s.field(d.sequences, f"sums{d.running(s)}")[d.slots[count - 1]])
        return d.next_rows(s) | facts

    def special(self, s):
        """The index of the sequence."""
        if not s.calls:
            raise NoProof("not called")
        return int(s.caller) - 40

    def in_match(self, s):
        to, end = s[self.d.TO], s[self.d.MATCH_END]
        return {"within": And(ULE(s[self.d.OUT], to), ULE(to, end)), "written": UGE(s[self.out], to)}

    def distant_match(self, s):
        d = self.d
        from_, to, end = s[d.FROM], s[d.TO], s[d.MATCH_END]
        is_on_tape = And(ULE(self.out.base, from_), ULE(from_, to), ULE(from_ + d.chunk, to))
        return self.in_match(s) | {"source": Or(is_on_tape, d.detached.holds(from_, end - to + 2 * d.chunk))}

    def periodic_match(self, s):
        d = self.d
        is_beyond = lambda at: And(ULE(s[d.STRIDE], at), UGE(s[d.TO] + at, s[self.out]))
        poisons = [it for name in d.PATTERN for it in s.poisons(name)]
        return self.in_match(s) | {
            "stride": And(s[d.STRIDE] != 0, ULE(s[d.STRIDE], d.chunk)),
            "pattern": And([Implies(it, is_beyond(at)) for at, it in enumerate(poisons) if not is_false(it)]),
        }

    def postcondition(self, s):
        d = self.d
        found, ran, left = wide(s[d.REACH] & 255), wide(LShR(s[d.REACH], 8)), s[d.SURPLUS] + d.group
        fits = lambda ends: And(ULE(ends[0], d.literals.end), ULE(ends[1], d.out_end), ULE(ends[1], s[self.out]))
        return (
            d.settled_rows(s)
            | self.groups(s, left)
            | d.are_found(s, d.running(s), found)
            | {
                "counts": And(ULE(found, d.group), ULE(found, left), ULT(ran, d.group)),
                "loaded": d.can_load(s[d.LOADED] + found),
                "written": And([Implies(ran == it, fits(self.ends_of(s, it))) for it in range(1, d.group)]),
                "written before": UGE(s[self.out], s[d.OUT]),
                "repeats": d.can_be_repeated(s.field(d.sequences, "repeats")),
            }
        )

    def kernel(self, name, image, code):
        d = self.d
        finder = [d.SPARE, d.WORD, d.LOADED, *d.ROWS]
        left_of_match = lambda s: s[d.MATCH_END] - s[d.TO]
        cuts = [
            Cut("20", self.between_groups, d.surplus_so_far, d.either_runs),
            *(Cut(f"5{i}", partial(self.stepped, count=i + 1), forget=(*finder, *d.STATES, d.out)) for i in range(8)),
            Cut("63.1", self.distant_match, left_of_match),
            Cut("67", self.periodic_match, left_of_match),
            *d.prepare_cuts(),
            *d.overlap_cuts(self),
        ]
        regions = [d.sequences, d.frame, d.orders, d.src, d.literals, d.detached, d.out, *d.tables.values()]
        entries = [partial(self.enter, running=it) for it in (0, 1)]
        results = [*finder, d.REACH, d.LITERALS, d.OUT, d.GROUP, d.SURPLUS]
        kernel = Kernel(name, d.ISA, image, code, regions, entries, cuts, self.postcondition, results, d.statics)
        return d.finished(replace(kernel, stack_size=d.STACK_FOR_OVERLAP, exits=d.either_runs), self)
