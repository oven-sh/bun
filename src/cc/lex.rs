use crate::unit::{MOST_BYTES_OF_TEXT, Tu};
use crate::util::{chunk, chunk_mut};
use bun_highway::{ByteSet, Triples, classify_c};
use core::ops::Range;

/// One word, for one store of the whole lets any later load be forwarded.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) struct Tok(u64);
impl Tok {
    /// Ends every run of tokens.
    pub(crate) const END: Tok = Tok(0);
    #[inline(always)]
    pub(crate) const fn new(k: u8, fl: u8, v: u32) -> Tok {
        Tok(k as u64 | (fl as u64) << 8 | (v as u64) << 32)
    }
    #[inline(always)]
    pub(crate) fn k(self) -> u8 {
        self.0 as u8
    }
    #[inline(always)]
    pub(crate) fn fl(self) -> u8 {
        (self.0 >> 8) as u8
    }
    #[inline(always)]
    pub(crate) fn aux(self) -> u16 {
        (self.0 >> 16) as u16
    }
    #[inline(always)]
    pub(crate) fn v(self) -> u32 {
        (self.0 >> 32) as u32
    }
    #[inline(always)]
    pub(crate) fn has(self, fl: u8) -> bool {
        self.0 & (fl as u64) << 8 != 0
    }
    #[inline(always)]
    pub(crate) fn with_k(self, k: u8) -> Tok {
        Tok(self.0 & !0xff | k as u64)
    }
    #[inline(always)]
    pub(crate) fn with_fl(self, fl: u8) -> Tok {
        Tok(self.0 & !0xff00 | (fl as u64) << 8)
    }
    #[inline(always)]
    pub(crate) fn with_aux(self, aux: u16) -> Tok {
        Tok(self.0 & !0xffff_0000 | (aux as u64) << 16)
    }
    #[inline(always)]
    pub(crate) fn with_v(self, v: u32) -> Tok {
        Tok(self.0 & 0xffff_ffff | (v as u64) << 32)
    }
    #[inline(always)]
    pub(crate) fn plus(self, fl: u8) -> Tok {
        Tok(self.0 | (fl as u64) << 8)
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
    EOF = 0, IDENT = 1, NUM = 2, CHR = 3, STR = 4, EOL = 5, PARAM = 6, PLACE = 7, OTHER = 8, ENDARG = 9, PASTE = 10, STRINGIZE = 11, VAOPT = 12, SMALL = 13, PACK = 14, CHARIZE = 15,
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
    K_VOID "void", K_CHAR "char", K_SHORT "short", K_INT "int", K_LONG "long", K_FLOAT "float", K_DOUBLE "double", K_SIGNED "signed", K_UNSIGNED "unsigned",
    K_BOOL "_Bool", K_INT128 "__int128", K_COMPLEX "_Complex", K_STRUCT "struct", K_UNION "union", K_ENUM "enum", K_TYPEOF "typeof", K_TYPEOF_UNQUAL "__typeof_unqual__", K_AUTOTYPE "__auto_type",
    K_VALIST "__builtin_va_list",
    K_CONST "const", K_VOLATILE "volatile", K_RESTRICT "restrict", K_ATOMIC "_Atomic", K_ATTRIBUTE "__attribute__", K_ALIGNAS "_Alignas",
    K_TYPEDEF "typedef", K_EXTERN "extern", K_STATIC "static", K_REGISTER "register", K_AUTO "auto", K_CONSTEXPR "_Constexpr", K_THREAD "_Thread_local", K_INLINE "inline", K_NORETURN "_Noreturn",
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
    ("__private_extern__", K_EXTERN),
    ("__typeof__", K_TYPEOF),
    ("__typeof", K_TYPEOF),
    ("__typeof_unqual", K_TYPEOF_UNQUAL),
    ("__attribute", K_ATTRIBUTE),
    ("__declspec", K_ATTRIBUTE),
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

/// Those of C23, which count for as long as the program does not declare them. They are declared like the names of types.
pub(crate) static SOFT_KEYWORDS: &[(&str, u8)] = &[
    ("alignas", K_ALIGNAS),
    ("bool", K_BOOL),
    ("constexpr", K_CONSTEXPR),
    ("static_assert", K_STATIC_ASSERT),
    ("thread_local", K_THREAD),
    ("typeof_unqual", K_TYPEOF_UNQUAL),
];
/// What is special about them.
pub(crate) const SOFT: u8 = 255;

/// An entry of the hash table. Its index is the number of the identifier.
#[derive(Copy, Clone)]
#[repr(C, align(32))]
pub(crate) struct Ident {
    pre: [u8; 16], // up to 15 bytes, or else a hash, the place and the length
    pub(crate) mac: u32,
    pub(crate) sym: u32,
    tag: [u8; 3],
    pub(crate) special: u8,
    pub(crate) label: u16,
    token: u16, // the kind and the flags
}
impl Ident {
    pub(crate) const FREE: Ident = Ident {
        pre: [0; 16],
        mac: 0,
        sym: 0,
        tag: [0; 3],
        special: 0,
        label: 0,
        token: 0,
    };
    pub(crate) const RESERVED: Ident = Ident {
        pre: (1 << 127 | u64::MAX as u128).to_le_bytes(),
        ..Ident::FREE
    };
    #[inline(always)]
    fn key(&self) -> u128 {
        u128::from_le_bytes(self.pre)
    }
    #[inline(always)]
    pub(crate) fn kind(&self) -> u8 {
        self.token as u8
    }
    pub(crate) fn set_kind(&mut self, kind: u8) {
        self.token = self.token & 0xff00 | kind as u16;
    }
    /// Returns those that it has had.
    pub(crate) fn set_fl(&mut self, fl: u8) -> u8 {
        let before = (self.token >> 8) as u8;
        self.token = self.token & 0xff | (fl as u16) << 8;
        before
    }
    pub(crate) fn stop_batch(&mut self) {
        self.token |= (STOP as u16) << 8;
    }
    pub(crate) fn tag(&self) -> u32 {
        u32::from_le_bytes([self.tag[0], self.tag[1], self.tag[2], 0])
    }
    pub(crate) fn set_tag(&mut self, s: u32) {
        self.tag.copy_from_slice(&s.to_le_bytes()[..3]);
    }
    #[inline]
    pub(crate) fn name<'a>(&'a self, long_names: &'a [u8]) -> &'a [u8] {
        let key = self.key();
        if key >> 127 != 0 {
            return &long_names[(key >> 64) as u32 as usize..]
                [..(key >> 96) as usize & 0x7fff_ffff];
        }
        &self.pre[..16 - key.leading_zeros() as usize / 8]
    }
}

const IS_DIGRAPH: u32 = 1 << 31;
/// Zeros around the text, so that a look ahead or back finds something.
const MARGIN: usize = 160;

/// A comment, unless the file ends in one. Then that one ends here, and what follows is an error.
const BEHIND_FILE: &[u8] = b"\n\n/*/\n\x01*/";

/// All that the program is read from.
#[derive(Default)]
pub(crate) struct Text(Vec<u8>, PlacesOfWords);
/// Where the files have a `Word`, and which in the lowest bit. Sorted.
type PlacesOfWords = Vec<u64>;
#[derive(Copy, Clone)]
pub(crate) enum Word {
    /// `extern` or `__attribute__`.
    AboutLinkage,
    Asm,
}
impl core::ops::Deref for Text {
    type Target = [u8];
    #[inline(always)]
    fn deref(&self) -> &[u8] {
        &self.0
    }
}
impl Text {
    pub(crate) fn new() -> Text {
        let mut text = Vec::with_capacity(1 << 15);
        text.resize(2 * MARGIN, 0);
        Text(text, Vec::new())
    }
    /// Where what is added next starts.
    pub(crate) fn end(&self) -> usize {
        self.0.len() - MARGIN
    }
    /// A zero follows.
    pub(crate) fn add(&mut self, parts: &[&[u8]]) -> u32 {
        let at = self.end();
        self.0.truncate(at);
        parts.iter().for_each(|part| self.0.extend_from_slice(part));
        self.0.extend_from_slice(&[0; 1 + MARGIN]);
        at as u32
    }
    /// A newline lies ahead of a file. Returns where it starts, its length, and what it mentions.
    pub(crate) fn add_file(
        &mut self,
        kind: KindOfText,
        fill: impl FnOnce(&mut Vec<u8>) -> bool,
    ) -> Option<(u32, u32, u8)> {
        let before = self.end();
        self.0.truncate(before);
        self.0.push(b'\n');
        let known = self.1.len();
        let mentioned = fill(&mut self.0).then(|| tidy(&mut self.0, before + 1, kind, &mut self.1));
        let Some(mentioned) = mentioned.filter(|_| self.0.len() <= MOST_BYTES_OF_TEXT) else {
            self.0.truncate(before);
            self.1.truncate(known);
            self.0.extend_from_slice(&[0; MARGIN]);
            return None;
        };
        let len = self.0.len() - before - 1;
        self.0.extend_from_slice(BEHIND_FILE);
        self.0.extend_from_slice(&[0; 64 + MARGIN]);
        Some((before as u32 + 1, len as u32, mentioned))
    }
    /// In a file.
    pub(crate) fn may_have(&self, word: Word, from: usize, len: u32) -> bool {
        let first = self.1.partition_point(|&it| it >> 1 < from as u64);
        let places = self.1[first..].iter();
        let mut within = places.take_while(|&&it| it >> 1 < from as u64 + len as u64);
        within.any(|&it| it & 1 == word as u64)
    }
}

/// Whether `next` may go on with what `before` ends in.
fn belongs_to(before: &[u8], next: u8) -> bool {
    let is_word = |c| is_id(c) || c == b'.';
    let is_operator = |c| b"!#%&*+-./:<=>^|".contains(&c);
    match *before {
        [.., b'\\'] => next != b'\n',
        [.., b'e' | b'E' | b'p' | b'P'] if matches!(next, b'+' | b'-') => true,
        [.., b'e' | b'E' | b'p' | b'P', b'+' | b'-'] if next.is_ascii_digit() => true,
        [.., last] if is_word(last) && (is_word(next) || b"\"'(".contains(&next)) => true,
        [.., last] => is_operator(last) && is_operator(next),
        [] => false,
    }
}
/// Where a line splice ends that starts at `p`.
fn end_of_splice(text: &[u8], p: usize) -> Option<usize> {
    let rest = text[p..].strip_prefix(b"\\")?;
    let blanks = rest
        .iter()
        .take_while(|c| b" \t\r\x0b\x0c".contains(c))
        .count();
    (rest.get(blanks) == Some(&b'\n')).then_some(p + blanks + 2)
}
pub(crate) const COUNTER: u8 = 1;
pub(crate) const SET: u8 = 2;
pub(crate) const MASK_OF_TRAPS: u8 = 4;
/// What matters in text that is skipped, and where it has the bytes that `RARE` lists.
const WORDS: [(u8, &[u8], usize); 29] = [
    (COUNTER, b"__COUNTER__", 8),
    (COUNTER, b"\"pop_macro", 2),
    (COUNTER, b"(pop_macro", 2),
    (SET, b"__start_", 5),
    (SET, b"__stop_", 4),
    (SET, b"section$start$", 7),
    (SET, b"section$end$", 7),
    (SET, b".CRT$X", 0),
    (SET, b".ctors", 0),
    (SET, b".dtors", 0),
    (SET, b".fini\"", 0),
    (SET, b"section .fini", 8),
    (SET, b"section\t.fini", 8),
    (SET, b"section\\t.fini", 9),
    (SET, b".init\"", 0),
    (SET, b"section .init", 8),
    (SET, b"section\t.init", 8),
    (SET, b"section\\t.init", 9),
    (SET, b".fini_array", 5),
    (SET, b".init_array", 5),
    (SET, b".preinit_array", 8),
    (SET, b"__mod_init_func", 3),
    (SET, b"__mod_term_func", 3),
    (SET, b".mod_init_func", 2),
    (SET, b".mod_term_func", 2),
    (SET, b"mod_init_funcs", 1),
    (SET, b"mod_term_funcs", 1),
    (MASK_OF_TRAPS, b"ldmxcsr", 2),
    (MASK_OF_TRAPS, b"xrstor", 0),
];
static RARE: Triples = Triples::new(&[
    [b"Ra", b"_s", b"_m"],
    [b"or", b"dpt", b"_"],
    [b"x", b"t", b"e"],
    [b"mMxX", b"xXrR", b"cCsS"],
    [b"\0\r", b"", b""],
    [b"$.", b"Ccdefis", b"Rint"],
    [b"_", b"a", b"rt"],
    [b"\\", b" \t\r\n\x0b\x0c", b""],
]);
#[derive(Copy, Clone, PartialEq)]
pub(crate) enum KindOfText {
    Usual,
    /// Control-Z ends it.
    OfMicrosoft,
    /// That is not for the preprocessor.
    Assembly,
}
/// Leaves no zero and no carriage return but ahead of a newline. Drops the byte order mark of a file, and leaves no line splice but of two bytes, and none in an identifier, a number, a punctuator or an escape sequence.
/// Returns what it mentions.
pub(crate) fn tidy(
    text: &mut Vec<u8>,
    start: usize,
    kind: KindOfText,
    places: &mut PlacesOfWords,
) -> u8 {
    if kind == KindOfText::OfMicrosoft
        && let Some(end) = bun_highway::narrow::index_of_char(&text[start..], 0x1a)
    {
        text.truncate(start + end);
    }
    join_lines(text, start, kind != KindOfText::Assembly, places)
}
#[cold]
fn replace_zeros_and_returns(text: &mut Vec<u8>, start: usize) {
    let (old, mut quote, mut is_escaped) = (text.split_off(start), 0, false);
    for (i, &c) in old.iter().enumerate() {
        match c {
            0 if quote != 0 => text.extend(b"\\000"),
            0 => text.push(b' '),
            b'\r' if old.get(i + 1) != Some(&b'\n') => text.push(b'\n'),
            _ => text.push(c),
        }
        if matches!(c, b'\n' | b'\r') {
            quote = 0;
        } else if !is_escaped && (c == quote || (quote == 0 && matches!(c, b'"' | b'\''))) {
            quote ^= c;
        }
        is_escaped = !is_escaped && c == b'\\';
    }
}
fn may_be_raw_string(prefix: &[u8], text: &[u8], quote: usize) -> bool {
    is_prefix_of_raw_string(prefix) && parenthesis_of_raw_string(text, quote + 1).is_some()
}
fn may_begin_raw_string(text: &[u8], ahead_of: usize) -> bool {
    let mut from = 0;
    while let Some(distance) = bun_highway::narrow::memmem(&text[from..ahead_of], b"R\"") {
        from += distance + 1;
        if may_be_raw_string(word_ahead_of(text, from), text, from) {
            return true;
        }
    }
    false
}
/// Of text that is not tidy yet.
#[cold]
fn places_of_raw_strings(text: &[u8], mut p: usize) -> Vec<Range<usize>> {
    const CODE: u8 = 0;
    let (mut found, mut line, mut ends_with) = (Vec::new(), Vec::new(), CODE);
    let behind_splices = |mut p| {
        while let Some(end) = end_of_splice(text, p) {
            p = end;
        }
        p
    };
    while let Some(&c) = text.get(p) {
        let (next, word) = (behind_splices(p + 1), || word_ahead_of(&line, line.len()));
        let pair = [c, text.get(next).copied().unwrap_or(0)];
        let behind_pair = || behind_splices(text.len().min(next + 1));
        (p, ends_with) = match (ends_with, &pair) {
            (CODE, b"/*") => (behind_pair(), b'*'),
            (CODE, b"//") => (next, b'\n'),
            (CODE, [b'"', _]) if is_prefix_of_raw_string(word()) => {
                let end = parts_of_raw_string(text, p + 1).map_or(p + 1, |it| it.1);
                found.push(p..end);
                (behind_splices(end), CODE)
            }
            (CODE, [b'\'', digit])
                if line.last().is_some_and(|&it| is_id(it))
                    && goes_on_behind_separator(word(), *digit) =>
            {
                (next, CODE)
            }
            (CODE, [b'"' | b'\'', _]) => (next, c),
            (b'*', b"*/") => (behind_pair(), CODE),
            (b'*', _) => (next, b'*'),
            (b'"' | b'\'', [b'\\', escaped]) if *escaped != b'\n' => (behind_pair(), ends_with),
            _ if c == ends_with || c == b'\n' => (next, CODE),
            _ => (next, ends_with),
        };
        if c == b'\n' {
            line.clear();
        }
        line.push(c);
    }
    found
}
fn meaning_of_word_around(text: &[u8], at: usize) -> u8 {
    let is_here = |&&(_, word, ahead): &&(u8, &[u8], usize)| {
        let (before, rest) = text.split_at(at.saturating_sub(ahead));
        let ends_another = || matches!(*before, [.., a, b] if is_id(b) && a != b'\\');
        text[at] | 32 == word[ahead] | 32
            && (rest.get(..word.len())).is_some_and(|it| it.eq_ignore_ascii_case(word))
            && !(matches!(word[0], b'_' | b'.') && ends_another())
            && !rest.starts_with(b"__start_routine") // a parameter in <pthread.h>
    };
    (WORDS.iter().filter(is_here)).fold(0, |all, it| all | it.0)
}
fn join_lines(
    text: &mut Vec<u8>,
    start: usize,
    is_to_be_joined: bool,
    places: &mut PlacesOfWords,
) -> u8 {
    let known = places.len();
    let has_mark = text[start..].starts_with(b"\xef\xbb\xbf");
    let (mut from, mut to) = (start + 3 * has_mark as usize, start);
    let (mut seen, mut mentioned, mut has_joined) = (from, 0, false);
    let mut raw_strings = None;
    while let Some(distance) = RARE.index_of_candidate(&text[seen..]) {
        let mut at = seen + distance;
        seen = at + 1;
        match text[at..] {
            [b'\r', b'\n', ..] => continue,
            [0 | b'\r', ..] => {
                text.drain(to..from);
                replace_zeros_and_returns(text, start);
                places.truncate(known);
                return join_lines(text, start, is_to_be_joined, places);
            }
            [b'x', b't', b'e', b'r', b'n', next, ..] | [b'_', b'a', b't', b't', b'r', next, ..]
                if !is_id(next) || text[at..].starts_with(b"_attribute") =>
            {
                places.push(((to + at - from) as u64) << 1 | Word::AboutLinkage as u64);
                continue;
            }
            [b'a', b's', b'm', ..] => {
                if at == from || !text[at - 1].is_ascii_alphanumeric() {
                    places.push(((to + at - from) as u64) << 1 | Word::Asm as u64);
                }
                continue;
            }
            [b'x', b't', ..] => continue,
            _ => {}
        }
        let Some(end) = end_of_splice(text, at).filter(|_| is_to_be_joined) else {
            mentioned |= meaning_of_word_around(text, at);
            continue;
        };
        let may_be_joined = |&next: &u8| next == b'\\' || belongs_to(&text[from..at], next);
        if end == at + 2 && !text.get(end).is_some_and(may_be_joined) {
            continue;
        } else if raw_strings.is_none() && may_begin_raw_string(&text[from..], at - from) {
            text.drain(to..from);
            (at, from) = (to + at - from, to);
            seen = at + 1;
            raw_strings = Some(places_of_raw_strings(text, start));
        }
        if let Some(all) = &raw_strings
            && (all.get(all.partition_point(|it| it.end <= at))).is_some_and(|it| it.start < at)
        {
            continue;
        }
        if from != to {
            text.copy_within(from..at, to);
        }
        (from, to) = (at, to + at - from);
        let mut splices = 0;
        while from < text.len() {
            if let Some(end) = end_of_splice(text, from) {
                splices += 1;
                from = end;
            } else if text[from] == b'"'
                && let prefix = word_ahead_of(&text[start..], to - start)
                && may_be_raw_string(prefix, text, from)
                && !text[..to - prefix.len()].ends_with(b"\\")
            {
                // Behind the quote the splices would count.
                let len = prefix.len();
                (from, to) = (from - len, to - len);
                text.copy_within(to..to + len, from);
                has_joined = true;
                break;
            } else if belongs_to(&text[start..to], text[from]) {
                text[to] = text[from];
                has_joined = true;
                (from, to) = (from + 1, to + 1);
            } else {
                break;
            }
        }
        for _ in 0..splices {
            *chunk_mut(text, to) = *b"\\\n";
            to += 2;
        }
        seen = from;
    }
    text.drain(to..from);
    mentioned
        | if has_joined {
            places.truncate(known);
            join_lines(text, start, false, places)
        } else {
            0
        }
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
const C_DOLLAR: u8 = 9;
const fn classes() -> ([u8; 256], [u8; 256]) {
    let mut c = [C_OTHER; 256];
    let mut s = [0u8; 256];
    let mut i = 0;
    while i < 256 {
        let b = i as u8;
        c[i] = match b {
            b'L' | b'u' | b'U' => C_PFX,
            b'a'..=b'z' | b'A'..=b'Z' | b'_' | 127..=255 => C_ID,
            b'$' => C_DOLLAR,
            b'0'..=b'9' => C_DIGIT,
            b'\n' => C_NL,
            1..=b' ' => C_SPACE,
            b'(' | b')' | b'[' | b']' | b'{' | b'}' | b';' | b',' | b'~' | b'?' => C_SINGLE,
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
            _ => 0,
        };
        i += 1;
    }
    (c, s)
}
static CLASS: [u8; 256] = classes().0;
static SINGLE: [u8; 256] = classes().1;
/// At `8 + n` the mask of the first `n` bytes of a word.
static FIRST_BYTES: [u64; 25] = {
    let mut t = [u64::MAX; 25];
    let mut i = 0;
    while i < 16 {
        t[i] = if i < 8 { 0 } else { (1 << ((i - 8) * 8)) - 1 };
        i += 1;
    }
    t
};

#[inline(always)]
pub(crate) fn is_id(c: u8) -> bool {
    matches!(CLASS[c as usize], C_ID | C_DIGIT | C_PFX | C_DOLLAR)
}
#[repr(C)]
struct Found {
    bits: u64,
    end: usize,
}
/// A token has 16 bits of its place, which have to do until the next batch but one.
const BYTES_OF_BATCH: usize = 30_000;
/// The tokens of one `refill`, and room to spare.
pub(crate) const BATCH: usize = 256;
/// A block has 48 at most.
const ENOUGH: u8 = 200;
#[inline(always)]
fn mix(a: u64, b: u64) -> u64 {
    let r = (a as u128) * (b as u128);
    (r as u64) ^ (r >> 64) as u64
}
#[inline(always)]
fn hash16(key: u128) -> u64 {
    mix(
        key as u64 ^ 0x9e3779b97f4a7c15,
        (key >> 64) as u64 ^ 0xc2b2ae3d27d4eb4f,
    )
}
#[inline(always)]
fn hash_of_short(key: u128) -> u32 {
    let folded = key as u64 ^ ((key >> 64) as u64).rotate_left(3);
    folded.wrapping_mul(0x9e3779b97f4a7c15).swap_bytes() as u32
}
#[inline(always)]
fn first_bytes(bytes: &[u8; 16], n: usize) -> u128 {
    let [low, high] = [0, 8].map(|at| u64::from_le_bytes(*chunk(bytes, at)));
    (low & FIRST_BYTES[8 + n]) as u128 | ((high & FIRST_BYTES[n]) as u128) << 64
}

/// `sorted` starts with zero.
const fn all_but<const N: usize>(sorted: [u8; N]) -> ByteSet {
    let mut ranges = [const { 1..=1 }; N];
    let mut i = 0;
    while i < N {
        ranges[i] = sorted[i] + 1..=if i + 1 < N { sorted[i + 1] - 1 } else { 255 };
        i += 1;
    }
    ByteSet::new(&ranges)
}
static ID: ByteSet = ByteSet::new(&[
    b'a'..=b'z',
    b'A'..=b'Z',
    b'0'..=b'9',
    b'_'..=b'_',
    b'$'..=b'$',
    127..=255,
]);
static UP_TO_SLASH: ByteSet = all_but(*b"\0/");
static UP_TO_NEWLINE: ByteSet = all_but(*b"\0\n");
static IN_STRING: ByteSet = all_but(*b"\0\n\"");
static IN_CHARACTER: ByteSet = all_but(*b"\0\n'");
static IN_DIRECTIVE: ByteSet = all_but(*b"\0\n\"%'/{}");
static SWITCHED_OFF: ByteSet = all_but(*b"\0\"#%'/");
static IN_BRACES: ByteSet = all_but(*b"\0\"#%'/{}");
static IN_EITHER: ByteSet = all_but(*b"\0\"#%'()/{}");
static IN_PARENTHESES: ByteSet = all_but(*b"\0\"#%'()/");

#[inline(always)]
fn behind(set: &ByteSet, s: &[u8], p: usize) -> usize {
    p + set.prefix_len(&s[p..])
}

/// `p` is behind the opening of a comment.
#[inline(always)]
fn skip_block_comment(s: &[u8], mut p: usize) -> usize {
    if s[p] == 0 {
        return p;
    }
    loop {
        p = behind(&UP_TO_SLASH, s, p + 1);
        if s[p] == 0 {
            return p;
        }
        if s[p - 1] == b'*' {
            return p + 1;
        }
    }
}
#[inline(always)]
fn is_spliced(s: &[u8], nl: usize) -> bool {
    s[nl - 1] == b'\\'
}
/// To the newline that ends a line comment.
fn skip_line_comment(s: &[u8], mut p: usize) -> usize {
    loop {
        p = behind(&UP_TO_NEWLINE, s, p);
        if s[p] == 0 || !is_spliced(s, p) {
            return p;
        }
        p += 1;
    }
}
#[cold]
fn word_ahead_of(s: &[u8], p: usize) -> &[u8] {
    let is_part = |c: &&u8| is_id(**c) || matches!(c, b'.' | b'\'');
    let word = &s[p - s[..p].iter().rev().take(80).take_while(is_part).count()..p];
    &word[word.iter().take_while(|&&c| !is_id(c)).count()..]
}
/// Ahead of C23 a character constant may follow a number.
fn goes_on_behind_separator(number: &[u8], next: u8) -> bool {
    match number {
        [b'0', b'x' | b'X', ..] => next.is_ascii_hexdigit(),
        [b'0'..=b'9', ..] => next.is_ascii_digit(),
        _ => false,
    }
}
/// And comments, in a directive.
pub(crate) fn skip_blanks(s: &[u8], mut p: usize) -> usize {
    loop {
        p = match chunk(s, p) {
            b"/*" => skip_block_comment(s, p + 2),
            b"\\\n" => p + 2,
            &[c, _] if CLASS[c as usize] == C_SPACE => p + 1,
            _ => return p,
        }
    }
}
fn is_prefix_of_raw_string(word: &[u8]) -> bool {
    matches!(word, b"R" | b"LR" | b"uR" | b"UR" | b"u8R")
}
/// `p` is behind the opening quote.
fn parenthesis_of_raw_string(s: &[u8], p: usize) -> Option<usize> {
    let ahead = &s[p..s.len().min(p + 17)];
    let open = p + bun_highway::narrow::index_of_any_char(ahead, b"( )\\\n")?;
    (s[open] == b'(').then_some(open)
}
/// Returns the characters, and where the literal ends.
#[cold]
fn parts_of_raw_string(s: &[u8], p: usize) -> Option<(&[u8], usize)> {
    let open = parenthesis_of_raw_string(s, p)?;
    let close = [b")", &s[p..open], b"\""].concat();
    let characters = &s[open + 1..][..bun_highway::narrow::memmem(&s[open + 1..], &close)?];
    let is_in_file = bun_highway::narrow::index_of_char(characters, 0).is_none();
    is_in_file.then_some((characters, open + 1 + characters.len() + close.len()))
}
/// `p` is behind the opening quote. Stops behind the closing one, or at the end of the line.
#[inline(always)]
fn skip_quoted(s: &[u8], mut p: usize, q: u8) -> usize {
    if is_id(s[p - 2]) {
        if q == b'\'' && goes_on_behind_separator(word_ahead_of(s, p - 1), s[p]) {
            return p;
        } else if q == b'"' && is_prefix_of_raw_string(word_ahead_of(s, p - 1)) {
            return parts_of_raw_string(s, p).map_or(p, |it| it.1);
        }
    }
    let inside = if q == b'"' { &IN_STRING } else { &IN_CHARACTER };
    loop {
        let from = p;
        p = behind(inside, s, p);
        let backslashes = s[from..p].iter().rev().take_while(|&&c| c == b'\\');
        if s[p] == 0 || backslashes.count() % 2 == 0 {
            return p + (s[p] == q) as usize;
        }
        p += 1;
    }
}
#[cold]
pub(crate) fn comment_that_goes_beyond(s: &[u8], mut p: usize, end: usize) -> Option<usize> {
    while p < end {
        p = match chunk(s, p) {
            b"/*" => match skip_block_comment(s, p + 2) {
                behind if behind > end => return Some(p),
                behind => behind,
            },
            b"//" => skip_line_comment(s, p),
            &[quote @ (b'"' | b'\''), _] => skip_quoted(s, p + 1, quote),
            _ => p + 1,
        };
    }
    None
}
/// The byte at `p`, or what the digraph stands for that has its `%` there.
#[inline(always)]
fn without_digraph(s: &[u8], p: usize) -> u8 {
    match s[p] {
        b'%' if s[p - 1] == b'<' => b'{',
        b'%' if s[p + 1] == b'>' => b'}',
        b'%' if s[p + 1] == b':' => b'#',
        c => c,
    }
}
/// To the newline that ends a directive. Also reports whether its braces fail to pair up.
pub(crate) fn skip_directive(s: &[u8], mut p: usize, unbalanced: &mut bool) -> usize {
    let mut depth = 0;
    loop {
        p = behind(&IN_DIRECTIVE, s, p);
        match without_digraph(s, p) {
            b'\n' => {
                if !is_spliced(s, p) {
                    break;
                }
                p += 1;
            }
            0 => break,
            b'/' => {
                p = match s[p + 1] {
                    b'*' => skip_block_comment(s, p + 2),
                    b'/' => skip_line_comment(s, p),
                    _ => p + 1,
                }
            }
            b'{' => {
                depth += 1;
                p += 1;
                // It is the argument of another macro.
                *unbalanced |= matches!(s[skip_blanks(s, p)], b',' | b')');
            }
            b'}' => {
                depth -= 1;
                *unbalanced |= depth < 0;
                p += 1;
            }
            b'%' => {
                let ahead = &s[..p - (s[p - 1] == b' ') as usize];
                p += 1;
                *unbalanced |= chunk(s, skip_blanks(s, p)) == b"##" || ahead.ends_with(b"##");
            }
            b'#' => p += 1,
            q => p = skip_quoted(s, p + 1, q),
        }
    }
    *unbalanced |= depth != 0;
    p
}
#[inline(always)]
fn starts_line(s: &[u8], hash: usize, after_comment: usize) -> bool {
    let mut q = hash;
    loop {
        if q == after_comment {
            return true;
        }
        q -= 1;
        match s[q] {
            b'\n' if is_spliced(s, q) => q -= (q - 1 != after_comment) as usize,
            b'\n' => return true,
            1..=b' ' => {}
            _ => return false,
        }
    }
}
/// In text that an #if has switched off: to behind the next `#` that starts a directive, or to the end.
pub(crate) fn skip_to_directive(s: &[u8], mut p: usize) -> usize {
    let mut after_comment = 0;
    loop {
        p = behind(&SWITCHED_OFF, s, p);
        match s[p] {
            0 => return p,
            c @ (b'#' | b'%') => {
                if without_digraph(s, p) == b'#' && starts_line(s, p, after_comment) {
                    return p + 1 + (c == b'%') as usize;
                }
                p += 1;
            }
            b'/' => {
                p = match s[p + 1] {
                    b'*' => {
                        let first = starts_line(s, p, after_comment);
                        let e = skip_block_comment(s, p + 2);
                        if first {
                            after_comment = e;
                        }
                        e
                    }
                    b'/' => skip_line_comment(s, p),
                    _ => p + 1,
                }
            }
            q => p = skip_quoted(s, p + 1, q),
        }
    }
}
/// Pairs up brackets without making tokens. Stops behind the closing one (depth 0), behind the `#` of a directive, or at the end.
/// Gives up at a brace that is the argument of a macro (depth -1).
#[inline(always)]
pub(crate) fn skip_nested(s: &[u8], mut p: usize, open: u8, close: u8, depth: &mut i32) -> usize {
    let mut inside = if open == b'{' {
        &IN_BRACES
    } else {
        &IN_PARENTHESES
    };
    let (start, mut after_comment, mut parentheses) = ((p, *depth), 0, None);
    loop {
        p = behind(inside, s, p);
        let mut c = without_digraph(s, p);
        if c != s[p] && c != b'#' {
            // Among the arguments of a macro it may be part of a text such as `100%>`.
            match parentheses {
                None if open == b'{' => {
                    ((p, *depth), inside, parentheses) = (start, &IN_EITHER, Some(0));
                    continue;
                }
                Some(0) => {}
                _ => c = b'%',
            }
        }
        if c == open {
            *depth += 1;
            p += 1;
            if c == b'{' && matches!(s[p], b')' | b',') {
                *depth = -1;
                return p;
            }
        } else if c == close {
            if c == b'}' && s[p - 1] == b'(' {
                *depth = -1;
                return p;
            }
            *depth -= 1;
            p += 1 + (s[p] == b'%') as usize;
            if *depth == 0 {
                return p;
            }
        } else if c == b'/' {
            p = match s[p + 1] {
                b'*' => {
                    let e = skip_block_comment(s, p + 2);
                    if s[e] != b'\n' && starts_line(s, p, after_comment) {
                        after_comment = e;
                    }
                    e
                }
                b'/' => skip_line_comment(s, p),
                _ => p + 1,
            }
        } else if c == b'#' {
            p += 1;
            if starts_line(s, p - 1, after_comment) {
                return p + (s[p - 1] == b'%') as usize;
            }
        } else if c == 0 {
            return p;
        } else if matches!(c, b'%' | b'(' | b')') {
            parentheses = parentheses.map(|n| n + (c == b'(') as i32 - (c == b')') as i32);
            p += 1;
        } else {
            p = skip_quoted(s, p + 1, c);
        }
    }
}
/// More than 15 for what is none.
pub(crate) static HEX_DIGITS: [u8; 256] = {
    let (mut t, mut c) = ([16; 256], 0u8);
    while c < 128 {
        if c.is_ascii_hexdigit() {
            t[c as usize] = (c & 15) + 9 * (c >> 6);
        }
        c += 1;
    }
    t
};
/// One that is sure to fit, and where it ends unless more follows.
#[inline(always)]
pub(crate) fn plain_integer(s: &[u8], mut p: usize) -> Option<(u64, usize)> {
    let (base, most_digits) = match chunk(s, p) {
        b"0x" | b"0X" => (16, 16),
        [b'0', b'0'..=b'9'] => (8, 21),
        _ => (10, 18),
    };
    p += 2 * (base == 16) as usize;
    let (first, mut value) = (p, 0u64);
    while HEX_DIGITS[s[p] as usize] < base {
        value = (value.wrapping_mul(base as u64)).wrapping_add(HEX_DIGITS[s[p] as usize] as u64);
        p += 1;
    }
    if p == first || p - first > most_digits {
        return None;
    } else if s[p] != b',' {
        let starts_with_u = s[p] | 32 == b'u';
        p += starts_with_u as usize;
        p += match chunk(s, p) {
            b"ll" | b"LL" => 2,
            [b'l' | b'L', _] => 1,
            _ => 0,
        };
        p += (!starts_with_u && s[p] | 32 == b'u') as usize;
    }
    Some((value, p))
}
/// Reads integers that are followed by commas, and appends the lowest `size` bytes of each. Stops behind a comma, at the latest when there are `end` bytes.
pub(crate) fn listed_integers(
    s: &[u8],
    mut behind_comma: usize,
    size: usize,
    end: usize,
    out: &mut Vec<u8>,
) -> usize {
    while out.len() < end {
        let mut p = behind_comma;
        loop {
            while matches!(s[p], 1..=32) {
                p += 1;
            }
            if chunk(s, p) != b"/*" {
                break;
            }
            p = skip_block_comment(s, p + 2);
        }
        let is_negative = s[p] == b'-';
        let Some((mut value, mut p)) = plain_integer(s, p + is_negative as usize) else {
            break;
        };
        if is_negative {
            // It may be unsigned, and have but 32 bits.
            if value > i32::MAX as u64 || s[p - 1] | 32 == b'u' || s[p - 1] | 32 == b'l' {
                break;
            }
            value = value.wrapping_neg();
        }
        while s[p] == b' ' {
            p += 1;
        }
        if s[p] != b',' {
            break;
        }
        let len = out.len();
        out.extend_from_slice(&value.to_le_bytes());
        out.truncate(len + size);
        behind_comma = p + 1;
    }
    behind_comma
}
/// `p` is behind the first byte.
pub(crate) fn num_end(s: &[u8], mut p: usize) -> usize {
    let first = p - 1 + (s[p - 1] == b'.') as usize;
    loop {
        let c = s[p];
        if !is_id(c)
            && c != b'.'
            && !((c == b'+' || c == b'-')
                && matches!(s[p - 1] | 32, b'e' | b'p')
                && s[p - 2] != b'\'')
            && !(c == b'\'' && goes_on_behind_separator(&s[first..p], s[p + 1]))
        {
            return p;
        }
        p += 1;
    }
}

/// Up to 16.
#[inline(always)]
fn length_at(i: usize, goes_on: u64) -> usize {
    (!(goes_on >> i) & !1 | 1 << 16).trailing_zeros() as usize
}
/// 48 bytes in which tokens start, and what follows them.
struct Block<'a> {
    bytes: &'a [u8; 80],
    at: usize,
    goes_on: u64,
    /// Shifted to where the flag is.
    spaced: u64,
}
impl Block<'_> {
    #[inline(always)]
    fn place(&self, i: usize) -> u64 {
        (((self.at + i) as u32) << 16) as u64 | self.spaced >> i & (SPACE as u64) << 8
    }
    /// Takes tokens for as long as they are where their hash points. Returns the starts that are left.
    #[inline(never)]
    fn known_tokens(
        &self,
        mut starts: u64,
        table: &[Ident],
        batch: &mut [Tok; BATCH],
        out: &mut u8,
    ) -> u64 {
        let (mask, mut next) = (table.len().checked_sub(1).expect("is not empty"), *out);
        while starts != 0 {
            let i = starts.trailing_zeros() as usize;
            let key = first_bytes(chunk(self.bytes, i), length_at(i, self.goes_on));
            let first = (hash_of_short(key) << 1) as usize & mask;
            let id = (first + (table[first].key() != key) as usize) & mask;
            if table[id].key() != key {
                break;
            }
            let t = Tok(table[id].token as u64 | self.place(i) | (id as u64) << 32);
            batch[next as usize] = t;
            next += 1;
            starts &= starts - 1;
            if t.has(STOP) {
                break;
            }
        }
        *out = next;
        starts
    }
}

impl Tu {
    pub(crate) fn name(&self, id: u32) -> &[u8] {
        self.idents[id].name(&self.long_names)
    }
    pub(crate) fn intern_str(&mut self, s: &[u8]) -> u32 {
        let at = self.g.text.add(&[s]) as usize;
        if s.len() >= 16 {
            return self.intern_long(at, at + s.len());
        }
        self.intern_short(first_bytes(chunk(&self.g.text, at), s.len()))
    }
    /// A table that is full stays where it is, and a larger one follows it.
    #[inline(always)]
    fn find(&mut self, h: u32, key: u128, same: impl Fn(&Self, &Ident) -> bool) -> u32 {
        let (mut start, mut mask) = (0, self.table_mask);
        loop {
            let mut i = h << 1 & mask;
            loop {
                let d = &self.idents[start + i];
                if same(self, d) {
                    return start + i;
                }
                if d.key() as u64 == 0 {
                    break;
                }
                i = (i + 1) & mask;
            }
            if start == self.last_table {
                self.idents[start + i] = Ident {
                    pre: key.to_le_bytes(),
                    token: IDENT as u16 | (DONE as u16) << 8,
                    ..Ident::FREE
                };
                self.room -= 1;
                if self.room == 0 {
                    self.add_table(start + mask + 1, (mask + 1) * 4);
                }
                return start + i;
            }
            start += mask + 1;
            mask = mask * 4 + 3;
        }
    }
    #[cold]
    fn add_table(&mut self, start: u32, entries: u32) {
        self.last_table = start;
        self.room = entries / 8 * 5;
        self.idents.resize(start + entries, Ident::FREE);
    }
    #[inline(never)]
    fn lex_long_ident(&mut self, p: usize) -> (u32, usize) {
        let end = behind(&ID, &self.g.text, p + 16);
        (self.intern_long(p, end), end)
    }
    #[inline(always)]
    fn intern_long(&mut self, p: usize, end: usize) -> u32 {
        let (s, len) = (&*self.g.text, end - p);
        let mut h = hash16(u128::from_le_bytes(*chunk(s, p)));
        let mut q = p + 16;
        while q + 16 < end {
            h = hash16(u128::from_le_bytes(*chunk(s, q)) ^ h as u128);
            q += 16;
        }
        h = hash16(u128::from_le_bytes(*chunk(s, end - 16)) ^ h as u128);
        let key = (h | 1) as u128
            | (self.long_names.len() as u128) << 64
            | (len as u128) << 96
            | 1 << 127;
        const PLACE: u128 = 0xffff_ffff << 64;
        let v = self.find((h >> 32) as u32, key, |s, d| {
            (d.key() ^ key) & !PLACE == 0 && *d.name(&s.long_names) == s.g.text[p..end]
        });
        if self.idents[v].key() == key {
            self.long_names.extend_from_slice(&self.g.text[p..end]);
        }
        v
    }
    #[inline(always)]
    pub(crate) fn lex_ident(&mut self, p: usize) -> (u32, usize) {
        let bytes = chunk(&self.g.text, p);
        let n = ID.prefix_len(bytes);
        if n >= 16 {
            return self.lex_long_ident(p);
        }
        (self.intern_short(first_bytes(bytes, n)), p + n)
    }
    #[inline(always)]
    fn intern_short(&mut self, key: u128) -> u32 {
        self.find(hash_of_short(key), key, |_, d| d.key() == key)
    }
    pub(crate) fn intern_punctuators(&mut self) {
        for k in LP..=OREQ {
            let mut text = [0u8; 16];
            let s = SPELL[k as usize].as_bytes();
            if !s.is_empty() && !matches!(k, HASH | HASHHASH | DOT | ELLIPSIS | PERCENT) {
                text[..s.len()].copy_from_slice(s);
                let id = self.intern_short(u128::from_le_bytes(text));
                self.idents[id].set_kind(k);
                if k == LC {
                    self.id_brace = id;
                }
            }
        }
    }
    /// The token keeps its spelling.
    #[cold]
    fn digraph_at(&mut self, p: usize, fl: u8) -> Tok {
        let (k, spelling): (u8, &[u8]) = match chunk(&self.g.text, p) {
            b"%:%:" => (HASHHASH, b"%:%:"),
            [b'%', b':', _, _] => (HASH, b"%:"),
            [b'%', ..] => (RC, b"%>"),
            [b':', ..] => (RB, b":>"),
            [_, b':', _, _] => (LB, b"<:"),
            _ => (LC, b"<%"),
        };
        self.p = p + spelling.len();
        Tok::new(k, fl, self.g.text.add(&[spelling]) | IS_DIGRAPH)
    }
    #[inline(always)]
    fn identifier_at(&mut self, p: usize, fl: u8) -> Tok {
        let v;
        (v, self.p) = self.lex_ident(p);
        match self.g.text[self.p] {
            b'"' | b'\\' => self.more_than_identifier(p, Tok::new(IDENT, fl, v)),
            _ => Tok::new(IDENT, fl, v),
        }
    }
    /// A raw string, or a name with characters that are given by their numbers. `t` is what lies between `start` and `p`.
    #[cold]
    fn more_than_identifier(&mut self, start: usize, t: Tok) -> Tok {
        let (s, mut p) = (&*self.g.text, self.p);
        if s[p] == b'"' {
            let prefix = &s[start..p];
            let raw = (is_prefix_of_raw_string(prefix) && !self.g.options.is_strict)
                .then(|| parts_of_raw_string(s, p + 1));
            let Some((characters, end)) = raw.flatten() else {
                return t;
            };
            let mut cooked = [&prefix[..prefix.len() - 1], b"\""].concat();
            for &c in characters {
                match c {
                    b'"' | b'\\' => cooked.extend([b'\\', c]),
                    b'\n' => cooked.extend(b"\\n"),
                    b'\r' => {}
                    _ => cooked.push(c),
                }
            }
            self.p = end;
            return t.with_k(STR).with_v(self.g.text.add(&[&cooked, b"\""]));
        } else if self.asm.is_file_of_assembly {
            return t;
        }
        let mut name = s[start..p].to_vec();
        loop {
            if is_id(s[p]) {
                name.push(s[p]);
                p += 1;
            } else if matches!(chunk(s, p), b"\\u" | b"\\U") {
                let c = Self::unescape(s, &mut p, true, &mut false).and_then(char::from_u32);
                name.extend(c.unwrap_or('_').encode_utf8(&mut [0; 4]).bytes());
            } else {
                break;
            }
        }
        self.p = p;
        t.with_v(self.intern_str(&name))
    }

