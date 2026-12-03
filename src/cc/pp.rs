use crate::lex::*;
use crate::program::{Diagnostic, fail};
use crate::util::*;
use crate::{G, Tu};

pub(crate) const M_UNDEF: u8 = 0;
pub(crate) const M_OBJ: u8 = 1;
pub(crate) const M_FN: u8 = 2;
pub(crate) const M_BUILTIN: u8 = 3;
const RAWARG: u8 = 8;

#[derive(Copy, Clone)]
pub(crate) struct Macro {
    pub(crate) prev: u32,
    pub(crate) src: u32,
    pub(crate) body: *const Tok,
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
    cp: *const Tok,
    ce: *const Tok,
    pub(crate) mac: u32,
}
#[derive(Copy, Clone)]
pub(crate) struct Frame {
    pub(crate) p: *const u8,
    pub(crate) file: u32,
    pub(crate) dir: i32,
    pub(crate) guard: u32,
    pub(crate) guard_depth: u32,
    pub(crate) conds: u32,
}
#[derive(Copy, Clone)]
struct Arg {
    start: *const Tok,
    end: *const Tok,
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
impl File {
    pub(crate) fn text(&self) -> &[u8] {
        unsafe { std::slice::from_raw_parts(src(self.start), self.len as usize) }
    }
}

macro_rules! specials { ($($n:ident $s:literal),* $(,)?) => {
    $(pub(crate) const $n: u8 = 1 + crate::util::index_of(SPECIAL_NAMES, $s) as u8;)*
    const SPECIAL_NAMES: &[&str] = &[$($s),*];
    pub(crate) static SPECIALS: &[(&str, u8)] = &[$(($s, $n)),*];
} }
specials! {
    D_DEFINE "define", D_UNDEF "undef", D_INCLUDE "include", D_INCLUDE_NEXT "include_next", D_IF "if", D_IFDEF "ifdef", D_IFNDEF "ifndef", D_ELIF "elif", D_ELSE "else", D_ENDIF "endif",
    D_ELIFDEF "elifdef", D_ELIFNDEF "elifndef", D_LINE "line", D_ERROR "error", D_WARNING "warning", D_PRAGMA "pragma", D_IDENT "ident", S_DEFINED "defined", S_VA_ARGS "__VA_ARGS__", S_VA_OPT "__VA_OPT__",
    S_ONCE "once", S_PACK "pack", S_PUSH "push", S_POP "pop", S_PUSH_MACRO "push_macro", S_POP_MACRO "pop_macro",
    B_FILE "__FILE__", B_LINE "__LINE__", B_COUNTER "__COUNTER__", B_PRAGMA "_Pragma", B_HAS_INCLUDE "__has_include", B_HAS_INCLUDE_NEXT "__has_include_next", B_HAS_BUILTIN "__has_builtin",
    B_HAS_ATTRIBUTE "__has_attribute", B_HAS_FEATURE "__has_feature", B_HAS_EXTENSION "__has_extension", B_HAS_C_ATTRIBUTE "__has_c_attribute", B_BASE_FILE "__BASE_FILE__", B_INCLUDE_LEVEL "__INCLUDE_LEVEL__",
}

pub(crate) const OWN_HEADERS: &[u8] = b"<bun>/";
macro_rules! own { ($($name:literal),*) => { static OWN: &[(&[u8], &[u8])] = &[$(($name.as_bytes(), include_bytes!(concat!("include/", $name)))),*]; } }
own! { "float.h", "iso646.h", "limits.h", "stdalign.h", "stdarg.h", "stdatomic.h", "stdbool.h", "stddef.h", "stdnoreturn.h" }
const MOST_NESTED_INCLUDES: usize = 200;

#[derive(Copy, Clone)]
struct PpVal {
    v: i64,
    u: bool,
}

impl Tu {
    pub(crate) fn line_at(&mut self, file: u32, p: *const u8) -> u32 {
        const STEP: u32 = 2048;
        let f = &mut G().files[file as usize];
        let off = off_of(p).saturating_sub(f.start).min(f.len);
        while (f.lines.len() as u32) <= off / STEP {
            let i = f.lines.len() as u32;
            let n = if i == 0 {
                1
            } else {
                f.lines[i as usize - 1]
                    + unsafe { count_lines(src(f.start + (i - 1) * STEP), src(f.start + i * STEP)) }
            };
            f.lines.push(n);
        }
        f.lines[(off / STEP) as usize]
            + unsafe { count_lines(src(f.start + off / STEP * STEP), src(f.start + off)) }
    }
    #[cold]
    #[inline(never)]
    pub(crate) fn err(&mut self, msg: &str) -> ! {
        let at = if self.ctxs.len == 0 {
            self.place_of(self.tok)
        } else {
            self.macro_at
        };
        let line = self.line_at(self.file, at);
        let f = &G().files[self.file as usize];
        let text = f.text();
        let off = (off_of(at).saturating_sub(f.start) as usize).min(text.len());
        let start = bun_highway::last_index_of_char(&text[..off], b'\n').map_or(0, |i| i + 1);
        let end = bun_highway::index_of_char(&text[off..], b'\n').map_or(text.len(), |i| off + i);
        fail(Diagnostic {
            message: msg.into(),
            path: f.path.clone(),
            line,
            column: (off - start) as u32 + 1,
            line_text: text[start..end].to_vec(),
        })
    }
    #[inline(always)]
    pub(crate) fn mac_of(&self, mut m: u32) -> u32 {
        while m > self.mac_limit {
            m = self.macros[m].prev;
        }
        m
    }
    fn is_defined(&self, id: u32) -> bool {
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
            body: std::ptr::null(),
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
        self.idents[id].fl = 0;
    }
    #[inline(always)]
    fn scratch_push(&mut self, t: Tok) {
        if self.stop == self.scratch_end {
            self.err("macro expansion is too large");
        }
        unsafe {
            *self.stop.cast::<u64>() = t.bits();
            self.stop = self.stop.add(1);
        }
    }
    #[inline(always)]
    pub(crate) fn push_ctx(&mut self, cp: *const Tok, ce: *const Tok, mac: u32) {
        self.ctxs.push(Ctx {
            cp: self.cp,
            ce: self.ce,
            mac,
        });
        self.cp = cp;
        self.ce = ce;
    }
    #[inline(always)]
    fn pop_ctx(&mut self) {
        let c = self.ctxs.pop();
        self.macros[c.mac].busy = false;
        self.cp = c.cp;
        self.ce = c.ce;
        if self.ctxs.len == 0 && self.collecting == 0 {
            self.stop = self.sbase;
        }
    }
    pub(crate) fn drop_ctxs(&mut self) {
        while self.ctxs.len != 0 {
            self.pop_ctx();
        }
    }

