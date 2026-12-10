use crate::checks::{go_together, may_be_repeated};
use crate::expr::*;
use crate::float::Format;
use crate::init::Initializer;
use crate::ir::{self, *};
use crate::layout::Record;
use crate::lex::{self, *};
use crate::link::*;
use crate::stmt::Body;
use crate::target::{Convention, System};
use crate::types::*;
use crate::util::*;
use crate::*;
use core::num::NonZeroU32;

pub(crate) const ATTR0: u8 = 56;
macro_rules! attrs { ($($($n:ident)? $s:literal),* $(,)?) => {
    $($(pub(crate) const $n: u8 = ATTR0 + crate::util::index_of(ATTRIBUTES, $s) as u8 / 2;)?)*
    pub(crate) const ATTRIBUTES: &[&str] = &[$($s, concat!("__", $s, "__")),*];
} }
attrs! {
    AT_ALIGNED "aligned", AT_PACKED "packed", AT_NORETURN "noreturn", AT_ALWAYS_INLINE "always_inline", AT_NOINLINE "noinline", AT_NOIPA "noipa", AT_WEAK "weak", AT_ALIAS "alias", AT_WEAKREF "weakref",
    AT_CONSTRUCTOR "constructor", AT_DESTRUCTOR "destructor", AT_CLEANUP "cleanup", AT_MODE "mode", AT_VECTOR_SIZE "vector_size", AT_EXT_VECTOR "ext_vector_type",
    AT_NEON_VECTOR "neon_vector_type", AT_NEON_POLYVECTOR "neon_polyvector_type", AT_TARGET "target", AT_OPTIMIZE "optimize", AT_OPTNONE "optnone", AT_TRANSPARENT "transparent_union",
    AT_TWICE "returns_twice", AT_GNU_INLINE "gnu_inline", "unused", AT_USED "used", "fallthrough", "format", AT_COLD "cold", "hot",
    "may_alias", "visibility", "deprecated", "pure", "nonnull", "warn_unused_result", AT_MS_STRUCT "ms_struct", AT_GCC_STRUCT "gcc_struct",
    AT_MUSTTAIL "musttail", AT_KEEPS_FRAME "disable_tail_calls", AT_HAS_TO_RETURN "not_tail_called", AT_NAKED "naked", AT_COPY "copy", AT_COMMON "common", AT_NOCOMMON "nocommon", AT_SECTION "section",
    AT_SSO "scalar_storage_order", AT_KEEPS_ALL "no_caller_saved_registers", AT_INTERRUPT "interrupt", AT_IFUNC "ifunc", AT_SYMVER "symver", AT_MS_ABI "ms_abi", AT_SYSV_ABI "sysv_abi",
    AT_ALIGN "align", AT_THREAD "thread", AT_SELECTANY "selectany", AT_PTR32 "ptr32", AT_NEEDS_AVX "needs_avx", AT_ALLOCATE "allocate", AT_WEAK_IMPORT "weak_import",
    AT_PRESERVE_MOST "preserve_most", AT_PRESERVE_ALL "preserve_all", AT_VECTOR_PCS "aarch64_vector_pcs", AT_SVE_PCS "aarch64_sve_pcs",
    AT_PRESERVE_NONE "preserve_none", AT_KEEPS_NONE "no_callee_saved_registers", AT_REGCALL "regcall", AT_SWIFTCALL "swiftcall", AT_VECTORCALL "vectorcall",
    AT_PATCHABLE "patchable_function_entry",
}
/// What a program does is the same without them.
static HINTS: &str = " access alloc_align alloc_size artificial assume assume_aligned const counted_by designated_init error externally_visible \
    fd_arg fd_arg_read fd_arg_write flatten format_arg leaf malloc no_address_safety_analysis no_icf no_instrument_function \
    no_profile_instrument_function no_reorder no_sanitize no_sanitize_address no_sanitize_coverage no_sanitize_memory no_sanitize_thread no_sanitize_undefined \
    no_split_stack no_stack_protector nocf_check noclone nonstring noplt nothrow null_terminated_string_arg retain returns_nonnull sentinel simd \
    strict_flex_array target_clones tls_model unavailable uninitialized warn_if_not_aligned warning ";
const _: () = assert!(
    crate::pp::SPECIALS.len() < ATTR0 as usize
        && ATTR0 as usize + ATTRIBUTES.len() / 2 <= crate::builtin::LIBC0 as usize
);
pub(crate) const A_PACKED: u32 = 1;
pub(crate) const A_NORETURN: u32 = 2;
pub(crate) const A_ALWAYS_INLINE: u32 = 4;
pub(crate) const A_NOINLINE: u32 = 8;
pub(crate) const A_WEAK: u32 = 16;
pub(crate) const A_CONSTRUCTOR: u32 = 32;
pub(crate) const A_DESTRUCTOR: u32 = 64;
pub(crate) const A_TRANSPARENT: u32 = 128;
pub(crate) const A_TWICE: u32 = 256;
pub(crate) const A_GNU_INLINE: u32 = 512;
pub(crate) const A_INLINE: u32 = 1024;
pub(crate) const A_THREAD: u32 = 2048;
pub(crate) const A_AUTOTYPE: u32 = 4096;
pub(crate) const A_USED: u32 = 8192;
/// Ahead of the definition of a struct it is meant for the struct.
const A_DECLSPEC_ALIGN: u32 = 1 << 14;
const A_WITHOUT_TAG: u32 = 1 << 15;
const A_PTR32: u32 = 1 << 16;
pub(crate) const A_NAKED: u32 = 1 << 17;
const A_MS_STRUCT: u32 = 1 << 18;
const A_GCC_STRUCT: u32 = 1 << 19;
const A_COUNTS_ELEMENTS: u32 = 1 << 20;
const A_NEEDS_AVX: u32 = 1 << 21;
const A_SPREADS: u32 = 1 << 22;
pub(crate) const A_CONSTEXPR: u32 = 1 << 23;
const A_WEAKREF: u32 = 1 << 24;
pub(crate) const A_COLD: u32 = 1 << 25;
/// There are no specifiers.
const A_NONE: u32 = 1 << 26;
const A_AUTO: u32 = 1 << 27;
pub(crate) const A_NO_TYPE: u32 = 1 << 28;
pub(crate) const A_MUSTTAIL: u32 = 1 << 29;
const A_ALIGNAS: u32 = 1 << 30;
const A_WEAK_IMPORT: u32 = 1 << 31;
/// Beside the packing.
pub(crate) const MS_STRUCT: u8 = 128;
/// In `mode`, beside the number of bytes.
const MODE_OF_FLOAT: u8 = 32;
const MODE_OF_VECTOR: u8 = 64;
const MODE_OF_CALLS: u8 = 128;

#[derive(Copy, Clone, Default)]
pub(crate) struct Attr {
    pub(crate) fl: u32,
    pub(crate) align: u32,
    pub(crate) alias: u32,
    /// The function that tells which one is meant.
    resolver: u32,
    /// Names like `a@b`, each with a space behind it.
    versions: u32,
    pub(crate) cleanup: u32,
    pub(crate) asm_name: u32,
    pub(crate) section: Option<Section>,
    pub(crate) mode: u8,
    /// In bytes, or in elements.
    pub(crate) size_of_vector: u16,
    pub(crate) target: u32,
    /// One more than those of a constructor and of a destructor.
    priorities: [Option<NonZeroU32>; 2],
    called: Called,
    is_common: Option<bool>,
}
/// Only those make a difference in which the system finds functions to call, or the program what it has put there.
#[derive(Copy, Clone)]
pub(crate) enum Section {
    Other,
    OfCode,
    OfCalls(Turn),
    /// Code without a beginning and an end.
    PartOfCall(Turn),
    OfSet(u16),
}
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum When {
    AtStart,
    /// From the last one to the first.
    AtEnd,
    ForEachThread,
}
#[derive(Copy, Clone, PartialEq)]
pub(crate) enum Direction {
    AsListed,
    BackwardsInEachFile,
    Backwards,
}
#[derive(Copy, Clone)]
pub(crate) struct Turn {
    pub(crate) when: When,
    pub(crate) order: u32,
    pub(crate) direction: Direction,
}
pub(crate) const SECTION_OF_RESOLVERS: &str = ".preinit_array.0";
impl Turn {
    const FIRST_WITH_PRIORITY: u32 = 3;
    pub(crate) fn new(when: When, order: u32) -> Turn {
        Turn {
            when,
            order,
            direction: Direction::AsListed,
        }
    }
    /// By what follows `.CRT$X`, in the order of the alphabet.
    fn for_microsoft(kind: u8, rest: &[u8]) -> Option<Turn> {
        let letter = |at: usize| rest.get(at).map_or(0, |&it| it as u32 & 127);
        let digits = (1..6).map(|at| letter(at).wrapping_sub(b'0' as u32));
        let behind = match rest.get(1) {
            None => 0,
            Some(b'0'..=b'9') => 1 + digits.fold(0, |n, it| n * 10 + if it < 10 { it } else { 0 }),
            Some(_) => 1 << 17 | letter(1) << 7 | letter(2),
        };
        let order = (matches!(kind, b'C' | b'T') as u32) << 30 | letter(0) << 23 | behind;
        Some(match kind {
            b'I' | b'C' => Turn::new(When::AtStart, order),
            b'L' => Turn::new(When::ForEachThread, order),
            b'P' | b'T' => Turn {
                when: When::AtEnd,
                order: !order >> 1,
                direction: Direction::Backwards,
            },
            _ => return None,
        })
    }
    fn for_attribute(when: When, priority: Option<u32>, system: System) -> Turn {
        let priority = priority.filter(|&it| it != 65535);
        if (system, when) == (System::Windows, When::AtStart) {
            let rest = match priority {
                None => "U".into(),
                Some(200) => "C".into(),
                Some(400) => "L".into(),
                Some(it @ ..200) => format!("A{it:05}"),
                Some(it @ ..400) => format!("C{it:05}"),
                Some(it) => format!("T{it:05}"),
            };
            return Turn::for_microsoft(b'C', rest.as_bytes()).expect("is a kind");
        }
        let first = match system {
            System::Windows => 1 << 31,
            _ => Turn::FIRST_WITH_PRIORITY,
        };
        Turn::new(when, priority.map_or(u32::MAX, |it| first + it))
    }
    fn for_array(name: &[u8], when: When, array: &[u8], older: &[u8]) -> Option<Turn> {
        let (rest, direction) = match name.strip_prefix(array) {
            Some(rest) => (rest, Direction::AsListed),
            None => (name.strip_prefix(older)?, Direction::BackwardsInEachFile),
        };
        let number = |digits: &[u8]| core::str::from_utf8(digits).ok()?.parse::<u32>().ok();
        let order = match (rest, direction) {
            ([], _) => Some(u32::MAX),
            ([b'.', digits @ ..], Direction::AsListed) => number(digits),
            ([b'.', digits @ ..], _) => number(digits).map(|it| 65535u32.saturating_sub(it)),
            _ => return None,
        };
        Some(Turn {
            when,
            order: order.map_or(u32::MAX - 1, |it| {
                it.saturating_add(Turn::FIRST_WITH_PRIORITY)
            }),
            direction,
        })
    }
}
/// For a section of that type.
pub(crate) fn usual_name_on_macos(kind: &[u8]) -> Option<&'static [u8]> {
    match kind {
        b"mod_init_funcs" => Some(b"__DATA,__mod_init_func"),
        b"mod_term_funcs" => Some(b"__DATA,__mod_term_func"),
        _ => None,
    }
}
/// Without what only tells the assembler about the section.
fn name_of_section(text: &[u8], system: System) -> Vec<u8> {
    let parts = text.chunk_by(|&a, &b| a != b',' && b != b',');
    let parts = Vec::from_iter(parts.filter(|it| *it != b",").map(<[u8]>::trim_ascii));
    match (system, &parts[..]) {
        (System::Windows, _) | (_, []) => text.to_vec(),
        (System::MacOs, [segment, name, rest @ ..]) => {
            let usual = rest.first().and_then(|it| usual_name_on_macos(it));
            usual.map_or_else(|| [segment, &b","[..], name].concat(), <[u8]>::to_vec)
        }
        (_, [name, ..]) => name.to_vec(),
    }
}
impl Section {
    pub(crate) fn named(name: &[u8]) -> Section {
        use {Section::*, When::*};
        let turn = match *name {
            [b'.', b'C', b'R', b'T', b'$', b'X', kind, ref rest @ ..] => {
                Turn::for_microsoft(kind, rest)
            }
            [b'.', b't', b'e', b'x', b't'] | [b'.', b't', b'e', b'x', b't', b'.' | b'#', ..] => {
                return OfCode;
            }
            _ if name == b"__TEXT,__text" => return OfCode,
            _ if name == SECTION_OF_RESOLVERS.as_bytes() => Some(Turn::new(AtStart, 0)),
            _ if name == b".preinit_array" => Some(Turn::new(AtStart, 1)),
            _ if name.ends_with(b",__mod_init_func") => Some(Turn::new(AtStart, u32::MAX)),
            _ if name.ends_with(b",__mod_term_func") => Some(Turn::new(AtEnd, u32::MAX)),
            [b'.', b'i', b'n', b'i', b't'] => return PartOfCall(Turn::new(AtStart, 2)),
            [b'.', b'f', b'i', b'n', b'i'] => {
                return PartOfCall(Turn {
                    direction: Direction::Backwards,
                    ..Turn::new(AtEnd, 1)
                });
            }
            _ => Turn::for_array(name, AtStart, b".init_array", b".ctors")
                .or_else(|| Turn::for_array(name, AtEnd, b".fini_array", b".dtors")),
        };
        turn.map_or(Other, OfCalls)
    }
}
#[derive(Copy, Clone)]
pub(crate) struct Spec {
    pub(crate) ty: Ty,
    pub(crate) storage: u8,
    pub(crate) at: Attr,
}
/// Among its qualifiers.
const ATOMIC_POINTER: u32 = 4;
#[derive(Copy, Clone)]
pub(crate) enum DeclOp {
    Pointer {
        qualifiers: u32,
    },
    /// It has its place in structures, and is no more than a number.
    PointerOf32Bits,
    Block {
        qualifiers: u32,
    },
    Array {
        len: i64,
    },
    VariableArray {
        len: u32,
        known: Option<i64>,
    },
    Function(Ty),
}

/// Of a function.
#[derive(Copy, Clone, Default)]
pub(crate) struct Static {
    g: u32,
    len: u32,
    next: u32,
    again: Again,
}
/// What another reading of the function does with the initializer.
#[derive(Copy, Clone, Default)]
enum Again {
    Skip,
    /// For what it declares.
    Read,
    /// The object is another one.
    #[default]
    Define,
    Overwrite,
}

