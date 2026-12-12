//! What a processor can do beyond what all of its kind can.
use crate::expr::*;
use crate::ir::{I32, I64, U8};
use crate::lex::*;
use crate::pp::{M_OBJ, M_UNDEF};
use crate::program::Options;
use crate::target::{Arch, System, Target};
use crate::types::T_INT;
use crate::*;
use std::collections::BTreeMap;
use std::sync::OnceLock;

pub(crate) type Features = u128;

pub(crate) const AVX: Features = 1;
pub(crate) const AVX2: Features = 2;
pub(crate) const AVX512F: Features = 4;
pub(crate) const AVX512BW: Features = 8;
pub(crate) const AVX512DQ: Features = 16;
pub(crate) const AVX512VL: Features = 32;
pub(crate) const F16C: Features = 64;
pub(crate) const AVX512FP16: Features = 128;
pub(crate) const FMA: Features = 256;
pub(crate) const SSE4_1: Features = 512;
pub(crate) const WITH_AVX512F: Features = AVX512F | AVX2 | AVX | F16C | FMA;
pub(crate) const BMI: Features = bit_of(OF_X64, "bmi");
pub(crate) const BMI2: Features = bit_of(OF_X64, "bmi2");
pub(crate) const LZCNT: Features = bit_of(OF_X64, "lzcnt");
pub(crate) const SHA: Features = bit_of(OF_X64, "sha");
pub(crate) const GFNI: Features = bit_of(OF_X64, "gfni");
pub(crate) const FP16: Features = 1;
// What a function asks of the compiler goes the same ways.
pub(crate) const UNOPTIMIZED: Features = 1 << 127;
pub(crate) const WRAPS: Features = 1 << 126;
/// Neither it nor its callers make use of what the other does.
pub(crate) const OPAQUE: Features = 1 << 125;
/// It may look at the state of the unit for floating point numbers, or change it.
pub(crate) const STRICT: Features = 1 << 124;
/// Until its callees have returned.
pub(crate) const KEEPS_FRAME: Features = 1 << 123;
/// Those who call it by its name keep their frames.
pub(crate) const HAS_TO_RETURN: Features = 1 << 122;
const LEAVES_VECTORS_ALONE: Features = 1 << 121;
pub(crate) const SHORT_ENUMS: Features = 1 << 120;
/// If a signed number overflows.
pub(crate) const TRAPS: Features = 1 << 119;
pub(crate) const FRAME_POINTER: Features = 1 << 118;
pub(crate) const NO_RED_ZONE: Features = 1 << 117;
const OF_PROCESSOR: Features = NO_RED_ZONE - 1;
const _: () = assert!(1 << OF_X64.len() <= NO_RED_ZONE && 1 << OF_ARM64.len() <= NO_RED_ZONE);
const _: () = assert!(bit_of(OF_X64, "xop") >> 64 == 0);
pub(crate) const DOTPROD: Features = bit_of(OF_ARM64, "dotprod");
pub(crate) const LSE: Features = bit_of(OF_ARM64, "lse");

const fn bit_of(lines: &[&str], name: &str) -> Features {
    let mut i = 0;
    loop {
        let line = lines[i].as_bytes();
        if let Some((first, [] | [b' ', ..])) = line.split_at_checked(name.len())
            && first.eq_ignore_ascii_case(name.as_bytes())
        {
            return 1 << i;
        }
        i += 1;
    }
}

