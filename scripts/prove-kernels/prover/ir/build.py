"""The LLVM IR for the current sources, as the compilers hand it to the optimizer."""

import os
import re
import zlib

from ..build import BUILD, FLAGS, ROOT, TARGETS, Probe, export_only, fingerprint, patched_copy, run
from .parse import Module

CPUS = FLAGS["clang"]
CLANG_FLAGS = [*FLAGS["clang"]["all"], "-w", f"-I{ROOT}/vendor/highway", f"-I{ROOT}/src/jsc/bindings"]


def clang_module(arch, source, is_optimized=False):
    out = BUILD / arch / f"{os.path.basename(source)}{'.optimized' * is_optimized}.ll"
    out.parent.mkdir(parents=True, exist_ok=True)
    flags = ["-g", "-fno-discard-value-names", *["-Xclang", "-disable-llvm-passes"] * (not is_optimized)]
    flags += FLAGS["files"][out.stem] if source.startswith("src/") else []
    run(
        "clang++",
        f"--target={TARGETS[arch]}",
        CPUS[arch],
        *CLANG_FLAGS,
        *flags,
        "-S",
        "-emit-llvm",
        ROOT / source,
        "-o",
        out,
    )
    fingerprint(out)
    return Module(out, arch, is_optimized)


def rust_module(arch, items, *flags, crate="bun_highway", source="src/highway", sites=(), not_inlined=(), edits={}):
    """From a copy of `source`, with `items[file]` at the end of the files. Functions in some files stay calls."""
    flags += tuple(os.environ.get("PROVE_RUSTFLAGS", "").split())
    out = BUILD / arch / f"{crate}.ir{''.join(flags)}-{zlib.crc32(repr([items, edits, not_inlined]).encode()):x}"
    wrapper = patched_copy(out, [Probe(it, {}, items.get(it, ""), edits.get(it, {})) for it in items | edits], sites, source)
    export_only(out, items)
    for file in not_inlined:
        path = out / "src" / file
        path.write_text(re.sub(r"#\[inline(\(always\))?\]", "#[inline(never)]", path.read_text()))
    env = os.environ | {"RUSTC_WORKSPACE_WRAPPER": str(wrapper), "CARGO_TARGET_DIR": str(BUILD / "cargo")}
    cargo = ["cargo", "rustc", "-p", crate, "--lib", "--release", "--target", TARGETS[arch], "--"]
    flags += ("-Cno-prepopulate-passes", "-Cdebuginfo=2", "-Zfewer-names=no", *FLAGS["rustc"]["all"], FLAGS["rustc"][arch])
    run(*cargo, *flags, f"--emit=llvm-ir={out}/crate.ll", cwd=ROOT, env=env)
    fingerprint(out / "crate.ll")
    return Module(out / "crate.ll", arch)
