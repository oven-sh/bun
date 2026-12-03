use crate::expr::*;
use crate::ir::*;
use crate::lex::{self, *};
use crate::link::*;
use crate::types::*;
use crate::*;

#[derive(Copy, Clone)]
pub(crate) struct Level {
    ty: Ty,
    off: i64,
    i: i64,
}
struct Dest {
    at: *mut u8, // of an object that lives as long as the program
    base: u32,   // or the node with the address
    covered: i64,
    end: i64,
    room: i64,
    high: i64,
    revisits: bool,
    constants: u32,
}

impl Tu {
    pub(crate) fn literal(&mut self, bytes: &[u8], align: u64) -> u32 {
        G().link.literal(bytes, align)
    }
    /// The symbol and the offset that a node stands for.
    fn static_value(&self, n: u32) -> Option<(u32, i64)> {
        let d = self.nd(n);
        match d.op {
            CONST => Some((u32::MAX, d.imm())),
            GADDR => Some((d.a, d.imm())),
            TRUNC | SEXT | ZEXT => self.static_value(d.a),
            _ => None,
        }
    }
    unsafe fn write_static(&mut self, p: *mut u8, mt: u8, n: u32) {
        unsafe {
            let d = *self.nd(n);
            match d.op {
                CONST => {
                    let v = d.imm();
                    match mt {
                        I8 | U8 => *p = v as u8,
                        I16 | U16 => p.cast::<u16>().write_unaligned(v as u16),
                        I32 => p.cast::<u32>().write_unaligned(v as u32),
                        _ => p.cast::<i64>().write_unaligned(v),
                    }
                }
                GADDR if mt == I64 => {
                    if G().link.syms[d.a].fl & G_LABELS != 0 {
                        self.f.flags |= FN_NO_TIER;
                    }
                    G().link.pointer(p, d.a, d.imm())
                }
                FCONST => {
                    let v = self.fval(n);
                    match mt {
                        F32 => p.cast::<f32>().write_unaligned(v as f32),
                        F64 => p.cast::<f64>().write_unaligned(v),
                        _ => f64_as_f80(v, p),
                    }
                }
                LABELADDR => G().link.labels.push([G().link.off(p), d.a, 0]),
                _ => self.write_rare(p, mt, n),
            }
        }
    }
    #[cold]
    unsafe fn write_rare(&mut self, p: *mut u8, mt: u8, n: u32) {
        unsafe {
            let mut d = *self.nd(n);
            if mt == F80 || d.op == F2F {
                let mut b = [0u8; 16];
                if !self.eval_f80(if d.op == F2F { d.a } else { n }, &mut b) {
                    self.err("initializer is not constant");
                }
                return match mt {
                    F80 => std::ptr::copy_nonoverlapping(b.as_ptr(), p, 10),
                    F64 => p
                        .cast::<f64>()
                        .write_unaligned(f80_op(b'd', &mut b, &[0; 16])),
                    _ => p
                        .cast::<f32>()
                        .write_unaligned(f80_op(b'f', &mut b, &[0; 16]) as f32),
                };
            }
            while matches!(d.op, TRUNC | EXT | SEXT) {
                d = *self.nd(d.a);
            }
            if d.op == SUB && self.nd(d.a).op == LABELADDR && self.nd(d.b).op == LABELADDR {
                return G().link.labels.push([
                    G().link.off(p),
                    self.nd(d.a).a,
                    self.nd(d.b).a | (MT_SIZE[mt as usize] as u32) << 24,
                ]);
            }
            match self.static_value(n) {
                Some((g, off)) if mt == I64 && g != u32::MAX => G().link.pointer(p, g, off),
                _ => self.err("initializer is not constant"),
            }
        }
    }
    unsafe fn eval_f80(&mut self, n: u32, out: &mut [u8; 16]) -> bool {
        unsafe {
            let d = *self.nd(n);
            match d.op {
                FCONST => f64_as_f80(self.fval(n), out.as_mut_ptr()),
                LOAD if self.nd(d.a).op == GADDR && self.nd(d.a).a == 0 => {
                    std::ptr::copy_nonoverlapping(
                        G().link.base.add(self.nd(d.a).imm() as usize),
                        out.as_mut_ptr(),
                        10,
                    )
                }
                NEG => {
                    if !self.eval_f80(d.a, out) {
                        return false;
                    }
                    out[9] ^= 0x80;
                }
                I2F | U2F if self.is_const(d.a) => {
                    let v = self.nd(d.a).imm();
                    let m = if d.op == U2F {
                        v as u64
                    } else {
                        v.unsigned_abs()
                    };
                    out[..8].copy_from_slice(&(m << m.leading_zeros()).to_le_bytes());
                    out[8..10].copy_from_slice(
                        &((16383 + 63 - m.leading_zeros()) as u16
                            | if d.op == I2F && v < 0 { 0x8000 } else { 0 })
                        .to_le_bytes(),
                    );
                }
                ADD | SUB | MUL | DIV => {
                    let mut r = [0u8; 16];
                    if !self.eval_f80(d.a, out) || !self.eval_f80(d.b, &mut r) {
                        return false;
                    }
                    f80_op(
                        match d.op {
                            ADD => b'+',
                            SUB => b'-',
                            MUL => b'*',
                            _ => b'/',
                        },
                        out,
                        &r,
                    );
                }
                _ => return false,
            }
            true
        }
    }
    extern "C" fn is_char_array(&self, ty: Ty, e: Ex) -> bool {
        e.fl & X_STRING != 0
            && self.kind(ty) == KARRAY
            && self.is_int(self.t(ty).base)
            && self.t(self.t(ty).base).size == self.t(self.t(e.ty).base).size
    }
    #[inline(always)]
    fn check_room(&mut self, d: &Dest, off: i64, size: i64) {
        if off + size > d.room {
            self.err("object is too large");
        }
    }
    /// Returns the length of an array.
    extern "C" fn init_store(&mut self, d: &mut Dest, ty: Ty, off: i64, m: Member, e: Ex) -> i64 {
        let t = *self.t(ty);
        self.check_room(
            d,
            off,
            if t.size < 0 {
                self.t(e.ty).size
            } else {
                t.size
            },
        );
        if off < d.high {
            d.revisits = true;
            if !m.is_bf && t.size > 0 && (!d.at.is_null() || t.mt == AGG) {
                self.clear(d, off, t.size);
            }
        }
        if self.is_char_array(ty, e) {
            let have = self.t(e.ty).size;
            let n = if t.size < 0 { have } else { have.min(t.size) };
            d.end = d.end.max(off + n);
            d.high = d.high.max(off + n);
            if !d.at.is_null() {
                let from = self.nd(e.n).imm() as u32;
                unsafe {
                    std::ptr::copy_nonoverlapping(
                        G().link.base.add(from as usize),
                        d.at.add(off as usize),
                        n as usize,
                    )
                };
                G().link.drop_string(from, have as u32);
            } else {
                let to = self.add_off(d.base, off);
                let c = self.copy(to, e.n, n);
                self.eval(c);
                d.covered += n;
            }
            return self.t(e.ty).len;
        }
        d.high = d.high.max(off + if m.is_bf { 0 } else { t.size });
        if d.at.is_null() {
            let l = Ex {
                n: self.add_off(d.base, off),
                ty: ty & !Q_CONST,
                aux: m.unit as u32,
                k: E_MEM,
                fl: if m.is_bf { X_BITFIELD } else { 0 },
                bfo: m.bfo,
                bfw: m.bfw,
            };
            let e = self.rv(e);
            if !m.is_bf {
                d.covered += t.size;
                d.constants += (e.k == E_RV && self.is_const(e.n)) as u32;
            }
            let s = self.assign(l, e);
            self.discard(s);
            return 0;
        }
        unsafe {
            let p = d.at.add(off as usize);
            if t.mt < AGG {
                let n = self.conv(e, ty);
                if !m.is_bf {
                    self.write_static(p, t.mt, n);
                } else if self.is_const(n) {
                    let mask = (u64::MAX >> (64 - m.bfw)) << m.bfo;
                    let (v, mut old) = ((self.nd(n).imm() as u64) << m.bfo, [0u8; 8]);
                    let size = if m.unit >= 16 {
                        m.unit - 16
                    } else {
                        MT_SIZE[m.unit as usize]
                    } as usize;
                    std::ptr::copy_nonoverlapping(p, old.as_mut_ptr(), size);
                    std::ptr::copy_nonoverlapping(
                        (u64::from_le_bytes(old) & !mask | v & mask)
                            .to_le_bytes()
                            .as_ptr(),
                        p,
                        size,
                    );
                } else {
                    self.err("initializer is not constant");
                }
            } else if self.is_wide(ty) {
                let w = self.to_wide(e, ty);
                self.write_static(p, I64, w.n);
                self.write_static(p.add(8), I64, w.aux);
            } else if self.nd(e.n).op == GADDR && G().link.address(self.nd(e.n).a) != 0 {
                let from =
                    (G().link.address(self.nd(e.n).a) as i64).wrapping_add(self.nd(e.n).imm());
                if e.k != E_MEM
                    || !self.compatible(e.ty & !3, ty & !3)
                    || (from as u64).wrapping_sub(G().link.base as u64)
                        > (BYTES_OF_PROGRAM as i64 - t.size) as u64
                {
                    self.err("bad initializer");
                }
                G().link.replicate(from as *const u8, p, t.size as usize);
            } else {
                self.err("initializer is not constant");
            }
        }
        0
    }
    fn element(&mut self, l: Level) -> (Ty, i64, Member) {
        let t = self.t(l.ty);
        if t.kind == KARRAY {
            let base = t.base | l.ty & 3;
            return (
                base,
                l.off + l.i.saturating_mul(self.t(base).size).min(1 << 40),
                NO_MEMBER,
            );
        }
        let m = self.members[t.first + l.i as u32];
        (m.ty | l.ty & 3, l.off + m.off as i64, m)
    }
    /// Moves past unnamed bit-fields. False if there is no element left.
    fn has_element(&mut self) -> bool {
        let l = *self.levels.last();
        let t = *self.t(l.ty);
        if t.kind == KARRAY {
            return t.len < 0 || l.i < t.len;
        }
        let mut i = l.i as u32;
        while i < t.n && self.members[t.first + i].is_bf && self.members[t.first + i].name == 0 {
            i += 1;
        }
        self.levels.last().i = i as i64;
        i < t.n
    }
    fn advance(&mut self) {
        let l = *self.levels.last();
        self.levels.last().i = if self.kind(l.ty) == KUNION {
            i32::MAX as i64
        } else {
            l.i + 1
        };
    }
    fn designate_member(&mut self, name: u32) -> bool {
        let l = *self.levels.last();
        let t = *self.t(l.ty);
        for i in 0..t.n {
            let m = self.members[t.first + i];
            self.levels.last().i = i as i64;
            if m.name == name {
                return true;
            }
            if m.name == 0 && !m.is_bf {
                self.levels.push(Level {
                    ty: m.ty,
                    off: l.off + m.off as i64,
                    i: 0,
                });
                if self.designate_member(name) {
                    return true;
                }
                self.levels.pop();
            }
        }
        false
    }
    /// Returns how many more elements the last designator names.
    #[inline(never)]
    fn designation(&mut self) -> i64 {
        let mut more = 0;
        loop {
            if self.eat(LB) {
                let i = self.const_int();
                more = if self.eat(ELLIPSIS) {
                    self.const_int().saturating_sub(i)
                } else {
                    0
                };
                self.expect(RB);
                let t = self.t(self.levels[self.levels.n() - 1].ty);
                if t.kind != KARRAY
                    || i < 0
                    || more < 0
                    || i.saturating_add(more) >= if t.len >= 0 { t.len } else { 1 << 28 }
                {
                    self.err("bad array designator");
                }
                self.levels.last().i = i;
            } else {
                let old = !self.eat(DOT);
                if !self.is_record(self.levels[self.levels.n() - 1].ty)
                    || self.tok.k != IDENT
                    || !self.designate_member(self.tok.v)
                {
                    self.err("bad member designator");
                }
                self.next();
                if old {
                    self.expect(COLON);
                    return 0;
                }
            }
            if self.tok.k != LB && self.tok.k != DOT {
                self.eat(ASSIGN);
                return more;
            }
            if more != 0 {
                self.err("unsupported: range ahead of a designator");
            }
            let (ty, off, _) = self.element(self.levels[self.levels.n() - 1]);
            self.levels.push(Level { ty, off, i: 0 });
        }
    }
    fn clear(&mut self, d: &mut Dest, off: i64, size: i64) {
        if d.at.is_null() {
            let a = self.add_off(d.base, off);
            let z = self.zero(a, size);
            self.eval(z);
        } else {
            unsafe { G().link.clear(d.at.add(off as usize), size as usize) };
        }
    }
    fn initializer(&mut self, d: &mut Dest, ty: Ty, off: i64, m: Member) -> i64 {
        self.check_depth();
        if self.tok.k != LC {
            let e = self.assignment();
            return self.init_store(d, ty, off, m, e);
        }
        self.next();
        let t = *self.t(ty);
        if t.mt < AGG || self.is_wide(ty) {
            if self.tok.k == RC {
                let z = rvx(self.iconst(I32, 0), T_INT);
                self.init_store(d, ty, off, m, z);
            } else {
                self.initializer(d, ty, off, m);
            }
            while self.eat(lex::COMMA) && self.tok.k != RC {
                self.assignment();
            }
            self.expect(RC);
            return 0;
        }
        if off < d.high && t.size > 0 {
            d.revisits = true;
            self.clear(d, off, t.size);
        }
        let base = self.levels.add(Level { ty, off, i: 0 });
        let mut len = 0;
        while self.tok.k != RC {
            let mut more = 0;
            let nodes = self.ir.nodes.n();
            if self.tok.k == DOT
                || self.tok.k == LB
                || (self.tok.k == IDENT && t.kind != KARRAY && self.peek().k == COLON)
            {
                self.levels.truncate(base + 1);
                more = self.designation();
            } else {
                let mut room = self.has_element();
                while !room && self.levels.n() > base + 1 {
                    self.levels.pop();
                    self.advance();
                    room = self.has_element();
                }
                if !room {
                    // Excess elements are dropped.
                    let mark = self.mark();
                    if self.tok.k == LC {
                        self.skip_braces()
                    } else {
                        self.assignment();
                    }
                    self.rewind(mark);
                    if !self.eat(lex::COMMA) {
                        break;
                    }
                    continue;
                }
            }
            let level = self.levels.n() - 1;
            let (mut ety, mut eoff, mut em) = self.element(self.levels[level]);
            let (first_ty, first_off) = (ety, eoff);
            if self.tok.k == LC {
                self.initializer(d, ety, eoff, em);
            } else {
                let e = self.assignment();
                if level == base && self.levels[base].i == 0 && self.is_char_array(ty, e) {
                    len = self.init_store(d, ty, off, m, e);
                    self.eat(lex::COMMA);
                    break;
                }
                loop {
                    let k = self.kind(ety);
                    if k < KARRAY
                        || self.is_char_array(ety, e)
                        || (k != KARRAY && e.k == E_MEM && self.compatible(ety & !3, e.ty & !3))
                    {
                        break;
                    }
                    self.levels.push(Level {
                        ty: ety,
                        off: eoff,
                        i: 0,
                    });
                    if !self.has_element() {
                        self.err("unsupported: empty aggregate without braces");
                    }
                    (ety, eoff, em) = self.element(self.levels[self.levels.n() - 1]);
                }
                self.init_store(d, ety, eoff, em, e);
            }
            if more != 0 {
                let size = self.t(first_ty).size;
                self.check_room(d, first_off, size.saturating_mul(more + 1).min(1 << 40));
                for i in 1..=more {
                    if d.at.is_null() {
                        let (to, from) = (
                            self.add_off(d.base, first_off + i * size),
                            self.add_off(d.base, first_off),
                        );
                        let c = self.copy(to, from, size);
                        self.eval(c);
                    } else {
                        self.clear(d, first_off + i * size, size);
                        unsafe {
                            G().link.replicate(
                                d.at.add(first_off as usize),
                                d.at.add((first_off + i * size) as usize),
                                size as usize,
                            )
                        };
                    }
                }
                d.revisits = true;
                d.high = d.high.max(first_off + (more + 1) * size);
                self.levels[level].i += more;
            }
            len = len.max(self.levels[base].i + 1);
            self.advance();
            if !d.at.is_null() && self.depth == 0 {
                self.ir.nodes.truncate(nodes);
            }
            if !self.eat(lex::COMMA) {
                break;
            }
        }
        self.expect(RC);
        self.levels.truncate(base);
        if t.kind == KARRAY && t.len < 0 {
            d.end = d
                .end
                .max(off + len.saturating_mul(self.t(t.base).size).min(1 << 40));
            self.check_room(d, d.end, 0);
        }
        len
    }
    fn skip_braces(&mut self) {
        let mut depth = 0;
        loop {
            depth += (self.tok.k == LC) as i32 - (self.tok.k == RC) as i32;
            self.next();
            if depth == 0 {
                return;
            }
        }
    }
    fn has_flexible_member(&self, ty: Ty) -> bool {
        let t = self.t(ty);
        t.kind == KSTRUCT && t.n != 0 && self.t(self.members[t.first + t.n - 1].ty).size < 0
    }
    /// Returns the type, which is complete by now.
    pub(crate) fn static_init(&mut self, g: u32, ty: Ty, align: u32) -> Ty {
        self.require_initializable_type(ty);
        let l = &mut G().link;
        let t = *self.t(ty);
        let open = t.size < 0 || self.has_flexible_member(ty);
        if open || l.syms[g].fl & G_DEFINED == 0 || (l.syms[g].size as i64) < t.size {
            l.place(
                g,
                if open { 0 } else { t.size as u64 },
                align as u64,
                self.init_depth,
            );
        }
        let mut d = Dest {
            at: l.syms[g].addr as *mut u8,
            base: 0,
            covered: 0,
            end: t.size,
            room: l.room_at(l.syms[g].addr),
            high: 0,
            revisits: false,
            constants: 0,
        };
        let mark = self.mark();
        self.init_depth += open as u32;
        self.in_static += 1;
        let len = self.initializer(&mut d, ty, 0, NO_MEMBER);
        self.in_static -= 1;
        self.init_depth -= open as u32;
        self.rewind(mark);
        if open {
            l.extend(g, d.end as u64, self.init_depth);
        }
        if t.size < 0 {
            self.array_of(t.base, len) | ty & 3
        } else {
            ty
        }
    }
    pub(crate) extern "C" fn local_init(&mut self, l: Ex) -> Ty {
        let t = *self.t(l.ty);
        if l.k == E_VAR {
            let mut depth = 0;
            while self.eat(LC) {
                depth += 1;
            }
            let e = if self.tok.k == RC {
                rvx(self.iconst(I32, 0), T_INT)
            } else {
                self.assignment()
            };
            let s = self.assign(l, e);
            self.discard(s);
            for _ in 0..depth {
                self.eat(lex::COMMA);
                self.expect(RC);
            }
            return l.ty;
        }
        let slot = self.stmt(S_NOP, 0, 0, 0);
        let marker = self.f.expr_marker;
        let mut d = Dest {
            at: std::ptr::null_mut(),
            base: l.n,
            covered: 0,
            end: t.size,
            room: 1 << 30,
            high: 0,
            revisits: false,
            constants: 0,
        };
        let len = self.initializer(&mut d, l.ty, 0, NO_MEMBER);
        debug_assert!(marker <= slot || self.f.expr_marker > slot);
        let mut ty = l.ty;
        let base = *self.nd(l.n);
        if t.size < 0 {
            ty = self.array_of(t.base, len) | l.ty & 3;
            self.ir.vars[base.a].size = d.end as u32;
        }
        let size = d.end;
        if size == 0 || (d.covered == size && d.constants <= 12 && !d.revisits) {
            return ty;
        }
        let many = d.constants > 12 && !d.revisits && base.op == LADDR;
        let mut template = 0;
        if many {
            template = G().link.literal_space(size as u64, 16);
        }
        if !d.revisits && base.op == LADDR {
            for i in slot + 1..self.ir.stmts.n() {
                let s = self.ir.stmts[i];
                let n = *self.nd(s.a);
                if s.op != S_EVAL || n.op != STORE || n.fl & F_VOL != 0 || !self.is_const(n.b) {
                    continue;
                }
                let a = *self.nd(n.a);
                if a.op == LADDR && a.a == base.a && (many || self.nd(n.b).imm() == 0) {
                    if many {
                        unsafe {
                            self.write_static(
                                G().link.base.add((template + a.b - base.b) as usize),
                                n.x,
                                n.b,
                            )
                        };
                    }
                    self.ir.stmts[i].op = S_NOP;
                }
            }
        }
        let n = if many {
            let from = self.gaddr(0, template as i64);
            self.copy(l.n, from, size)
        } else {
            self.zero(l.n, size)
        };
        self.ir.stmts[slot] = Stmt {
            op: S_EVAL,
            x: 0,
            pad: self.f.weight as u16,
            a: n,
            b: 0,
            c: 0,
        };
        ty
    }
    pub(crate) extern "C" fn compound_literal(&mut self, ty: Ty) -> Ex {
        let t = *self.t(ty);
        if self.depth == 0 || self.in_static != 0 {
            let g = G().link.local(b"", false);
            let ty = self.static_init(g, ty, t.align);
            return memx(self.gaddr(g, 0), ty);
        }
        self.require_initializable_type(ty);
        self.take_from_frame(t.size);
        let v = self.block_var(AGG, t.size.max(0) as u32, t.align.min(16));
        let l = memx(self.laddr(v, 0), ty);
        let ty = self.local_init(l);
        Ex { ty, ..l }
    }
    /// A variable that outlives the expression that makes it.
    pub(crate) fn block_var(&mut self, mt: u8, size: u32, align: u32) -> u32 {
        let v = self.named_var(mt, size, align);
        if self.f.expr_scope != 0 {
            self.ir.vars[v].scope = self.ir.scopes[self.f.expr_scope].parent;
        }
        v
    }
}
const NO_MEMBER: Member = Member {
    name: 0,
    ty: 0,
    off: 0,
    bfo: 0,
    bfw: 0,
    is_bf: false,
    unit: 0,
};