/// Each with what it implies. The macro has the name in capitals.
const OF_X64: &[&str] = &[
    "avx sse4.2 xsave",
    "avx2 avx",
    "avx512f avx2 f16c fma",
    "avx512bw avx512f",
    "avx512dq avx512f",
    "avx512vl avx512f",
    "f16c avx",
    "avx512fp16 avx512bw avx512dq avx512vl",
    "fma avx",
    "sse4.1 ssse3",
    "abm lzcnt popcnt",
    "adx",
    "aes",
    "avx10.2 avx10.1",
    "avx512bf16 avx512bw",
    "avx512bitalg avx512bw",
    "avx512cd avx512f",
    "avx512er avx512f",
    "avx512ifma avx512f",
    "avx512pf avx512f",
    "avx512vbmi avx512bw",
    "avx512vbmi2 avx512bw",
    "avx512vnni avx512f",
    "avx512vp2intersect avx512f",
    "avx512vpopcntdq avx512f",
    "avxifma avx2",
    "avxneconvert avx2",
    "avxvnni avx2",
    "avxvnniint16 avx2",
    "avxvnniint8 avx2",
    "bmi",
    "bmi2",
    "clflushopt",
    "clwb",
    "crc32",
    "cx16",
    "fma4 avx sse4a",
    "fsgsbase",
    "gfni",
    "lzcnt",
    "movbe",
    "pclmul",
    "pku",
    "popcnt",
    "prfchw",
    "rdpid",
    "rdrnd",
    "rdseed",
    "rtm",
    "sahf",
    "sha",
    "sha512 avx2",
    "sm3 avx",
    "sm4 avx2",
    "sse3",
    "sse4.2 sse4.1 crc32 popcnt",
    "sse4a sse3",
    "ssse3 sse3",
    "tbm",
    "vaes avx aes",
    "vpclmulqdq avx pclmul",
    "xop fma4",
    "xsave",
    "xsavec xsave",
    "xsaveopt xsave",
    "xsaves xsave",
];
const PROCESSORS_OF_X64: &[&str] = &[
    "sse4 sse4.2",
    "cmpxchg16b cx16",
    "lahf_lm sahf",
    "osxsave xsave",
    "avx10.1 avx512bf16 avx512bitalg avx512cd avx512fp16 avx512ifma avx512vbmi avx512vbmi2 avx512vnni avx512vpopcntdq",
    "core2 ssse3 cx16 sahf",
    "x86-64-v2 sse4.2 cx16 sahf",
    "x86-64-v3 x86-64-v2 avx2 bmi bmi2 f16c fma lzcnt movbe",
    "x86-64-v4 x86-64-v3 avx512bw avx512cd avx512dq avx512vl",
    "nehalem x86-64-v2",
    "corei7 nehalem",
    "westmere nehalem pclmul",
    "sandybridge westmere avx xsaveopt",
    "corei7-avx sandybridge",
    "ivybridge sandybridge f16c fsgsbase rdrnd",
    "core-avx-i ivybridge",
    "haswell ivybridge x86-64-v3",
    "core-avx2 haswell",
    "broadwell haswell adx prfchw rdseed",
    "skylake broadwell aes clflushopt xsavec xsaves",
    "alderlake skylake avxvnni clwb gfni pku rdpid sha vaes vpclmulqdq",
    "skylake-avx512 skylake x86-64-v4 clwb pku",
    "skx skylake-avx512",
    "cascadelake skylake-avx512 avx512vnni",
    "cannonlake skylake x86-64-v4 avx512ifma avx512vbmi pku sha",
    "icelake-client cannonlake avx512bitalg avx512vbmi2 avx512vnni avx512vpopcntdq gfni rdpid vaes vpclmulqdq",
    "icelake-server icelake-client clwb",
    "tigerlake icelake-server avx512vp2intersect",
    "sapphirerapids icelake-server avx512bf16 avx512fp16 avxvnni",
    "znver1 skylake sha sse4a",
    "znver2 znver1 clwb rdpid",
    "znver3 znver2 pku vaes vpclmulqdq",
    "znver4 znver3 icelake-server avx512bf16",
    "znver5 znver4 avx512vp2intersect avxvnni",
    "nocona sse3 cx16",
    "penryn core2 sse4.1",
    "bonnell core2 movbe",
    "atom bonnell",
    "silvermont westmere movbe prfchw rdrnd",
    "slm silvermont",
    "goldmont silvermont aes clflushopt fsgsbase rdseed sha xsavec xsaveopt xsaves",
    "goldmont-plus goldmont rdpid",
    "tremont goldmont-plus clwb gfni",
    "knl broadwell avx512cd avx512er avx512pf",
    "knm knl avx512vpopcntdq",
    "cooperlake cascadelake avx512bf16",
    "rocketlake icelake-client",
    "raptorlake alderlake",
    "meteorlake alderlake",
    "gracemont alderlake",
    "arrowlake alderlake avxifma avxneconvert avxvnniint8",
    "arrowlake-s arrowlake avxvnniint16 sha512 sm3 sm4",
    "lunarlake arrowlake-s",
    "pantherlake arrowlake-s",
    "sierraforest arrowlake",
    "grandridge arrowlake",
    "clearwaterforest arrowlake-s",
    "emeraldrapids sapphirerapids",
    "graniterapids sapphirerapids",
    "graniterapids-d sapphirerapids",
    "diamondrapids sapphirerapids arrowlake-s avx10.2",
    "amdfam10 abm cx16 prfchw sahf sse4a",
    "barcelona amdfam10",
    "btver1 amdfam10 ssse3 xsave",
    "btver2 btver1 aes bmi f16c movbe pclmul xsaveopt",
    "bdver1 amdfam10 aes pclmul xop",
    "bdver2 bdver1 bmi f16c fma tbm",
    "bdver3 bdver2 fsgsbase xsaveopt",
    "bdver4 bdver3 avx2 bmi2 movbe rdrnd",
];
/// The macros have capitals, and lack `__ARM_FEATURE_`.
const OF_ARM64: &[&str] = &[
    "fp16 FP16_SCALAR_ARITHMETIC FP16_VECTOR_ARITHMETIC",
    "crc CRC32",
    "aes AES",
    "bf16 BF16 BF16_SCALAR_ARITHMETIC BF16_VECTOR_ARITHMETIC",
    "crypto aes sha2 CRYPTO",
    "dotprod DOTPROD",
    "faminmax FAMINMAX",
    "fcma COMPLEX",
    "fp16fml fp16 FP16_FML",
    "fp8",
    "frintts FRINT",
    "i8mm MATMUL_INT8",
    "jscvt JCVT",
    "lse ATOMICS",
    "rcpc RCPC",
    "rdm QRDMX",
    "sha2 SHA2",
    "sha3 sha2 SHA3 SHA512",
    "sm4 SM3 SM4",
];
const PROCESSORS_OF_ARM64: &[&str] = &[
    "rdma rdm",
    "armv8.1-a crc lse rdm",
    "armv8.2-a armv8.1-a",
    "armv8.3-a armv8.2-a fcma jscvt rcpc",
    "armv8.4-a armv8.3-a dotprod",
    "armv8.5-a armv8.4-a frintts",
    "armv8.6-a armv8.5-a bf16 i8mm",
    "armv9-a armv8.5-a fp16",
    "cortex-a53 crc",
    "cortex-a72 crc",
    "cortex-a76 armv8.2-a dotprod fp16 rcpc",
    "neoverse-n1 cortex-a76",
    "neoverse-v1 armv8.4-a bf16 fp16fml i8mm",
    "apple-m1 armv8.4-a crypto fp16fml frintts sha3",
    "apple-m2 apple-m1 bf16 i8mm",
    "apple-m3 apple-m2",
    "apple-m4 apple-m3",
    "armv8.7-a armv8.6-a",
    "armv8.8-a armv8.6-a",
    "armv8.9-a armv8.6-a",
    "armv9.1-a armv9-a armv8.6-a",
    "armv9.2-a armv9.1-a",
    "armv9.3-a armv9.1-a",
    "armv9.4-a armv9.1-a",
    "armv9.5-a armv9.1-a",
    "cortex-a35 crc",
    "cortex-a57 crc",
    "cortex-a73 crc",
    "cortex-a55 cortex-a76",
    "cortex-a75 cortex-a76",
    "cortex-a77 cortex-a76",
    "cortex-a78 cortex-a76",
    "cortex-x1 cortex-a76",
    "neoverse-e1 cortex-a76",
    "neoverse-n2 armv9.1-a fp16fml",
    "neoverse-n3 neoverse-n2",
    "neoverse-v2 neoverse-n2",
    "neoverse-v3 neoverse-n2",
    "neoverse-512tvb neoverse-v1",
    "cortex-a510 neoverse-n2",
    "cortex-a520 neoverse-n2",
    "cortex-a710 neoverse-n2",
    "cortex-a715 neoverse-n2",
    "cortex-a720 neoverse-n2",
    "cortex-x2 neoverse-n2",
    "cortex-x3 neoverse-n2",
    "cortex-x4 neoverse-n2",
    "cobalt-100 neoverse-n2",
    "grace neoverse-n2 crypto sha3 sm4",
    "ampere1 armv8.6-a crypto fp16 sha3",
    "ampere1a ampere1 sm4",
    "oryon-1 ampere1a crypto",
    "a64fx armv8.2-a fp16",
    "tsv110 armv8.2-a crypto fp16",
    "thunderx2t99 armv8.1-a crypto",
    "apple-a14 apple-m1",
    "apple-a15 apple-m2",
    "apple-a16 apple-m2",
    "apple-a17 apple-m2",
    "apple-a18 apple-m2",
];

