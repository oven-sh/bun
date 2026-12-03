use crate::ir::*;
use crate::lex::*;
use crate::pp::*;
use crate::program::{G, stack_is_exhausted, workspace};
use crate::types::*;
use crate::util::*;
use crate::{builtin, decl, init, sroa, stmt};

pub(crate) const SY_TYPEDEF: u8 = 1;
pub(crate) const SY_ENUM: u8 = 2;
pub(crate) const SY_VAR: u8 = 3; // a scalar in the frame or in a register
pub(crate) const SY_AGG: u8 = 4; // anything else in the frame
pub(crate) const SY_VLA: u8 = 5;
pub(crate) const SY_GLOBAL: u8 = 6;
pub(crate) const SY_TAG: u8 = 7;
pub(crate) const SY_BUILTIN: u8 = 9;
pub(crate) const SY_TLS: u8 = 10;
pub(crate) const SF_STATIC: u8 = 1;
pub(crate) const SF_NORETURN: u8 = 2;
pub(crate) const SF_TWICE: u8 = 4;
pub(crate) const SF_ALWAYS_INLINE: u8 = 8;
pub(crate) const SF_WEAK: u8 = 16;
pub(crate) const SF_SAW_EXTERN: u8 = 32;
pub(crate) const SF_NOINLINE: u8 = 64;
pub(crate) const SF_INLINE_ONLY: u8 = 128;

#[derive(Copy, Clone)]
pub(crate) struct Sym {
    pub(crate) ident: u32,
    pub(crate) prev: u32,
    pub(crate) ty: Ty,
    pub(crate) v: u32,
    pub(crate) val: i64, // of an enumerator; the assembler name of a global
    pub(crate) kind: u8,
    pub(crate) fl: u8,
    pub(crate) depth: u16,
    pub(crate) body: u32,
}
#[derive(Copy, Clone)]
pub(crate) struct Param {
    pub(crate) ty: Ty,
    pub(crate) name: u32,
    pub(crate) var: u32,
}

pub(crate) const MOST_IDENTIFIERS: u32 = 1 << 22;

/// A translation unit.
pub(crate) struct Tu {
    pub(crate) p: *const u8,
    pub(crate) cp: *const Tok,
    pub(crate) ce: *const Tok,
    pub(crate) tok: Tok,
    pub(crate) peeked: Tok,
    pub(crate) batch: *mut u64,
    pub(crate) block: *const u8,
    pub(crate) block_solid: u64,
    pub(crate) block_goes_on: u64,
    pub(crate) id_brace: u32,
    pub(crate) macro_at: *const u8,
    pub(crate) sp: u8,
    pub(crate) in_directive: bool,
    pub(crate) pack: u8,
    pub(crate) table_mask: u32,
    pub(crate) mac_limit: u32,
    pub(crate) hide0: u32,
    pub(crate) hide_n: u32,
    pub(crate) last_table: u32,
    pub(crate) room: u32,
    pub(crate) idents: UVec<Ident>,
    pub(crate) macros: UVec<Macro>,
    pub(crate) ctxs: UVec<Ctx>,
    pub(crate) stop: *mut Tok,
    ends_seen: u32,
    pub(crate) sbase: *mut Tok,
    pub(crate) scratch_end: *mut Tok,
    pub(crate) mtop: *mut Tok,
    pub(crate) collecting: u32,
    pub(crate) xout: UVec<Tok>,
    pub(crate) ptok: Tok,
    pub(crate) frames: UVec<Frame>,
    pub(crate) conds: UVec<u8>,
    pub(crate) packs: UVec<u8>,
    pub(crate) once: UVec<u32>,
    pub(crate) unbalanced: UVec<u32>,
    pub(crate) pushed: Vec<[u32; 2]>,
    pub(crate) file: u32,
    pub(crate) dir: i32,
    pub(crate) guard: u32,
    pub(crate) guard_depth: u32,
    pub(crate) at_file_start: *const u8,
    pub(crate) line_delta: i32,
    pub(crate) counter: u32,
    pub(crate) includes: u32,
    pub(crate) id_va_args: u32,
    pub(crate) index: u32,

