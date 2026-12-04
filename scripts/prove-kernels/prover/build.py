"""Compiles the current sources, and finds the code, the statics and the layouts in the result."""

import json
import os
import re
import shutil
import struct
import subprocess
import sys
from dataclasses import dataclass, field
from functools import cache
from itertools import islice
from pathlib import Path

from elftools.elf.elffile import ELFFile

from .proved import hashed

ROOT = Path(__file__).resolve().parents[3]
BUILD = Path(os.environ.get("PROVE_BUILD_DIR", ROOT / "build" / "prove-kernels"))
# test/internal/source-lints/prove-kernels-flags.test.ts compares them with those of the build.
FLAGS = json.loads(Path(__file__).with_name("flags.json").read_text())
TARGETS = {"x64": "x86_64-unknown-linux-gnu", "arm64": "aarch64-unknown-linux-gnu"}


@dataclass
class Probe:
    """Constant expressions, and any other items, that are compiled at the end of a copy of `file`."""

    file: str
    values: dict[str, str]
    items: str = ""
    # What to replace in the copy.
    edits: dict[str, str] = field(default_factory=dict)

    @property
    def symbol(self):
        return "PROBE_" + re.sub(r"\W", "_", self.file)

    def source(self):
        values = ", ".join(f"({it}) as u64" for it in self.values.values())
        static = f"static {self.symbol}: [u64; {len(self.values)}] = [{values}];"
        return f"\n#[unsafe(no_mangle)]\n{static}\n{self.items}\n"


@dataclass
class Site:
    """Where the source tells what symbols of specifications stand for: at the `asm!` of a function, or its start."""

    # `<file>:<function>`
    name: str
    witnesses: dict[str, str]
    # Those whose witnesses count as well.
    callers: tuple = ()
    has_fixed_registers: bool = True

    def patch(self, text, index, trap):
        """The last function with that name."""
        *_, start = re.finditer(rf"^( *)[\w() ]*fn {self.name.partition(':')[2]}\b.*?\{{\n", text, re.M | re.S)
        end = text.index(f"\n{start[1]}}}\n", start.end())
        calls = "".join(f"crate::prove_witness({witness_index(a)}, ({b}) as u64);\n" for a, b in self.witnesses.items())
        mark = lambda is_exit: f'"{trap}", ".byte 80, 75, {index}, {is_exit}",\n' if trap else ""
        block = r"^((?: *#\[[^\n]*\n)? *[\w:]*asm\w*!\(\n)(.*?)^(?= *(\w+ = |in\(|out\(|inout\())"
        marked = lambda it: calls + it[1] + mark(0) + it[2] + mark(1)
        body, count = re.subn(block, marked, text[start.end() : end], flags=re.M | re.S)
        return text[: start.end()] + (body if count else calls + body) + text[end:]


_witnesses = {}


def witness_index(symbol):
    return _witnesses.setdefault(symbol, len(_witnesses))


@dataclass
class Code:
    """An `asm!` block with what it declares to the compiler, or a function."""

    name: str
    function: str
    start: int
    end: int
    labels: dict[str, int] = field(default_factory=dict)
    is_function: bool = False
    align: int = 1
    # Registers by operand number, as allocated.
    operands: list[str] = field(default_factory=list)
    # Registers with how many bytes of them are defined.
    inputs: dict[str, int] = field(default_factory=dict)
    clobbers: set[str] = field(default_factory=set)
    may_use_stack: bool = True
    # It computes the addresses of places in it.
    has_fixed_layout: bool = False
    # Of the processor, as enabled for the function.
    features: set[str] = field(default_factory=set)


def run(*command, **options):
    done = subprocess.run([str(it) for it in command], capture_output=True, text=True, **options)
    if done.returncode:
        sys.exit(f"{' '.join(map(str, command))}\n{done.stdout}{done.stderr}")
    return done.stdout


def compilers():
    return run("rustc", "-V", cwd=ROOT) + run("clang", "-dumpversion")


