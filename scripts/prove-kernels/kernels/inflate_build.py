"""The cuts in `InflateBuild()`."""

from z3 import And, BitVecVal, Implies, LShR, Or, UGE, UGT, ULE, ULT, ZeroExt

from prover.ir.engine import Cut, Loop, Note
from prover.ir.memory import ForAll

ENTRIES, LEVEL_MAX = 1 << 14, 1 << 12


def wide(term):
    return ZeroExt(64 - term.size(), term)


def is_between(low, term, high):
    return And(ULE(low, term), ULE(term, high))


class Building:
    def __init__(self, words, draft, module):
        self.words, self.draft = words, draft
        self.fields = module.layout({"x64": "N_AVX2", "arm64": "N_NEON_WITHOUT_AES"}[module.target] + "::Code<32UL>")[2]

    def cells(self, name, size):
        at, len_ = self.fields[name]
        return range(at + size * (len_ > size), at + len_, size)

    def code(self, s, name):
        """With all codewords longer than 0 bits."""
        bytes_ = s.value(name)
        field = lambda name, size: [bytes_[at : at + size].term for at in self.cells(name, size)]
        counts = [None] + [ZeroExt(16, it) for it in field("counts", 2)]
        return *field("shortest", 4), *field("longest", 4), [BitVecVal(1 << 15, 32)] + field("longer", 4), counts

    def are_complete(self, s):
        facts = {}
        for name, symbols in [("litlens", 288), ("distances", 32)]:
            shortest, longest, longer, counts = self.code(s, name)
            facts |= {
                f"{name} counts": And([ULE(it, symbols) for it in counts[1:]]),
                f"{name} sums": And([longer[it] + (counts[it] << 15 - it) == longer[it - 1] for it in range(1, 16)]),
                f"{name} end": longer[15] == 0,
                f"{name} shortest": is_between(1, shortest, 15),
                f"{name} longest": And(
                    ULE(longest, 15), *(Or(counts[it] == 0, UGE(longest, it)) for it in range(1, 16))
                ),
            }
        return facts

    def have_room(self, s):
        facts = {}
        for name in ("litlens", "distances"):
            _, longest, longer, counts = self.code(s, name)
            for it in range(14, 0, -1):
                facts[f"{name} {it} do not overflow"] = ULE(longer[it], 288 << 15 - it)
                facts[f"{name} {it} are there"] = Or(longer[it] == 0, UGT(longest, it))
                facts[f"{name} {it} are no longer"] = LShR(longer[it], 15 - longest) << 15 - longest == longer[it]
            for it in range(1, 16):
                facts[f"{name} {it} shrink"] = And(ULE(longer[it], longer[it - 1]), ULE(longer[it], 1 << 15))
                facts[f"{name} {it} take whole slots"] = longer[it] & (1 << 15 - it) - 1 == 0
                facts[f"{name} {it} fit"] = ULE(counts[it], 1 << it)
        return facts

    def fits(self, s, pointer, words):
        """With a number of words that is not large."""
        offset = s.offset(pointer, self.draft)
        return And(offset & 3 == 0, ULE(offset, self.draft.stop - 4 * words))

    def counts_up(self, name, limit):
        return lambda s: {name: And(s[name] & self.words - 1 == 0, ULT(s[name], limit(s) + self.words))}

    def doubling(self, s):
        from_, to, end = (s.offset(it, self.draft) for it in ("from", "to", "end"))
        return {
            "to": And(to & 3 == 0, ULT(to, end + 32)),
            "from": And(from_ & 3 == 0, ULE(from_, self.draft.stop), 2 * from_ + end - to <= 2 * self.draft.stop - 64),
        }

    def reversing(self, s):
        i, at, turns = s["i"], s["at"], LShR(s["quarter"], self.words.bit_length() - 1)
        return {"i": ULE(i, turns), "at": Or(i == turns, And(at & self.words - 1 == 0, ULT(at, s["quarter"])))}

    def offsets(self, s):
        start, len_ = self.draft.index(s.offset("offsets", self.draft)), self.draft.index(4 * s["i"])
        holds = lambda at: Implies(ULT(at - start, len_), ULE(self.draft.read(s, at).term, self.draft.stop // 4 - 4))
        return self.counts_up("i", lambda s: 1 << wide(s["first_bits"]))(s) | {"offsets": ForAll(self.draft, holds)}

    def publishing(self, s):
        size, start = 1 << wide(s["bits"]), s["start"]
        return {
            "bits": is_between(5, s["bits"], 11),
            "levels": self.fits(s, "levels", 2 * size),
            "start": And(start & 31 == 0, ULE(start, ENTRIES - size)),
            "links": And(ULT(s["after_length"], ENTRIES), ULT(s["after_link"], ENTRIES)),
        }

    def cuts(self):
        code = [self.cells(*it) for it in [("shortest", 4), ("longest", 4), ("longer", 4), ("counts", 2)]]
        up = lambda name: lambda s: ~s[name]
        repeat = lambda s: {"len": ULE(s["len"], LEVEL_MAX), "to": self.fits(s, "to", s["len"] + 8)}
        append = lambda s: {"count": ULE(s["count"], 288), "to": self.fits(s, "to", s["count"] + 16)}
        appending = lambda s: {
            "done": And(s["done"] & 15 == 0, ULT(s["done"], 288), Or(s["done"] == 0, ULT(s["done"], s["count"])))
        }
        root = lambda s: {"root_bits": is_between(9, s["root_bits"], 12)}
        return [
            Cut(
                "constexpr uint32_t kLeftBits",
                self.are_complete,
                forget={"litlens": code, "distances": code},
                lemmas=self.have_room,
            ),
            Cut("while (root_bits <= kRootBits &&", root, forget={"root_bits": 4}),
            Cut("for (size_t i = 0; i < len; i += kWords)", repeat, forget={"to": 8, "len": 8}),
            Loop("for (size_t i = 0; i < len; i += kWords)", self.counts_up("i", lambda s: s["len"]), up("i")),
            Note("size_t done = 0;", lemmas=append),
            Loop("for (size_t i = done; i < done + 16;", appending, up("done")),
            Loop(
                "for (uint32_t bits = first;",
                lambda s: {"bits": is_between(s["first"], s["bits"], s["last"] + 1)},
                up("bits"),
            ),
            Cut("const auto twice =", repeat, forget={"to": 8}),
            Loop("for (const uint32_t* end = to + len;", self.doubling, lambda s: ~s.offset("to", self.draft)),
            Cut(
                "const Linker linker { entries, start,",
                self.publishing,
                forget={"bits": 4, "start": 8, "after_length": 2, "after_link": 2},
            ),
            Loop("for (size_t i = 0; i < quarter / kWords;)", self.reversing, up("i")),
            Loop("i < 2u << literal_left;", self.counts_up("i", lambda s: 1024), up("i")),
            Loop("bits <= length_left;", lambda s: {"bits": ULE(s["bits"], 10)}, up("bits")),
            Loop("i < 1 << bits;", self.counts_up("i", lambda s: 512), up("i")),
            Loop("i < 1 << first_bits;", self.offsets, up("i")),
        ]
