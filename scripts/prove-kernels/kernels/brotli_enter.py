"""`src/highway/brotli_decoder_x64.s` and `brotli_decoder_arm64.s`"""

from z3 import And, Concat, Extract, Implies, LShR, Not, Or, ULE, ULT

from prover import arm64, x64
from prover.build import Probe, rust_image
from prover.engine import Cut, Kernel, NoProof
from prover.values import Value

from .brotli_machine import FEATURES, FILE, SIZE_OF_FIELD, UNIXES, VALUES, WINDOWS, Data, ascending, wide

# Whether literals have contexts.
VARIANTS = {"a_": False, "b_": True, "c_": False, "d_": True}


def variant_at(s, label):
    """When it was last there."""
    for name, value in s.variants.items():
        if name.endswith(label):
            return value
    raise NoProof(f"not within the loop at {label}")


class Enter(Data):
    """`s[self.output]` and the like are registers."""

    def field(self, s, name):
        """Or the register that has it in the meantime."""
        return s[self.cached[name]] if name in self.cached else s.field(self.machine, name)

    def was(self, name):
        return self.old.field(self.machine, name)

    def enter(self, s):
        s[self.isa.ARGUMENTS[0]] = self.machine.base
        precondition = self.precondition(s)
        targets = {"input": self.input, "command_tree": self.commands, "dictionary_end": self.dictionary}
        pointers = [(s.field(self.machine, name), it) for name, it in targets.items()]
        for pointer, target in pointers + [(it, self.distances) for it in s.field(self.machine, "distance_trees")]:
            s.run.provenance[pointer.decl().name()] = {target}
        s.ghosts["gap"] = Value.zero(8)
        self.old = s.copy()
        return precondition

    def has_read(self, s, refills):
        """Since it looked."""
        return {"input": ascending(self.was("input"), s[self.next_input], self.was("last_input") + 7 * refills)}

    def has_written(self, s, below, written=None, spoilt=None):
        window, output = self.window, s[self.output]
        written = output if written is None else written
        spoilt = written if spoilt is None else spoilt
        return {
            "output": And(ULE(window.floor, output), ULT(output, below)),
            "written": ascending(written, s[window], window.end),
            "nothing got stale": Implies(window.initialized == window.end, s[window] == window.end),
            "spoilt": Or(window.spoilt(s) == window.first_spoilt, self.is_near(window.spoilt(s), spoilt)),
        }

    def left(self, s):
        return self.field(s, "history_end") - s[self.last]

    def counts(self, s, begun=0):
        """With so many commands that may only count as being without a distance."""
        batch, end = self.was("history_end") - self.was("last_distance"), self.field(s, "history_end")
        return {
            "commands": And(
                ULE(self.left(s), batch),
                self.left(s) & 3 == 0,
                (s[self.last] - self.history.base) & 3 == 0,
                ULE(self.left(s) + 4 * wide(self.field(s, "without_distance")), batch + 4 * begun),
                Or(self.was("value") != 0, ascending(s[self.last], end, self.was("history_end"))),
            ),
            "literals": ULE(self.field(s, "literals_left"), self.was("literals_left")),
            "special": self.is_machine(s)["special"],
        }

    def has_tree(self, tree):
        return {"literal tree": self.trees.starts_at(tree)}

    def has_length(self, s):
        return {"length": Or(self.was("value") != 0, ascending(2, s[self.length], 1 << 25))}

    def has_index(self, index, length, bits):
        """Of a word."""
        return {"index": And(ULT(index, 1 << bits), LShR(index, 11) == 0, LShR(length, 5) == 0, ULE(4, length))}

    def has_word(self, s):
        return {"word": ascending(self.words.base, s[self.source], s[self.source] + 4, self.padding)}

    def has_choice(self, s):
        """Among the trees that the last byte leaves."""
        offset = s[self.distance] - self.first_choice
        return {"choice": And(ULE(offset, 56), offset & 7 == 0)}

    def has_source(self, source, target, distance, length):
        """What is read may end `SLACK` bytes later."""
        window, end = self.window, source + length
        is_behind = And(source == target - distance, ascending(window.base, source, target))
        is_fresh = Or(window.initialized == window.end, ULE(target + self.constants["SPOILT"], source))
        is_in_lap = And(ascending(window.base, source, end, window.base + self.was("lap")), is_fresh)
        is_in_dictionary = ascending(self.dictionary.base, source, end, self.was("dictionary_end"))
        is_apart = Or(is_in_lap, And(is_in_dictionary, self.was("dictionary_len") != 0))
        return {"source": Or(is_behind, And(ULE(length, distance), is_apart))}

    def cuts_of(self, v, contexts):
        limit, few = lambda: self.was("limit"), self.constants["MIN_ROOM"] - 1
        changing = (self.bits, self.count, self.next_input, *self.window.names)
        tree = lambda s: self.has_tree(s[self.tree])
        selected = lambda s: tree(s) | (self.has_selected(s) if contexts else {})
        choice = lambda s: self.has_choice(s) if contexts else {}

        def top(s):
            return (
                self.has_read(s, 4)
                | self.has_written(s, limit())
                | self.counts(s)
                | self.has_peeked(s)
                | selected(s)
                | {
                    "history": self.has_history(s, s[self.last]),
                    "one is left": self.left(s) != 0,
                    "distance tree": self.holds_rows(self.distances, s[self.distance_tree], 256),
                }
            )

        def literal(s, at, selects):
            behind = at * self.output_lags
            return (
                self.has_read(s, 1 + (at >= 2))
                | self.has_written(s, limit() + (at - behind), s[self.output] + behind)
                | self.has_symbol(s, selects)
            )

        def guesses(s):
            return Concat(s[self.end] - s[self.output], self.field(s, "special"), self.field(s, "credit"))

        def many_literals(s):
            is_given = Or(self.was("value") == 0, s[self.insert] == wide(self.was("value")))
            return {"count": And(ascending(1, s[self.insert], -1 % 2**32), is_given)}

        def can_return(s):
            returned = wide(self.field(s, "literals_left")) + s[self.end] - s[self.output]
            return {"literals": ULE(returned, wide(self.was("literals_left")))}

        def more_literals(s):
            special = {"special": self.is_machine(s)["special"]}
            facts = self.has_read(s, 1) | self.has_written(s, s[self.end]) | self.has_length(s)
            return facts | tree(s) | choice(s) | special | can_return(s)

        def guessing(s, at, is_within):
            ahead, before = at * (not self.output_lags), variant_at(s, v + "more_literals")
            return (
                self.has_read(s, 1)
                | self.has_written(s, s[self.end] - (6 - ahead) * is_within, s[self.output] + (at - ahead))
                | self.has_tree(s[self.source])
                | choice(s)
                | {
                    "no more to do": Or(
                        ULT(Extract(127, 64, guesses(s)), Extract(127, 64, before)), guesses(s) == before
                    )
                }
            )

        def before_copy(s, refills, begun):
            facts = self.has_read(s, refills) | self.has_written(s, limit() + few) | self.counts(s, begun)
            return facts | self.has_length(s) | ({} if contexts else tree(s))

        def distance(s, refills):
            return before_copy(s, refills, 0) | {"distance": self.is_distance(s[self.end])}

        def reference(s):
            return (
                before_copy(s, 4, 1)
                | self.has_peeked(s)
                | {
                    "history": Or([self.has_history(s, s[self.last] + taken) for taken in (0, 4)]),
                    "left": self.field(s, "history_end") == s[self.last] + variant_at(s, v + "top"),
                    "distance": ULT(s[self.distance], 1 << 32),
                }
            )

        def copy(s):
            source = self.has_source(s[self.source], s[self.output], s[self.distance], s[self.length])
            return source | ({} if contexts else tree(s))

        def after_copy(s, beyond):
            return (
                self.has_written(s, limit() + beyond)
                | self.counts(s)
                | {
                    "history": self.has_history(s, s[self.last]),
                    "fewer are left": ULT(self.left(s), variant_at(s, v + "top")),
                }
            )

        def written(s):
            has_context = {"context": ULE(self.window.base + 2, s[self.output])} if contexts else {}
            return after_copy(s, 45) | has_context | ({} if contexts or self.output_lags else tree(s))

        yield Cut(v + "enter", cases=lambda s: [self.was("value") == 0, self.was("value") != 0])
        yield Cut(v + "top", top, self.left)
        yield Cut(
            v + "command", lambda s: self.has_command(s) | self.has_read(s, 1), self.is_at_link, forget=changing[:3]
        )
        for index, start in enumerate(self.handlers[:-2]):
            for at in range(count := index % (few + 1)):
                selects = contexts and at + 1 < count
                yield Cut(
                    f"{v}h{start}_{at}", lambda s, at=at, selects=selects: literal(s, at, selects), forget=changing
                )
        yield Cut(v + "many_literals", many_literals, forget=self.counted)
        yield Cut(v + "more_literals", more_literals, guesses)
        for at in range(3):
            many = lambda s: self.has_read(s, 1) | self.has_written(s, s[self.end]) | self.has_symbol(s, contexts)
            yield Cut(f"{v}many{at}", many, forget=changing)
        yield Cut(v + self.guessing, lambda s: guessing(s, 0, True), lambda s: s[self.end] - s[self.output])
        for at in range(1, 6):
            yield Cut(f"{v}guessed{at}", lambda s, at=at: guessing(s, at, True), forget=(self.bits, *self.window.names))
        yield Cut(v + self.wrong, lambda s: guessing(s, 0, False))
        yield Cut(v + "after_literals", lambda s: before_copy(s, 1, 0) | self.literals_got_done(s))
        yield Cut(v + "distance", lambda s: distance(s, 3))
        yield Cut(v + "refilled_distance", lambda s: distance(s, 4))
        yield Cut(v + "implicit", lambda s: before_copy(s, 2, 0))
        yield Cut(v + "repeat", lambda s: before_copy(s, 4, 1))
        yield Cut(v + "reference", reference, forget=(self.length,))
        yield Cut(v + "copy", copy)
        yield Cut(v + "word")
        yield Cut(v + "written", written)
        yield from self.own_cuts(v, lambda s: after_copy(s, 0) | selected(s))

    def literals_got_done(self, s):
        is_lower = ULT(self.field(s, "literals_left"), self.was("literals_left"))
        return {"literals get done": Implies(self.was("value") != 0, is_lower)}

    def stored(self, s):
        """As it is going to be."""
        stored = s.copy()
        registers = {"input": self.next_input, "output": self.output, "last_distance": self.last} | self.cached
        for name, register in (registers | {"bits": self.bits, "bit_count": self.count}).items():
            stored.set_field(self.machine, name, s[register])
        return stored

    def cuts(self):
        yield from (it for v, contexts in VARIANTS.items() for it in self.cuts_of(v, contexts))
        yield from self.shared_cuts()
        yield Cut("exit", lambda s: self.postcondition(self.old, self.stored(s), s[self.exit]))

    def repeating(self, s, pattern):
        is_set = {"pattern": Not(Or([it for name in pattern for it in s.poisons(name)]))}
        return self.has_written(s, s[self.end], spoilt=s[self.end]) | is_set

    def following(self, s, source):
        is_behind = {"source": ascending(self.window.base, source, source + 32, s[self.output])}
        return self.has_written(s, s[self.end], spoilt=s[self.end]) | is_behind

    def name_places(self, image, code):
        code.labels, self.starts, named, count = {}, {}, "start", 0
        for address, name in sorted((it[0], name) for name, it in image.symbols.items()):
            if code.start < address < code.end:
                if name.startswith(".Lbrotli_"):
                    named, count = name[9:], 0
                code.labels[named + f".{count}" * bool(count)] = address
                count += 1
        for v in VARIANTS:
            address = code.labels[v + self.guessing]
            for at in range(1, 6):
                while (it := self.isa.decode(image.read(address, 16), address)).text != self.guessed:
                    address = it.next
                address = code.labels[f"{v}guessed{at}"] = it.next
            start = self.starts[v] = code.labels.pop(v + "handlers")
            code.labels |= {f"{v}h{it}": start + it for it in self.handlers if start + it not in code.labels.values()}

    def kernel(self, name, image, code, **options):
        self.name_places(image, code)
        code.has_fixed_layout = True
        cuts, postcondition = list(self.cuts()), lambda s: self.postcondition(self.old, s, s[self.exit])
        kernel = Kernel(
            name, self.isa, image, code, self.regions, [self.enter], cuts, postcondition, [self.exit], **options
        )
        kernel.dead_paths = ["?_enter#1,?_many_literals -> exit *", "?_enter#0,?_after_literals -> exit *"]
        for v in VARIANTS:
            starts = [self.starts[v] + it for it in self.handlers]
            kernel.jumps[v + "command"] = [name for name, address in code.labels.items() if address in starts]
        return kernel


