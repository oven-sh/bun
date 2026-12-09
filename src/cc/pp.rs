use crate::decl::Section;
use crate::lex::*;
use crate::program::{Diagnostic, Failed, Global, Res, Sink, Source};
use crate::target::{System, Target};
use crate::util::*;
use crate::{MOST_BYTES_OF_TEXT, MOST_TOKENS, Tu};

pub(crate) const M_UNDEF: u8 = 0;
pub(crate) const M_OBJ: u8 = 1;
pub(crate) const M_FN: u8 = 2;
pub(crate) const M_BUILTIN: u8 = 3;
const RAWARG: u8 = 8;

#[derive(Copy, Clone)]
pub(crate) struct Macro {
    pub(crate) prev: u32,
    pub(crate) src: u32,
    pub(crate) body: u32,
    pub(crate) nbody: u32,
    pub(crate) nparams: u16,
    pub(crate) kind: u8,
    pub(crate) ready: bool,
    pub(crate) busy: bool,
    pub(crate) variadic: bool,
    pub(crate) uses_args: bool,
    pub(crate) pastes: bool,
}
#[derive(Copy, Clone)]
pub(crate) struct Ctx {
    cp: u32,
    ce: u32,
    pub(crate) mac: u32,
    /// What lies in `toks` from here on is not needed once it has been read.
    spent: u32,
}
#[derive(Copy, Clone)]
pub(crate) struct Frame {
    pub(crate) p: usize,
    pub(crate) file: u32,
    pub(crate) dir: i32,
    pub(crate) guard: u32,
    pub(crate) guard_depth: u32,
    pub(crate) conds: u32,
    presumed: Presumed,
}
/// What `#line` has said.
#[derive(Copy, Clone, Default)]
pub(crate) struct Presumed {
    pub(crate) lines_more: i32,
    /// The place of a string literal, or zero.
    pub(crate) name: u32,
}
#[derive(Copy, Clone)]
struct Arg {
    start: u32,
    end: u32,
    xstart: u32,
    xend: u32,
    state: u8, // 0: holds no macro, 1: to be expanded, 2: expanded
}
pub(crate) struct File {
    pub(crate) path: Vec<u8>,
    pub(crate) start: u32,
    pub(crate) len: u32,
    pub(crate) guard: u32, // where the name of the guard is
    pub(crate) lines: Vec<u32>,
}
pub(crate) fn directory_of(path: &[u8]) -> &[u8] {
    let behind = |c| bun_highway::last_index_of_char(path, c).map_or(0, |i| i + 1);
    let other = if cfg!(windows) { b'\\' } else { b'/' };
    &path[..behind(b'/').max(behind(other))]
}
pub(crate) fn is_absolute(path: &[u8]) -> bool {
    path.starts_with(b"/") || (cfg!(windows) && matches!(path, [b'\\', ..] | [_, b':', ..]))
}
#[derive(Default)]
struct Resource {
    bytes: Vec<u8>,
    prefix: Vec<u8>,
    suffix: Vec<u8>,
    if_empty: Vec<u8>,
}
impl File {
    pub(crate) fn text<'a>(&self, all: &'a [u8]) -> &'a [u8] {
        &all[self.start as usize..][..self.len as usize]
    }
    fn dir(&self) -> &[u8] {
        directory_of(&self.path)
    }
    /// The path of the outermost one in which it lies.
    fn framework(&self) -> Option<&[u8]> {
        let at = bun_highway::memmem(&self.path, b".framework/")?;
        Some(&self.path[..at + b".framework".len()])
    }
}

macro_rules! specials { ($($n:ident $s:literal),* $(,)?) => {
    $(pub(crate) const $n: u8 = 1 + crate::util::index_of(SPECIAL_NAMES, $s) as u8;)*
    const SPECIAL_NAMES: &[&str] = &[$($s),*];
    pub(crate) const SPECIALS: &[(&str, u8)] = &[$(($s, $n)),*];
} }
specials! {
    D_DEFINE "define", D_UNDEF "undef", D_INCLUDE "include", D_INCLUDE_NEXT "include_next", D_EMBED "embed", D_IF "if", D_IFDEF "ifdef", D_IFNDEF "ifndef", D_ELIF "elif", D_ELSE "else", D_ENDIF "endif",
    D_ELIFDEF "elifdef", D_ELIFNDEF "elifndef", D_LINE "line", D_ERROR "error", D_WARNING "warning", D_PRAGMA "pragma", D_IDENT "ident", D_IMPORT "import", S_DEFINED "defined", S_VA_ARGS "__VA_ARGS__", S_VA_OPT "__VA_OPT__",
    S_ONCE "once", S_PACK "pack", S_PUSH "push", S_POP "pop", S_PUSH_MACRO "push_macro", S_POP_MACRO "pop_macro", S_COMMENT "comment", S_DATA_SEG "data_seg", S_CONST_SEG "const_seg", S_GCC "GCC", S_CLANG "clang",
    S_TRY "__try", S_EXCEPT "__except", S_FINALLY "__finally", S_LEAVE "__leave",
    B_FILE "__FILE__", B_LINE "__LINE__", B_COUNTER "__COUNTER__", B_PRAGMA "_Pragma", B_HAS_INCLUDE "__has_include", B_HAS_INCLUDE_NEXT "__has_include_next", B_HAS_EMBED "__has_embed", B_HAS_BUILTIN "__has_builtin",
    B_HAS_ATTRIBUTE "__has_attribute", B_HAS_FEATURE "__has_feature", B_HAS_EXTENSION "__has_extension", B_HAS_C_ATTRIBUTE "__has_c_attribute", B_BASE_FILE "__BASE_FILE__", B_FILE_NAME "__FILE_NAME__", B_INCLUDE_LEVEL "__INCLUDE_LEVEL__",
}

pub(crate) const OWN_HEADERS: &[u8] = b"<bun>/";
macro_rules! own { ($($dir:literal: $($name:literal),*;)*) => { static OWN: &[(&[u8], &[u8])] = &[$($(($name.as_bytes(), include_bytes!(concat!($dir, $name)))),*),*]; } }
own! {
    "include/": "linux/unwind.h", "macos/AvailabilityInternalLegacy.h", "macos/AvailabilityMacros.h", "arm_acle.h", "arm_neon.h", "complex.h", "cpuid.h", "float.h", "immintrin.h", "iso646.h", "limits.h", "mm_malloc.h", "stdalign.h", "stdarg.h", "stdatomic.h", "stdbit.h", "stdbool.h", "stdckdint.h", "stddef.h", "stdint.h", "stdnoreturn.h", "tgmath.h", "varargs.h",
        "windows/crtdefs.h", "windows/excpt.h", "windows/intrin.h", "windows/intrin0.h", "windows/setjmp.h", "windows/vadefs.h", "windows/vcruntime.h", "windows/vcruntime_new_debug.h", "windows/vcruntime_startup.h", "windows/vcruntime_string.h";
    "../runtime/napi/": "js_native_api.h", "js_native_api_types.h", "node_api.h", "node_api_types.h";
}
fn own_header(name: &[u8]) -> Option<&'static [u8]> {
    let of_node = name.strip_prefix(b"node/");
    let is_of_node = |it: &&[u8]| it.starts_with(b"node_") || it.starts_with(b"js_");
    let name: &[u8] = match of_node.filter(is_of_node).unwrap_or(name) {
        name if is_part_of_immintrin(name) || name == b"mm3dnow.h" => b"#include <immintrin.h>\n",
        b"arm_fp16.h" | b"arm_bf16.h" | b"arm64_neon.h" => b"#include <arm_neon.h>\n",
        name => return Some(OWN.iter().find(|header| header.0 == name)?.1),
    };
    Some(name)
}
fn is_part_of_immintrin(name: &[u8]) -> bool {
    matches!(
        name.strip_suffix(b"intrin.h").unwrap_or_default(),
        [b'a', b'v', b'x', ..]
            | b"adx"
            | b"amm"
            | b"bmi"
            | b"bmi2"
            | b"emm"
            | b"f16c"
            | b"fma"
            | b"fma4"
            | b"ia32"
            | b"lzcnt"
            | b"mm"
            | b"nmm"
            | b"pmm"
            | b"popcnt"
            | b"prfchw"
            | b"rdseed"
            | b"sha"
            | b"smm"
            | b"tmm"
            | b"wmm"
            | b"x86"
            | b"x86gpr"
            | b"xmm"
            | b"xop"
            | b"xsave"
    )
}
fn is_feature(name: &[u8], target: Target) -> bool {
    let bare = name
        .strip_prefix(b"__")
        .and_then(|it| it.strip_suffix(b"__"));
    let name = bare.unwrap_or(name);
    if name == b"enumerator_attributes" {
        // vImage would want the macros of Apple's AvailabilityInternalLegacy.h.
        return target.system != System::MacOs;
    }
    matches!(
        name,
        b"attribute_deprecated_with_message"
            | b"attribute_unavailable_with_message"
            | b"c_alignas"
            | b"c_alignof"
            | b"c_atomic"
            | b"c_generic_selections"
            | b"c_static_assert"
            | b"c_thread_local"
            | b"gnu_asm"
            | b"gnu_asm_goto_with_outputs"
            | b"tls"
    )
}
const SURROGATES: core::ops::Range<u32> = 0xd800..0xe000;
pub(crate) fn names_no_character(c: u32) -> bool {
    SURROGATES.contains(&c)
}
const MOST_NESTED_INCLUDES: usize = 200;
/// In `conds`, beside whether a group has been switched on.
const IS_BEHIND_ELSE: u8 = 2;
/// In `once`: only `#import` leaves the file out.
const JUST_ENTERED: u32 = 1 << 31;
const MOST_BYTES_OF_LIST_OF_PARTS: u32 = 1 << 16;

