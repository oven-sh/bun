"""`src/highway/unzstd/sequences/mod.rs`, and the wrappers of the assembly."""

from copy import copy
from functools import cache, partial
from itertools import product

from z3 import And, BitVec, BitVecVal, Bool, If, Implies, Not, Or, UGE, ULE, ULT, is_bv_value

from prover import memory
from prover.ir.engine import Cut, Loops
from prover.ir.memory import SIZE_MAX, Bytes, Region
from prover.ir.modular import Borrowed, Place, Shape, Snapshot, Spec
from prover.ir.semantics import undefined, wrapped
from prover.values import Value

from . import zstd_sequences_arm64, zstd_sequences_x64
from .zstd_rust import ZstdWorld, fold, for_all_processors, is_tape, specify_load
from .zstd_sequences import GROUP_FIELDS, KINDS, wide

FILE = "sequences/mod.rs"
# So many sequences take neither the position in the source nor that in the literals around.
COUNT_MAX = 1 << 32
LITERAL_LEN_MAX = 1 << 20


@cache
def assembly(arch, *kinds):
    module = {"x64": zstd_sequences_x64, "arm64": zstd_sequences_arm64}[arch]
    return module, list(module.kernels(*kinds[arch == "arm64" :][:1]))


def data(arch, x64=zstd_sequences_x64.X64, arm64=zstd_sequences_arm64.Arm64):
    return {"x64": x64, "arm64": arm64}[arch](assembly(arch)[1][0].image, lambda group, name: True)


def implied(condition, facts, prefix):
    return {f"{prefix}: {name}": Implies(condition, it) for name, it in facts.items()}