class X64(Enter):
    isa, cached, output_lags = x64, {}, True
    bits, count, next_input, output, last, tree, distance_tree = "r8 r9 r10 rdi r13 rdx r12".split()
    length, distance, end, source, insert, exit = "r14 r15 rbx rcx rax eax".split()
    guessing, guessed, wrong = "many0_link.2", "shrx r8, r8, r14", "wrong0"
    counted = "rax", "rbx", "rsi", "flags"

    def __init__(self, image):
        super().__init__(image)
        self.first_choice = self.machine.base + self.constants["Machine.frame"]
        self.machine.part_by_offset[self.constants["Machine.frame"]] = self.literal_trees

    def has_peeked(self, s):
        return {"peeked": ULE(s["rax"], wide(self.was("command_mask")))}

    def has_command(self, s):
        return {"command": self.commands.has_row_at(s["r11"] + 8 * s["rax"])}

    def is_at_link(self, s):
        return s.load(Value.of(s["r11"] + 8 * s["rax"]), 1, 1).term & 0x80

    def has_selected(self, s):
        return {"last byte": And(ULT(s["r15"], 256), Not(Or(s.poisons("r15"))))}

    def has_symbol(self, s, selects):
        return {"symbol": self.is_symbol(s["esi"])} | ({"part": ULE(s["rax"], 76)} if selects else {})

    def own_cuts(self, v, after_copy):
        def long_copy(s):
            return self.has_written(s, s["rbx"]) | {"ahead": ULE(s["rbx"] - s["rdi"], s["r14"] - 64)}

        yield Cut(v + "next", after_copy)
        yield Cut(v + "long_copy.1", long_copy, lambda s: s["rbx"] - s["rdi"])

    def shared_cuts(self):
        rest = lambda s: s["rbx"] - s["rdi"]
        product = lambda s: {"offset": ascending(s["rsi"], s["rsi"] + s["r14"], wide(s["r14d"] << (s["edx"] & 0xFF)))}
        yield Cut("imul esi, r14d", lambda s: self.has_index(s["rsi"], s["r14"], s["rdx"] & 0xFF), forget=("rsi",))
        yield Cut("shr edx, 8", product, forget=("rsi",))
        yield Cut("movzx edx, byte ptr [rcx]", self.has_word, forget=("rcx",))
        yield Cut("copy_overlapping.1", lambda s: self.repeating(s, ["ymm0"]), rest, forget=("ymm0",))
        yield Cut("copy_overlapping.4", lambda s: self.following(s, s["rcx"] + s["rdi"]), rest)