impl Global {
    pub(crate) fn open_file(&mut self, path: &[u8]) -> Option<u32> {
        let contents = None;
        self.open_source(Source { path, contents })
    }
    fn is_same_file(&self, a: u32, b: u32) -> bool {
        let [x, y] = [a, b].map(|it| &self.files[it as usize]);
        a == b
            || (x.text(&self.text) == y.text(&self.text)
                && self.link.host.is_same_file(&x.path, &y.path))
    }
    /// A file that includes `.c` files is as large as they are, which is better known from the start.
    pub(crate) fn open_parts_of(&mut self, file: u32) {
        const INCLUDE: &[u8] = b"#include \"";
        let mut lists = file as usize..file as usize + 1;
        for _ in 0..2 {
            let mut parts = Vec::new();
            for f in &self.files[lists] {
                let mut text = f.text(&self.text);
                while f.len <= MOST_BYTES_OF_LIST_OF_PARTS
                    && let Some(at) = bun_highway::memmem(text, INCLUDE)
                {
                    text = &text[at + INCLUDE.len()..];
                    let name = &text[..bun_highway::index_of_char(text, b'"').unwrap_or(0)];
                    if name.ends_with(b".c") {
                        let is_relative = !name.starts_with(b"/");
                        parts.push([if is_relative { f.dir() } else { b"" }, name].concat());
                    }
                }
            }
            let known = self.files.len();
            for part in parts {
                self.open_file(&part);
            }
            lists = known..self.files.len();
        }
    }
    pub(crate) fn note_mention(&mut self, of: u8) {
        // `__COUNTER__` counts in the order of the text.
        self.expands_bodies |= of & COUNTER != 0;
        self.declares_bound |= of & END_OF_SET != 0;
        self.has_traps |= of & MASK_OF_TRAPS != 0;
    }
    pub(crate) fn open_source(&mut self, Source { path, contents }: Source<'_>) -> Option<u32> {
        let hash = crate::link::hash(path);
        let at = self.file_index.partition_point(|known| known.0 < hash);
        let mut alike = (self.file_index[at..].iter()).take_while(|known| known.0 == hash);
        if let Some(known) = alike.find(|known| known.2 == path) {
            return (known.1 != u32::MAX).then_some(known.1);
        }
        let own = path.strip_prefix(OWN_HEADERS).map(own_header);
        let loaded = self.text.add_file(|text| {
            let into = Sink::new(text, &self.link.has_read_stream);
            match contents.map(Some).or(own) {
                None => self.link.host.read_file(path, into),
                Some(at_hand) => at_hand.is_some_and(|contents| {
                    let room = into.with_room(contents.len());
                    room.map(|it| it.extend_from_slice(contents)).is_some()
                }),
            }
        });
        let f = loaded.map(|(start, len, mentioned)| {
            self.bytes_read += len as u64;
            let file = File {
                path: path.to_vec(),
                start,
                len,
                guard: 0,
                lines: Vec::new(),
            };
            self.note_mention(mentioned);
            self.files.push(file);
            self.files.len() as u32 - 1
        });
        (self.file_index).insert(at, (hash, f.unwrap_or(u32::MAX), path.to_vec()));
        f
    }
}

#[derive(Copy, Clone)]
struct PpVal {
    v: i64,
    u: bool,
}

/// What an error points to.
#[derive(Copy, Clone)]
pub(crate) enum At {
    Token,
    Previous(Tok),
    Macro,
    Text,
}

impl Tu {
    pub(crate) fn line_at(&mut self, file: u32, p: usize) -> u32 {
        const STEP: usize = 2048;
        let f = &mut self.g.files[file as usize];
        let text = f.text(&self.g.text);
        let count = |from, to| bun_highway::count_char(&text[from..to], b'\n') as u32;
        let off = p.saturating_sub(f.start as usize).min(text.len());
        while f.lines.len() <= off / STEP {
            let i = f.lines.len();
            let n = if i == 0 {
                1
            } else {
                f.lines[i - 1] + count((i - 1) * STEP, i * STEP)
            };
            f.lines.push(n);
        }
        f.lines[off / STEP] + count(off / STEP * STEP, off)
    }
    #[inline(always)]
    pub(crate) fn err<T>(&mut self, msg: &str) -> Res<T> {
        self.err_at(At::Token, msg)
    }
    #[inline(always)]
    pub(crate) fn err_at<T>(&mut self, at: At, msg: &str) -> Res<T> {
        self.note_error(at, msg);
        Err(Failed)
    }
    #[cold]
    #[inline(never)]
    fn note_error(&mut self, at: At, msg: &str) {
        let at = match at {
            At::Previous(t) if self.g.text[self.place_of(t)..].starts_with(self.spell(t)) => {
                self.place_of(t)
            }
            At::Macro => self.macro_at,
            _ if !self.ctxs.is_empty() => self.macro_at,
            At::Token | At::Previous(_) if !self.in_directive => self.place_of(self.tok),
            _ => self.p,
        };
        let f = &self.g.files[self.file as usize];
        let (start, end) = (f.start as usize, (f.start + f.len) as usize);
        let (at, msg) = match self.frames.all().last() {
            // In what stands for an `#embed`.
            Some(it) if it.file == self.file && at > end => (it.p, msg),
            _ if at < end => (at, msg),
            _ => comment_that_goes_beyond(&self.g.text, start, end)
                .map_or((at, msg), |it| (it, "unterminated comment")),
        };
        let line = self.line_at(self.file, at);
        let f = &self.g.files[self.file as usize];
        let text = f.text(&self.g.text);
        let off = at.saturating_sub(f.start as usize).min(text.len());
        let start = bun_highway::last_index_of_char(&text[..off], b'\n').map_or(0, |i| i + 1);
        let end = bun_highway::index_of_char(&text[off..], b'\n').map_or(text.len(), |i| off + i);
        self.g.error = Diagnostic {
            message: msg.into(),
            path: f.path.clone(),
            line,
            column: (off - start) as u32 + 1,
            line_text: text[start..end].to_vec(),
            remedy: None,
        };
    }
    #[inline(always)]
    pub(crate) fn mac_of(&self, mut m: u32) -> u32 {
        while m > self.mac_limit {
            m = self.macros[m].prev;
        }
        m
    }
    pub(crate) fn is_defined(&self, id: u32) -> bool {
        self.macros[self.mac_of(self.idents[id].mac)].kind != M_UNDEF
    }
    pub(crate) fn add_macro(&mut self, id: u32, kind: u8, at: u32) {
        if self.mac_limit != u32::MAX {
            self.mac_limit += 1;
            return;
        }
        let prev = self.idents[id].mac;
        let m = self.macros.add(Macro {
            prev,
            src: at,
            body: 0,
            nbody: 0,
            nparams: 0,
            kind,
            ready: kind == M_BUILTIN,
            busy: false,
            variadic: false,
            uses_args: false,
            pastes: false,
        });
        self.idents[id].mac = m;
        self.idents[id].set_fl(0);
    }
    #[inline(always)]
    fn push_ctx(&mut self, cp: u32, ce: u32, mac: u32, spent: u32) {
        self.ctxs.push(Ctx {
            cp: self.cp,
            ce: self.ce,
            mac,
            spent,
        });
        self.cp = cp;
        self.ce = ce;
    }
    /// The tokens from `start` to the top of the stack are next.
    #[inline(always)]
    pub(crate) fn read_top(&mut self, start: u32, spent: u32, mac: u32) {
        let end = self.toks.add(Tok::END);
        self.push_ctx(start, end, mac, spent);
    }
    #[inline(always)]
    fn pop_ctx(&mut self) {
        let c = self.ctxs.pop();
        self.macros[c.mac].busy = false;
        if self.collecting == 0 {
            if self.ctxs.is_empty() {
                self.toks.truncate(self.sbase);
            } else if self.ce + 1 == self.toks.n() {
                self.toks.truncate(c.spent);
            }
        }
        self.cp = c.cp;
        self.ce = c.ce;
    }
    pub(crate) fn drop_ctxs(&mut self) {
        while !self.ctxs.is_empty() {
            self.pop_ctx();
        }
    }

    /// The next token with macros replaced. For the parser, keywords have kinds of their own.
    #[inline(always)]
    pub(crate) fn pp_next<const PARSER: bool>(&mut self) -> Res<Tok> {
        loop {
            let mut t;
            if self.cp != self.ce {
                t = self.toks[self.cp].plus(self.sp);
                self.cp += 1;
                self.sp = 0;
            } else if !self.ctxs.is_empty() {
                self.pop_ctx();
                continue;
            } else if !PARSER && self.in_directive {
                t = self.lex_d();
            } else if self.refill() {
                continue;
            } else {
                t = self.lex_n();
                if t.k() == HASH {
                    if t.fl() & BOL != 0 {
                        self.directive()?;
                        continue;
                    }
                } else if t.k() == EOF && self.pop_file()? {
                    continue;
                }
            }
            if t.fl() & DONE == 0 && (t.k() == IDENT || t.k() >= KW0) {
                let d = &self.idents[t.v()];
                let (m, kind) = (d.mac, d.kind());
                if m != 0 && t.fl() & NOEXP == 0 {
                    t = self.expand_tok(t, m)?;
                    if t.k() == 255 {
                        continue;
                    }
                }
                if PARSER && t.k() == IDENT {
                    t = t.with_k(kind);
                }
            } else if PARSER && t.k() == PACK {
                self.pack = t.v() as u8;
                continue;
            }
            return Ok(t);
        }
    }
    #[inline(never)]
    pub(crate) fn next_x(&mut self) -> Res<Tok> {
        self.pp_next::<false>()
    }
    #[inline(always)]
    fn raw(&mut self) -> Res<Tok> {
        loop {
            if self.cp != self.ce {
                self.cp += 1;
                return Ok(self.toks[self.cp - 1]);
            }
            if !self.ctxs.is_empty() {
                self.pop_ctx();
                continue;
            }
            if self.in_directive {
                return Ok(self.lex_d());
            }
            if self.refill() {
                continue;
            }
            let t = self.lex_n();
            if t.k() == HASH && t.has(BOL) {
                let arguments = self.toks.n();
                self.directive()?;
                self.toks.truncate(arguments);
                continue;
            }
            return Ok(t);
        }
    }
    #[inline(never)]
    fn raw_x(&mut self) -> Res<Tok> {
        self.raw()
    }
    fn eat_lparen(&mut self) -> bool {
        loop {
            if self.cp != self.ce {
                if self.toks[self.cp].k() != LP {
                    return false;
                }
                self.cp += 1;
                return true;
            }
            if self.ctxs.is_empty() {
                break;
            }
            self.pop_ctx();
        }
        let p = self.p;
        if self.g.text[p] == b'(' {
            self.p = p + 1;
            return true;
        }
        let t = if self.in_directive {
            self.lex_d()
        } else {
            self.lex_n()
        };
        if t.k() != LP {
            self.p = p;
        }
        t.k() == LP
    }
    #[inline(never)]
    pub(crate) fn lex_n(&mut self) -> Tok {
        self.lex::<false>()
    }