    pub(crate) types: UVec<Type>,
    pub(crate) members: UVec<Member>,
    pub(crate) member_names: UVec<u32>,
    pub(crate) member_stack: UVec<Member>,
    pub(crate) params: UVec<Param>,
    pub(crate) param_stack: UVec<Param>,
    pub(crate) ops: UVec<decl::DeclOp>,
    pub(crate) syms: UVec<Sym>,
    pub(crate) t_voidp: Ty,
    pub(crate) t_valist: Ty,
    pub(crate) depth: u16,
    pub(crate) tentative: UVec<u32>,

    pub(crate) ir: Ir,
    pub(crate) f: stmt::FnState,
    pub(crate) held: UVec<Stmt>,
    pub(crate) cases: UVec<[i64; 3]>,
    pub(crate) args: UVec<u32>,
    pub(crate) init_depth: u32,
    pub(crate) in_static: u32,
    pub(crate) levels: UVec<init::Level>,
    pub(crate) labels: UVec<stmt::Label>,
    pub(crate) local_labels: UVec<u32>,
    pub(crate) unwind: UVec<stmt::Unwind>,
    pub(crate) gotos: UVec<[u32; 3]>,
    pub(crate) captured: UVec<Tok>,
    pub(crate) subst: UVec<u32>,
    pub(crate) cuts: UVec<sroa::Cut>,
    pub(crate) pieces: UVec<sroa::Piece>,
    pub(crate) named: UVec<u32>,
    pub(crate) named_base: u32,
    pub(crate) user_labels: UVec<u32>,
}

