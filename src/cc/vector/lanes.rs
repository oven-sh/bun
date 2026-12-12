//! Takes vector registers apart and puts them together.
use super::{Registers, UNSIGNED, in_register, size_of};
use crate::asm::*;
use crate::inline::each_child;
use crate::ir::*;
use crate::target::Arch;
use crate::*;

/// By statement and node.
type Known = std::collections::BTreeMap<[u32; 2], Option<i64>>;

/// In a description.
pub(crate) fn letter_for(size: u32) -> char {
    b"bwdqxy"[size.ilog2() as usize] as char
}

impl Tu {
    pub(crate) fn insn(&mut self, ty: u8, description: &str, operands: &[u32]) -> u32 {
        let (arch, base) = (self.arch(), self.args.n());
        let pattern = (self.g.link.patterns).described_by(description.as_bytes(), arch);
        self.args.extend(operands);
        self.instruction_from(pattern.expect("makes sense"), ty, base)
    }

    /// Takes the operands from `args`, and behind them the variables for results.
    pub(crate) fn instruction_from(&mut self, pattern: u32, ty: u8, base: u32) -> u32 {
        let p = self.g.link.patterns.at(pattern);
        let count = p.operands;
        if p.effects & (MEANING | P_KEEPS_BITS) != 0
            && p.effects & MEANING != MEANS_FUNCTION
            && let Some(n) = self.fold_instruction(p.effects, ty, base)
        {
            self.args.truncate(base);
            return n;
        }
        let at = self.ir.extra.n();
        let (mut fl, mut most, mut registers) = (0, 0, [0; 2]);
        for i in 0..count {
            let (n, how) = (
                self.args[base + i],
                self.g.link.patterns.how(p, p.results + i),
            );
            let d = self.nd(n);
            fl |= d.fl & INHERITED;
            most = most.max(d.need());
            if how & H_NUMBER == 0 || d.op != CONST {
                registers[(d.ty > I64) as usize] += 1;
            }
            if how & (H_NUMBER | H_OR_REGISTER) == H_NUMBER && d.op != CONST {
                self.f.flags |= FN_NEEDS_CONSTANTS;
            }
            self.ir.extra.push(n);
        }
        (self.ir.extra).extend(self.args.slice(base + count, self.args.n()));
        self.args.truncate(base);
        if p.results != 0 && self.g.link.patterns.how(p, 0) & H_APART != 0 {
            registers[(ty > I64) as usize] += 1;
        }
        if p.effects & (P_WRITES | P_STAYS) != 0 || p.results > 1 {
            fl |= F_SIDE;
        }
        if p.effects & (P_READS | P_WRITES) != 0 {
            fl |= F_TRAP;
        }
        // What is being computed around it has to make room.
        if registers[0].max(registers[1]) > 3 {
            fl |= F_CALL;
        }
        let need = (most + (count > 1) as u8).max(registers[0]).clamp(1, 15);
        self.mk(INSN, ty, fl | need << 4, 0, pattern, at, count)
    }

    /// The value that an operand of this statement has whenever it runs.
    fn value_in(&mut self, f: &FnIr, statement: u32, n: u32, known: &mut Known) -> Option<i64> {
        if let Some(&value) = known.get(&[statement, n]) {
            return value;
        }
        let value = self.find_value_in(f, statement, n, known);
        known.insert([statement, n], value);
        value
    }