    /// The body of a macro becomes tokens when the macro is first used.
    #[inline(never)]
    fn prepare(&mut self, m: u32) -> Res {
        let saved = self.p;
        self.p = self.macros[m].src as usize;
        let mut params = Vec::new();
        let mut variadic = false;
        let is_fn = self.macros[m].kind == M_FN;
        if is_fn {
            self.lex_d();
            loop {
                let mut t = self.lex_d();
                if t.k() == RP && params.is_empty() {
                    break;
                }
                if params.len() == u16::MAX as usize {
                    return self.err_at(At::Macro, "too many macro parameters");
                }
                if t.k() == ELLIPSIS {
                    variadic = true;
                    params.push(self.id_va_args);
                } else if t.k() == IDENT && !params.contains(&t.v()) {
                    params.push(t.v());
                } else {
                    return self.err_at(At::Macro, "bad macro parameter");
                }
                t = self.lex_d();
                if t.k() == ELLIPSIS && !variadic {
                    variadic = true;
                    t = self.lex_d();
                }
                if t.k() == RP {
                    break;
                } else if t.k() != COMMA || variadic {
                    return self.err_at(At::Macro, "bad macro parameter");
                }
            }
        }
        let start = self.macro_toks.n();
        let (mut uses, mut pastes) = (false, false);
        loop {
            let mut t = self.lex_d();
            if t.k() == EOL {
                break;
            }
            let last = self.macro_toks.all_mut()[start as usize..].last_mut();
            let is_first = last.is_none();
            if t.k() == HASHHASH {
                t = t.with_k(PASTE);
                pastes = true;
                if let Some(last) = last {
                    *last = last.plus(RAWARG);
                }
            } else if is_fn && t.k() == IDENT {
                if let Some(i) = params.iter().position(|&x| x == t.v()) {
                    t = t.with_k(PARAM).with_aux(i as u16);
                    uses = true;
                    if let Some(last) = last {
                        if last.k() == HASH {
                            *last = last.with_k(STRINGIZE).with_aux(i as u16);
                            continue;
                        }
                        if last.k() == PASTE {
                            t = t.plus(RAWARG);
                        }
                    }
                } else if variadic && self.idents[t.v()].special == S_VA_OPT {
                    t = t.with_k(VAOPT).with_aux(0);
                    uses = true;
                    if let Some(last) = last.filter(|it| it.k() == HASH) {
                        *last = last.with_k(VAOPT).with_aux(STRINGIZE as u16);
                        continue;
                    }
                }
            }
            if is_first {
                t = t.with_fl(t.fl() & !SPACE);
            }
            if t.k() != IDENT {
                t = t.plus(DONE);
            }
            self.macro_toks.push(t);
        }
        let body = &self.macro_toks.all()[start as usize..];
        if (body.first().into_iter().chain(body.last())).any(|it| it.k() == PASTE) {
            return self.err_at(At::Macro, "this macro starts or ends with ##");
        } else if is_fn && !self.asm.is_file_of_assembly && body.iter().any(|it| it.k() == HASH) {
            return self.err_at(At::Macro, "no parameter follows the # in this macro");
        }
        let d = &mut self.macros[m];
        d.body = start;
        d.nbody = self.macro_toks.n() - start;
        d.nparams = params.len() as u16;
        d.variadic = variadic;
        d.uses_args = uses;
        d.pastes = pastes;
        d.ready = true;
        self.p = saved;
        Ok(())
    }

