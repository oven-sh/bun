use crate::program::{G, Sink, fail_with};
use crate::unit::{MOST_IDENTIFIERS, Tu};
use core::arch::x86_64::*;

#[derive(Copy, Clone, PartialEq)]
#[repr(C, align(8))]
pub(crate) struct Tok {
    pub(crate) k: u8,
    pub(crate) fl: u8,
    pub(crate) aux: u16,
    pub(crate) v: u32,
}
impl Tok {
    /// One store of the whole lets any later load be forwarded.
    #[inline(always)]
    pub(crate) fn bits(self) -> u64 {
        self.k as u64 | (self.fl as u64) << 8 | (self.aux as u64) << 16 | (self.v as u64) << 32
    }
}
pub(crate) const SPACE: u8 = 1;
pub(crate) const NOEXP: u8 = 2;
pub(crate) const BOL: u8 = 4;
/// Needs no further look from the preprocessor.
pub(crate) const DONE: u8 = 16;
/// What follows is better skipped than cut into tokens.
pub(crate) const STOP: u8 = 32;

macro_rules! kinds { ($($n:ident = $v:expr_2021),* $(,)?) => { $(pub(crate) const $n: u8 = $v;)* } }
kinds! {
    EOF = 0, IDENT = 1, NUM = 2, CHR = 3, STR = 4, EOL = 5, PARAM = 6, PLACE = 7, OTHER = 8, ENDARG = 9, PASTE = 10, STRINGIZE = 11, VAOPT = 12, SMALL = 13,
    LP = 16, RP = 17, LB = 18, RB = 19, LC = 20, RC = 21, SEMI = 22, COMMA = 23, DOT = 24, ARROW = 25, INC = 26, DEC = 27, TILDE = 28, NOT = 29,
    QUEST = 30, COLON = 31, ELLIPSIS = 32, HASH = 33, HASHHASH = 34,
    STAR = 36, SLASH = 37, PERCENT = 38, PLUS = 39, MINUS = 40, SHL = 41, SHR = 42, AMP = 43, CARET = 44, BAR = 45,
    LT = 46, GT = 47, LE = 48, GE = 49, EQ = 50, NE = 51, ANDAND = 52, OROR = 53,
    ASSIGN = 54, MULEQ = 55, DIVEQ = 56, MODEQ = 57, ADDEQ = 58, SUBEQ = 59, SHLEQ = 60, SHREQ = 61, ANDEQ = 62, XOREQ = 63, OREQ = 64,
}
pub(crate) static SPELL: [&str; 65] = [
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "##",
    "#",
    "__VA_OPT__",
    "",
    "",
    "",
    "(",
    ")",
    "[",
    "]",
    "{",
    "}",
    ";",
    ",",
    ".",
    "->",
    "++",
    "--",
    "~",
    "!",
    "?",
    ":",
    "...",
    "#",
    "##",
    "",
    "*",
    "/",
    "%",
    "+",
    "-",
    "<<",
    ">>",
    "&",
    "^",
    "|",
    "<",
    ">",
    "<=",
    ">=",
    "==",
    "!=",
    "&&",
    "||",
    "=",
    "*=",
    "/=",
    "%=",
    "+=",
    "-=",
    "<<=",
    ">>=",
    "&=",
    "^=",
    "|=",
];

// Keywords are the first identifiers; the parser sees them as kinds of their own.
macro_rules! keywords { ($base:expr_2021; $($($n:ident)? $s:literal),* $(,)?) => {
    $($(pub(crate) const $n: u8 = $base + crate::util::index_of(KEYWORDS, $s) as u8;)?)*
    pub(crate) const KEYWORDS: &[&str] = &[$($s),*];
} }
pub(crate) const KW0: u8 = 72;
keywords! { KW0;
    K_VOID "void", K_CHAR "char", K_SHORT "short", "int", K_LONG "long", K_FLOAT "float", K_DOUBLE "double", K_SIGNED "signed", K_UNSIGNED "unsigned",
    K_BOOL "_Bool", K_INT128 "__int128", K_COMPLEX "_Complex", K_STRUCT "struct", K_UNION "union", K_ENUM "enum", K_TYPEOF "typeof", K_TYPEOF_UNQUAL "typeof_unqual", K_AUTOTYPE "__auto_type",
    K_VALIST "__builtin_va_list", K_FLOAT128 "__float128",
    K_CONST "const", K_VOLATILE "volatile", K_RESTRICT "restrict", K_ATOMIC "_Atomic", K_ATTRIBUTE "__attribute__", K_ALIGNAS "_Alignas",
    K_TYPEDEF "typedef", K_EXTERN "extern", K_STATIC "static", "auto", K_REGISTER "register", K_THREAD "_Thread_local", K_INLINE "inline", K_NORETURN "_Noreturn",
    K_EXTENSION "__extension__",
    K_IF "if", K_ELSE "else", K_WHILE "while", K_DO "do", K_FOR "for", K_SWITCH "switch", K_CASE "case", K_DEFAULT "default", K_BREAK "break", K_CONTINUE "continue",
    K_GOTO "goto", K_RETURN "return", K_SIZEOF "sizeof", K_ALIGNOF "_Alignof", K_GENERIC "_Generic", K_STATIC_ASSERT "_Static_assert", K_ASM "__asm__", K_LABEL "__label__",
    K_FUNC "__func__", K_REAL "__real__", K_IMAG "__imag__",
}
pub(crate) const K_LAST_TYPE: u8 = K_EXTENSION - 1;
pub(crate) static ALIASES: &[(&str, u8)] = &[
    ("__signed__", K_SIGNED),
    ("__signed", K_SIGNED),
    ("__const", K_CONST),
    ("__const__", K_CONST),
    ("__volatile__", K_VOLATILE),
    ("__volatile", K_VOLATILE),
    ("__restrict", K_RESTRICT),
    ("__restrict__", K_RESTRICT),
    ("__inline", K_INLINE),
    ("__inline__", K_INLINE),
    ("__typeof__", K_TYPEOF),
    ("__typeof", K_TYPEOF),
    ("__attribute", K_ATTRIBUTE),
    ("asm", K_ASM),
    ("__asm", K_ASM),
    ("__alignof__", K_ALIGNOF),
    ("__alignof", K_ALIGNOF),
    ("__thread", K_THREAD),
    ("__FUNCTION__", K_FUNC),
    ("__PRETTY_FUNCTION__", K_FUNC),
    ("__complex__", K_COMPLEX),
    ("__complex", K_COMPLEX),
    ("__real", K_REAL),
    ("__imag", K_IMAG),
];

