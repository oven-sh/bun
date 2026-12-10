"""What holds for the data of `Machine` in `src/highway/brotli_decoder.rs`, whatever the processor."""

from z3 import And, BitVec, BitVecVal, Extract, If, Implies, LShR, Not, Or, UGE, UGT, ULE, ULT, ZeroExt

from prover.buffers import Nested, Ring, Rows, Tables, Trail
from prover.memory import Field, Hostile

FILE = "brotli_decoder.rs"
# Callers check for them.
FEATURES = {"avx2", "bmi", "bmi2"}
CONSTANT_FIELDS = """last_input limit near command_mask literal_mask distance_step low_six_bits distance_trees format
max_backward_distance to_destination origin dictionary_len transform_count words max_insert command_bits literal_bits
variant start lap dictionary_end commands_end distances_end command_tree last_bytes""".split()
CHANGING_FIELDS = (
    """history_end handlers extra_bits literals_left without_distance command special credit bits bit_count
input output last_distance copy_length value""".split()
)
MACHINE_PARTS = ["context_parts", "literal_trees", "history"]
FORMAT_PARTS = ["inserts", "word_lengths", "transforms", "patterns", "pattern_steps"]
TRANSFORM_FIELDS = ["prefix_length", "suffix_length", "skipped", "omitted", "uppercased", "prefix", "suffix"]
SIZE_OF_FIELD = "const fn size_of_field<T, F>(_: fn(&T) -> &F) -> usize { size_of::<F>() }"


def layout(type_, fields):
    name = type_.partition("<")[0]
    sizes = {f"{name}.{it}.size": f"size_of_field(|it: &{type_}| &it.{it})" for it in fields}
    return sizes | {f"{name}.{it}": f"offset_of!({type_}, {it})" for it in fields}


VALUES = (
    {it: it for it in "SLACK SPOILT MIN_INPUT MIN_ROOM BATCH TRANSFORMS LINK".split()}
    | {f"HANDLERS[{i}]": f"HANDLERS[{i}]" for i in range(14)}
    | {f"size_of::<{it}>()": f"size_of::<{it}>()" for it in ["SymbolTree", "Transform"]}
    | layout("Machine<'static>", CONSTANT_FIELDS + CHANGING_FIELDS + MACHINE_PARTS + ["frame"])
    | layout("Format", FORMAT_PARTS)
    | layout("Transform", TRANSFORM_FIELDS)
)
UNIXES = ["apple-darwin", "linux-android", "unknown-freebsd", "unknown-linux-musl"]
WINDOWS = ["pc-windows-msvc"]


def byte(term, index):
    return Extract(8 * index + 7, 8 * index, term)


def wide(term):
    return ZeroExt(64 - term.size(), term)


def ascending(*terms):
    return And([ULE(a, b) for a, b in zip(terms, terms[1:])])


class Entries:
    """What all values of a type have in common."""

    def __init__(self, image):
        self.constants = image.values
        self.handlers = [image.values[f"HANDLERS[{i}]"] for i in range(14)]

    def is_symbol(self, it):
        return And(ULE(byte(it, 3), 76), ULE(byte(it, 2), 7))

    def is_context_part(self, it, index):
        return ULE(it, If(ULT(index, 256), BitVecVal(76, 8), 7))

    def is_command(self, it, max_code_length=15):
        total, insert_end, insert_code, context = (byte(it, at) for at in range(4))
        handler, room = Extract(63, 48, it), self.constants["MIN_ROOM"]
        *few, many, link = self.handlers
        is_few = [
            And(handler == at, insert_code == i % room, (context == 32) == (i >= room)) for i, at in enumerate(few)
        ]
        has_lengths = And(ascending(insert_end, total, insert_end + 24), ULE(insert_end, 24 + max_code_length))
        is_coded = And(has_lengths, ULT(insert_code, 32), Or(handler == many, *is_few))
        is_link = And(total == self.constants["LINK"], handler == link, ULT(insert_end, 16))
        return And(context & 7 == 0, ULE(context, 32), Or(is_link, is_coded))

    def is_distance(self, it):
        return ULE(byte(it, 1), 4)

    def is_word_length(self, it, length, words, padding):
        start, bits = LShR(it, 8), it & 0xFF
        fits = And(ULE(bits, 11), ULE(words + wide(start) + wide(length << bits), padding))
        return Implies(ascending(4, length, 24), fits)

    def is_transform(self, it, padding, end):
        prefix, suffix, skipped = (byte(it, self.constants[f"Transform.{name}"]) for name in TRANSFORM_FIELDS[:3])
        return And(ULE(prefix, 8), ULE(suffix, 8), ULE(padding + wide(skipped) + 28, end))

    def is_pattern(self, it, period):
        return Or(period == 0, And([ULT(byte(it, at), period) for at in range(32)]))

    def is_pattern_step(self, it, period):
        return Or(period == 0, ascending(1, it, 32))