    #[inline(never)]
    fn expand_tok(&mut self, mut t: Tok, m: u32) -> Res<Tok> {
        if self.expand(&mut t, m)? {
            return Ok(Tok::new(255, 0, 0));
        }
        Ok(t)
    }
    /// True: the macro has been replaced, read on. False: `t` is the next token.
    #[inline(always)]
    fn expand(&mut self, t: &mut Tok, m: u32) -> Res<bool> {
        let m = self.mac_of(m);
        let d = self.macros[m];
        if self.ctxs.is_empty() {
            self.macro_at = self.place_of(*t);
        }
        if d.busy {
            *t = t.plus(NOEXP);
            return Ok(false);
        }
        match d.kind {
            M_UNDEF => return Ok(false),
            M_BUILTIN => {
                let mut copy = *t;
                let r = self.expand_builtin(&mut copy)?;
                *t = copy;
                return Ok(r);
            }
            M_FN if !self.eat_lparen() => {
                *t = t.with_aux(self.macro_at as u16);
                return Ok(false);
            }
            _ => {}
        }
        self.count_expansion()?;
        if !d.ready {
            self.prepare(m)?;
        }
        let d = self.macros[m];
        if d.kind == M_FN {
            if d.uses_args {
                self.expand_fn(m, t.fl() & SPACE)?;
                return Ok(true);
            }
            self.idents[t.v()].stop_batch();
            self.skip_args(d.nparams != 0)?;
        }
        let start = self.toks.n();
        if d.pastes {
            self.substitute(d.body, d.body + d.nbody, &mut [], false)?;
        } else if d.nbody == 0 {
            return Ok(true);
        } else if d.nbody == 1 && self.macro_toks[d.body].k() != IDENT {
            let only = self.macro_toks[d.body].with_aux(t.aux());
            *t = only.with_fl(t.fl() & SPACE | DONE);
            return Ok(false);
        } else {
            self.toks
                .extend(self.macro_toks.slice(d.body, d.body + d.nbody));
        }
        self.read_top(start, start, m);
        self.macros[m].busy = true;
        self.sp = t.fl() & SPACE;
        Ok(true)
    }
    /// Assembly is read by the line, like a directive.
    #[cold]
    fn goes_on_in_next_line(&mut self) -> bool {
        let goes_on = self.asm.is_file_of_assembly && self.g.text[self.p] == b'\n';
        self.p += goes_on as usize;
        goes_on
    }
    fn skip_args(&mut self, takes_some: bool) -> Res {
        let mut depth = 1;
        while !self.ctxs.is_empty() || self.in_directive || self.cp != self.ce || !takes_some {
            if self.cp == self.ce && !self.ctxs.is_empty() {
                self.pop_ctx();
                continue;
            }
            let t = self.raw_x()?;
            match t.k() {
                RP => {
                    depth -= 1;
                    if depth == 0 {
                        if self.ctxs.is_empty() {
                            self.macro_at = self.place_of(t);
                        }
                        return Ok(());
                    }
                }
                EOL if self.goes_on_in_next_line() => {}
                EOL | ENDARG | EOF => return self.err_at(At::Macro, "unterminated macro call"),
                _ if !takes_some => return self.err_at(At::Macro, "too many macro arguments"),
                k => depth += (k == LP) as i32,
            }
        }
        loop {
            self.p = skip_nested(&self.g.text, self.p, b'(', b')', &mut depth);
            if depth == 0 {
                self.macro_at = self.p - 1;
                return Ok(());
            }
            if self.g.text[self.p] == 0 {
                return self.err_at(At::Macro, "unterminated macro call");
            }
            self.directive()?;
        }
    }
    fn expand_fn(&mut self, m: u32, space: u8) -> Res {
        self.check_depth()?;
        let d = self.macros[m];
        let np = d.nparams as usize;
        let mut small = [Arg {
            start: 0,
            end: 0,
            xstart: 0,
            xend: 0,
            state: 0,
        }; 8];
        let mut large;
        let args: &mut [Arg] = if np <= 8 {
            &mut small[..np]
        } else {
            large = vec![small[0]; np];
            &mut large
        };
        self.collecting += 1;
        self.sp = 0;
        let (mut depth, mut i) = (0, 0usize);
        args[0].start = self.toks.n();
        loop {
            let mut t = self.raw()?;
            match t.k() {
                k if t.fl() & DONE == 0 && (k == IDENT || k >= KW0) => {
                    let (mm, kind) = (self.idents[t.v()].mac, self.idents[t.v()].kind());
                    if mm == 0 {
                        if self.in_directive {
                            self.toks.push(t);
                            continue;
                        }
                        t = t.with_k(kind);
                    } else {
                        if t.fl() & NOEXP == 0 {
                            if self.macros[self.mac_of(mm)].busy {
                                t = t.plus(NOEXP);
                            } else {
                                args[i].state = 1;
                            }
                        }
                        self.toks.push(t);
                        continue;
                    }
                }
                LP => depth += 1,
                RP => {
                    if depth == 0 {
                        if self.ctxs.is_empty() {
                            self.macro_at = self.place_of(t);
                        }
                        break;
                    }
                    depth -= 1;
                }
                COMMA if depth == 0 && !(d.variadic && i + 1 == np) => {
                    args[i].end = self.toks.n();
                    self.toks.push(Tok::new(ENDARG, 0, 0));
                    i += 1;
                    if i >= np {
                        return self.err_at(At::Macro, "too many macro arguments");
                    }
                    args[i].start = self.toks.n();
                    continue;
                }
                EOL if self.goes_on_in_next_line() => continue,
                EOF | EOL | ENDARG => return self.err_at(At::Macro, "unterminated macro call"),
                _ => {}
            }
            self.toks.push(t.plus(DONE));
        }
        args[i].end = self.toks.n();
        self.toks.push(Tok::new(ENDARG, 0, 0));
        if i + 1 < np {
            if !(d.variadic && i + 2 == np) {
                return self.err_at(At::Macro, "too few macro arguments");
            }
            args[i + 1].start = self.toks.n();
            args[i + 1].end = self.toks.n();
        }
        let mark = self.xout.n();
        let (body, end) = (d.body, d.body + d.nbody);
        for p in body..end {
            let b = self.macro_toks[p];
            if b.k() == PARAM && b.fl() & RAWARG == 0 && args[b.aux() as usize].state == 1 {
                let a = &mut args[b.aux() as usize];
                self.push_ctx(a.start, a.end + 1, 0, 0);
                a.xstart = self.xout.n();
                loop {
                    let t = self.next_x()?;
                    if t.k() == ENDARG {
                        break;
                    }
                    if t.k() == EOF || t.k() == EOL {
                        return self.err_at(At::Macro, "unterminated macro call");
                    }
                    self.xout.push(t);
                }
                self.pop_ctx();
                a.xend = self.xout.n();
                a.state = 2;
            }
        }
        let start = self.toks.n();
        self.substitute(body, end, args, d.variadic)?;
        self.xout.truncate(mark);
        self.collecting -= 1;
        self.read_top(start, args[0].start, m);
        self.macros[m].busy = true;
        self.sp = space;
        Ok(())
    }
    #[inline(always)]
    fn substitute(&mut self, mut p: u32, end: u32, args: &mut [Arg], variadic: bool) -> Res {
        let start = self.toks.n();
        let mut paste = false;
        let (mut opt_end, mut to_stringize) = (u32::MAX, None);
        while p != end {
            let b = self.macro_toks[p];
            p += 1;
            let at = self.toks.n();
            match b.k() {
                PARAM => {
                    let a = args[b.aux() as usize];
                    let is_expanded = a.state == 2 && !b.has(RAWARG);
                    let n = if is_expanded {
                        a.xend - a.xstart
                    } else {
                        a.end - a.start
                    };
                    if paste
                        && variadic
                        && b.aux() as usize + 1 == args.len()
                        && self.toks[at - 1].k() == COMMA
                    {
                        paste = false;
                        if n == 0 {
                            self.toks.pop();
                            continue;
                        }
                    }
                    if n == 0 {
                        if b.has(RAWARG) && !paste {
                            self.toks.push(Tok::new(PLACE, b.fl() & SPACE, 0));
                        }
                        paste = false;
                        if !(p != end && self.macro_toks[p].k() == PASTE)
                            && b.has(RAWARG)
                            && self.toks.last().k() == PLACE
                        {
                            self.toks.pop();
                        }
                        continue;
                    }
                    if (at + n) as usize > MOST_TOKENS {
                        return self.err_at(At::Macro, "macro expansion is too large");
                    }
                    if is_expanded {
                        self.toks.extend(self.xout.slice(a.xstart, a.xend));
                    } else {
                        self.toks.extend_from_within(a.start, a.end);
                    }
                    let first = self.toks[at];
                    self.toks[at] = first.with_fl(first.fl() & !SPACE | b.fl() & SPACE);
                }
                PASTE => {
                    paste = at != start;
                    continue;
                }
                STRINGIZE => {
                    let a = args[b.aux() as usize];
                    let t = self.stringize(a.start, a.end, b.fl() & SPACE)?;
                    self.toks.push(t);
                }
                VAOPT => {
                    let mut depth = 0;
                    let mut q = p;
                    loop {
                        if q == end {
                            return self.err_at(At::Macro, "unterminated __VA_OPT__");
                        }
                        let k = self.macro_toks[q].k();
                        depth += (k == LP) as i32 - (k == RP) as i32;
                        if depth <= 0 {
                            break;
                        }
                        q += 1;
                    }
                    let a = args[args.len() - 1];
                    let is_empty =
                        (a.state == 2 && a.xstart == a.xend) || a.start == a.end || q == p + 1;
                    if b.aux() == STRINGIZE as u16 {
                        to_stringize = Some((at, b.fl() & SPACE));
                        (p, opt_end) = (if is_empty { q } else { p + 1 }, q);
                    } else if is_empty {
                        p = q + 1;
                        let pastes = p != end && self.macro_toks[p].k() == PASTE;
                        if pastes && !paste {
                            self.toks.push(Tok::new(PLACE, b.fl() & SPACE, 0));
                        } else if paste && !pastes && self.toks.last().k() == PLACE {
                            self.toks.pop();
                        }
                        paste = false;
                    } else {
                        p += 1;
                        opt_end = q;
                    }
                    continue;
                }
                RP if p - 1 == opt_end => {
                    if let Some((from, fl)) = to_stringize.take() {
                        let t = self.stringize(from, at, fl)?;
                        self.toks.truncate(from);
                        self.toks.push(t);
                    }
                    continue;
                }
                _ => self.toks.push(b),
            }
            if paste {
                paste = false;
                let (l, r) = (self.toks[at - 1], self.toks[at]);
                self.toks[at - 1] = if l.k() == PLACE {
                    r.with_fl(r.fl() & !SPACE | l.fl())
                } else {
                    self.paste(l, r)?
                };
                self.toks
                    .all_mut()
                    .copy_within(at as usize + 1.., at as usize);
                self.toks.pop();
            }
        }
        Ok(())
    }
    #[inline(never)]
    fn paste(&mut self, l: Tok, r: Tok) -> Res<Tok> {
        self.check_sizes()?;
        let mut buf = [0u8; 256];
        let (a, b) = (self.spell(l), self.spell(r));
        let len = a.len() + b.len();
        let at = if len <= buf.len() {
            buf[..a.len()].copy_from_slice(a);
            buf[a.len()..len].copy_from_slice(b);
            self.g.text.add(&[&buf[..len]])
        } else {
            let both = [a, b].concat();
            self.g.text.add(&[&both])
        };
        let saved = std::mem::replace(&mut self.p, at as usize);
        let t = self.lex_d();
        let end = std::mem::replace(&mut self.p, saved);
        if self.g.text[end] != 0 {
            if !self.asm.is_file_of_assembly {
                return self.err_at(At::Macro, "pasting does not give a token");
            }
            let both = self.g.text[at as usize..][..len].to_vec();
            return Ok(Tok::new(
                IDENT,
                l.fl() & SPACE | NOEXP,
                self.intern_str(&both),
            ));
        }
        Ok(t.with_fl(l.fl() & SPACE))
    }
    #[inline(never)]
    fn stringize(&mut self, start: u32, end: u32, fl: u8) -> Res<Tok> {
        self.check_sizes()?;
        let mut s = vec![b'"'];
        for &t in self.toks.slice(start, end) {
            if s.len() > MOST_BYTES_OF_TEXT / 4 {
                return self.err_at(At::Macro, "macro expansion is too large");
            }
            if t.has(SPACE) && s.len() > 1 {
                s.push(b' ');
            }
            for &c in self.spell(t) {
                if c == b'\n' {
                    // A splice, whose backslash has been doubled.
                    s.truncate(s.len() - 2);
                    continue;
                }
                if (t.k() == STR || t.k() == CHR) && (c == b'"' || c == b'\\') {
                    s.push(b'\\');
                }
                s.push(c);
            }
        }
        s.push(b'"');
        Ok(Tok::new(STR, fl, self.g.text.add(&[&s])))
    }
    fn num_tok(&mut self, n: u32, t: &mut Tok) -> bool {
        let mut buf = [0u8; 12];
        let (mut i, mut n) = (12, n);
        loop {
            i -= 1;
            buf[i] = b'0' + (n % 10) as u8;
            n /= 10;
            if n == 0 {
                break;
            }
        }
        *t = t.with_k(NUM).with_v(self.g.text.add(&[&buf[i..]]));
        false
    }
    #[inline(never)]
    fn expand_builtin(&mut self, t: &mut Tok) -> Res<bool> {
        let sp = self.idents[t.v()].special;
        Ok(match sp {
            B_LINE => {
                let line = self.line_at(self.file, self.macro_at);
                self.num_tok(line.wrapping_add_signed(self.presumed.lines_more), t)
            }
            B_COUNTER => {
                self.counter += 1;
                self.num_tok(self.counter - 1, t)
            }
            B_INCLUDE_LEVEL => self.num_tok(self.levels_left + self.frames.n(), t),
            B_FILE if self.presumed.name != 0 => {
                *t = t.with_k(STR).with_v(self.presumed.name);
                false
            }
            B_FILE | B_BASE_FILE | B_FILE_NAME => {
                let file = if sp == B_BASE_FILE {
                    self.main
                } else {
                    self.file
                };
                let (file, mut literal) = (&self.g.files[file as usize], vec![b'"']);
                let ahead = if sp == B_FILE_NAME {
                    file.dir().len()
                } else {
                    0
                };
                for &c in &file.path[ahead..] {
                    match c {
                        b'"' | b'\\' => literal.extend([b'\\', c]),
                        b'\n' => literal.extend(b"\\n"),
                        _ => literal.push(c),
                    }
                }
                *t = t.with_k(STR).with_v(self.g.text.add(&[&literal, b"\""]));
                false
            }
            // In an argument of a macro it waits for what becomes of the argument.
            B_PRAGMA if self.collecting != 0 => false,
            B_PRAGMA => {
                self.pragma_operator()?;
                true
            }
            B_HAS_INCLUDE | B_HAS_INCLUDE_NEXT => {
                if !self.eat_lparen() {
                    return Ok(false);
                }
                let (name, quoted) = self.header_name()?;
                let found = self
                    .find_include(&name, quoted, sp == B_HAS_INCLUDE_NEXT)
                    .is_some();
                self.raw_x()?;
                self.num_tok(found as u32, t)
            }
            B_HAS_EMBED => {
                if !self.eat_lparen() {
                    return Ok(false);
                }
                let state = self
                    .resource()?
                    .map_or(0, |it| 1 + it.bytes.is_empty() as u32);
                self.num_tok(state, t)
            }
            B_HAS_C_ATTRIBUTE => {
                if !self.eat_lparen() {
                    return Ok(false);
                }
                let mut names = Vec::new();
                loop {
                    match self.next_x()? {
                        it if it.k() == IDENT || it.k() >= KW0 => names.push(it.v()),
                        it if it.k() == COLON => {}
                        _ => break,
                    }
                }
                let version = match names[..] {
                    [name] => self.version_of_attribute(None, name),
                    [vendor, name] => self.version_of_attribute(Some(vendor), name),
                    _ => 0,
                };
                self.num_tok(version, t)
            }
            _ => {
                if !self.eat_lparen() {
                    return Ok(false);
                }
                let a = self.raw_x()?;
                self.skip_args(true)?;
                let yes = a.k() == IDENT
                    && match sp {
                        B_HAS_BUILTIN => self.is_builtin(a.v()),
                        B_HAS_ATTRIBUTE => self.knows_attribute(a.v()),
                        B_HAS_FEATURE | B_HAS_EXTENSION => {
                            is_feature(self.name(a.v()), self.g.options.target)
                        }
                        _ => false,
                    };
                self.num_tok(yes as u32, t)
            }
        })
    }