def head(lines, start):
    """Of a function."""
    return list(islice((it for it in islice(lines, start - 1, None) if not it.lstrip().startswith("//")), 3))


# With the files that the code is from.
fingerprints = {}


def fingerprint(ir):
    """Notes a hash of what proofs get to see of a file. Lines of the sources count by their text and order."""
    text = Path(ir).read_text()
    nodes, places = dict(re.findall(r"^(!\d+) = (.*)", text, re.M)), {}
    field = lambda node, name: (re.search(rf'\b{name}: "?([^",)]*)', nodes[node]) or [0, 0])[1]
    file_of = cache(lambda node: field(node, "file") or file_of(field(node, "scope")))
    path = cache(lambda file: Path(field(file, "directory"), field(file, "filename")))
    lines = cache(lambda file: file.read_text().split("\n") if file.exists() else [])
    for node, it in nodes.items():
        if re.match(r"(distinct )?!DI(Location|Subprogram)\(", it) and (line := int(field(node, "line"))):
            places.setdefault((path(file_of(node)), line), []).append(node)
    parts = [re.sub(r"^!\d+ = .*\n", "", text, flags=re.M)]
    for (file, line), found in sorted(places.items()):
        parts += [found, *(it.strip() for it in lines(file)[line - 1 : line])]
        parts += head(lines(file), line) if any("Subprogram" in nodes[it] for it in found) else []
    nodes |= dict.fromkeys(re.findall(r"(?:!srcloc |!llvm.ident = !\{)(!\d+)", text), "")
    incidental = r'\b(line|column|scopeLine): [1-9]\d*|\b(checksum|producer): "[^"]*"|(?<=\w):\d+:\d+\)'
    parts.append(re.sub(incidental, "", "\n".join(nodes.values())))
    fingerprints[hashed(*parts).hex()] = {str(it[0]) for it in places}


def patched_copy(out, probes, sites, source="src/highway", traps=None):
    """Returns a wrapper for rustc that takes it in place of `source`."""
    shutil.rmtree(out, ignore_errors=True)
    shutil.copytree(ROOT / source, out / "src", copy_function=shutil.copy)
    callers = {it.name: it for site in sites for it in site.callers}
    for index, site in enumerate([*sites, *callers.values()]):
        file = out / "src" / site.name.partition(":")[0]
        file.write_text(site.patch(file.read_text(), index, {"x64": "ud2; ud2", "arm64": "udf #0"}.get(traps)))
    declaration = 'unsafe extern "C" { pub safe fn prove_witness(index: u64, value: u64); }'
    for probe in [*probes, Probe("lib.rs", {}, declaration)]:
        text = (file := out / "src" / probe.file).read_text()
        for old, new in probe.edits.items():
            assert text.count(old) == 1, old
            text = text.replace(old, new)
        file.write_text(text + probe.source())
    wrapper = out / "rustc.sh"
    swap = f'case "$a" in {source}/lib.rs | */{source}/lib.rs) a={out}/src/lib.rs; set -- "$@" --cap-lints=allow;;'
    # It gets into all symbols, and cargo derives it from paths.
    swap += " metadata=*) a=metadata=$CARGO_PKG_VERSION;; esac"
    wrapper.write_text(f'#!/bin/sh\nfor a; do shift; {swap}; set -- "$@" "$a"; done\nexec "$@"\n')
    wrapper.chmod(0o755)
    return wrapper