impl Tu {
    pub(crate) fn new(bytes: u32) -> &'static mut Tu {
        const BYTES_PER_IDENTIFIER: u32 = 170;
        let entries = (bytes / BYTES_PER_IDENTIFIER + 6000)
            .next_power_of_two()
            .min(MOST_IDENTIFIERS / 8);
        let none = Tok {
            k: 255,
            fl: 0,
            aux: 0,
            v: 0,
        };
        let null = std::ptr::null();
        let tu = Box::into_raw(Box::new(Tu {
            p: null,
            cp: null.cast(),
            ce: null.cast(),
            tok: Tok { k: EOF, ..none },
            peeked: none,
            batch: workspace().batches(),
            block: null,
            block_solid: 0,
            block_goes_on: 0,
            id_brace: 0,
            macro_at: null,
            sp: 0,
            in_directive: false,
            pack: 0,
            table_mask: entries - 1,
            mac_limit: u32::MAX,
            hide0: 0,
            hide_n: 0,
            last_table: 0,
            room: entries / 8 * 5,
            idents: UVec::reserved(MOST_IDENTIFIERS as usize),
            macros: UVec::new(2048),
            ctxs: UVec::new(32),
            stop: workspace().scratch(),
            ends_seen: 0,
            sbase: workspace().scratch(),
            scratch_end: workspace().end_of_scratch(),
            mtop: G().mtop,
            collecting: 0,
            xout: UVec::new(256),
            ptok: none,
            frames: UVec::new(16),
            conds: UVec::new(32),
            packs: UVec::new(4),
            once: UVec::new(4),
            unbalanced: UVec::new(4),
            pushed: Vec::new(),
            file: 0,
            dir: -1,
            guard: 0,
            guard_depth: 0,
            at_file_start: null,
            line_delta: 0,
            counter: 0,
            includes: 0,
            id_va_args: 0,
            index: G().tus.len() as u32,
            types: UVec::new(1024),
            members: UVec::new(512),
            member_names: UVec::new(512),
            member_stack: UVec::new(128),
            params: UVec::new(1024),
            param_stack: UVec::new(32),
            ops: UVec::new(16),
            syms: UVec::new(1024),
            t_voidp: 0,
            t_valist: 0,
            depth: 0,
            tentative: UVec::new(16),
            ir: Ir::small(),
            f: stmt::FnState::default(),
            held: UVec::new(64),
            cases: UVec::new(64),
            args: UVec::new(64),
            init_depth: 0,
            in_static: 0,
            levels: UVec::new(16),
            labels: UVec::new(32),
            local_labels: UVec::new(4),
            unwind: UVec::new(4),
            gotos: UVec::new(4),
            captured: UVec::reserved(1 << 24),
            subst: UVec::new(64),
            cuts: UVec::new(8),
            pieces: UVec::new(16),
            named: UVec::new(32),
            named_base: 0,
            user_labels: UVec::new(8),
        }));
        G().tus.push(tu);
        let tu = unsafe { &mut *tu };
        tu.captured.len = 0;
        tu.idents[0].pre = [!0; 2];
        tu.idents[1].pre = [!0; 2];
        tu.intern_punctuators();
        if G().lazy {
            tu.idents[tu.id_brace].fl |= STOP;
        }
        tu.macros.push(Macro {
            prev: 0,
            src: 0,
            body: null.cast(),
            nbody: 0,
            nparams: 0,
            kind: M_UNDEF,
            ready: true,
            busy: false,
            variadic: false,
            uses_args: false,
            pastes: false,
        });
        tu.syms.push(Sym {
            ident: 0,
            prev: 0,
            ty: 0,
            v: 0,
            val: 0,
            kind: 0,
            fl: 0,
            depth: 0,
            body: 0,
        });
        unsafe {
            if G().known_names == 0 {
                let mut s = String::new();
                for n in KEYWORDS
                    .iter()
                    .copied()
                    .chain(ALIASES.iter().map(|a| a.0))
                    .chain(SPECIALS.iter().map(|a| a.0))
                    .chain(builtin::BUILTINS.iter().copied())
                    .chain(decl::ATTRIBUTES.iter().copied())
                    .chain(builtin::LIBC.iter().map(|a| a.0))
                {
                    s.push_str(n);
                    s.push(' ');
                }
                G().known_names = add_text(s.as_bytes());
            }
            let mut p = src(G().known_names);
            let mut next = |tu: &mut Tu| {
                let (id, q) = tu.lex_ident(p);
                p = q.add(1);
                id
            };
            for i in 0..KEYWORDS.len() {
                let id = next(tu);
                tu.idents[id].kind = KW0 + i as u8;
            }
            for a in ALIASES {
                let id = next(tu);
                tu.idents[id].kind = a.1;
            }
            for a in SPECIALS {
                let id = next(tu);
                tu.idents[id].special = a.1;
                if a.1 >= B_FILE {
                    tu.add_macro(id, M_BUILTIN, 0);
                }
                if a.1 == S_VA_ARGS {
                    tu.id_va_args = id;
                }
            }
            for i in 0..builtin::BUILTINS.len() {
                let id = next(tu);
                tu.idents[id].sym = tu.syms.add(Sym {
                    ident: id,
                    prev: 0,
                    ty: 0,
                    v: i as u32,
                    val: 0,
                    kind: SY_BUILTIN,
                    fl: 0,
                    depth: 0,
                    body: 0,
                });
            }
            for i in 0..decl::ATTRIBUTES.len() {
                let id = next(tu);
                tu.idents[id].special = decl::ATTR0 + (i / 2) as u8;
            }
            for a in builtin::LIBC {
                let id = next(tu);
                tu.idents[id].special = a.1;
            }
        }
        tu.init_types();
        tu
    }
    /// Takes over what all translation units share.
    pub(crate) fn enter(&mut self) {
        std::mem::swap(&mut self.ir, &mut G().ir);
        self.mtop = G().mtop;
        self.ends_seen = 0;
    }
    pub(crate) fn leave(&mut self) {
        std::mem::swap(&mut self.ir, &mut G().ir);
        G().mtop = self.mtop;
    }
    /// For everything that calls itself.
    #[inline(always)]
    pub(crate) fn check_depth(&mut self) {
        if stack_is_exhausted() {
            self.err("nesting is too deep");
        }
    }
    #[inline(always)]
    pub(crate) fn next(&mut self) {
        if self.cp != self.ce {
            let t = unsafe { *self.cp.cast::<u64>() };
            if t & (DONE as u64) << 8 != 0 {
                unsafe {
                    self.cp = self.cp.add(1);
                    *(&raw mut self.tok).cast::<u64>() = t;
                }
                return;
            }
        }
        self.next_slow();
    }
    #[inline(never)]
    fn next_slow(&mut self) {
        let t = self.pp_next::<true>();
        if t.k == EOF {
            self.ends_seen += 1;
            if self.ends_seen > 8 {
                self.err("unexpected end of file");
            }
        }
        unsafe { *(&raw mut self.tok).cast::<u64>() = t.bits() };
    }
    /// The current token, which stays.
    #[inline(always)]
    pub(crate) fn identifier(&mut self) -> u32 {
        if self.tok.k != IDENT {
            self.err("identifier expected");
        }
        self.tok.v
    }
    pub(crate) fn identifier_or_keyword(&mut self) -> u32 {
        if self.tok.k >= KW0 {
            self.tok.v
        } else {
            self.identifier()
        }
    }
    #[inline(always)]
    pub(crate) fn peek(&mut self) -> Tok {
        if self.cp != self.ce && unsafe { (*self.cp).fl } & DONE != 0 {
            return unsafe { *self.cp };
        }
        self.peek_slow()
    }
    #[inline(never)]
    fn peek_slow(&mut self) -> Tok {
        let t = self.tok;
        self.next_slow();
        let got = std::mem::replace(&mut self.tok, t);
        if got.fl & DONE != 0
            && self.ctxs.len == 0
            && self.cp as usize > self.batch as usize
            && unsafe { *self.cp.sub(1) } == got
        {
            self.cp = unsafe { self.cp.sub(1) };
            return got;
        }
        self.peeked = Tok {
            fl: got.fl | DONE,
            ..got
        };
        let p = &raw const self.peeked;
        self.push_ctx(p, unsafe { p.add(1) }, 0);
        got
    }
    #[inline(always)]
    pub(crate) fn eat(&mut self, k: u8) -> bool {
        if self.tok.k == k {
            self.next();
            return true;
        }
        false
    }
    #[inline(always)]
    pub(crate) fn expect(&mut self, k: u8) {
        if self.tok.k != k {
            self.expected(k);
        }
        self.next();
    }
    #[cold]
    #[inline(never)]
    fn expected(&mut self, k: u8) -> ! {
        self.err(&format!(
            "'{}' expected",
            if k < KW0 {
                SPELL[k as usize]
            } else {
                KEYWORDS[(k - KW0) as usize]
            }
        ))
    }
    /// What an identifier means here. A body that is read late does not see what was declared behind it.
    #[inline(always)]
    pub(crate) fn lookup(&self, id: u32) -> u32 {
        let mut s = self.idents[id].sym;
        while s.wrapping_sub(self.hide0) < self.hide_n {
            s = self.syms[s].prev;
        }
        s
    }
    pub(crate) fn declare(&mut self, ident: u32, kind: u8, ty: Ty, v: u32) -> u32 {
        let s = self.syms.n();
        let d = &mut self.idents[ident];
        let prev = if kind == SY_TAG {
            d.tag()
        } else {
            std::mem::replace(&mut d.sym, s)
        };
        if kind == SY_TAG {
            d.set_tag(s);
        }
        self.syms.push(Sym {
            ident,
            prev,
            ty,
            v,
            val: 0,
            kind,
            fl: 0,
            depth: self.depth,
            body: 0,
        });
        s
    }
    pub(crate) fn pop_syms(&mut self, mark: u32) {
        while self.syms.n() > mark {
            let s = self.syms.pop();
            let d = &mut self.idents[s.ident];
            match s.kind {
                SY_TAG => d.set_tag(s.prev),
                _ => d.sym = s.prev,
            }
        }
    }
}