    pub(crate) fn unquoted(&self, string: Tok) -> Vec<u8> {
        let mut literal = self.spell(string).iter().skip_while(|&&c| c != b'"');
        let mut text = Vec::new();
        literal.next();
        while let Some(&c) = literal.next().filter(|&&c| c != b'"') {
            text.extend(if c == b'\\' { literal.next() } else { Some(&c) });
        }
        text
    }
    fn pragma_operator(&mut self) -> Res {
        let operand = if self.eat_lparen() {
            self.next_x()?
        } else {
            Tok::END
        };
        if operand.k() != STR || self.raw_x()?.k() != RP {
            return self.err_at(At::Macro, "_Pragma takes a string in parentheses");
        }
        let text = self.unquoted(operand);
        let macros = (self.macros.n(), self.pushed.len(), self.mac_limit);
        let at = self.g.text.add(&[&text]);
        let saved = std::mem::replace(&mut self.p, at as usize);
        let result = self.pragma(false);
        self.p = saved;
        result?;
        if macros != (self.macros.n(), self.pushed.len(), self.mac_limit) {
            if self.depth != 0 && !self.g.expands_bodies {
                return self.err_at(At::Macro, "unsupported: this _Pragma in a function");
            }
            self.forget_batch();
        }
        Ok(())
    }
    /// What has been read ahead may hold the name of a new macro.
    fn forget_batch(&mut self) {
        let (cp, ce) = match self.ctxs.all_mut().first_mut() {
            Some(outermost) => (&mut outermost.cp, outermost.ce),
            None => (&mut self.cp, self.ce),
        };
        let next = std::mem::replace(cp, ce);
        if next != ce {
            let t = self.toks[next];
            self.p = self.place_of(t) - t.has(SPACE) as usize;
        }
    }

    // ---- files
    fn find_include(&mut self, name: &[u8], quoted: bool, next: bool) -> Option<(u32, i32)> {
        let g = &mut self.g;
        if is_absolute(name) {
            return g.open_file(name).map(|f| (f, -1));
        }
        let mut path = Vec::with_capacity(128);
        if quoted && !next {
            // What a flag includes is looked for in the working directory.
            if self.p >= g.files[self.file as usize].start as usize {
                path.extend_from_slice(g.files[self.file as usize].dir());
            }
            path.extend_from_slice(name);
            if let Some(f) = g.open_file(&path) {
                return Some((f, -1));
            }
        }
        let first = if next { self.dir + 1 } else { 0 };
        let behind_all = g.include_dirs.len() as i32;
        let found = (first..behind_all).find_map(|i| {
            path.clear();
            path.extend_from_slice(&g.include_dirs[i as usize]);
            path.extend_from_slice(name);
            g.open_file(&path).map(|f| (f, i))
        });
        if found.is_some() || first > behind_all {
            return found;
        }
        let found = (self.find_in_frameworks(name)).or_else(|| self.find_beside_gcc(name));
        Some((found?, behind_all))
    }
    /// Those of the libraries that come with it.
    #[cold]
    fn find_beside_gcc(&mut self, name: &[u8]) -> Option<u32> {
        let (b"quadmath.h" | b"quadmath_weak.h" | b"backtrace.h" | b"backtrace-supported.h") = name
        else {
            return None;
        };
        let path = self.g.link.file_of_gcc(&[b"include/", name].concat());
        (self.g).open_file(&path.filter(|_| !self.g.options.no_system_headers)?)
    }
    /// `<A/b.h>` is `A.framework/Headers/b.h`. A framework may have others inside.
    #[cold]
    fn find_in_frameworks(&mut self, name: &[u8]) -> Option<u32> {
        let g = &mut self.g;
        let (framework, header) = name.split_at(bun_highway::index_of_char(name, b'/')?);
        let rest = [framework, b".framework/Headers", header].concat();
        let mut includers = self.frames.all().iter().rev().map(|it| it.file);
        let inside = |g: &mut Global, file: u32| {
            let outermost = g.files[file as usize].framework()?;
            g.open_file(&[outermost, b"/Frameworks/", &rest].concat())
        };
        (0..g.framework_dirs.len())
            .find_map(|i| g.open_file(&[&g.framework_dirs[i][..], &rest].concat()))
            .or_else(|| inside(g, self.file))
            .or_else(|| includers.find_map(|file| inside(g, file)))
    }
    fn header_name(&mut self) -> Res<(Vec<u8>, bool)> {
        if self.ctxs.is_empty() {
            let (s, mut p) = (&*self.g.text, self.p);
            while s[p] == b' ' || s[p] == b'\t' {
                p += 1;
            }
            if s[p] == b'<' || s[p] == b'"' {
                let close = if s[p] == b'<' { b'>' } else { b'"' };
                let mut q = p + 1;
                while s[q] != close && s[q] != b'\n' && s[q] != 0 {
                    q += 1;
                }
                if s[q] != close {
                    return self.err_at(At::Text, "unterminated name of a file");
                }
                self.p = q + 1;
                return Ok((s[p + 1..q].to_vec(), close == b'"'));
            }
        }
        let t = self.next_x()?;
        if t.k() == STR {
            let s = self.spell(t);
            return Ok((s[1..s.len().max(2) - 1].to_vec(), true));
        }
        if t.k() != LT {
            return self.err_at(At::Text, "\"file\" or <file> expected");
        }
        let mut name = Vec::new();
        loop {
            let t = self.next_x()?;
            if t.k() == GT {
                return Ok((name, false));
            } else if t.k() == EOL || t.k() == EOF {
                return self.err_at(At::Text, "unterminated name of a file");
            }
            name.extend_from_slice(self.spell(t));
        }
    }
    fn push_frame(&mut self) {
        self.frames.push(Frame {
            p: self.p,
            file: self.file,
            dir: self.dir,
            guard: self.guard,
            guard_depth: self.guard_depth,
            conds: self.conds.n(),
            presumed: std::mem::take(&mut self.presumed),
        });
    }
    pub(crate) fn enter_file(&mut self, f: u32, dir: i32) -> Res {
        self.push_frame();
        self.once.push(f | JUST_ENTERED);
        self.file = f;
        self.dir = dir;
        self.guard = 0;
        self.p = self.g.files[f as usize].start as usize - 1;
        let t = self.lex_n();
        self.at_file_start = if t.k() == HASH { self.p } else { 0 };
        self.p = if t.k() == HASH {
            self.p
        } else {
            self.g.files[f as usize].start as usize - 1
        };
        if t.k() == HASH {
            self.directive()?;
        }
        Ok(())
    }
    pub(crate) fn start_without_prelude(&mut self, f: u32) {
        (self.main, self.file) = (f, f);
        self.dir = -1;
        self.p = self.g.files[f as usize].start as usize - 1;
    }
    pub(crate) fn start_main(&mut self, f: u32) {
        self.start_without_prelude(f);
        self.frames.push(Frame {
            p: self.p,
            file: f,
            dir: -1,
            guard: 0,
            guard_depth: 0,
            conds: 0,
            presumed: Presumed::default(),
        });
        self.p = self.g.prelude as usize;
    }
    #[inline(never)]
    pub(crate) fn pop_file(&mut self) -> Res<bool> {
        if self.has_group_open() {
            return self.err_at(At::Text, "unterminated #if");
        } else if self.frames.is_empty() {
            return Ok(false);
        }
        let f = self.frames.pop();
        self.p = f.p;
        self.file = f.file;
        self.dir = f.dir;
        self.guard = f.guard;
        self.guard_depth = f.guard_depth;
        self.presumed = f.presumed;
        Ok(true)
    }
    /// In this file.
    fn has_group_open(&self) -> bool {
        self.conds.n() != self.frames.all().last().map_or(0, |it| it.conds)
    }
    /// A body that is read late may start inside of a group.
    fn require_open_group(&mut self) -> Res {
        if !self.has_group_open() && self.mac_limit == u32::MAX {
            return self.err_at(At::Text, "there is no #if ahead of this");
        }
        Ok(())
    }
    fn note_alternative(&mut self, directive: u8) -> Res {
        if *self.conds.last() & IS_BEHIND_ELSE != 0 {
            return self.err_at(At::Text, "there is an #else ahead of this");
        }
        *self.conds.last() |= (directive == D_ELSE) as u8 * IS_BEHIND_ELSE;
        if self.guard_depth + 1 == self.conds.n() {
            self.guard = 0;
        }
        Ok(())
    }
    #[cold]
    fn other_directive(&mut self, t: Tok) -> Res {
        let start_of_file = self.g.files[self.file as usize].start as usize;
        let is_allowed = match t.k() {
            IDENT => matches!(self.name(t.v()), b"sccs" | b"assert" | b"unassert"),
            NOT => self.p == start_of_file + b"#!".len(),
            k => k == EOL,
        };
        if !is_allowed && !self.asm.is_file_of_assembly {
            return self.err_at(At::Text, "unknown directive");
        }
        self.end_line();
        Ok(())
    }
    fn end_line(&mut self) {
        let mut x = false;
        self.p = skip_directive(&self.g.text, self.p, &mut x);
    }
    fn include(&mut self, directive: u8) -> Res {
        let (name, quoted) = self.header_name()?;
        self.drop_ctxs();
        self.end_line();
        self.in_directive = false;
        let Some((f, dir)) = self.find_include(&name, quoted, directive == D_INCLUDE_NEXT) else {
            let mut message = format!("could not find \"{}\"", lossy(&name));
            if name == b"napi.h" {
                message += ", which is for C++. Node-API for C is in \"node_api.h\"";
            } else if self.g.options.target != Target::HOST {
                message = format!("{message} for {}", self.g.options.target.name());
            }
            return self.err_at(At::Text, &message);
        };
        if self.frames.len() > MOST_NESTED_INCLUDES {
            return self.err_at(At::Text, "#include is nested too deeply");
        }
        let guard = self.g.files[f as usize].guard;
        let is_guarded = guard != 0 && {
            let id = self.lex_ident(guard as usize).0;
            self.is_defined(id)
        };
        let ([from, to], imports) = (self.once_hidden, directive == D_IMPORT);
        let once = [self.once.slice(0, from), self.once.slice(to, self.once.n())];
        let counts = |it: u32| imports || it & JUST_ENTERED == 0;
        let mut open = self
            .frames
            .all()
            .iter()
            .map(|it| it.file)
            .chain([self.file]);
        let is_done = is_guarded
            || (imports && open.any(|it| self.g.is_same_file(it, f)))
            || (once.into_iter().flatten())
                .any(|&it| counts(it) && self.g.is_same_file(it & !JUST_ENTERED, f));
        if imports {
            self.once.push(f);
        }
        if is_done {
            return Ok(());
        }
        let g = &mut self.g;
        if dir as usize == g.include_dirs.len()
            && let Some(framework) = g.files[f as usize].framework()
        {
            let start = bun_highway::last_index_of_char(framework, b'/').map_or(0, |i| i + 1);
            g.link.link_with(&framework[start..], None);
        }
        self.check_sizes()?;
        self.includes += 1;
        self.enter_file(f, dir)
    }

