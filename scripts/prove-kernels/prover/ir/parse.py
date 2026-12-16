"""The text form of LLVM IR, as far as clang and rustc emit it for 64-bit little-endian targets."""

import re
import struct
from dataclasses import dataclass, field
from functools import cached_property, lru_cache
from pathlib import Path


def round_up(number, align):
    return -(-number // align) * align


@dataclass(frozen=True)
class Type:
    # int, ptr, float, vector, array, struct, void, label or metadata
    kind: str
    text: str
    bits: int = 0
    count: int = 0
    element: "Type | None" = None
    fields: tuple = ()
    is_packed: bool = False

    @cached_property
    def size(self):
        """Of a value. Lanes take whole bytes, unlike in memory."""
        if self.kind == "vector":
            return self.count * self.element.size
        if self.kind == "array":
            return self.count * self.element.stride
        return self.offsets[-1] if self.kind == "struct" else (self.bits + 7) // 8

    @cached_property
    def stored_size(self):
        return (self.count * self.element.bits + 7) // 8 if self.kind == "vector" else self.size

    @cached_property
    def align(self):
        if self.kind == "array":
            return self.element.align
        if self.kind == "struct":
            return 1 if self.is_packed else max((it.align for it in self.fields), default=1)
        natural = 1 << (self.stored_size - 1).bit_length()
        return natural if self.kind == "vector" else min(natural, 16)

    @cached_property
    def stride(self):
        return round_up(self.stored_size, self.align)

    @cached_property
    def offsets(self):
        """Of the fields, and of the end."""
        offsets, at = [], 0
        for it in self.fields:
            offsets.append(at if self.is_packed else round_up(at, it.align))
            at = offsets[-1] + it.stride
        return offsets + [round_up(at, self.align)]

    @property
    def lane(self):
        return self.element if self.kind == "vector" else self

    def member(self, index):
        """Offset and type."""
        if self.kind == "struct":
            return self.offsets[index], self.fields[index]
        return index * self.element.stride, self.element


PLAIN = {"ptr": ("ptr", 64), "half": ("float", 16), "float": ("float", 32), "double": ("float", 64)}
PLAIN |= {it: (it, 0) for it in ["void", "label", "metadata"]}


@lru_cache(None)
def plain(text):
    kind, bits = PLAIN.get(text) or ("int", int(text[1:]))
    return Type(kind, text, bits)


def sequence(kind, count, element):
    brackets = "<>" if kind == "vector" else "[]"
    return Type(kind, f"{brackets[0]}{count} x {element.text}{brackets[1]}", count=count, element=element)


@dataclass(frozen=True, eq=False)
class Operand:
    type: Type
    # local, global, int, undef, poison, zero, bytes, members, expression or asm
    kind: str
    value: object = None
    attributes: dict = field(default_factory=dict)


@dataclass(eq=False)
class Instruction:
    opcode: str
    text: str
    result: str | None = None
    type: Type | None = None
    operands: list = field(default_factory=list)
    flags: frozenset = frozenset()
    # By opcode: a predicate, the type of the elements, indices, labels or the callee.
    detail: object = None
    align: int = 1
    attributes: dict = field(default_factory=dict)
    metadata: dict = field(default_factory=dict)


TOKEN = re.compile(r'\s*([%@$!#]?c?"[^"]*"|[%@$!#]?[-\w.$]+(?:\+\d+)?|<\{|\}>|\S)')
BINARY = "add sub mul udiv sdiv urem srem shl lshr ashr and or xor fadd fsub fmul fdiv".split()
CASTS = "trunc zext sext bitcast ptrtoint ptrtoaddr inttoptr sitofp uitofp fptosi fptoui".split()
FLAGS = {"nuw", "nsw", "exact", "disjoint", "nneg", "inbounds", "nusw", "samesign", "volatile", "atomic", "nsz"}
CONSTANTS = {"null": "zero", "zeroinitializer": "zero", "undef": "undef", "poison": "poison"}
CLOSING = {"<": ">", "[": "]", "{": "}", "<{": "}>"}


def unescaped(text):
    return re.sub(rb"\\([0-9A-F]{2}|\\)", lambda it: it[1] if it[1] == b"\\" else bytes.fromhex(it[1].decode()), text)


class Parser:
    def __init__(self, module, text):
        self.module, self.text, self.tokens, self.at = module, text, TOKEN.findall(text) + [""], 0

    @property
    def next(self):
        return self.tokens[self.at]

    def take(self, expected=None):
        self.at += 1
        if expected not in (None, self.tokens[self.at - 1]):
            raise NotImplementedError(f"`{expected}` is missing at token {self.at} of `{self.text}`")
        return self.tokens[self.at - 1]

    def skip(self, token):
        self.at += (found := self.next == token)
        return found

    def listed(self, item, closing):
        items = []
        while not self.skip(closing):
            items.append(item())
            self.skip(",")
        return items

    def is_at_type(self):
        return self.next in PLAIN or self.next in CLOSING or re.fullmatch(r"i\d+|%.*", self.next)

    def type(self):
        first = self.take()
        if first in "<[":
            count, _, element = int(self.take()), self.take("x"), self.type()
            self.take(CLOSING[first])
            return sequence("vector" if first == "<" else "array", count, element)
        if first in CLOSING:
            fields = tuple(self.listed(self.type, CLOSING[first]))
            text = f"{first} {', '.join(it.text for it in fields)} {CLOSING[first]}"
            return Type("struct", text, fields=fields, is_packed=first == "<{")
        return self.module.named_type(first) if first[0] == "%" else plain(first)

    def attributes(self, is_at_end):
        found = {}
        while not is_at_end():
            name = self.take()
            if name == "align":
                found[name] = int(self.take())
            elif name in ("byval", "sret", "elementtype"):
                found[name] = (self.take("("), self.type(), self.take(")"))[1]
            else:
                start, depth = self.at, self.skip("(")
                while depth:
                    depth += {"(": 1, ")": -1}.get(self.take(), 0)
                found[name] = self.tokens[start + 1 : self.at - 1]
        return found

    def is_at_value(self):
        it = self.next
        words = [*CONSTANTS, *CASTS, *BINARY, "getelementptr", "true", "false", "splat"]
        return it in words or it in CLOSING or it[:1] in "%@!-,)" or it[0].isdigit() or it.startswith(('c"', "f0x"))

    def value(self, type_, attributes={}):
        first = self.take()
        if first[0] in "%@":
            kind, value = "local" if first[0] == "%" else "global", first[1:].strip('"')
        elif first in CONSTANTS:
            kind, value = CONSTANTS[first], None
        elif type_.kind == "metadata":
            kind, value = "zero", None
        elif first.startswith('c"'):
            kind, value = "bytes", unescaped(first[2:-1].encode())
        elif first in CLOSING:
            kind, value = "members", self.listed(self.operand, CLOSING[first])
        elif first == "splat":
            kind, value = "members", [(self.take("("), self.operand(), self.take(")"))[1]] * type_.count
        elif type_.kind == "float":
            packed = lambda: struct.pack({32: ">f", 64: ">d"}[type_.bits], float(first)).hex()
            kind, value = "int", int(first[3:] if first.startswith("f0x") else packed(), 16)
        elif first[0].isalpha() and first not in ("true", "false"):
            kind, value = "expression", self.instruction(first, is_constant=True)
        else:
            kind, value = "int", {"true": 1, "false": 0}.get(first) if first.isalpha() else int(first)
        return Operand(type_, kind, value, attributes)

    def operand(self):
        type_ = self.type()
        return self.value(type_, self.attributes(self.is_at_value))

    def operands(self):
        found = [self.operand()]
        while self.skip(","):
            if not self.is_at_type():
                self.at -= 1
                break
            found.append(self.operand())
        return found

    def label(self):
        return (self.skip(","), self.take("label"), self.take())[2][1:].strip('"')

    def statement(self):
        result = (self.take()[1:].strip('"'), self.take("="))[0] if self.next[0] == "%" else None
        it = self.instruction(self.take())
        it.result = result
        while self.next:
            word = self.take()
            if word == "align":
                it.align = int(self.take())
            elif word[0] == "!" and self.next[:1] == "!":
                it.metadata[word[1:]] = self.take()
            elif word == "[":
                raise NotImplementedError(f"an operand bundle in `{self.text}`")
        return it

    def instruction(self, opcode, is_constant=False):
        opcode = self.take() if opcode in ("tail", "notail", "musttail") else opcode
        it, flags = Instruction(opcode, self.text), set()
        while self.next in FLAGS:
            flags.add(self.take())
        it.flags = frozenset(flags)
        if is_constant:
            self.take("(")
        if opcode in BINARY or opcode[1:] == "cmp":
            it.detail = self.take() if opcode[1:] == "cmp" else None
            first, _ = self.operand(), self.take(",")
            it.operands = [first, self.operand() if is_constant else self.value(first.type)]
            it.type = first.type
            if it.detail:
                it.type = sequence("vector", it.type.count, plain("i1")) if it.type.count else plain("i1")
        elif opcode in CASTS:
            it.operands, _, it.type = [self.operand()], self.take("to"), self.type()
        elif opcode == "alloca":
            it.detail, it.type = self.type(), plain("ptr")
            if self.tokens[self.at + 1] != "align":
                raise NotImplementedError(self.text)
        elif opcode in ("load", "getelementptr"):
            it.detail, _, it.operands = self.type(), self.take(","), self.operands()
            it.type = it.detail if opcode == "load" else it.operands[0].type
        elif opcode in ("extractvalue", "insertvalue"):
            it.operands, offset = self.operands(), 0
            member = it.operands[0].type
            while self.next == "," and self.tokens[self.at + 1].isdigit():
                at, member = member.member(int((self.take(), self.take())[1]))
                offset += at
            it.detail, it.type = offset, member if opcode == "extractvalue" else it.operands[0].type
        elif opcode in ("store", "select", "freeze", "extractelement", "insertelement", "shufflevector"):
            it.operands = self.operands()
            it.type = it.operands[opcode == "select"].type
            if opcode == "extractelement":
                it.type = it.type.element
            elif opcode == "shufflevector":
                mask = it.operands.pop()
                it.type = sequence("vector", mask.type.count, it.type.element)
                it.detail = [0] * mask.type.count if mask.kind == "zero" else [lane.value for lane in mask.value]
        elif opcode == "phi":
            it.type, it.detail = self.type(), []
            while self.skip("["):
                it.operands.append(self.value(it.type))
                it.detail.append((self.take(","), self.take()[1:].strip('"'), self.take("]"), self.skip(","))[1])
        elif opcode == "br":
            it.operands = [] if self.next == "label" else [self.operand()]
            it.detail = [self.label() for _ in range(1 + len(it.operands))]
        elif opcode == "switch":
            it.operands, otherwise, _ = [self.operand()], self.label(), self.take("[")
            cases = self.listed(lambda: (self.operand(), self.label()), "]")
            it.operands += [value for value, _ in cases]
            it.detail = [label for _, label in cases] + [otherwise]
        elif opcode == "ret":
            it.operands = [] if self.skip("void") else [self.operand()]
        elif opcode == "call":
            it.attributes, it.type = self.attributes(self.is_at_type), self.type()
            if self.skip("asm"):
                self.attributes(lambda: self.next[0] == '"')
                template, _, constraints = self.take()[1:-1], self.take(","), self.take()[1:-1]
                it.detail = Operand(plain("ptr"), "asm", (unescaped(template.encode()).decode(), constraints))
            else:
                it.detail = self.value(plain("ptr"))
            self.take("(")
            it.operands = self.listed(self.operand, ")")
        elif opcode not in ("unreachable", "resume"):
            raise NotImplementedError(f"cannot parse `{self.text}`")
        if is_constant:
            self.take(")")
        return it


class Function:
    def __init__(self, module, name, lines):
        self.module, self.name = module, name
        head = Parser(module, lines[0])
        self.attributes, self.type = head.attributes(head.is_at_type), head.type()
        head.take(), head.take("(")
        self.parameters = head.listed(head.operand, ")")
        group = next((it for it in head.tokens[head.at :] if it[:1] == "#"), None)
        self.features = set(re.findall(r'[",]\+([\w.]+)', module.attribute_groups.get(group, "")))
        node = head.tokens[head.tokens.index("!dbg") + 1] if "!dbg" in head.tokens else None
        self.location, self.source_name = (
            (module.location(node), module.field_of(node, "name")) if node else (None, name)
        )
        label, pending = str(sum(it.value.isdigit() for it in self.parameters)), ""
        # In optimized code: by block and variable, the values that have its parts at the start.
        self.blocks, self.variables = {}, {}
        for line in lines[1:]:
            if found := re.match(r'"?([-\w.$]+)"?:', line):
                label = found[1]
            elif found := re.match(
                r" +#dbg_value\(.* %(\S+), (!\d+), \S+\((?:DW_OP_LLVM_fragment, (\d+), \d+)?\),", line
            ):
                if all(it.opcode == "phi" for it in self.blocks.get(label, ())):
                    parts = self.variables.setdefault((label, module.field_of(found[2], "name")), {})
                    parts[int(found[3] or 0)] = found[1]
            elif line.startswith("  ") and not line.startswith("    #dbg"):
                pending += line
                if not pending.startswith("  switch") or line.startswith("  ]"):
                    self.blocks.setdefault(label, []).append(self.parsed(pending.strip()))
                    pending = ""
        self.entry, code = next(iter(self.blocks)), [it for block in self.blocks.values() for it in block]
        # Variables that do not live from the start, and values that may be discarded.
        self.scoped = {it.operands[0].value for it in code if "@llvm.lifetime.start" in it.text}
        self.optional = {a.value for it in code if it.opcode == "select" for a in it.operands[1:] if a.kind == "local"}
        for it in reversed(code):
            if "@llvm.prefetch" in it.text or it.opcode in ("trunc", "getelementptr") and it.result in self.optional:
                self.optional.add(it.operands[0].value)

    def parsed(self, text):
        """What is not understood only matters if it is run."""
        try:
            return Parser(self.module, text).statement()
        except (NotImplementedError, TypeError, ValueError):
            return Instruction("unknown", text)

    def successors(self, label):
        last = self.blocks[label][-1]
        if last.opcode == "br" and last.operands and last.operands[0].kind == "int":
            return [last.detail[1 - last.operands[0].value]]
        return last.detail if last.opcode in ("br", "switch") else []

    @cached_property
    def order(self):
        """Of the blocks: each comes after all that lead to it, but for loops, and behind the loops that it leaves."""
        finished, seen = [], {self.entry}
        stack = [(self.entry, iter(self.successors(self.entry)[::-1]))]
        while stack:
            label = next(stack[-1][1], None)
            if label is None:
                finished.append(stack.pop()[0])
            elif label not in seen:
                seen.add(label)
                stack.append((label, iter(self.successors(label)[::-1])))
        return {label: index for index, label in enumerate(reversed(finished))}

    @cached_property
    def loop_heads(self):
        return {to for it in self.order for to in self.successors(it) if self.order[to] <= self.order[it]}

    @cached_property
    def meeting_points(self):
        """For each block from which the function can return, the first through which all ways to do so lead."""
        behind = {it: {it} for it in self.order if self.blocks[it][-1].opcode == "ret"}
        is_stable = False
        while not is_stable:
            is_stable = True
            for label in sorted(self.order, key=self.order.get, reverse=True):
                if sets := [behind[it] for it in self.successors(label) if it in behind]:
                    new = {label} | set.intersection(*sets)
                    is_stable &= behind.get(label) == new
                    behind[label] = new
        return {it: max(behind[it] - {it}, key=lambda other: len(behind[other]), default=None) for it in behind}


class Module:
    def __init__(self, path, target, is_optimized=False):
        self.path, self.target, self.lines = path, target, Path(path).read_text().split("\n")
        self.is_optimized = is_optimized
        self.definitions, self.bodies, self.metadata, self.attribute_groups, self.endless = {}, {}, {}, {}, set()
        self.declared = set()
        for number, line in enumerate(self.lines):
            if line.startswith(("define ", "declare ")):
                name = re.search(r'@("[^"]*"|[-\w.$]+)', line)[1].strip('"')
                self.declared.add(name)
                if line[2] == "f":
                    self.bodies[name] = number
                elif any("noreturn" in it for it in self.lines[number - 2 : number] if it.startswith("; Function")):
                    self.endless.add(name)
            elif line.startswith(("%", "@", "!", "attributes #")):
                name, _, text = line.removeprefix("attributes ").partition(" = ")
                {"!": self.metadata, "#": self.attribute_groups}.get(name[0], self.definitions)[name] = text

    @lru_cache(None)
    def named_type(self, name):
        return Parser(self, self.definitions[name].removeprefix("type ")).type()

    @lru_cache(None)
    def function(self, name):
        start = self.bodies[name]
        return Function(self, name, self.lines[start : self.lines.index("}", start)])

    @lru_cache(None)
    def variable(self, name):
        """The initial value, the alignment, and whether it is constant."""
        parser = Parser(self, self.definitions.get(f"@{name}") or self.definitions[f'@"{name}"'])
        is_constant = "constant" in parser.attributes(parser.is_at_type)
        initial = parser.operand()
        return initial, int(parser.tokens[parser.tokens.index("align", parser.at) + 1]), is_constant

    def field_of(self, node, name):
        found = re.search(rf'\b{name}: ("[^"]*"|[^,)]+)', self.metadata[node])
        return found and found[1].strip('"')

    @lru_cache(None)
    def location(self, node, is_innermost=False):
        """File and line, normally in the function that the code was inlined into."""
        while not is_innermost and (outer := self.field_of(node, "inlinedAt")):
            node = outer
        line = int(self.field_of(node, "line") or 0)
        while not (file := self.field_of(node, "file")):
            node = self.field_of(node, "scope")
        return Path(self.field_of(file, "directory"), self.field_of(file, "filename")), line

    def layout(self, name):
        """Of a struct: size, alignment, and `(offset, size)` by field. The name has its namespace: `inflate::Sheet`."""
        scopes, name = re.fullmatch(r"((?:\w+::)*)(.*)", name).groups()
        path = lambda it: f'{path(self.field_of(it, "scope"))}{self.field_of(it, "name")}::' if it in self.metadata else "::"
        [node] = [
            it
            for it, text in self.metadata.items()
            if f'structure_type, name: "{name}", ' in text and path(self.field_of(it, "scope")).endswith("::" + scopes)
        ]
        number = lambda it, what: int(self.field_of(it, what) or 0) // 8
        members = re.findall(r"!\d+", self.metadata[self.field_of(node, "elements")])
        fields = {self.field_of(it, "name"): (number(it, "offset"), number(it, "size")) for it in members}
        return number(node, "size"), number(node, "align"), fields