class Sequences(ZstdWorld):
    def __init__(self, arch, *kinds):
        super().__init__(arch)
        asm, kernels = assembly(arch, *kinds)
        d = self.d = data(arch, *kinds)
        self.src, self.literals, self.detached, self.out = (
            self.add(Place(it)) for it in (d.src, d.literals, d.detached, d.out)
        )
        self.add_vec()
        self.is_wide, self.is_far = Bool("is_wide"), Bool("is_far")
        self.addresses = {kind: BitVec(f"{kind}.address", 16) for kind in KINDS}
        tables = [self.add_tables(kind) for kind in d.tables]
        self.rows = [self.borrowed[kind] for kind in d.tables]
        self.facts = d.tables_have_sizes() | {
            "span": d.span == If(self.is_wide, 2 * d.chunk, BitVecVal(d.chunk, 64)),
            "the rest of the gap": d.rest_of_gap == d.chosen_rest_of_gap(),
            "all of the tape may be written": d.out.floor == d.out.base,
            "the literals are not at the top": ULE(d.literals.end, -2 * COUNT_MAX * LITERAL_LEN_MAX),
        }
        self.keep_apart(d.out, d.literals)
        for region in (d.src, d.literals, d.detached, d.out, *d.tables.values()):
            self.means(f"{region.name}.base", region.base), self.means(f"{region.name}.end", region.end)
        for kind in KINDS:
            self.means(f"{kind}.log", d.logs[kind])

        words = lambda *names: dict.fromkeys(names, 8)
        self.reader = self.shape(
            "sequences::Reader",
            words("tables", "src", "states") | {"repeats": 4},
            fixed={"tables": tables, "src": [d.src.base, d.src.size]},
        )
        self.group = self.shape("sequences::Group", GROUP_FIELDS)
        both = {f"{a}{i}": (at + i * self.group.size, *b) for a, (at, *b) in self.group.fields.items() for i in (0, 1)}
        nested = {"groups": Shape(0, 0, both), "reader": self.reader}
        self.anywhere = self.shape("sequences::Sequences", words("addresses"), nested)
        self.sequences = self.shape("sequences::Sequences", words("addresses"), nested, anchor=d.sequences.base)
        self.finder = self.shape("sequences::Finder", words("rows"), points={"rows": self.rows, "loaded": self.src})
        self.buffers = self.shape(
            "sequences::Buffers",
            words("detached", "out_ends"),
            points={"literals": self.literals},
            fixed={"detached": [d.detached.base, d.detached.size], "out": d.out.base, "rest_of_gap": d.rest_of_gap},
        )
        self.sequence = self.shape("sequences::Sequence")
        self.changeable = [it for it in self.sequences.fields if it not in self.sequences.fixed]

        points = dict(zip(d.ROWS, self.rows)) | {d.LOADED: self.src, d.LITERALS: self.literals, d.OUT: self.out}
        self.assembly = []
        for name in sorted({it.code.name.partition(":")[2] for it in kernels}):
            [site] = [it for it in asm.SITES if it.name.endswith(":" + name.partition("<")[0])]
            blocks = [it for it in kernels if it.code.name.endswith(f":{name}")]
            self.assembly.append(self.rely_on(name, site, blocks, points, *self.instance_of(name)))
        specify_load(self, d.src)
        self.specify_copies()
        self.specify_reader()
        self.specify_stages()
        self.specify_interface()

    def instance_of(self, kernel):
        return ()

    def add_tables(self, kind):
        """Of which only the rows of one kind are looked at."""
        d, (size, align, fields) = self.d, self.module.layout("tables::Tables")
        first, index = fields["rows"][0] + 8 * d.constants[f"FIRST_ROW[{kind}]"], d.constants[kind]
        stop, rows = first + (8 << d.constants[f"LOG_MAX[{kind}]"]), copy(d.tables[kind])
        rows.invariant = lambda row, _: d.is_finished_row(kind, row, self.addresses[kind], d.logs[kind])
        rest = undefined(size)
        for field, at, term in [
            ("logs", 4 * index, d.logs[kind]),
            ("addresses", 2 * index, self.addresses[kind]),
            *[("has_long_matches", 0, wrapped(self.is_wide).term)] * (kind == "MATCH_LENGTH"),
            *[("has_far_matches", 0, wrapped(self.is_far).term)] * (kind == "OFFSET"),
        ]:
            rest.bytes[fields[field][0] + at : fields[field][0] + at + term.size() // 8] = Value.of(term).bytes
        parts = [Bytes(0, rest[:first]), Borrowed(first, stop, rows), Bytes(stop, rest[stop:])]
        Region(f"tables.{kind}", *parts, align=align).anchor = rows.base - first
        return self.add(parts[0].region)

    # Invariants.

    def are_settled(self):
        return And([self.addresses[kind] == self.d.low_address(kind) for kind in KINDS])

    def is_through(self, it):
        """Then it may have been given back more bits than it took."""
        counts = ("left", "to_run", "waiting", "found", "unused_bits")
        return And([it[name] == 0 for name in counts if name in it.shape.fields])

    def can_read(self, reader):
        d, left, bits_left = self.d, reader["left"], reader["bits_left"]
        end = 8 * (d.src.size + If(self.is_through(reader), 32, BitVecVal(0, 64)))
        return {
            "left": ULE(left, COUNT_MAX),
            "states": And([ULT(a, 1 << wide(d.logs[kind])) for a, kind in zip(reader["states"], d.tables)]),
            "bits left": And(bits_left >= -128 * (COUNT_MAX + 1 - left), bits_left < end),
        }

    def can_find(self, finder, q, left=None):
        index, left = finder["loaded"] - self.d.src.base, q["left"] if left is None else left
        end = self.d.src.size + If(self.is_through(q), 32, BitVecVal(0, 64))
        is_in_range = And(index >= -16 * (COUNT_MAX + 1 - left) - 7, index <= end - 8)
        return self.d.are_rows(finder["rows"]) | {"spare": ULT(finder["spare"], 8), "loaded": is_in_range}

    def whichever_runs(self, q, facts):
        if is_bv_value(q["running"]) and q["running"].as_long() < 2:
            return implied(True, facts(q["running"].as_long()), q["running"])
        return {"running": ULT(q["running"], 2)} | {
            name: it for r in (0, 1) for name, it in implied(q["running"] == r, facts(r), r).items()
        }

    def are_staged(self, q, d=None):
        """For the tape and what is detached from it according to `d`."""
        d, pending = d or self.d, q["to_run"] + q["waiting"] + q["found"]
        start, is_prepared = d.out.base + q["position"], q["is_prepared"] != 0

        def groups(r):
            is_padded = lambda it, count: And([a == b for a, b in zip(d.ends_of(q, it, count), d.ends_of(q, it, 8))])
            ready = lambda it, count, at: d.is_prepared(q, it, at) | {"padded": is_padded(it, count)}
            waiting_start = start + wide(d.ends_of(q, r, q["to_run"])[1])
            return (
                implied(q["to_run"] != 0, ready(r, q["to_run"], start), "to run")
                | implied(And(is_prepared, q["waiting"] != 0), ready(1 - r, q["waiting"], waiting_start), "waiting")
                | implied(Not(is_prepared), d.are_found(q, 1 - r, q["waiting"]), "waiting")
                | d.are_found(q, r, q["found"])
            )

        literals_max = COUNT_MAX * LITERAL_LEN_MAX
        return {
            "counts": And(ULE(q["ran"], q["to_run"]), *(ULE(q[it], d.group) for it in ("to_run", "waiting", "found"))),
            "flag": ULE(q["is_prepared"], 1),
            "left": ULE(q["left"], COUNT_MAX),
            "repeats": Or(pending == 0, d.can_be_repeated(q["repeats"])),
            "position": Or(pending == 0, ULE(q["position"], SIZE_MAX)),
            "literal position": ULE(q["literal_position"], literals_max),
            "literals to come": ULE(q["literal_position"] + (q["left"] + pending) * LITERAL_LEN_MAX, literals_max),
            "unused bits": And(ULT(q["unused_bits"], 256), Or(q["unused_bits"] == 0, q["left"] == 0)),
        } | self.whichever_runs(q, groups)

    def is_sound(self, q):
        """Between calls."""
        d, (tape, detached, detached_len) = copy(self.d), q["addresses"]
        d.out, d.detached = memory.Region("", base=tape), memory.Region("", detached_len, base=detached)
        d.rest_of_gap = d.chosen_rest_of_gap()
        return self.are_staged(q, d) | self.can_read(q)

    def are_buffers(self, b):
        d, (end, before_one, before_two) = self.d, b["out_ends"]
        skipped = d.literals.base - b["literals"]
        return {
            "literals": And(UGE(d.literals.size, d.chunk), b["literals_end"] == skipped + d.literals.size - d.chunk),
            "ends": And(ULE(before_two, before_one), ULE(before_one, end), ULE(end, d.out.size)),
            "one chunk": Or(before_one == 0, ULE(before_one + d.chunk, d.out.size)),
            "two chunks": Or(before_two == 0, ULE(before_two + 2 * d.chunk, d.out.size)),
        }

    def got_to(self, q, ran, b, frontier):
        """The sequence with that index, in one call."""
        d, end = self.d, b["out_ends"][0]

        def positions(r):
            ends = d.ends_of(q, r, ran)
            literal_position, position = q["literal_position"] + wide(ends[0]), q["position"] + wide(ends[1])
            return {
                "no literals are missing": ULE(d.literals.base - b["literals"], literal_position),
                "within": And(ULE(position, end), ULE(end - position, d.constants["REACH_MAX"] // 4)),
                "written": ULE(d.out.base + position, frontier),
            }

        return {"on the tape": ULE(q["position"], end)} | self.whichever_runs(q, positions)

    def is_running(self, q, b, frontier):
        return self.are_staged(q) | self.got_to(q, q["ran"], b, frontier)

    def now(self, s, c, name="self"):
        return Snapshot(s, self.sequences, c[name])

    def by_value(self, c, name, field, values):
        """Cases for a cut, and what it has to forget."""
        at = self.sequences.fields[field][0]
        return lambda s: [self.now(s, c, name)[field] == it for it in values], {f"*{name}": [range(at, at + 8, 8)]}

    # Functions.

    def specify_copies(self):
        d, out, literals, chunk = self.d, self.d.out, self.d.literals, self.d.chunk
        lens = lambda it: (wide(it["literal_len"]), wide(it["literal_len"]) + wide(it["match_len"]))
        written = lambda s, end: {"written": And(ULE(end, s[out]), ULE(s[out], out.end))}

        def copying(s):
            return {"within": ULE(s["done"], s["len"] + chunk)} | written(s, s["to"] + s["done"])

        def filling(s):
            poisons = s.value("*with").poisons
            is_beyond = lambda at: And(ULE(s["stride"], at), UGE(s["to"] + s["done"] + at, s[out]))
            return copying(s) | {"pattern": And([Implies(it, is_beyond(at)) for at, it in enumerate(poisons)])}

        done = lambda s: ~s["done"]
        self.specify(
            Spec(
                "run_special",
                self.function(FILE, "run_special", "sequence: &Sequence"),
                {
                    "sequence": self.sequence,
                    "_2": self.shape(
                        "(&[u8], *mut u8)", {"__0": 8}, fixed={"__0": self.buffers.fixed["detached"], "__1": out.base}
                    ),
                    "literals": self.literals,
                    "out": self.out,
                },
                lambda c: {
                    "literals": literals.holds(c["literals"], lens(c.old["sequence"])[0] + chunk),
                    "room": out.holds(c["out"], lens(c.old["sequence"])[1] + chunk),
                    "the first chunk": ULE(c["out"] + chunk, c.old["out"]),
                },
                lambda c: {"written": Implies(c.is_true, ULE(c["out"] + lens(c.old["sequence"])[1], c.new["out"]))},
                tapes=[out],
                cuts=lambda c: [
                    Loops(
                        "while done < len", lambda s: copying(s) | {"on": ULE(s["0"], s["done"])}, done, within="copy"
                    ),
                    Loops("while done < len", copying, done, within="fill<[u8"),
                    Loops("while done < len", filling, done, within="fill<core"),
                ],
            )
        )

        def doubling(s, c):
            end = c["at"] + lens(c.old["it"])[1]
            return written(s, s["to"]) | {
                "in step": And(s["to"] == s["from"] + s["period"], s["left"] == end - s["to"]),
                "within": And(ULT(s["from"], s["to"]), ULE(s["to"], end)),
            }

        self.specify(
            Spec(
                "run_exactly",
                self.function(FILE, "run_exactly"),
                {"it": self.sequence, "tape": out.base, "literals": self.literals, "at": self.out},
                lambda c: {
                    "literals": literals.holds(c["literals"], lens(c.old["it"])[0]),
                    "room": out.holds(c["at"], lens(c.old["it"])[1]),
                    "history": ULE(c["at"], c.old["out"]),
                },
                lambda c: {"written": Implies(c.is_true, ULE(c["at"] + lens(c.old["it"])[1], c.new["out"]))},
                tapes=[out],
                cuts=lambda c: [Loops("while period < left", lambda s: doubling(s, c), lambda s: s["left"])],
            )
        )

        def can_run(c):
            group, index = c.old["self"], c["index"]
            (literal_start, start), (literal_end, end) = (map(wide, d.ends_of(group, "", index + it)) for it in (0, 1))
            slack = If(d.is_special(group, "", index), chunk, BitVecVal(2 * chunk, 64))
            return d.can_run(group, "", index, c["out"]) | {
                "is wide": c["is_wide"] == wrapped(self.is_wide).term,
                "is distant": Or(c["is_distant"] != 0, d.rest_of_gap == 0),
                "literals": literals.holds(c["literals"] + literal_start, literal_end - literal_start + chunk),
                "room": out.holds(c["out"], end + slack),
                "history": ULE(c["out"] + start, c.old["out"]),
            }

        has_run = lambda c: ULE(c["out"] + wide(d.ends_of(c.old["self"], "", c["index"] + 1)[1]), c.new["out"])
        self.specify(
            Spec(
                "Group::run",
                self.function(FILE, "run", "is_wide"),
                {"self": self.group, "buffers": self.buffers, "literals": self.literals, "out": self.out},
                can_run,
                lambda c: {"written": Implies(c.is_true, has_run(c))},
                tapes=[out],
                cases=[{"index": it} for it in range(d.group)],
                uses=["run_special"],
                options={"dead": ["0 => 0,", "_ => self.ends["]},
            )
        )
        for name, tape in self.tapes_for(out):
            slices = {"literals.0": literals.base, "literals.1": literals.size}
            slices |= dict(zip(["detached.0", "detached.1"], self.buffers.fixed["detached"]))
            self.specify(
                Spec(
                    f"Tape::write/{name}",
                    self.function(FILE, "write"),
                    {"self": tape, "it": self.sequence} | slices,
                    lambda c: is_tape(c.old["self"], c.old["out"], self.vec_fields, c["position"]),
                    lambda c: {"vec": self.vec_is_sound(c.state, c.new["out"])}
                    | {
                        "written": Implies(
                            c.is_true, ULE(out.base + c["position"] + lens(c.old["it"])[1], c.new["out"])
                        )
                    },
                    tapes=[out],
                    uses=["run_special", "run_exactly"],
                    options={"dead": ["vec.set_len" if name == "slice" else "if let Some(vec)"]},
                )
            )

    def specify_reader(self):
        d, reader = self.d, self.reader
        option = Shape(16, 4, {"tag": (0, 4)} | {a: (4 + at, size) for a, (at, size) in self.sequence.fields.items()})
        self.option = option
        self.specify(
            Spec(
                "Reader::new",
                self.function(FILE, "new", "tables: ["),
                {
                    "_0": reader,
                    "tables": Shape(24, 8, {"all": (0, 8, 3)}, fixed={"all": reader.fixed["tables"]}),
                    "_2": self.shape("(&[u8], usize)", {"__0": 8}, fixed={"__0": reader.fixed["src"]}),
                    "_4": Shape(12, 4, {"all": (0, 4, 3)}),
                },
                postcondition=lambda c: self.can_read(c.new["_0"]) | {"set": c.new["_0"].is_set(*reader.fields)},
                uses=["load"],
            )
        )

        def has_read(c):
            old, new, it = c.old["self"], c.new["self"], c.new["_0"]
            is_short = And(ULT(it["literal_len"], LITERAL_LEN_MAX), ULT(it["match_len"], 4 * LITERAL_LEN_MAX))
            is_some = And(it.is_set(*option.fields), is_short, old["left"] != 0)
            return self.can_read(new) | {
                "an option": And(it.is_set("tag"), ULE(it["tag"], 1), Or(it["tag"] == 0, is_some)),
                "one less": new["left"] == old["left"] - wide(it["tag"]),
                "fewer bits": new["bits_left"] <= old["bits_left"],
            }

        self.specify(
            Spec(
                "Reader::next",
                self.function(FILE, "next"),
                {"_0": option, "self": reader},
                lambda c: self.can_read(c.old["self"]),
                has_read,
                {"self": ["repeats", "states", "bits_left", "left"]},
                uses=["load"],
            )
        )

        def has_found(c):
            old, new, sums = c.old["self"], c.new["self"], zip(c.old["group"]["sums"], c.new["group"]["sums"])
            is_new = lambda at: And(c.is_true, c["index"] == d.slots.index(at))
            return d.are_rows(new["rows"]) | {
                "spare": ULT(new["spare"], 8),
                "went back": ULE(old["loaded"] - new["loaded"], If(c.is_true, 7, BitVecVal(0, 64))),
                "sums": And([If(is_new(at), d.is_sum(b), a == b) for at, (a, b) in enumerate(sums)]),
            }

        self.specify(
            Spec(
                "Finder::find",
                self.function(FILE, "find", "first_rows"),
                {
                    "self": self.finder,
                    "first_rows": Shape(24, 8, {"all": (0, 8, 3)}, fixed={"all": self.rows}),
                    "group": self.group,
                },
                lambda c: d.are_rows(c.old["self"]["rows"]) | {"spare": ULT(c.old["self"]["spare"], 8)},
                has_found,
                {"self": ["rows", "spare", "loaded"], "group": ["sums", "bits"]},
                cases=[{"index": it} for it in range(d.group)],
            )
        )

    def specify_stages(self):
        d, out = self.d, self.d.out
        either = [{("self", "running"): it} for it in (0, 1)]

        def run_rest_cuts(c):
            def fitting(s):
                """What is left to the second loop."""
                q, b, ran, end = self.now(s, c), c.old["buffers"], s["ran"], s["end"]
                r = q["running"].as_long()
                literal_end, out_end = (wide(it) for it in d.ends_of(q, r, end))
                fits = lambda chunks: ULE(q["position"] + out_end, b["out_ends"][chunks])
                are_special = And([d.is_special(q, r, it) for it in range(d.group)])
                has_literals = ULE(q["literal_position"] + literal_end, b["literals_end"])
                return running(s) | {
                    "fit": Or(ULE(end, ran), And(has_literals, Or(fits(2), And(are_special, fits(1)))))
                }

            def running(s):
                q = self.now(s, c)
                counts = And(ULE(s["ran"], q["to_run"]), ULE(s["end"], q["to_run"]))
                return {"indices": counts} | self.are_staged(q) | self.got_to(q, s["ran"], c.old["buffers"], s[out])

            by_index, to_go = lambda s: [s["ran"] == it for it in range(d.group + 1)], lambda s: ~s["ran"]
            return [
                Loops("while end > ran", lambda s: {"end": ULE(s["end"], c.old["self"]["to_run"])}, lambda s: s["end"]),
                Loops("while ran < end", fitting, to_go, by_index, {"ran": 8}),
                Loops("while (end..self.to_run)", running, to_go, by_index, {"ran": 8}),
            ]

        self.specify(
            Spec(
                "run_rest",
                self.function(FILE, "run_rest"),
                {"self": self.anywhere, "buffers": self.buffers},
                lambda c: self.are_buffers(c.old["buffers"])
                | self.is_running(c.old["self"], c.old["buffers"], c.old["out"]),
                lambda c: self.is_running(c.new["self"], c.old["buffers"], c.new["out"])
                | {"through": c.is_true == (c.new["self"]["ran"] == c.new["self"]["to_run"])},
                {"self": ["ran", "match_starts0", "match_starts1"]},
                [out],
                either,
                run_rest_cuts,
                ["Group::run", "run_exactly"],
            )
        )

        def weight(q):
            return 3 * (q["left"] + q["found"]) + 2 * q["waiting"] + q["to_run"]

        def run_with_cuts(c, name):
            now = lambda s: self.now(s, c, name)
            finder = lambda s: Snapshot(s, self.finder, s.address_of("run_with.finder"))

            def staged(s):
                q = now(s)
                can_repeat = Or(s["can_find"] == 0, d.can_be_repeated(q["repeats"]))
                return (
                    self.is_running(q, c.old["buffers"], s[out])
                    | self.can_find(finder(s), q)
                    | {"can find": can_repeat}
                )

            def finding(s):
                q, found = now(s), s["found"]
                left = q["left"] - (found - q["found"])
                counts = And(ULE(q["found"], found), ULE(found, d.group), ULE(left, q["left"]))
                return (
                    {"counts": counts}
                    | d.are_found(q, q["running"].as_long(), found)
                    | self.can_find(finder(s), q, left)
                )

            def no_heavier(s):
                return staged(s) | {"weight": weight(now(s)) == s["weight"]}

            def prepared(s):
                return no_heavier(s) | {"prepared": Or(now(s)["is_prepared"] != 0, now(s)["waiting"] == 0)}

            weighed = lambda s: weight(now(s))
            running, waiting = self.by_value(c, name, "running", [0, 1]), self.by_value(c, name, "waiting", range(1, 9))
            return [
                Loops(
                    "if can_find {", staged, weighed, *running, note=lambda s: {"weight": weighed(s)}, keeps_cases=True
                ),
                Loops("while found < end", finding, lambda s: ~s["found"]),
                Cut("if !self.is_prepared && self.waiting != 0", no_heavier),
                Cut("self.prepare_with(&prepare)", no_heavier, None, *waiting),
                Cut("if !self.run_rest(buffers)", prepared),
                Cut("let position = self.position;"),
            ]

        def specify_run(name, function, parameter, more=lambda c: {}, **options):
            self.specify(
                Spec(
                    name,
                    function,
                    {parameter: self.sequences, "buffers": self.buffers},
                    lambda c: self.are_buffers(c.old["buffers"])
                    | self.is_running(c.old[parameter], c.old["buffers"], c.old["out"])
                    | self.can_read(c.old[parameter])
                    | {"settled": self.are_settled()}
                    | more(c),
                    lambda c: self.is_running(c.new[parameter], c.old["buffers"], c.new["out"])
                    | self.can_read(c.new[parameter]),
                    {parameter: [it for it in self.changeable if it != "addresses"]},
                    [out],
                    **options,
                )
            )

        stages = ["load", "Finder::find", "run_rest"]
        cuts = lambda c: run_with_cuts(c, "sequences")
        if self.arch == "arm64":
            return specify_run(
                "kernel::run", self.function(d.FILE, "run"), "sequences", cuts=cuts, uses=stages + self.assembly
            )
        flags = self.is_wide, self.is_far, d.rest_of_gap == 0
        variants = lambda s: [And(it) for it in product(*((Not(flag), flag) for flag in flags))]
        lanes = lambda q, r: {"short": And([d.can_run(q, r, i, out.base)["is short"] for i in range(d.group)])}
        are_short = lambda q: self.whichever_runs(q, partial(lanes, q))
        specify_run(
            "with_avx2",
            self.function(d.FILE, "with_avx2"),
            "sequences",
            cuts=lambda c: [
                *run_with_cuts(c, "sequences"),
                Cut("unsafe { overlap(sequences", cases=variants, within="{closure", shares_names=True),
                Cut("self.reader.left -= self.found", lambda s: are_short(self.now(s, c, "sequences"))),
            ],
            uses=stages + self.assembly,
        )
        self.specify_portable_stages(weight)
        cuts, stages = lambda c: run_with_cuts(c, "self"), stages + ["Group::prepare", "Sequences::overlap"]
        is_whole = lambda c: {"the gap is whole": d.rest_of_gap == 0}
        specify_run("run_portably", self.function(FILE, "run_portably"), "self", is_whole, cuts=cuts, uses=stages)
        specify_run("kernel::run", self.function(d.FILE, "run"), "sequences", uses=["with_avx2", "run_portably"])

    def specify_portable_stages(self, weight):
        d, out = self.d, self.d.out
        self.specify(
            Spec(
                "Group::prepare",
                self.function(FILE, "prepare", "repeats: "),
                {"self": self.group, "repeats": Shape(32, 4, {"all": (0, 4, 8)})},
                lambda c: d.are_found(c.old["self"], "")
                | {"repeats": d.can_be_repeated(c.old["repeats"]["all"])}
                | {"span": wide(c["span"]) == d.span, "position": ULE(c["position"], out.size + 0xFFFF)},
                lambda c: d.is_prepared(c.new["self"], "", out.base + c["position"])
                | {"repeats": d.can_be_repeated(c.new["repeats"]["all"])},
                {"self": ["ends", "match_starts", "sources", "offsets"], "repeats": ["all"]},
                cuts=self.prepare_cuts,
            )
        )

        def overlapping(q, finder, c, frontier):
            old = c.old["self"]
            return (
                self.is_running(q, c.old["buffers"], frontier)
                | self.can_find(finder, q)
                | {"at the start": And(q["ran"] == 0, q["found"] == 0, q["is_prepared"] == 0)}
                | {"groups": And(q["to_run"] != 0, q["waiting"] == d.group)}
                | {"no bits are unused": q["unused_bits"] == 0}
                | {"moved": If(q["position"] == old["position"], q["to_run"] == old["to_run"], q["to_run"] == d.group)}
                | {"forward": ULE(old["position"], q["position"]), "weight": ULE(weight(q), weight(old))}
            )

        def has_overlapped(c):
            """Once the caller has adjusted the counts."""
            q, old = copy(c.new["self"]), c.old["self"]
            adjusted = {"left": q["left"] - q["found"], "ran": If(ULT(q["ran"], q["to_run"]), q["ran"], q["to_run"])}
            q.values = q.values | {name: [Value.of(it)] for name, it in adjusted.items()}
            return (
                self.is_running(q, c.old["buffers"], c.new["out"])
                | self.can_find(c.new["finder"], q)
                | {"moved": Or(q["position"] == old["position"], q["to_run"] == d.group)}
                | {"not idle": q["waiting"] != 0, "weight": ULE(weight(q), weight(old))}
            )

        def cuts(c):
            invariant = lambda s: overlapping(self.now(s, c), Snapshot(s, self.finder, c["finder"]), c, s[out])
            running = self.by_value(c, "self", "running", [0, 1])
            return [Loops("while self.reader.left >= GROUP", invariant, lambda s: self.now(s, c)["left"], *running)]

        self.specify(
            Spec(
                "Sequences::overlap",
                self.function(FILE, "overlap"),
                {"self": self.anywhere, "buffers": self.buffers, "finder": self.finder},
                lambda c: self.are_buffers(c.old["buffers"])
                | overlapping(c.old["self"], c.old["finder"], c, c.old["out"])
                | {"the gap is whole": d.rest_of_gap == 0},
                has_overlapped,
                {
                    "self": [it for it in self.changeable if it not in ("addresses", "states", "bits_left")],
                    "finder": list(self.finder.fields),
                },
                [out],
                cuts=cuts,
                uses=["Finder::find", "Group::run", "Group::prepare"],
                options={"dead": ["0 => 0,"]},
            )
        )

    def prepare_cuts(self, c):
        d, group = self.d, lambda s: Snapshot(s, self.group, c["self"])
        lens = lambda s: (s.lanes("literal_lens", 4), s.lanes("match_lens", 4))
        second_half = {"*self": [range(self.group.fields["ends"][0], self.group.size, 4)]}

        def numbers(s):
            ends = And([end == a | a + b << 16 for end, a, b in zip(group(s)["ends"], *lens(s))])
            return d.are_lengths(*lens(s)) | {"ends": ends, "values": d.can_be_repeated(group(s)["offsets"])}

        def sums(s):
            return d.add_up(group(s)["ends"], *lens(s)) | {
                "offsets": d.can_be_repeated(group(s)["offsets"] + s.lanes("last", 4))
            }

        return [
            Cut("let (mut ends, mut last)", numbers, forget={"literal_lens": 4, "match_lens": 4} | second_half),
            Cut("*repeats = last", sums, forget={"last": 4} | second_half),
        ]

    def specify_interface(self):
        d, out, sequences = self.d, self.d.out, self.anywhere
        is_set = lambda it: {"set": it.is_set(*it.shape.fields)}
        either = [{("self", "running"): it} for it in (0, 1)]
        for name, parameters, precondition, postcondition in [
            ("new", {"reader": self.reader, "_0": sequences}, self.can_read, self.is_sound),
            ("into_reader", {"self": sequences, "_0": self.reader}, self.is_sound, self.can_read),
        ]:
            self.specify(
                Spec(
                    f"Sequences::{name}",
                    self.function(FILE, name, "Reader<'a>"),
                    parameters,
                    lambda c, holds=precondition, it=next(iter(parameters)): holds(c.old[it]),
                    lambda c, holds=postcondition: holds(c.new["_0"]) | is_set(c.new["_0"]),
                    {"self": self.changeable},
                )
            )
        for name, position_max, panics in [("on a tape", SIZE_MAX, []), ("anywhere", -1, ["self.position += "])]:
            self.specify(
                Spec(
                    f"Sequences::take/{name}",
                    self.function(FILE, "take"),
                    {"_0": self.option, "self": sequences},
                    lambda c, most=position_max: self.is_sound(c.old["self"])
                    | {"where": ULE(c.old["self"]["position"], most)},
                    lambda c: self.is_sound(c.new["self"])
                    | {
                        "set": And(
                            c.new["_0"].is_set("tag"), Or(c.new["_0"]["tag"] == 0, *is_set(c.new["_0"]).values())
                        )
                    },
                    {"self": self.changeable},
                    cases=either,
                    uses=["Reader::next"],
                    options={"panics": panics},
                )
            )
        tables = self.borrowed["MATCH_LENGTH"].region.anchor
        function = self.function("sequences/tables.rs", "usual_match_len")
        summing = fold(lambda s: {"sum": ULE(wide(s["acc"]), s["i"] << 13)})
        dead = {"dead": ["OFFSET => ", "LITERAL_LENGTH => "]}
        self.specify(
            Spec("Tables::usual_match_len", function, {"self": tables}, cuts=lambda c: [summing], options=dead)
        )
        self.means("sequences.base", d.sequences.base)
        position = lambda q: q["position"] + wide(
            If(q["running"] == 0, *(d.ends_of(q, r, q["ran"])[1] for r in (0, 1)))
        )

        def has_written(c):
            old, new = position(c.old["self"]), position(c.new["self"])
            return Or(new == old, And(ULE(new, out.size), ULE(out.base + new, c.new["out"])))

        literals = self.shape("(&[u8], usize)", {"__0": 8}, fixed={"__0": [d.literals.base, d.literals.size]})
        for name, tape in self.tapes_for(out):
            self.specify(
                Spec(
                    f"Sequences::run/{name}",
                    self.function(FILE, "run", "&mut self"),
                    {"self": self.sequences, "_2": literals, "tape": tape}
                    | dict(zip(["detached.0", "detached.1"], self.buffers.fixed["detached"])),
                    lambda c: self.is_sound(c.old["self"])
                    | is_tape(c.old["tape"], c.old["out"], self.vec_fields, position(c.old["self"])),
                    lambda c: self.is_sound(c.new["self"])
                    | {"vec": self.vec_is_sound(c.state, c.new["out"]), "written": has_written(c)},
                    {"self": self.changeable},
                    [out],
                    either,
                    lambda c: [
                        Cut("tape.start.expose_provenance()"),
                        Cut("tape.extend_to(", cases=self.by_value(c, "self", "running", [0, 1])[0]),
                    ],
                    uses=["kernel::run"],
                    options={"dead": ["vec.set_len" if name == "slice" else "if let Some(vec)"]},
                )
            )


def functions():
    return for_all_processors(Sequences)
