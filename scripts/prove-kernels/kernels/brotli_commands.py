"""The code of `brotli_enter.py` does what `brotli_rfc.py` says, if the tables are those for some prefix codes."""

import re
from dataclasses import replace

import z3
from z3 import And, BitVec, BitVecSort, BitVecVal, Extract, If, Implies, LShR, Not, Or, ULE, ULT

from prover.contents import Fixed, Output, Stream
from prover.engine import Cut, NoProof
from prover.values import Value, concat

from . import brotli_enter
from . import brotli_rfc as rfc
from .brotli_machine import ascending, byte, wide

# What the specification does next.
COMMAND, LITERALS, REFERENCE, COPY, WORD = range(5)
RECENT = [f"recent{it}" for it in range(4)]
GHOSTS = "phase at end insert copy symbol distance code literals commands distances".split() + RECENT


def number(it):
    return BitVecVal(it, 64) if isinstance(it, int) else it


def packed(*fields):
    """Of `(value, bytes)`, the lowest first."""
    return concat([Extract(8 * size - 1, 0, number(it)) for it, size in fields])


# Whether an entry is a link, where to, and for how many bits.
LINKS = {
    "commands": lambda it: (byte(it, 0) == 0x80, wide(concat([byte(it, 2), Extract(47, 32, it)])), wide(byte(it, 1))),
    "distances": lambda it: (byte(it, 0) == 0x80, LShR(it, 32), wide(byte(it, 2))),
    "trees": lambda it: (it & 16 != 0, wide(LShR(it, 6)), wide(it & 15)),
}


def follow(table, in_root, root_bits, bits, length):
    """Whether it is a link, the index behind the root to which it leads, and what holds for all trees."""
    is_link, start, more = LINKS[table](in_root)
    index, is_plain = start + rfc.field(bits, root_bits, more), table != "commands" or byte(in_root, 3) == 0
    fits = And(root_bits + more <= 15, ULT(index, 512 if table == "trees" else 1 << 24), is_plain)
    return is_link, index, If(is_link, fits, length <= root_bits)


def is_literal(entry, symbol, length):
    is_usual = And(wide(byte(entry, 0)) == length + 0x80, length <= 8)
    return And(wide(byte(entry, 1)) == symbol, Or(wide(byte(entry, 0)) == length, is_usual))


class Codes:
    """What entries stand for."""

    def command_entry(self, symbol, length):
        (insert, copy), few = rfc.length_codes(symbol), self.constants["MIN_ROOM"]
        insert_end, copy_bits, min_copy = (
            length + rfc.at(rfc.INSERT_BITS, insert),
            rfc.at(rfc.COPY_BITS, copy),
            rfc.at(rfc.COPY_STARTS, copy),
        )
        context = rfc.If(rfc.has_distance(symbol), rfc.distance_context(min_copy), 4)
        handler = rfc.If(
            rfc.And(insert < few, copy_bits <= 5), insert + rfc.If(rfc.has_distance(symbol), 0, few), 2 * few
        )
        start = [(insert_end + copy_bits, 1), (insert_end, 1), (insert, 1), (8 * context, 1)]
        return packed(*start, (min_copy - 2, 2), (rfc.at(self.handlers, handler), 2))

    def distance_entry(self, symbol, length, postfix_bits, direct):
        total = length + rfc.distance_bits(symbol, postfix_bits, direct) + rfc.If(symbol == 0, 0x40, 0)
        base = rfc.If(symbol < 16, 3 - rfc.at(rfc.AGES, symbol & 15), 4)
        return packed((total, 1), (base, 1), (length, 2), (rfc.distance(symbol, 0, postfix_bits, direct, [0] * 4), 4))

    def is_allowed(self, symbol, postfix_bits, direct):
        bits = rfc.distance_bits(symbol, postfix_bits, direct)
        return rfc.And(
            bits <= 30, rfc.distance(symbol, (1 << bits) - 1, postfix_bits, direct, [0] * 4) <= rfc.MAX_DISTANCE
        )

    def kind_of(self, transform):
        skipped, omitted, characters = (self.of_transform(transform, it) for it in ("skipped", "omitted", "uppercased"))
        other = If(skipped != 0, rfc.UPPERCASE_ALL + skipped, omitted)
        kind = If(characters == 0, other, If(characters == 1, number(rfc.UPPERCASE_FIRST), rfc.UPPERCASE_ALL))
        is_usual = [a == b for a, b in zip(rfc.effects(kind), (skipped, omitted, characters))]
        return kind, And(kind <= rfc.OMIT_FIRST_9, *is_usual)

    def of_transform(self, transform, name, index=0):
        return wide(byte(transform, self.constants[f"Transform.{name}"] + index))