/// An entry of the hash table. Its index is the number of the identifier.
#[derive(Copy, Clone)]
#[repr(C, align(32))]
pub(crate) struct Ident {
    pub(crate) pre: [u64; 2], // up to 15 bytes, or else a hash, the place and the length
    pub(crate) mac: u32,
    pub(crate) sym: u32,
    pub(crate) tag: [u8; 3],
    pub(crate) special: u8,
    pub(crate) label: u16,
    pub(crate) kind: u8, // of the token
    pub(crate) fl: u8,   // of the token
}
impl Ident {
    #[inline(always)]
    fn token_bits(&self) -> u16 {
        unsafe { *(&raw const self.kind).cast::<u16>() }
    }
    pub(crate) fn tag(&self) -> u32 {
        u32::from_le_bytes([self.tag[0], self.tag[1], self.tag[2], 0])
    }
    pub(crate) fn set_tag(&mut self, s: u32) {
        self.tag.copy_from_slice(&s.to_le_bytes()[..3]);
    }
}

/// The text of the program that is being compiled.
pub(crate) static mut SRC: *mut u8 = std::ptr::null_mut();

#[inline(always)]
pub(crate) fn src(off: u32) -> *const u8 {
    unsafe { SRC.add(off as usize) }
}
#[inline(always)]
pub(crate) fn off_of(p: *const u8) -> u32 {
    unsafe { p.offset_from(SRC) as u32 }
}
/// Copies text into the source space, followed by zeros.
pub(crate) fn add_text(s: &[u8]) -> u32 {
    let g = G();
    if !g.has_room_for_text(s.len()) {
        fail_with("the program is too large".into());
    }
    let at = g.text_end;
    unsafe { std::ptr::copy_nonoverlapping(s.as_ptr(), SRC.add(at as usize), s.len()) };
    g.text_end += s.len() as u32 + 1;
    at
}
struct EndOfText;
impl Sink for EndOfText {
    fn room(&mut self, bytes: usize) -> Option<&mut [u8]> {
        let g = G();
        if !g.has_room_for_text(bytes) {
            return None;
        }
        if bytes >= 1 << 16 {
            g.text.populate(g.text_end as usize, bytes);
        }
        Some(unsafe { std::slice::from_raw_parts_mut(SRC.add(g.text_end as usize), bytes) })
    }
    fn advance(&mut self, bytes: usize) {
        G().text_end += bytes as u32;
    }
}
/// A copy, for bodies are read again when the file may have changed. A newline lies ahead of it and zeros behind it.
pub(crate) fn load_file(fill: impl FnOnce(&mut dyn Sink) -> bool) -> Option<(u32, u32)> {
    let before = G().text_end;
    G().text_end += 1;
    if !fill(&mut EndOfText) {
        unsafe {
            std::ptr::write_bytes(
                SRC.add(before as usize),
                0,
                (G().text_end - before) as usize,
            )
        };
        G().text_end = before;
        return None;
    }
    unsafe { *SRC.add(before as usize) = b'\n' };
    let len = G().text_end - before - 1;
    G().text_end += 64;
    Some((before + 1, len))
}

const C_OTHER: u8 = 0;
const C_ID: u8 = 1;
const C_DIGIT: u8 = 2;
const C_SPACE: u8 = 3;
const C_NL: u8 = 4;
const C_SINGLE: u8 = 5;
const C_PFX: u8 = 6;
const C_NUL: u8 = 7;
const C_OP: u8 = 8;
const fn classes() -> ([u8; 256], [u8; 256]) {
    let mut c = [C_OTHER; 256];
    let mut s = [0u8; 256];
    let mut i = 0;
    while i < 256 {
        let b = i as u8;
        c[i] = match b {
            b'L' | b'u' | b'U' => C_PFX,
            b'a'..=b'z' | b'A'..=b'Z' | b'_' | b'$' | 128..=255 => C_ID,
            b'0'..=b'9' => C_DIGIT,
            b' ' | b'\t' | b'\r' | 11 | 12 => C_SPACE,
            b'\n' => C_NL,
            b'(' | b')' | b'[' | b']' | b'{' | b'}' | b';' | b',' | b'~' | b'?' | b':' => C_SINGLE,
            0 => C_NUL,
            _ => C_OP,
        };
        s[i] = match b {
            b'(' => LP,
            b')' => RP,
            b'[' => LB,
            b']' => RB,
            b'{' => LC,
            b'}' => RC,
            b';' => SEMI,
            b',' => COMMA,
            b'~' => TILDE,
            b'?' => QUEST,
            b':' => COLON,
            _ => 0,
        };
        i += 1;
    }
    (c, s)
}
static CLASS: [u8; 256] = classes().0;
static SINGLE: [u8; 256] = classes().1;
static MASKS: [u8; 32] = [
    255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
];

