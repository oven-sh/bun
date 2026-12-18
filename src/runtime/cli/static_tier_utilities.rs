//! What `static_tier/natives/StaticUtilities.cpp` needs of Bun's libraries. None of it uses the engine.

use core::ffi::c_void;
use core::ptr::NonNull;

use bun_ast::{Expr, expr::Data};
use bun_collections::{HashMap, VecExt};
use bun_core::strings::CodeUnits;
use bun_core::{StackCheck, WTFStringImplStruct};
use bun_jsc::webcore::static_url;
use bun_node_path as path;
use bun_parsers::yaml::{CyclicAliases, YAML, YamlParseError};
use bun_semver::{SlicedString, Version, query};
use bun_text_diff::patch;
use bun_text_diff::tokens::{Edit, Ignore, Split, diff_text_ignoring};

/// Bytes or UTF-16, which outlive the call.
#[repr(C)]
struct Units {
    data: NonNull<u8>,
    length: usize,
    is_wide: bool,
}

impl Units {
    fn bytes(&self) -> &[u8] {
        // SAFETY: C++ makes one from a live span of at least this many bytes.
        unsafe { core::slice::from_raw_parts(self.data.as_ptr(), self.length) }
    }
    fn units(&self) -> CodeUnits<'_> {
        if !self.is_wide {
            return CodeUnits::U8(self.bytes());
        }
        // SAFETY: a wide one is made from a live span of `char16_t`.
        CodeUnits::U16(unsafe {
            core::slice::from_raw_parts(self.data.cast().as_ptr(), self.length)
        })
    }
}

/// A flat list of results. Bytes are UTF-8.
#[repr(C)]
struct Sink {
    list: *mut c_void,
    number: extern "C" fn(*mut c_void, f64),
    text: extern "C" fn(*mut c_void, &Units),
}