    fn find_value_in(
        &mut self,
        f: &FnIr,
        statement: u32,
        n: u32,
        known: &mut Known,
    ) -> Option<i64> {
        let d = *self.nd(n);
        match d.op {
            _ if self.stack_is_exhausted() => None,
            CONST => Some(d.imm()),
            EXT | SEXT | ZEXT | TRUNC => {
                let value = self.value_in(f, statement, d.a, known)?;
                let n = self.iconst(self.nd(d.a).ty, value);
                let n = match d.op {
                    EXT => self.ext(d.x, n),
                    TRUNC => self.trunc(n),
                    _ => self.widen(n, d.op == ZEXT),
                };
                Some(self.nd(n).imm())
            }
            ADD..=SAR if d.ty <= I64 => {
                let (a, b) = (
                    self.value_in(f, statement, d.a, known)?,
                    self.value_in(f, statement, d.b, known)?,
                );
                let value = self.fold(d.op, d.ty, a, b)?;
                Some(if d.ty == I32 {
                    value as i32 as i64
                } else {
                    value
                })
            }
            VAR if self.ir.vars[d.a].fl & (V_ADDR | V_VOLATILE) == 0 => {
                let sets = |it: &Node| matches!(it.op, SETVAR | POSTSET) && it.a == d.a;
                let is_set_by = |it: &Stmt| it.op == S_EVAL && sets(self.nd(it.a));
                let all = self.ir.stmts.all();
                let at = all[..statement as usize].iter().rposition(is_set_by)?;
                let count = self.ir.nodes.all().iter().filter(|it| sets(it)).count();
                let is_straight = || {
                    count == all.iter().filter(|it| is_set_by(it)).count()
                        && all[at..statement as usize]
                            .iter()
                            .all(|it| it.op != S_LABEL)
                };
                let is_parameter = (0..f.nparams).any(|i| self.ir.extra[f.params + i * 4] == d.a);
                let value = self.nd(all[at].a).b;
                ((count == 1 && !is_parameter) || is_straight())
                    .then(|| self.value_in(f, at as u32, value, known))?
            }
            _ => None,
        }
    }

    fn find_constants_in(&mut self, f: &FnIr, statement: u32, n: u32) {
        let d = *self.nd(n);
        each_child!(d, self.ir.extra, |c| self
            .find_constants_in(f, statement, c));
        if (d.op, d.x) == (ASM, HAS_CODE) && !self.f.template && self.has_holes(d.a) {
            let mut nodes = Vec::new();
            each_child!(d, self.ir.extra, |c| {
                let value = self.value_in(f, statement, c, &mut Known::new());
                nodes.push(value.map_or(c, |it| self.iconst(self.nd(c).ty, it)));
            });
            (self.ir.extra.slice_mut(d.b + 1, d.b + 1 + d.c)).copy_from_slice(&nodes);
            self.ir.nodes[n].a = self.assemble_what_waits(d.a, &nodes);
        }
        if d.op != INSN {
            return;
        }
        let p = self.g.link.patterns.at(d.a);
        for i in 0..d.c {
            let (n, mut known) = (self.ir.extra[d.b + i], Known::new());
            let operand = *self.nd(n);
            if self.g.link.patterns.how(p, p.results + i) & (H_NUMBER | H_OR_REGISTER) == H_NUMBER
                && operand.op != CONST
                && let Some(value) = self.value_in(f, statement, n, &mut known)
            {
                self.ir.extra[d.b + i] = self.iconst(operand.ty, value);
            }
        }
    }

    /// For operands that have to be numbers.
    #[cold]
    pub(crate) fn find_constants(&mut self, f: &FnIr) {
        for i in 0..self.ir.stmts.n() {
            let s = self.ir.stmts[i];
            if !matches!(s.op, S_NOP | S_LABEL | S_JMP | S_SCOPE) {
                self.find_constants_in(f, i, s.a);
            }
        }
    }

    fn lacks_constants_in(&self, n: u32) -> bool {
        let (d, patterns) = (self.nd(n), &self.g.link.patterns);
        let mut does = (d.op, d.x) == (ASM, HAS_CODE) && self.has_holes(d.a);
        for i in 0..d.c * (d.op == INSN) as u32 {
            let p = patterns.at(d.a);
            does |= patterns.how(p, p.results + i) & (H_NUMBER | H_OR_REGISTER) == H_NUMBER
                && self.nd(self.ir.extra[d.b + i]).op != CONST;
        }
        each_child!(d, self.ir.extra, |c| does |= self.lacks_constants_in(c));
        does
    }