#[inline(always)]
pub(crate) fn is_id(c: u8) -> bool {
    matches!(CLASS[c as usize], C_ID | C_DIGIT | C_PFX)
}
#[inline(always)]
unsafe fn ld(p: *const u8) -> __m128i {
    unsafe { _mm_loadu_si128(p.cast::<__m128i>()) }
}
#[inline(always)]
unsafe fn eq(x: __m128i, c: u8) -> __m128i {
    unsafe { _mm_cmpeq_epi8(x, _mm_set1_epi8(c as i8)) }
}
/// Bit i: byte i is not part of an identifier.
#[inline(always)]
unsafe fn non_id_mask(x: __m128i) -> u32 {
    unsafe {
        let lo = _mm_setr_epi8(
            13, 15, 15, 15, 31, 15, 15, 15, 15, 15, 14, 10, 10, 10, 10, 42,
        );
        let hi = _mm_setr_epi8(0, 0, 16, 1, 2, 36, 2, 4, 8, 8, 8, 8, 8, 8, 8, 8);
        let m = _mm_set1_epi8(15);
        let a = _mm_shuffle_epi8(lo, _mm_and_si128(x, m));
        let b = _mm_shuffle_epi8(hi, _mm_and_si128(_mm_srli_epi16(x, 4), m));
        _mm_movemask_epi8(_mm_cmpeq_epi8(_mm_and_si128(a, b), _mm_setzero_si128())) as u32
    }
}
#[repr(C)]
struct Found {
    bits: u64,
    end: *const u8,
}
pub(crate) const BATCH: usize = 192;
static UNUSUAL: [u8; 256] = {
    let mut t = [0u8; 256];
    let s = b"\0\"'#\\./$@`";
    let mut i = 0;
    while i < s.len() {
        t[s[i] as usize] = 16;
        i += 1;
    }
    t
};
/// Of 64 bytes, those that are not white space and those that go on with the token of the byte ahead of them.
#[inline(always)]
unsafe fn classify(p: *const u8) -> (u64, u64) {
    unsafe {
        // 1: digits, 2 and 4: letters, 8, 32 and 128: operators that may be doubled, 16 and 64: other operators.
        let lo = _mm_setr_epi8(
            5,
            23,
            7,
            7,
            7,
            23,
            15,
            7,
            7,
            7,
            22,
            10,
            (2 + 32 + 128u8) as i8,
            42,
            2 + 8 + 32 + 64,
            14,
        );
        let hi = _mm_setr_epi8(
            0,
            0,
            24,
            33,
            2,
            68,
            2,
            (4 + 128u8) as i8,
            0,
            0,
            0,
            0,
            0,
            0,
            0,
            0,
        );
        let (nibble, zero) = (_mm_set1_epi8(15), _mm_setzero_si128());
        let (mut other, mut space, mut second) = (0u64, 0u64, 0u64);
        let mut before = zero;
        for i in 0..4 {
            let x = ld(p.add(i * 16));
            let w = ld(p.add(i * 16).sub(1));
            let t = _mm_and_si128(
                _mm_shuffle_epi8(lo, _mm_and_si128(x, nibble)),
                _mm_shuffle_epi8(hi, _mm_and_si128(_mm_srli_epi16(x, 4), nibble)),
            );
            other |= (_mm_movemask_epi8(_mm_andnot_si128(
                x,
                _mm_cmpeq_epi8(_mm_and_si128(t, _mm_set1_epi8(7)), zero),
            )) as u64)
                << (i * 16);
            let y = _mm_sub_epi8(x, _mm_set1_epi8(1));
            space |= (_mm_movemask_epi8(_mm_cmpeq_epi8(_mm_min_epu8(y, _mm_set1_epi8(31)), y))
                as u64)
                << (i * 16);
            let no_op = _mm_cmpeq_epi8(_mm_and_si128(t, _mm_set1_epi8(-8)), zero);
            let assigns = _mm_andnot_si128(_mm_alignr_epi8(no_op, before, 15), eq(x, b'='));
            before = no_op;
            let doubles = _mm_andnot_si128(
                _mm_cmpeq_epi8(
                    _mm_and_si128(t, _mm_set1_epi8((8 + 32 + 128u8) as i8)),
                    zero,
                ),
                _mm_cmpeq_epi8(x, w),
            );
            let arrow = _mm_or_si128(
                _mm_and_si128(eq(x, b'>'), eq(w, b'-')),
                _mm_and_si128(eq(x, b'*'), eq(w, b'/')),
            );
            second |= (_mm_movemask_epi8(_mm_or_si128(_mm_or_si128(assigns, doubles), arrow))
                as u64)
                << (i * 16);
        }
        (!space, !(other | other << 1) | second)
    }
}
#[inline(always)]
unsafe fn hash16(y: __m128i) -> u32 {
    unsafe {
        _mm_crc32_u64(
            _mm_crc32_u64(0, _mm_cvtsi128_si64(y) as u64),
            _mm_extract_epi64(y, 1) as u64,
        ) as u32
    }
}
#[inline(always)]
fn mix(a: u64, b: u64) -> u64 {
    let r = (a as u128) * (b as u128);
    (r as u64) ^ (r >> 64) as u64
}
/// The first byte at or after `p` that is one of the given ones or zero.
macro_rules! find { ($p:expr_2021, $($c:expr_2021),+) => {{
    let mut q: *const u8 = $p;
    loop {
        let x = ld(q);
        let mut m = _mm_cmpeq_epi8(x, _mm_setzero_si128());
        $(m = _mm_or_si128(m, eq(x, $c));)+
        let bits = _mm_movemask_epi8(m) as u32;
        if bits != 0 { break q.add(bits.trailing_zeros() as usize); }
        q = q.add(16);
    }
}} }

