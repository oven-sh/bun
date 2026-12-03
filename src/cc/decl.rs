use crate::expr::*;
use crate::ir::{self, *};
use crate::lex::{self, *};
use crate::link::*;
use crate::types::*;
use crate::util::*;
use crate::*;

pub(crate) const ATTR0: u8 = 40;
macro_rules! attrs { ($($($n:ident)? $s:literal),* $(,)?) => {
    $($(const $n: u8 = ATTR0 + crate::util::index_of(ATTRIBUTES, $s) as u8 / 2;)?)*
    pub(crate) const ATTRIBUTES: &[&str] = &[$($s, concat!("__", $s, "__")),*];
} }
attrs! {
    AT_ALIGNED "aligned", AT_PACKED "packed", AT_NORETURN "noreturn", AT_ALWAYS_INLINE "always_inline", AT_NOINLINE "noinline", AT_WEAK "weak", AT_ALIAS "alias",
    AT_CONSTRUCTOR "constructor", AT_DESTRUCTOR "destructor", AT_CLEANUP "cleanup", AT_MODE "mode", AT_VECTOR_SIZE "vector_size", AT_TRANSPARENT "transparent_union",
    AT_TWICE "returns_twice", AT_GNU_INLINE "gnu_inline", "unused", AT_USED "used", "fallthrough", "format", "cold", "hot",
    "may_alias", "visibility", "deprecated", "pure", "nonnull", "warn_unused_result", AT_SSO "scalar_storage_order",
}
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

#[derive(Copy, Clone, Default)]
pub(crate) struct Attr {
    pub(crate) fl: u32,
    pub(crate) align: u32,
    pub(crate) alias: u32,
    pub(crate) cleanup: u32,
    pub(crate) asm_name: u32,
    pub(crate) mode: u8,
}
#[derive(Copy, Clone)]
pub(crate) struct Spec {
    pub(crate) ty: Ty,
    pub(crate) storage: u8,
    pub(crate) at: Attr,
}
#[derive(Copy, Clone)]
pub(crate) struct DeclOp {
    kind: u8, // pointer, array, function
    a: u32,   // qualifiers; the node with the length; the function type
    len: i64,
}

impl Tu {
    pub(crate) fn knows_attribute(&self, id: u32) -> bool {
        let s = self.idents[id].special;
        s >= ATTR0 && s < AT_SSO && s != AT_VECTOR_SIZE
    }
    #[inline(always)]
    pub(crate) fn starts_type(&self, t: Tok) -> bool {
        if t.k == IDENT {
            return self.syms[self.lookup(t.v)].kind == SY_TYPEDEF;
        }
        (KW0..=K_LAST_TYPE).contains(&t.k)
    }
    fn skip_parens(&mut self) {
        let mut depth = 0;
        loop {
            match self.tok.k {
                LP => depth += 1,
                RP => depth -= 1,
                EOF => self.err("unexpected end"),
                _ => {}
            }
            self.next();
            if depth == 0 {
                return;
            }
        }
    }
    pub(crate) fn string_ident(&mut self) -> u32 {
        let mut b = Vec::new();
        self.string_bytes(&mut b);
        b.pop();
        self.intern_str(&b)
    }
    #[inline(never)]
    pub(crate) fn attributes(&mut self, at: &mut Attr) {
        while self.tok.k == K_ATTRIBUTE {
            self.next();
            self.expect(LP);
            self.expect(LP);
            while self.tok.k != RP {
                if self.eat(lex::COMMA) {
                    continue;
                }
                let name = self.identifier_or_keyword();
                let sp = self.idents[name].special;
                self.next();
                match sp {
                    AT_ALIGNED => {
                        let mut n = 16;
                        if self.eat(LP) {
                            n = self.alignment();
                            self.expect(RP);
                        }
                        at.align = at.align.max(n);
                    }
                    AT_PACKED => at.fl |= A_PACKED,
                    AT_NORETURN => at.fl |= A_NORETURN,
                    AT_ALWAYS_INLINE => at.fl |= A_ALWAYS_INLINE,
                    AT_NOINLINE => at.fl |= A_NOINLINE,
                    AT_WEAK => at.fl |= A_WEAK,
                    AT_CONSTRUCTOR => at.fl |= A_CONSTRUCTOR,
                    AT_DESTRUCTOR => at.fl |= A_DESTRUCTOR,
                    AT_TRANSPARENT => at.fl |= A_TRANSPARENT,
                    AT_TWICE => at.fl |= A_TWICE,
                    AT_GNU_INLINE => at.fl |= A_GNU_INLINE,
                    AT_USED => at.fl |= A_USED,
                    AT_ALIAS => {
                        self.expect(LP);
                        at.alias = self.string_ident();
                        self.expect(RP);
                    }
                    AT_CLEANUP => {
                        self.expect(LP);
                        at.cleanup = self.identifier();
                        self.next();
                        self.expect(RP);
                    }
                    AT_MODE => {
                        self.expect(LP);
                        let n = self.identifier();
                        let n = self.name(n);
                        at.mode = match n.strip_prefix(b"__").unwrap_or(n) {
                            [b'Q', b'I', ..] | [b'b', b'y', ..] => 1,
                            [b'H', b'I', ..] => 2,
                            [b'S', b'I', ..] => 4,
                            [b'D', b'I', ..] | [b'w', b'o', ..] | [b'p', b'o', ..] => 8,
                            [b'T', b'I', ..] => 16,
                            _ => self.err("unsupported: mode"),
                        };
                        self.next();
                        self.expect(RP);
                    }
                    AT_VECTOR_SIZE => self.err("unsupported: vector types"),
                    AT_SSO => self.err("unsupported: scalar_storage_order"),
                    _ => {}
                }
                if self.tok.k == LP {
                    self.skip_parens();
                }
            }
            self.next();
            self.expect(RP);
        }
    }
    fn apply_mode(&mut self, ty: Ty, mode: u8) -> Ty {
        let u = self.is_unsigned(ty) as u32 * 4;
        (match mode {
            1 => T_SCHAR,
            2 => T_SHORT,
            4 => T_INT,
            8 => T_LONG,
            _ => T_I128,
        } + u)
            | ty & 3
    }
    fn aligned_type(&mut self, ty: Ty, align: u32) -> Ty {
        let t = self.clone_type(ty);
        self.tm(t).align = align;
        t
    }