    /// The optimizer may find them.
    pub(crate) fn lacks_constants(&self, flags: u32) -> bool {
        flags & (FN_NEEDS_CONSTANTS | FN_TOO_DEEP) == FN_NEEDS_CONSTANTS
            && self.ir.stmts.all().iter().any(|s| match s.op {
                S_NOP | S_LABEL | S_JMP | S_SCOPE => false,
                S_RET2 => self.lacks_constants_in(s.a) || self.lacks_constants_in(s.b),
                _ => self.lacks_constants_in(s.a),
            })
    }

    fn fold_instruction(&mut self, effects: u32, ty: u8, base: u32) -> Option<u32> {
        let first = self.args[base];
        let (d, size) = (*self.nd(first), 1usize << (effects >> SHIFT_OF_SIZE & 7));
        if effects & P_KEEPS_BITS != 0 {
            if d.ty == ty {
                return Some(first);
            } else if self.has_effects(&d, P_KEEPS_BITS) {
                return Some(self.same_bits(self.ir.extra[d.b], ty));
            }
        }
        let last = self.nd(self.args[self.args.n() - 1]);
        let number = (last.op == CONST).then_some(last.b as usize);
        let lanes = (size_of(d.ty) as usize / size).max(1);
        let is_part = effects & MEANING == MEANS_EXTRACT;
        if is_part && ty >= F32 && number.is_some_and(|it| it % lanes == 0) {
            return Some(self.same_bits(first, ty));
        }
        if d.op == LOAD && d.fl & F_VOL == 0 && (is_part || (ty < d.ty && effects & MEANING == 0)) {
            let at = if is_part { number? % lanes * size } else { 0 };
            let mt = if ty == I32 {
                UNSIGNED[size.ilog2() as usize]
            } else {
                ty
            };
            let address = self.add_off(d.a, at as i64);
            let n = self.load(mt, address, false);
            self.ir.nodes[n].c = if mt >= V128 { d.c } else { 0 };
            let known = self.bytes_of_constant(n);
            return Some(known.map_or(n, |it| self.value_of_bytes(mt, &it)));
        }
        let mut bytes = self.bytes_of_constant(first)?;
        match effects & MEANING {
            MEANS_SPLAT => (size..64).for_each(|i| bytes[i] = bytes[i - size]),
            MEANS_FIRST => bytes[size..].fill(0),
            MEANS_EXTRACT => {
                let at = number? % lanes * size;
                bytes.copy_within(at..at + size, 0);
                bytes[size..].fill(0);
            }
            MEANS_INSERT | MEANS_JOIN => {
                let other = self.bytes_of_constant(self.args[base + 1])?;
                let lane = match effects & MEANING {
                    MEANS_JOIN => 1,
                    _ => number? % lanes,
                };
                bytes[lane * size..][..size].copy_from_slice(&other[..size]);
            }
            _ => {}
        }
        Some(self.value_of_bytes(ty, &bytes))
    }

    fn has_effects(&self, d: &Node, effects: u32) -> bool {
        d.op == INSN && self.g.link.patterns.at(d.a).effects & effects != 0
    }

    pub(crate) fn value_of_bytes(&mut self, mt: u8, bytes: &[u8]) -> u32 {
        let (bytes, mut low) = (&bytes[..size_of(mt) as usize], [0; 8]);
        if mt <= F64 {
            low[..bytes.len()].copy_from_slice(bytes);
            let n = self.iconst(I64, i64::from_le_bytes(low));
            return self.from_bits(n, mt);
        }
        if let first @ (0 | 255) = bytes[0]
            && bytes.iter().all(|&it| it == first)
        {
            let all = first as i8 as u32;
            return self.mk(FCONST, mt, 0x10, 0, 0, all, all);
        }
        let at = self.g.link.string(bytes, bytes.len() as u64);
        let address = self.gaddr(0, at as i64);
        let n = self.load(mt, address, false);
        self.ir.nodes[n].fl &= !F_TRAP;
        self.ir.nodes[n].c = ALIGNED;
        n
    }