    /// Up to the parenthesis that closes, which has been opened.
    fn spelling_of_clause(&mut self) -> Res<Vec<u8>> {
        let (mut text, mut depth) = (Vec::new(), 1);
        loop {
            let t = self.raw_x()?;
            depth += (t.k() == LP) as i32 - (t.k() == RP) as i32;
            if depth == 0 {
                return Ok(text);
            } else if t.k() == EOL || t.k() == EOF {
                return self.err_at(At::Text, "')' expected");
            }
            text.extend(self.spell(t));
            text.push(b' ');
        }
    }
    /// What `#embed` and `__has_embed` name. None if there is no such file, or no such parameter.
    #[cold]
    fn resource(&mut self) -> Res<Option<Resource>> {
        let (name, quoted) = self.header_name()?;
        let (mut it, mut range, mut is_known) = (Resource::default(), [0, usize::MAX], true);
        loop {
            let mut t = self.raw_x()?;
            if t.k() != IDENT {
                break;
            }
            let mut parameter = Vec::new();
            while t.k() == IDENT || t.k() == COLON {
                let word = self.spell(t);
                let bare = (word.strip_prefix(b"__")).and_then(|it| it.strip_suffix(b"__"));
                parameter.extend(bare.unwrap_or(word));
                t = self.raw_x()?;
            }
            if t.k() != LP {
                is_known = false;
                break;
            }
            match &parameter[..] {
                b"limit" | b"gnu::offset" | b"clang::offset" => {
                    let outer = self.ptok;
                    self.ptok = self.next_x()?;
                    let number = self.pp_cond()?.v.try_into();
                    let closing = core::mem::replace(&mut self.ptok, outer);
                    let (Ok(number), RP) = (number, closing.k()) else {
                        return self.err_at(At::Text, "bad parameter of #embed");
                    };
                    range[(parameter == b"limit") as usize] = number;
                }
                b"prefix" => it.prefix = self.spelling_of_clause()?,
                b"suffix" => it.suffix = self.spelling_of_clause()?,
                b"if_empty" => it.if_empty = self.spelling_of_clause()?,
                _ => {
                    self.spelling_of_clause()?;
                    is_known = false;
                }
            }
        }
        let g = &mut self.g;
        let here = quoted.then(|| g.files[self.file as usize].dir());
        let installed = (g.include_dirs.iter()).filter(|it| !it.starts_with(OWN_HEADERS));
        let directories: Vec<&[u8]> = match is_absolute(&name) {
            true => vec![b""],
            false => here
                .into_iter()
                .chain(installed.map(|it| &it[..]))
                .collect(),
        };
        let found = directories.into_iter().find_map(|directory| {
            let path = [directory, &name].concat();
            Some((g.link.read_file(&path)?, path))
        });
        let Some((bytes, path)) = found.filter(|_| is_known) else {
            return Ok(None);
        };
        if !g.link.objects.files.iter().any(|it| it.0 == path) {
            g.link.objects.files.push((path, crate::link::hash(&bytes)));
        }
        it.bytes = bytes.into_iter().skip(range[0]).take(range[1]).collect();
        Ok(Some(it))
    }
    #[cold]
    fn embed(&mut self) -> Res {
        let resource = self.resource()?;
        self.drop_ctxs();
        self.end_line();
        self.in_directive = false;
        let Some(it) = resource else {
            return self.err_at(At::Text, "could not embed this");
        };
        self.check_sizes()?;
        if it.bytes.len() > MOST_BYTES_OF_TEXT / 8 {
            return self.err_at(At::Text, "the file is too large");
        }
        let mut text = it.if_empty;
        if !it.bytes.is_empty() {
            text = it.prefix;
            text.reserve(it.bytes.len() * 4);
            for c in it.bytes {
                let digits = [c / 100 + b'0', c / 10 % 10 + b'0', c % 10 + b'0', b','];
                text.extend(&digits[(c < 100) as usize + (c < 10) as usize..]);
            }
            text.pop();
            text.push(b' ');
            text.extend(it.suffix);
        }
        self.push_frame();
        (self.p, self.block) = (self.g.text.add(&[b"\n", &text]) as usize, 0);
        Ok(())
    }