/// A feature, and how the names of its instructions begin, without the `v` of VEX. A dot ends the name. The first that fits counts.
const INSTRUCTIONS_OF_X64: &[&str] = &[
    "f16c cvtph2ps. cvtps2ph.",
    "avxneconvert bcstne cvtnee cvtneo",
    "avx512bf16 cvtne2ps2bf16 cvtneps2bf16 dpbf16ps",
    "avx512vbmi permb permi2b permt2b pmultishiftqb",
    "avx512vbmi2 pcompressb pcompressw pexpandb pexpandw pshld pshrd",
    "avx512bitalg popcntb popcntw pshufbitqmb",
    "avx512vpopcntdq popcntd popcntq",
    "avx512vnni pdpbusd pdpwssd",
    "avxvnniint8 pdpb",
    "avxvnniint16 pdpw",
    "avx512ifma pmadd52",
    "avx512vp2intersect p2intersect",
    "avx512er exp2 rcp28 rsqrt28",
    "fma fmadd1 fmadd2 fmsub1 fmsub2 fnmadd1 fnmadd2 fnmsub1 fnmsub2 fmaddsub1 fmaddsub2 fmsubadd1 fmsubadd2",
    "fma4 fmadd fmsub fnmadd fnmsub",
    "aes aes",
    "pclmul pclmul",
    "gfni gf2p8",
    "sha512 sha512",
    "sha sha",
    "sm3 sm3",
    "sm4 sm4",
    "avx2 psllv psrlv psrav pblendd pbroadcast pmaskmov pgather gather perm2i permd permq permps permpd inserti extracti broadcasti",
    "sse4.1 ptest",
    "xop permil2",
    "avx perm",
    "bmi andn. bextr blsi. blsmsk blsr",
    "bmi2 bzhi mulx pdep pext. rorx sarx shlx shrx",
    "tbm blc blsfill blsic t1mskc tzmsk",
    "adx adcx adox",
    "movbe movbe",
    "sse4a extrq insertq movntss movntsd",
];
const INSTRUCTIONS_OF_ARM64: &[&str] = &[
    "dotprod sdot udot",
    "i8mm usdot sudot smmla ummla usmmla",
    "bf16 bfdot bfmmla bfmlal bfcvt",
    "aes aes",
    "sha2 sha1 sha256",
    "sha3 sha512 eor3 bcax rax1 xar",
    "sm4 sm3 sm4",
    "rdm sqrdmlah sqrdmlsh",
    "fcma fcmla fcadd",
    "jscvt fjcvtzs",
    "frintts frint32 frint64",
    "fp16fml fmlal fmlsl",
    "faminmax famax famin",
    "fp8 fscale",
];