    /// A node that may be used any number of times.
    pub(crate) fn rereadable(&mut self, n: u32) -> u32 {
        let d = *self.nd(n);
        let is_cheap = |it: &Self, n: u32| it.is_simple(n) || it.nd(n).op == FCONST;
        if is_cheap(self, n)
            || (self.has_effects(&d, P_KEEPS_BITS) && is_cheap(self, self.ir.extra[d.b]))
            || self.bytes_of_constant(n).is_some()
        {
            return n;
        }
        self.stash(n)
    }

    /// What there is more is undefined.
    pub(crate) fn same_bits(&mut self, n: u32, to: u8) -> u32 {
        let (d, to) = (*self.nd(n), vt_of(to));
        match (d.ty, to) {
            _ if d.ty == to => n,
            (I32, I64) => self.widen(n, true),
            (I64, I32) => self.trunc(n),
            (..=I64, _) => {
                let n = match d.op {
                    LOAD if d.x == d.ty && d.fl & F_VOL == 0 => self.load(d.ty + 2, d.a, false),
                    BITCAST => d.a,
                    _ => self.from_bits(n, d.ty + 2),
                };
                self.same_bits(n, to)
            }
            (_, ..=I64) => {
                let n = self.same_bits(n, to + 2);
                match *self.nd(n) {
                    d if d.op == LOAD && d.fl & F_VOL == 0 => self.load(to, d.a, false),
                    d if d.op == BITCAST => d.a,
                    _ => self.raw_bits(n),
                }
            }
            _ => self.insn(to, "=tk ", &[n]),
        }
    }

    pub(super) fn source_of_splat(&mut self, n: u32, mt: u8) -> Option<u32> {
        let d = *self.nd(n);
        if self.has_effects(&d, P_KEEPS_BITS) {
            return self.source_of_splat(self.ir.extra[d.b], mt);
        }
        let effects = (d.op == INSN).then(|| self.g.link.patterns.at(d.a).effects)?;
        let source = self.ir.extra[d.b];
        (effects & MEANING == MEANS_SPLAT
            && 1 << (effects >> SHIFT_OF_SIZE & 7) == size_of(mt)
            && self.nd(source).ty == vt_of(mt))
        .then_some(source)
    }

    /// No more than 16 bytes, of scalars of one type. What is missing is zero.
    pub(super) fn register_from(&mut self, size: u32, mt: u8, values: &[u32]) -> u32 {
        let (ty, each) = (in_register(size), size_of(mt) as usize);
        let (mut bytes, mut unknown) = ([0; 16], Vec::new());
        for (i, &n) in values.iter().enumerate() {
            match self.bytes_of_constant(n) {
                Some(known) => bytes[i * each..][..each].copy_from_slice(&known[..each]),
                None => unknown.push(i),
            }
        }
        let first = *self.nd(values[0]);
        let is_full = unknown.len() * each == size as usize;
        let is_first = |&n: &u32| {
            let d = self.nd(n);
            self.is_simple(n) && (d.op, d.a, d.b, d.c) == (first.op, first.a, first.b, first.c)
        };
        if is_full && values.iter().all(is_first) {
            return self.registers().splat(ty, mt, values[0]);
        }
        let mut n = if is_full {
            unknown.remove(0);
            self.same_bits(values[0], ty)
        } else if bytes == [0; 16] && unknown.first() == Some(&0) && each >= 4 {
            unknown.remove(0);
            self.registers().with_zeros(ty, mt, values[0])
        } else {
            self.value_of_bytes(ty, &bytes)
        };
        for i in unknown {
            n = self.registers().with_lane(n, mt, i as u32, values[i]);
        }
        n
    }

    /// The part with this number, of those that have this type.
    pub(crate) fn lane(&mut self, n: u32, mt: u8, i: u32) -> u32 {
        let ty = self.nd(n).ty;
        if ty > I64 || mt > F64 {
            return self.registers().lane(n, mt, i);
        }
        let shift = self.iconst(I32, (i * size_of(mt) * 8) as i64);
        let n = self.bin(ir::SHR, ty, n, shift);
        self.from_bits(n, mt)
    }
}