    // ---- directives
    /// `p` is behind the `#`. Leaves it at the end of a line.
    #[inline(never)]
    pub(crate) fn directive(&mut self) -> Res {
        let first = self.p == self.at_file_start;
        let t = self.lex_d();
        if t.k() == NUM {
            self.in_directive = true;
            return self.line(t);
        }
        if t.k() != IDENT {
            return self.other_directive(t);
        }
        match self.idents[t.v()].special {
            D_DEFINE => {
                let n = self.macro_name()?;
                if self.idents[n.v()].special == S_DEFINED {
                    return self.err_at(At::Text, "defined cannot be the name of a macro");
                }
                let is_fn = self.g.text[self.p] == b'(';
                let at = self.p as u32;
                let mut unbalanced = false;
                self.p = skip_directive(&self.g.text, self.p, &mut unbalanced);
                if unbalanced && self.dir < self.g.first_system_dir && self.mac_limit == u32::MAX {
                    self.unbalanced.push(n.v());
                }
                self.add_macro(n.v(), if is_fn { M_FN } else { M_OBJ }, at);
            }
            D_UNDEF => {
                let n = self.macro_name()?;
                self.add_macro(n.v(), M_UNDEF, 0);
                self.end_line();
            }
            d @ (D_IFDEF | D_IFNDEF) => {
                let n = self.macro_name()?;
                let name_at = if first {
                    (self.p - self.name(n.v()).len()) as u32
                } else {
                    0
                };
                let yes = self.is_defined(n.v()) == (d == D_IFDEF);
                self.end_line();
                if first && d == D_IFNDEF {
                    self.guard = name_at;
                    self.guard_depth = self.conds.n();
                }
                self.conds.push(yes as u8);
                if !yes {
                    self.skip_group()?;
                }
            }
            D_IF => {
                let yes = self.eval_if()?;
                self.conds.push(yes as u8);
                if !yes {
                    self.skip_group()?;
                }
            }
            d @ (D_ELIF | D_ELSE | D_ELIFDEF | D_ELIFNDEF) => {
                self.require_open_group()?;
                if self.conds.is_empty() {
                    self.conds.push(1);
                }
                self.note_alternative(d)?;
                self.skip_group()?;
            }
            D_ENDIF => {
                self.require_open_group()?;
                self.endif();
            }
            directive @ (D_INCLUDE | D_INCLUDE_NEXT | D_IMPORT) => {
                self.in_directive = true;
                self.include(directive)?
            }
            D_EMBED => {
                self.in_directive = true;
                self.embed()?
            }
            D_ERROR => {
                let text = &self.g.text[self.p..skip_directive(&self.g.text, self.p, &mut false)];
                return self.err_at(At::Text, &format!("#error {}", lossy(text.trim_ascii())));
            }
            D_PRAGMA => self.pragma(true)?,
            D_LINE => {
                self.in_directive = true;
                let number = self.next_x()?;
                self.line(number)?;
            }
            D_WARNING | D_IDENT => self.end_line(),
            _ => self.other_directive(t)?,
        }
        Ok(())
    }
    fn line(&mut self, number: Tok) -> Res {
        let name = self.next_x()?;
        let is_digit = |it: &u8| it.is_ascii_digit() || *it == b'\'';
        let is_sound = number.k() == NUM
            && self.spell(number).iter().all(is_digit)
            && (name.k() == EOL || self.spell(name).starts_with(b"\""));
        if !is_sound && (number.k() != NUM || !self.asm.is_file_of_assembly) {
            return self.err("bad #line");
        }
        self.drop_ctxs();
        self.in_directive = false;
        self.end_line();
        if name.k() == STR {
            self.presumed.name = name.v();
        }
        let digits = self.spell(number).iter().filter(|c| c.is_ascii_digit());
        let next = digits.fold(0, |n: i32, c| {
            n.saturating_mul(10).saturating_add((c - b'0') as i32)
        });
        self.presumed.lines_more = next - self.line_at(self.file, self.p) as i32 - 1;
        Ok(())
    }
    fn endif(&mut self) {
        self.end_line();
        if self.conds.is_empty() {
            return;
        }
        self.conds.pop();
        if self.guard != 0 && self.guard_depth == self.conds.n() {
            let p = self.p;
            if self.lex_n().k() == EOF {
                self.g.files[self.file as usize].guard = self.guard;
            }
            self.p = p;
            self.guard = 0;
        }
    }
    /// Skips to the next group that is switched on, or past the #endif.
    fn skip_group(&mut self) -> Res {
        let mut depth = 0;
        loop {
            self.p = skip_to_directive(&self.g.text, self.p);
            if self.g.text[self.p] == 0 {
                return self.err_at(At::Text, "unterminated #if");
            }
            if self.g.text[self.p] == b'd' {
                continue;
            }
            let t = self.lex_d();
            if t.k() != IDENT {
                continue;
            }
            match self.idents[t.v()].special {
                D_IF | D_IFDEF | D_IFNDEF => depth += 1,
                D_ENDIF => {
                    if depth == 0 {
                        self.endif();
                        return Ok(());
                    }
                    depth -= 1;
                }
                d @ (D_ELIF | D_ELSE | D_ELIFDEF | D_ELIFNDEF) if depth == 0 => {
                    self.note_alternative(d)?;
                    if *self.conds.last() & 1 != 0 {
                        continue;
                    }
                    let yes = match d {
                        D_ELIF => self.eval_if()?,
                        D_ELSE => true,
                        _ => {
                            let n = self.macro_name()?;
                            self.is_defined(n.v()) == (d == D_ELIFDEF)
                        }
                    };
                    if yes {
                        *self.conds.last() |= 1;
                        self.end_line();
                        return Ok(());
                    }
                }
                _ => {}
            }
        }
    }
    fn number_defined_as(&mut self, id: u32) -> Option<Tok> {
        let m = self.macros[self.mac_of(self.idents[id].mac)];
        if m.kind != M_OBJ {
            return None;
        }
        let here = std::mem::replace(&mut self.p, m.src as usize);
        let value = self.lex_d();
        self.p = here;
        (value.k() == NUM).then_some(value)
    }
    fn strings_of_pragma(&mut self, is_directive: bool) -> Res<Vec<u8>> {
        let mut text = Vec::new();
        self.in_directive = is_directive;
        loop {
            let t = if is_directive {
                self.next_x()?
            } else {
                self.lex_d()
            };
            if t.k() != STR {
                break;
            }
            text.extend(self.unquoted(t));
        }
        if is_directive {
            self.drop_ctxs();
            self.in_directive = false;
        }
        Ok(text)
    }
    fn macro_name(&mut self) -> Res<Tok> {
        let t = self.lex_d();
        if t.k() != IDENT {
            return self.err_at(At::Text, "macro name expected");
        }
        Ok(t)
    }
    fn pragma(&mut self, is_directive: bool) -> Res {
        let t = self.lex_d();
        if t.k() == IDENT {
            match self.idents[t.v()].special {
                S_ONCE => self.once.push(self.file),
                sp @ (S_PUSH_MACRO | S_POP_MACRO) => {
                    self.lex_d();
                    let name = self.lex_d();
                    if name.k() != STR {
                        return self.err_at(At::Text, "string expected");
                    }
                    let id = self.lex_ident(name.v() as usize + 1).0;
                    let now = self.mac_of(self.idents[id].mac);
                    if sp == S_PUSH_MACRO {
                        self.pushed.push([id, now]);
                    } else {
                        // Always, so that a later reading counts right, which may not see the push.
                        let pushed = self.pushed.iter().rposition(|x| x[0] == id);
                        let m = self.macros[pushed.map_or(now, |i| self.pushed.remove(i)[1])];
                        self.add_macro(id, m.kind, m.src);
                    }
                }
                sp @ (S_GCC | S_CLANG) => self.pragma_for_features(sp == S_GCC, b""),
                crate::decl::AT_OPTIMIZE => self.pragma_for_features(false, b"optimize "),
                S_PACK => {
                    self.lex_d();
                    let mut t = self.lex_d();
                    let (mut n, mut set) = (self.g.options.pack, true);
                    while t.k() != RP && t.k() != EOL {
                        if t.k() == NUM {
                            n = self.parse_int(t.v()).0 as u8;
                            if n & n.wrapping_sub(1) != 0 {
                                return self.err_at(At::Text, "alignment is not a power of two");
                            }
                            set = true;
                        } else if t.k() == IDENT
                            && let Some(value) = self.number_defined_as(t.v())
                        {
                            t = value;
                            continue;
                        } else if t.k() == IDENT && self.idents[t.v()].special == S_PUSH {
                            self.packs.push((self.pack, self.pack_pushed));
                            self.pack_pushed = self.packs.n();
                            set = false;
                        } else if t.k() == IDENT && self.idents[t.v()].special == S_POP {
                            (self.pack, self.pack_pushed) = match self.pack_pushed {
                                0 => (self.g.options.pack, 0),
                                number => self.packs[number - 1],
                            };
                            set = false;
                        }
                        t = self.lex_d();
                    }
                    if set {
                        self.pack = n;
                    }
                }
                S_COMMENT => {
                    let [_, kind, _] = [(); 3].map(|()| self.lex_d());
                    if kind.k() == IDENT && self.name(kind.v()) == b"lib" {
                        let name = self.strings_of_pragma(is_directive)?;
                        let (g, file) = (&mut self.g, self.file as usize);
                        g.link.link_with(&name, Some(g.files[file].dir()));
                    }
                }
                S_DATA_SEG | S_CONST_SEG => {
                    self.section = Section::Other;
                    loop {
                        let t = self.lex_d();
                        match t.k() {
                            STR => {
                                let name = self.unquoted(t);
                                break self.section = self.g.link.section_named(&name);
                            }
                            RP | EOL => break,
                            _ => {}
                        }
                    }
                }
                _ if self.name(t.v()) == b"STDC" => self.pragma_for_features(false, b""),
                _ if matches!(self.name(t.v()), b"fenv_access" | b"float_control") => {
                    self.pragma_for_features(false, &[self.name(t.v()), b" "].concat());
                }
                _ if self.name(t.v()) == b"weak" => {
                    let [name, equals, other] = [(); 3].map(|()| self.lex_d());
                    match [name.k(), equals.k(), other.k()] {
                        [IDENT, ASSIGN, IDENT] => self.weak_aliases.push([name.v(), other.v()]),
                        [IDENT, ..] => self.weaken(name.v()),
                        _ => {}
                    }
                }
                _ if self.name(t.v()) == b"redefine_extname" => {
                    let [old, new] = [(); 2].map(|()| self.lex_d());
                    if [old.k(), new.k()] == [IDENT; 2] {
                        self.external_names.push([old.v(), new.v()]);
                        self.label_if_declared(old.v(), new.v())?;
                    }
                }
                _ if self.name(t.v()) == b"scalar_storage_order" => {
                    let order = self.lex_d();
                    if order.k() == IDENT && self.name(order.v()) == b"big" {
                        return self.err("unsupported: scalar_storage_order");
                    }
                }
                _ => {}
            }
        }
        self.end_line();
        Ok(())
    }