const TWO_TYPES: &str = "two types in one declaration, where a ';' may be missing";

fn is_known_vendor(name: &[u8]) -> bool {
    matches!(name, b"gnu" | b"__gnu__" | b"clang" | b"_Clang")
}

impl Tu {
    /// What `__has_c_attribute` comes to.
    pub(crate) fn version_of_attribute(&self, vendor: Option<u32>, id: u32) -> u32 {
        if let Some(vendor) = vendor {
            return (is_known_vendor(self.name(vendor)) && self.knows_attribute(id)) as u32;
        }
        let name = self.name(id);
        let bare = (name.strip_prefix(b"__")).and_then(|it| it.strip_suffix(b"__"));
        let is_standard = matches!(
            bare.unwrap_or(name),
            b"deprecated"
                | b"fallthrough"
                | b"maybe_unused"
                | b"nodiscard"
                | b"noreturn"
                | b"_Noreturn"
                | b"reproducible"
                | b"unsequenced"
        );
        is_standard as u32 * 202311
    }
    pub(crate) fn knows_attribute(&self, id: u32) -> bool {
        let (name, target) = (self.name(id), self.g.options.target);
        let bare = (name.strip_prefix(b"__")).and_then(|it| it.strip_suffix(b"__"));
        match self.idents[id].special {
            AT_MS_STRUCT => target.convention() != Convention::Aapcs,
            ATTR0..=AT_SECTION => true,
            AT_IFUNC | AT_SYMVER => target.is_linux(),
            AT_MS_ABI => target.arch == Arch::X64,
            AT_SYSV_ABI => target.convention() == Convention::SystemV,
            AT_WEAK_IMPORT => target.system == System::MacOs,
            _ => {
                let word = [b" ", bare.unwrap_or(name), b" "].concat();
                bun_highway::memmem(HINTS.as_bytes(), &word).is_some()
            }
        }
    }
    #[inline(always)]
    pub(crate) fn starts_type(&self, t: Tok) -> bool {
        if t.k() == IDENT {
            return self.syms[self.lookup(t.v())].kind == SY_TYPEDEF;
        }
        (KW0..=K_LAST_TYPE).contains(&t.k())
    }
    fn skip_parens(&mut self) -> Res {
        let mut depth = 0;
        loop {
            match self.tok.k() {
                LP => depth += 1,
                RP => depth -= 1,
                EOF => return self.err("unexpected end"),
                _ => {}
            }
            self.next()?;
            if depth == 0 {
                return Ok(());
            }
        }
    }
    pub(crate) fn string_ident(&mut self) -> Res<u32> {
        let mut b = Vec::new();
        self.string_bytes(&mut b)?;
        b.pop();
        Ok(self.intern_str(&b))
    }
    pub(crate) fn attributes(&mut self, at: &mut Attr) -> Res {
        self.attributes_while(true, at)
    }
    fn attributes_but_declspec(&mut self, at: &mut Attr) -> Res {
        self.attributes_while(false, at)
    }
    #[inline(never)]
    fn attributes_while(&mut self, takes_declspec: bool, at: &mut Attr) -> Res {
        loop {
            if self.tok.k() == LB && self.peek()?.k() == LB {
                self.next()?;
                self.standard_attributes(at)?;
                continue;
            } else if self.tok.k() != K_ATTRIBUTE {
                return Ok(());
            }
            let is_declspec = self.name(self.tok.v()) == b"__declspec";
            if is_declspec && !takes_declspec {
                return Ok(());
            }
            self.next()?;
            self.expect(LP)?;
            if !is_declspec {
                self.expect(LP)?;
            }
            while self.tok.k() != RP {
                if !self.eat(lex::COMMA)? {
                    let name = self.identifier_or_keyword()?;
                    self.next()?;
                    self.attribute(self.idents[name].special, is_declspec, at)?;
                    if !is_declspec && self.tok.k() != RP {
                        self.expect(lex::COMMA)?;
                    }
                }
            }
            self.next()?;
            if !is_declspec {
                self.expect(RP)?;
            }
        }
    }
    /// From the second bracket on.
    #[cold]
    fn standard_attributes(&mut self, at: &mut Attr) -> Res {
        self.next()?;
        while self.tok.k() != RB {
            if self.eat(lex::COMMA)? {
                continue;
            }
            let (first, is_keyword) = (self.identifier_or_keyword()?, self.tok.k() == K_NORETURN);
            let mut sp = match self.idents[first].special {
                AT_NORETURN => AT_NORETURN,
                _ if is_keyword => AT_NORETURN,
                _ => 0,
            };
            self.next()?;
            if self.eat(COLON)? {
                self.expect(COLON)?;
                let name = self.identifier_or_keyword()?;
                self.next()?;
                if is_known_vendor(self.name(first)) {
                    sp = self.idents[name].special;
                }
            }
            self.attribute(sp, false, at)?;
        }
        self.next()?;
        self.expect(RB)
    }
    /// The name has been read.
    fn attribute(&mut self, sp: u8, is_declspec: bool, at: &mut Attr) -> Res {
        match sp {
            AT_ALIGN | AT_THREAD | AT_ALLOCATE if !is_declspec => {}
            AT_ALIGNED | AT_ALIGN => {
                at.fl |= if is_declspec { A_DECLSPEC_ALIGN } else { 0 };
                let mut n = 16;
                if self.eat(LP)? && !self.eat(RP)? {
                    n = self.alignment()?;
                    self.expect(RP)?;
                }
                at.align = at.align.max(n);
            }
            AT_PACKED => at.fl |= A_PACKED,
            AT_NORETURN => at.fl |= A_NORETURN,
            AT_ALWAYS_INLINE => at.fl |= A_ALWAYS_INLINE,
            AT_NOINLINE => at.fl |= A_NOINLINE,
            AT_NOIPA | AT_OPTNONE => {
                at.fl |= A_NOINLINE;
                self.add_to_target(at, if sp == AT_NOIPA { b"noipa" } else { b"O0" });
            }
            AT_KEEPS_FRAME => self.add_to_target(at, b"no-optimize-sibling-calls"),
            AT_HAS_TO_RETURN => {
                self.g.has_what_has_to_return = true;
                self.add_to_target(at, b"not_tail_called");
            }
            AT_MUSTTAIL => at.fl |= A_MUSTTAIL,
            AT_WEAK | AT_SELECTANY => at.fl |= A_WEAK,
            AT_WEAK_IMPORT if self.g.options.target.system == System::MacOs => {
                at.fl |= A_WEAK_IMPORT;
            }
            AT_PRESERVE_MOST | AT_PRESERVE_ALL | AT_VECTOR_PCS | AT_SVE_PCS => {
                at.called = Called::KeepingMore
            }
            AT_VECTORCALL if self.g.options.target.arch == Arch::Arm64 => {}
            AT_PRESERVE_NONE | AT_KEEPS_NONE | AT_REGCALL | AT_SWIFTCALL | AT_VECTORCALL => {
                at.called = Called::Differently
            }
            AT_THREAD => at.fl |= A_THREAD,
            AT_PTR32 => at.fl |= A_PTR32,
            AT_NAKED => at.fl |= A_NAKED,
            AT_CONSTRUCTOR | AT_DESTRUCTOR => {
                at.fl |= if sp == AT_CONSTRUCTOR {
                    A_CONSTRUCTOR
                } else {
                    A_DESTRUCTOR
                };
                if self.eat(LP)? {
                    at.priorities[(sp == AT_DESTRUCTOR) as usize] =
                        NonZeroU32::new(self.const_int()? as u16 as u32 + 1);
                    self.expect(RP)?;
                }
            }
            AT_TRANSPARENT => at.fl |= A_TRANSPARENT,
            AT_TWICE => at.fl |= A_TWICE,
            AT_GNU_INLINE => at.fl |= A_GNU_INLINE,
            AT_USED => at.fl |= A_USED,
            AT_COLD => at.fl |= A_COLD,
            AT_COMMON | AT_NOCOMMON => at.is_common = Some(sp == AT_COMMON),
            AT_ALIAS => {
                self.expect(LP)?;
                at.alias = self.string_ident()?;
                self.expect(RP)?;
            }
            AT_IFUNC | AT_SYMVER if self.g.options.target.is_linux() => {
                self.expect(LP)?;
                let name = self.string_ident()?;
                self.expect(RP)?;
                if sp == AT_IFUNC {
                    at.resolver = name;
                } else {
                    let all = [self.name(at.versions), self.name(name), b" "].concat();
                    at.versions = self.intern_str(&all);
                }
            }
            AT_WEAKREF => {
                at.fl |= A_WEAKREF;
                if self.eat(LP)? {
                    at.alias = self.string_ident()?;
                    self.expect(RP)?;
                }
            }
            AT_SECTION | AT_ALLOCATE => {
                self.expect(LP)?;
                let mut name = Vec::new();
                self.string_bytes(&mut name)?;
                name.pop();
                let name = name_of_section(&name, self.g.options.target.system);
                at.section = Some(self.g.link.section_named(&name));
                self.expect(RP)?;
            }
            AT_CLEANUP => {
                self.expect(LP)?;
                at.cleanup = self.identifier()?;
                self.next()?;
                self.expect(RP)?;
            }
            AT_MODE => {
                self.expect(LP)?;
                let (n, target) = (self.identifier()?, self.g.options.target);
                let n = self.name(n);
                let mut n = n.strip_prefix(b"__").unwrap_or(n);
                if let [b'V', rest @ ..] = n {
                    let digits = rest.iter().take_while(|c| c.is_ascii_digit()).count();
                    at.size_of_vector = lossy(&rest[..digits]).parse().unwrap_or(0);
                    at.fl |= A_COUNTS_ELEMENTS;
                    at.mode |= MODE_OF_VECTOR;
                    n = &rest[digits..];
                }
                let real;
                if let [b'C', size, b'I', ..] | [size, b'C', ..] = *n {
                    real = [size, if n[0] == b'C' { b'I' } else { b'F' }];
                    n = &real;
                }
                at.mode &= MODE_OF_VECTOR | MODE_OF_CALLS;
                at.mode |= match n {
                    [b'H', b'F', ..] => MODE_OF_FLOAT,
                    [b'B', b'F', ..] => MODE_OF_FLOAT | 1,
                    b"fp16" => MODE_OF_FLOAT | 2,
                    [b'S', b'F', ..] => MODE_OF_FLOAT | 4,
                    [b'D', b'F', ..] => MODE_OF_FLOAT | 8,
                    [b'X', b'F', ..] => MODE_OF_FLOAT | 16,
                    [b'T', b'F', ..] if target.long_double() == Some(Format::QUADRUPLE) => {
                        MODE_OF_FLOAT | 16
                    }
                    b"f32" => MODE_OF_FLOAT | 17,
                    b"f64" => MODE_OF_FLOAT | 18,
                    b"f32x" => MODE_OF_FLOAT | 19,
                    b"f64x" => MODE_OF_FLOAT | 20,
                    [b'T', b'F', ..] | b"f128" if target.is_linux() => MODE_OF_FLOAT | 21,
                    [b'u', b'n', ..] | [b'l', b'i', ..] => 8,
                    [b'Q', b'I', ..] | [b'b', b'y', ..] => 1,
                    [b'H', b'I', ..] => 2,
                    [b'S', b'I', ..] => 4,
                    [b'D', b'I', ..] | [b'w', b'o', ..] | [b'p', b'o', ..] => 8,
                    [b'T', b'I', ..] => 16,
                    _ => return self.err("unsupported: mode"),
                };
                self.next()?;
                self.expect(RP)?;
            }
            AT_VECTOR_SIZE | AT_EXT_VECTOR | AT_NEON_VECTOR | AT_NEON_POLYVECTOR => {
                self.expect(LP)?;
                let Ok(size) = self.const_int()?.try_into() else {
                    return self.err("bad size of a vector");
                };
                at.size_of_vector = size;
                at.mode |= MODE_OF_VECTOR;
                at.fl |= ((sp != AT_VECTOR_SIZE) as u32 * A_COUNTS_ELEMENTS)
                    | ((sp == AT_EXT_VECTOR) as u32 * A_SPREADS);
                self.expect(RP)?;
            }
            AT_NEEDS_AVX => at.fl |= A_NEEDS_AVX,
            AT_TARGET | AT_OPTIMIZE => {
                self.expect(LP)?;
                let mut names = Vec::new();
                while self.tok.k() != RP {
                    if self.tok.k() == STR {
                        self.string_bytes(&mut names)?;
                    } else {
                        names.extend(format!("O{} ", self.const_int()?).bytes());
                    }
                    self.eat(lex::COMMA)?;
                }
                self.add_to_target(at, &names);
                self.expect(RP)?;
            }
            AT_MS_STRUCT if self.convention != Convention::Aapcs => at.fl |= A_MS_STRUCT,
            AT_GCC_STRUCT => at.fl |= A_GCC_STRUCT,
            AT_MS_ABI if self.convention == Convention::SystemV => at.mode |= MODE_OF_CALLS,
            AT_SYSV_ABI if self.convention == Convention::WindowsX64 => {
                return self.err("unsupported: the calling convention of another system");
            }
            AT_COPY => self.copy_attributes(at)?,
            AT_SSO => return self.err("unsupported: scalar_storage_order"),
            AT_PATCHABLE => {
                self.expect(LP)?;
                if self.const_int()? != 0 {
                    return self.err("unsupported: patchable_function_entry");
                } else if self.eat(lex::COMMA)? {
                    self.const_int()?;
                }
                self.expect(RP)?;
            }
            AT_KEEPS_ALL | AT_INTERRUPT if self.g.options.target.arch == Arch::X64 => {
                return self.err("unsupported: a function that keeps all registers");
            }
            _ => {}
        }
        if self.tok.k() == LP {
            self.skip_parens()?;
        }
        Ok(())
    }
    /// Not those that are about linkage or inlining.
    #[cold]
    fn copy_attributes(&mut self, at: &mut Attr) -> Res {
        self.expect(LP)?;
        let e = self.unevaluated(K_TYPEOF)?;
        self.expect(RP)?;
        let s = self.syms[self.lookup(if e.k == E_MEM { e.aux } else { 0 })];
        if s.kind == SY_GLOBAL {
            at.fl |= ((s.fl & SF_NORETURN != 0) as u32 * A_NORETURN)
                | ((s.fl & SF_TWICE != 0) as u32 * A_TWICE);
            at.align = at.align.max(self.alignment_asked_for(s.v).unwrap_or(0));
            at.section = (at.section).or_else(|| self.sections_declared.get(&s.v).copied());
        }
        let t = match self.t(e.ty) {
            t if t.kind == KPTR => self.t(t.base),
            t => t,
        };
        if matches!(t.kind, KSTRUCT | KUNION) {
            at.fl |= ((t.fl & TF_PACKED != 0) as u32 * A_PACKED)
                | ((t.fl & TF_TRANSPARENT != 0) as u32 * A_TRANSPARENT);
            if t.align > t.align_of_members as u32 {
                at.align = at.align.max(t.align);
            }
        }
        Ok(())
    }
    fn add_to_target(&mut self, at: &mut Attr, names: &[u8]) {
        let former = if at.target != 0 {
            self.name(at.target)
        } else {
            b""
        };
        at.target = self.intern_str(&[former, b" ", names].concat());
    }
    /// To what a pointer points to, an array consists of or a function returns.
    #[cold]
    fn apply_mode(&mut self, ty: Ty, at: &mut Attr) -> Res<Ty> {
        self.check_depth()?;
        let t = *self.t(ty);
        if at.mode & MODE_OF_CALLS != 0 {
            at.mode &= !MODE_OF_CALLS;
            let ty = if at.mode != 0 {
                self.apply_mode(ty, at)?
            } else {
                ty
            };
            return self.called_as_on_windows(ty);
        }
        if t.kind == KPTR && at.mode & MODE_OF_VECTOR == 0 {
            return match core::mem::take(&mut at.mode) {
                8 => Ok(ty),
                _ => self.err("this is not the mode of pointers"),
            };
        } else if (KPTR..=KFUNC).contains(&t.kind) && !self.is_record(ty) {
            let base = self.apply_mode(t.base, at)?;
            let new = match t.kind {
                KPTR => self.ptr_to(base),
                KARRAY => self.array_of(base, t.len)?,
                KVLA => return self.err("unsupported: this way to declare vectors"),
                _ => {
                    let function = self.clone_type(ty);
                    self.tm(function).base = base;
                    function
                }
            };
            return Ok(new | ty & 3);
        }
        if t.kind == KCOMPLEX {
            let real = self.apply_mode(t.base, at)?;
            return Ok(self.complex_of(real)? | ty & 3);
        }
        let (mode, u) = (
            core::mem::take(&mut at.mode),
            self.is_unsigned(ty) as u32 * 4,
        );
        let scalar = match mode & !MODE_OF_VECTOR {
            0 => ty & !3,
            1 => T_SCHAR + u,
            2 => T_SHORT + u,
            4 => T_INT + u,
            8 => self.t_ptrdiff + u,
            16 => T_I128 + u,
            float => match (float & !MODE_OF_FLOAT) as u32 {
                half @ ..3 => T_HALF + half * 8,
                size @ ..17 => T_FLOAT + size / 8 * 4,
                format => T_FLOAT32 + (format - 17) * 4,
            },
        };
        if mode & MODE_OF_VECTOR == 0 && t.fl & TF_ATOMIC != 0 {
            return self.atomic_type(scalar | ty & 3);
        } else if mode & MODE_OF_VECTOR == 0 {
            return Ok(scalar | ty & 3);
        }
        let (size, mut len) = (self.t(scalar).size.max(1), at.size_of_vector as i64);
        if at.fl & A_COUNTS_ELEMENTS == 0 {
            len = if len % size == 0 { len / size } else { 0 };
            if len.count_ones() != 1 {
                return self.err("bad size of a vector");
            }
        }
        let mut vector = self.vector_of(scalar, len, at.fl & A_NEEDS_AVX != 0)?;
        if at.fl & A_SPREADS != 0 {
            vector = self.clone_type(vector);
            self.tm(vector).fl |= TF_SPREADS;
        }
        Ok(vector | ty & 3)
    }
    fn called_as_declared(&mut self, name: u32, ty: Ty) -> Res<Ty> {
        let former = self.t(self.syms[self.idents[name].sym].ty);
        match former.kind == KFUNC && former.fl & TF_AS_ON_WINDOWS != 0 {
            true => self.called_as_on_windows(ty),
            false => Ok(ty),
        }
    }
    /// The function to which the type leads.
    fn called_as_on_windows(&mut self, ty: Ty) -> Res<Ty> {
        self.check_depth()?;
        let t = *self.t(ty);
        let new = match t.kind {
            KPTR if t.fl & TF_BLOCK == 0 => {
                let base = self.called_as_on_windows(t.base)?;
                self.ptr_to(base)
            }
            KARRAY => {
                let base = self.called_as_on_windows(t.base)?;
                self.array_of(base, t.len)?
            }
            KFUNC => {
                let function = self.clone_type(ty);
                self.tm(function).fl |= TF_AS_ON_WINDOWS;
                function
            }
            _ => ty,
        };
        Ok(new | ty & 3)
    }
    fn aligned_type(&mut self, ty: Ty, align: u32) -> Ty {
        let known = *self.t(ty);
        self.g.misplaces_vectors |= known.align >= 16 && align < known.align;
        let t = self.types.add(Type {
            align,
            insists_on: align.trailing_zeros() as u8,
            ptr: [0; 4],
            ..known
        }) << 2;
        if known.size < 0 && self.is_record(ty) {
            self.variants_of_incomplete.push((t, align));
        }
        t | ty & 3
    }

