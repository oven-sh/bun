"""`src/highway/unzstd/sequences/tables.rs`"""

from z3 import And, BitVec, BitVecVal, If, Implies, LShR, Not, Or, UGE, ULE, ULT

from prover import memory
from prover.ir.engine import Loops
from prover.ir.memory import Cells, ForAll, Region
from prover.ir.modular import Place, Record, Shape, Snapshot, Spec, array
from prover.ir.semantics import undefined
from prover.values import Value, formula

from .zstd_rust import ZstdWorld, for_all_processors
from .zstd_rust_sequences import data
from .zstd_sequences import KINDS, bits, wide

FILE = "sequences/tables.rs"


class Tables(ZstdWorld):
    def __init__(self, arch, kinds, is_new=False):
        """Only the rows of these kinds may be written."""
        super().__init__(arch)
        self.d, self.kinds = data(arch), kinds
        c, self.tables = self.d.constants, self.shape("tables::Tables", {"logs": 4, "addresses": 2})
        start, size = self.tables.fields.pop("rows")
        extent = lambda kind: (start + 8 * c[f"FIRST_ROW[{kind}]"], 8 << c[f"LOG_MAX[{kind}]"])
        self.rows = {it: Cells(*extent(it), 8, False, it in kinds, it) for it in sorted(KINDS, key=extent)}
        rest = undefined(self.tables.size)
        for name in () if is_new else self.tables.fields:
            for at, cell in self.tables.cells(name):
                rest.bytes[at : at + cell] = Value.of(BitVec(f"{name}+{at}", 8 * cell)).bytes
        rest = Record(start + size, self.tables, rest[start + size :], True)
        self.anchor = self.add(Region("tables", *self.rows.values(), rest, align=self.tables.align)).region.anchor
        self.codes = self.shape("tables::Codes", {"rows": 8})

    def is_ranked(self, kind, row):
        """A code, with anything in place of the next row."""
        code = row & ~(0xFFFF << self.d.constants["NEXT_SHIFT"])
        return self.d.is_finished_row(kind, code, BitVecVal(0, 16), BitVecVal(0, 32))

    def are_codes(self, kind, rows):
        return {"codes": And([And(self.is_ranked(kind, it), self.rank(it) == 0) for it in rows])}

    def rank(self, row):
        return wide(bits(row, self.d.constants["NEXT_SHIFT"], 16))

    def all_rows(self, s, kind, holds, applies=lambda at: True):
        index, now, rows = self.d.constants[kind], Snapshot(s, self.tables, self.anchor), self.rows[kind]

        def is_set(at):
            row, at = rows.read(s, at), wide(at)
            is_finished = self.d.is_finished_row(kind, row.term, now["addresses"][index], now["logs"][index])
            is_used = And(ULT(at, 8 << wide(now["logs"][index])), applies(at))
            return Implies(is_used, And(Not(formula(row.poison)), holds(at, row.term, is_finished)))

        return ForAll(rows, is_set)

    def are_flags(self, s):
        now = Snapshot(s, self.tables, self.anchor)
        return {"flags": And(ULE(now["has_long_matches"], 1), ULE(now["has_far_matches"], 1))}

    def are_sound(self, s):
        """If those of the other kinds were."""
        now, facts = Snapshot(s, self.tables, self.anchor), self.are_flags(s)
        for kind in KINDS:
            index = self.d.constants[kind]
            if kind in self.kinds:
                facts[f"{kind} has a size"] = ULE(now["logs"][index], self.d.constants[f"LOG_MAX[{kind}]"])
                facts[f"{kind} has rows"] = self.all_rows(s, kind, lambda at, row, is_finished: is_finished)
            for name in ("logs", "addresses") * (kind not in self.kinds):
                at, size = self.tables.cells(name)[index]
                facts[f"{kind} keeps {name}"] = now[name][index] == BitVec(f"{name}+{at}", 8 * size)
        return facts | {"set": now.is_set(*self.tables.fields)}