    fn eval_if(&mut self) -> Res<bool> {
        self.in_directive = true;
        let saved = self.ptok;
        self.ptok = self.next_x()?;
        let v = self.pp_cond()?;
        if self.ptok.k() != EOL {
            return self.err("bad #if");
        }
        self.ptok = saved;
        self.in_directive = false;
        Ok(v.v != 0)
    }
    fn pp_cond(&mut self) -> Res<PpVal> {
        let c = self.pp_binary(1)?;
        if self.ptok.k() != QUEST {
            return Ok(c);
        }
        self.ptok = self.next_x()?;
        let a = self.pp_unless(c.v == 0, Self::pp_cond)?;
        if self.ptok.k() != COLON {
            return self.err("bad #if");
        }
        self.ptok = self.next_x()?;
        let b = self.pp_unless(c.v != 0, Self::pp_cond)?;
        Ok(PpVal {
            v: if c.v != 0 { a.v } else { b.v },
            u: a.u || b.u,
        })
    }
    fn pp_unless(
        &mut self,
        is_decided: bool,
        read: impl FnOnce(&mut Self) -> Res<PpVal>,
    ) -> Res<PpVal> {
        self.conditions_decided += is_decided as u32;
        let v = read(self)?;
        self.conditions_decided -= is_decided as u32;
        Ok(v)
    }
    fn pp_binary(&mut self, min: u8) -> Res<PpVal> {
        let mut l = self.pp_unary()?;
        loop {
            let k = self.ptok.k();
            let prec = crate::expr::prec(k);
            if prec < min {
                return Ok(l);
            }
            self.ptok = self.next_x()?;
            let is_decided = (k == ANDAND && l.v == 0) || (k == OROR && l.v != 0);
            let r = self.pp_unless(is_decided, |it| it.pp_binary(prec + 1))?;
            let u = l.u || r.u;
            let (a, b) = (l.v, r.v);
            let flag = |x: bool| PpVal {
                v: x as i64,
                u: false,
            };
            l = match k {
                STAR => PpVal {
                    v: a.wrapping_mul(b),
                    u,
                },
                SLASH | PERCENT if b == 0 && self.conditions_decided == 0 => {
                    return self.err("division by zero in #if");
                }
                SLASH | PERCENT if b == 0 => PpVal { v: 0, u },
                SLASH => PpVal {
                    v: if u {
                        (a as u64 / b as u64) as i64
                    } else {
                        a.wrapping_div(b)
                    },
                    u,
                },
                PERCENT => PpVal {
                    v: if u {
                        (a as u64 % b as u64) as i64
                    } else {
                        a.wrapping_rem(b)
                    },
                    u,
                },
                PLUS => PpVal {
                    v: a.wrapping_add(b),
                    u,
                },
                MINUS => PpVal {
                    v: a.wrapping_sub(b),
                    u,
                },
                SHL => PpVal {
                    v: a.wrapping_shl(b as u32),
                    u: l.u,
                },
                SHR => PpVal {
                    v: if l.u {
                        (a as u64).wrapping_shr(b as u32) as i64
                    } else {
                        a.wrapping_shr(b as u32)
                    },
                    u: l.u,
                },
                AMP => PpVal { v: a & b, u },
                CARET => PpVal { v: a ^ b, u },
                BAR => PpVal { v: a | b, u },
                LT => flag(if u { (a as u64) < b as u64 } else { a < b }),
                GT => flag(if u { a as u64 > b as u64 } else { a > b }),
                LE => flag(if u { a as u64 <= b as u64 } else { a <= b }),
                GE => flag(if u { a as u64 >= b as u64 } else { a >= b }),
                EQ => flag(a == b),
                NE => flag(a != b),
                ANDAND => flag(a != 0 && b != 0),
                _ => flag(a != 0 || b != 0),
            };
        }
    }
    fn pp_unary(&mut self) -> Res<PpVal> {
        self.check_depth()?;
        let t = self.ptok;
        if t.k() == IDENT && self.idents[t.v()].special == S_DEFINED {
            let mut n = self.raw_x()?;
            let paren = n.k() == LP;
            if paren {
                n = self.raw_x()?;
            }
            if n.k() != IDENT && n.k() < KW0 {
                return self.err("macro name expected");
            }
            let yes = self.is_defined(n.v());
            if paren && self.raw_x()?.k() != RP {
                return self.err("')' expected");
            }
            self.ptok = self.next_x()?;
            return Ok(PpVal {
                v: yes as i64,
                u: false,
            });
        }
        self.ptok = self.next_x()?;
        match t.k() {
            NUM => {
                let (mut v, mut fl) = self.parse_int(t.v());
                if fl & 8 != 0 {
                    let at = self.without_separators(t.v());
                    (v, fl) = self.parse_int(at);
                }
                if fl & 8 != 0 {
                    return self.err("integer required");
                }
                Ok(PpVal {
                    v: v as i64,
                    u: fl & 1 != 0 || (v as i64) < 0,
                })
            }
            CHR => {
                let (v, prefix) = self.parse_char(t.v())?;
                let u = matches!(prefix, b'8' | b'u' | b'U');
                Ok(PpVal { v, u })
            }
            IDENT => Ok(PpVal {
                v: (self.name(t.v()) == b"true") as i64,
                u: false,
            }),
            LP => {
                let mut v = self.pp_cond()?;
                while self.ptok.k() == COMMA {
                    self.ptok = self.next_x()?;
                    v = self.pp_cond()?;
                }
                if self.ptok.k() != RP {
                    return self.err("bad #if");
                }
                self.ptok = self.next_x()?;
                Ok(v)
            }
            PLUS => self.pp_unary(),
            MINUS => {
                let v = self.pp_unary()?;
                Ok(PpVal {
                    v: v.v.wrapping_neg(),
                    u: v.u,
                })
            }
            TILDE => {
                let v = self.pp_unary()?;
                Ok(PpVal { v: !v.v, u: v.u })
            }
            NOT => Ok(PpVal {
                v: (self.pp_unary()?.v == 0) as i64,
                u: false,
            }),
            _ => self.err("bad #if"),
        }
    }

    /// The place of the same number.
    #[cold]
    pub(crate) fn without_separators(&mut self, at: u32) -> u32 {
        let mut text = self.spell(Tok::new(NUM, 0, at)).to_vec();
        text.retain(|&c| c != b'\'');
        self.g.text.add(&[&text])
    }
    /// Value and flags: 1 unsigned, 2 long, 4 decimal, 8 not an integer.
    #[inline]
    pub(crate) fn parse_int(&self, at: u32) -> (u64, u32) {
        let (s, mut p) = (&*self.g.text, at as usize);
        let mut v = 0u64;
        let mut fl = 0;
        if s[p] != b'0' {
            fl = 4;
            while s[p].is_ascii_digit() {
                v = v.wrapping_mul(10).wrapping_add((s[p] - b'0') as u64);
                p += 1;
            }
        } else if s[p + 1] | 32 == b'x' {
            p += 2;
            while s[p].is_ascii_hexdigit() {
                v = v << 4 | ((s[p] & 15) + 9 * (s[p] >> 6)) as u64;
                p += 1;
            }
            if p == at as usize + 2 {
                return (0, 8);
            }
        } else if s[p + 1] | 32 == b'b' && matches!(s[p + 2], b'0' | b'1') {
            p += 2;
            while s[p] == b'0' || s[p] == b'1' {
                v = v << 1 | (s[p] - b'0') as u64;
                p += 1;
            }
        } else {
            p += (s[p + 1] | 32 == b'o' && s[p + 2].is_ascii_digit()) as usize * 2;
            while (b'0'..=b'7').contains(&s[p]) {
                v = v << 3 | (s[p] - b'0') as u64;
                p += 1;
            }
        }
        loop {
            match s[p] {
                b'u' | b'U' if fl & 1 == 0 => fl |= 1,
                b'l' | b'L' if fl & 2 == 0 => fl |= 2,
                c @ (b'l' | b'L') if fl & 16 == 0 && s[p - 1] == c => fl |= 16,
                b'i' | b'I' if self.g.options.target.follows_microsoft() => {
                    return match chunk(s, p + 1) {
                        [b'6', b'4'] => (v, fl | 18),
                        [b'3', b'2'] | [b'1', b'6'] | [b'8', _] => (v, fl),
                        _ => (0, 8),
                    };
                }
                b'.' | b'e' | b'E' | b'p' | b'P' => return (0, 8),
                c if is_id(c) || (c == b'\'' && is_id(s[p + 1])) => return (0, 8),
                _ => return (v, fl),
            }
            p += 1;
        }
    }
    /// One character of a literal; `wide` decodes UTF-8. None for a line splice.
    pub(crate) fn unescape(s: &[u8], p: &mut usize, wide: bool, is_ucn: &mut bool) -> Option<u32> {
        let c = s[*p];
        *p += 1;
        if c != b'\\' {
            if wide && c >= 0xc0 {
                let n = c.leading_ones();
                let mut v = (c as u32) & (0x7fu32 >> n);
                for _ in 1..n {
                    if s[*p] & 0xc0 != 0x80 {
                        break;
                    }
                    v = v << 6 | (s[*p] & 0x3f) as u32;
                    *p += 1;
                }
                return Some(v);
            }
            return Some(c as u32);
        }
        let c = s[*p];
        *p += (c != 0) as usize;
        Some(match c {
            b'n' => 10,
            b't' => 9,
            b'r' => 13,
            b'a' => 7,
            b'b' => 8,
            b'f' => 12,
            b'v' => 11,
            b'e' | b'E' => 27,
            b'\n' => return None,
            b'0'..=b'7' => {
                let mut v = (c - b'0') as u32;
                for _ in 0..2 {
                    if !(b'0'..=b'7').contains(&s[*p]) {
                        break;
                    }
                    v = v << 3 | (s[*p] - b'0') as u32;
                    *p += 1;
                }
                v
            }
            b'o' | b'u' | b'x' if s[*p] == b'{' => {
                let digits = &s[*p + 1..];
                let digits = &digits[..digits
                    .iter()
                    .take_while(|it| it.is_ascii_hexdigit())
                    .count()];
                *p += digits.len() + 1;
                *p += (s[*p] == b'}') as usize;
                *is_ucn = c == b'u';
                let shift = if c == b'o' { 3 } else { 4 };
                (digits.iter()).fold(0, |v, &d| v << shift | ((d & 15) + 9 * (d >> 6)) as u32)
            }
            b'x' | b'u' | b'U' => {
                let (mut v, mut left) = (
                    0u32,
                    if c == b'x' {
                        99
                    } else if c == b'u' {
                        4
                    } else {
                        8
                    },
                );
                while left > 0 && s[*p].is_ascii_hexdigit() {
                    v = v << 4 | ((s[*p] & 15) + 9 * (s[*p] >> 6)) as u32;
                    *p += 1;
                    left -= 1;
                }
                let is_cut = if c == b'x' { left == 99 } else { left != 0 };
                *is_ucn = c != b'x' || is_cut;
                if is_cut { SURROGATES.start } else { v }
            }
            c => c as u32,
        })
    }
    /// Value and prefix.
    pub(crate) fn parse_char(&mut self, at: u32) -> Res<(i64, u8)> {
        let (s, mut p) = (&*self.g.text, at as usize);
        let pfx = match *chunk(s, p) {
            [b'\'', _] => 0,
            [b'u', b'8'] => b'8',
            [c, _] => c,
        };
        while s[p] != b'\'' {
            p += 1;
        }
        p += 1;
        let (mut v, mut n) = (0i32, 0);
        let char_is_unsigned = self.g.options.char_is_unsigned();
        let wchar_is_unsigned = self.g.options.target.characters_are_unsigned();
        while s[p] != b'\'' {
            if s[p] == b'\n' || s[p] == 0 {
                return self.err("unterminated character constant");
            }
            let mut is_ucn = false;
            if let Some(c) = Self::unescape(s, &mut p, pfx != 0, &mut is_ucn) {
                if is_ucn && names_no_character(c) {
                    return self.err("bad escape sequence");
                }
                v = if pfx != 0 {
                    c as i32
                } else {
                    v << 8 | (c & 255) as i32
                };
                n += 1;
            }
        }
        if n == 0 {
            return self.err("empty character constant");
        }
        Ok((
            if pfx == 0 && n == 1 && !char_is_unsigned {
                v as i8 as i64
            } else if pfx == b'U' || (pfx == b'L' && wchar_is_unsigned) {
                v as u32 as i64
            } else {
                v as i64
            },
            pfx,
        ))
    }
}