    /// Behind a type it may be the name that is declared.
    #[cold]
    fn take_for_keyword(&mut self) -> Res<bool> {
        let (d, next) = (self.syms[self.lookup(self.tok.v())], self.peek()?.k());
        let is_keyword = d.kind == SY_TYPEDEF
            && match d.v as u8 {
                K_ALIGNAS => next == LP,
                K_CONSTEXPR | K_THREAD => matches!(next, IDENT | STAR | KW0..=K_LAST_TYPE),
                _ => false,
            };
        if is_keyword {
            self.tok = self.tok.with_k(d.v as u8);
        }
        Ok(is_keyword)
    }
    #[inline(always)]
    pub(crate) fn specifiers(&mut self) -> Res<Spec> {
        self.specifiers_behind(&Attr::default())
    }
    fn specifiers_behind(&mut self, &at: &Attr) -> Res<Spec> {
        self.check_depth()?;
        let mut s = Spec {
            ty: u32::MAX,
            storage: 0,
            at,
        };
        let (mut seen, mut longs, mut q, mut is_private) = (0u32, 0, 0, false);
        let (mut atomic, mut is_complex, mut is_auto) = (false, false, false);
        let mut turns = 0;
        loop {
            let k = self.tok.k();
            turns += 1;
            if (K_STRUCT..=K_VALIST).contains(&k) && (seen != 0 || s.ty != u32::MAX) {
                return self.err(TWO_TYPES);
            }
            match k {
                IDENT => {
                    if seen != 0 || s.ty != u32::MAX {
                        if self.idents[self.tok.v()].special == SOFT && self.take_for_keyword()? {
                            continue;
                        }
                        break;
                    }
                    let d = &self.syms[self.lookup(self.tok.v())];
                    if d.kind != SY_TYPEDEF {
                        break;
                    } else if d.v != 0 {
                        self.tok = self.tok.with_k(d.v as u8);
                        continue;
                    }
                    s.ty = d.ty;
                }
                K_VOID..=K_INT128 => {
                    let is_again = seen & 1 << (k - K_VOID) != 0;
                    if s.ty != u32::MAX || (is_again && !may_be_repeated(k)) {
                        return self.err(TWO_TYPES);
                    }
                    seen |= 1 << (k - K_VOID);
                    longs += (k == K_LONG) as u32;
                }
                K_CONST => q |= Q_CONST,
                K_TYPEDEF..=K_REGISTER => {
                    if s.storage != 0
                        && s.storage != k
                        && !self.g.options.target.follows_microsoft()
                    {
                        return self.err("more than one storage class");
                    }
                    s.storage = k;
                    is_private = k == K_EXTERN && self.spell(self.tok) != b"extern";
                }
                K_STRUCT | K_UNION => {
                    self.is_type_of_member |= turns != 1 && self.g.options.target.is_linux();
                    s.ty = self.record(k, &mut s.at)?;
                    continue;
                }
                K_ENUM => {
                    s.ty = self.enumeration()?;
                    continue;
                }
                K_VOLATILE => q |= Q_VOL,
                K_RESTRICT | K_EXTENSION => {}
                K_INLINE => s.at.fl |= A_INLINE,
                K_NORETURN => s.at.fl |= A_NORETURN,
                K_THREAD => s.at.fl |= A_THREAD,
                K_AUTO => is_auto = true,
                K_CONSTEXPR => s.at.fl |= A_CONSTEXPR,
                K_ATTRIBUTE => {
                    self.attributes(&mut s.at)?;
                    continue;
                }
                LB if self.peek()?.k() == LB => {
                    self.attributes(&mut s.at)?;
                    continue;
                }
                K_VALIST => s.ty = self.t_valist,
                K_TYPEOF | K_TYPEOF_UNQUAL => {
                    self.next()?;
                    self.expect(LP)?;
                    self.declare_parameters();
                    s.ty = if self.starts_type(self.tok) {
                        self.type_name()?
                    } else {
                        self.unevaluated(K_TYPEOF)?.ty
                    };
                    if k == K_TYPEOF_UNQUAL {
                        s.ty = self.unqualified(s.ty)?;
                    }
                    if self.tok.k() != RP {
                        return self.err("')' expected");
                    }
                }
                K_AUTOTYPE => {
                    s.at.fl |= A_AUTOTYPE;
                    s.ty = T_VOID;
                }
                K_ATOMIC => {
                    atomic = true;
                    self.next()?;
                    if self.eat(LP)? {
                        s.ty = self.type_name()?;
                        self.expect(RP)?;
                    }
                    continue;
                }
                K_ALIGNAS => {
                    self.next()?;
                    self.expect(LP)?;
                    let n = if self.starts_type(self.tok) {
                        let t = self.type_name()?;
                        self.t(t).align
                    } else {
                        self.alignment()?
                    };
                    s.at.align = s.at.align.max(n);
                    s.at.fl |= A_ALIGNAS;
                    self.expect(RP)?;
                    continue;
                }
                K_COMPLEX => is_complex = true,
                _ => break,
            }
            self.next()?;
        }
        s.at.fl |= ((turns == 1) as u32 * A_NONE) | (is_auto as u32 * A_AUTO);
        if s.ty == u32::MAX {
            // `__int64` counts twice.
            if longs > 2 && self.g.options.target.follows_microsoft() {
                longs = 2;
            }
            if !seen.is_power_of_two() && !go_together(seen, longs) || longs > 2 {
                return self.err("these keywords do not make a type");
            }
            let has = |k: u8| seen & 1 << (k - K_VOID) != 0;
            let u = has(K_UNSIGNED) as u32 * 4;
            s.ty = if has(K_CHAR) {
                if u != 0 {
                    T_UCHAR
                } else if has(K_SIGNED) {
                    T_SCHAR
                } else {
                    T_CHAR
                }
            } else if has(K_VOID) {
                T_VOID
            } else if has(K_DOUBLE) || (is_complex && seen == 0) {
                if longs != 0 { T_LDOUBLE } else { T_DOUBLE }
            } else if longs != 0 {
                (if longs == 2 { T_LLONG } else { T_LONG }) + u
            } else if has(K_SHORT) {
                T_SHORT + u
            } else if has(K_FLOAT) {
                T_FLOAT
            } else if has(K_BOOL) {
                T_BOOL
            } else if has(K_INT128) {
                T_I128 + u
            } else {
                s.at.fl |= (seen == 0) as u32 * (A_NO_TYPE | (is_auto as u32 * A_AUTOTYPE));
                T_INT + u
            };
        }
        if s.at.fl & A_CONSTEXPR != 0 {
            s.storage = K_STATIC;
        } else if is_private && s.at.fl & A_INLINE != 0 {
            s.storage = 0;
        }
        if (s.storage == K_TYPEDEF && s.at.fl & A_THREAD != 0)
            || (s.storage != 0 && s.at.fl & (A_AUTO | A_AUTOTYPE | A_CONSTEXPR) == A_AUTO)
        {
            return self.err("more than one storage class");
        }
        if is_complex {
            s.ty = self.complex_of(s.ty)?;
        }
        if atomic {
            s.ty = self.atomic_type(s.ty)?;
        }
        if s.at.mode & MODE_OF_VECTOR != 0 {
            let of_calls = s.at.mode & MODE_OF_CALLS;
            s.at.mode &= !MODE_OF_CALLS;
            s.ty = self.apply_mode(s.ty, &mut s.at)?;
            s.at.mode = of_calls;
        }
        s.ty |= q;
        Ok(s)
    }
    fn unqualified(&mut self, ty: Ty) -> Res<Ty> {
        self.check_depth()?;
        let t = *self.t(ty);
        if t.kind != KARRAY {
            return Ok(self.without_atomic(ty));
        }
        let base = self.unqualified(t.base)?;
        self.array_of(base, t.len)
    }
    fn lookup_tag(&self, id: u32) -> u32 {
        let mut s = self.idents[id].tag();
        while s.wrapping_sub(self.hide0) < self.hide_n {
            s = self.syms[s].prev;
        }
        s
    }
    #[inline(never)]
    fn record(&mut self, k: u8, ahead: &mut Attr) -> Res<Ty> {
        let is_type_of_member = core::mem::take(&mut self.is_type_of_member);
        self.next()?;
        let mut at = Attr::default();
        if ahead.fl & A_DECLSPEC_ALIGN != 0 {
            at.align = ahead.align;
        }
        self.attributes(&mut at)?;
        let (mut ty, mut earlier, follows_gcc) = (0, 0, self.g.options.target.is_linux());
        let kind = if k == K_STRUCT { KSTRUCT } else { KUNION };
        if self.tok.k() == IDENT {
            let id = self.tok.v();
            self.next()?;
            let s = self.lookup_tag(id);
            let here = self.tok.k() == LC || (self.tok.k() == SEMI && !is_type_of_member);
            if s != 0 && (!here || self.syms[s].depth == self.depth) {
                ty = self.syms[s].ty;
                if self.kind(ty) != kind {
                    return self.err("the tag has been declared differently");
                } else if self.tok.k() == LC && self.t(ty).size >= 0 {
                    earlier = core::mem::replace(&mut ty, self.new_type(kind, AGG, -1, 1, 0));
                    self.tm(ty).len = id as i64;
                }
            } else {
                ty = self.new_type(kind, AGG, -1, 1, 0);
                self.tm(ty).len = id as i64;
                self.declare(id, SY_TAG, ty, 0);
            }
            if !follows_gcc {
                self.announce(ty, &mut at);
            }
            if self.tok.k() != LC {
                return Ok(ty);
            }
        }
        if ty == 0 {
            ty = self.new_type(kind, AGG, -1, 1, 0);
            ahead.fl |= A_WITHOUT_TAG;
        }
        let pack_at_start = self.pack;
        self.expect(LC)?;
        let base = self.member_stack.n();
        while self.tok.k() != RC {
            if self.tok.k() == K_STATIC_ASSERT {
                self.static_assert()?;
                continue;
            }
            if self.eat(SEMI)? {
                continue;
            }
            self.is_type_of_member = true;
            let s = self.specifiers()?;
            self.is_type_of_member = false;
            if self.tok.k() == K_STATIC_ASSERT {
                continue;
            } else if s.at.fl & A_NONE != 0 {
                return self.type_expected();
            } else if s.storage != 0 || s.at.fl & (A_AUTO | A_THREAD | A_INLINE) != 0 {
                return self.err("a member has no storage class");
            }
            for is_first in core::iter::once(true).chain(core::iter::repeat(false)) {
                let (mut name, mut mat, mut mty) = (0, s.at, s.ty);
                if self.tok.k() != COLON && !(is_first && matches!(self.tok.k(), SEMI | RC)) {
                    mty = self.declarator(s.ty, &mut name, &mut mat)?;
                    if name == 0 {
                        return self.err("identifier expected");
                    }
                }
                let is_bf = self.eat(COLON)?;
                let bits = if is_bf { self.const_int()? } else { 0 };
                self.attributes(&mut mat)?;
                if mat.mode != 0 {
                    mty = self.apply_mode(mty, &mut mat)?;
                }
                if is_bf
                    && (!self.is_int(mty)
                        || self.is_incomplete(mty)
                        || !((name != 0) as i64..=self.t(mty).size * 8).contains(&bits)
                        || (self.kind(mty) == KBOOL && bits > 1))
                {
                    return self.err("bad bit-field");
                }
                if self.kind(mty) == KVLA {
                    mty = self.with_fixed_length(mty)?;
                    if self.kind(mty) == KVLA {
                        return self.err("unsupported: variable length member");
                    }
                }
                let is_anonymous = |me: &Self| {
                    s.at.fl & A_WITHOUT_TAG != 0
                        || (me.g.options.tags_can_be_members() && me.t(mty).size >= 0)
                };
                if name != 0 || is_bf || (self.is_record(mty) && is_anonymous(self)) {
                    if name == 0 && !is_bf && follows_gcc {
                        (mat.align, mat.fl) = (mat.align * (mat.fl & A_ALIGNAS != 0) as u32, 0);
                    }
                    self.member_stack.push(Member {
                        name,
                        ty: mty,
                        off: mat.align << 1 | mat.fl & A_PACKED,
                        bfo: 0,
                        bfw: bits as u8,
                        is_bf,
                        unit: 0,
                    });
                }
                if !self.eat(lex::COMMA)? {
                    break;
                }
            }
            if self.tok.k() != RC {
                self.expect(SEMI)?;
            }
        }
        if self.t(ty).size >= 0 {
            return self.err("the tag has been defined within its own definition");
        }
        let pack = if follows_gcc {
            self.pack
        } else {
            pack_at_start
        };
        self.next()?;
        self.attributes_but_declspec(&mut at)?;
        let (first, is_union) = (self.members.n(), kind == KUNION);
        let o = &self.g.options;
        at.fl |= o.packs_members as u32 * A_PACKED;
        let as_a_rule = o
            .ms_bitfields
            .unwrap_or_else(|| o.target.follows_microsoft())
            || pack & MS_STRUCT != 0;
        let record = Record {
            base,
            is_union,
            pack: (pack & !MS_STRUCT) as u64,
            has_units_like_microsoft: at.fl & A_MS_STRUCT != 0
                || (as_a_rule && at.fl & A_GCC_STRUCT == 0),
        };
        let layout = self.lay_out(record, &at)?;
        self.member_stack.truncate(base);
        let size = layout.size;
        let n = self.members.n() - first;
        self.place_bit_fields(first, size, is_union)?;
        for i in first..first + n {
            let m = self.members[i];
            if m.name == 0 && !m.is_bf {
                let t = *self.t(m.ty);
                for j in t.first..t.first + t.nall {
                    let inner = self.members[j];
                    if inner.name != 0 {
                        let is_astray = !m.off.is_multiple_of(self.t(inner.ty).size as u32);
                        self.members.push(Member {
                            off: inner.off + m.off,
                            ty: inner.ty | m.ty & 3,
                            unit: inner.unit & !(is_astray as u8 * FITS_ITS_TYPE),
                            ..inner
                        });
                        self.member_names.push(inner.name);
                    }
                }
            }
        }
        let nall = self.members.n() - first;
        let has_volatile = (first..first + n).any(|i| self.has_volatile_parts(self.members[i].ty));
        let has_const = (self.members.slice(first, first + n).iter())
            .any(|it| self.has_constant_parts(it.ty & !((it.name == 0) as u32 * Q_CONST)));
        let has_pointers = (first..first + n).any(|i| self.may_hold_address(self.members[i].ty));
        let at_end = first + if is_union { 0 } else { n.saturating_sub(1) };
        let is_flexible = (self.members.slice(at_end, first + n).iter())
            .any(|it| self.t(it.ty).size < 0 || self.has_flexible_member(it.ty));
        let t = self.tm(ty);
        t.fl |= (has_volatile as u8 * TF_HAS_VOLATILE)
            | (is_flexible as u8 * TF_FLEXIBLE)
            | (has_const as u8 * TF_HAS_CONST)
            | (has_pointers as u8 * TF_HAS_POINTERS)
            | ((at.fl & A_PACKED != 0) as u8 * TF_PACKED);
        t.size = size as i64;
        t.align = layout.align as u32;
        t.align_of_members = layout.align_of_members.min(16) as u8;
        t.insists_on = layout.insists_on.trailing_zeros() as u8;
        t.first = first;
        t.n = n;
        t.nall = nall;
        if at.fl & A_TRANSPARENT != 0 {
            t.fl |= TF_TRANSPARENT;
        }
        self.check_members(ty)?;
        if !self.variants_of_incomplete.is_empty() {
            self.complete_variants(ty);
        }
        if earlier != 0 && !self.compatible(ty, earlier) {
            return self.err("the tag has been defined differently");
        }
        Ok(if earlier != 0 { earlier } else { ty })
    }
    /// For Clang attributes count wherever the tag is named ahead of the definition.
    fn announce(&mut self, record: Ty, at: &mut Attr) {
        let t = self.tm(record);
        if t.size < 0 {
            t.align = t.align.max(at.align);
            t.fl |= (at.fl & A_PACKED != 0) as u8 * TF_PACKED;
            at.align = at.align.max(t.align & !1);
            at.fl |= (t.fl & TF_PACKED != 0) as u32 * A_PACKED;
        }
    }
    #[inline(never)]
    fn enumeration(&mut self) -> Res<Ty> {
        self.next()?;
        let mut at = Attr::default();
        self.attributes(&mut at)?;
        let are_int = self.g.options.target.follows_microsoft();
        let ty;
        let fresh = |s: &mut Self| {
            let t = s.new_type(KUINT, I32, 4, 4, 0);
            s.make_enumeration_like(t, if are_int { T_INT } else { T_UINT });
            s.tm(t).nall = are_int as u32;
            t
        };
        let tag = self.tok;
        let has_tag = self.eat(IDENT)?;
        let fixed = self.fixed_type_of_enumeration()?;
        if has_tag {
            let s = self.lookup_tag(tag.v());
            let is_here = self.tok.k() == LC || fixed.is_some();
            if s != 0 && (!is_here || self.syms[s].depth == self.depth) {
                ty = self.syms[s].ty;
                let t = self.t(ty);
                if t.fl & TF_ENUM == 0 || fixed.is_some_and(|it| self.kind(it) != t.kind) {
                    return self.err("the tag has been declared differently");
                }
            } else {
                ty = fresh(self);
                self.tm(ty).len = tag.v() as i64;
                self.declare(tag.v(), SY_TAG, ty, 0);
            }
        } else {
            ty = fresh(self);
        }
        if let Some(fixed) = fixed {
            self.make_enumeration_like(ty, fixed);
            self.tm(ty).nall = 1;
        }
        if has_tag && self.tok.k() != LC {
            return Ok(ty);
        }
        self.expect(LC)?;
        let (mut v, mut lo, mut hi) = (0i128, 0i128, 0i128);
        let first = self.syms.n();
        let is_again = core::mem::replace(&mut self.tm(ty).n, 1) != 0;
        if self.tok.k() == RC && !are_int {
            return self.err("identifier expected");
        }
        while self.tok.k() != RC {
            let id = self.identifier()?;
            let former = self.declared_here(id);
            self.next()?;
            self.attributes(&mut Attr::default())?;
            if self.eat(ASSIGN)? {
                v = self.const_with_sign()?;
            }
            if are_int && fixed.is_none() {
                v = v as i32 as i128;
            }
            if !has_64_bits(v) || fixed.is_some_and(|it| !self.holds(it, v)) {
                return self.err("the value does not fit the type of the enumeration");
            }
            let is_same = |it: Sym| (it.kind, it.v, it.val) == (SY_ENUM, ty, v as i64);
            if former.map_or(is_again, |it| !is_again || !is_same(it)) {
                return self.redefinition(if is_again { tag.v() } else { id });
            }
            let s = self.declare(
                id,
                SY_ENUM,
                if fixed.is_some() {
                    ty
                } else if self.holds(T_INT, v) {
                    T_INT
                } else if self.holds(T_UINT, v) {
                    T_UINT
                } else if self.holds(T_LONG, v) {
                    T_LONG
                } else {
                    T_ULONG
                },
                ty,
            );
            self.syms[s].val = v as i64;
            lo = lo.min(v);
            hi = hi.max(v);
            v += 1;
            if !self.eat(lex::COMMA)? {
                break;
            }
        }
        self.expect(RC)?;
        self.attributes(&mut at)?;
        let fits = |bits: u32| {
            if lo < 0 {
                lo >= -(1 << (bits - 1)) && hi < 1 << (bits - 1)
            } else {
                hi < 1 << bits
            }
        };
        let is_short = at.fl & A_PACKED != 0 || self.features.now & features::SHORT_ENUMS != 0;
        let like = if is_short && fits(8) {
            T_SCHAR
        } else if is_short && fits(16) {
            T_SHORT
        } else if fits(32) {
            T_INT
        } else {
            T_LONG
        } + (lo >= 0) as u32 * 4;
        let mut like = if are_int { T_INT } else { like };
        if (1..=16).contains(&at.mode) {
            like = self.apply_mode(like, &mut at)?;
            let kept_in = match self.is_wide(like) {
                true => T_LLONG + (lo >= 0) as u32 * 4,
                false => like,
            };
            if !are_int && !(self.holds(kept_in, lo) && self.holds(kept_in, hi)) {
                return self.err("the mode is too small for the values of the enumeration");
            }
        }
        self.make_enumeration_like(ty, fixed.unwrap_or(like));
        self.tm(ty).nall = 1;
        if !self.holds(T_INT, lo) || !self.holds(T_INT, hi) {
            let all = self.syms.slice_mut(first, self.syms.n()).iter_mut();
            all.filter(|s| s.kind == SY_ENUM && s.v == ty)
                .for_each(|s| s.ty = ty);
        }
        Ok(ty)
    }
    pub(crate) fn holds(&self, ty: Ty, v: i128) -> bool {
        let (t, is_signed) = (self.t(ty), !self.is_unsigned(ty));
        let bits = if t.kind == KBOOL { 1 } else { t.size * 8 } - is_signed as i64;
        v >> bits == 0 || (is_signed && v >> bits == -1)
    }
    fn fixed_type_of_enumeration(&mut self) -> Res<Option<Ty>> {
        if self.tok.k() != COLON {
            return Ok(None);
        }
        let next = self.peek()?;
        if !self.starts_type(next) {
            return Ok(None);
        }
        self.next()?;
        let ty = self.specifiers()?.ty;
        if !self.is_int(ty) || self.is_wide(ty) {
            return self.err("integer type expected");
        }
        Ok(Some(ty))
    }
    fn make_enumeration_like(&mut self, ty: Ty, like: Ty) {
        let like = *self.t(like);
        let t = self.tm(ty);
        (t.kind, t.mt, t.size, t.align, t.fl) =
            (like.kind, like.mt, like.size, like.align, like.fl | TF_ENUM);
    }
    pub(crate) fn static_assert(&mut self) -> Res {
        self.next()?;
        self.expect(LP)?;
        let (holds, mut text) = (self.const_int()? != 0, b": ".to_vec());
        if self.eat(lex::COMMA)? {
            self.string_bytes(&mut text)?;
        }
        if !holds {
            let text = lossy(text.strip_suffix(b"\0").unwrap_or_default());
            return self.err(&format!("static assertion failed{text}"));
        }
        self.expect(RP)?;
        self.expect(SEMI)
    }
    #[inline(always)]
    fn pointer_qualifiers(&mut self, at: &mut Attr) -> Res<u32> {
        let mut q = 0;
        loop {
            match self.tok.k() {
                K_CONST => q |= Q_CONST,
                K_VOLATILE => q |= Q_VOL,
                K_ATOMIC => q |= ATOMIC_POINTER,
                K_RESTRICT => {}
                K_ATTRIBUTE => {
                    self.attributes(at)?;
                    continue;
                }
                LB if self.peek()?.k() == LB => {
                    self.attributes(at)?;
                    continue;
                }
                _ => return Ok(q),
            }
            self.next()?;
        }
    }
    #[inline(always)]
    fn qualified_pointer(&mut self, to: Ty, qualifiers: u32) -> Res<Ty> {
        let pointer = self.ptr_to(to);
        if qualifiers >= ATOMIC_POINTER {
            return Ok(self.atomic_type(pointer)? | qualifiers & 3);
        }
        Ok(pointer | qualifiers)
    }
    pub(crate) fn declarator(&mut self, mut ty: Ty, name: &mut u32, at: &mut Attr) -> Res<Ty> {
        while self.tok.k() == STAR {
            self.next()?;
            let qualifiers = self.pointer_qualifiers(at)?;
            ty = match at.fl & A_PTR32 {
                0 => self.qualified_pointer(ty, qualifiers)?,
                _ => T_INT,
            };
            at.fl &= !A_PTR32;
        }
        if self.tok.k() == IDENT {
            *name = self.tok.v();
            self.next()?;
            if self.tok.k() != LP && self.tok.k() != LB {
                return Ok(ty);
            }
        }
        let mark = self.ops.n();
        self.declarator_ops(name, at)?;
        while self.ops.n() > mark {
            ty = match self.ops.pop() {
                DeclOp::PointerOf32Bits => T_INT,
                DeclOp::Pointer { qualifiers } => self.qualified_pointer(ty, qualifiers)?,
                DeclOp::Block { qualifiers } => {
                    if self.kind(ty) != KFUNC {
                        return self.err("a block needs the type of a function");
                    }
                    let block = self.new_type(KPTR, I64, 8, 8, ty);
                    self.tm(block).fl = TF_UNSIGNED | TF_BLOCK;
                    block | qualifiers & 3
                }
                DeclOp::Array { len } => self.array_of(ty, len)?,
                DeclOp::VariableArray { len, known } => {
                    let size = self.size_node(ty);
                    let bytes = self.bin(MUL, I64, len, size);
                    self.vla_of(ty, bytes, known)
                }
                DeclOp::Function(f) => {
                    if matches!(self.kind(ty), KARRAY | KVLA | KFUNC) {
                        return self.err_about("a function cannot return", ty);
                    }
                    self.tm(f).base = self.without_atomic(ty) | ty & 3;
                    f
                }
            };
        }
        Ok(ty)
    }
    /// Pushes the derivations so that the last one applies first.
    fn declarator_ops(&mut self, name: &mut u32, at: &mut Attr) -> Res {
        self.check_depth()?;
        let (mut stars, mut quals, mut are_narrow, mut are_blocks) = (0, 0u128, 0u32, 0u32);
        self.attributes(at)?;
        while matches!(self.tok.k(), STAR | CARET) {
            are_blocks = are_blocks << 1 | (self.tok.k() == CARET) as u32;
            self.next()?;
            quals = quals << 3 | self.pointer_qualifiers(at)? as u128;
            are_narrow = are_narrow << 1 | (at.fl & A_PTR32 != 0) as u32;
            at.fl &= !A_PTR32;
            stars += 1;
        }
        let (mut open, mut convention) = (false, 0);
        if *name == 0 {
            if self.tok.k() == IDENT {
                *name = self.tok.v();
                self.next()?;
            } else if self.tok.k() == LP {
                self.next()?;
                let outside = at.mode & MODE_OF_CALLS;
                at.mode &= !MODE_OF_CALLS;
                self.attributes(at)?;
                if at.mode & MODE_OF_CALLS != 0 && self.tok.k() == STAR {
                    (at.mode, convention) = (at.mode & !MODE_OF_CALLS, TF_AS_ON_WINDOWS);
                }
                at.mode |= outside;
                if self.tok.k() == RP || self.tok.k() == ELLIPSIS || self.starts_type(self.tok) {
                    open = true;
                } else {
                    self.declarator_ops(name, at)?;
                    self.expect(RP)?;
                }
            }
        }
        loop {
            if open || self.tok.k() == LP {
                if !open {
                    self.next()?;
                }
                open = false;
                let may_be_defined = self.depth == 0 && *name != 0 && self.ops.is_empty();
                let f = self.parameters(may_be_defined)?;
                self.tm(f).fl |= convention;
                self.ops.push(DeclOp::Function(f));
            } else if self.tok.k() == LB {
                self.next()?;
                if self.tok.k() == LB {
                    self.standard_attributes(at)?;
                    continue;
                }
                while matches!(self.tok.k(), K_STATIC | K_CONST..=K_ATOMIC) {
                    self.next()?;
                }
                let mut op = DeclOp::Array { len: -1 };
                if self.tok.k() == STAR && self.peek()?.k() == RB {
                    self.next()?;
                    op = DeclOp::Array { len: LEFT_OPEN };
                } else if self.tok.k() != RB {
                    if !matches!(self.tok.k(), NUM | SMALL) || self.peek()?.k() != RB {
                        self.declare_parameters();
                    }
                    let folds = self.f.folds;
                    let e = self.wanting_constant(Self::assignment)?;
                    let e = self.rv(e)?;
                    if !self.is_int(e.ty) {
                        return self.err_about("the size of an array cannot be of type", e.ty);
                    }
                    let n = self.conv(e, T_LLONG)?;
                    if self.is_const(n) && (folds == self.f.folds || self.depth == 0) {
                        let len = self.nd(n).imm();
                        let high = match e.k == E_PAIR && self.is_const(e.aux) {
                            true => self.nd(e.aux).imm(),
                            false => len >> 63,
                        };
                        if high < 0 && !self.is_unsigned(e.ty) {
                            return self.err("negative array size");
                        } else if high != 0 || len < 0 {
                            return self.err("type is too large");
                        }
                        op = DeclOp::Array { len };
                    } else if self.depth == 0 {
                        return self.err("array size is not constant");
                    } else {
                        let is_known = self.is_const(n)
                            && self.nd(n).imm() >= 0
                            && has_only_read_constants(self.f.folds, folds);
                        op = DeclOp::VariableArray {
                            known: is_known.then(|| self.nd(n).imm()),
                            len: self.stash(n),
                        };
                    }
                }
                self.expect(RB)?;
                self.ops.push(op);
            } else {
                break;
            }
        }
        if stars > 32 {
            return self.err("too many levels of pointers in one declarator");
        }
        for _ in 0..stars {
            let qualifiers = (quals & 7) as u32;
            self.ops.push(match (are_narrow & 1, are_blocks & 1) {
                (0, 0) => DeclOp::Pointer { qualifiers },
                (0, _) => DeclOp::Block { qualifiers },
                _ => DeclOp::PointerOf32Bits,
            });
            (quals, are_narrow, are_blocks) = (quals >> 3, are_narrow >> 1, are_blocks >> 1);
        }
        Ok(())
    }
    pub(crate) fn take_from_frame(&mut self, bytes: i64) -> Res {
        self.f.bytes_of_objects = self.f.bytes_of_objects.saturating_add(bytes.max(0));
        if self.f.bytes_of_objects > 1 << 30 {
            return self.err("local variables are too large");
        }
        Ok(())
    }
    fn alignment(&mut self) -> Res<u32> {
        let n = self.const_int()?;
        if !(0..=1 << 28).contains(&n) || n & (n - 1) != 0 {
            return self.err("alignment is not a power of two");
        }
        Ok(n as u32)
    }
    /// A type may name the parameters ahead of it.
    #[cold]
    fn declare_parameters(&mut self) {
        for i in self.f.param_base..self.param_stack.n() {
            let p = self.param_stack[i];
            if p.var == 0 && p.name != 0 {
                let t = *self.t(p.ty);
                let size = if t.mt == AGG { 0 } else { t.size as u32 };
                let v = self.block_var(t.mt, size, t.align);
                self.param_stack[i].var = v;
                self.declare_variable(p.name, p.ty, v);
            }
        }
    }
    pub(crate) fn adjust_parameter(&mut self, ty: Ty) -> Ty {
        let t = self.t(ty);
        match t.kind {
            KARRAY | KVLA => {
                let base = t.base | ty & 3;
                self.ptr_to(base)
            }
            KFUNC => self.ptr_to(ty),
            _ => ty,
        }
    }
    fn parameters(&mut self, may_be_defined: bool) -> Res<Ty> {
        let base = self.param_stack.n();
        let (mark, code, vars) = (self.syms.n(), self.mark(), self.ir.vars.n());
        self.enter_scope()?;
        let mut fl = 0;
        if self.tok.k() == RP {
            fl = if self.g.options.is_c23 { 0 } else { TF_OLD };
        } else if self.tok.k() == IDENT && !self.starts_type(self.tok) {
            fl = TF_OLD;
            loop {
                self.param_stack.push(Param {
                    ty: T_INT,
                    name: self.tok.v(),
                    var: 0,
                });
                let name = self.tok;
                self.expect(IDENT)?;
                if matches!(self.tok.k(), IDENT | STAR) {
                    return self.unknown_type(name);
                } else if !self.eat(lex::COMMA)? {
                    break;
                }
            }
        } else {
            loop {
                if self.eat(ELLIPSIS)? {
                    fl = TF_VARIADIC;
                    break;
                }
                let mut s = self.specifiers()?;
                if s.at.fl & A_NONE != 0 {
                    return self.type_expected();
                } else if !matches!(s.storage, 0 | K_REGISTER) || s.at.fl & (A_AUTO | A_THREAD) != 0
                {
                    return self.err("a parameter has no storage class but register");
                }
                let mut name = 0;
                let mut ty = self.declarator(s.ty, &mut name, &mut s.at)?;
                if self.tok.k() == K_ATTRIBUTE {
                    self.attributes(&mut s.at)?;
                }
                if self.kind(ty) == KVOID {
                    if name != 0 || ty & 3 != 0 || s.storage != 0 || base != self.param_stack.n() {
                        return self.err_about("a parameter cannot be of type", ty);
                    }
                    break;
                }
                if s.at.mode != 0 {
                    ty = self.apply_mode(ty, &mut s.at)?;
                }
                let ty = self.adjust_parameter(ty);
                self.param_stack.push(Param { ty, name, var: 0 });
                if !self.eat(lex::COMMA)? {
                    break;
                }
            }
        }
        if self.param_stack.n() - base > 1 {
            self.check_parameters(base)?;
        }
        self.expect(RP)?;
        if may_be_defined && self.syms.n() != mark {
            self.keep_for_body(mark, self.params.n());
        }
        self.depth -= 1;
        self.pop_syms(mark);
        if !may_be_defined && self.ir.vars.n() != vars {
            self.rewind(code);
            for p in self.param_stack.slice_mut(self.f.param_base, base) {
                p.var = if p.var >= vars { 0 } else { p.var };
            }
        }
        let f = self.new_type(KFUNC, AGG, 1, 1, 0);
        let first = self.params.n();
        self.params
            .extend(self.param_stack.slice(base, self.param_stack.n()));
        let n = self.param_stack.n() - base;
        self.param_stack.truncate(base);
        let t = self.tm(f);
        (t.first, t.fl, t.nall, t.n) = (first, fl, n, if fl == TF_OLD { 0 } else { n });
        Ok(f)
    }
    #[cold]
    fn keep_for_body(&mut self, mark: u32, first_parameter: u32) {
        let declared = self.syms.slice(mark, self.syms.n()).iter();
        let kept = Vec::from_iter(declared.filter(|it| matches!(it.kind, SY_TAG | SY_ENUM)));
        if !kept.is_empty() {
            let all = self.declared_among_parameters.entry(first_parameter);
            all.or_default().extend(kept);
        }
    }
    #[cold]
    pub(crate) fn declare_what_parameters_have(&mut self, first_parameter: u32) {
        let kept = self.declared_among_parameters.get(&first_parameter);
        for it in kept.cloned().unwrap_or_default() {
            let s = self.declare(it.ident, it.kind, it.ty, it.v);
            self.syms[s].val = it.val;
        }
    }
    pub(crate) fn type_name(&mut self) -> Res<Ty> {
        Ok(self.type_name_with_storage()?.ty)
    }
    pub(crate) fn type_name_with_storage(&mut self) -> Res<Spec> {
        let mut s = self.specifiers()?;
        if s.at.fl & A_NONE != 0 {
            return self.type_expected();
        } else if self.tok.k() != RP && self.tok.k() != lex::COMMA {
            s.ty = self.declarator(s.ty, &mut 0, &mut s.at)?;
        }
        if s.at.mode != 0 {
            s.ty = self.apply_mode(s.ty, &mut s.at)?;
        }
        s.ty |= (s.at.fl & A_CONSTEXPR != 0) as u32 * Q_CONST;
        Ok(s)
    }