def export_only(out, files):
    """The modules with these files. What they do not need is left out, so that a change to it makes no difference."""
    lib, wanted = out / "src" / "lib.rs", {re.match(r"\w+", it)[0] for it in files}
    text = re.sub(rf"^pub (?!(mod|use) ({'|'.join(wanted)})\b)", "pub(crate) ", lib.read_text(), flags=re.M)
    others = {it: {it} for it in re.findall(r"\bmod (\w+);", text)}
    others |= {a: {a, *re.findall(r"\w+", b)} for a, b in re.findall(r"^pub\S* use (\w+)::([^;]*)", text, re.M)}
    wanted |= {it for it in others if re.search(rf"^ .*\b{it}::", text, re.M)}
    while wanted:
        others = {a: b for a, b in others.items() if a not in wanted}
        sources = [it for name in wanted for tail in (".rs", "/**/*.rs") for it in lib.parent.glob(name + tail)]
        paths = re.findall(r"\bcrate::[^;(]*", "".join(it.read_text() for it in sources))
        wanted = {a for a, b in others.items() if b & set(re.findall(r"\w+", " ".join(paths)))}
    lib.write_text(re.sub(rf"^(pub\(crate\) )?(mod|use) ({'|'.join(others)})\b[^;]*;", "", text, flags=re.M))


def rust_image(arch, probes, crate="bun_highway", source="src/highway"):
    """`crate` as cargo builds it for a release, from a copy of `source` with the probes."""
    out = BUILD / arch / crate
    wrapper = patched_copy(out, probes, [], source)
    export_only(out, [it.file for it in probes])
    env = os.environ | {"RUSTC_WORKSPACE_WRAPPER": str(wrapper), "CARGO_TARGET_DIR": str(BUILD / "cargo")}
    cargo = ["cargo", "rustc", "-p", crate, "--lib", "--release", "--target", TARGETS[arch], "--"]
    flags = [*FLAGS["rustc"]["all"], FLAGS["rustc"][arch]]
    run(*cargo, *flags, f"--emit=llvm-ir={out}/crate.ll,obj={out}/rustc.o", cwd=ROOT, env=env)
    image = Image(arch, out / "crate.ll", out / "rustc.o")
    baseline = run("rustc", "--print=cfg", "--target", TARGETS[arch], flags[-1], cwd=ROOT)
    for features in image.features.values():
        features.update(re.findall(r'target_feature="(.*)"', baseline))
    for probe in probes:
        data = image.static(probe.symbol)[1]
        image.values |= zip(probe.values, struct.unpack(f"<{len(probe.values)}Q", data))
    return image


@cache
def rust_object(target, crate="bun_highway"):
    out = BUILD / f"{target}.o"
    env = os.environ | {"RUSTC_WORKSPACE_WRAPPER": str(patched_copy(BUILD / target, [], []))}
    cargo = ["cargo", "rustc", "-p", crate, "--lib", "--release", "--target", target, "--target-dir", BUILD / "cargo"]
    run(*cargo, "--", "-Cforce-frame-pointers=yes", f"--emit=obj={out}", cwd=ROOT, env=env)
    return out


def clang_image(arch, source, *flags):
    """C or C++."""
    out = BUILD / arch / Path(source).name
    out.mkdir(parents=True, exist_ok=True)
    clang = ["clang", f"--target={TARGETS[arch]}", "-O2", "-g1", "-fno-pic", "-ffunction-sections", *flags]
    run(*clang, "-S", "-emit-llvm", ROOT / source, "-o", out / "unit.ll")
    run(*clang, "-c", ROOT / source, "-o", out / "clang.o")
    return Image(arch, out / "unit.ll", out / "clang.o")


ASM_CALL = re.compile(r'call (.*?) asm ([a-z ]*)"([^"]*)", "([^"]*)"\((.*)\)[^)]*!dbg (!\d+)')
LABEL = re.compile(r"^\s*(\d[\w\\()]*):")


def type_size(name):
    if vector := re.match(r"<(\d+) x (\w+)>", name):
        return int(vector[1]) * type_size(vector[2])
    name = name.split()[0]
    return {"ptr": 8, "float": 4, "double": 8}.get(name) or int(name[1:]) // 8


def split_arguments(text):
    parts, depth = [""], 0
    for char in text:
        depth += (char in "(<[{") - (char in ")>]}")
        if char == "," and depth == 0:
            parts.append("")
        else:
            parts[-1] += char
    return [it.strip() for it in parts if it.strip()]