/// `p` is behind the opening of a comment.
#[inline(always)]
pub(crate) unsafe fn skip_block_comment(mut p: *const u8) -> *const u8 {
    unsafe {
        p = p.add(1);
        if *p.sub(1) == 0 {
            return p.sub(1);
        }
        loop {
            p = find!(p, b'/');
            if *p == 0 {
                return p;
            }
            if *p.sub(1) == b'*' {
                return p.add(1);
            }
            p = p.add(1);
        }
    }
}
#[inline(always)]
unsafe fn is_spliced(nl: *const u8) -> bool {
    unsafe { *nl.sub(1) == b'\\' || (*nl.sub(1) == b'\r' && *nl.sub(2) == b'\\') }
}
/// To the newline that ends a line comment.
pub(crate) unsafe fn skip_line_comment(mut p: *const u8) -> *const u8 {
    unsafe {
        loop {
            p = find!(p, b'\n');
            if *p == 0 || !is_spliced(p) {
                return p;
            }
            p = p.add(1);
        }
    }
}
/// `p` is behind the opening quote. Stops behind the closing one, or at the end of the line.
#[inline(always)]
pub(crate) unsafe fn skip_quoted(mut p: *const u8, q: u8) -> *const u8 {
    unsafe {
        loop {
            p = find!(p, q, b'\\', b'\n');
            let c = *p;
            if c == q {
                return p.add(1);
            }
            if c != b'\\' {
                return p;
            }
            p = p.add(if *p.add(1) == b'\r' && *p.add(2) == b'\n' {
                3
            } else if *p.add(1) == 0 {
                1
            } else {
                2
            });
        }
    }
}
/// To the newline that ends a directive. Also reports whether its braces fail to pair up.
pub(crate) unsafe fn skip_directive(mut p: *const u8, unbalanced: &mut bool) -> *const u8 {
    unsafe {
        let mut depth = 0;
        loop {
            p = find!(p, b'\n', b'/', b'"', b'\'', b'{', b'}');
            match *p {
                b'\n' => {
                    if !is_spliced(p) {
                        break;
                    }
                    p = p.add(1);
                }
                0 => break,
                b'/' => {
                    p = match *p.add(1) {
                        b'*' => skip_block_comment(p.add(2)),
                        b'/' => skip_line_comment(p),
                        _ => p.add(1),
                    }
                }
                b'{' => {
                    depth += 1;
                    p = p.add(1);
                }
                b'}' => {
                    depth -= 1;
                    *unbalanced |= depth < 0;
                    p = p.add(1);
                }
                q => p = skip_quoted(p.add(1), q),
            }
        }
        *unbalanced |= depth != 0;
        p
    }
}
#[inline(always)]
unsafe fn starts_line(hash: *const u8, after_comment: *const u8) -> bool {
    unsafe {
        let mut q = hash;
        loop {
            if q == after_comment {
                return true;
            }
            q = q.sub(1);
            match *q {
                b'\n' => return !is_spliced(q),
                b' ' | b'\t' => {}
                _ => return false,
            }
        }
    }
}
/// In text that an #if has switched off: to behind the next `#` that starts a directive, or to the end.
pub(crate) unsafe fn skip_to_directive(mut p: *const u8) -> *const u8 {
    unsafe {
        let mut after_comment = std::ptr::null();
        loop {
            p = find!(p, b'#', b'/', b'"', b'\'');
            match *p {
                0 => return p,
                b'#' => {
                    if starts_line(p, after_comment) {
                        return p.add(1);
                    }
                    p = p.add(1);
                }
                b'/' => {
                    p = match *p.add(1) {
                        b'*' => {
                            let first = starts_line(p, after_comment);
                            let e = skip_block_comment(p.add(2));
                            if first {
                                after_comment = e;
                            }
                            e
                        }
                        b'/' => skip_line_comment(p),
                        _ => p.add(1),
                    }
                }
                q => p = skip_quoted(p.add(1), q),
            }
        }
    }
}
/// Pairs up brackets without making tokens. Stops behind the closing one (depth 0), behind the `#` of a directive, or at the end.
#[inline(always)]
pub(crate) unsafe fn skip_nested(
    mut p: *const u8,
    open: u8,
    close: u8,
    depth: &mut i32,
) -> *const u8 {
    unsafe {
        let mut after_comment = std::ptr::null();
        loop {
            p = find!(p, open, close, b'#', b'/', b'"', b'\'');
            let c = *p;
            if c == open {
                *depth += 1;
                p = p.add(1);
            } else if c == close {
                *depth -= 1;
                p = p.add(1);
                if *depth == 0 {
                    return p;
                }
            } else if c == b'/' {
                p = match *p.add(1) {
                    b'*' => {
                        let e = skip_block_comment(p.add(2));
                        if *e != b'\n' && starts_line(p, after_comment) {
                            after_comment = e;
                        }
                        e
                    }
                    b'/' => skip_line_comment(p),
                    _ => p.add(1),
                }
            } else if c == b'#' {
                p = p.add(1);
                if starts_line(p.sub(1), after_comment) {
                    return p;
                }
            } else if c == 0 {
                return p;
            } else {
                p = skip_quoted(p.add(1), c);
            }
        }
    }
}
pub(crate) unsafe fn count_lines(mut p: *const u8, end: *const u8) -> u32 {
    unsafe {
        let mut n = 0;
        while p.add(1024) <= end {
            let mut sum = _mm_setzero_si128();
            for i in 0..64 {
                sum = _mm_sub_epi8(sum, eq(ld(p.add(i * 16)), b'\n'));
            }
            let s = _mm_sad_epu8(sum, _mm_setzero_si128());
            n += (_mm_cvtsi128_si32(s) + _mm_extract_epi16(s, 4)) as u32;
            p = p.add(1024);
        }
        while p.add(16) <= end {
            n += (_mm_movemask_epi8(eq(ld(p), b'\n')) as u32).count_ones();
            p = p.add(16);
        }
        while p < end {
            n += (*p == b'\n') as u32;
            p = p.add(1);
        }
        n
    }
}
pub(crate) unsafe fn num_end(mut p: *const u8) -> *const u8 {
    unsafe {
        loop {
            let c = *p;
            if !is_id(c)
                && c != b'.'
                && !((c == b'+' || c == b'-') && matches!(*p.sub(1) | 32, b'e' | b'p'))
            {
                return p;
            }
            p = p.add(1);
        }
    }
}