    /// The next token of the text. In a directive the end of the line is a token.
    #[inline(always)]
    pub(crate) fn lex<const DIRECTIVE: bool>(&mut self) -> Tok {
        let s = &*self.g.text;
        let mut p = self.p;
        let mut fl = (p == self.spaced_at) as u8 * SPACE;
        let t = loop {
            let &[c, d, e] = chunk(s, p);
            match CLASS[c as usize] {
                C_ID => {
                    break self.identifier_at(p, fl);
                }
                C_SINGLE => {
                    self.p = p + 1;
                    break Tok::new(SINGLE[c as usize], fl, 0);
                }
                C_SPACE => {
                    fl |= SPACE;
                    p += 1;
                }
                C_NL => {
                    if DIRECTIVE {
                        self.p = p;
                        break Tok::new(EOL, fl, 0);
                    }
                    fl |= SPACE | BOL;
                    let others = u64::from_le_bytes(*chunk(s, p + 1)) ^ 0x2020_2020_2020_2020;
                    p += 1 + others.trailing_zeros() as usize / 8;
                }
                C_DIGIT => {
                    self.p = num_end(s, p + 1);
                    break Tok::new(NUM, fl, p as u32);
                }
                C_PFX => {
                    let q = if c == b'u' && d == b'8' { p + 2 } else { p + 1 };
                    if s[q] == b'"' || s[q] == b'\'' {
                        self.p = skip_quoted(s, q + 1, s[q]);
                        break Tok::new(if s[q] == b'"' { STR } else { CHR }, fl, p as u32);
                    }
                    break self.identifier_at(p, fl);
                }
                C_DOLLAR if !self.asm.is_file_of_assembly => break self.identifier_at(p, fl),
                C_NUL => {
                    self.p = p;
                    break Tok::new(if DIRECTIVE { EOL } else { EOF }, fl, 0);
                }
                _ => {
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
                                p = skip_block_comment(s, p + 2);
                                fl |= SPACE;
                                continue;
                            }
                            b'/' => {
                                p = skip_line_comment(s, p);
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
                        b':' if d == b'>' => break self.digraph_at(p, fl),
                        b':' => (COLON, 1),
                        b'<' => match d {
                            b':' | b'%' => break self.digraph_at(p, fl),
                            b'=' => (LE, 2),
                            b'<' => {
                                if e == b'=' {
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
                                if e == b'=' {
                                    (SHREQ, 3)
                                } else {
                                    (SHR, 2)
                                }
                            }
                            _ => (GT, 1),
                        },
                        b'.' => {
                            if d.is_ascii_digit() {
                                self.p = num_end(s, p + 1);
                                break Tok::new(NUM, fl, p as u32);
                            }
                            if d == b'.' && e == b'.' {
                                (ELLIPSIS, 3)
                            } else {
                                (DOT, 1)
                            }
                        }
                        b'"' | b'\'' => {
                            self.p = skip_quoted(s, p + 1, c);
                            break Tok::new(if c == b'"' { STR } else { CHR }, fl, p as u32);
                        }
                        b'%' => match d {
                            b'=' => (MODEQ, 2),
                            b':' | b'>' => break self.digraph_at(p, fl),
                            _ => (PERCENT, 1),
                        },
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
                        b'\\'
                            if d | 32 == b'u'
                                && e.is_ascii_hexdigit()
                                && !self.asm.is_file_of_assembly =>
                        {
                            self.p = p;
                            break self.more_than_identifier(p, Tok::new(IDENT, fl, 0));
                        }
                        b'\\' if d == b'\n' => {
                            p += 2;
                            continue;
                        }
                        _ => {
                            self.p = p + 1;
                            break Tok::new(OTHER, fl, p as u32);
                        }
                    };
                    self.p = p + n;
                    break Tok::new(k, fl, 0);
                }
            }
        };
        t.with_aux(p as u16)
    }
    /// A token that is not where its hash points. Zero bits: it is for `lex`.
    #[inline(never)]
    extern "C" fn misplaced(&mut self, q: usize, n: usize) -> Found {
        let bytes = *chunk(&self.g.text, q);
        let c = bytes[0];
        if c.is_ascii_digit() {
            let end = num_end(&self.g.text, q + 1);
            let (value, fl) = if end == q + n && n <= 6 {
                self.parse_int(q as u32)
            } else {
                (0, 8)
            };
            if fl & !4 != 0 {
                return Found {
                    bits: Tok::new(NUM, DONE, q as u32).0,
                    end,
                };
            }
            let v = self.intern_short(first_bytes(&bytes, n));
            self.idents[v].set_kind(SMALL);
            self.idents[v].sym = value as u32;
            return Found {
                bits: Tok::new(SMALL, DONE, v).0,
                end,
            };
        }
        if !is_id(c) {
            return Found { bits: 0, end: q };
        }
        let (v, end) = if n < 16 {
            (self.intern_short(first_bytes(&bytes, n)), q + n)
        } else {
            self.lex_long_ident(q)
        };
        Found {
            bits: self.idents[v].token as u64 | (v as u64) << 32,
            end,
        }
    }
    /// Makes tokens up to the next directive. False: the next token is for `lex`.
    /// Identifiers, keywords, punctuators and small numbers are all found in the same table.
    #[inline(never)]
    pub(crate) fn refill(&mut self) -> bool {
        const SEEN: u64 = (1 << 48) - 1;
        let mut out = 0u8;
        let mut end = self.p;
        let too_far = end + self.end_of_body.wrapping_sub(end).min(BYTES_OF_BATCH);
        let mut glued = end * (end != self.spaced_at) as usize;
        let mut block = self.block;
        let mut goes_on = self.block_goes_on;
        'blocks: while out < ENOUGH {
            let s = &*self.g.text;
            let table = self.idents.slice(0, self.table_mask + 1);
            let batch: &mut [Tok; BATCH] = self.toks.all_mut()[self.batch as usize..]
                .first_chunk_mut()
                .expect("has BATCH tokens");
            let mut from = end.wrapping_sub(block);
            if from >= 48 {
                block = end;
                from = 0;
                (self.block_solid, goes_on) = classify_c(chunk(s, block - 1));
            }
            let mut starts = self.block_solid & (!goes_on | 1 << from) & SEEN >> from << from;
            loop {
                let here = Block {
                    bytes: chunk(s, block),
                    at: block,
                    goes_on,
                    spaced: (!self.block_solid << 1 | ((glued != block + from) as u64) << from)
                        << 8,
                };
                let left = here.known_tokens(starts, table, batch, &mut out);
                if left != starts {
                    let last = 63 - (left ^ starts).leading_zeros() as usize;
                    end = block + last + length_at(last, goes_on);
                    glued = end;
                    if batch[out as usize - 1].has(STOP) {
                        break 'blocks;
                    }
                }
                starts = left;
                if starts == 0 {
                    if out >= ENOUGH || block > too_far {
                        break 'blocks;
                    }
                    block = (block + 48).max(end);
                    from = 0;
                    (self.block_solid, goes_on) = classify_c(chunk(s, block - 1));
                    starts = self.block_solid & (!goes_on | 1) & SEEN;
                    continue;
                }
                let i = starts.trailing_zeros() as usize;
                let (q, n, at) = (block + i, length_at(i, goes_on), here.place(i));
                let (c, d) = (here.bytes[i], here.bytes[i + 1]);
                if c == b'/' && d == b'*' {
                    let e = skip_block_comment(s, q + 2);
                    // The `#` of a directive is known by what is ahead of it on its line.
                    if e > too_far || (s[e] != b'\n' && starts_line(s, q, 0)) {
                        break 'blocks;
                    }
                    end = e;
                    continue 'blocks;
                }
                if c == b'.'
                    && d != b'.'
                    && !d.is_ascii_digit()
                    && !(out != 0 && glued == q && batch[out as usize - 1].k() == SMALL)
                {
                    batch[out as usize] = Tok(Tok::new(DOT, DONE, 0).0 | at);
                    out += 1;
                    end = q + 1;
                    glued = end;
                    from = i + 1;
                    starts = starts & (starts - 1) | self.block_solid & SEEN & 1 << from;
                    continue;
                }
                if c == b'/' && d == b'/' {
                    let e = skip_line_comment(s, q);
                    if e > too_far {
                        break 'blocks;
                    }
                    end = e;
                    continue 'blocks;
                }
                if (c == b'"' || c == b'\'') && !is_id(s[q - 1]) {
                    let e = skip_quoted(s, q + 1, c);
                    if e > too_far {
                        break 'blocks;
                    }
                    let k = if c == b'"' { STR } else { CHR };
                    batch[out as usize] = Tok(Tok::new(k, DONE, q as u32).0 | at);
                    out += 1;
                    end = e;
                    glued = end;
                    continue 'blocks;
                }
                let f = self.misplaced(q, n);
                if f.bits == 0 || f.end > too_far {
                    break 'blocks;
                }
                self.toks[self.batch + out as u32] = Tok(f.bits | at);
                out += 1;
                end = f.end;
                glued = end;
                if Tok(f.bits).has(STOP) {
                    break 'blocks;
                }
                continue 'blocks;
            }
        }
        let s = &*self.g.text;
        // What is glued to the last token is read together with it.
        if matches!(s[end], b'"' | b'\'' | b'.' | b'\\' | b'%')
            && out != 0
            && glued == end
            && (is_id(s[end - 1]) || s[end - 1] == b'<')
        {
            out -= 1;
            let t = self.toks[self.batch + out as u32];
            end -= end.wrapping_sub(t.aux() as usize) & 0xffff;
            glued = end * !t.has(SPACE) as usize;
        }
        if glued != end {
            self.spaced_at = end;
        }
        (self.block, self.block_goes_on) = (block, goes_on);
        self.p = end;
        self.cp = self.batch;
        self.ce = self.batch + out as u32;
        self.toks[self.ce] = Tok::END;
        out != 0
    }
    /// Where a token that has just been read from the text lies.
    #[inline(always)]
    pub(crate) fn place_of(&self, t: Tok) -> usize {
        self.p
            .saturating_sub(self.p.wrapping_sub(t.aux() as usize) & 0xffff)
    }
    #[inline(never)]
    pub(crate) fn lex_d(&mut self) -> Tok {
        self.lex::<true>()
    }
    pub(crate) fn spell(&self, t: Tok) -> &[u8] {
        let (s, p) = (&*self.g.text, t.v() as usize);
        match t.k() {
            NUM => &s[p..num_end(s, p + 1)],
            STR | CHR => {
                let mut q = p;
                while s[q] != b'"' && s[q] != b'\'' {
                    q += 1;
                }
                &s[p..skip_quoted(s, q + 1, s[q])]
            }
            OTHER => &s[p..p + 1],
            k if k == IDENT || k >= KW0 || k == SMALL => self.name(t.v()),
            k @ (LB..=RC | HASH | HASHHASH) if t.v() & IS_DIGRAPH != 0 => {
                &s[p - IS_DIGRAPH as usize..][..2 * SPELL[k as usize].len()]
            }
            k => SPELL[k as usize].as_bytes(),
        }
    }
}
