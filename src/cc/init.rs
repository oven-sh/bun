use crate::expr::*;
use crate::float::{Format, LongDouble};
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
    at: u32,   // of an object that lives as long as the program
    base: u32, // or the node with the address
    covered: i64,
    end: i64,
    room: i64,
    high: i64,
    revisits: bool,
    constants: u32,
    noted: Noted,
}

impl Tu {
    pub(crate) fn literal(&mut self, bytes: &[u8], align: u64) -> u32 {
        self.g.link.literal(bytes, align)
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
    fn write_static(&mut self, p: u32, mt: u8, n: u32) -> Res {
        let d = *self.nd(n);
        let l = &mut self.g.link;
        match d.op {
            CONST => {
                let v = d.imm();
                match mt {
                    I8 | U8 => l.write(p, &[v as u8]),
                    I16 | U16 => l.write(p, &(v as u16).to_le_bytes()),
                    I32 => l.write(p, &(v as u32).to_le_bytes()),
                    _ => l.write(p, &v.to_le_bytes()),
                }
            }
            GADDR if mt == I64 => {
                if l.syms[d.a].fl & G_LABELS != 0 {
                    self.f.flags |= FN_NO_TIER;
                }
                l.pointer(p, d.a, d.imm())
            }
            FCONST => {
                let v = f64::from_bits(d.imm() as u64);
                match mt {
                    F32 => l.write(p, &(v as f32).to_le_bytes()),
                    F64 => l.write(p, &v.to_le_bytes()),
                    _ => return self.write_rare(p, mt, n),
                }
            }
            LABELADDR => l.labels.push([p, d.a, 0]),
            _ => self.write_rare(p, mt, n)?,
        }
        Ok(())
    }
    #[cold]
    fn write_rare(&mut self, p: u32, mt: u8, n: u32) -> Res {
        let mut d = *self.nd(n);
        if mt >= V128 || d.op == BITCAST || (d.op == LOAD && mt != F80) {
            let Some(bytes) = self.bytes_of_constant(n) else {
                return self.err("initializer is not constant");
            };
            (self.g.link).write(p, &bytes[..MT_SIZE[mt as usize] as usize]);
            return Ok(());
        }
        if mt == F80 || d.op == F2F {
            let (format, n) = (
                self.g.options.target.long_double(),
                if d.op == F2F { d.a } else { n },
            );
            let Some(v) = format.and_then(|it| self.eval_long_double(it, n)) else {
                return self.err("initializer is not constant");
            };
            match mt {
                F80 => self.g.link.write(p, &v.to_bytes()),
                F64 => self.g.link.write(p, &v.to_f64().to_le_bytes()),
                _ => self.g.link.write(p, &v.to_f32().to_le_bytes()),
            };
            return Ok(());
        }
        while matches!(d.op, TRUNC | EXT | SEXT) {
            d = *self.nd(d.a);
        }
        if d.op == SUB && self.nd(d.a).op == LABELADDR && self.nd(d.b).op == LABELADDR {
            let (label, other) = (self.nd(d.a).a, self.nd(d.b).a);
            let size = MT_SIZE[mt as usize] as u32;
            self.g.link.labels.push([p, label, other | size << 24]);
            return Ok(());
        }
        match self.static_value(n) {
            Some((g, off)) if mt == I64 && g != u32::MAX => self.g.link.pointer(p, g, off),
            _ => return self.err("initializer is not constant"),
        }
        Ok(())
    }
    pub(crate) fn eval_long_double(&mut self, format: Format, n: u32) -> Option<LongDouble> {
        if self.stack_is_exhausted() {
            return None;
        }
        let d = *self.nd(n);
        Some(match d.op {
            FCONST => LongDouble::from_f64(format, self.fval(n)),
            LOAD if self.nd(d.a).op == GADDR && self.nd(d.a).a == 0 => {
                let at = self.literal_at(d.a, 16)?;
                LongDouble::from_bytes(format, self.g.link.read_array(at))
            }
            NEG => self.eval_long_double(format, d.a)?.neg(),
            FABS => self.eval_long_double(format, d.a)?.abs(),
            I2F | U2F if self.is_const(d.a) => {
                let v = self.nd(d.a).imm();
                if d.op == U2F {
                    LongDouble::from_integer(format, false, v as u64)
                } else {
                    LongDouble::from_integer(format, v < 0, v.unsigned_abs())
                }
            }
            ADD | SUB | MUL | DIV => {
                let (a, b) = (
                    self.eval_long_double(format, d.a)?,
                    self.eval_long_double(format, d.b)?,
                );
                match d.op {
                    ADD => a.add(b),
                    SUB => a.sub(b),
                    MUL => a.mul(b),
                    _ => a.div(b),
                }
            }
            _ => return None,
        })
    }
    /// The place that an address of a literal stands for, unless arithmetic has led it astray.
    pub(crate) fn literal_at(&self, address: u32, size: u32) -> Option<u32> {
        let at = u32::try_from(self.nd(address).imm()).ok()?;
        let literals = AREAS[LITERALS]..=self.g.link.top[LITERALS].checked_sub(size)?;
        literals.contains(&at).then_some(at)
    }
    extern "C" fn is_char_array(&self, ty: Ty, e: Ex) -> bool {
        e.fl & X_STRING != 0
            && self.kind(ty) == KARRAY
            && self.is_int(self.t(ty).base)
            && self.t(self.t(ty).base).size == self.t(self.t(e.ty).base).size
    }
    #[inline(always)]
    fn check_room(&mut self, d: &Dest, off: i64, size: i64) -> Res {
        if off + size > d.room {
            return self.err("object is too large");
        }
        Ok(())
    }
    /// Returns the length of an array.
    extern "C" fn init_store(
        &mut self,
        d: &mut Dest,
        ty: Ty,
        off: i64,
        m: Member,
        e: Ex,
    ) -> Res<i64> {
        let t = *self.t(ty);
        self.check_room(
            d,
            off,
            if t.size < 0 {
                self.t(e.ty).size
            } else {
                t.size
            },
        )?;
        if off < d.high {
            d.revisits = true;
            if !m.is_bf && t.size > 0 && (d.at != 0 || t.mt == AGG) {
                self.clear(d, off, t.size);
            }
        }
        if self.is_char_array(ty, e) {
            let have = self.t(e.ty).size;
            let n = if t.size < 0 { have } else { have.min(t.size) };
            d.end = d.end.max(off + n);
            d.high = d.high.max(off + n);
            if d.at != 0 {
                let from = self.nd(e.n).imm() as u32;
                self.g.link.copy(from, d.at + off as u32, n as usize);
                self.g.link.drop_string(from, have as u32);
            } else {
                let to = self.add_off(d.base, off);
                let c = self.copy(to, e.n, n);
                self.eval(c);
                d.covered += n;
            }
            return Ok(self.t(e.ty).len);
        }
        d.high = d.high.max(off + if m.is_bf { 0 } else { t.size });
        if d.at == 0 {
            let l = Ex {
                n: self.add_off(d.base, off),
                ty: ty & !Q_CONST,
                aux: m.unit as u32,
                k: E_MEM,
                fl: if m.is_bf { X_BITFIELD } else { 0 },
                bfo: m.bfo,
                bfw: m.bfw,
            };
            let e = self.rv(e)?;
            if !m.is_bf {
                d.covered += t.size;
                d.constants += (e.k == E_RV && self.is_const(e.n)) as u32;
            }
            let s = self.assign(l, e)?;
            self.discard(s)?;
            return Ok(0);
        }
        let p = d.at + off as u32;
        if t.mt < AGG {
            let n = self.conv(e, ty)?;
            if !m.is_bf {
                self.write_static(p, t.mt, n)?;
            } else if self.is_const(n) {
                let mask = (u64::MAX >> (64 - m.bfw)) << m.bfo;
                let (v, mut old) = ((self.nd(n).imm() as u64) << m.bfo, [0u8; 8]);
                let size = if m.unit >= 16 {
                    m.unit - 16
                } else {
                    MT_SIZE[m.unit as usize]
                } as usize;
                self.g.link.read(p, &mut old[..size]);
                let new = u64::from_le_bytes(old) & !mask | v & mask;
                self.g.link.write(p, &new.to_le_bytes()[..size]);
            } else {
                return self.err("initializer is not constant");
            }
        } else if self.is_wide(ty) {
            let w = self.to_wide(e, ty)?;
            self.write_static(p, I64, w.n)?;
            self.write_static(p + 8, I64, w.aux)?;
        } else if self.nd(e.n).op == GADDR && self.g.link.address(self.nd(e.n).a) != 0 {
            let from = (self.g.link.address(self.nd(e.n).a))
                .wrapping_add_signed(self.nd(e.n).imm())
                .wrapping_sub(self.g.link.base);
            if e.k != E_MEM
                || t.size < 0
                || !(self.compatible(e.ty & !3, ty & !3) || t.kind == KVECTOR)
                || from >= (BYTES_OF_PROGRAM as i64 - t.size) as u64
            {
                return self.err("bad initializer");
            }
            let l = &mut self.g.link;
            l.replicate(from as u32, p, t.size as usize, Noted::default());
        } else {
            return self.err("initializer is not constant");
        }
        Ok(0)
    }
    fn element(&mut self, l: Level) -> (Ty, i64, Member) {
        let t = self.t(l.ty);
        if matches!(t.kind, KARRAY | KVECTOR) {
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
        if matches!(t.kind, KARRAY | KVECTOR) {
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
    fn designation(&mut self) -> Res<i64> {
        let mut more = 0;
        loop {
            if self.eat(LB)? {
                let i = self.const_int()?;
                more = if self.eat(ELLIPSIS)? {
                    self.const_int()?.saturating_sub(i)
                } else {
                    0
                };
                self.expect(RB)?;
                let t = self.t(self.levels[self.levels.n() - 1].ty);
                if t.kind != KARRAY
                    || i < 0
                    || more < 0
                    || i.saturating_add(more) >= if t.len >= 0 { t.len } else { 1 << 28 }
                {
                    return self.err("bad array designator");
                }
                self.levels.last().i = i;
            } else {
                let old = !self.eat(DOT)?;
                if !self.is_record(self.levels[self.levels.n() - 1].ty)
                    || self.tok.k() != IDENT
                    || !self.designate_member(self.tok.v())
                {
                    return self.err("bad member designator");
                }
                self.next()?;
                if old {
                    self.expect(COLON)?;
                    return Ok(0);
                }
            }
            if self.tok.k() != LB && self.tok.k() != DOT {
                self.eat(ASSIGN)?;
                return Ok(more);
            }
            if more != 0 {
                return self.err("unsupported: range ahead of a designator");
            }
            let (ty, off, _) = self.element(self.levels[self.levels.n() - 1]);
            self.levels.push(Level { ty, off, i: 0 });
        }
    }
    fn clear(&mut self, d: &mut Dest, off: i64, size: i64) {
        if d.at == 0 {
            let a = self.add_off(d.base, off);
            let z = self.zero(a, size);
            self.eval(z);
        } else {
            self.g.link.clear(d.at + off as u32, size as usize, d.noted);
        }
    }
    fn initializer(&mut self, d: &mut Dest, ty: Ty, off: i64, m: Member) -> Res<i64> {
        self.check_depth()?;
        if self.tok.k() != LC {
            let e = self.assignment()?;
            return self.init_store(d, ty, off, m, e);
        }
        self.next()?;
        let t = *self.t(ty);
        if t.kind == KVECTOR
            && t.mt < AGG
            && (d.at == 0 || self.g.options.target.follows_microsoft())
        {
            let e = self.vector_in_braces(ty)?;
            return self.init_store(d, ty, off, m, e);
        }
        if (t.mt < AGG && t.kind != KVECTOR) || self.is_wide(ty) {
            if self.tok.k() == RC {
                let z = rvx(self.iconst(I32, 0), T_INT);
                self.init_store(d, ty, off, m, z)?;
            } else {
                self.initializer(d, ty, off, m)?;
            }
            while self.eat(lex::COMMA)? && self.tok.k() != RC {
                self.assignment()?;
            }
            self.expect(RC)?;
            return Ok(0);
        }
        if off < d.high && t.size > 0 {
            d.revisits = true;
            self.clear(d, off, t.size);
        }
        let base = self.levels.add(Level { ty, off, i: 0 });
        let mut len = 0;
        while self.tok.k() != RC {
            let mut more = 0;
            let nodes = self.ir.nodes.n();
            if self.tok.k() == DOT
                || self.tok.k() == LB
                || (self.tok.k() == IDENT && t.kind != KARRAY && self.peek()?.k() == COLON)
            {
                self.levels.truncate(base + 1);
                more = self.designation()?;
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
                    if self.tok.k() == LC {
                        self.skip_braces()?
                    } else {
                        self.assignment()?;
                    }
                    self.rewind(mark);
                    if !self.eat(lex::COMMA)? {
                        break;
                    }
                    continue;
                }
            }
            let level = self.levels.n() - 1;
            let (mut ety, mut eoff, mut em) = self.element(self.levels[level]);
            let (first_ty, first_off) = (ety, eoff);
            if self.tok.k() == LC {
                self.initializer(d, ety, eoff, em)?;
            } else {
                let e = self.assignment()?;
                if level == base && self.levels[base].i == 0 && self.is_char_array(ty, e) {
                    len = self.init_store(d, ty, off, m, e)?;
                    self.eat(lex::COMMA)?;
                    break;
                }
                loop {
                    let k = self.kind(ety);
                    if k < KARRAY
                        || k == KHALF
                        || self.is_char_array(ety, e)
                        || (k == KVECTOR && e.k != E_COND && self.is_vector(e.ty))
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
                        return self.err("unsupported: empty aggregate without braces");
                    }
                    (ety, eoff, em) = self.element(self.levels[self.levels.n() - 1]);
                }
                self.init_store(d, ety, eoff, em, e)?;
            }
            if more != 0 {
                let size = self.t(first_ty).size;
                self.check_room(d, first_off, size.saturating_mul(more + 1).min(1 << 40))?;
                for i in 1..=more {
                    if d.at == 0 {
                        let (to, from) = (
                            self.add_off(d.base, first_off + i * size),
                            self.add_off(d.base, first_off),
                        );
                        let c = self.copy(to, from, size);
                        self.eval(c);
                    } else {
                        self.clear(d, first_off + i * size, size);
                        let from = d.at + first_off as u32;
                        let to = from + (i * size) as u32;
                        self.g.link.replicate(from, to, size as usize, d.noted);
                    }
                }
                d.revisits = true;
                d.high = d.high.max(first_off + (more + 1) * size);
                self.levels[level].i += more;
            }
            len = len.max(self.levels[base].i + 1);
            self.advance();
            if d.at != 0 && self.depth == 0 {
                self.ir.nodes.truncate(nodes);
            }
            if !self.eat(lex::COMMA)? {
                break;
            }
        }
        self.expect(RC)?;
        self.levels.truncate(base);
        if t.kind == KARRAY && t.len < 0 {
            d.end = d
                .end
                .max(off + len.saturating_mul(self.t(t.base).size).min(1 << 40));
            self.check_room(d, d.end, 0)?;
        }
        Ok(len)
    }
    fn skip_braces(&mut self) -> Res {
        let mut depth = 0;
        loop {
            depth += (self.tok.k() == LC) as i32 - (self.tok.k() == RC) as i32;
            self.next()?;
            if depth == 0 {
                return Ok(());
            }
        }
    }
    pub(crate) fn has_flexible_member(&self, ty: Ty) -> bool {
        let t = self.t(ty);
        t.kind == KSTRUCT && t.n != 0 && self.t(self.members[t.first + t.n - 1].ty).size < 0
    }
    /// Returns the type, which is complete by now.
    pub(crate) fn static_init(&mut self, g: u32, ty: Ty, align: u32) -> Res<Ty> {
        self.require_initializable_type(ty)?;
        let t = *self.t(ty);
        let open = t.size < 0 || self.has_flexible_member(ty);
        let l = &mut self.g.link;
        if open && l.syms[g].fl & G_DEFINED == 0 {
            l.place(g, 0, align as u64, self.init_depth);
        } else if open || !l.place_unless_placed(g, t.size as u64, align as u64, self.init_depth) {
            return self.err(DOES_NOT_FIT);
        }
        let at = (l.syms[g].addr - l.base) as u32;
        l.back(at, l.syms[g].size);
        let mut d = Dest {
            at,
            base: 0,
            covered: 0,
            end: t.size,
            room: l.room_at(l.syms[g].addr),
            high: 0,
            revisits: false,
            constants: 0,
            noted: l.noted(),
        };
        let mark = self.mark();
        self.init_depth += open as u32;
        self.in_static += 1;
        let len = self.initializer(&mut d, ty, 0, NO_MEMBER)?;
        self.in_static -= 1;
        self.init_depth -= open as u32;
        self.rewind(mark);
        if open {
            self.g.link.extend(g, d.end as u64, self.init_depth);
        }
        Ok(if t.size < 0 {
            self.array_of(t.base, len)? | ty & 3
        } else {
            ty
        })
    }
    pub(crate) extern "C" fn local_init(&mut self, l: Ex) -> Res<Ty> {
        let t = *self.t(l.ty);
        if l.k == E_VAR && t.kind == KVECTOR {
            self.next()?;
            let e = self.vector_in_braces(l.ty)?;
            let s = self.assign(l, e)?;
            self.discard(s)?;
            return Ok(l.ty);
        }
        if l.k == E_VAR {
            let mut depth = 0;
            while self.eat(LC)? {
                depth += 1;
            }
            let e = if self.tok.k() == RC {
                rvx(self.iconst(I32, 0), T_INT)
            } else {
                self.assignment()?
            };
            let s = self.assign(l, e)?;
            self.discard(s)?;
            for _ in 0..depth {
                self.eat(lex::COMMA)?;
                self.expect(RC)?;
            }
            return Ok(l.ty);
        }
        let slot = self.stmt(S_NOP, 0, 0, 0);
        let marker = self.f.expr_marker;
        let mut d = Dest {
            at: 0,
            base: l.n,
            covered: 0,
            end: t.size,
            room: 1 << 30,
            high: 0,
            revisits: false,
            constants: 0,
            noted: Noted::default(),
        };
        let len = self.initializer(&mut d, l.ty, 0, NO_MEMBER)?;
        debug_assert!(marker <= slot || self.f.expr_marker > slot);
        let mut ty = l.ty;
        let base = *self.nd(l.n);
        if t.size < 0 {
            ty = self.array_of(t.base, len)? | l.ty & 3;
            self.ir.vars[base.a].size = d.end as u32;
        }
        let size = d.end;
        if size == 0 || (d.covered == size && d.constants <= 12 && !d.revisits) {
            return Ok(ty);
        }
        let many = d.constants > 12 && !d.revisits && base.op == LADDR;
        let mut template = 0;
        if many {
            template = self.g.link.literal_space(size as u64, 16);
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
                        self.write_static(template + a.b - base.b, n.x, n.b)?;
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
        Ok(ty)
    }
    pub(crate) extern "C" fn compound_literal(&mut self, ty: Ty) -> Res<Ex> {
        let t = *self.t(ty);
        if self.depth == 0 || self.in_static != 0 {
            let g = self.g.link.local(b"", false);
            let noted = self.g.link.noted();
            let ty = self.static_init(g, ty, t.align)?;
            if t.kind == KVECTOR && noted == self.g.link.noted() {
                self.g.link.syms[g].fl |= G_CONSTANT;
            }
            return Ok(memx(self.gaddr(g, 0), ty));
        }
        if t.kind == KVECTOR && t.mt < AGG {
            self.next()?;
            let value = self.vector_in_braces(ty)?;
            return Ok(Ex {
                fl: X_TEMP,
                ..value
            });
        }
        self.require_initializable_type(ty)?;
        self.take_from_frame(t.size)?;
        let v = self.block_var(AGG, t.size.max(0) as u32, t.align);
        let l = memx(self.laddr(v, 0), ty);
        let ty = self.local_init(l)?;
        Ok(Ex { ty, ..l })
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