impl Tu {
    pub(crate) fn name(&self, id: u32) -> &'static [u8] {
        let [a, b] = self.idents[id].pre;
        unsafe {
            if b >> 63 != 0 {
                return std::slice::from_raw_parts(src(b as u32), (b >> 32) as usize & 0xffff);
            }
            std::slice::from_raw_parts(
                self.idents.ptr.add(id as usize) as *const u8,
                16 - ((b as u128) << 64 | a as u128).leading_zeros() as usize / 8,
            )
        }
    }
    pub(crate) fn intern_str(&mut self, s: &[u8]) -> u32 {
        let at = add_text(s);
        unsafe { self.lex_ident(src(at)).0 }
    }
    /// A table that is full stays where it is, and a larger one follows it.
    #[inline(always)]
    unsafe fn find(&mut self, h: u32, pre: [u64; 2], same: impl Fn(&Ident) -> bool) -> u32 {
        let (mut start, mut mask) = (0, self.table_mask);
        loop {
            let mut i = h & mask & !1;
            loop {
                let d = &self.idents[start + i];
                if same(d) {
                    return start + i;
                }
                if d.pre[0] == 0 {
                    break;
                }
                i = (i + 1) & mask;
            }
            if start == self.last_table {
                self.idents[start + i] = Ident {
                    pre,
                    mac: 0,
                    sym: 0,
                    tag: [0; 3],
                    label: 0,
                    kind: IDENT,
                    special: 0,
                    fl: DONE,
                };
                self.room -= 1;
                if self.room == 0 {
                    self.last_table = start + mask + 1;
                    self.room = (mask + 1) * 5 / 2;
                    if self.last_table + (mask + 1) * 4 > MOST_IDENTIFIERS {
                        self.err("too many identifiers");
                    }
                }
                return start + i;
            }
            start += mask + 1;
            mask = mask * 4 + 3;
        }
    }
    #[inline(never)]
    unsafe fn lex_long_ident(&mut self, p: *const u8) -> (u32, *const u8) {
        unsafe {
            let mut h = mix(
                p.cast::<u64>().read_unaligned() ^ 0x9e3779b97f4a7c15,
                p.add(8).cast::<u64>().read_unaligned() ^ 0xc2b2ae3d27d4eb4f,
            );
            let mut q = p.add(16);
            loop {
                let x = ld(q);
                let n = (non_id_mask(x) | 0x10000).trailing_zeros() as usize;
                let y = _mm_and_si128(x, ld(MASKS.as_ptr().add(16 - n)));
                h = mix(
                    h ^ _mm_cvtsi128_si64(y) as u64,
                    _mm_extract_epi64(y, 1) as u64 ^ 0xc2b2ae3d27d4eb4f,
                );
                q = q.add(n);
                if n < 16 {
                    break;
                }
            }
            let len = q.offset_from(p) as usize;
            let pre = [h | 1, off_of(p) as u64 | (len as u64) << 32 | 1 << 63];
            let same = |d: &Ident| {
                if d.pre[0] != pre[0] || d.pre[1] >> 32 != pre[1] >> 32 {
                    return false;
                }
                let o = src(d.pre[1] as u32);
                let mut i = 0;
                while i + 16 < len {
                    if _mm_movemask_epi8(_mm_cmpeq_epi8(ld(o.add(i)), ld(p.add(i)))) != 0xffff {
                        return false;
                    }
                    i += 16;
                }
                _mm_movemask_epi8(_mm_cmpeq_epi8(ld(o.add(len - 16)), ld(p.add(len - 16))))
                    == 0xffff
            };
            let v = self.find((h >> 32) as u32, pre, same);
            if self.idents[v].pre[1] == pre[1] {
                if len > 0xffff || !G().has_room_for_name(len) {
                    self.err("identifier is too long");
                }
                let names = &mut G().names;
                for i in (0..len).step_by(16) {
                    _mm_storeu_si128(SRC.add(*names as usize + i).cast::<__m128i>(), ld(p.add(i)));
                }
                self.idents[v].pre[1] = pre[1] >> 32 << 32 | *names as u64;
                *names += len as u32;
            }
            (v, q)
        }
    }
    #[inline(always)]
    pub(crate) unsafe fn lex_ident(&mut self, p: *const u8) -> (u32, *const u8) {
        unsafe {
            let x = ld(p);
            let m = non_id_mask(x);
            if m == 0 {
                return self.lex_long_ident(p);
            }
            let n = m.trailing_zeros() as usize;
            (self.intern_short(x, n), p.add(n))
        }
    }
    #[inline(always)]
    unsafe fn intern_short(&mut self, x: __m128i, n: usize) -> u32 {
        unsafe {
            let y = _mm_and_si128(x, ld(MASKS.as_ptr().add(16 - n)));
            let pre = [_mm_cvtsi128_si64(y) as u64, _mm_extract_epi64(y, 1) as u64];
            self.find(hash16(y), pre, |d| d.pre == pre)
        }
    }
    pub(crate) fn intern_punctuators(&mut self) {
        for k in LP..=OREQ {
            let mut text = [0u8; 16];
            let s = SPELL[k as usize].as_bytes();
            if !s.is_empty() && k != HASH && k != HASHHASH {
                text[..s.len()].copy_from_slice(s);
                let id = unsafe { self.intern_short(ld(text.as_ptr()), s.len()) };
                self.idents[id].kind = k;
                if k == LC {
                    self.id_brace = id;
                }
            }
        }
    }
    /// A token that a line splice cuts in two is put together in a copy.
    #[cold]
    #[inline(never)]
    unsafe fn lex_spliced(&mut self, start: *const u8, fl: u8) -> Tok {
        unsafe {
            let mut text = Vec::new();
            let mut p = start;
            loop {
                if *p == b'\\' && (*p.add(1) == b'\n' || *p.add(1) == b'\r') {
                    p = p.add(if *p.add(1) == b'\r' { 3 } else { 2 });
                } else if is_id(*p) || (*p == b'.' && start.read().is_ascii_digit()) {
                    text.push(*p);
                    p = p.add(1);
                } else {
                    break;
                }
            }
            let at = add_text(&text);
            self.p = p;
            if start.read().is_ascii_digit() {
                return Tok {
                    k: NUM,
                    fl,
                    aux: 0,
                    v: at,
                };
            }
            Tok {
                k: IDENT,
                fl,
                aux: 0,
                v: self.lex_ident(src(at)).0,
            }
        }
    }
    #[inline(always)]
    unsafe fn continues(q: *const u8) -> bool {
        unsafe {
            *q == b'\\'
                && ((*q.add(1) == b'\n' && is_id(*q.add(2)))
                    || (*q.add(1) == b'\r' && is_id(*q.add(3))))
        }
    }

    /// The next token of the text. In a directive the end of the line is a token.
    #[inline(always)]
    pub(crate) fn lex<const DIRECTIVE: bool>(&mut self) -> Tok {
        unsafe {
            let mut p = self.p;
            let mut fl = 0u8;
            loop {
                let c = *p;
                match CLASS[c as usize] {
                    C_ID => {
                        let (v, q) = self.lex_ident(p);
                        if Self::continues(q) {
                            return self.lex_spliced(p, fl);
                        }
                        self.p = q;
                        return Tok {
                            k: IDENT,
                            fl,
                            aux: 0,
                            v,
                        };
                    }
                    C_SINGLE => {
                        self.p = p.add(1);
                        return Tok {
                            k: SINGLE[c as usize],
                            fl,
                            aux: 0,
                            v: 0,
                        };
                    }
                    C_SPACE => {
                        fl |= SPACE;
                        p = p.add(1);
                    }
                    C_NL => {
                        if DIRECTIVE {
                            self.p = p;
                            return Tok {
                                k: EOL,
                                fl,
                                aux: 0,
                                v: 0,
                            };
                        }
                        fl |= SPACE | BOL;
                        let m = !(_mm_movemask_epi8(eq(ld(p.add(1)), b' ')) as u32);
                        p = p.add(1 + m.trailing_zeros() as usize);
                    }
                    C_DIGIT => {
                        let q = num_end(p.add(1));
                        if Self::continues(q) {
                            return self.lex_spliced(p, fl);
                        }
                        self.p = q;
                        return Tok {
                            k: NUM,
                            fl,
                            aux: 0,
                            v: off_of(p),
                        };
                    }
                    C_PFX => {
                        let q = if c == b'u' && *p.add(1) == b'8' {
                            p.add(2)
                        } else {
                            p.add(1)
                        };
                        if *q == b'"' || *q == b'\'' {
                            self.p = skip_quoted(q.add(1), *q);
                            return Tok {
                                k: if *q == b'"' { STR } else { CHR },
                                fl,
                                aux: 0,
                                v: off_of(p),
                            };
                        }
                        let (v, q) = self.lex_ident(p);
                        if Self::continues(q) {
                            return self.lex_spliced(p, fl);
                        }
                        self.p = q;
                        return Tok {
                            k: IDENT,
                            fl,
                            aux: 0,
                            v,
                        };
                    }
                    C_NUL => {
                        self.p = p;
                        return Tok {
                            k: if DIRECTIVE { EOL } else { EOF },
                            fl,
                            aux: 0,
                            v: 0,
                        };
                    }
                    _ => {
                        let d = *p.add(1);
                        let (k, n) = match c {
                            b'=' => {
                                if d == b'=' {
                                    (EQ, 2)
                                } else {
                                    (ASSIGN, 1)
                                }
                            }
                            b'-' => match d {
                                b'>' => (ARROW, 2),
                                b'-' => (DEC, 2),
                                b'=' => (SUBEQ, 2),
                                _ => (MINUS, 1),
                            },
                            b'*' => {
                                if d == b'=' {
                                    (MULEQ, 2)
                                } else {
                                    (STAR, 1)
                                }
                            }
                            b'/' => match d {
                                b'*' => {
                                    p = skip_block_comment(p.add(2));
                                    fl |= SPACE;
                                    continue;
                                }
                                b'/' => {
                                    p = skip_line_comment(p);
                                    fl |= SPACE;
                                    continue;
                                }
                                b'=' => (DIVEQ, 2),
                                _ => (SLASH, 1),
                            },
                            b'&' => match d {
                                b'&' => (ANDAND, 2),
                                b'=' => (ANDEQ, 2),
                                _ => (AMP, 1),
                            },
                            b'|' => match d {
                                b'|' => (OROR, 2),
                                b'=' => (OREQ, 2),
                                _ => (BAR, 1),
                            },
                            b'+' => match d {
                                b'+' => (INC, 2),
                                b'=' => (ADDEQ, 2),
                                _ => (PLUS, 1),
                            },
                            b'!' => {
                                if d == b'=' {
                                    (NE, 2)
                                } else {
                                    (NOT, 1)
                                }
                            }
                            b'<' => match d {
                                b'=' => (LE, 2),
                                b'<' => {
                                    if *p.add(2) == b'=' {
                                        (SHLEQ, 3)
                                    } else {
                                        (SHL, 2)
                                    }
                                }
                                _ => (LT, 1),
                            },
                            b'>' => match d {
                                b'=' => (GE, 2),
                                b'>' => {
                                    if *p.add(2) == b'=' {
                                        (SHREQ, 3)
                                    } else {
                                        (SHR, 2)
                                    }
                                }
                                _ => (GT, 1),
                            },
                            b'.' => {
                                if d.is_ascii_digit() {
                                    self.p = num_end(p.add(1));
                                    return Tok {
                                        k: NUM,
                                        fl,
                                        aux: 0,
                                        v: off_of(p),
                                    };
                                }
                                if d == b'.' && *p.add(2) == b'.' {
                                    (ELLIPSIS, 3)
                                } else {
                                    (DOT, 1)
                                }
                            }
                            b'"' | b'\'' => {
                                self.p = skip_quoted(p.add(1), c);
                                return Tok {
                                    k: if c == b'"' { STR } else { CHR },
                                    fl,
                                    aux: 0,
                                    v: off_of(p),
                                };
                            }
                            b'%' => {
                                if d == b'=' {
                                    (MODEQ, 2)
                                } else {
                                    (PERCENT, 1)
                                }
                            }
                            b'^' => {
                                if d == b'=' {
                                    (XOREQ, 2)
                                } else {
                                    (CARET, 1)
                                }
                            }
                            b'#' => {
                                if d == b'#' {
                                    (HASHHASH, 2)
                                } else {
                                    (HASH, 1)
                                }
                            }
                            b'\\' if d == b'\n' || d == b'\r' => {
                                p = p.add(if d == b'\r' && *p.add(2) == b'\n' {
                                    3
                                } else {
                                    2
                                });
                                continue;
                            }
                            _ => {
                                self.p = p.add(1);
                                return Tok {
                                    k: OTHER,
                                    fl,
                                    aux: 0,
                                    v: off_of(p),
                                };
                            }
                        };
                        self.p = p.add(n);
                        return Tok {
                            k,
                            fl,
                            aux: 0,
                            v: 0,
                        };
                    }
                }
            }
        }
    }
    /// A token that is not where its hash points. Zero bits: it is for `lex`.
    #[inline(never)]
    unsafe extern "C" fn misplaced(&mut self, q: *const u8, n: usize) -> Found {
        unsafe {
            let c = *q;
            if c.is_ascii_digit() {
                let end = num_end(q.add(1));
                let (value, fl) = if end == q.add(n) && n <= 6 {
                    self.parse_int(off_of(q))
                } else {
                    (0, 8)
                };
                if fl & 11 != 0 {
                    return Found {
                        bits: NUM as u64 | (DONE as u64) << 8 | (off_of(q) as u64) << 32,
                        end,
                    };
                }
                let v = self.intern_short(ld(q), n);
                (self.idents[v].kind, self.idents[v].sym) = (SMALL, value as u32);
                return Found {
                    bits: SMALL as u64 | (DONE as u64) << 8 | (v as u64) << 32,
                    end,
                };
            }
            if !is_id(c) || c == b'$' {
                return Found { bits: 0, end: q };
            }
            let (v, end) = if n < 16 {
                (self.intern_short(ld(q), n), q.add(n))
            } else {
                self.lex_long_ident(q)
            };
            Found {
                bits: self.idents[v].token_bits() as u64 | (v as u64) << 32,
                end,
            }
        }
    }
    /// Makes tokens up to the next directive. False: the next token is for `lex`.
    /// Identifiers, keywords, punctuators and small numbers are all found in the same table.
    #[inline(never)]
    pub(crate) fn refill(&mut self) -> bool {
        unsafe {
            const SEEN: u64 = (1 << 48) - 1;
            let mut out = self.batch;
            let mut end = self.p;
            let mut glued = end;
            let (table, mask) = (self.idents.ptr, self.table_mask & !1);
            let mut block = self.block;
            let mut goes_on = self.block_goes_on;
            'blocks: loop {
                let mut from = (end as usize).wrapping_sub(block as usize);
                if from >= 48 {
                    block = end;
                    from = 0;
                    (self.block_solid, goes_on) = classify(block);
                }
                let mut starts = self.block_solid & (!goes_on | 1 << from) & SEEN >> from << from;
                loop {
                    while starts == 0 {
                        if out >= self.batch.add(BATCH - 64) {
                            break 'blocks;
                        }
                        block = block.add(48).max(end);
                        (self.block_solid, goes_on) = classify(block);
                        starts = self.block_solid & (!goes_on | 1) & SEEN;
                    }
                    let i = starts.trailing_zeros() as usize;
                    starts &= starts - 1;
                    let q = block.add(i);
                    let n = (!(goes_on >> i) & !1 | 1 << 16).trailing_zeros() as usize;
                    let at = (q as u64 & 0xffff) << 16 | ((q != glued) as u64) << 8;
                    if (UNUSUAL[*q as usize] as usize | n) < 16 {
                        let y = _mm_and_si128(ld(q), ld(MASKS.as_ptr().add(16 - n)));
                        let pair = hash16(y) & mask;
                        let v = pair
                            + (_mm_movemask_epi8(_mm_cmpeq_epi8(
                                y,
                                _mm_load_si128(table.add(pair as usize) as *const __m128i),
                            )) != 0xffff) as u32;
                        if _mm_movemask_epi8(_mm_cmpeq_epi8(
                            y,
                            _mm_load_si128(table.add(v as usize) as *const __m128i),
                        )) == 0xffff
                        {
                            end = q.add(n);
                            glued = end;
                            let bits = (*table.add(v as usize)).token_bits();
                            *out = bits as u64 | at | (v as u64) << 32;
                            out = out.add(1);
                            if bits & (STOP as u16) << 8 != 0 {
                                break 'blocks;
                            }
                            continue;
                        }
                    } else {
                        let (c, d) = (*q, *q.add(1));
                        if c == b'/' && d == b'*' {
                            let e = skip_block_comment(q.add(2));
                            // The `#` of a directive is known by what is ahead of it on its line.
                            if e.offset_from(self.p) > 32768
                                || (*e != b'\n' && starts_line(q, std::ptr::null()))
                            {
                                break 'blocks;
                            }
                            end = e;
                            continue 'blocks;
                        }
                        if c == b'.'
                            && d != b'.'
                            && !d.is_ascii_digit()
                            && !(*q.sub(1)).is_ascii_digit()
                            || c == b'/' && n == 1
                        {
                            *out = if c == b'.' { DOT } else { SLASH } as u64
                                | at
                                | (DONE as u64) << 8;
                            out = out.add(1);
                            end = q.add(1);
                            glued = end;
                            continue;
                        }
                        if c == b'/' && d == b'/' {
                            end = skip_line_comment(q);
                            continue 'blocks;
                        }
                        if (c == b'"' || c == b'\'') && !is_id(*q.sub(1)) {
                            *out = if c == b'"' { STR } else { CHR } as u64
                                | at
                                | (DONE as u64) << 8
                                | (off_of(q) as u64) << 32;
                            out = out.add(1);
                            end = skip_quoted(q.add(1), c);
                            glued = end;
                            if out >= self.batch.add(BATCH - 64) {
                                break 'blocks;
                            }
                            continue 'blocks;
                        }
                    }
                    let f = self.misplaced(q, n);
                    if f.bits == 0 {
                        break 'blocks;
                    }
                    *out = f.bits | at;
                    out = out.add(1);
                    end = f.end;
                    glued = end;
                    if f.bits & (STOP as u64) << 8 != 0 || out >= self.batch.add(BATCH - 64) {
                        break 'blocks;
                    }
                    continue 'blocks;
                }
            }
            // What is glued to the last token is read together with it.
            if matches!(*end, b'\\' | b'"' | b'\'' | b'$' | b'.')
                && out != self.batch
                && glued == end
                && is_id(*end.sub(1))
            {
                out = out.sub(1);
                end = end.sub((end as usize).wrapping_sub((*out >> 16) as usize) & 0xffff);
                // The space ahead of the token is for `lex` to see.
                end = end.sub((*end.sub(1) <= b' ') as usize);
            }
            (self.block, self.block_goes_on) = (block, goes_on);
            self.p = end;
            self.cp = self.batch as *const Tok;
            self.ce = out as *const Tok;
            out != self.batch
        }
    }
    /// Where a token that has just been read from the text lies.
    #[inline(always)]
    pub(crate) fn place_of(&self, t: Tok) -> *const u8 {
        if self.cp == self.ce {
            return self.p;
        }
        unsafe {
            self.p
                .sub((self.p as usize).wrapping_sub(t.aux as usize) & 0xffff)
        }
    }
    #[inline(never)]
    pub(crate) fn lex_d(&mut self) -> Tok {
        self.lex::<true>()
    }
    pub(crate) fn spell(&self, t: Tok) -> &'static [u8] {
        unsafe {
            let p = src(t.v);
            let range = |e: *const u8| std::slice::from_raw_parts(p, e.offset_from(p) as usize);
            match t.k {
                NUM => range(num_end(p.add(1))),
                STR | CHR => {
                    let mut q = p;
                    while *q != b'"' && *q != b'\'' {
                        q = q.add(1);
                    }
                    range(skip_quoted(q.add(1), *q))
                }
                OTHER => range(p.add(1)),
                k if k == IDENT || k >= KW0 || k == SMALL => self.name(t.v),
                k => SPELL[k as usize].as_bytes(),
            }
        }
    }
}