impl Sink {
    fn numbers(&self, numbers: &[usize]) {
        for &n in numbers {
            (self.number)(self.list, n as f64);
        }
    }
    fn text<T>(&self, text: &[T]) {
        let (data, length, is_wide) = (NonNull::from(text).cast(), text.len(), size_of::<T>() == 2);
        (self.text)(
            self.list,
            &Units {
                data,
                length,
                is_wide,
            },
        );
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__hash(kind: u32, data: &Units, seed: u64) -> u64 {
    let (data, short) = (data.bytes(), seed as u32);
    match kind {
        0 => bun_wyhash::Wyhash::hash(seed, data),
        1 => bun_highway::adler32(data).into(),
        2 => bun_highway::crc32(short, data).into(),
        3 => bun_hash::CityHash32::hash(data).into(),
        4 => bun_hash::CityHash64::hash_with_seed(data, seed),
        5 => bun_hash::XxHash32::hash(short, data).into(),
        6 => bun_hash::XxHash64::hash(seed, data),
        7 => bun_highway::xxhash3_64(short.into(), data),
        8 => bun_hash::Murmur2_32::hash_with_seed(data, short).into(),
        9 => bun_hash::Murmur3_32::hash_with_seed(data, short).into(),
        10 => bun_hash::Murmur2_64::hash_with_seed(data, seed),
        _ => bun_hash::RapidHash::hash(seed, data),
    }
}

/// Of ASCII. 2 and 3 say which one is invalid.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__semverOrder(left: &Units, right: &Units) -> i32 {
    let (left, right) = (left.bytes(), right.bytes());
    let [a, b] = [left, right].map(|text| Version::parse(SlicedString::init(text, text)));
    match (a.is_valid(), b.is_valid()) {
        (false, _) => 2,
        (_, false) => 3,
        _ => a
            .version
            .max()
            .order_without_build(b.version.max(), left, right) as i32,
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__semverSatisfies(version: &Units, range: &Units) -> bool {
    let (version, range) = (version.bytes(), range.bytes());
    let Some(parsed) = Version::parse_exact(SlicedString::init(version, version)) else {
        return false;
    };
    let group = query::parse(range, SlicedString::init(range, range));
    match group.get_exact_version() {
        Some(exact) => parsed.eql(exact),
        None => group.satisfies(parsed, range, version),
    }
}

/// Of lines, words, characters or hunks. `diff.js` reads the result.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__diff(
    kind: u32,
    old: &Units,
    new: &Units,
    case: bool,
    whitespace: bool,
    max_edits: f64,
    context: f64,
    out: &Sink,
) -> bool {
    let split = match kind {
        1 => Split::Words,
        2 => Split::Chars,
        _ => Split::Lines,
    };
    let (a, b) = (old.units(), new.units());
    let Some(edits) =
        diff_text_ignoring(split, a, b, Ignore { case, whitespace }, max_edits as usize)
    else {
        return false;
    };
    if kind == 3 {
        for hunk in patch::hunks(a, b, &edits, context as usize) {
            out.numbers(&[
                hunk.old_start,
                hunk.old_lines,
                hunk.new_start,
                hunk.new_lines,
                hunk.lines.len(),
            ]);
            for line in hunk.lines {
                match line {
                    patch::Line::Text(sign, range) => {
                        out.numbers(&[sign.into(), range.start, range.end])
                    }
                    patch::Line::NoNewline => out.text(patch::NO_NEWLINE),
                }
            }
        }
        return true;
    }
    let (mut unit, mut token) = (0, 0);
    for Edit { units, tokens } in edits {
        out.numbers(&[unit, units.b_lo, tokens.b_lo - token]);
        out.numbers(&[units.a_lo, units.a_hi, tokens.deleted()]);
        out.numbers(&[units.b_lo, units.b_hi, tokens.inserted()]);
        (unit, token) = (units.b_hi, tokens.b_hi);
    }
    let count = match b {
        CodeUnits::U8(b) => split.count(&b[unit..]),
        CodeUnits::U16(b) => split.count(&b[unit..]),
    };
    out.numbers(&[unit, new.length, count]);
    true
}

/// As in `formats.js`. An operand follows each.
enum Token {
    Error,
    Constant,
    Scalar,
    Alias,
    Sequence,
    Mapping,
}

fn write_yaml(
    expr: Expr,
    seen: &mut HashMap<usize, usize>,
    stack: &StackCheck,
    out: &Sink,
) -> Option<()> {
    stack.is_safe_to_recurse().then_some(())?;
    let address = match expr.data {
        Data::EArray(list) => list.as_ptr().addr(),
        Data::EObject(object) => object.as_ptr().addr(),
        _ => 0,
    };
    if let Some(&position) = seen.get(&address) {
        out.numbers(&[Token::Alias as usize, position]);
        return Some(());
    }
    if address != 0 {
        seen.put(address, seen.len());
    }
    match expr.data {
        Data::ENull(_) => out.numbers(&[Token::Constant as usize, 2]),
        Data::EBoolean(x) => out.numbers(&[Token::Constant as usize, x.value.into()]),
        Data::ENumber(x) => {
            out.numbers(&[Token::Scalar as usize]);
            (out.number)(out.list, x.value());
        }
        Data::EString(x) if x.next.is_none() => {
            out.numbers(&[Token::Scalar as usize]);
            if x.is_utf8() {
                // An escape can make a lone surrogate.
                bun_core::strings::is_valid_utf8(x.slice8()).then(|| out.text(x.slice8()))?;
            } else {
                out.text(x.slice16());
            }
        }
        Data::EArray(list) => {
            out.numbers(&[Token::Sequence as usize, list.slice().len()]);
            for &item in list.slice() {
                write_yaml(item, seen, stack, out)?;
            }
        }
        Data::EObject(object) => {
            out.numbers(&[Token::Mapping as usize, object.properties.slice().len()]);
            for property in object.properties.slice() {
                write_yaml(property.key?, seen, stack, out)?;
                write_yaml(property.value?, seen, stack, out)?;
            }
        }
        _ => return None,
    }
    Some(())
}

/// False leaves the text to the engine.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__parseYAML(text: &Units, out: &Sink) -> bool {
    let arena = bun_alloc::Arena::default();
    let mut allocator = bun_ast::ASTMemoryAllocator::borrowing(&arena);
    let _scope = allocator.enter();
    let mut log = bun_ast::Log::init();
    let source = bun_ast::Source::init_path_string(&b"input.yaml"[..], text.bytes());
    match YAML::parse(&source, &log, &arena, CyclicAliases::Allow) {
        Ok(root) => write_yaml(root, &mut HashMap::default(), &StackCheck::init(), out).is_some(),
        Err(YamlParseError::SyntaxError) if !log.msgs.is_empty() => {
            out.numbers(&[Token::Error as usize]);
            out.text::<u8>(&log.msgs.get_mut()[0].data.text);
            true
        }
        Err(_) => false,
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__needsQuotesInYAML(text: &Units) -> bool {
    crate::api::yaml_object::string_needs_quotes(&match text.units() {
        CodeUnits::U8(text) => bun_core::String::clone_latin1(text),
        CodeUnits::U16(text) => bun_core::String::clone_utf16(text),
    })
}

/// The kinds are in `paths.js`, and 0 is the POSIX `basename`.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__windowsPath(
    kind: u32,
    given: &[Units; 16],
    count: usize,
    out: &Sink,
) {
    let all = given.each_ref().map(Units::bytes);
    let (parts, [first, second, ..]) = (&all[..count], all);
    let size = match kind {
        0..=4 => 0,
        5 => path::normalize_buf_len(first),
        6 => path::join_buf_len(path::Style::Windows, parts),
        7 => path::resolve_buf_len(path::Style::Windows, parts),
        8 => path::relative_buf_len(first, second),
        _ => path::to_namespaced_path_buf_len(first),
    };
    let [a, b, c] = &mut [(); 3].map(|()| vec![0u8; size]);
    match kind {
        0 => out.text(path::basename_posix_t(first, Some(second))),
        1 => {
            let parsed = path::parse_windows_t(first);
            for text in [
                parsed.root,
                parsed.dir,
                parsed.base,
                parsed.ext,
                parsed.name,
            ] {
                out.text(text);
            }
        }
        2 => out.text(path::basename_windows_t(first, Some(second))),
        3 => out.text(path::dirname_windows_t(first)),
        4 => out.text(path::extname_windows_t(first)),
        5 => out.text(path::normalize_windows_t(first, a)),
        6 => out.text(path::join_windows_t(parts, a, b)),
        7 => out.text(path::resolve_windows_t(parts, a, b)),
        8 => out.text(path::relative_windows_t(first, second, a, b, c)),
        _ => out.text(path::to_namespaced_path_windows_t(first, a, b)),
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__parseURL(
    input: &WTFStringImplStruct,
    base: Option<&WTFStringImplStruct>,
) -> Option<NonNull<WTFStringImplStruct>> {
    static_url::parse(input, base)
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__partOfURL(part: u64) -> Option<NonNull<WTFStringImplStruct>> {
    static_url::part(part)
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__changeURL(
    part: u64,
    value: &WTFStringImplStruct,
) -> Option<NonNull<WTFStringImplStruct>> {
    static_url::change(part, value)
}