    /// The next token with macros replaced. For the parser, keywords have kinds of their own.
    #[inline(always)]
    pub(crate) fn pp_next<const PARSER: bool>(&mut self) -> Tok {
        loop {
            let mut t;
            if self.cp != self.ce {
                unsafe {
                    t = *self.cp;
                    self.cp = self.cp.add(1);
                }
                t.fl |= self.sp;
                self.sp = 0;
            } else if self.ctxs.len != 0 {
                self.pop_ctx();
                continue;
            } else if !PARSER && self.in_directive {
                t = self.lex_d();
            } else if self.refill() {
                continue;
            } else {
                t = self.lex_n();
                if t.k == HASH {
                    if t.fl & BOL != 0 {
                        self.directive();
                        continue;
                    }
                } else if t.k == EOF && self.pop_file() {
                    continue;
                }
            }
            if t.fl & DONE == 0 && (t.k == IDENT || t.k >= KW0) {
                let d = &self.idents[t.v];
                let (m, kind) = (d.mac, d.kind);
                if m != 0 && t.fl & NOEXP == 0 {
                    t = self.expand_tok(t, m);
                    if t.k == 255 {
                        continue;
                    }
                }
                if PARSER && t.k == IDENT {
                    t.k = kind;
                }
            }
            return t;
        }
    }
    #[inline(never)]
    pub(crate) fn next_x(&mut self) -> Tok {
        self.pp_next::<false>()
    }
    #[inline(always)]
    fn raw(&mut self) -> Tok {
        loop {
            if self.cp != self.ce {
                unsafe {
                    let t = *self.cp;
                    self.cp = self.cp.add(1);
                    return t;
                }
            }
            if self.ctxs.len != 0 {
                self.pop_ctx();
                continue;
            }
            if self.in_directive {
                return self.lex_d();
            }
            if self.refill() {
                continue;
            }
            let t = self.lex_n();
            if t.k == HASH && t.fl & BOL != 0 {
                self.directive();
                continue;
            }
            return t;
        }
    }
    #[inline(never)]
    fn raw_x(&mut self) -> Tok {
        self.raw()
    }
    fn eat_lparen(&mut self) -> bool {
        loop {
            if self.cp != self.ce {
                if unsafe { (*self.cp).k } != LP {
                    return false;
                }
                self.cp = unsafe { self.cp.add(1) };
                return true;
            }
            if self.ctxs.len == 0 {
                break;
            }
            self.pop_ctx();
        }
        let p = self.p;
        if unsafe { *p } == b'(' {
            self.p = unsafe { p.add(1) };
            return true;
        }
        let t = if self.in_directive {
            self.lex_d()
        } else {
            self.lex_n()
        };
        if t.k != LP {
            self.p = p;
        }
        t.k == LP
    }
    #[inline(never)]
    pub(crate) fn lex_n(&mut self) -> Tok {
        self.lex::<false>()
    }

