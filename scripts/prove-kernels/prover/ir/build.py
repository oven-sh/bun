"""The LLVM IR for the current sources, as the compilers hand it to the optimizer."""

import os
import re
import zlib

from ..build import BUILD, ROOT, TARGETS, Probe, patched_copy, run
from .parse import Module

# Those of scripts/build/flags.ts that matter.
CPUS = {"x64": ("-march=nehalem", "-Ctarget-cpu=nehalem"), "arm64": ("-march=armv8-a+crc", "-Ctarget-feature=+crc")}
CLANG_FLAGS = "-std=gnu++23 -O3 -DNDEBUG -fno-exceptions -fno-rtti -fno-omit-frame-pointer -fno-pic -fconstexpr-steps=6000000 -w".split()
CLANG_FLAGS += ["-DHWY_STATIC_DEFINE", "-DHWY_DISABLED_TARGETS=HWY_ALL_SVE-HWY_SVE2_128"]
CLANG_FLAGS += [f"-I{ROOT}/vendor/highway", f"-I{ROOT}/src/jsc/bindings"]
# Others have the flag too, but they get by without it.
WRAPPING = ["highway_brotli_quick.cpp", "highway_deflate.cpp", "highway_zstd_ladder.cpp"]


def clang_module(arch, source, is_optimized=False):
    out = BUILD / arch / f"{os.path.basename(source)}{'.optimized' * is_optimized}.ll"
    out.parent.mkdir(parents=True, exist_ok=True)
    flags = ["-g", "-fno-discard-value-names", *["-Xclang", "-disable-llvm-passes"] * (not is_optimized)]
    flags += ["-fwrapv-pointer"] * (os.path.basename(source) in WRAPPING + ["highway_inflate.cpp"] * is_optimized)
    flags += ["-fwrapv"] * str(source).endswith(("highway_brotli_quick.cpp", "highway_zstd_ladder.cpp"))
    run(
        "clang++",
        f"--target={TARGETS[arch]}",
        CPUS[arch][0],
        *CLANG_FLAGS,
        *flags,
        "-S",
        "-emit-llvm",
        ROOT / source,
        "-o",
        out,
    )
    return Module(out, arch, is_optimized)


def rust_module(arch, items, *flags, crate="bun_highway", source="src/highway", sites=(), not_inlined=(), edits={}):
    """From a copy of `source`, with `items[file]` at the end of the files. Functions in some files stay calls."""
    flags += tuple(os.environ.get("PROVE_RUSTFLAGS", "").split())
    out = BUILD / arch / f"{crate}.ir{''.join(flags)}-{zlib.crc32(repr([items, edits, not_inlined]).encode()):x}"
    wrapper = patched_copy(out, [Probe(it, {}, items.get(it, ""), edits.get(it, {})) for it in items | edits], sites, source)
    for file in not_inlined:
        path = out / "src" / file
        path.write_text(re.sub(r"#\[inline(\(always\))?\]", "#[inline(never)]", path.read_text()))
    env = os.environ | {"RUSTC_WORKSPACE_WRAPPER": str(wrapper), "CARGO_TARGET_DIR": str(BUILD / "cargo")}
    cargo = ["cargo", "rustc", "-p", crate, "--lib", "--release", "--target", TARGETS[arch], "--", CPUS[arch][1]]
    flags += ("-Cno-prepopulate-passes", "-Cdebuginfo=2", "-Zfewer-names=no")
    run(*cargo, *flags, f"--emit=llvm-ir={out}/crate.ll", cwd=ROOT, env=env)
    return Module(out / "crate.ll", arch)