class Arm64(Enter):
    isa, cached, output_lags = arm64, {"history_end": "x23", "literals_left": "w26"}, False
    bits, count, next_input, output, last, tree, distance_tree = "x1 x2 x3 x4 x7 x8 x6".split()
    length, distance, end, source, insert, exit = "x9 x10 x12 x13 x13 w15".split()
    guessing, guessed, wrong = "many0_special.1", "strb w14, [x4], #1", "many0_special.2"
    counted = "x12", "x13", "x15", "x16", "flags"

    def __init__(self, image):
        super().__init__(image)
        self.first_choice = self.literal_trees.base

    def has_peeked(self, s):
        return {"command": self.is_command(s["x11"])}

    has_command = has_peeked

    def is_at_link(self, s):
        return s["w11"] & 0x80

    def has_selected(self, s):
        return self.has_choice(s) | {"defined": Not(Or(s.poisons("x10") + s.poisons("x8")))}

    def has_symbol(self, s, selects):
        return {"symbol": self.is_symbol(s["w14"])}

    def own_cuts(self, v, after_copy):
        def long_copy(s):
            copied = {"ahead": ULE(rest(s), s["x9"]), "in step": s["x13"] == s["x4"] + s.ghosts["gap"].term}
            return self.has_written(s, s["x15"], s["x4"] + 64) | copied

        rest = lambda s: s["x12"] - s["x4"]
        yield Cut(v + "long_copy", notes=lambda s: {"gap": s["x13"] - s["x4"]})
        yield Cut(v + "long_copy.1", long_copy, rest)
        yield Cut(v + "overlap.1", lambda s: self.repeating(s, ["v1", "v2"]), rest, forget=("v1", "v2"))
        yield Cut(v + "overlap.3", lambda s: self.following(s, s["x13"]), rest)

    def shared_cuts(self):
        yield Cut(
            "madd x13, x12, x9, x13", lambda s: self.has_index(s["x12"], s["x9"], s["x16"] & 0xFF), forget=("x12",)
        )
        yield Cut("ldrb w15, [x13]", self.has_word, forget=("x13",))