def note(address, text):
    return f'.pushsection .prove, ""\n.quad {address}\n.asciz "{text}"\n.popsection'


class Image:
    """LLVM IR, assembled and linked on its own. Each `asm!` block leaves notes on where it and its labels are."""

    def __init__(self, arch, ir, reference):
        """`reference` is the object that the compiler made of it."""
        self.values, self.reference = {}, reference
        fingerprint(ir)
        lines = ir.read_text().split("\n")
        metadata = dict(it.split(" = ", 1) for it in lines if re.match(r"!\d+ = ", it))
        attributes = dict(it.split(" = ", 1) for it in lines if it.startswith("attributes #"))
        declared, function, self.features = [], None, {}
        for number, line in enumerate(lines):
            if line.startswith("define "):
                function = re.search(r'@"?([\w.$]+)', line)[1]
                group = re.search(r" (#\d+) ", line.rpartition(")")[2])[1]
                self.features[function] = set(re.findall(r'[",]\+([\w.]+)', attributes[f"attributes {group}"]))
            elif call := ASM_CALL.search(line):
                lines[number] = line[: call.start(3)] + self.noted(len(declared), call) + line[call.end(3) :]
                declared.append((self.source_function(metadata, call[6]), function, call))
        noted, self.path = ir.with_suffix(".noted.ll"), ir.with_suffix(".elf")
        noted.write_text("\n".join(lines))
        flags = ["-O2", "-Xclang", "-disable-llvm-passes", "-fno-pic", "-ffunction-sections", "-fdata-sections"]
        run("clang", f"--target={TARGETS[arch]}", *flags, "-Wa,-L", "-w", "-c", noted, "-o", ir.with_suffix(".o"))
        run("ld.lld", "--unresolved-symbols=ignore-all", "--discard-none", ir.with_suffix(".o"), "-o", self.path)

        elf = ELFFile(open(self.path, "rb"))
        self.segments = [(it["p_vaddr"], it.data()) for it in elf.iter_segments("PT_LOAD")]
        symbols = list(elf.get_section_by_name(".symtab").iter_symbols())
        demangled = run("llvm-cxxfilt", input="\n".join(it.name for it in symbols)).split("\n")
        self.symbols = {
            name: (it["st_value"], it["st_size"], it.name) for name, it in zip(demangled, symbols) if it.name
        }
        notes = elf.get_section_by_name(".prove")
        self.blocks = list(self.read_notes(notes.data() if notes else b"", declared))

    @staticmethod
    def noted(index, call):
        text = re.sub(r"\\([0-9A-F]{2}|\\)", lambda it: "\\" if it[1] == "\\" else chr(int(it[1], 16)), call[3])
        operands = [it for it in call[4].split(",") if not it.startswith("~")]
        names = " ".join(f"${{{at}}}" if re.fullmatch(r"=?&?[rxw]|\*m", it) else "-" for at, it in enumerate(operands))
        lines = ["98765:", note("98765b", f"start {index} {names}")]
        for line in text.split("\n"):
            if label := LABEL.match(line):
                glue = "\\()" if "\\" in label[1] else ""
                lines += [label[0], note(f"{label[1]}{glue}b", f"label {label[1]}"), line[label.end() :]]
            else:
                lines.append(line)
        lines += ["98765:", note("98765b", "end")]
        return re.sub(r'[\\"\n]', lambda it: f"\\{ord(it[0]):02X}", "\n".join(lines))

    @staticmethod
    def source_function(metadata, node):
        while "DISubprogram" not in metadata[node]:
            node = re.search(r"scope: (!\d+)", metadata[node])[1]
        file = metadata[re.search(r"file: (!\d+)", metadata[node])[1]]
        name = re.search(r'name: "([^"]*)"', metadata[node])[1]
        return re.search(r'filename: "(?:.*/src/)?([^"]*)"', file)[1] + ":" + name

    def read_notes(self, data, declared):
        at = 0
        while at < len(data):
            end = data.index(0, at + 8)
            address, words = struct.unpack_from("<Q", data, at)[0], data[at + 8 : end].decode().split()
            at = end + 1
            if words[0] == "start":
                name, function, call = declared[int(words[1])]
                block, labels = Code(name, function, address, 0, may_use_stack="alignstack" in call[2]), []
                block.features = self.features[function]
                arguments = iter(split_arguments(call[5]))
                for index, constraint in enumerate(call[4].split(",")):
                    fixed = re.search(r"\{(.+)\}", constraint)
                    if constraint.isdigit():
                        register = block.operands[int(constraint)]
                    else:
                        register = fixed[1] if fixed else words[2 + index]
                    block.operands.append(register)
                    if constraint[0] in "=~":
                        block.clobbers.add(register)
                    elif (size := type_size(next(arguments))) and register != "-":
                        block.inputs[register] = size
            elif words[0] == "label":
                labels.append((words[1], address))
            else:
                block.end = address
                for index, (label, address) in enumerate(labels):
                    same = [other for other, it in enumerate(labels) if it[0] == label]
                    block.labels[label if len(same) == 1 else f"{label}.{same.index(index)}"] = address
                yield block

    def read(self, address, size):
        start, data = next(it for it in self.segments if 0 <= address - it[0] <= len(it[1]) - size)
        return data[address - start : address - start + size]

    def symbol(self, suffix):
        [name] = [it for it in self.symbols if it.endswith(suffix)]
        return self.symbols[name]

    def static(self, suffix):
        address, size, _ = self.symbol(suffix)
        return address, self.read(address, size)

    def function(self, suffix, isa, argument_sizes, align=1):
        """With the symbols in it for labels. One that is naked has no `features` until they are added."""
        start, size, symbol = self.symbol(suffix)
        labels = {name: it[0] for name, it in self.symbols.items() if start <= it[0] < start + size}
        code = Code(suffix, symbol, start, start + size, labels, True, align)
        code.inputs, code.features = dict(zip(isa.ARGUMENTS, argument_sizes)), set(self.features.get(symbol, ()))
        code.clobbers = {*isa.REGISTERS, "memory"} - {*isa.CALLEE_SAVED}
        return code

    def asm_blocks(self, name):
        """All copies of those in the source function `<file>:<name>`."""
        found = [it for it in self.blocks if it.name == name]
        if not found:
            sys.exit(f"no asm block in {name}, only in {sorted({it.name for it in self.blocks})}")
        return found

    def copies_in(self, path, isa, code):
        """How often a file has the code, but for padding and relocations."""

        def listing(data, at, is_complete):
            found = []
            while not is_complete(found, at):
                it = isa.decode(data[at : at + 16], at)
                found, at = found + [it] * (it.mnemonic != "nop"), it.next
            return found

        def normalized(found):
            jump = lambda it: (it.mnemonic, sum(other.address < it.target for other in found))
            return [isa.relocated(it, 0, 0, 0).code if it.target is None else jump(it) for it in found]

        own, data = self.read(code.start, code.end - code.start), Path(path).read_bytes()
        ours = listing(own, 0, lambda _, at: at == len(own))
        first = [
            (it.code, isa.relocated(it, 0, 0, 0).code) for it in listing(own, 0, lambda _, at: at >= len(own[:13]))
        ]
        pattern = b".{0,15}?".join(re.escape(a) if a == b else b".{2,15}?" for a, b in first)
        differs = lambda found: found and found[-1].mnemonic != ours[len(found) - 1].mnemonic
        is_complete = lambda found, _: len(found) == len(ours) or differs(found)
        if code.has_fixed_layout:
            return data.count(own)
        starts = [it.start() for it in re.finditer(b"(?=%b)" % pattern, data, re.DOTALL)]
        return sum(normalized(listing(data, it, is_complete)) == normalized(ours) for it in starts)