    /// The body of a macro becomes tokens when the macro is first used.
    #[inline(never)]
    fn prepare(&mut self, m: u32) {
        let saved = self.p;
        self.p = src(self.macros[m].src);
        let mut params = [0u32; 128];
        let mut n = 0usize;
        let mut variadic = false;
        let is_fn = self.macros[m].kind == M_FN;
        if is_fn {
            self.lex_d();
            loop {
                let mut t = self.lex_d();
                if t.k == RP {
                    break;
                }
                if n == params.len() {
                    self.err("too many macro parameters");
                }
                if t.k == ELLIPSIS {
                    variadic = true;
                    params[n] = self.id_va_args;
                } else if t.k == IDENT {
                    params[n] = t.v;
                } else {
                    self.err("bad macro parameter");
                }
                n += 1;
                t = self.lex_d();
                if t.k == ELLIPSIS {
                    variadic = true;
                    t = self.lex_d();
                }
                if t.k == RP {
                    break;
                }
            }
        }
        let (start, end) = (self.mtop, G().end_of_macros());
        let (mut uses, mut pastes) = (false, false);
        unsafe {
            loop {
                let mut t = self.lex_d();
                if t.k == EOL {
                    break;
                }
                if t.k == HASHHASH {
                    t.k = PASTE;
                    pastes = true;
                    if self.mtop != start {
                        (*self.mtop.sub(1)).fl |= RAWARG;
                    }
                } else if is_fn && t.k == IDENT {
                    if let Some(i) = params[..n].iter().position(|&x| x == t.v) {
                        t.k = PARAM;
                        t.aux = i as u16;
                        uses = true;
                        if self.mtop != start {
                            let last = &mut *self.mtop.sub(1);
                            if last.k == HASH {
                                last.k = STRINGIZE;
                                last.aux = i as u16;
                                continue;
                            }
                            if last.k == PASTE {
                                t.fl |= RAWARG;
                            }
                        }
                    } else if variadic && self.idents[t.v].special == S_VA_OPT {
                        t.k = VAOPT;
                        uses = true;
                    }
                }
                if self.mtop == start {
                    t.fl &= !SPACE;
                }
                if t.k != IDENT {
                    t.fl |= DONE;
                }
                if self.mtop == end {
                    self.err("the program is too large");
                }
                *self.mtop = t;
                self.mtop = self.mtop.add(1);
            }
            let d = &mut self.macros[m];
            d.body = start;
            d.nbody = self.mtop.offset_from(start) as u32;
            d.nparams = n as u16;
            d.variadic = variadic;
            d.uses_args = uses;
            d.pastes = pastes;
            d.ready = true;
        }
        self.p = saved;
    }