def setters(arch, kind, array=array):
    w = Tables(arch, [kind])
    w.symbols = w.add(array("symbols", 576))
    first = w.anchor + w.rows[kind].start

    def spreading(s):
        start, left = s.lanes("rest", 8)
        done, size = LShR(start - first, 3), 1 << wide(s["log"])
        is_done = lambda at: Or(ULT(at, 8 * done), UGE(at, 8 * (done + left)))
        return {
            "from both ends": And(start == first + 8 * done, ULE(done, size), ULE(left, size), left + 2 * done == size),
            "upwards": And([And(w.is_ranked(kind, it), ULE(w.rank(it), 1023 + done)) for it in s.lanes("upwards", 8)]),
            "downwards": And(
                [And(w.is_ranked(kind, it), UGE(w.rank(it), 1023 - done)) for it in s.lanes("downwards", 8)]
            ),
            "ranked": w.all_rows(s, kind, lambda at, row, _: w.is_ranked(kind, row), is_done),
        }

    def finishing(s):
        done = s.lanes("for", 8)[0] - first
        holds = lambda at, row, is_finished: If(ULT(at, done), is_finished, w.is_ranked(kind, row))
        return {"within": And(done & 7 == 0, ULE(done, 8 << wide(s["log"]))), "finished": w.all_rows(s, kind, holds)}

    cuts = [
        Loops("while let [first, middle", spreading, lambda s: s.lanes("rest", 8)[1]),
        Loops("for row in unsafe", finishing, lambda s: first - s.lanes("for", 8)[0] - 1),
    ]
    counts = Shape(128, 2, {"all": (0, 2, 64)})
    dead = ["has_long_matches = ", "has_far_matches = ", "counts.iter()", "rows.sum"]
    for name, parameters, cuts in [
        ("fill", {"counts": counts, "_5.0": w.symbols.region.anchor}, cuts),
        ("set_only", {}, []),
    ]:
        w.specify(
            Spec(
                f"Tables::{name}",
                w.function(FILE, name),
                {"self": w.anchor, "codes": w.codes} | parameters,
                lambda c: w.are_codes(kind, c.old["codes"]["rows"]) | w.are_flags(c.state),
                lambda c: w.are_sound(c.state),
                cases=[{("codes", "kind"): w.d.constants[kind]}],
                cuts=lambda c, cuts=cuts: cuts,
                options={"panics": ["assert!(log", ">> log != 0"], "dead": dead},
            )
        )
    return w


def constructors(arch):
    w, bases, extra_bits = Tables(arch, KINDS, True), memory.Hostile("bases", align=4), memory.Hostile("extra_bits")
    w.add(Place(bases)), w.add(Place(extra_bits))
    slices = {"bases.0": bases.base, "bases.1": LShR(bases.size, 2)}
    slices |= {"extra_bits.0": extra_bits.base, "extra_bits.1": extra_bits.size}
    for kind, name in zip(KINDS, ["literal_lengths", "offset_codes", "match_lengths"]):
        loop = Loops(
            "while code <",
            lambda s, kind=kind: w.are_codes(kind, s.lanes("rows", 8)),
            lambda s: ~s["code"],
            forget={"rows": 8},
        )
        w.specify(
            Spec(
                f"Codes::{name}",
                w.function(FILE, name),
                {"_0": w.codes} | slices,
                postcondition=lambda c, kind=kind: w.are_codes(kind, c.new["_0"]["rows"])
                | {"kind": And(c.new["_0"].is_set("kind", "rows"), c.new["_0"]["kind"] == w.d.constants[kind])},
                cuts=lambda c, cuts=[loop] * (kind != "OFFSET"): cuts,
                options={"panics": ["assert!(bits", "bases[code]", "rows[code] = Self::row"]},
            )
        )
    w.specify(
        Spec(
            "Tables::clear",
            w.function(FILE, "clear"),
            {"tables": w.anchor},
            postcondition=lambda c: w.are_sound(c.state),
        )
    )
    w.specify_allocation("Tables::allocate", w.function(FILE, "allocate"), w.tables, w.anchor, w.are_sound)
    return w


def functions():
    yield from for_all_processors(constructors)
    for kind in KINDS:
        yield from for_all_processors(lambda arch: setters(arch, kind))