/// With vectors of up to 16 bytes, and with wider ones. `avx512f` stands for all that `x86-64-v4` has beyond `x86-64-v3`.
pub(crate) fn needed_for_instructions(text: &[u8], takes_number: bool, arch: Arch) -> [u64; 2] {
    const IN_NAMES_OF_AVX10_2: &str =
        "bf16 bf8 hf8 ibs iubs dqs qqs sis minmax comx dpphps 2ps2phx";
    let (mut narrow, mut wide) = (0, (arch == Arch::X64) as Features * AVX);
    let own = |name: &[u8]| {
        let is_own = |line: &&str| words(line.as_bytes()).next() == Some(name);
        (tables(arch)[0].iter().position(is_own)).map_or(0, |it| 1 << it)
    };
    let has = |text: &[u8], part: &[u8]| bun_highway::narrow::memmem(text, part).is_some();
    for line in text.chunk_by(|_, &b| !matches!(b, b';' | b'|' | b'\n')) {
        let asks_for_vex = has(line, b"{vex}");
        let name = words(line).nth(asks_for_vex as usize).unwrap_or_default();
        let has_vex = arch == Arch::X64 && name.starts_with(b"v");
        let key = [&name[has_vex as usize..], b"."].concat();
        let fits = |line: &&&str| words(line.as_bytes()).skip(1).any(|it| key.starts_with(it));
        let table = match arch {
            Arch::X64 => INSTRUCTIONS_OF_X64,
            Arch::Arm64 => INSTRUCTIONS_OF_ARM64,
        };
        let listed = (table.iter().find(fits)).and_then(|it| words(it.as_bytes()).next());
        let takes_number = takes_number || has(line, b"$");
        let listed: &[u8] = match (listed.unwrap_or_default(), asks_for_vex) {
            (b"bmi", _) if takes_number => b"tbm",
            (b"avx512vnni", true) => b"avxvnni",
            (b"avx512ifma", true) => b"avxifma",
            (b"avx512bf16", true) => b"avxneconvert",
            (it, _) => it,
        };
        if arch == Arch::Arm64 {
            let converts = matches!(name, b"fcvt" | b"fcvtl" | b"fcvtl2" | b"fcvtn" | b"fcvtn2");
            let has_halves = [&b".4h"[..], b".8h", b"%h"].iter().any(|it| has(line, it));
            let computes = name.starts_with(b"f") || name.ends_with(b"cvtf");
            narrow |= own(listed)
                | ((computes && has_halves && !converts) as Features * FP16)
                | (has(line, b".1q") as Features * own(b"aes"));
            continue;
        }
        let [with_vex, with_xop, with_evex] = match has_vex {
            true => crate::asm::encodings_of(name),
            false => [false; 3],
        };
        let has_halves = has_vex
            && listed != b"f16c"
            && listed != b"avxneconvert"
            && ([&b"ph."[..], b"sh.", b"phx.", b"ph2", b"sh2", b"2sh"].iter())
                .any(|it| has(&key, it));
        let is_of_avx10_2 = has_vex
            && !matches!(listed, b"avx512bf16" | b"avxneconvert")
            && words(IN_NAMES_OF_AVX10_2.as_bytes()).any(|it| has(name, it));
        let needed = match () {
            () if with_xop => own(b"xop"),
            () if is_of_avx10_2 => own(b"avx10.2"),
            () if has_halves => AVX512FP16,
            () => own(listed),
        };
        let has_evex = name.starts_with(b"k")
            || has(line, b"%%k")
            || has(line, b" %r")
            || (matches!(name, b"vpermq" | b"vpermpd") && !takes_number)
            || (with_evex && !with_vex);
        narrow |= needed | (has_vex as Features * AVX) | (has_evex as Features * WITH_AVX512F);
        wide |= match listed {
            b"aes" => own(b"vaes"),
            b"pclmul" => own(b"vpclmulqdq"),
            b"" if matches!(name, b"vmpsadbw" | b"vmovntdqa") => AVX2,
            b"" if key.starts_with(b"p") && !with_xop => AVX2,
            _ => 0,
        };
    }
    [narrow as u64, (narrow | wide) as u64]
}

fn words(text: &[u8]) -> impl Iterator<Item = &[u8]> {
    let is_in_word = |c: &u8| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-' | b'_');
    (text.chunk_by(move |a, b| is_in_word(a) == is_in_word(b))).filter(move |it| is_in_word(&it[0]))
}

fn tables(arch: Arch) -> [&'static [&'static str]; 2] {
    match arch {
        Arch::X64 => [OF_X64, PROCESSORS_OF_X64],
        Arch::Arm64 => [OF_ARM64, PROCESSORS_OF_ARM64],
    }
}