    #[inline(never)]
    fn expand_tok(&mut self, mut t: Tok, m: u32) -> Tok {
        if self.expand(&mut t, m) {
            return Tok {
                k: 255,
                fl: 0,
                aux: 0,
                v: 0,
            };
        }
        t
    }
    /// True: the macro has been replaced, read on. False: `t` is the next token.
    #[inline(always)]
    fn expand(&mut self, t: &mut Tok, m: u32) -> bool {
        let m = self.mac_of(m);
        let d = self.macros[m];
        if self.ctxs.len == 0 {
            self.macro_at = self.place_of(*t);
        }
        if d.busy {
            t.fl |= NOEXP;
            return false;
        }
        match d.kind {
            M_UNDEF => return false,
            M_BUILTIN => {
                let mut copy = *t;
                let r = self.expand_builtin(&mut copy);
                *t = copy;
                return r;
            }
            M_FN if !self.eat_lparen() => return false,
            _ => {}
        }
        if !d.ready {
            self.prepare(m);
        }
        let d = self.macros[m];
        if d.kind == M_FN {
            if d.uses_args {
                self.expand_fn(m, t.fl & SPACE);
                return true;
            }
            self.idents[t.v].fl |= STOP;
            self.skip_args();
        }
        if d.pastes {
            let start = self.stop;
            self.substitute(
                d.body,
                unsafe { d.body.add(d.nbody as usize) },
                &mut [],
                false,
            );
            self.push_ctx(start, self.stop, m);
        } else if d.nbody == 0 {
            return true;
        } else if d.nbody == 1 && unsafe { (*d.body).k } != IDENT {
            let fl = t.fl & SPACE | DONE;
            *t = unsafe { *d.body };
            t.fl = fl;
            return false;
        } else {
            self.push_ctx(d.body, unsafe { d.body.add(d.nbody as usize) }, m);
        }
        self.macros[m].busy = true;
        self.sp = t.fl & SPACE;
        true
    }
    fn skip_args(&mut self) {
        let mut depth = 1;
        while self.ctxs.len != 0 || self.in_directive || self.cp != self.ce {
            if self.cp == self.ce && self.ctxs.len != 0 {
                self.pop_ctx();
                continue;
            }
            match self.raw_x().k {
                LP => depth += 1,
                RP => {
                    depth -= 1;
                    if depth == 0 {
                        return;
                    }
                }
                EOL | ENDARG | EOF => self.err("unterminated macro call"),
                _ => {}
            }
        }
        loop {
            self.p = unsafe { skip_nested(self.p, b'(', b')', &mut depth) };
            if depth == 0 {
                return;
            }
            if unsafe { *self.p.sub(1) } != b'#' {
                self.err("unterminated macro call");
            }
            self.directive();
        }
    }
    fn expand_fn(&mut self, m: u32, space: u8) {
        self.check_depth();
        let d = self.macros[m];
        let np = d.nparams as usize;
        let mut small = [Arg {
            start: std::ptr::null(),
            end: std::ptr::null(),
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
        args[0].start = self.stop;
        loop {
            let mut t = self.raw();
            match t.k {
                k if t.fl & DONE == 0 && (k == IDENT || k >= KW0) => {
                    let (mm, kind) = (self.idents[t.v].mac, self.idents[t.v].kind);
                    if mm == 0 {
                        if self.in_directive {
                            self.scratch_push(t);
                            continue;
                        }
                        t.k = kind;
                    } else {
                        if t.fl & NOEXP == 0 {
                            if self.macros[self.mac_of(mm)].busy {
                                t.fl |= NOEXP;
                            } else {
                                args[i].state = 1;
                            }
                        }
                        self.scratch_push(t);
                        continue;
                    }
                }
                LP => depth += 1,
                RP => {
                    if depth == 0 {
                        if self.ctxs.len == 0 {
                            self.macro_at = self.place_of(t);
                        }
                        break;
                    }
                    depth -= 1;
                }
                COMMA if depth == 0 && !(d.variadic && i + 1 == np) => {
                    args[i].end = self.stop;
                    self.scratch_push(Tok {
                        k: ENDARG,
                        fl: 0,
                        aux: 0,
                        v: 0,
                    });
                    i += 1;
                    if i >= np {
                        self.err("too many macro arguments");
                    }
                    args[i].start = self.stop;
                    continue;
                }
                EOF | EOL | ENDARG => self.err("unterminated macro call"),
                _ => {}
            }
            t.fl |= DONE;
            self.scratch_push(t);
        }
        args[i].end = self.stop;
        self.scratch_push(Tok {
            k: ENDARG,
            fl: 0,
            aux: 0,
            v: 0,
        });
        if i + 1 < np {
            if !(d.variadic && i + 2 == np) {
                self.err("too few macro arguments");
            }
            args[i + 1].start = self.stop;
            args[i + 1].end = self.stop;
        }
        let mark = self.xout.n();
        let (body, end) = (d.body, unsafe { d.body.add(d.nbody as usize) });
        let mut p = body;
        while p != end {
            let b = unsafe { *p };
            p = unsafe { p.add(1) };
            if b.k == PARAM && b.fl & RAWARG == 0 && args[b.aux as usize].state == 1 {
                let a = &mut args[b.aux as usize];
                self.push_ctx(a.start, unsafe { a.end.add(1) }, 0);
                a.xstart = self.xout.n();
                loop {
                    let t = self.next_x();
                    if t.k == ENDARG {
                        break;
                    }
                    self.xout.push(t);
                }
                self.pop_ctx();
                a.xend = self.xout.n();
                a.state = 2;
            }
        }
        let start = self.stop;
        self.substitute(body, end, args, d.variadic);
        self.xout.truncate(mark);
        self.collecting -= 1;
        self.push_ctx(start, self.stop, m);
        self.macros[m].busy = true;
        self.sp = space;
    }
    #[inline(always)]
    fn substitute(&mut self, mut p: *const Tok, end: *const Tok, args: &mut [Arg], variadic: bool) {
        unsafe {
            let mut paste = false;
            let mut opt_end: *const Tok = std::ptr::null();
            while p != end {
                let b = *p;
                p = p.add(1);
                let at = self.stop;
                match b.k {
                    PARAM => {
                        let a = args[b.aux as usize];
                        let (s, n) = if a.state == 2 && b.fl & RAWARG == 0 {
                            (
                                self.xout.ptr.add(a.xstart as usize).cast_const(),
                                (a.xend - a.xstart) as usize,
                            )
                        } else {
                            (a.start, a.end.offset_from(a.start) as usize)
                        };
                        if paste
                            && variadic
                            && b.aux as usize + 1 == args.len()
                            && (*at.sub(1)).k == COMMA
                        {
                            paste = false;
                            if n == 0 {
                                self.stop = at.sub(1);
                                continue;
                            }
                        }
                        if n == 0 {
                            if b.fl & RAWARG != 0 && !paste {
                                self.scratch_push(Tok {
                                    k: PLACE,
                                    fl: b.fl & SPACE,
                                    aux: 0,
                                    v: 0,
                                });
                            }
                            paste = false;
                            if !(p != end && (*p).k == PASTE)
                                && b.fl & RAWARG != 0
                                && (*self.stop.sub(1)).k == PLACE
                            {
                                self.stop = self.stop.sub(1);
                            }
                            continue;
                        }
                        for i in 0..n {
                            *at.add(i) = *s.add(i);
                        }
                        (*at).fl = (*at).fl & !SPACE | b.fl & SPACE;
                        self.stop = at.add(n);
                    }
                    PASTE => {
                        paste = true;
                        continue;
                    }
                    STRINGIZE => {
                        let a = args[b.aux as usize];
                        let t = self.stringize(a.start, a.end, b.fl & SPACE);
                        self.scratch_push(t);
                    }
                    VAOPT => {
                        let mut depth = 0;
                        let mut q = p;
                        loop {
                            depth += ((*q).k == LP) as i32 - ((*q).k == RP) as i32;
                            if depth == 0 {
                                break;
                            }
                            q = q.add(1);
                        }
                        let a = args[args.len() - 1];
                        if (a.state == 2 && a.xstart == a.xend) || a.start == a.end {
                            p = q.add(1);
                            paste = false;
                        } else {
                            p = p.add(1);
                            opt_end = q;
                        }
                        continue;
                    }
                    RP if p.sub(1) == opt_end => continue,
                    _ => self.scratch_push(b),
                }
                if paste {
                    paste = false;
                    let (l, r) = (*at.sub(1), *at);
                    *at.sub(1) = if l.k == PLACE {
                        Tok {
                            fl: r.fl & !SPACE | l.fl,
                            ..r
                        }
                    } else {
                        self.paste(l, r)
                    };
                    let n = self.stop.offset_from(at) as usize - 1;
                    std::ptr::copy(at.add(1), at, n);
                    self.stop = self.stop.sub(1);
                }
            }
        }
    }
    #[inline(never)]
    fn paste(&mut self, l: Tok, r: Tok) -> Tok {
        let mut buf = [0u8; 512];
        let (a, b) = (self.spell(l), self.spell(r));
        let at = if a.len() + b.len() <= buf.len() {
            buf[..a.len()].copy_from_slice(a);
            buf[a.len()..a.len() + b.len()].copy_from_slice(b);
            add_text(&buf[..a.len() + b.len()])
        } else {
            add_text(&[a, b].concat())
        };
        let saved = self.p;
        self.p = src(at);
        let mut t = self.lex_d();
        if unsafe { *self.p } != 0 {
            self.p = saved;
            self.err("pasting does not give a token");
        }
        self.p = saved;
        t.fl = l.fl & SPACE;
        t
    }
    #[inline(never)]
    fn stringize(&mut self, mut p: *const Tok, end: *const Tok, fl: u8) -> Tok {
        let mut s = vec![b'"'];
        while p != end {
            let t = unsafe { *p };
            p = unsafe { p.add(1) };
            if t.fl & SPACE != 0 && s.len() > 1 {
                s.push(b' ');
            }
            for &c in self.spell(t) {
                if (t.k == STR || t.k == CHR) && (c == b'"' || c == b'\\') {
                    s.push(b'\\');
                }
                s.push(c);
            }
        }
        s.push(b'"');
        Tok {
            k: STR,
            fl,
            aux: 0,
            v: add_text(&s),
        }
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
        t.k = NUM;
        t.v = add_text(&buf[i..]);
        false
    }
    #[inline(never)]
    fn expand_builtin(&mut self, t: &mut Tok) -> bool {
        let sp = self.idents[t.v].special;
        match sp {
            B_LINE => {
                let n =
                    (self.line_at(self.file, self.macro_at) as i32).wrapping_add(self.line_delta);
                self.num_tok(n as u32, t)
            }
            B_COUNTER => {
                self.counter += 1;
                self.num_tok(self.counter - 1, t)
            }
            B_INCLUDE_LEVEL => self.num_tok(self.frames.n(), t),
            B_FILE | B_BASE_FILE => {
                let s = [b"\"", &G().files[self.file as usize].path[..], b"\""].concat();
                t.k = STR;
                t.v = add_text(&s);
                false
            }
            B_PRAGMA => {
                if self.eat_lparen() {
                    self.skip_args();
                }
                true
            }
            B_HAS_INCLUDE | B_HAS_INCLUDE_NEXT => {
                if !self.eat_lparen() {
                    return false;
                }
                let (name, quoted) = self.header_name();
                let found = self
                    .find_include(&name, quoted, sp == B_HAS_INCLUDE_NEXT)
                    .is_some();
                self.raw_x();
                self.num_tok(found as u32, t)
            }
            _ => {
                if !self.eat_lparen() {
                    return false;
                }
                let a = self.raw_x();
                self.skip_args();
                let yes = a.k == IDENT
                    && match sp {
                        B_HAS_BUILTIN => self.is_builtin(a.v),
                        B_HAS_ATTRIBUTE => self.knows_attribute(a.v),
                        _ => false,
                    };
                self.num_tok(yes as u32, t)
            }
        }
    }

    // ---- files
    pub(crate) fn open_file(path: &[u8]) -> Option<u32> {
        let g = G();
        let hash = crate::link::hash(path);
        if let Some(known) = g
            .file_index
            .iter()
            .find(|known| known.0 == hash && known.2 == path)
        {
            return if known.1 == u32::MAX {
                None
            } else {
                Some(known.1)
            };
        }
        let own = path
            .strip_prefix(OWN_HEADERS)
            .map(|name| OWN.iter().find(|header| header.0 == name));
        let loaded = load_file(|sink| match own {
            None => G().host.read_file(path, sink),
            Some(None) => false,
            Some(Some(&(_, text))) => sink.append(text),
        });
        let f = loaded.map(|(start, len)| {
            g.statistics.bytes_read += len as u64;
            let file = File {
                path: path.to_vec(),
                start,
                len,
                guard: 0,
                lines: Vec::new(),
            };
            // It counts in the order of the text.
            g.options.tuning.captures_bodies |=
                bun_highway::memmem(file.text(), b"__COUNTER__").is_some();
            g.files.push(file);
            g.files.len() as u32 - 1
        });
        g.file_index
            .push((hash, f.unwrap_or(u32::MAX), path.to_vec()));
        f
    }
    fn find_include(&mut self, name: &[u8], quoted: bool, next: bool) -> Option<(u32, i32)> {
        if name.starts_with(b"/") {
            return Self::open_file(name).map(|f| (f, -1));
        }
        let mut path = Vec::with_capacity(128);
        let mut open_in = |dir: &[u8]| {
            path.clear();
            path.extend_from_slice(dir);
            path.extend_from_slice(name);
            Self::open_file(&path)
        };
        if quoted && !next {
            let cur = &G().files[self.file as usize].path;
            if let Some(f) =
                open_in(&cur[..bun_highway::last_index_of_char(cur, b'/').map_or(0, |i| i + 1)])
            {
                return Some((f, -1));
            }
        }
        let first = if next { self.dir + 1 } else { 0 };
        (first..G().include_dirs.len() as i32)
            .find_map(|i| open_in(&G().include_dirs[i as usize]).map(|f| (f, i)))
    }
    fn header_name(&mut self) -> (Vec<u8>, bool) {
        unsafe {
            if self.ctxs.len == 0 {
                let mut p = self.p;
                while *p == b' ' || *p == b'\t' {
                    p = p.add(1);
                }
                if *p == b'<' || *p == b'"' {
                    let close = if *p == b'<' { b'>' } else { b'"' };
                    let mut q = p.add(1);
                    while *q != close && *q != b'\n' && *q != 0 {
                        q = q.add(1);
                    }
                    self.p = q.add((*q == close) as usize);
                    return (
                        std::slice::from_raw_parts(p.add(1), q.offset_from(p) as usize - 1)
                            .to_vec(),
                        close == b'"',
                    );
                }
            }
        }
        let t = self.next_x();
        if t.k == STR {
            let s = self.spell(t);
            return (s[1..s.len().max(2) - 1].to_vec(), true);
        }
        let mut name = Vec::new();
        loop {
            let t = self.next_x();
            if t.k == GT || t.k == EOL || t.k == EOF {
                return (name, false);
            }
            name.extend_from_slice(self.spell(t));
        }
    }
    pub(crate) fn enter_file(&mut self, f: u32, dir: i32) {
        self.frames.push(Frame {
            p: self.p,
            file: self.file,
            dir: self.dir,
            guard: self.guard,
            guard_depth: self.guard_depth,
            conds: self.conds.n(),
        });
        self.file = f;
        self.dir = dir;
        self.guard = 0;
        self.p = src(G().files[f as usize].start - 1);
        let t = self.lex_n();
        self.at_file_start = if t.k == HASH {
            self.p
        } else {
            std::ptr::null()
        };
        self.p = if t.k == HASH {
            self.p
        } else {
            src(G().files[f as usize].start - 1)
        };
        if t.k == HASH {
            self.directive();
        }
    }
    pub(crate) fn start_main(&mut self, f: u32) {
        self.file = f;
        self.dir = -1;
        self.p = src(G().files[f as usize].start - 1);
        self.frames.push(Frame {
            p: self.p,
            file: f,
            dir: -1,
            guard: 0,
            guard_depth: 0,
            conds: 0,
        });
        self.p = src(G().prelude);
    }
    #[inline(never)]
    pub(crate) fn pop_file(&mut self) -> bool {
        if self.frames.len == 0 {
            return false;
        }
        let f = self.frames.pop();
        if self.conds.n() != f.conds {
            self.err("unterminated #if");
        }
        self.p = f.p;
        self.file = f.file;
        self.dir = f.dir;
        self.guard = f.guard;
        self.guard_depth = f.guard_depth;
        true
    }
    fn end_line(&mut self) {
        let mut x = false;
        self.p = unsafe { skip_directive(self.p, &mut x) };
    }
    fn include(&mut self, next: bool) {
        let (name, quoted) = self.header_name();
        self.drop_ctxs();
        self.end_line();
        self.in_directive = false;
        let Some((f, dir)) = self.find_include(&name, quoted, next) else {
            self.err(&format!("could not find \"{}\"", lossy(&name)))
        };
        if self.frames.len > MOST_NESTED_INCLUDES {
            self.err("#include is nested too deeply");
        }
        let guard = G().files[f as usize].guard;
        if guard != 0 {
            let id = unsafe { self.lex_ident(src(guard)).0 };
            if self.is_defined(id) {
                return;
            }
        }
        if self.once.all().contains(&f) {
            return;
        }
        self.includes += 1;
        self.enter_file(f, dir);
    }

    // ---- directives
    /// `p` is behind the `#`. Leaves it at the end of a line.
    #[inline(never)]
    pub(crate) fn directive(&mut self) {
        let first = self.p == self.at_file_start;
        let t = self.lex_d();
        if t.k != IDENT {
            return self.end_line();
        }
        match self.idents[t.v].special {
            D_DEFINE => {
                let n = self.macro_name();
                let is_fn = unsafe { *self.p } == b'(';
                let at = off_of(self.p);
                let mut unbalanced = false;
                self.p = unsafe { skip_directive(self.p, &mut unbalanced) };
                if unbalanced && self.dir < G().first_system_dir && self.mac_limit == u32::MAX {
                    self.unbalanced.push(n.v);
                }
                self.add_macro(n.v, if is_fn { M_FN } else { M_OBJ }, at);
            }
            D_UNDEF => {
                let n = self.macro_name();
                self.add_macro(n.v, M_UNDEF, 0);
                self.end_line();
            }
            d @ (D_IFDEF | D_IFNDEF) => {
                let n = self.macro_name();
                let name_at = if first {
                    off_of(self.p) - self.name(n.v).len() as u32
                } else {
                    0
                };
                let yes = self.is_defined(n.v) == (d == D_IFDEF);
                self.end_line();
                if first && d == D_IFNDEF {
                    self.guard = name_at;
                    self.guard_depth = self.conds.n();
                }
                self.conds.push(yes as u8);
                if !yes {
                    self.skip_group();
                }
            }
            D_IF => {
                let yes = self.eval_if();
                self.conds.push(yes as u8);
                if !yes {
                    self.skip_group();
                }
            }
            D_ELIF | D_ELSE | D_ELIFDEF | D_ELIFNDEF => {
                if self.conds.len == 0 {
                    // A body that is read late may start inside of a group.
                    self.conds.push(1);
                }
                if self.guard_depth + 1 == self.conds.n() {
                    self.guard = 0;
                }
                self.skip_group();
            }
            D_ENDIF => self.endif(),
            D_INCLUDE => {
                self.in_directive = true;
                self.include(false)
            }
            D_INCLUDE_NEXT => {
                self.in_directive = true;
                self.include(true)
            }
            D_ERROR => {
                let text = unsafe {
                    std::slice::from_raw_parts(
                        self.p,
                        skip_directive(self.p, &mut false).offset_from(self.p) as usize,
                    )
                };
                self.err(&format!("#error {}", lossy(text.trim_ascii())))
            }
            D_PRAGMA => self.pragma(),
            D_LINE => {
                self.in_directive = true;
                let n = self.next_x();
                self.drop_ctxs();
                self.in_directive = false;
                self.end_line();
                if n.k != NUM {
                    self.err("bad #line");
                }
                let want = self.parse_int(n.v).0 as i32 & i32::MAX;
                self.line_delta = want - self.line_at(self.file, self.p) as i32 - 1;
            }
            _ => self.end_line(),
        }
    }
    fn endif(&mut self) {
        self.end_line();
        if self.conds.len == 0 {
            return;
        }
        self.conds.pop();
        if self.guard != 0 && self.guard_depth == self.conds.n() {
            let p = self.p;
            if self.lex_n().k == EOF {
                G().files[self.file as usize].guard = self.guard;
            }
            self.p = p;
            self.guard = 0;
        }
    }
    /// Skips to the next group that is switched on, or past the #endif.
    fn skip_group(&mut self) {
        let mut depth = 0;
        loop {
            self.p = unsafe { skip_to_directive(self.p) };
            if unsafe { *self.p } == 0 {
                self.err("unterminated #if");
            }
            let t = self.lex_d();
            if t.k != IDENT {
                continue;
            }
            match self.idents[t.v].special {
                D_IF | D_IFDEF | D_IFNDEF => depth += 1,
                D_ENDIF => {
                    if depth == 0 {
                        return self.endif();
                    }
                    depth -= 1;
                }
                d @ (D_ELIF | D_ELSE | D_ELIFDEF | D_ELIFNDEF) if depth == 0 => {
                    if self.guard_depth + 1 == self.conds.n() {
                        self.guard = 0;
                    }
                    if *self.conds.last() != 0 {
                        continue;
                    }
                    let yes = match d {
                        D_ELIF => self.eval_if(),
                        D_ELSE => true,
                        _ => {
                            let n = self.macro_name();
                            self.is_defined(n.v) == (d == D_ELIFDEF)
                        }
                    };
                    if yes {
                        *self.conds.last() = 1;
                        return self.end_line();
                    }
                }
                _ => {}
            }
        }
    }
    fn macro_name(&mut self) -> Tok {
        let t = self.lex_d();
        if t.k != IDENT {
            self.err("macro name expected");
        }
        t
    }
    fn pragma(&mut self) {
        let t = self.lex_d();
        if t.k == IDENT {
            match self.idents[t.v].special {
                S_ONCE => self.once.push(self.file),
                sp @ (S_PUSH_MACRO | S_POP_MACRO) => {
                    self.lex_d();
                    let name = self.lex_d();
                    if name.k != STR {
                        self.err("string expected");
                    }
                    let id = unsafe { self.lex_ident(src(name.v + 1)).0 };
                    if sp == S_PUSH_MACRO {
                        self.pushed.push([id, self.mac_of(self.idents[id].mac)]);
                    } else if let Some(i) = self.pushed.iter().rposition(|x| x[0] == id) {
                        let m = self.macros[self.pushed.remove(i)[1]];
                        self.add_macro(id, m.kind, m.src);
                    }
                }
                S_PACK => {
                    self.lex_d();
                    let mut t = self.lex_d();
                    let (mut n, mut set) = (0, true);
                    while t.k != RP && t.k != EOL {
                        if t.k == NUM {
                            n = self.parse_int(t.v).0 as u8;
                            if n & n.wrapping_sub(1) != 0 {
                                self.err("alignment is not a power of two");
                            }
                            set = true;
                        } else if t.k == IDENT && self.idents[t.v].special == S_PUSH {
                            self.packs.push(self.pack);
                            set = false;
                        } else if t.k == IDENT && self.idents[t.v].special == S_POP {
                            self.pack = if self.packs.len != 0 {
                                self.packs.pop()
                            } else {
                                0
                            };
                            set = false;
                        }
                        t = self.lex_d();
                    }
                    if set {
                        self.pack = n;
                    }
                }
                _ => {}
            }
        }
        self.end_line();
    }

    fn eval_if(&mut self) -> bool {
        self.in_directive = true;
        let saved = self.ptok;
        self.ptok = self.next_x();
        let v = self.pp_cond();
        if self.ptok.k != EOL {
            self.err("bad #if");
        }
        self.ptok = saved;
        self.in_directive = false;
        v.v != 0
    }
    fn pp_cond(&mut self) -> PpVal {
        let c = self.pp_binary(1);
        if self.ptok.k != QUEST {
            return c;
        }
        self.ptok = self.next_x();
        let a = self.pp_cond();
        self.ptok = self.next_x();
        let b = self.pp_cond();
        PpVal {
            v: if c.v != 0 { a.v } else { b.v },
            u: a.u || b.u,
        }
    }
    fn pp_binary(&mut self, min: u8) -> PpVal {
        let mut l = self.pp_unary();
        loop {
            let k = self.ptok.k;
            let prec = crate::expr::prec(k);
            if prec < min {
                return l;
            }
            self.ptok = self.next_x();
            let r = self.pp_binary(prec + 1);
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
    fn pp_unary(&mut self) -> PpVal {
        self.check_depth();
        let t = self.ptok;
        if t.k == IDENT && self.idents[t.v].special == S_DEFINED {
            let mut n = self.raw_x();
            let paren = n.k == LP;
            if paren {
                n = self.raw_x();
            }
            if n.k != IDENT && n.k < KW0 {
                self.err("macro name expected");
            }
            let yes = self.is_defined(n.v);
            if paren {
                self.raw_x();
            }
            self.ptok = self.next_x();
            return PpVal {
                v: yes as i64,
                u: false,
            };
        }
        self.ptok = self.next_x();
        match t.k {
            NUM => {
                let (v, fl) = self.parse_int(t.v);
                PpVal {
                    v: v as i64,
                    u: fl & 1 != 0 || (v as i64) < 0,
                }
            }
            CHR => PpVal {
                v: self.parse_char(t.v).0,
                u: false,
            },
            IDENT => PpVal { v: 0, u: false },
            LP => {
                let mut v = self.pp_cond();
                while self.ptok.k == COMMA {
                    self.ptok = self.next_x();
                    v = self.pp_cond();
                }
                if self.ptok.k != RP {
                    self.err("bad #if");
                }
                self.ptok = self.next_x();
                v
            }
            PLUS => self.pp_unary(),
            MINUS => {
                let v = self.pp_unary();
                PpVal {
                    v: v.v.wrapping_neg(),
                    u: v.u,
                }
            }
            TILDE => {
                let v = self.pp_unary();
                PpVal { v: !v.v, u: v.u }
            }
            NOT => PpVal {
                v: (self.pp_unary().v == 0) as i64,
                u: false,
            },
            _ => self.err("bad #if"),
        }
    }

    /// Value and flags: 1 unsigned, 2 long, 4 decimal, 8 not an integer.
    #[inline]
    pub(crate) fn parse_int(&mut self, at: u32) -> (u64, u32) {
        unsafe {
            let mut p = src(at);
            let mut v = 0u64;
            let mut fl = 0;
            if *p != b'0' {
                fl = 4;
                while (*p).is_ascii_digit() {
                    v = v.wrapping_mul(10).wrapping_add((*p - b'0') as u64);
                    p = p.add(1);
                }
            } else if *p.add(1) | 32 == b'x' {
                p = p.add(2);
                while (*p).is_ascii_hexdigit() {
                    v = v << 4 | ((*p & 15) + 9 * (*p >> 6)) as u64;
                    p = p.add(1);
                }
            } else if *p.add(1) | 32 == b'b' {
                p = p.add(2);
                while *p == b'0' || *p == b'1' {
                    v = v << 1 | (*p - b'0') as u64;
                    p = p.add(1);
                }
            } else {
                while (*p).is_ascii_digit() {
                    v = v << 3 | (*p - b'0') as u64;
                    p = p.add(1);
                }
            }
            loop {
                match *p {
                    b'u' | b'U' => fl |= 1,
                    b'l' | b'L' => fl |= 2,
                    b'.' | b'e' | b'E' | b'p' | b'P' => return (0, 8),
                    c if is_id(c) => return (0, 8),
                    _ => return (v, fl),
                }
                p = p.add(1);
            }
        }
    }
    /// One character of a literal; `wide` decodes UTF-8. None for a line splice.
    pub(crate) unsafe fn unescape(p: &mut *const u8, wide: bool, is_ucn: &mut bool) -> Option<u32> {
        unsafe {
            let c = **p;
            *p = p.add(1);
            if c != b'\\' {
                if wide && c >= 0xc0 {
                    let n = c.leading_ones();
                    let mut v = (c as u32) & (0x7fu32 >> n);
                    for _ in 1..n {
                        if **p & 0xc0 != 0x80 {
                            break;
                        }
                        v = v << 6 | (**p & 0x3f) as u32;
                        *p = p.add(1);
                    }
                    return Some(v);
                }
                return Some(c as u32);
            }
            let c = **p;
            *p = p.add((c != 0) as usize);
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
                b'\r' => {
                    *p = p.add((**p == b'\n') as usize);
                    return None;
                }
                b'0'..=b'7' => {
                    let mut v = (c - b'0') as u32;
                    for _ in 0..2 {
                        if !(b'0'..=b'7').contains(&**p) {
                            break;
                        }
                        v = v << 3 | (**p - b'0') as u32;
                        *p = p.add(1);
                    }
                    v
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
                    while left > 0 && (**p).is_ascii_hexdigit() {
                        v = v << 4 | ((**p & 15) + 9 * (**p >> 6)) as u32;
                        *p = p.add(1);
                        left -= 1;
                    }
                    *is_ucn = c != b'x';
                    v
                }
                c => c as u32,
            })
        }
    }
    /// Value and prefix.
    pub(crate) fn parse_char(&mut self, at: u32) -> (i64, u8) {
        unsafe {
            let mut p = src(at);
            let pfx = if *p == b'\'' { 0 } else { *p };
            while *p != b'\'' {
                p = p.add(1);
            }
            p = p.add(1);
            let (mut v, mut n) = (0i32, 0);
            while *p != b'\'' {
                if *p == b'\n' || *p == 0 {
                    self.err("unterminated character constant");
                }
                if let Some(c) = Self::unescape(&mut p, pfx != 0, &mut false) {
                    v = if pfx != 0 {
                        c as i32
                    } else {
                        v << 8 | (c & 255) as i32
                    };
                    n += 1;
                }
            }
            (
                if pfx == 0 && n == 1 {
                    v as i8 as i64
                } else if pfx == b'U' {
                    v as u32 as i64
                } else {
                    v as i64
                },
                pfx,
            )
        }
    }
}