    pub(crate) fn specifiers(&mut self) -> Spec {
        self.check_depth();
        let mut s = Spec {
            ty: u32::MAX,
            storage: 0,
            at: Attr::default(),
        };
        let (mut seen, mut longs, mut q, mut atomic) = (0u32, 0, 0, false);
        loop {
            let k = self.tok.k;
            match k {
                IDENT => {
                    if seen != 0 || s.ty != u32::MAX {
                        break;
                    }
                    let d = &self.syms[self.lookup(self.tok.v)];
                    if d.kind != SY_TYPEDEF {
                        break;
                    }
                    s.ty = d.ty;
                }
                K_VOID..=K_INT128 => {
                    seen |= 1 << (k - K_VOID);
                    longs += (k == K_LONG) as u32;
                }
                K_CONST => q |= Q_CONST,
                K_TYPEDEF..=K_REGISTER => s.storage = k,
                K_STRUCT | K_UNION => {
                    s.ty = self.record(k);
                    continue;
                }
                K_ENUM => {
                    s.ty = self.enumeration();
                    continue;
                }
                K_VOLATILE => q |= Q_VOL,
                K_RESTRICT | K_EXTENSION => {}
                K_INLINE => s.at.fl |= A_INLINE,
                K_NORETURN => s.at.fl |= A_NORETURN,
                K_THREAD => s.at.fl |= A_THREAD,
                K_ATTRIBUTE => {
                    self.attributes(&mut s.at);
                    continue;
                }
                K_VALIST => s.ty = self.t_valist,
                K_TYPEOF | K_TYPEOF_UNQUAL => {
                    self.next();
                    self.expect(LP);
                    s.ty = if self.starts_type(self.tok) {
                        self.type_name()
                    } else {
                        self.unevaluated(false).ty
                    };
                    if k == K_TYPEOF_UNQUAL {
                        s.ty &= !3;
                    }
                    if self.tok.k != RP {
                        self.err("')' expected");
                    }
                }
                K_AUTOTYPE => {
                    s.at.fl |= A_AUTOTYPE;
                    s.ty = T_VOID;
                }
                K_ATOMIC => {
                    atomic = true;
                    self.next();
                    if self.eat(LP) {
                        s.ty = self.type_name();
                        self.expect(RP);
                    }
                    continue;
                }
                K_ALIGNAS => {
                    self.next();
                    self.expect(LP);
                    let n = if self.starts_type(self.tok) {
                        let t = self.type_name();
                        self.t(t).align
                    } else {
                        self.alignment()
                    };
                    s.at.align = s.at.align.max(n);
                    self.expect(RP);
                    continue;
                }
                K_COMPLEX => self.err("unsupported: complex numbers"),
                K_FLOAT128 => self.err("unsupported: __float128"),
                _ => break,
            }
            self.next();
        }
        if s.ty == u32::MAX {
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
            } else if has(K_DOUBLE) {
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
                T_INT + u
            };
        }
        if atomic && self.t(s.ty).mt < AGG {
            s.ty = self.clone_type(s.ty);
            self.tm(s.ty).fl |= TF_ATOMIC;
        }
        if s.at.mode != 0 {
            s.ty = self.apply_mode(s.ty, s.at.mode);
            s.at.mode = 0;
        }
        s.ty |= q;
        s
    }
    fn lookup_tag(&self, id: u32) -> u32 {
        let mut s = self.idents[id].tag();
        while s.wrapping_sub(self.hide0) < self.hide_n {
            s = self.syms[s].prev;
        }
        s
    }
    #[inline(never)]
    fn record(&mut self, k: u8) -> Ty {
        self.next();
        let mut at = Attr::default();
        self.attributes(&mut at);
        let mut ty = 0;
        let kind = if k == K_STRUCT { KSTRUCT } else { KUNION };
        if self.tok.k == IDENT {
            let id = self.tok.v;
            self.next();
            let s = self.lookup_tag(id);
            let here = self.tok.k == LC || self.tok.k == SEMI;
            if s != 0 && (!here || self.syms[s].depth == self.depth) {
                ty = self.syms[s].ty;
            } else {
                ty = self.new_type(kind, AGG, -1, 1, 0);
                self.declare(id, SY_TAG, ty, 0);
            }
            if self.tok.k != LC {
                return ty;
            }
        }
        if ty == 0 {
            ty = self.new_type(kind, AGG, -1, 1, 0);
        }
        self.expect(LC);
        let base = self.member_stack.n();
        while self.tok.k != RC {
            if self.tok.k == K_STATIC_ASSERT {
                self.static_assert();
                continue;
            }
            if self.eat(SEMI) {
                continue;
            }
            let s = self.specifiers();
            loop {
                let (mut name, mut mat, mut mty) = (0, s.at, s.ty);
                if self.tok.k != COLON && self.tok.k != SEMI {
                    mty = self.declarator(s.ty, &mut name, &mut mat);
                }
                let (mut is_bf, mut w) = (false, 0);
                if self.eat(COLON) {
                    is_bf = true;
                    let bits = self.const_int();
                    if !(KBOOL..=KU128).contains(&self.kind(mty))
                        || !((name != 0) as i64..=self.t(mty).size * 8).contains(&bits)
                    {
                        self.err("bad bit-field");
                    }
                    w = bits as u8;
                }
                self.attributes(&mut mat);
                if mat.mode != 0 {
                    mty = self.apply_mode(mty, mat.mode);
                }
                if self.kind(mty) == KVLA {
                    self.err("unsupported: variable length member");
                }
                if name != 0 || is_bf || self.is_record(mty) {
                    self.member_stack.push(Member {
                        name,
                        ty: mty,
                        off: mat.align << 1 | mat.fl & A_PACKED,
                        bfo: 0,
                        bfw: w,
                        is_bf,
                        unit: 0,
                    });
                }
                if !self.eat(lex::COMMA) {
                    break;
                }
            }
            if self.tok.k != RC {
                self.expect(SEMI);
            }
        }
        let pack = self.pack as u64;
        self.next();
        self.attributes(&mut at);
        let (mut bit, mut size, mut align) = (0u64, 0u64, 1u64);
        let first = self.members.n();
        for &m in self.member_stack.slice(base, self.member_stack.n()) {
            let mut m = m;
            let t = *self.t(m.ty);
            let packed = (m.off | at.fl) & A_PACKED != 0;
            let asked = (m.off >> 1) as u64;
            let mut a = if packed { 1 } else { t.align as u64 }.max(asked);
            if pack != 0 {
                a = a.min(pack);
            }
            let bytes = t.size.max(0) as u64;
            if kind == KUNION {
                bit = 0;
            }
            if !m.is_bf {
                self.require_initializable_type(m.ty);
                bit = align_up(bit, a * 8);
                if bit / 8 + bytes > u32::MAX as u64 {
                    self.err("type is too large");
                }
                m.off = (bit / 8) as u32;
                bit += bytes * 8;
                align = align.max(a);
            } else {
                let w = m.bfw as u64;
                if asked != 0 {
                    bit = align_up(bit, a * 8);
                }
                if w == 0 || (!packed && pack == 0 && bit % (t.align as u64 * 8) + w > bytes * 8) {
                    bit = align_up(bit, t.align as u64 * 8);
                }
                if m.name != 0 {
                    align = align.max(a);
                }
                let unit = bytes * 8;
                if bytes > 8 {
                    self.err("unsupported: wide bit-field");
                }
                m.off = if bit % unit + w <= unit && !packed && pack == 0 {
                    bit / unit * bytes
                } else {
                    bit / 8
                } as u32;
                m.bfo = (bit - m.off as u64 * 8) as u8;
                bit += w;
            }
            size = size.max(bit.div_ceil(8));
            self.members.push(m);
            self.member_names.push(m.name);
        }
        self.member_stack.truncate(base);
        align = align.max(at.align as u64);
        let size = align_up(size, align);
        let n = self.members.n() - first;
        for i in first..first + n {
            let m = self.members[i];
            if m.is_bf && m.bfw != 0 {
                self.place_bits(i, size);
            } else if m.name == 0 && !m.is_bf {
                let t = *self.t(m.ty);
                for j in t.first..t.first + t.nall {
                    let inner = self.members[j];
                    if inner.name != 0 {
                        self.members.push(Member {
                            off: inner.off + m.off,
                            ty: inner.ty | m.ty & 3,
                            ..inner
                        });
                        self.member_names.push(inner.name);
                    }
                }
            }
        }
        self.member_names.reserve(4);
        let nall = self.members.n() - first;
        let t = self.tm(ty);
        t.size = size as i64;
        t.align = align as u32;
        t.first = first;
        t.n = n;
        t.nall = nall;
        if at.fl & A_TRANSPARENT != 0 {
            t.fl |= TF_TRANSPARENT;
        }
        ty
    }
    /// A bit-field is read in the narrowest unit that holds it and lies within the struct.
    fn place_bits(&mut self, i: u32, size: u64) {
        let mut m = self.members[i];
        let bit = m.off as u64 * 8 + m.bfo as u64;
        let w = m.bfw as u64;
        for bytes in [1u64, 2, 4, 8] {
            let natural = bit / (bytes * 8) * bytes;
            let latest = (bit / 8).min(size.saturating_sub(bytes));
            for off in [natural, latest] {
                if bit >= off * 8 && bit + w <= (off + bytes) * 8 && off + bytes <= size {
                    m.off = off as u32;
                    m.bfo = (bit - off * 8) as u8;
                    m.unit = [U8, U16, 0, I32, 0, 0, 0, I64][bytes as usize - 1];
                    self.members[i] = m;
                    return;
                }
            }
        }
        let bytes = (bit % 8 + w).div_ceil(8);
        if bytes > 8 {
            self.err("unsupported: bit-field across nine bytes");
        }
        (m.off, m.bfo, m.unit) = ((bit / 8) as u32, (bit % 8) as u8, 16 + bytes as u8);
        self.members[i] = m;
    }
    #[inline(never)]
    fn enumeration(&mut self) -> Ty {
        self.next();
        let mut at = Attr::default();
        self.attributes(&mut at);
        let mut ty = 0;
        let fresh = |s: &mut Self| {
            let t = s.new_type(KUINT, I32, 4, 4, 0);
            s.tm(t).fl = TF_UNSIGNED | TF_ENUM;
            t
        };
        if self.tok.k == IDENT {
            let id = self.tok.v;
            self.next();
            let s = self.lookup_tag(id);
            if s != 0 && (self.tok.k != LC || self.syms[s].depth == self.depth) {
                ty = self.syms[s].ty;
            } else {
                ty = fresh(self);
                self.declare(id, SY_TAG, ty, 0);
            }
            if self.tok.k != LC {
                return ty;
            }
        }
        if ty == 0 {
            ty = fresh(self);
        }
        self.expect(LC);
        let (mut v, mut lo, mut hi) = (0i64, 0i64, 0i64);
        while self.tok.k != RC {
            let id = self.identifier();
            self.next();
            self.attributes(&mut Attr::default());
            if self.eat(ASSIGN) {
                v = self.const_int();
            }
            let s = self.declare(
                id,
                SY_ENUM,
                if v as i32 as i64 == v {
                    T_INT
                } else if v as u32 as i64 == v {
                    T_UINT
                } else {
                    T_LONG
                },
                0,
            );
            self.syms[s].val = v;
            lo = lo.min(v);
            hi = hi.max(v);
            v = v.wrapping_add(1);
            if !self.eat(lex::COMMA) {
                break;
            }
        }
        self.expect(RC);
        self.attributes(&mut at);
        let fits = |bits: u32| {
            if lo < 0 {
                lo >= -(1 << (bits - 1)) && hi < 1 << (bits - 1)
            } else {
                hi < 1 << bits
            }
        };
        let like = if at.fl & A_PACKED != 0 && fits(8) {
            T_SCHAR
        } else if at.fl & A_PACKED != 0 && fits(16) {
            T_SHORT
        } else if fits(32) {
            T_INT
        } else {
            T_LONG
        } + (lo >= 0) as u32 * 4;
        let like = *self.t(like);
        let t = self.tm(ty);
        (t.kind, t.mt, t.size, t.align, t.fl) =
            (like.kind, like.mt, like.size, like.align, like.fl | TF_ENUM);
        ty
    }
    pub(crate) fn static_assert(&mut self) {
        self.next();
        self.expect(LP);
        if self.const_int() == 0 {
            self.err("static assertion failed");
        }
        if self.eat(lex::COMMA) {
            while self.eat(STR) {}
        }
        self.expect(RP);
        self.expect(SEMI);
    }
    #[inline(always)]
    fn pointer_qualifiers(&mut self, at: &mut Attr) -> u32 {
        let mut q = 0;
        loop {
            match self.tok.k {
                K_CONST => q |= Q_CONST,
                K_VOLATILE => q |= Q_VOL,
                K_RESTRICT | K_ATOMIC => {}
                K_ATTRIBUTE => {
                    self.attributes(at);
                    continue;
                }
                _ => return q,
            }
            self.next();
        }
    }
    pub(crate) fn declarator(&mut self, mut ty: Ty, name: &mut u32, at: &mut Attr) -> Ty {
        while self.tok.k == STAR {
            self.next();
            ty = self.ptr_to(ty) | self.pointer_qualifiers(at);
        }
        if self.tok.k == IDENT {
            *name = self.tok.v;
            self.next();
            if self.tok.k != LP && self.tok.k != LB {
                return ty;
            }
        }
        let mark = self.ops.n();
        self.declarator_ops(name, at);
        while self.ops.n() > mark {
            let op = self.ops.pop();
            ty = match op.kind {
                0 => self.ptr_to(ty) | op.a,
                1 if op.a == 0 => self.array_of(ty, op.len),
                1 => {
                    let size = self.size_node(ty);
                    let bytes = self.bin(MUL, I64, op.a, size);
                    self.vla_of(ty, bytes)
                }
                _ => {
                    self.tm(op.a).base = ty;
                    op.a
                }
            };
        }
        ty
    }
    /// Pushes the derivations so that the last one applies first.
    fn declarator_ops(&mut self, name: &mut u32, at: &mut Attr) {
        self.check_depth();
        let (mut stars, mut quals) = (0, 0u64);
        self.attributes(at);
        while self.tok.k == STAR {
            self.next();
            quals = quals << 2 | self.pointer_qualifiers(at) as u64;
            stars += 1;
        }
        let mut open = false;
        if *name == 0 {
            if self.tok.k == IDENT {
                *name = self.tok.v;
                self.next();
            } else if self.tok.k == LP {
                self.next();
                self.attributes(at);
                if self.tok.k == RP || self.tok.k == ELLIPSIS || self.starts_type(self.tok) {
                    open = true;
                } else {
                    self.declarator_ops(name, at);
                    self.expect(RP);
                }
            }
        }
        loop {
            if open || self.tok.k == LP {
                if !open {
                    self.next();
                }
                open = false;
                let f = self.parameters();
                self.ops.push(DeclOp {
                    kind: 2,
                    a: f,
                    len: 0,
                });
            } else if self.tok.k == LB {
                self.next();
                while matches!(self.tok.k, K_STATIC | K_CONST | K_VOLATILE | K_RESTRICT) {
                    self.next();
                }
                let (mut a, mut len) = (0, -1);
                if self.tok.k == STAR && self.peek().k == RB {
                    self.next();
                } else if self.tok.k != RB {
                    if self.tok.k != NUM && self.tok.k != SMALL {
                        self.declare_parameters();
                    }
                    let e = self.assignment();
                    let n = self.conv(e, T_LONG);
                    if self.is_const(n) {
                        len = self.nd(n).imm();
                        if len < 0 {
                            self.err("negative array size");
                        }
                    } else if self.depth == 0 {
                        self.err("array size is not constant");
                    } else {
                        a = self.stash(n);
                    }
                }
                self.expect(RB);
                self.ops.push(DeclOp { kind: 1, a, len });
            } else {
                break;
            }
        }
        if stars > 32 {
            self.err("too many levels of pointers in one declarator");
        }
        for _ in 0..stars {
            self.ops.push(DeclOp {
                kind: 0,
                a: (quals & 3) as u32,
                len: 0,
            });
            quals >>= 2;
        }
    }
    pub(crate) fn take_from_frame(&mut self, bytes: i64) {
        self.f.bytes_of_objects = self.f.bytes_of_objects.saturating_add(bytes.max(0));
        if self.f.bytes_of_objects > 1 << 30 {
            self.err("local variables are too large");
        }
    }
    fn alignment(&mut self) -> u32 {
        let n = self.const_int();
        if !(0..=1 << 28).contains(&n) || n & (n - 1) != 0 {
            self.err("alignment is not a power of two");
        }
        n as u32
    }
    /// The length of an array may name the parameters ahead of it.
    #[cold]
    fn declare_parameters(&mut self) {
        for i in self.f.param_base..self.param_stack.n() {
            let p = self.param_stack[i];
            if p.var == 0 && p.name != 0 && self.t(p.ty).mt < AGG {
                let t = *self.t(p.ty);
                let v = self.new_var(t.mt, t.size as u32, t.align);
                self.param_stack[i].var = v;
                self.declare(p.name, SY_VAR, p.ty, v);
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
    fn parameters(&mut self) -> Ty {
        let base = self.param_stack.n();
        let outer = std::mem::replace(&mut self.f.param_base, base);
        let mark = self.syms.n();
        self.depth += 1;
        let mut fl = 0;
        if self.tok.k == RP {
            fl = TF_OLD;
        } else if self.tok.k == IDENT && !self.starts_type(self.tok) {
            fl = TF_OLD;
            loop {
                self.param_stack.push(Param {
                    ty: T_INT,
                    name: self.tok.v,
                    var: 0,
                });
                self.expect(IDENT);
                if !self.eat(lex::COMMA) {
                    break;
                }
            }
        } else {
            loop {
                if self.eat(ELLIPSIS) {
                    fl = TF_VARIADIC;
                    break;
                }
                let mut s = self.specifiers();
                let mut name = 0;
                let mut ty = self.declarator(s.ty, &mut name, &mut s.at);
                if self.tok.k == K_ATTRIBUTE {
                    self.attributes(&mut s.at);
                }
                if self.kind(ty) == KVOID {
                    if name != 0 {
                        self.err("parameter has incomplete type");
                    }
                    break;
                }
                if s.at.mode != 0 {
                    ty = self.apply_mode(ty, s.at.mode);
                }
                let mut ty = self.adjust_parameter(ty);
                if self.t(ty).fl & TF_TRANSPARENT != 0 && name == 0 {
                    ty = self.members[self.t(ty).first].ty;
                }
                self.param_stack.push(Param { ty, name, var: 0 });
                if !self.eat(lex::COMMA) {
                    break;
                }
            }
        }
        self.expect(RP);
        self.depth -= 1;
        self.pop_syms(mark);
        self.f.param_base = outer;
        let f = self.new_type(KFUNC, AGG, 1, 1, 0);
        let first = self.params.n();
        self.params
            .extend(self.param_stack.slice(base, self.param_stack.n()));
        let n = self.param_stack.n() - base;
        self.param_stack.truncate(base);
        let t = self.tm(f);
        (t.first, t.fl, t.nall, t.n) = (first, fl, n, if fl == TF_OLD { 0 } else { n });
        f
    }
    pub(crate) fn type_name(&mut self) -> Ty {
        let mut s = self.specifiers();
        if self.tok.k == RP || self.tok.k == lex::COMMA {
            return s.ty;
        }
        self.declarator(s.ty, &mut 0, &mut s.at)
    }

    /// The symbol of something with linkage. At file scope a name has one symbol, however often it is declared.
    pub(crate) fn declare_global(&mut self, id: u32, ty: Ty, storage: u8, fl: u8) -> u32 {
        let mut s = self.idents[id].sym;
        while s != 0 && self.syms[s].depth != 0 {
            s = self.syms[s].prev;
        }
        let known = self.syms[s].kind == SY_GLOBAL || self.syms[s].kind == SY_TLS;
        if known {
            let old = *self.t(self.syms[s].ty);
            let new = self.t(ty);
            let keep = if old.kind == KFUNC {
                new.fl & TF_OLD != 0 && old.fl & TF_OLD == 0
            } else {
                new.size < 0
            };
            self.syms[s].fl |= fl;
            if self.depth == 0 {
                if !keep {
                    self.syms[s].ty = ty;
                }
                return s;
            }
            let v = self.gsym_of(s);
            let d = self.syms[s];
            let inner = self.declare(id, d.kind, if keep { d.ty } else { ty }, v);
            self.syms[inner].fl = d.fl;
            return inner;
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
        let name = self.name(if d.val != 0 { d.val as u32 } else { d.ident });
        let l = &mut G().link;
        let g = if d.fl & SF_STATIC != 0 {
            l.local(name, is_fn)
        } else {
            l.global(name, is_fn)
        };
        if d.fl & SF_WEAK != 0 && l.syms[g].fl & G_DEFINED == 0 {
            l.syms[g].fl |= G_WEAK;
        }
        if d.body != 0 {
            l.set_body(g, d.body, false);
        }
        self.syms[s].v = g;
        g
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
        }
        if self.idents[id].special == crate::builtin::L_SETJMP {
            fl |= SF_TWICE;
        }
        if at.fl & A_INLINE == 0 || storage == K_EXTERN {
            fl |= SF_SAW_EXTERN;
        }
        fl
    }
    fn after_declarator(&mut self, ty: &mut Ty, at: &mut Attr) {
        loop {
            if self.tok.k == K_ASM {
                self.next();
                self.expect(LP);
                at.asm_name = self.string_ident();
                self.expect(RP);
            } else if self.tok.k == K_ATTRIBUTE {
                self.attributes(at);
            } else {
                break;
            }
        }
        if at.mode != 0 {
            *ty = self.apply_mode(*ty, at.mode);
        }
    }
    fn typedef(&mut self, name: u32, mut ty: Ty, at: &Attr) {
        if at.align != 0 {
            ty = self.aligned_type(ty, at.align);
        }
        if at.fl & A_TRANSPARENT != 0 {
            self.tm(ty).fl |= TF_TRANSPARENT;
        }
        let s = self.idents[name].sym;
        if self.depth == 0 && self.syms[s].kind == SY_TYPEDEF {
            return;
        }
        self.declare(name, SY_TYPEDEF, ty, 0);
    }
    /// Storage for an object that lives as long as the program.
    fn define_object(&mut self, s: u32, at: &Attr) {
        let g = self.gsym_of(s);
        let ty = self.syms[s].ty;
        let t = *self.t(ty);
        let l = &mut G().link;
        let align =
            t.align
                .max(at.align)
                .max(if t.kind == KARRAY && (t.size >= 16 || t.size < 0) {
                    16
                } else {
                    1
                });
        if self.tok.k == ASSIGN {
            self.next();
            if l.syms[g].fl & (G_INIT | G_WEAK) == G_INIT {
                self.err("redefinition");
            }
            let ty = self.static_init(g, ty, align);
            self.syms[s].ty = ty;
            l.syms[g].fl |= G_INIT;
        } else if t.size < 0 {
            self.tentative.push(s);
        } else if l.syms[g].fl & G_DEFINED == 0 || (l.syms[g].size as i64) < t.size {
            l.place(g, t.size as u64, align as u64, self.init_depth);
        }
        l.syms[g].align = l.syms[g].align.max(at.align);
    }
    /// However often a function is read, it has the same objects, but for tables of its labels.
    fn static_local(&mut self, s: u32, at: &Attr) {
        let g = G();
        let body = self.f.body;
        if body != 0 && g.bodies[body].state & crate::inline::B_READ != 0 {
            let [known, len, next] = g.statics[self.f.next_static];
            self.f.next_static = next;
            if known == 0 {
                return self.define_object(s, at);
            }
            self.syms[s].v = known;
            let t = *self.t(self.syms[s].ty);
            if t.size < 0 {
                self.syms[s].ty = self.array_of(t.base, len as i64) | self.syms[s].ty & 3;
            }
            let mut depth = 0;
            while depth != 0 || (self.tok.k != lex::COMMA && self.tok.k != SEMI) {
                depth +=
                    matches!(self.tok.k, LC | LP) as i32 - matches!(self.tok.k, RC | RP) as i32;
                self.next();
            }
            return;
        }
        let labels = g.link.labels.n();
        self.define_object(s, at);
        if labels != g.link.labels.n() {
            g.link.syms[self.syms[s].v].fl |= G_LABELS;
        }
        if body != 0 {
            let e = g.statics.add([
                if labels == g.link.labels.n() {
                    self.syms[s].v
                } else {
                    0
                },
                self.t(self.syms[s].ty).len as u32,
                0,
            ]);
            if self.f.next_static == 0 {
                g.bodies[body].statics = e
            } else {
                g.statics[self.f.next_static][2] = e
            }
            self.f.next_static = e;
        }
    }
    pub(crate) fn finish_tentative(&mut self) {
        for &s in self.tentative.all() {
            let g = self.syms[s].v;
            let t = *self.t(self.syms[s].ty);
            if G().link.syms[g].fl & G_DEFINED == 0 {
                self.require_initializable_type(self.syms[s].ty);
                let size = if t.size >= 0 {
                    t.size
                } else {
                    self.t(t.base).size
                };
                G().link.place(g, size as u64, t.align.max(16) as u64, 0);
            }
        }
        self.tentative.len = 0;
    }

    pub(crate) fn external_declaration(&mut self) {
        match self.tok.k {
            SEMI => return self.next(),
            K_STATIC_ASSERT => return self.static_assert(),
            K_ASM => self.err("unsupported: file scope asm"),
            _ => {}
        }
        self.begin_toplevel();
        let s = self.specifiers();
        if self.eat(SEMI) {
            return;
        }
        loop {
            let (mut name, mut at) = (0, s.at);
            let mut ty = self.declarator(s.ty, &mut name, &mut at);
            if name == 0 {
                self.err("identifier expected");
            }
            self.after_declarator(&mut ty, &mut at);
            if s.storage == K_TYPEDEF {
                self.typedef(name, ty, &at);
            } else {
                let fl = self.sym_flags(name, &at, s.storage);
                let is_fn = self.kind(ty) == KFUNC;
                if is_fn && self.t(ty).fl & TF_OLD != 0 && self.t(ty).nall != 0 {
                    self.old_parameters(ty);
                }
                let sym = self.declare_global(name, ty, s.storage, fl);
                if at.asm_name != 0 && self.syms[sym].v == 0 {
                    self.syms[sym].val = at.asm_name as i64;
                }
                if at.alias != 0 {
                    let g = self.gsym_of(sym);
                    let target = self.idents[at.alias].sym;
                    let to = if self.syms[target].kind == SY_GLOBAL {
                        self.gsym_of(target)
                    } else {
                        G().link.global(self.name(at.alias), is_fn)
                    };
                    G().link.alias(g, to);
                } else if is_fn {
                    if at.align != 0 {
                        let g = self.gsym_of(sym);
                        G().link.syms[g].align = at.align;
                    }
                    if at.fl & (A_CONSTRUCTOR | A_DESTRUCTOR) != 0 {
                        let g = self.gsym_of(sym);
                        if at.fl & A_CONSTRUCTOR != 0 {
                            &mut G().link.ctors
                        } else {
                            &mut G().link.dtors
                        }
                        .push(g);
                    }
                    self.syms[sym].fl |= if at.fl & A_ALWAYS_INLINE != 0 {
                        SF_ALWAYS_INLINE
                    } else {
                        0
                    } | if at.fl & A_NOINLINE != 0 {
                        SF_NOINLINE
                    } else {
                        0
                    };
                    if self.tok.k == LC {
                        return self.function_definition(sym, ty, s.storage, &at);
                    }
                } else {
                    if at.fl & A_THREAD != 0 {
                        self.syms[sym].kind = SY_TLS;
                    }
                    if s.storage != K_EXTERN || self.tok.k == ASSIGN {
                        self.define_object(sym, &at);
                    }
                }
            }
            if !self.eat(lex::COMMA) {
                return self.expect(SEMI);
            }
        }
    }
    #[cold]
    fn old_parameters(&mut self, f: Ty) {
        let (first, n) = (self.t(f).first, self.t(f).nall);
        self.f.param_base = self.param_stack.n();
        let mark = self.syms.n();
        self.depth += 1;
        while self.tok.k != LC && self.tok.k != SEMI && self.tok.k != lex::COMMA {
            let s = self.specifiers();
            while self.tok.k != SEMI {
                let (mut name, mut at) = (0, s.at);
                let mut ty = self.declarator(s.ty, &mut name, &mut at);
                self.after_declarator(&mut ty, &mut at);
                let ty = self.adjust_parameter(ty);
                let Some(i) = (first..first + n).find(|&i| self.params[i].name == name) else {
                    self.err("no such parameter")
                };
                self.params[i].ty = ty;
                if !self.eat(lex::COMMA) {
                    break;
                }
            }
            self.expect(SEMI);
        }
        self.depth -= 1;
        self.pop_syms(mark);
    }
    /// A variable in the frame, declared under its name.
    pub(crate) extern "C" fn declare_local(&mut self, name: u32, ty: Ty, align: u32) -> Ex {
        let t = *self.t(ty);
        let align = t.align.max(align);
        self.require_initializable_type(ty);
        self.take_from_frame(t.size);
        if align > 16 && t.size >= 0 {
            let raw = self.named_var(AGG, t.size as u32 + align, 16);
            let a = self.laddr(raw, align as i32 - 1);
            let m = self.iconst(I64, -(align as i64));
            let a = self.mk2(AND, I64, 0, 0, a, m, 0);
            let v = self.named_var(I64, 8, 8);
            let s = self.set_var(v, a);
            self.eval(s);
            self.declare(name, SY_VLA, ty, v);
            return memx(self.var_node(v), ty);
        }
        let v = self.named_var(t.mt, t.size.max(0) as u32, align);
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
        memx(self.laddr(v, 0), ty)
    }
    pub(crate) fn local_declaration(&mut self) {
        let s = self.specifiers();
        if self.eat(SEMI) {
            return;
        }
        loop {
            let (mut name, mut at) = (0, s.at);
            let mut ty = self.declarator(s.ty, &mut name, &mut at);
            if self.tok.k == K_ATTRIBUTE || self.tok.k == K_ASM || at.mode != 0 {
                self.after_declarator(&mut ty, &mut at);
            }
            if name == 0 {
                self.err("identifier expected");
            }
            let t = *self.t(ty);
            if s.storage == K_TYPEDEF {
                self.typedef(name, ty, &at);
            } else if t.kind == KFUNC || s.storage == K_EXTERN {
                let fl = self.sym_flags(name, &at, s.storage);
                let sym = self.declare_global(name, ty, K_EXTERN, fl);
                if at.asm_name != 0 && self.syms[sym].v == 0 {
                    self.syms[sym].val = at.asm_name as i64;
                }
                if at.fl & A_THREAD != 0 {
                    self.syms[sym].kind = SY_TLS;
                }
                if self.tok.k == LC {
                    self.err("unsupported: nested function");
                }
            } else if s.storage == K_STATIC {
                let sym = self.declare(
                    name,
                    if at.fl & A_THREAD != 0 {
                        SY_TLS
                    } else {
                        SY_GLOBAL
                    },
                    ty,
                    0,
                );
                self.syms[sym].fl = SF_STATIC;
                self.static_local(sym, &at);
            } else if at.fl & A_AUTOTYPE != 0 {
                self.expect(ASSIGN);
                let block = self.f.scope;
                let e = self.assignment();
                let e = self.rv(e);
                let inner = std::mem::replace(&mut self.f.scope, block);
                let l = self.declare_local(name, e.ty | ty & 3, at.align);
                self.f.scope = inner;
                let a = self.assign(l, e);
                self.discard(a);
                self.end_expr();
            } else if t.kind == KVLA {
                self.end_expr();
                self.save_stack();
                let size = self.var_node(t.first);
                let a = self.alloca(size);
                let v = self.new_var(I64, 8, 8);
                let n = self.set_var(v, a);
                self.eval(n);
                self.declare(name, SY_VLA, ty, v);
            } else {
                self.end_expr();
                if t.size < 0 && !(t.kind == KARRAY && self.tok.k == ASSIGN) {
                    self.err("variable has incomplete type");
                }
                let l = self.declare_local(name, ty, at.align);
                if self.tok.k == ASSIGN {
                    self.next();
                    if l.k == E_VAR && self.tok.k != LC {
                        let e = self.assignment();
                        let v = self.conv(e, ty);
                        let n = self.set_var(l.n, v);
                        self.eval(n);
                    } else {
                        let sym = self.syms.n() - 1;
                        let ty = self.local_init(l);
                        self.syms[sym].ty = ty;
                    }
                    self.end_expr();
                } else if t.mt < I32 && l.k == E_VAR {
                    // A register holds a narrow value extended, even one that is indeterminate.
                    let z = self.iconst(I32, 0);
                    let n = self.set_var(l.n, z);
                    self.eval(n);
                }
                if at.cleanup != 0 {
                    self.add_cleanup(at.cleanup, l);
                }
            }
            if !self.eat(lex::COMMA) {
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