/// With all that they imply.
fn named(name: &[u8], arch: Arch) -> Features {
    let [features, processors] = tables(arch);
    for (i, line) in features.iter().chain(processors).enumerate() {
        if let Some(implied @ ([] | [b' ', ..])) = line.as_bytes().strip_prefix(name) {
            let own = if i < features.len() { 1 << i } else { 0 };
            return words(implied).fold(own, |all, it| all | named(it, arch));
        }
    }
    0
}

/// `list` is something like `arch=haswell,no-bmi` or `armv8-a+crc`.
fn changed_by(list: &[u8], mut features: Features, arch: Arch, is_in_text: bool) -> Features {
    let mut is_tuning = false;
    for word in words(list) {
        let without = (word.strip_prefix(b"no-")).or_else(|| word.strip_prefix(b"no"));
        let without = without.filter(|_| word != b"nocona");
        if core::mem::replace(&mut is_tuning, word == b"tune") {
            continue;
        }
        match (word.strip_prefix(b"-f")).unwrap_or(word) {
            b"O0" | b"-O0" | b"0" => features |= UNOPTIMIZED,
            [b'O', ..] | [b'-', b'O', ..] => features &= !UNOPTIMIZED,
            b"wrapv" | b"no-strict-overflow" => features = features & !TRAPS | WRAPS,
            b"trapv" => features = features & !WRAPS | TRAPS,
            b"no-trapv" => features &= !TRAPS,
            b"rounding-math" | b"trapping-math" | b"signaling-nans" => features |= STRICT,
            b"noipa" => features |= OPAQUE,
            b"no-optimize-sibling-calls" => features |= KEEPS_FRAME,
            b"optimize-sibling-calls" => features &= !KEEPS_FRAME,
            b"not_tail_called" => features |= HAS_TO_RETURN,
            b"general-regs-only" => features |= LEAVES_VECTORS_ALONE,
            b"short-enums" => features |= SHORT_ENUMS,
            b"no-short-enums" => features &= !SHORT_ENUMS,
            b"arch" | b"cpu" if is_in_text => features &= !OF_PROCESSOR,
            b"nothing" => features &= !OF_PROCESSOR,
            _ => {}
        }
        let Some(name) = without else {
            features |= named(word, arch);
            continue;
        };
        let name = if name == b"sse4" { b"sse4.1" } else { name };
        let is_own = |line: &&str| words(line.as_bytes()).next() == Some(name);
        let own = tables(arch)[0].iter().position(is_own);
        for (i, line) in tables(arch)[0].iter().enumerate() {
            let implied = words(line.as_bytes())
                .next()
                .map_or(0, |it| named(it, arch));
            if own.is_some_and(|own| implied >> own & 1 != 0) {
                features &= !(1 << i);
            }
        }
    }
    features
}

fn macros_for(features: Features, arch: Arch) -> impl Iterator<Item = Vec<u8>> {
    let lines = tables(arch)[0].iter().enumerate();
    let lines = lines.filter(move |it| features >> it.0 & 1 != 0);
    lines.flat_map(move |(_, line)| -> Vec<Vec<u8>> {
        let mut words = words(line.as_bytes());
        match (arch, words.next().unwrap_or_default()) {
            (Arch::X64, b"cx16") => vec![b"__GCC_HAVE_SYNC_COMPARE_AND_SWAP_16".into()],
            (Arch::X64, b"sahf") => vec![b"__LAHF_SAHF__".into()],
            (Arch::X64, name) => {
                let name = name.iter().map(|c| match c {
                    b'.' => b'_',
                    _ => c.to_ascii_uppercase(),
                });
                vec![[b"__", &name.collect::<Vec<_>>()[..], b"__"].concat()]
            }
            (Arch::Arm64, _) => (words.filter(|it| it[0].is_ascii_uppercase()))
                .map(|it| [b"__ARM_FEATURE_", it].concat())
                .collect(),
        }
    })
}

/// What Bun itself cannot do without.
pub(crate) fn of_target(target: Target) -> Features {
    let name: &[u8] = match (target.arch, target.system) {
        (Arch::X64, _) => b"nehalem",
        (_, System::MacOs) => b"apple-m1",
        _ => b"crc",
    };
    named(name, target.arch)
}