    /// The symbol of something with linkage. At file scope a name has one symbol, however often it is declared.
    pub(crate) fn declare_global(&mut self, id: u32, ty: Ty, storage: u8, fl: u8) -> u32 {
        let mut s = self.idents[id].sym;
        while self.syms[s].depth != 0 || self.is_hidden(s) {
            s = self.syms[s].prev;
        }
        let known = self.syms[s].kind == SY_GLOBAL || self.syms[s].kind == SY_TLS;
        if known && !(storage == K_STATIC && self.g.bodies[self.syms[s].body].is_only_for_calls) {
            let old = *self.t(self.syms[s].ty);
            let new = self.t(ty);
            let keep = if old.kind == KFUNC {
                new.fl & TF_OLD != 0 && old.fl & TF_OLD == 0
            } else {
                new.size < 0
            };
            if fl & SF_WEAK != 0 {
                self.weaken_symbol(s);
            }
            self.syms[s].fl |= fl & !((self.depth != 0) as u8 * SF_SAW_EXTERN);
            if self.depth == 0 {
                let may_get_length = old.kind == KARRAY && old.size < 0;
                if !may_get_length && (keep || self.says_all_of(self.syms[s].ty, ty)) {
                    return s;
                }
                // A body that is read late sees the type that it would have seen.
                if self.syms[s].fl & SF_STATIC != 0 {
                    self.gsym_of(s);
                }
                let (d, newer) = (self.syms[s], self.declare(id, SY_GLOBAL, ty, 0));
                self.syms[newer] = Sym { prev: s, ty, ..d };
                self.pass_features_on(s, newer, 0);
                return newer;
            }
            let v = self.gsym_of(s);
            let d = self.syms[s];
            let mut seen = self.idents[id].sym;
            while self.is_hidden(seen) {
                seen = self.syms[seen].prev;
            }
            let seen = self.syms[seen];
            let ty = match seen.kind == d.kind && seen.v == v {
                true if keep || self.says_all_of(seen.ty, ty) => seen.ty,
                false if keep && old.kind == KFUNC => d.ty,
                _ => ty,
            };
            let inner = self.declare(id, d.kind, ty, v);
            let it = &mut self.syms[inner];
            (it.fl, it.body, it.val) = (d.fl, d.body, d.val);
            return inner;
        }
        if storage == K_EXTERN {
            let name = self.name(id);
            self.g.declares_bound |=
                matches!(name, b"end" | b"_end") || name.starts_with(b"__start_");
        }
        if self.name(id).starts_with(b"_") && storage != K_STATIC && self.kind(ty) == KFUNC {
            self.note_declaration_of_builtin(id);
        }
        let s = self.declare(id, SY_GLOBAL, ty, 0);
        self.syms[s].fl = fl | if storage == K_STATIC { SF_STATIC } else { 0 };
        s
    }
    #[inline(never)]
    pub(crate) fn gsym_of(&mut self, s: u32) -> u32 {
        let d = self.syms[s];
        if d.v != 0 {
            return d.v;
        }
        let is_fn = self.kind(d.ty) == KFUNC;
        let mut name = if d.val != 0 { d.val as u32 } else { d.ident };
        if d.val == 0 && d.fl & SF_STATIC == 0 {
            let other = self.external_names.iter().find(|it| it[0] == name);
            name = other.map_or(name, |it| it[1]);
            self.syms[s].val = other.map_or(0, |it| it[1] as i64);
        }
        let (label, has_label) = (name, name != d.ident);
        let size = self.t(d.ty).size;
        let size = if size >> 32 == 0 { size as u32 } else { 0 };
        let mut or_else = None;
        if d.fl & SF_STATIC == 0 && (has_label || self.statics_by_label.contains_key(&label)) {
            or_else = self.static_called(label);
            if let Some(g) = or_else.filter(|_| d.fl & SF_WEAK != 0 || !self.may_vanish(label)) {
                self.syms[s].v = g;
                return g;
            }
        }
        let name = self.idents[name].name(&self.long_names);
        let l = &mut self.g.link;
        let g = match d.fl & SF_STATIC {
            0 => l.global(name, is_fn),
            _ => l.local(name, is_fn),
        };
        l.syms[g].returns_twice |=
            is_fn && (d.fl & SF_TWICE != 0 || crate::builtin::returns_twice(name));
        l.syms[g].declared_size = size;
        let it = &mut l.syms[g];
        if is_fn {
            it.align = it.align.max(self.g.options.alignment_of_functions);
            it.fl |= (it.fl & (G_DEFINED | G_IMPORT) == 0) as u16 * G_FUNC;
        }
        if d.fl & SF_WEAK == 0 {
            it.firm_names = it.firm_names.saturating_add(1);
        } else if it.fl & G_DEFINED == 0 {
            it.fl |= G_WEAK;
        }
        self.syms[s].v = g;
        if has_label {
            self.meant_by_labels.insert(g);
        }
        if let Some(other) = or_else {
            l.objects.alternates.push([g, other]);
            l.want(other);
        }
        if d.fl & SF_INLINE_ONLY != 0 && self.g.bodies[d.body].for_calls != 0 {
            self.keep_inline_definition_in_reserve(s);
        } else if d.body != 0 {
            (self.g.link).set_body(g, d.body, d.fl & SF_INLINE_ONLY != 0);
        }
        g
    }
    fn at_file_scope(&self, name: u32) -> u32 {
        let mut s = self.idents[name].sym;
        while self.syms[s].depth != 0 {
            s = self.syms[s].prev;
        }
        s
    }
    /// With linkage, and without a label.
    pub(crate) fn declared_as(&self, name: u32) -> Option<u32> {
        let s = self.at_file_scope(name);
        (matches!(self.syms[s].kind, SY_GLOBAL | SY_TLS) && self.syms[s].val == 0).then_some(s)
    }
    #[cold]
    fn static_called(&mut self, label: u32) -> Option<u32> {
        if let Some(&g) = self.statics_by_label.get(&label) {
            return Some(g);
        }
        let s = (self.declared_as(label)).filter(|&s| self.syms[s].fl & SF_STATIC != 0)?;
        let g = self.gsym_of(s);
        self.g.link.syms[g].fl |= G_POINTED_TO;
        Some(g)
    }
    /// By being inlined, so that it can wrap the function of its name.
    fn may_vanish(&mut self, label: u32) -> bool {
        let is_small = |it: Sym| it.fl & SF_NOINLINE == 0 && self.kind(it.ty) == KFUNC;
        !self.statics_by_label.contains_key(&label)
            && (self.declared_as(label)).is_some_and(|it| is_small(self.syms[it]))
    }
    /// Even if another unit has one that counts for more.
    pub(crate) fn own_definition_called(&mut self, label: u32, is_fn: bool) -> u32 {
        let g = match (self.static_called(label), self.declared_as(label)) {
            (Some(g), _) => return g,
            (None, Some(s)) => self.gsym_of(s),
            (None, None) => (self.g.link).global(self.idents[label].name(&self.long_names), is_fn),
        };
        let mut all = self.g.link.provisional.iter();
        (all.rfind(|it| [it.of, it.tu] == [g, self.index])).map_or(g, |it| it.stand_in)
    }
    /// For a label in assembly that other units cannot see.
    pub(crate) fn keep_to_unit(&mut self, label: u32) -> u32 {
        let declared = self
            .declared_as(label)
            .filter(|&s| self.syms[s].kind == SY_GLOBAL);
        let g = match declared {
            Some(s) => self.keep_declared_to_unit(s),
            None => {
                let (name, l) = (self.idents[label].name(&self.long_names), &mut self.g.link);
                let named = l.find_global(name, hash(name));
                if named >= self.first_symbol && !l.needs_no_host(named) {
                    l.free_name_of(named);
                    named
                } else {
                    l.symbol_of_unit(name, self.index)
                }
            }
        };
        *self.statics_by_label.entry(label).or_insert(g)
    }
    fn keep_declared_to_unit(&mut self, s: u32) -> u32 {
        let (mut all, mut same) = (Vec::new(), s);
        while self.syms[same].kind == SY_GLOBAL && self.syms[same].val == 0 {
            all.push(same);
            same = self.syms[same].prev;
        }
        let is_new = all.iter().all(|&it| self.syms[it].v == 0);
        let mut g = self.gsym_of(s);
        let l = &mut self.g.link;
        if l.syms[g].fl & G_LOCAL != 0 {
        } else if g >= self.first_symbol && !l.defines(g) {
            l.free_name_of(g);
        } else if is_new {
            let (name, was) = (l.name(g).to_vec(), l.syms[g]);
            l.syms[g].firm_names = was.firm_names.saturating_sub(1);
            g = l.local(&name, self.types[self.syms[s].ty >> 2].kind == KFUNC);
        } else if g < self.first_symbol {
            let name = lossy(l.name(g));
            l.fail(format!(
                "unsupported: \"{name}\" has been taken for that of another file"
            ));
            self.g.has_assumed_wrongly = true;
        }
        all.into_iter().for_each(|it| self.syms[it].v = g);
        g
    }
    /// The name may have been used, if only by `typeof`. The first label counts.
    fn give_label(&mut self, s: u32, label: u32) -> Res {
        let Sym { v, val, fl, ty, .. } = self.syms[s];
        if self.name(label).is_empty() {
            return self.err("the label is empty");
        } else if v != 0 && val != 0 {
            return Ok(());
        }
        self.syms[s].val = label as i64;
        if fl & SF_STATIC != 0 {
            let (g, l) = (self.gsym_of(s), &mut self.g.link);
            self.statics_by_label.insert(label, g);
            let label = l.symbol_of_unit(self.idents[label].name(&self.long_names), self.index);
            l.syms[label].alias = g;
            l.syms[g].fl |= G_POINTED_TO;
        }
        if fl & SF_STATIC != 0 || v == 0 {
            return Ok(());
        }
        let is_defined = match self.kind(ty) {
            KFUNC => self.has_defined_function(s),
            _ => fl & SF_HAS_STORAGE != 0,
        };
        let l = &mut self.g.link;
        let is_shared = v < self.first_symbol
            || l.syms[v].fl & G_LOCAL != 0
            || self.meant_by_labels.contains(&v);
        let mut to = if is_defined { v } else { 0 };
        if self.depth == 0 && !is_shared {
            to = l.rename(v, self.idents[label].name(&self.long_names), is_defined);
            self.meant_by_labels.insert(to);
            if let Some(section) = self.sections_declared.remove(&v) {
                self.sections_declared.insert(to, section);
            }
        }
        let mut same = s;
        while self.syms[same].v == v && self.syms[same].depth == self.syms[s].depth && same != 0 {
            (self.syms[same].v, self.syms[same].val) = (to, label as i64);
            same = self.syms[same].prev;
        }
        Ok(())
    }
    pub(crate) fn label_if_declared(&mut self, name: u32, label: u32) -> Res {
        let s = self.idents[name].sym;
        let d = self.syms[s];
        match (d.kind, d.fl & SF_STATIC, d.val, self.depth) {
            (SY_GLOBAL, 0, 0, 0) => self.give_label(s, label),
            _ => Ok(()),
        }
    }
    fn note_alignment(&mut self, s: u32, align: u32) {
        if align != 0 {
            let first = match self.depth {
                0 => self.g.bodies.n(),
                _ => self.f.body,
            };
            let g = self.gsym_of(s);
            let known = self.alignments.entry([g, first]).or_default();
            *known = align.max(*known);
        }
    }
    pub(crate) fn alignment_asked_for(&self, g: u32) -> Option<u32> {
        let last = match self.f.body {
            0 => u32::MAX,
            body => body,
        };
        (self.alignments.range([g, 0]..=[g, last]).map(|it| *it.1)).max()
    }
    fn sym_flags(&self, id: u32, at: &Attr, storage: u8) -> u8 {
        let mut fl = 0;
        if at.fl != 0 {
            fl |= if at.fl & A_NORETURN != 0 {
                SF_NORETURN
            } else {
                0
            } | if at.fl & A_TWICE != 0 { SF_TWICE } else { 0 }
                | if at.fl & A_WEAK != 0 { SF_WEAK } else { 0 };
            if at.fl & A_WEAK_IMPORT != 0 && !matches!(self.tok.k(), LC | ASSIGN) {
                fl |= SF_WEAK;
            }
        }
        if crate::builtin::returns_twice(self.name(id)) {
            fl |= SF_TWICE;
        }
        if self.weak_names.contains(&id) {
            fl |= SF_WEAK;
        }
        if at.fl & A_INLINE == 0 || storage == K_EXTERN {
            fl |= SF_SAW_EXTERN;
        }
        fl
    }
    fn after_declarator(&mut self, ty: &mut Ty, at: &mut Attr) -> Res {
        loop {
            if self.tok.k() == K_ASM {
                self.next()?;
                self.expect(LP)?;
                let label = self.string_ident()?;
                let prefix = self.g.options.target.prefix_of_labels();
                let name = self.name(label).strip_prefix(prefix).map(<[u8]>::to_vec);
                at.asm_name = name.map_or(label, |it| self.intern_str(&it));
                self.expect(RP)?;
            } else if self.tok.k() == K_ATTRIBUTE {
                self.attributes(at)?;
            } else {
                break;
            }
        }
        if at.mode != 0 {
            *ty = self.apply_mode(*ty, at)?;
        }
        *ty |= (at.fl & A_CONSTEXPR != 0) as u32 * Q_CONST;
        Ok(())
    }
    /// The value from which a declaration takes its type.
    #[cold]
    fn value_with_type(&mut self, ty: &mut Ty, is_static: bool) -> Res<Option<Ex>> {
        if self.tok.k() != ASSIGN || matches!(self.kind(*ty), KARRAY | KVLA | KFUNC) {
            return Ok(None);
        }
        self.next()?;
        self.in_static += is_static as u32;
        let has_braces = self.eat(LC)?;
        let e = match self.assignment()? {
            e if e.k == E_MEM && e.fl & X_BITFIELD != 0 => self.cast(e, e.ty)?,
            e => self.rv(e)?,
        };
        let e = self.rounded(e)?;
        if has_braces {
            self.eat(lex::COMMA)?;
            self.expect(RC)?;
        }
        self.in_static -= is_static as u32;
        *ty = *ty & 3
            | match self.t(*ty).fl & TF_ATOMIC {
                0 => e.ty & !3,
                _ => self.atomic_type(e.ty & !3)?,
            };
        Ok(Some(e))
    }
    fn begin_initializer(&mut self, read: Option<Ex>) -> Res<Initializer> {
        Ok(match read {
            Some(e) => Initializer::Read(e),
            None if self.eat(ASSIGN)? => Initializer::InText,
            None => Initializer::Absent,
        })
    }
    fn typedef(&mut self, name: u32, mut ty: Ty, at: &Attr) -> Res {
        let is_news = self.check_typedef(name, ty)?;
        if at.align != 0 {
            ty = self.aligned_type(ty, at.align);
        }
        if at.fl & A_TRANSPARENT != 0 && self.kind(ty) == KUNION {
            self.tm(ty).fl |= TF_TRANSPARENT;
        }
        if is_news || at.align > self.t(self.syms[self.idents[name].sym].ty).align {
            self.declare(name, SY_TYPEDEF, ty, 0);
        }
        Ok(())
    }
    pub(crate) fn qualifiers_of_elements(&self, mut ty: Ty) -> u32 {
        let mut qualifiers = ty & 3;
        while self.kind(ty) == KARRAY {
            ty = self.t(ty).base;
            qualifiers |= ty & 3;
        }
        qualifiers
    }
    pub(crate) fn has_volatile_parts(&self, mut ty: Ty) -> bool {
        while ty & Q_VOL == 0 && self.kind(ty) == KARRAY {
            ty = self.t(ty).base;
        }
        ty & Q_VOL != 0 || (self.is_record(ty) && self.t(ty).fl & TF_HAS_VOLATILE != 0)
    }
    /// Storage for an object that lives as long as the program.
    fn define_object(&mut self, s: u32, at: &Attr, initializer: Initializer) -> Res {
        let first_unused = self.g.link.syms.n();
        let g = self.gsym_of(s);
        self.syms[s].fl |= SF_HAS_STORAGE;
        let ty = self.syms[s].ty;
        let t = *self.t(ty);
        if t.kind == KVOID {
            return self.err_about("incomplete type", ty);
        }
        let declared = t.align.max(at.align).max(self.g.link.syms[g].align);
        let section = (at.section).or_else(|| self.sections_declared.get(&g).copied());
        let has_value = !matches!(initializer, Initializer::Absent) && self.init_depth == 0;
        let set = match section.or_else(|| has_value.then_some(self.section)) {
            Some(Section::OfSet(set)) if self.syms[s].kind != SY_TLS => Some(set),
            _ => None,
        };
        let is_in_set = set.is_some();
        let set = set.filter(|&it| (self.g.link).can_join(g, it, t.size, declared));
        let align = match is_in_set {
            true => declared,
            false => declared.max(self.least_alignment_of_variable(ty)),
        };
        let it = &mut self.g.link.syms[g];
        let was_movable = core::mem::take(&mut it.may_move);
        if was_movable && !it.addr.is_multiple_of(align as u64) {
            (it.fl, it.addr) = (it.fl & !G_DEFINED, 0);
        }
        let constants = match set {
            Some(_) => Some(Holds::PartOfSet),
            None if matches!(section, Some(Section::OfCode)) && !self.may_hold_address(ty) => {
                Some(Holds::Code)
            }
            None => self.constants_in(ty).filter(|_| section.is_none()),
        };
        if !matches!(initializer, Initializer::Absent) {
            if let Section::OfCalls(turn) = section.unwrap_or(self.section) {
                self.g.link.note_call(turn, g);
            }
            if self.g.link.syms[g].fl & G_INIT != 0 {
                return self.redefinition(self.syms[s].ident);
            }
            let noted = self.g.link.noted();
            let read = match initializer {
                Initializer::Read(e) => Some(e),
                _ => None,
            };
            let holds = constants.unwrap_or(Holds::Variables);
            let ty = self.static_init(g, ty, align, holds, read)?;
            self.syms[s].ty = ty;
            // A function that has been read without the value has to look the same when it is read again.
            let is_constant = g == first_unused
                && !is_in_set
                && self.qualifiers_of_elements(ty) == Q_CONST
                && noted == self.g.link.noted();
            self.g.link.syms[g].fl |= G_INIT | if is_constant { G_CONSTANT } else { 0 };
            if noted != self.g.link.noted() {
                self.g.link.syms[g].fl |= G_HOLDS_ADDRESSES;
            }
        } else if self.is_incomplete(ty) || (self.depth == 0 && self.has_flexible_member(ty)) {
            if self.depth != 0 {
                return self.err_about("incomplete type", ty);
            }
            self.tentative.push(s);
            self.sections_declared.extend(section.map(|it| (g, it)));
        } else if at.is_common.unwrap_or(self.g.options.common)
            && self.syms[s].fl & SF_STATIC == 0
            && self.syms[s].kind != SY_TLS
            && section.is_none()
        {
            self.g.link.add_common(g, t.size as u64, align);
        } else if !(self.g.link).place_unless_placed(
            g,
            t.size as u64,
            align as u64,
            self.init_depth,
            match constants {
                _ if set.is_some() => Holds::PartOfSet,
                _ if self.depth != 0 => Holds::Zeros,
                Some(constants) if t.size < 4096 => constants,
                _ => Holds::ZerosSoFar,
            },
        ) && self.g.link.syms[g].fl & G_INIT == 0
        {
            return self.err(DOES_NOT_FIT);
        }
        let l = &mut self.g.link;
        if let Some(set) = set.filter(|_| l.defines(g)) {
            let at = (l.syms[g].addr - l.base) as u32;
            l.add_to_set(set, at, l.syms[g].size, align, false);
        }
        let s = &mut l.syms[g];
        s.align = declared;
        s.may_move = (was_movable || g == first_unused) && s.fl & G_INIT == 0 && self.depth == 0;
        if at.fl & A_USED != 0 || section.is_some() || is_in_set {
            s.fl |= G_POINTED_TO;
        }
        Ok(())
    }
    pub(crate) fn weaken(&mut self, name: u32) {
        self.weak_names.push(name);
        let s = self.idents[name].sym;
        if self.syms[s].kind == SY_GLOBAL {
            self.weaken_symbol(s);
        }
    }
    pub(crate) fn weaken_symbol(&mut self, s: u32) {
        let (Sym { v: g, fl, .. }, l) = (self.syms[s], &mut self.g.link);
        self.syms[s].fl |= SF_WEAK;
        if g != 0 && fl & SF_WEAK == 0 && l.syms[g].firm_names != u8::MAX {
            l.syms[g].firm_names = l.syms[g].firm_names.saturating_sub(1);
        }
        if g != 0 && !l.defines(g) {
            l.syms[g].fl |= G_WEAK;
        } else if g != 0 && fl & (SF_WEAK | SF_STATIC) == 0 {
            let it = (self.index, self.name(self.syms[s].ident).to_vec());
            if !self.g.options.weak_names.contains(&it) {
                self.g.weakened_late.push(it);
            }
        }
    }
    pub(crate) fn weaken_ahead(&mut self) {
        for i in 0..self.g.options.weak_names.len() {
            let (unit, name) = self.g.options.weak_names[i].clone();
            if unit == self.index {
                let name = self.intern_str(&name);
                self.weak_names.push(name);
            }
        }
    }
    /// They go by the names that the assembler would see, once it has seen all.
    pub(crate) fn define_aliases(&mut self) {
        for [name, other] in core::mem::take(&mut self.weak_aliases) {
            let Some(sym) = self.declared_as(other).or_else(|| self.declared_as(name)) else {
                continue;
            };
            let is_fn = self.kind(self.syms[sym].ty) == KFUNC;
            let stand_in = self.own_definition_called(other, is_fn);
            let (name, l) = (self.idents[name].name(&self.long_names), &mut self.g.link);
            let of = l.global(name, is_fn);
            l.syms[of].fl |= G_PROVISIONAL;
            l.add_provisional(of, stand_in, self.index, sym);
        }
        for [sym, label] in core::mem::take(&mut self.aliases) {
            let Sym { v, ty, .. } = self.syms[sym];
            let to = self.own_definition_called(label, self.kind(ty) == KFUNC);
            self.g.link.alias(v, to);
        }
    }
    fn is_tolerated_double(&mut self, s: u32) -> bool {
        if !self.g.link.rules.tolerates_doubles
            || self.syms[s].fl & (SF_STATIC | SF_HAS_STORAGE) != 0
        {
            return false;
        }
        let g = self.gsym_of(s);
        self.g.link.syms[g].fl & G_INIT != 0 && !self.has_defined_function(s)
    }
    /// What is defined in place of a weak symbol.
    fn stand_in_if_weak(&mut self, s: u32) -> u32 {
        let d = self.syms[s];
        if d.fl & (SF_WEAK | SF_STATIC) != SF_WEAK && !self.is_tolerated_double(s) {
            return s;
        }
        let (of, tu) = (self.gsym_of(s), self.index);
        let l = &mut self.g.link;
        if l.syms[of].fl & G_PROVISIONAL != 0
            && let Some(it) = l.provisional.iter().rfind(|it| it.of == of && it.tu == tu)
        {
            self.syms[it.sym].ty = d.ty;
            return it.sym;
        }
        l.syms[of].fl |= G_PROVISIONAL;
        let fl = d.fl & !SF_WEAK | SF_STATIC | SF_NOINLINE;
        let sym = self.syms.add(Sym { fl, v: 0, ..d });
        let stand_in = self.gsym_of(sym);
        self.g.link.syms[stand_in].align = self.g.link.syms[of].align;
        if self.kind(d.ty) == KFUNC {
            // Programs count on that to keep what is handed to it from being left out.
            self.pass_features_on(s, sym, crate::features::OPAQUE);
        }
        self.g.link.add_provisional(of, stand_in, tu, sym);
        sym
    }
    /// However often a function is read, it has the same objects, but for those that lead to its labels.
    fn static_local(&mut self, s: u32, at: &Attr, initializer: Initializer) -> Res {
        let body = match self.g.bodies[self.f.body] {
            Body { original: 0, .. } => self.f.body,
            it => it.original,
        };
        let next = match self.f.last_static {
            0 => self.g.bodies[body].statics,
            last => self.g.statics[last].next,
        };
        if next != 0 {
            self.f.last_static = next;
            return self.static_local_again(s, at, initializer);
        }
        let mut e = 0;
        if body != 0 {
            e = self.g.statics.add(Static::default());
            match core::mem::replace(&mut self.f.last_static, e) {
                0 => self.g.bodies[body].statics = e,
                last => self.g.statics[last].next = e,
            }
        }
        let labels = |it: &Tu| [it.g.link.labels.n(), it.f.pointers_to_tables];
        let traces = |it: &Tu| [it.named.n(), it.syms.n(), it.f.last_static, it.f.loops];
        let before = (labels(self), traces(self));
        self.define_object(s, at, initializer)?;
        let (g, leads_to_labels) = (self.syms[s].v, before.0 != labels(self));
        self.g.link.syms[g].fl |= leads_to_labels as u16 * G_LABELS;
        let again = match leads_to_labels {
            true if at.section.is_some() || at.asm_name != 0 => Again::Overwrite,
            true => Again::Define,
            false if before.1 != traces(self) => Again::Read,
            false => Again::Skip,
        };
        if matches!(again, Again::Overwrite) {
            self.f.flags |= FN_ADDS_TO_SET | FN_NO_TIER;
        }
        let (len, it) = (self.t(self.syms[s].ty).len as u32, &mut self.g.statics[e]);
        (it.g, it.len, it.again) = (g, len, again);
        Ok(())
    }
    fn static_local_again(&mut self, s: u32, at: &Attr, initializer: Initializer) -> Res {
        let Static { g, len, again, .. } = self.g.statics[self.f.last_static];
        if matches!(again, Again::Define | Again::Read) {
            let align = at.align;
            let (at, section) = (
                Attr {
                    align,
                    ..Attr::default()
                },
                Some(Section::Other),
            );
            self.define_object(s, &Attr { section, ..at }, initializer)?;
            if matches!(again, Again::Define) {
                self.g.link.syms[self.syms[s].v].fl |= G_LABELS;
            } else {
                self.syms[s].v = g;
            }
            return Ok(());
        }
        self.syms[s].v = g;
        let t = *self.t(self.syms[s].ty);
        if t.size < 0 {
            self.syms[s].ty = self.array_of(t.base, len as i64)? | self.syms[s].ty & 3;
        }
        if matches!(again, Again::Overwrite) {
            self.f.flags |= FN_ADDS_TO_SET | FN_NO_TIER | FN_LABELADDR;
            let function = self.syms[self.g.bodies[self.f.body].sym].v;
            if self.g.link.syms[function].fl & G_DEFINED == 0 {
                self.g.link.forget_value_of(g);
                return (self.static_init(g, self.syms[s].ty, 1, Holds::Variables, None)).map(drop);
            }
        }
        if !matches!(initializer, Initializer::InText) {
            return Ok(());
        } else if self.tok.k() == LC {
            return self.skip_braces();
        }
        let (mut depth, mut choices) = (0, 0);
        loop {
            match self.tok.k() {
                LC | LP | LB => depth += 1,
                RC | RP | RB => depth -= 1,
                QUEST if depth == 0 => choices += 1,
                COLON if depth == 0 => choices -= 1,
                lex::COMMA | SEMI if depth + choices == 0 => return Ok(()),
                _ => {}
            }
            self.next()?;
        }
    }
    fn declare_static(&mut self, name: u32, ty: Ty, at: &Attr) -> u32 {
        let kind = if at.fl & A_THREAD != 0 {
            SY_TLS
        } else {
            SY_GLOBAL
        };
        let sym = self.declare(name, kind, ty, 0);
        self.syms[sym].fl = SF_STATIC;
        sym
    }
    #[cold]
    pub(crate) fn static_literal(&mut self, s: &Spec) -> Res<Ex> {
        let sym = self.declare_static(0, s.ty, &s.at);
        if self.is_outside_of_code() {
            self.define_object(sym, &s.at, Initializer::InText)?;
        } else {
            self.static_local(sym, &s.at, Initializer::InText)?;
        }
        Ok(match self.syms[sym] {
            it if it.kind == SY_TLS => self.thread_local(sym),
            it => memx(self.gaddr(it.v, 0), it.ty),
        })
    }
    pub(crate) fn finish_tentative(&mut self) -> Res {
        for i in 0..self.tentative.n() {
            let s = self.tentative[i];
            let g = self.g.link.aliased(self.syms[s].v);
            let t = *self.t(self.syms[s].ty);
            if self.g.link.syms[g].fl & G_DEFINED == 0 {
                self.require_initializable_type(self.syms[s].ty)?;
                let size = if t.size >= 0 {
                    t.size
                } else {
                    self.t(t.base).size
                };
                if t.size < 0 && self.sections_declared.contains_key(&g) {
                    self.syms[s].ty = self.array_of(t.base, 1)? | self.syms[s].ty & 3;
                    self.define_object(s, &Attr::default(), Initializer::Absent)?;
                    continue;
                }
                let l = &mut self.g.link;
                let align = t.align.max(l.syms[g].align).max(16);
                if self.g.options.common && self.syms[s].fl & SF_STATIC == 0 {
                    l.add_common(g, size as u64, align);
                } else {
                    l.place(g, size as u64, align as u64, 0, Holds::ZerosSoFar);
                }
            }
        }
        self.tentative.clear();
        Ok(())
    }