class Exact(Codes):
    def __init__(self, image):
        super().__init__(image)
        self.postfix_bits, self.direct = wide(BitVec("postfix_bits", 2)), wide(BitVec("direct", 7))
        for it in [self.commands, self.distances, self.trees, self.context_parts, self.literal_trees, self.transforms]:
            it.at = z3.Function(f"{it.name}.at", BitVecSort(64), BitVecSort(8 * it.row_size))
            it.row = lambda _, address, it=it: it.at(address)
        is_transform = self.transforms.invariant
        self.transforms.invariant = lambda it, at: And(is_transform(it, at), self.kind_of(it)[1])
        for table, rows in {
            self.inserts: [bits << 16 | start for bits, start in zip(rfc.INSERT_BITS, rfc.INSERT_STARTS)],
            self.word_lengths: [start << 8 | bits for bits, start in zip(rfc.INDEX_BITS, rfc.WORD_STARTS)],
            self.patterns: [
                int.from_bytes(bytes(at % it if it else 0 for at in range(32)), "little") for it in range(16)
            ],
            self.pattern_steps: [32 - 32 % it if it else 0 for it in range(16)],
        }.items():
            rows = [BitVecVal(it, 8 * table.row_size) for it in rows + [0] * (-len(rows) % 16)]
            index = lambda at, table=table: LShR(at - table.base, table.row_size.bit_length() - 1)
            table.row = lambda _, at, rows=rows, index=index: z3.simplify(rfc.at(rows, index(at)))
        # By the tree and the next bits.
        self.code = {
            it: z3.Function(it, BitVecSort(64), BitVecSort(15), BitVecSort(bits))
            for it, bits in [("symbol", 10), ("length", 4)]
        }

    def buffers(self):
        dictionary = Fixed("dictionary", is_lazy=True)
        return Stream("input"), dictionary, Fixed("words"), Output("window", [dictionary], self.on_store)

    # Prefix codes

    def decoded(self, tree, bits):
        return [wide(it(tree, Extract(14, 0, bits))) for it in self.code.values()]

    def look_up(self, table, tree, root_bits, bits):
        """The addresses of the first entry and the last, and what holds for all trees."""
        root = tree + table.row_size * rfc.field(bits, 0, root_bits)
        is_link, index, fits = follow(table.name, table.at(root), root_bits, bits, self.decoded(tree, bits)[1])
        last = If(is_link, tree + table.row_size * ((1 << root_bits) + index), root)
        return root, last, And(fits, table is self.trees or Implies(is_link, ULT(last, table.end)))

    def command(self, bits):
        tree = self.was("command_tree")
        root, last, fits = self.look_up(self.commands, tree, wide(self.was("command_bits")), bits)
        symbol, length = self.decoded(tree, bits)
        return root, last, And(fits, symbol < 704, self.commands.at(last) == self.command_entry(symbol, length))

    def literal(self, tree, bits):
        root, last, fits = self.look_up(self.trees, tree, wide(self.was("literal_bits")), bits)
        entry = self.trees.at(last)
        has_parts = And(byte(entry, 3) == self.part(0, byte(entry, 1)), byte(entry, 2) == self.part(1, byte(entry, 1)))
        return (
            root,
            last,
            And(fits, is_literal(entry, *self.decoded(tree, bits)), Implies(self.was("variant") & 1 == 1, has_parts)),
        )

    def coded_distance(self, tree, bits):
        root, last, fits = self.look_up(self.distances, tree, number(8), bits)
        (symbol, length), parameters = self.decoded(tree, bits), (self.postfix_bits, self.direct)
        is_entry = self.distances.at(last) == self.distance_entry(symbol, length, *parameters)
        return root, last, And(fits, is_entry, self.is_allowed(symbol, *parameters))

    def part(self, age, it):
        return self.context_parts.at(self.context_parts.base + 256 * age + wide(it))

    def tree_for_literal(self, at, contexts):
        sum_ = sum(wide(self.part(age, self.window.byte(at - 1 - age))) for age in (0, 1)) if contexts else 0
        return self.literal_trees.at(self.literal_trees.base + 8 * sum_)

    def tree_for_distance(self, g):
        return rfc.at(self.was("distance_trees")[:4], rfc.distance_context(g["copy"]))

    # The specification, which is run along with the code

    def ghosts(self, s):
        return {name: it.term for name, it in s.ghosts.items()}

    def phase(self, s):
        if not z3.is_bv_value(phase := s.ghosts["phase"].term):
            raise NoProof("the phase is lost")
        return phase.as_long()

    def update(self, s, **values):
        s.ghosts |= {name: Value.of(number(it)) for name, it in values.items()}

    def read_command(self, s):
        if self.phase(s) == COMMAND:
            g = self.ghosts(s)
            symbol, length = self.decoded(self.was("command_tree"), g["bits"])
            insert, copy, used = rfc.lengths(symbol, g["bits"], length)
            s.require("the blocks go on", ULT(4 * g["commands"], self.was("history_end") - self.was("last_distance")))
            self.input.skip(s, used)
            self.update(s, phase=LITERALS, insert=insert, copy=copy, symbol=symbol, commands=g["commands"] + 1)

    def read_literal(self, s):
        g, contexts = self.ghosts(s), brotli_enter.VARIANTS[s.node.name[:2]]
        tree = self.tree_for_literal(g["at"], contexts)
        symbol, length = self.decoded(tree, g["bits"])
        s.require("a literal is due", And(g["phase"] == LITERALS, g["insert"] != 0, g["literals"] != 0))
        s.assume(And(self.literal(tree, g["bits"])[2], wide(self.window.byte(g["at"])) == symbol))
        self.input.skip(s, length)
        self.update(s, at=g["at"] + 1, insert=g["insert"] - 1, literals=g["literals"] - 1)

    def read_distance(self, s):
        if self.phase(s) == LITERALS:
            g, parameters = self.ghosts(s), (self.postfix_bits, self.direct)
            is_coded = rfc.has_distance(g["symbol"])
            code, length = (If(is_coded, it, 0) for it in self.decoded(self.tree_for_distance(g), g["bits"]))
            bits = rfc.distance_bits(code, *parameters)
            distance = rfc.distance(code, rfc.field(g["bits"], length, bits), *parameters, [g[it] for it in RECENT])
            s.require("a distance is due", And(g["insert"] == 0, self.was("value") == 0))
            self.input.skip(s, length + bits)
            self.update(
                s, phase=REFERENCE, distance=distance, code=code, distances=g["distances"] + rfc.If(is_coded, 1, 0)
            )

    def beyond(self, g):
        """The window."""
        position, limit = g["at"] - self.was("origin"), self.was("max_backward_distance")
        return g["distance"] - If(ULT(position, limit), position, limit)

    def is_copy(self, g):
        is_in_dictionary = And(self.beyond(g) <= self.was("dictionary_len"), g["copy"] <= self.beyond(g))
        return And(g["distance"] > 0, Or(self.beyond(g) <= 0, is_in_dictionary))

    def word(self, g):
        id_ = self.beyond(g) - self.was("dictionary_len") - 1
        start, index, exists = rfc.word(g["copy"], id_)
        row = self.transforms.base + self.transforms.row_size * index
        return self.words.base + start, row, And(id_ >= 0, g["distance"] <= rfc.MAX_DISTANCE, exists)

    def transformed(self, g):
        it, text = self.transforms.at(g["transform"]), [wide(self.words.byte(g["word"] + at)) for at in range(32)]
        affix = lambda name: (
            [self.of_transform(it, name, at) for at in range(8)],
            self.of_transform(it, name + "_length"),
        )
        return rfc.transformed(text, g["copy"], self.kind_of(it)[0], *affix("prefix"), *affix("suffix"))

    def begin_copy(self, s):
        g = self.ghosts(s)
        s.require("a reference is due", g["phase"] == REFERENCE)
        self.update(s, phase=COPY, end=g["at"] + g["copy"])

    def begin_word(self, s):
        g = self.ghosts(s)
        word, transform, exists = self.word(g)
        s.require("a word is due", And(g["phase"] == REFERENCE, exists))
        self.update(s, phase=WORD, word=word, transform=transform)

    def ought_to_be(self, s, address):
        g, out = self.ghosts(s), self.window.byte
        offset = address - g["at"]
        if self.phase(s) == WORD:
            length, at = self.transformed(g)
            return Implies(ULT(offset, length), wide(out(address)) == at(offset))
        from_dictionary = self.dictionary.byte(self.was("dictionary_end") - self.beyond(g) + offset)
        source = If(self.beyond(g) <= 0, out(address - g["distance"]), from_dictionary)
        return Implies(And(self.is_copy(g), ULT(offset, g["copy"])), out(address) == source)

    def on_store(self, s, address, size):
        if size == 1:
            return self.read_literal(s)
        if self.phase(s) < COPY:
            s.fail("more than a byte is due")
        distance, witness = s.ghosts["distance"].term, self.window.witness
        others = [address + it for it in range(size)] if z3.is_bv_value(distance) else [witness - distance]
        for it in [witness, *others * (self.phase(s) == COPY)]:
            s.assume(self.ought_to_be(s, it))

    def pushed(self, g):
        recent = [g[it] for it in RECENT]
        return [If(g["code"] == 0, a, b) for a, b in zip(recent, [g["distance"], *recent])]

    def finish(self, s):
        g, phase = self.ghosts(s), self.phase(s)
        if phase == COPY:
            s.require("the distance is valid", self.is_copy(g))
            self.update(s, phase=COMMAND, at=g["end"], **dict(zip(RECENT, self.pushed(g))))
        elif phase == WORD:
            self.update(s, phase=COMMAND, at=g["at"] + self.transformed(g)[0])

    def leave(self, s):
        {0: self.finish, 1: self.finish, 2: self.read_command}.get(s[self.exit].as_long(), lambda _: None)(s)

    # How the code is in step with it

    def enter(self, s):
        for name in ("command", "literal"):
            bits = 8 + z3.ZeroExt(30, BitVec(f"{name} root", 2))
            s.set_field(self.machine, f"{name}_bits", bits)
            s.set_field(self.machine, f"{name}_mask", (1 << bits) - 1)
        s.set_field(self.machine, "distance_step", Extract(31, 0, 1 << self.postfix_bits))
        precondition, f, window = super().enter(s), self.was, self.window
        recent = [wide(it) for it in self.history.cells(s)[3::-1]]
        self.update(s, **dict.fromkeys(GHOSTS + ["word", "transform"], 0) | dict(zip(RECENT, recent)))
        self.update(s, at=window.floor, insert=wide(f("value")), literals=wide(f("literals_left")))
        self.update(s, phase=rfc.If(f("value") == 0, COMMAND, LITERALS))
        reach, trees = f("max_backward_distance") + f("dictionary_len"), f("distance_trees")
        return (
            precondition
            | self.has_bits(s, f("bits"), f("bit_count"), f("input"))
            | self.are_recent(s, recent)
            | {
                "command root": ULE(f("command_bits"), 10),
                "all is right so far": And(s[window] == window.floor, window.lap_end == window.base + f("lap")),
                "last bytes": f("last_bytes") == concat([window.byte(window.floor - it) for it in (2, 1)]),
                "reach": ascending(f("max_backward_distance"), reach, rfc.MAX_DISTANCE),
                "near enough": ULE(f("limit") + self.constants["MIN_ROOM"], f("near") + f("max_backward_distance")),
                "words or none": Or(f("transform_count") == 0, ULT(reach, 0x7F00_0000)),
                "one distance tree": Or(f("variant") & 2 != 0, And([it == trees[0] for it in trees[:4]])),
            }
        )

    def has_bits(self, s, bits, count, next_, at_least=None):
        position, known, valid = (s.ghosts[it].term for it in self.input.names)
        return {
            "bits": And(known == bits, position == 8 * (next_ - self.input.base) - (count & 63)),
            "valid": And(
                ascending(count & 63, valid, 64), at_least is None or ascending(at_least, valid, (count & 63) + 8)
            ),
        }

    def are_recent(self, s, distances):
        cells = self.history.cells(s)[3::-1]
        return {
            "recent": And([a == wide(b) for a, b in zip(distances, cells)]),
            "valid distances": Or(self.was("value") != 0, And([ascending(1, it, rfc.MAX_DISTANCE) for it in cells])),
        }

    def has_counted(self, g, left, without, literals, begun=0, undecided=0):
        batch = self.was("history_end") - self.was("last_distance")
        done = And(
            g["commands"] == LShR(batch - left, 2) + begun, g["distances"] == g["commands"] - wide(without) - undecided
        )
        return {"counts": Or(self.was("value") != 0, done), "literals left": g["literals"] == literals}

    def has_written(self, s, below, written=None, spoilt=None):
        written = s[self.output] if written is None else written
        return super().has_written(s, below, written, spoilt) | {"written": s[self.window] == written}

    def postcondition(self, old, s, exit_):
        f, g = lambda name: s.field(self.machine, name), self.ghosts(s)
        context = rfc.If(rfc.has_distance(g["symbol"]), rfc.distance_context(g["copy"]), 4)
        recent, is_pending = [g[it] for it in RECENT], Or(exit_ == 3, exit_ == 4)
        is_remembered = And(exit_ == 4, g["code"] != 0)
        is_between = If(self.was("value") == 0, g["phase"] == COMMAND, And(g["phase"] == LITERALS, g["insert"] == 0))
        return (
            super().postcondition(old, s, exit_)
            | self.has_bits(s, f("bits"), f("bit_count"), f("input"))
            | self.has_counted(
                g, f("history_end") - f("last_distance"), f("without_distance"), wide(f("literals_left"))
            )
            | self.are_recent(s, [If(is_remembered, a, b) for a, b in zip(self.pushed(g), recent)])
            | {
                "position": And(g["at"] == f("output"), s[self.window] == f("output")),
                "exit": ULE(exit_, 4),
                "between commands": Implies(ULE(exit_, 1), is_between),
                "literals to go": Implies(exit_ == 2, And(g["phase"] == LITERALS, g["insert"] == wide(f("value")))),
                "context": Implies(And(exit_ == 2, self.was("value") == 0), wide(byte(f("command"), 3)) == 8 * context),
                "copy to go": Implies(And(ULE(2, exit_), self.was("value") == 0), g["copy"] == wide(f("copy_length"))),
                "distance to go": Implies(
                    is_pending, And(g["phase"] >= REFERENCE, self.has_distance(g, wide(f("value"))))
                ),
                "remembered": And(Implies(is_remembered, self.is_copy(g)), Implies(exit_ == 3, g["code"] != 0)),
            }
        )

    def has_distance(self, g, it):
        return And(it == g["distance"] & 0xFFFF_FFFF, g["distance"] >= -2, g["distance"] <= rfc.MAX_DISTANCE + 3)

    def additions(self, contexts, has_distance_contexts):
        """`(what the specification does on the way there, invariant, instances)` by a pattern for the places."""
        few = self.constants["MIN_ROOM"]

        def common(s, at_least, phase, pending=0, written=None):
            g, is_begun = self.ghosts(s), int(phase != COMMAND)
            without, literals = self.field(s, "without_distance"), wide(self.field(s, "literals_left")) + pending
            return (
                self.has_bits(s, s[self.bits], s[self.count], s[self.next_input], at_least)
                | self.has_counted(g, self.left(s), without, literals, is_begun, int(phase == LITERALS))
                | {
                    "phase": g["phase"] == phase,
                    "position": g["at"] == (s[self.output] if written is None else written),
                }
            )

        def has_tree(s, register=None, chooses=contexts):
            g = self.ghosts(s)
            facts = {"the right tree": s[register or self.tree] == self.tree_for_literal(g["at"], contexts)}
            facts |= self.has_tree(s[register or self.tree])
            choice = self.first_choice + 8 * wide(self.part(1, self.window.byte(g["at"] - 1)))
            return facts | ({"the right choice": s[self.distance] == choice} | self.has_choice(s) if chooses else {})

        def selected(s):
            if not (contexts and self.output_lags):
                return has_tree(s)
            return has_tree(s, chooses=False) | {
                "the last byte": s[self.distance] == wide(self.window.byte(s[self.output] - 1))
            }

        def between(s, is_selected=True):
            facts = common(s, 10, COMMAND) | self.are_recent(s, [s.ghosts[it].term for it in RECENT])
            facts |= {"the right command": self.is_at(s, self.command(s[self.bits])[0])}
            if not has_distance_contexts:
                facts["the only distance tree"] = s[self.distance_tree] == self.was("distance_trees")[0]
            return facts | (selected(s) if is_selected else {})

        def inserting(s, at_least, count, written=None, length=None):
            g = self.ghosts(s)
            is_tree = Implies(rfc.has_distance(g["symbol"]), s[self.distance_tree] == self.tree_for_distance(g))
            has_length = g["copy"] == (s[self.length] if length is None else length)
            return common(s, at_least, LITERALS, count, written) | {
                "insert": g["insert"] == count,
                "what follows": Or(self.was("value") != 0, And(has_length, is_tree)),
            }

        def has_entry(s, selects):
            _, last, is_usual = self.literal(s[self.tree], s[self.bits])
            is_entry = Implies(is_usual, s[self.symbol] == self.trees.at(last))
            return {"the right symbol": And(is_entry, self.has_part(s) if selects else True)}

        def of_few(s, start, at):
            index, at = self.handlers.index(int(start)), int(at)
            selects = contexts and at + 1 < index % few
            return (
                inserting(s, [44, 29, 64, 49, 34][at], index % few - at, s[self.output] + at * self.output_lags)
                | has_tree(s, chooses=selects)
                | has_entry(s, selects)
                | {"kind": rfc.has_distance(s.ghosts["symbol"].term) == (index < few)}
            )

        def has_context(s):
            g = self.ghosts(s)
            context = rfc.If(rfc.has_distance(g["symbol"]), rfc.distance_context(g["copy"]), 4)
            return {"context": Or(self.was("value") != 0, wide(byte(self.command_of(s), 3)) == 8 * context)}

        def counted(s):
            facts = inserting(s, 19, s[self.insert]) | has_context(s)
            return facts | {"literals left": s.ghosts["literals"].term == wide(self.field(s, "literals_left"))}

        rest = lambda s: s[self.end] - s[self.output]
        saved = lambda s: wide(self.field(s, "copy_length"))
        is_usual = lambda s: {"usual": ascending(0x80, s[self.length], 0x88)}
        guessing = lambda s, bits: inserting(s, bits, rest(s), length=saved(s)) | has_tree(s, self.source) | is_usual(s)
        only_tree = lambda s: {} if contexts else has_tree(s)
        coded = lambda s: self.coded_distance(s[self.distance_tree], s[self.bits])

        def guessed(s, at):
            caught_up, behind = s.copy(), int(at) * self.output_lags
            caught_up[self.output], caught_up[self.count] = (
                s[self.output] + behind,
                s[self.count] - behind * s[self.length],
            )
            return guessing(caught_up, 64 - 8 * int(at))

        def before_distance(s, bits, is_coded):
            return (
                inserting(s, bits, 0) | only_tree(s) | {"kind": rfc.has_distance(s.ghosts["symbol"].term) == is_coded}
            )

        def resolved(s):
            total = wide(byte(s[self.end], 0))
            is_entry = And(s[self.end] == self.distances.at(coded(s)[1]), ULT(total, 0x40))
            return before_distance(s, total + 10, True) | {"the right distance": is_entry}

        def referring(s):
            return common(s, 10, REFERENCE) | only_tree(s) | {"copy": s.ghosts["copy"].term == s[self.length]}

        def repeat(s):
            g = self.ghosts(s)
            return referring(s) | {"again": And(g["code"] == 0, g["distance"] == g[RECENT[0]])}

        def is_repeat(s):
            g = self.ghosts(s)
            return {"again": Implies(g["code"] == 0, g["distance"] == g[RECENT[0]])}

        def reference(s):
            g = self.ghosts(s)
            return (
                referring(s)
                | {
                    "the right command": self.is_at(s, self.command(s[self.bits])[0]),
                    "the right distance": self.has_distance(g, s[self.distance]),
                    "taken back": (g["code"] == 0) == (s[self.history] == s[self.last] + 12),
                }
                | is_repeat(s)
            )

        def copy(s):
            g = self.ghosts(s)
            facts = {"valid": And(g["distance"] == s[self.distance], Or(g["distance"] == 0, self.is_copy(g)))}
            return only_tree(s) | self.are_recent(s, [g[it] for it in RECENT]) | facts | is_repeat(s)

        def last_bytes(s):
            return And([self.ought_to_be(s, s.ghosts["end"].term - it) for it in (1, 2) if contexts])

        return {
            "top|next": (self.finish, between),
            "command": (
                None,
                lambda s: common(s, 64, COMMAND) | self.is_on_the_way(s),
                lambda s: self.command(s[self.bits])[2],
            ),
            r"h(\d+)_(\d)": (self.read_command, of_few),
            "many_literals": (self.read_command, counted),
            "more_literals": (None, lambda s: inserting(s, 10, rest(s)) | has_tree(s)),
            r"many(\d)": (
                None,
                lambda s, at: inserting(s, 64 - 15 * int(at), rest(s)) | has_tree(s) | has_entry(s, contexts),
            ),
            self.guessing: (
                lambda s: s.assume(self.literal(s[self.source], s[self.bits])[2]),
                lambda s: guessing(s, 64),
            ),
            r"guessed(\d)": (None, guessed),
            self.wrong: (None, lambda s: guessing(s, 10)),
            "after_literals": (self.read_command, lambda s: inserting(s, 19, 0) | only_tree(s) | has_context(s)),
            "distance": (
                self.read_command,
                lambda s: before_distance(s, 44, True) | {"peeked": s[self.end] == self.distances.at(coded(s)[0])},
                lambda s: coded(s)[2],
            ),
            "refilled_distance": (None, resolved, lambda s: coded(s)[2]),
            "implicit": (self.read_command, lambda s: before_distance(s, 10, False)),
            "repeat": (self.read_distance, repeat),
            "reference": (self.read_distance, reference),
            "copy": (self.begin_copy, copy, last_bytes),
            "written": (self.finish, lambda s: between(s, not (contexts or self.output_lags))),
        }

    def sources(self, s):
        source, back, window = s[self.source], s[self.output] - s[self.distance], self.window
        beyond = self.beyond({"at": s[self.output], "distance": s[self.distance]})
        # As the processors put it.
        a, b = s[self.length], s[self.distance]
        is_apart = And(Or(ULT(a, b), a == b), Not(And(ULE(b, a), a != b)))
        is_in_lap = And(beyond <= 0, back + s[self.length] <= window.base)
        return [
            And(source == back, beyond <= 0, back >= window.base),
            And(source == back + (window.lap_end - window.base), is_in_lap, is_apart),
            And(source == self.was("dictionary_end") - beyond, beyond > 0, is_apart),
        ]

    def is_on_the_way(self, s):
        return {"the right command": Or([self.is_at(s, it) for it in self.command(s[self.bits])[:2]])}

    def is_pattern_for(self, s, registers):
        period, lanes = s.ghosts["distance"].term.as_long(), [it for name in registers for it in s.lanes(name, 1)]
        return {
            "periods": And(
                [it == self.window.byte(s[self.output] - period + at % period) for at, it in enumerate(lanes)]
            )
        }

    def repeating(self, s, pattern):
        return super().repeating(s, pattern) | self.is_pattern_for(s, pattern) | self.is_copying(s)

    def following(self, s, source):
        return super().following(s, source) | self.is_copying(s)

    def periods_behind(self, s):
        g, origin = self.ghosts(s), 0 if self.output_lags else s[self.output]
        is_twice = And(s[self.source] == origin - 2 * g["distance"], ULE(g["at"] + g["distance"], s[self.output]))
        return [s[self.source] == origin - g["distance"], is_twice]

    def has_last_bytes(self, s):
        end = s.ghosts["end" if self.phase(s) == COPY else "at"].term
        pairs = zip([self.distance, self.tree], [end - 1, end - 2])
        return {"last bytes": And([s[register] == wide(self.window.byte(at)) for register, at in pairs])}

    def is_skipped(self, s):
        skipped = self.of_transform(self.transforms.at(s.ghosts["transform"].term), "skipped")
        return [And(s[self.skipped] == it, skipped == it) for it in range(10)]

    def is_copying(self, s):
        return {"begun": ULE(s.ghosts["at"].term, s[self.output])}

    def has_word(self, s):
        g = self.ghosts(s)
        return super().has_word(s) | {
            "the right word": And(g["word"] == s[self.source], g["transform"] == self.transform_of(s))
        }

    def extended(self, cut, step=None, invariant=lambda s: {}, given=lambda s: True, groups=()):
        def notes(s):
            if step:
                step(s)
            if z3.is_eq(written := cut.invariant(s).get("written", True)) or cut.at == "exit":
                self.window.advance(s, s[self.output] if cut.at == "exit" else written.arg(1))
            return cut.notes(s)

        forget = (*cut.forget, *(["at", "insert", "literals", *self.input.names] if self.bits in cut.forget else []))
        forget += (self.tree, self.distance) * bool(re.fullmatch(r"._(h\d+_|many)\d", cut.at))
        forget += (self.source, self.distance) * ("guessed" in cut.at)
        forget += ("copy", "distance", "code", *self.input.names, self.bits, self.count) * cut.at.endswith("reference")
        both = lambda s: invariant(s, *groups) | cut.invariant(s)
        return replace(cut, invariant=both, notes=notes, given=given, forget=forget, depth=1 if step else None)

    def cuts(self):
        yield Cut(self.selecting, self.has_last_bytes, forget=(self.distance, self.tree))
        yield Cut(self.skipping, self.has_mask, cases=self.is_skipped, forget=(self.skipped,))
        for cut in super().cuts():
            if cut.at.endswith(self.long_period):
                cut = replace(cut, cases=self.periods_behind)
            if cut.at.endswith("_enter"):
                phases = lambda s, cut=cut: [And(s.ghosts["phase"].term == a, b) for a, b in enumerate(cut.cases(s))]
                yield replace(cut, cases=phases, forget=("phase",))
            elif (contexts := brotli_enter.VARIANTS.get(cut.at[:2])) is not None:
                additions = self.additions(contexts, cut.at[0] in "cd").items()
                found = [
                    (it, match.groups()) for pattern, it in additions if (match := re.fullmatch(pattern, cut.at[2:]))
                ]
                [(addition, groups)] = found or [((), ())]
                if cut.at[2:] == "copy":
                    cut = replace(cut, cases=self.sources, forget=("distance",))
                if cut.at[2:] != "word":
                    yield self.extended(cut, *addition, groups=groups)
            elif cut.invariant == self.has_word:
                yield self.extended(replace(cut, forget=(*cut.forget, "word", "transform")), self.begin_word)
            elif cut.at == "exit":
                yield self.extended(cut, self.leave)
            elif cut.variant:
                yield self.extended(cut)
        periods = lambda s: [And(s[self.distance] == it, s.ghosts["distance"].term == it) for it in range(1, 16)]
        yield Cut(self.short_period, self.is_overlap, cases=periods, forget=(self.distance, self.source, "distance"))

    def is_overlap(self, s):
        g = self.ghosts(s)
        return self.are_recent(s, self.pushed(g)) | {
            "source": And(s[self.source] == s[self.output] - s[self.distance], ULE(self.window.base, s[self.source])),
            "valid": And(self.beyond(g) <= 0, ULT(s[self.source], s[self.output])),
        }