pub(crate) fn of_this_machine() -> Features {
    macro_rules! detected { ($is:ident: $($theirs:tt $($ours:literal)?),*) => {
        [$((std::arch::$is!($theirs), [$($ours,)? $theirs][0])),*]
    } }
    #[cfg(target_arch = "x86_64")]
    let all = detected!(is_x86_feature_detected:
        "adx", "aes", "avx", "avx2", "avx512bf16", "avx512bitalg", "avx512bw", "avx512cd", "avx512dq", "avx512er", "avx512f", "avx512fp16",
        "avx512ifma", "avx512pf", "avxneconvert", "avxvnniint16", "avxvnniint8", "sha512", "sm3", "sm4",
        "avx512vbmi", "avx512vbmi2", "avx512vl", "avx512vnni", "avx512vp2intersect", "avx512vpopcntdq", "avxifma", "avxvnni", "bmi1" "bmi", "bmi2",
        "f16c", "fma", "gfni", "lzcnt", "movbe", "pclmulqdq" "pclmul", "rdrand" "rdrnd", "rdseed", "rtm", "sha", "sse4a", "tbm", "vaes",
        "vpclmulqdq", "xsave", "xsavec", "xsaveopt", "xsaves");
    #[cfg(target_arch = "aarch64")]
    let all = detected!(is_aarch64_feature_detected:
        "aes", "bf16", "dotprod", "fcma", "fhm" "fp16fml", "fp16", "frintts", "i8mm", "jsconv" "jscvt", "lse", "rcpc", "rdm", "sha2", "sha3", "sm4");
    #[cfg(target_arch = "x86_64")]
    let all = {
        let [[_, b, c, _], [_, _, extended, _]] = [7, 0x8000_0001].map(bun_highway::cpuid);
        let with_avx = extended * std::arch::is_x86_feature_detected!("avx") as u32;
        let more = [
            (b, 0, "fsgsbase"),
            (b, 23, "clflushopt"),
            (b, 24, "clwb"),
            (c, 4, "pku"),
            (c, 22, "rdpid"),
            (extended, 5, "abm"),
            (extended, 8, "prfchw"),
            (with_avx, 11, "xop"),
            (with_avx, 16, "fma4"),
        ];
        let more = more.map(|(register, bit, name)| (register >> bit & 1 != 0, name));
        all.into_iter().chain(more)
    };
    (all.into_iter().filter(|it| it.0)).fold(of_target(Target::HOST), |all, it| {
        all | named(it.1.as_bytes(), Target::HOST.arch)
    })
}

pub extern "C" fn this_machine_has(low: u64, high: u64) -> bool {
    static ALL: OnceLock<Features> = OnceLock::new();
    ((high as Features) << 64 | low as Features) & !*ALL.get_or_init(of_this_machine) == 0
}

/// For `__builtin_cpu_is`.
#[cfg(target_arch = "x86_64")]
pub fn this_machine_is(name: &[u8]) -> bool {
    let [[_, maker, ..], [version, ..]] = [0, 1].map(bun_highway::cpuid);
    let family = (version >> 8 & 15) + (version >> 20 & 255);
    let has = |feature: &str| named(feature.as_bytes(), Arch::X64) & !of_this_machine() == 0;
    let of_intel = match (family, version >> 4 & 15 | version >> 12 & 0xf0) {
        (6, 0x0f | 0x17 | 0x1d) => "core2",
        (6, 0x1c | 0x26) => "atom bonnell",
        (6, 0x37 | 0x4a | 0x4c | 0x4d | 0x5a | 0x5d) => "slm silvermont",
        (6, 0x5c | 0x5f) => "goldmont",
        (6, 0x7a) => "goldmont-plus",
        (6, 0x86 | 0x8a | 0x96 | 0x9c) => "tremont",
        (6, 0x57) => "knl",
        (6, 0x85) => "knm",
        (6, 0xaf) => "sierraforest",
        (6, 0xb6) => "grandridge",
        (6, 0xdd) => "clearwaterforest",
        (6, 0x1a | 0x1e | 0x1f | 0x2e) => "corei7 nehalem",
        (6, 0x25 | 0x2c | 0x2f) => "corei7 westmere",
        (6, 0x2a | 0x2d) => "corei7 sandybridge",
        (6, 0x3a | 0x3e) => "corei7 ivybridge",
        (6, 0x3c | 0x3f | 0x45 | 0x46) => "corei7 haswell",
        (6, 0x3d | 0x47 | 0x4f | 0x56) => "corei7 broadwell",
        (6, 0x4e | 0x5e | 0x8e | 0x9e | 0xa5 | 0xa6) => "corei7 skylake",
        (6, 0x55) if has("avx512bf16") => "corei7 cooperlake",
        (6, 0x55) if has("avx512vnni") => "corei7 cascadelake",
        (6, 0x55) => "corei7 skylake-avx512",
        (6, 0x66) => "corei7 cannonlake",
        (6, 0x6a | 0x6c) => "corei7 icelake-server",
        (6, 0x7d | 0x7e | 0x9d) => "corei7 icelake-client",
        (6, 0x8c | 0x8d) => "corei7 tigerlake",
        (6, 0xa7) => "corei7 rocketlake",
        (6, 0x8f | 0xcf) => "corei7 sapphirerapids emeraldrapids",
        (6, 0x97 | 0x9a | 0xaa | 0xac | 0xb7 | 0xba | 0xbe | 0xbf) => {
            "corei7 alderlake raptorlake meteorlake gracemont"
        }
        (6, 0xad) => "corei7 graniterapids",
        (6, 0xae) => "corei7 graniterapids-d",
        (6, 0xb5 | 0xc5) => "corei7 arrowlake",
        (6, 0xbd | 0xc6) => "corei7 arrowlake-s lunarlake",
        (6, 0xcc) => "corei7 pantherlake",
        _ => "",
    };
    let of_amd = match (family, version >> 4 & 15 | version >> 12 & 0xf0) {
        (0x10, 2) => "amdfam10h barcelona",
        (0x10, 4) => "amdfam10h shanghai",
        (0x10, 8) => "amdfam10h istanbul",
        (0x10, _) => "amdfam10h",
        (0x14, _) => "btver1",
        (0x15, 2 | 0x10..0x30) => "amdfam15h bdver2",
        (0x15, ..0x10) => "amdfam15h bdver1",
        (0x15, ..0x50) => "amdfam15h bdver3",
        (0x15, _) => "amdfam15h bdver4",
        (0x16, _) => "btver2",
        (0x17, ..0x30) => "amdfam17h znver1",
        (0x17, _) => "amdfam17h znver2",
        (0x19, 0x10..0x20 | 0x60..0xb0) => "amdfam19h znver4",
        (0x19, _) => "amdfam19h znver3",
        (0x1a, _) => "amdfam1ah znver5",
        _ => "",
    };
    let names = match &maker.to_le_bytes() {
        b"Genu" => ["intel", of_intel],
        b"Auth" => ["amd", of_amd],
        _ => return false,
    };
    (names.iter()).any(|it| words(it.as_bytes()).any(|it| it == name))
}