class Data(Entries):
    def __init__(self, image):
        super().__init__(image)
        c = self.constants
        self.input, self.dictionary, self.words, self.window = self.buffers()
        self.commands = Rows("commands", 8, lambda row, _: self.is_command(row))
        self.distances = Rows("distances", 8, lambda row, _: self.is_distance(row))
        self.trees = Tables("trees", 4, c["size_of::<SymbolTree>()"], lambda row, _: self.is_symbol(row))
        # Where the last word ends, and whether there are trees for all contexts.
        self.padding, self.has_contexts = BitVec("words.padding", 64), BitVec("has_contexts", 1) == 1

        index = lambda name, at, bits, shift=0: Extract(bits - 1 + shift, shift, at - getattr(self, name).base)
        set_bytes = lambda otherwise: If(self.has_contexts, BitVecVal(-1, 64), otherwise)
        self.context_parts = Rows(
            "context_parts",
            1,
            lambda it, at: self.is_context_part(it, index("context_parts", at, 16)),
            used=set_bytes(0),
        )
        self.literal_trees = Rows(
            "literal_trees", 8, lambda it, _: self.trees.starts_at(it), 0, self.trees, set_bytes(8)
        )
        self.history = Trail("history", 4, 5)
        self.inserts = Rows("inserts", 4, lambda it, at: True)
        self.word_lengths = Rows(
            "word_lengths",
            4,
            lambda it, at: self.is_word_length(it, index("word_lengths", at, 32, 2), self.words.base, self.padding),
        )
        size = c["size_of::<Transform>()"]
        self.transforms = Rows(
            "transforms",
            size,
            lambda it, _: self.is_transform(it, self.padding, self.words.end),
            size - c["Transform.uppercased"] - 1,
        )
        self.patterns = Rows("patterns", 32, lambda it, at: self.is_pattern(it, index("patterns", at, 8, 5)))
        self.pattern_steps = Rows(
            "pattern_steps", 1, lambda it, at: self.is_pattern_step(it, index("pattern_steps", at, 8))
        )

        parts = lambda of, names: [(c[f"{of}.{it}"], c[f"{of}.{it}.size"], getattr(self, it)) for it in names]
        self.format = Nested("format", {"nothing": Field(0, 1, 0)}, parts("Format", FORMAT_PARTS))
        self.machine = Nested("machine", self.fields(), parts("Machine", MACHINE_PARTS), ["copy_length"])
        self.regions = [self.machine, self.format, self.input, self.dictionary, self.words, self.window]
        self.regions += [self.commands, self.distances, self.trees]

    def buffers(self):
        dictionary = Hostile("dictionary")
        return Hostile("input"), dictionary, Hostile("words"), Ring("window", [dictionary])

    def fields(self):
        c, fields = self.constants, {}
        for name in CONSTANT_FIELDS + CHANGING_FIELDS:
            size = c[f"Machine.{name}.size"]
            fields[name] = Field(c[f"Machine.{name}"], min(size, 8), max(size // 8, 1), name in CHANGING_FIELDS)
        return fields

    def holds_rows(self, table, start, count):
        return And(table.holds(start, 8 * count), (start - table.base) & 7 == 0)

    def has_words(self):
        return And(ULT(self.words.base, self.padding), ULE(self.padding, self.words.end))

    def fixed_fields(self):
        return {
            "format": self.format.base,
            "words": self.words.base,
            "low_six_bits": BitVecVal(63, 32),
            "commands_end": self.commands.end,
            "distances_end": self.distances.end,
        }

    def is_machine(self, s):
        """Between calls of its methods."""
        f, c = lambda name: s.field(self.machine, name), self.constants
        start, end = self.dictionary.base, f("dictionary_end")
        is_padded = And(
            end == start + f("dictionary_len"), ascending(start, end, end + c["SLACK"], self.dictionary.end)
        )
        return {
            "words": self.has_words(),
            "transforms": ULE(f("transform_count"), c["TRANSFORMS"]),
            "literal root": ULE(f("literal_mask"), 0x3FF),
            "command tree": self.holds_rows(self.commands, f("command_tree"), wide(f("command_mask")) + 1),
            "commands end": self.commands.size & 7 == 0,
            "distance trees": And([self.holds_rows(self.distances, it, 256) for it in f("distance_trees")]),
            "distances end": self.distances.size & 7 == 0,
            "the dictionary is padded": Or(f("dictionary_len") == 0, is_padded),
            "special": f("special") | 0x80 == 0x90,
        }

    def addresses_are_usual(self):
        base, end = self.window.base, self.window.end
        return {
            "distances are not at the top": ULE(self.distances.end, -(1 << 36)),
            "the window is not in the middle": And(base - (1 << 32) < base, base <= end, end < end + (1 << 32)),
        }

    def nothing_stale_is_near(self, s, position, lap):
        """For a window that was not zeroed."""
        reach, window, spoilt = s.field(self.machine, "max_backward_distance"), self.window, self.constants["SPOILT"]
        has_gap = And(ascending(reach, reach + spoilt, lap), ULE(window.spoilt(s), position + spoilt))
        return Or(s[window] == window.end, lap == 0, And(has_gap, window.lap_end == window.base + lap))

    def is_near(self, spoilt, output):
        return And(ULE(spoilt, output + self.constants["SLACK"]), ULE(spoilt, self.window.ceiling))

    def has_history(self, s, last):
        *_, distance, zero = self.history.cells(s)
        return And(s[self.history] == last + 8, ULE(self.history.base + 12, last), distance != 0, zero == 0)

    def precondition(self, s):
        f, c, window, input_ = lambda name: s.field(self.machine, name), self.constants, self.window, self.input
        floor, ceiling = window.floor, window.ceiling
        for name, value in (
            self.fixed_fields() | {"start": window.base, "output": floor, "last_distance": self.history.base + 12}
        ).items():
            s.set_field(self.machine, name, value)
        batch, count = f("history_end") - f("last_distance"), f("value")
        return (
            self.is_machine(s)
            | self.addresses_are_usual()
            | {
                "variant": And(ULE(f("variant"), 3), Implies(f("variant") & 1 == 1, self.has_contexts)),
                "input": ascending(input_.base, f("input"), f("last_input"), input_.end),
                "last input": input_.end == f("last_input") + c["MIN_INPUT"],
                "origin": f("origin") == window.base - f("lap"),
                "lap": And(ULE(f("lap"), window.size), ULE(f("lap") + c["SLACK"], window.size)),
                "near": ascending(window.base, f("near"), window.end),
                "output": ULT(floor, f("limit")),
                "limit": And(ULE(f("limit"), ceiling), ceiling == f("limit") + c["MIN_ROOM"] + c["SLACK"]),
                "context": Or(f("lap") == 0, UGE(floor, window.base + 2)),
                "nothing stale is near": self.nothing_stale_is_near(s, floor, f("lap")),
                "history": self.has_history(s, f("last_distance")),
                "batch": And(
                    batch & 3 == 0, batch != 0, ULT(batch, 1 << 34), Or(count != 0, ULE(batch, 4 * c["BATCH"]))
                ),
                "none without a distance": f("without_distance") == 0,
                "literals fit": And(ULE(count, f("literals_left")), ULT(floor + wide(count), f("limit"))),
            }
        )

    def postcondition(self, old, s, exit_):
        f, was = (lambda name, it=it: it.field(self.machine, name) for it in (s, old))
        window, only_literals, last = self.window, was("value") != 0, f("last_distance")
        batch, left = was("history_end") - was("last_distance"), f("history_end") - f("last_distance")
        return {
            "special": self.is_machine(s)["special"],
            "input": ascending(was("input"), f("input"), f("last_input") + 28),
            "output": ascending(was("output"), f("output"), f("limit") + 44),
            "unfinished": Implies(
                Or(only_literals, UGE(exit_, 2)), ULT(f("output"), f("limit") + self.constants["MIN_ROOM"])
            ),
            "written": ascending(f("output"), s[window], window.end),
            "nothing got stale": Implies(old[window] == window.end, s[window] == window.end),
            "spoilt": Or(window.spoilt(s) == window.spoilt(old), self.is_near(window.spoilt(s), f("output"))),
            "history": And(self.has_history(s, last), ascending(last, last + 8, self.history.end)),
            "whole distances": (last - self.history.base) & 3 == 0,
            "literals": ULE(f("literals_left"), was("literals_left")),
            "commands": And(ULE(left, batch), ULE(left + 4 * wide(f("without_distance")), batch), left & 3 == 0),
            "the history ends later": Or(only_literals, ULE(last, f("history_end"))),
            "commands get done": Implies(exit_ == 0, ULT(left, batch)),
            "literals get done": Implies(
                only_literals, Or(ULT(f("literals_left"), was("literals_left")), UGT(f("input"), f("last_input")))
            ),
            "copy length": Implies(
                And(Not(only_literals), ascending(2, exit_, 4)), self.machine.is_initialized(s, "copy_length")
            ),
        }