class X64(Exact, brotli_enter.X64):
    symbol, short_period, long_period = "esi", "mov rdx, qword ptr [rbp - 0x10]", "copy_overlapping.4"
    selecting = "movzx esi, byte ptr [rbp + r15 + 0xc0]"
    skipped, skipping = "rdx", "vpxor ymm0, ymm1, ymmword ptr [rcx + rdx]"

    def has_mask(self, s):
        g = self.ghosts(s)
        characters = self.of_transform(self.transforms.at(g["transform"]), "uppercased")
        text = [wide(self.words.byte(g["word"] + at)) for at in range(24)]
        lanes = enumerate(zip(s.lanes("ymm1", 1), text, rfc.uppercase(text, characters)))
        return {f"mask {at}": Implies(at < g["copy"], wide(mask) == a ^ b) for at, (mask, a, b) in lanes}

    def is_at(self, s, address):
        return s["r11"] + 8 * s["rax"] == address

    def has_part(self, s):
        return s["rax"] == wide(byte(s["esi"], 3))

    def command_of(self, s):
        return self.field(s, "command")

    def transform_of(self, s):
        return s["rbx"]


class Arm64(Exact, brotli_enter.Arm64):
    symbol, short_period, long_period = "w14", "add x16, x15, x10, lsl #5", "overlap.3"
    selecting, skipped, skipping = "add x16, x27, #0x100", "x15", "add x13, x13, x15"

    def has_mask(self, s):
        return {}

    def is_at(self, s, address):
        return s["x11"] == self.commands.at(address)

    def has_part(self, s):
        return True

    def command_of(self, s):
        return s["x11"]

    def transform_of(self, s):
        return s["x14"] + self.constants["Format.transforms"]


def kernels():
    for it in (brotli_enter.kernel(it, X64, Arm64) for it in ["x64", "arm64", "arm64/marked"]):
        it.dead_paths += ["* broken*", "*_copy -> exit through ?_copy ?_overlap leave_appended_copy *"]
        it.has_dead_code = True
        yield it