EDITS = {
    "": {},
    "windows": {"!cfg!(windows)": "false"},
    "marked": {"cfg!(bun_marks_branch_targets)": "true", "bun_marks_branch_targets =>": "all() =>"},
}


def image_for(arch, variant=""):
    return rust_image(arch, [Probe(FILE, VALUES, SIZE_OF_FIELD, EDITS[variant])])


def kernel(name, X64=X64, Arm64=Arm64):
    arch, _, variant = name.partition("/")
    image = image_for(arch, variant)
    if arch == "arm64":
        targets = ["aarch64-" + it for it in {"": UNIXES, "windows": WINDOWS, "marked": []}[variant]]
        return Arm64(image).kernel(name, image, *image.asm_blocks(f"{FILE}:enter"), targets=targets)
    code = image.function("brotli_decoder::enter", x64, [8])
    code.features = FEATURES
    return X64(image).kernel(name, image, code, stack_size=64, targets=["x86_64-" + it for it in UNIXES + WINDOWS])


def kernels():
    yield from map(kernel, ["x64", "arm64", "arm64/windows", "arm64/marked"])
    image = rust_image("x64", [Probe(FILE, {}, "#[inline(never)] pub fn instance() -> Frame { Frame::current() }")])
    yield Kernel("frame", x64, image, *image.asm_blocks(f"{FILE}:current"), [], [lambda s: {}], [], lambda s: {})