pub fn this_machine_has_avx2() -> bool {
    Target::HOST.arch == Arch::X64 && this_machine_has(AVX2 as u64, 0)
}

impl Options {
    /// What follows `-m`.
    fn take_flag_for_machine(&mut self, flag: &[u8]) {
        if !matches!(flag, b"arch=native" | b"cpu=native") {
            let features = changed_by(flag, self.features, self.target.arch, false);
            self.features = features & !LEAVES_VECTORS_ALONE;
        } else if self.target == Target::HOST {
            self.features |= of_this_machine();
        }
    }

    /// The last processor that is named counts, and what is said about single features goes on from there.
    pub(crate) fn take_flags_for_machine(&mut self, flags: &[Vec<u8>]) {
        let last = |start: &[u8]| flags.iter().rfind(|it| it.starts_with(start));
        let processor = last(b"arch=").or_else(|| last(b"cpu="));
        let names_one = |it: &&Vec<u8>| it.starts_with(b"arch=") || it.starts_with(b"cpu=");
        for flag in processor
            .into_iter()
            .chain(flags.iter().filter(|it| !names_one(it)))
        {
            self.take_flag_for_machine(flag);
        }
    }

    pub(crate) fn definitions_for_features(&self) -> Vec<u8> {
        let lines = macros_for(self.features, self.target.arch);
        lines
            .flat_map(|name| [b"#define ", &name[..], b" 1\n"].concat())
            .collect()
    }
}

#[derive(Default)]
pub(crate) struct State {
    /// For what is declared from here on.
    pub(crate) now: Features,
    pushed: Vec<Features>,
    has_become_strict: bool,
    /// How many there are behind a pragma, by where it ends and how many there are ahead of it.
    macros_added: BTreeMap<(usize, u32), u32>,
    of_functions: BTreeMap<u32, Features>,
    /// By an attribute, which a pragma does not give back.
    taken_away: BTreeMap<u32, Features>,
}

impl State {
    pub(crate) fn new(now: Features) -> State {
        State {
            now,
            ..State::default()
        }
    }
}

impl Tu {
    #[inline(always)]
    pub(crate) fn note_features(&mut self, sym: u32, asked_for: u32) {
        if asked_for != 0 || self.features.now != self.g.options.features {
            self.note_other_features(sym, asked_for);
        }
    }

    #[cold]
    fn note_other_features(&mut self, sym: u32, asked_for: u32) {
        let list = if asked_for != 0 {
            self.name(asked_for)
        } else {
            b""
        };
        let (it, arch) = (&self.features, self.g.options.target.arch);
        let taken_away = it.taken_away.get(&sym).copied().unwrap_or(0);
        let so_far = it.now & !taken_away | it.of_functions.get(&sym).copied().unwrap_or(0);
        let features = changed_by(list, so_far, arch, true);
        let forbidden = !changed_by(list, Features::MAX, arch, true);
        if forbidden != 0 {
            self.features.taken_away.insert(sym, taken_away | forbidden);
        }
        self.features.of_functions.insert(sym, features);
        if features & LEAVES_VECTORS_ALONE != 0 {
            let g = self.gsym_of(sym);
            self.g.link.syms[g].called = crate::link::Called::KeepingMore;
        }
    }

    #[cold]
    pub(crate) fn pass_features_on(&mut self, from: u32, to: u32, more: Features) {
        let features = self.features_for(from) | more;
        if features != self.g.options.features {
            self.features.of_functions.insert(to, features);
        }
        if let Some(&taken_away) = self.features.taken_away.get(&from) {
            self.features.taken_away.insert(to, taken_away);
        }
    }

    /// What a pragma says about that in the body of a function ends with it.
    pub(crate) fn with_pragmas_in_body(
        &mut self,
        sym: u32,
        read: impl FnOnce(&mut Tu) -> Res,
    ) -> Res {
        let before = self.features.now & STRICT;
        self.features.has_become_strict = false;
        read(self)?;
        if self.features.has_become_strict {
            let features = self.features_for(sym) | STRICT;
            self.features.of_functions.insert(sym, features);
        }
        self.features.now = self.features.now & !STRICT | before;
        Ok(())
    }