    pub(crate) fn external_declaration(&mut self) -> Res {
        match self.tok.k() {
            SEMI => return self.next(),
            K_STATIC_ASSERT => return self.static_assert(),
            K_ASM => return self.asm_at_file_scope(),
            _ => {}
        }
        self.begin_toplevel();
        let s = self.specifiers()?;
        if self.eat(SEMI)? {
            return Ok(());
        } else if self.tok.k() == K_STATIC_ASSERT {
            return self.static_assert();
        }
        loop {
            let (mut name, mut at, first) = (0, s.at, self.tok);
            let mut ty = self.declarator(s.ty, &mut name, &mut at)?;
            if name == 0 {
                return self.err("identifier expected");
            } else if s.at.fl & A_NONE != 0
                && matches!(self.tok.k(), IDENT | STAR)
                && (first.k(), ty) == (IDENT, s.ty)
            {
                return self.unknown_type(first);
            } else if s.at.fl & (A_AUTO | A_AUTOTYPE) == A_AUTO {
                return self.err("auto is for the variables of a function");
            }
            self.after_declarator(&mut ty, &mut at)?;
            let mut read = None;
            if at.fl & A_AUTOTYPE != 0 {
                read = self.value_with_type(&mut ty, true)?;
            }
            if s.storage == K_TYPEDEF {
                self.typedef(name, ty, &at)?;
            } else if s.storage == K_REGISTER {
                self.declare_global_register(name, ty, at.asm_name)?;
            } else if at.fl & A_WEAKREF != 0 && at.alias != 0 {
                let sym = self.declare_global(name, ty, K_EXTERN, SF_WEAK);
                let to = *self.weak_references.get(&at.alias).unwrap_or(&at.alias);
                self.weak_references.insert(name, to);
                self.syms[sym].val = to as i64;
            } else if !self.only_announces_intrinsic(name) {
                let fl = self.sym_flags(name, &at, s.storage);
                let is_fn = self.kind(ty) == KFUNC;
                if is_fn && self.t(ty).fl & TF_OLD != 0 && self.t(ty).nall != 0 {
                    self.old_parameters(ty)?;
                    self.tm(ty).nall *= (self.tok.k() == LC) as u32;
                }
                if is_fn && at.fl & A_THREAD != 0 {
                    return self.err("a function cannot be thread-local");
                }
                if is_fn {
                    ty = self.called_as_declared(name, ty)?;
                }
                self.check_global(name, ty, s.storage, &at)?;
                if at.fl & A_INLINE != 0 && s.storage != K_STATIC {
                    self.declared_inline.push(name);
                }
                let sym = self.declare_global(name, ty, s.storage, fl);
                if self.syms[sym].fl & SF_INLINE_ONLY != 0
                    && (self.tok.k() == LC || at.alias | at.resolver != 0)
                {
                    self.drop_inline_definition(sym);
                }
                if at.asm_name != 0 {
                    self.give_label(sym, at.asm_name)?;
                }
                if self.tok.k() == LC || at.asm_name | at.alias | at.resolver != 0 {
                    self.declared_builtins.remove(&name);
                }
                self.asm.note_if_naked(name, &mut at);
                if is_fn {
                    self.note_features(sym, at.target);
                }
                if at.fl & A_THREAD != 0 {
                    self.syms[sym].kind = SY_TLS;
                }
                if at.resolver | at.versions != 0 {
                    self.name_indirectly(sym, at.resolver * is_fn as u32, at.versions)?;
                }
                if at.alias != 0 {
                    let g = self.gsym_of(sym);
                    let stand_in = self.stand_in_if_weak(sym);
                    if is_fn && self.syms[stand_in].fl & SF_STATIC == 0 {
                        self.g.exported.push([g, self.index, ty]);
                    }
                    self.aliases.push([stand_in, at.alias]);
                } else if is_fn {
                    self.note_attributes_of_function(sym, &at);
                    if self.tok.k() == LC {
                        let stand_in = self.stand_in_if_weak(sym);
                        self.function_definition(stand_in, ty, s.storage, &at)?;
                        if self.g.bodies[self.syms[sym].body].for_calls == 0 {
                            self.note_calls_of(sym);
                        }
                        return Ok(());
                    } else if self.syms[sym].fl & SF_INLINE_ONLY != 0 && fl & SF_SAW_EXTERN != 0 {
                        self.make_inline_definition_external(sym);
                        if self.syms[sym].fl & SF_INLINE_ONLY == 0 {
                            self.note_calls_of(sym);
                        }
                    }
                } else {
                    let initializer = self.begin_initializer(read)?;
                    if s.storage != K_EXTERN || !matches!(initializer, Initializer::Absent) {
                        let stand_in = self.stand_in_if_weak(sym);
                        self.define_object(stand_in, &at, initializer)?;
                        self.syms[sym].ty = self.syms[stand_in].ty;
                    } else if at.align != 0 {
                        let g = self.gsym_of(sym);
                        let it = &mut self.g.link.syms[g];
                        it.align = it.align.max(at.align);
                    }
                    if let (Some(section), K_EXTERN) = (at.section, s.storage) {
                        let g = self.gsym_of(sym);
                        self.sections_declared.insert(g, section);
                    }
                    self.note_alignment(sym, at.align);
                }
            }
            if !self.eat(lex::COMMA)? {
                return self.expect(SEMI);
            }
        }
    }
    fn note_attributes_of_function(&mut self, sym: u32, at: &Attr) {
        if let Some(Section::OfSet(set)) = at.section {
            let g = self.gsym_of(sym);
            self.g.link.sets.functions.push((set, g));
        }
        if at.align != 0 {
            let g = self.gsym_of(sym);
            self.g.link.syms[g].align = at.align;
            self.note_alignment(sym, at.align);
        }
        if at.called != Called::AsUsual {
            let g = self.gsym_of(sym);
            self.g.link.syms[g].called = at.called;
        }
        let Sym { fl, val, ident, .. } = self.syms[sym];
        if at.fl & A_USED != 0 && fl & SF_STATIC != 0 && val == 0 {
            let g = self.gsym_of(sym);
            self.g.link.syms[g].fl |= G_POINTED_TO;
            self.statics_by_label.insert(ident, g);
        }
        if at.fl & (A_CONSTRUCTOR | A_DESTRUCTOR) != 0 {
            let kinds = [(A_CONSTRUCTOR, When::AtStart), (A_DESTRUCTOR, When::AtEnd)];
            for ((kind, when), priority) in kinds.into_iter().zip(at.priorities) {
                if at.fl & kind != 0 {
                    let (priority, target) =
                        (priority.map(|it| it.get() - 1), self.g.options.target);
                    let turn = Turn::for_attribute(when, priority, target.system);
                    let key = (self.syms[sym].ident, when);
                    self.calls_announced.entry(key).or_insert(Some(turn));
                }
            }
            if self.has_defined_function(sym) {
                self.note_calls_of(sym);
            }
        }
        self.g.has_always_inline |= at.fl & A_ALWAYS_INLINE != 0;
        self.syms[sym].fl |= ((at.fl & A_ALWAYS_INLINE != 0) as u8 * SF_ALWAYS_INLINE)
            | ((at.fl & A_NOINLINE != 0) as u8 * SF_NOINLINE);
    }
    pub(crate) fn has_defined_function(&self, sym: u32) -> bool {
        let (Sym { v, fl, body, .. }, l) = (self.syms[sym], &self.g.link);
        match fl & SF_STATIC {
            0 => {
                (self.g.exported.all().iter()).any(|it| it[..2] == [v, self.index])
                    || (l.provisional.iter()).any(|it| [it.of, it.tu] == [v, self.index])
            }
            _ => body != 0 || (v != 0 && l.defines(v)),
        }
    }
    /// Of a function that this unit defines.
    fn note_calls_of(&mut self, sym: u32) {
        for when in [When::AtStart, When::AtEnd] {
            let announced = self.calls_announced.get_mut(&(self.syms[sym].ident, when));
            if let Some(turn) = announced.and_then(Option::take) {
                let g = self.gsym_of(sym);
                self.g.link.note_call(turn, g);
            }
        }
    }
    #[cold]
    fn old_parameters(&mut self, f: Ty) -> Res {
        let (first, n) = (self.t(f).first, self.t(f).nall);
        let (base, mark) = (self.param_stack.n(), self.syms.n());
        self.enter_scope()?;
        while self.tok.k() != LC && self.tok.k() != SEMI && self.tok.k() != lex::COMMA {
            let s = self.specifiers()?;
            while self.tok.k() != SEMI {
                let (mut name, mut at) = (0, s.at);
                let mut ty = self.declarator(s.ty, &mut name, &mut at)?;
                self.after_declarator(&mut ty, &mut at)?;
                let ty = self.adjust_parameter(ty);
                let Some(i) = (first..first + n).find(|&i| self.params[i].name == name) else {
                    return self.err("no such parameter");
                };
                self.params[i].ty = ty;
                self.param_stack.push(self.params[i]);
                if !self.eat(lex::COMMA)? {
                    break;
                }
            }
            self.expect(SEMI)?;
        }
        self.check_parameters(base)?;
        self.keep_for_body(mark, first);
        self.depth -= 1;
        self.pop_syms(mark);
        while self.param_stack.n() > base {
            let p = self.param_stack.pop();
            for it in self.params.slice_mut(first, first + n) {
                it.var = if it.name == p.name { p.var } else { it.var };
            }
        }
        Ok(())
    }
    /// System V promises that much.
    pub(crate) fn least_alignment_of_variable(&self, ty: Ty) -> u32 {
        let t = self.t(ty);
        let is_large_array = t.kind == KARRAY && (t.size >= 16 || t.size < 0);
        if is_large_array { 16 } else { 1 }
    }
    /// A variable in the frame, declared under its name.
    pub(crate) extern "C" fn declare_local(&mut self, name: u32, ty: Ty, align: u32) -> Res<Ex> {
        let t = *self.t(ty);
        let declared = t.align.max(align);
        let align = declared.max(self.least_alignment_of_variable(ty));
        self.require_initializable_type(ty)?;
        self.take_from_frame(t.size)?;
        if align > 16 {
            self.take_from_frame(align as i64)?;
        }
        let v = self.named_var(t.mt, t.size.max(0) as u32, align);
        let l = self.declare_variable(name, ty, v);
        if align != declared {
            self.syms.last().val = declared as i64;
        }
        Ok(l)
    }
    #[inline(always)]
    pub(crate) fn declare_variable(&mut self, name: u32, ty: Ty, v: u32) -> Ex {
        let t = *self.t(ty);
        if t.mt < AGG && t.fl & TF_ATOMIC == 0 {
            if ty & Q_VOL != 0 {
                self.ir.vars[v].fl |= V_VOLATILE;
            }
            self.declare(name, SY_VAR, ty, v);
            return Ex {
                k: E_VAR,
                ..rvx(v, ty)
            };
        }
        self.declare(name, SY_AGG, ty, v);
        // The uses of its name are not counted.
        self.ir.vars[v].addrs = (t.mt < AGG) as u32 * (u32::MAX / 2);
        memx(self.laddr(v, 0), ty)
    }
    pub(crate) fn local_declaration(&mut self, ahead: &Attr) -> Res {
        let s = self.specifiers_behind(ahead)?;
        if self.eat(SEMI)? {
            return Ok(());
        } else if self.tok.k() == K_STATIC_ASSERT {
            return self.static_assert();
        }
        loop {
            let (mut name, mut at) = (0, s.at);
            let mut ty = self.declarator(s.ty, &mut name, &mut at)?;
            if matches!(self.tok.k(), K_ATTRIBUTE | K_ASM)
                || at.mode != 0
                || at.fl & A_CONSTEXPR != 0
            {
                self.after_declarator(&mut ty, &mut at)?;
            }
            let (block, mut read) = (self.f.scope, None);
            if at.fl & A_AUTOTYPE != 0 {
                read = self.value_with_type(&mut ty, s.storage == K_STATIC)?;
            }
            if name == 0 {
                return self.err("identifier expected");
            }
            if self.kind(ty) == KVLA
                && (matches!(s.storage, K_STATIC | K_EXTERN) || self.tok.k() == ASSIGN)
            {
                ty = self.with_fixed_length(ty)?;
            }
            let t = *self.t(ty);
            if s.storage != 0 || at.fl & A_THREAD != 0 {
                self.check_storage_of_local(&s, ty)?;
            }
            let has_linkage = t.kind == KFUNC || s.storage == K_EXTERN;
            if s.storage != K_TYPEDEF && !has_linkage {
                self.require_new_name(name)?;
            }
            if s.storage == K_TYPEDEF {
                self.typedef(name, ty, &at)?;
            } else if has_linkage {
                self.check_global(name, ty, K_EXTERN, &at)?;
                let fl = self.sym_flags(name, &at, s.storage);
                let sym = self.declare_global(name, ty, K_EXTERN, fl);
                if at.asm_name != 0 {
                    self.give_label(sym, at.asm_name)?;
                }
                if at.fl & A_THREAD != 0 {
                    self.syms[sym].kind = SY_TLS;
                }
                match t.kind {
                    KFUNC => self.note_attributes_of_function(sym, &at),
                    _ => self.note_alignment(sym, at.align),
                }
                if self.tok.k() == LC {
                    return self.err("unsupported: nested function");
                }
            } else if s.storage == K_STATIC {
                let sym = self.declare_static(name, ty, &at);
                let initializer = self.begin_initializer(read)?;
                self.static_local(sym, &at, initializer)?;
                if at.asm_name != 0 {
                    self.give_label(sym, at.asm_name)?;
                }
                self.note_alignment(sym, at.align);
            } else if let Some(e) = read {
                let inner = std::mem::replace(&mut self.f.scope, block);
                let l = self.declare_local(name, ty, at.align)?;
                self.f.scope = inner;
                let a = self.assign(l, e)?;
                self.discard(a)?;
                self.end_expr();
                if at.cleanup != 0 {
                    self.add_cleanup(at.cleanup, l)?;
                }
            } else if t.kind == KVLA {
                self.end_expr();
                self.save_stack();
                let (size, align) = (self.var_node(t.first), t.align.max(at.align) as i64);
                let more = if align > 16 { align - 1 } else { 0 };
                let (room, mask) = (self.add_off(size, more), self.iconst(I64, !more));
                let a = self.alloca(room);
                let a = self.add_off(a, more);
                let a = self.bin(AND, I64, a, mask);
                let v = self.new_var(I64, 8, 8);
                let n = self.set_var(v, a);
                self.eval(n);
                let s = self.declare(name, SY_VLA, ty, v);
                self.syms[s].val = at.align as i64;
                let has_braces = self.eat(ASSIGN)?;
                if has_braces {
                    self.expect(LC)?;
                    self.expect(RC)?;
                }
                if has_braces || self.g.options.clears_variables {
                    let args = [self.var_node(v), self.iconst(I32, 0), size];
                    let n = self.call_runtime("memset", VOID, &args);
                    self.eval(n);
                }
                if at.cleanup != 0 {
                    let array = memx(self.var_node(v), ty);
                    self.add_cleanup(at.cleanup, array)?;
                }
            } else {
                self.end_expr();
                if t.size < 0 && !(t.kind == KARRAY && self.tok.k() == ASSIGN) {
                    return self.err_about("incomplete type", ty);
                }
                let l = self.declare_local(name, ty, at.align)?;
                if at.asm_name != 0 {
                    self.pin_variable(l, at.asm_name)?;
                }
                if self.tok.k() == ASSIGN {
                    self.next()?;
                    let sym = self.syms.n() - 1;
                    if l.k == E_VAR && self.tok.k() != LC {
                        let folds = self.f.folds;
                        let e = self.assignment()?;
                        let v = self.conv(e, ty)?;
                        if ty & 3 == Q_CONST
                            && matches!(self.nd(v).op, CONST | FCONST | GADDR)
                            && has_only_read_constants(self.f.folds, folds)
                            && at.asm_name == 0
                        {
                            self.syms[sym].val = v as i64;
                        }
                        let n = self.set_var(l.n, v);
                        self.eval(n);
                    } else {
                        let ty = self.local_init(l)?;
                        self.syms[sym].ty = ty;
                    }
                    self.end_expr();
                } else if self.g.options.clears_variables && at.asm_name == 0 {
                    let at = if l.k == E_VAR {
                        self.laddr(l.n, 0)
                    } else {
                        l.n
                    };
                    let n = self.zero(at, t.size);
                    self.eval(n);
                } else if t.mt < I32 && l.k == E_VAR {
                    // A register holds a narrow value extended, even one that is indeterminate.
                    let z = self.iconst(I32, 0);
                    let n = self.set_var(l.n, z);
                    self.eval(n);
                }
                if at.cleanup != 0 {
                    self.add_cleanup(at.cleanup, l)?;
                }
            }
            if !self.eat(lex::COMMA)? {
                self.end_expr();
                return self.expect(SEMI);
            }
        }
    }
    pub(crate) fn alloca(&mut self, size: u32) -> u32 {
        self.f.flags |= FN_ALLOCA;
        self.note_call();
        self.mk(ir::ALLOCA, I64, F_CALL | F_SIDE | 0x10, 0, size, 0, 0)
    }
}