impl dyn Registers + '_ {
    /// The same few bytes over and over.
    pub(crate) fn repeated(&mut self, ty: u8, unit: &[u8]) -> u32 {
        let bytes: [u8; 64] = core::array::from_fn(|i| unit[i % unit.len()]);
        self.value_of_bytes(ty, &bytes)
    }

    /// The part with this number, of those that have this type.
    pub(crate) fn lane(&mut self, n: u32, mt: u8, i: u32) -> u32 {
        let (ty, size) = (self.type_of(n), size_of(mt));
        if i == 0 {
            let n = self.same_bits(n, mt);
            return if mt < I32 { self.ext(mt, n) } else { n };
        } else if ty > V128 && (mt < V128 || self.arch() == Arch::Arm64) {
            let n = self.lane(n, V128, i * size / 16);
            return self.lane(n, mt, i % (16 / size));
        }
        let description = match (self.arch(), mt) {
            (Arch::X64, I8 | U8) => "=rieb ~pextrb %2,%x1,%k0",
            (Arch::X64, I16 | U16) => "=riew ~pextrw %2,%x1,%k0",
            (Arch::X64, I32) => "=ried ~pextrd %2,%x1,%k0",
            (Arch::X64, I64) => "=rieq ~pextrq %2,%x1,%q0",
            (Arch::X64, F32) => "=ried ~pshufd %2,%1,%0",
            (Arch::X64, F64) => "=rieq ~pshufd $238,%1,%0",
            (Arch::X64, V128) if ty == V256 => "=riex vextractf128 %2,%1,%0",
            (Arch::X64, V128) => "=riex vextractf32x4 %2,%1,%0",
            (Arch::X64, _) => "=riey vextractf64x4 %2,%1,%0",
            (_, I8 | U8) => "=rieb umov %w0,%1.b[%2]",
            (_, I16 | U16) => "=riew umov %w0,%1.h[%2]",
            (_, I32) => "=ried umov %w0,%1.s[%2]",
            (_, I64) => "=rieq umov %x0,%1.d[%2]",
            (_, F32) => "=ried mov %s0,%1.s[%2]",
            _ => "=rieq mov %d0,%1.d[%2]",
        };
        let i = self.number(i as i64);
        let n = self.insn(vt_of(mt), description, &[n, i]);
        if mt < I32 { self.ext(mt, n) } else { n }
    }

    /// If the register is wider than 128 bits and the part is narrower, `n` is read twice.
    pub(crate) fn with_lane(&mut self, n: u32, mt: u8, i: u32, new: u32) -> u32 {
        let (ty, size) = (self.type_of(n), size_of(mt));
        if ty > V128 && mt < V128 {
            let part = self.lane(n, V128, i * size / 16);
            let part = self.with_lane(part, mt, i % (16 / size), new);
            return self.with_lane(n, V128, i * size / 16, part);
        }
        let description = match (self.arch(), mt) {
            (Arch::X64, I8 | U8) => "=0oipb ~pinsrb %3,%k2,[%1,]%0",
            (Arch::X64, I16 | U16) => "=0oipw ~pinsrw %3,%k2,[%1,]%0",
            (Arch::X64, I32) => "=0oipd ~pinsrd %3,%2,[%1,]%0",
            (Arch::X64, I64) => "=0oipq ~pinsrq %3,%2,[%1,]%0",
            (Arch::X64, F32) => "=0oipd ~insertps $%c3<<4,%2,[%1,]%0",
            (Arch::X64, F64) if i == 0 => "=0Oipq ~movlps %2,[%1,]%0|~movsd %2,[%1,]%0",
            (Arch::X64, F64) => "=0Oipq ~movhps %2,[%1,]%0|~movlhps %2,[%1,]%0",
            (Arch::X64, V128) if ty == V256 => "=roipx vinsertf128 %3,%2,%1,%0",
            (Arch::X64, V128) => "=roipx vinsertf32x4 %3,%2,%1,%0",
            (Arch::X64, _) => "=roipy vinsertf64x4 %3,%2,%1,%0",
            (_, I8 | U8) => "=tripb mov %0.b[%3],%w2",
            (_, I16 | U16) => "=tripw mov %0.h[%3],%w2",
            (_, I32) => "=tripd mov %0.s[%3],%w2",
            (_, I64) => "=tripq mov %0.d[%3],%x2",
            (_, F32) => "=tRipd mov %0.s[%3],%2.s[0]",
            _ => "=tRipq mov %0.d[%3],%2.d[0]",
        };
        let i = self.number(i as i64);
        self.insn(ty, description, &[n, new, i])
    }

    /// Of two halves, each of so many bytes.
    pub(crate) fn join(&mut self, low: u32, high: u32, size: u32) -> u32 {
        let ty = in_register(size * 2);
        if self.type_of(high) == I64 {
            let low = self.same_bits(low, ty);
            return self.with_lane(low, I64, 1, high);
        }
        let description = match (self.arch(), size) {
            (Arch::X64, 1) => "=0rjb ~punpcklbw %2,[%1,]%0",
            (Arch::X64, 2) => "=0rjw ~punpcklwd %2,[%1,]%0",
            (Arch::X64, 4) => "=0Ojd ~insertps $16,%2,[%1,]%0|~unpcklps %2,[%1,]%0",
            (Arch::X64, 8) => "=0Ojq ~movhps %2,[%1,]%0|~movlhps %2,[%1,]%0",
            (Arch::X64, 16) => "=rojx vinsertf128 $1,%2,%t1,%0",
            (Arch::X64, _) => "=rojy vinsertf64x4 $1,%2,%g1,%0",
            (_, 1) => "=rrjb zip1 %0.8b,%1.8b,%2.8b",
            (_, 2) => "=rrjw zip1 %0.4h,%1.4h,%2.4h",
            (_, 4) => "=rrjd zip1 %0.2s,%1.2s,%2.2s",
            _ => "=rrjq zip1 %0.2d,%1.2d,%2.2d",
        };
        self.insn(ty, description, &[low, high])
    }

    /// A scalar in every lane.
    pub(crate) fn splat(&mut self, ty: u8, mt: u8, scalar: u32) -> u32 {
        if size_of(mt) == size_of(ty) {
            return self.same_bits(scalar, ty);
        }
        match self.arch() {
            Arch::X64 => self.splat_on_x64(ty, mt, scalar),
            Arch::Arm64 => {
                let (letter, lanes) = (
                    letter_for(size_of(mt)),
                    super::arm64::lanes(ty, size_of(mt)),
                );
                let from = [
                    "%w1", "%w1", "%w1", "%w1", "%w1", "%x1", "%1.s[0]", "%1.d[0]",
                ];
                let text = format!("=rs{letter} dup %0.{lanes},{}", from[mt as usize]);
                self.insn(ty, &text, &[scalar])
            }
        }
    }

    /// A scalar of four or eight bytes in the first lane.
    pub(crate) fn with_zeros(&mut self, ty: u8, mt: u8, scalar: u32) -> u32 {
        if mt == F32 && self.is_load(scalar) {
            let bits = self.same_bits(scalar, I32);
            return self.with_zeros(ty, I32, bits);
        }
        let description = match (self.arch(), mt) {
            (Arch::X64, I32) => "=ofd ~movd %1,%x0",
            (Arch::X64, F32) => "=0fd ~insertps $14,%1,[%1,]%0",
            (Arch::X64, _) => "=ofq ~movq %1,%x0",
            (_, I32) => "=rfd fmov %s0,%w1",
            (_, I64) => "=rfq fmov %d0,%x1",
            (_, F32) => "=rfd fmov %s0,%s1",
            _ => "=rfq fmov %d0,%d1",
        };
        self.insn(ty, description, &[scalar])
    }
}