    pub(crate) extern "C" fn cpu_supports(&mut self) -> Res<Ex> {
        let mut names = Vec::new();
        if self.tok.k() != STR {
            return self.err("string required");
        }
        self.string_bytes(&mut names)?;
        names.pop();
        let (arch, mut wanted) = (self.g.options.target.arch, 0);
        for name in words(&names) {
            let is_common = matches!(
                name,
                b"cmov"
                    | b"cmpxchg8b"
                    | b"cx8"
                    | b"fxsave"
                    | b"lm"
                    | b"mmx"
                    | b"sse"
                    | b"sse2"
                    | b"x86-64"
                    | b"fp"
                    | b"simd"
            );
            wanted |= match named(name, arch) {
                0 if !is_common => Features::MAX,
                known => known,
            };
        }
        let n = match self.g.features_of_machine {
            0 if wanted != 0 && wanted != Features::MAX => {
                let halves = [wanted, wanted >> 64].map(|it| self.iconst(I64, it as i64));
                let n = self.call_runtime("__bun_cc_machine_has", I32, &halves);
                self.ext(U8, n)
            }
            all => self.iconst(I32, (wanted & !all == 0) as i64),
        };
        Ok(rvx(n, T_INT))
    }

    pub(crate) fn features_noted_for(&self, sym: u32) -> Option<Features> {
        self.features.of_functions.get(&sym).copied()
    }

    pub(crate) fn features_for(&self, sym: u32) -> Features {
        (self.features_noted_for(sym)).unwrap_or(self.g.options.features)
    }

    /// In whichever unit it lies.
    pub(crate) fn features_of(&self, b: &crate::stmt::Body) -> Features {
        let known = self.unit(b.tu).features_noted_for(b.sym);
        known.unwrap_or(self.g.options.features)
    }

    fn change_features(&mut self, to: Features, changes_macros: bool) {
        let (from, arch) = (self.features.now, self.g.options.target.arch);
        self.features.now = to;
        let before = self.macros.n() - 1;
        for (changed, kind) in [(to & !from, M_OBJ), (from & !to, M_UNDEF)] {
            for name in macros_for(changed, arch).filter(|_| changes_macros) {
                let definition = self.g.text.add(&[&name, b" 1\n"]);
                let (name, value) = self.lex_ident(definition as usize);
                self.add_macro(name, kind, value as u32);
            }
        }
        (self.features.macros_added).insert((self.p, before), self.macros.n() - 1);
    }

    /// Behind `#pragma GCC` or `#pragma clang`, or what has been read of the rest.
    #[cold]
    pub(crate) fn pragma_for_features(&mut self, is_of_gcc: bool, so_far: &[u8]) {
        let (mut names, mut list) = (so_far.to_vec(), Vec::new());
        loop {
            let t = self.lex_d();
            match t.k() {
                EOL => break,
                STR => list.extend([&self.unquoted(t)[..], b","].concat()),
                NUM => list.extend([b"O", self.spell(t), b","].concat()),
                KW0.. | IDENT => names.extend([self.spell(t), b" "].concat()),
                _ => {}
            }
        }
        let (now, arch) = (self.features.now, self.g.options.target.arch);
        let makes_strict = names.eq_ignore_ascii_case(b"fenv_access on ")
            || names.starts_with(b"float_control except on ")
            || names.starts_with(b"FENV_ROUND ")
            || names == b"fp exceptions strict "
            || names == b"fp exceptions maytrap ";
        self.f.flags |= makes_strict as u32 * crate::ir::FN_STRICT;
        if self.mac_limit != u32::MAX {
            let behind = self.features.macros_added.get(&(self.p, self.mac_limit));
            self.mac_limit = behind.copied().unwrap_or(self.mac_limit);
            return;
        }
        if names == b"push_options " || names.starts_with(b"attribute push ") {
            self.features.pushed.push(now);
        }
        if names == b"pop_options " || names == b"attribute pop " {
            let former = self.features.pushed.pop();
            self.change_features(former.unwrap_or(now) & !STRICT | now & STRICT, is_of_gcc);
        } else if names == b"reset_options " {
            self.change_features(self.g.options.features & !STRICT | now & STRICT, is_of_gcc);
        } else if makes_strict {
            self.features.now |= STRICT;
            self.features.has_become_strict = true;
        } else if names.to_ascii_lowercase().starts_with(b"fenv_access ") {
            self.features.now &= !STRICT;
        } else if names == b"optimize on " {
            self.features.now &= !UNOPTIMIZED;
        } else if names == b"optimize off " || words(&names).any(|it| it == b"optnone") {
            self.features.now |= UNOPTIMIZED;
        } else if words(&names).any(|it| it == b"disable_tail_calls") {
            self.features.now |= KEEPS_FRAME;
        } else if words(&names).any(|it| matches!(it, b"target" | b"__target__" | b"optimize")) {
            self.change_features(changed_by(&list, now, arch, true), is_of_gcc);
        }
    }
}
