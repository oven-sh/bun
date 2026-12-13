use crate::abi::*;
use crate::decl::Spec;
use crate::features::{AVX, AVX512F, Features, TRAPS, WRAPS};
use crate::float::{Format, Literal, LongDouble};
use crate::ir::{self, *};
use crate::lex::{self, *};
use crate::link::{G_DEFINED, G_HOLDS_ADDRESSES, G_WEAK, area_near};
use crate::pp::{At, names_no_character};
use crate::program::Assumed;
use crate::sequence::Argument;
use crate::stmt::{LastCall, Mark};
use crate::target::{Arch, Convention, System};
use crate::types::*;
use crate::util::*;
use crate::*;
use core::cmp::Ordering;

#[derive(Copy, Clone, PartialEq, Eq)]
#[allow(non_camel_case_types)]
#[repr(u8)]
pub(crate) enum Kind {
    E_RV,
    E_MEM,  // n: the address
    E_VAR,  // n: the variable, aux: its value if that is known for good
    E_COND, // n decides what the jumps to `aux` (true) and `ty` (false) have not
    E_PAIR, // 128 bits, or a complex number: n and aux, both without effects
    E_REG,  // n: the register, which is a global variable
}
pub(crate) use Kind::*;
pub(crate) const X_TEMP: u8 = 1;
pub(crate) const X_LIKELY: u8 = 2;
pub(crate) const X_UNLIKELY: u8 = 4;
pub(crate) const X_NORETURN: u8 = 8;
pub(crate) const X_TWICE: u8 = 16;
/// Of an object in memory, as the two above are of functions: a literal, or the value of statements.
pub(crate) const X_MADE_HERE: u8 = 8;
pub(crate) const X_NO_LVALUE: u8 = 16;
pub(crate) const X_STRING: u8 = 32;
/// Of a function whose name has begun with `__builtin_`.
pub(crate) const X_BUILT_IN: u8 = 32;
pub(crate) const X_BITFIELD: u8 = 64;
const X_FOLDED: u8 = 128;
/// In `bfw` of a condition.
pub(crate) const IS_LONG: u8 = 1;
pub(crate) const MOST_BYTES_COPIED_BY_CHOICE: i64 = 32;

#[derive(Copy, Clone)]
#[repr(C, align(8))]
pub(crate) struct Ex {
    pub(crate) n: u32,
    pub(crate) ty: Ty,
    pub(crate) aux: u32,
    pub(crate) k: Kind,
    pub(crate) fl: u8,
    pub(crate) bfo: u8,
    pub(crate) bfw: u8,
}
#[inline(always)]
pub(crate) fn rvx(n: u32, ty: Ty) -> Ex {
    Ex {
        n,
        ty,
        aux: 0,
        k: E_RV,
        fl: 0,
        bfo: 0,
        bfw: 0,
    }
}
#[inline(always)]
pub(crate) fn memx(n: u32, ty: Ty) -> Ex {
    Ex {
        n,
        ty,
        aux: 0,
        k: E_MEM,
        fl: 0,
        bfo: 0,
        bfw: 0,
    }
}
/// With a sign or without.
pub(crate) fn has_64_bits(v: i128) -> bool {
    (i64::MIN as i128..=u64::MAX as i128).contains(&v)
}
/// The result is the same however numbers are rounded, and raises nothing.
fn is_exact(op: u8, ty: u8, x: f64, y: f64) -> bool {
    let is_product = |a: f64, b: f64, of_both: f64| {
        let [a, b, of_both] = [a, b, of_both].map(|it| LongDouble::from_f64(Format::QUADRUPLE, it));
        a.mul(b).to_bytes() == of_both.to_bytes()
    };
    let (v, is_exact) = match op {
        ADD => (x + y, x + y - x == y && x + y - y == x && x != -y),
        SUB => (x - y, x - y - x == -y && x - y + y == x && x != y),
        MUL => (x * y, is_product(x, y, x * y)),
        _ => (x / y, is_product(x / y, y, x)),
    };
    is_exact && v.is_finite() && y.is_finite() && (ty != F32 || v as f32 as f64 == v)
}
pub(crate) extern "C" fn pair(n: u32, aux: u32, ty: Ty) -> Ex {
    Ex {
        k: E_PAIR,
        aux,
        ..rvx(n, ty & !3)
    }
}
/// What the value of a `const` variable and the like add to `folds`, and what a comma adds. All else adds one.
const READS_CONSTANT: u32 = 1 << 16;
const IS_BEHIND_COMMA: u32 = 1 << 24;
pub(crate) fn has_only_read_constants(folds: u32, before: u32) -> bool {
    folds % READS_CONSTANT == before % READS_CONSTANT
}
impl Ex {
    #[inline(always)]
    pub(crate) fn is_only_value(self) -> bool {
        self.fl & X_NO_LVALUE != 0 || self.fl & (X_TEMP | X_MADE_HERE) == X_TEMP
    }
}
#[inline(always)]
pub(crate) fn member_at(n: u32, ty: Ty, m: Member) -> Ex {
    Ex {
        n,
        ty,
        aux: (m.unit & !FITS_ITS_TYPE) as u32,
        k: E_MEM,
        fl: if m.is_bf { X_BITFIELD } else { 0 },
        bfo: m.bfo,
        bfw: m.bfw,
    }
}
static PREC: [u8; 256] = {
    let mut t = [0u8; 256];
    t[STAR as usize] = 10;
    t[SLASH as usize] = 10;
    t[PERCENT as usize] = 10;
    t[PLUS as usize] = 9;
    t[MINUS as usize] = 9;
    t[lex::SHL as usize] = 8;
    t[lex::SHR as usize] = 8;
    t[LT as usize] = 7;
    t[GT as usize] = 7;
    t[LE as usize] = 7;
    t[GE as usize] = 7;
    t[EQ as usize] = 6;
    t[NE as usize] = 6;
    t[AMP as usize] = 5;
    t[CARET as usize] = 4;
    t[BAR as usize] = 3;
    t[ANDAND as usize] = 2;
    t[OROR as usize] = 1;
    t
};
#[inline(always)]
pub(crate) fn prec(k: u8) -> u8 {
    PREC[k as usize]
}
/// Of the same size.
fn as_integer(mt: u8) -> u8 {
    if mt >= F32 { mt - 2 } else { mt }
}
pub(crate) fn fold_cmp(cc: u8, ty: u8, a: i64, b: i64) -> bool {
    let (ua, ub) = if ty == I32 {
        (a as u32 as u64, b as u32 as u64)
    } else {
        (a as u64, b as u64)
    };
    match cc {
        C_EQ => a == b,
        C_NE => a != b,
        C_LT => a < b,
        C_GE => a >= b,
        C_LE => a <= b,
        C_GT => a > b,
        C_B => ua < ub,
        C_AE => ua >= ub,
        C_BE => ua <= ub,
        _ => ua > ub,
    }
}
static SWAPPED: [u8; 12] = [
    C_EQ, C_NE, C_GT, C_LE, C_GE, C_LT, C_A, C_BE, C_AE, C_B, C_UNORD, C_ORD,
];

impl Tu {
    // ---- nodes
    #[inline(always)]
    pub(crate) fn nd(&self, n: u32) -> &Node {
        &self.ir.nodes[n]
    }
    #[inline(always)]
    pub(crate) fn mk(&mut self, op: u8, ty: u8, fl: u8, x: u8, a: u32, b: u32, c: u32) -> u32 {
        self.ir.nodes.add(Node {
            op,
            ty,
            fl,
            x,
            a,
            b,
            c,
        })
    }
    #[inline(always)]
    pub(crate) fn iconst(&mut self, ty: u8, v: i64) -> u32 {
        let v = if ty == I32 { v as i32 as i64 } else { v };
        self.mk(CONST, ty, 0, 0, 0, v as u32, (v >> 32) as u32)
    }
    pub(crate) fn fconst(&mut self, ty: u8, v: f64) -> u32 {
        let v = if ty == F32 { v as f32 as f64 } else { v };
        let b = v.to_bits();
        self.mk(FCONST, ty, 0x10, 0, 0, b as u32, (b >> 32) as u32)
    }
    pub(crate) fn fval(&self, n: u32) -> f64 {
        f64::from_bits(self.nd(n).imm() as u64)
    }
    #[inline(always)]
    pub(crate) fn is_const(&self, n: u32) -> bool {
        self.nd(n).op == CONST
    }
    #[inline(always)]
    pub(crate) fn un(&mut self, op: u8, ty: u8, x: u8, a: u32) -> u32 {
        let fl = self.nd(a).fl;
        self.mk(op, ty, fl & INHERITED | (fl & 0xf0).max(0x10), x, a, 0, 0)
    }
    #[inline(always)]
    fn fl2(&self, a: u32, b: u32) -> u8 {
        let (fa, fb) = (self.nd(a).fl, self.nd(b).fl);
        let (na, nb) = (fa >> 4, fb >> 4);
        let need = if na == nb {
            (na + 1).min(15)
        } else {
            na.max(nb)
        };
        (fa | fb) & INHERITED | need << 4
    }
    pub(crate) fn mk2(&mut self, op: u8, ty: u8, fl: u8, x: u8, a: u32, b: u32, c: u32) -> u32 {
        let fl = self.fl2(a, b) | fl;
        self.mk(op, ty, fl, x, a, b, c)
    }
    #[inline(always)]
    pub(crate) fn var_node(&mut self, v: u32) -> u32 {
        let w = self.f.weight;
        let d = &mut self.ir.vars[v];
        d.weight = d.weight.saturating_add(w);
        let (mt, vol) = (d.mt, d.fl & V_VOLATILE);
        self.mk(
            VAR,
            vt_of(mt),
            if vol != 0 { F_SIDE } else { 0 },
            mt,
            v,
            0,
            0,
        )
    }
    #[inline(always)]
    pub(crate) fn set_var(&mut self, v: u32, val: u32) -> u32 {
        self.ir.vars[v].weight = self.ir.vars[v].weight.saturating_add(self.f.weight);
        let d = *self.nd(val);
        let mt = self.ir.vars[v].mt;
        self.mk(
            SETVAR,
            d.ty,
            d.fl & INHERITED | F_SIDE | (d.fl & 0xf0).max(0x10),
            mt,
            v,
            val,
            0,
        )
    }
    pub(crate) fn laddr(&mut self, v: u32, off: i32) -> u32 {
        self.ir.vars[v].fl |= V_ADDR;
        self.ir.vars[v].addrs += 1;
        self.mk(LADDR, I64, 0, 0, v, off as u32, 0)
    }
    #[inline(always)]
    pub(crate) fn escapes(&mut self, n: u32) {
        if self.nd(n).op == LADDR {
            let v = self.nd(n).a;
            self.ir.vars[v].fl |= V_ESCAPES;
        }
    }
    pub(crate) fn gaddr(&mut self, g: u32, off: i64) -> u32 {
        self.mk(GADDR, I64, 0, 0, g, off as u32, (off >> 32) as u32)
    }
    #[inline(always)]
    pub(crate) fn load(&mut self, mt: u8, addr: u32, vol: bool) -> u32 {
        let d = self.nd(addr);
        let is_there = match d.op {
            LADDR => d.b < self.ir.vars[d.a].size,
            GADDR => (self.g.link).is_there(d.a, d.imm() as u64, MT_SIZE[mt as usize] as u64),
            _ => false,
        };
        let trap = if is_there { 0 } else { F_TRAP };
        let fl = d.fl & INHERITED
            | (d.fl & 0xf0).max(0x10)
            | trap
            | if vol { F_SIDE | F_VOL } else { 0 };
        self.mk(LOAD, vt_of(mt), fl, mt, addr, 0, 0)
    }
    /// With acquire or sequentially consistent order.
    #[cold]
    pub(crate) fn load_atomic(&mut self, mt: u8, addr: u32) -> u32 {
        let n = self.load(as_integer(mt), addr, true);
        self.ir.nodes[n].c = ORDERED;
        self.bits_as(mt, n)
    }
    /// With release or sequentially consistent order. The node has no value.
    #[cold]
    pub(crate) fn store_atomic(&mut self, mt: u8, addr: u32, v: u32, only_releases: bool) -> u32 {
        let mt = as_integer(mt);
        let v = self.bits_as(mt, v);
        if !only_releases && self.g.options.target.arch == Arch::X64 {
            let fl = F_SIDE | F_TRAP | 0x30;
            return self.mk2(ATOMIC, vt_of(mt), fl, mt, addr, v, NOP as u32);
        }
        let n = self.store(mt, addr, v, true);
        self.ir.nodes[n].c = ORDERED;
        n
    }
    pub(crate) fn bits_as(&mut self, mt: u8, n: u32) -> u32 {
        if self.nd(n).ty == vt_of(mt) {
            return n;
        }
        self.un(BITCAST, mt, 0, n)
    }
    /// With the strongest order.
    #[cold]
    fn access_atomic(&mut self, name: &[u8], l: Ex, value: Option<Ex>) -> Res<Ex> {
        let (p, order) = (self.address_of(l)?, rvx(self.iconst(I32, 5), T_INT));
        let args = [Some(self.kept_value(p)?), value, Some(order)];
        self.apply_generic(name, None, args.into_iter().flatten().collect())
    }
    #[cold]
    extern "C" fn store_large_atomic(&mut self, l: Ex, r: Ex) -> Res<Ex> {
        let l = memx(self.stash(l.n), l.ty);
        let r = self.cast(r, self.without_atomic(l.ty))?;
        let mut r = self.kept_value(r)?;
        if r.k == E_MEM && r.fl & X_TEMP == 0 {
            let copy = memx(self.address_of_temp(r.ty), r.ty & !3);
            let s = self.assign(copy, r)?;
            self.discard(s)?;
            r = copy;
        }
        let s = self.access_atomic(b"__atomic_store_n", l, Some(r))?;
        self.discard(s)?;
        Ok(Ex { fl: X_TEMP, ..r })
    }
    /// For what no instruction does.
    #[cold]
    extern "C" fn update_atomic(&mut self, l: Ex, k: u8, r: Ex, post: bool) -> Res<Ex> {
        let p = self.address_of(l)?;
        let args = vec![self.kept_value(p)?, self.kept_value(r)?];
        let new = format!("o.y{}b", SPELL[k as usize]);
        let name: &[u8] = match post {
            true => b"__bun_cc_fetch_update",
            false => b"__bun_cc_update_fetch",
        };
        self.apply_generic(name, Some(new.as_bytes()), args)
    }
    pub(crate) fn store(&mut self, mt: u8, addr: u32, val: u32, vol: bool) -> u32 {
        let ty = self.nd(val).ty;
        self.mk2(
            STORE,
            ty,
            F_SIDE | F_TRAP | if vol { F_VOL } else { 0 },
            mt,
            addr,
            val,
            0,
        )
    }
    pub(crate) fn comma(&mut self, a: u32, b: u32) -> u32 {
        if self.nd(a).fl & F_SIDE == 0 {
            return b;
        }
        let (fa, d) = (self.nd(a).fl, *self.nd(b));
        self.mk(
            ir::COMMA,
            d.ty,
            (fa | d.fl) & INHERITED | (fa & 0xf0).max(d.fl & 0xf0).max(0x10),
            0,
            a,
            b,
            0,
        )
    }
    #[inline(always)]
    pub(crate) fn add_off(&mut self, a: u32, off: i64) -> u32 {
        if off == 0 {
            return a;
        }
        let d = *self.nd(a);
        match d.op {
            LADDR if off.wrapping_add(d.b as i32 as i64).unsigned_abs() < 1 << 30 => {
                self.mk(LADDR, I64, 0, 0, d.a, d.b.wrapping_add(off as u32), 0)
            }
            GADDR if d.a == 0 && area_near(d.imm().wrapping_add(off)) != area_near(d.imm()) => {
                let g = self.g.link.symbol_at(d.imm() as u32);
                self.gaddr(g, off)
            }
            GADDR => self.gaddr(d.a, d.imm().wrapping_add(off)),
            CONST => self.iconst(d.ty, d.imm().wrapping_add(off)),
            ADD if self.is_const(d.b) => {
                let c = self.nd(d.b).imm().wrapping_add(off);
                self.add_off(d.a, if d.ty == I32 { c as i32 as i64 } else { c })
            }
            _ => {
                let c = self.iconst(d.ty, off);
                self.mk(
                    ADD,
                    d.ty,
                    d.fl & INHERITED | (d.fl & 0xf0).max(0x10),
                    0,
                    a,
                    c,
                    0,
                )
            }
        }
    }
    #[inline(never)]
    pub(crate) fn fold(&mut self, op: u8, ty: u8, a: i64, b: i64) -> Option<i64> {
        let w = ty == I64;
        let (ua, ub) = if w {
            (a as u64, b as u64)
        } else {
            (a as u32 as u64, b as u32 as u64)
        };
        let s = (b & if w { 63 } else { 31 }) as u32;
        Some(match op {
            ADD => a.wrapping_add(b),
            SUB => a.wrapping_sub(b),
            MUL => a.wrapping_mul(b),
            AND => a & b,
            OR => a | b,
            XOR => a ^ b,
            DIV | MOD | UDIV | UMOD if b == 0 => return None,
            DIV => a.wrapping_div(b),
            MOD => a.wrapping_rem(b),
            UDIV => (ua / ub) as i64,
            UMOD => (ua % ub) as i64,
            ir::SHL => a << s,
            ir::SHR => (ua >> s) as i64,
            SAR => a >> s,
            MULHI => ((a as i128 * b as i128) >> 64) as i64,
            UMULHI => ((ua as u128 * ub as u128) >> 64) as i64,
            _ => return None,
        })
    }
    fn fold_float(&mut self, op: u8, ty: u8, x: f64, y: f64) -> u32 {
        let mut v = match op {
            ADD => x + y,
            SUB => x - y,
            MUL => x * y,
            _ => x / y,
        };
        if v.is_nan() && !x.is_nan() && !y.is_nan() {
            let is_negative =
                self.g.options.target.default_nan_is_negative() && !self.is_outside_of_code();
            v = f64::from_bits((is_negative as u64) << 63 | 0x7ff8 << 48);
        }
        self.note_fold();
        self.fconst(ty, v)
    }
    /// The value is known, but C does not call it an integer constant expression.
    fn note_fold(&mut self) {
        self.f.folds = self.f.folds.wrapping_add(READS_CONSTANT);
    }
    /// The rounding mode is not known, and the program may look at the exceptions.
    #[inline(always)]
    pub(crate) fn is_strict(&self) -> bool {
        self.f.flags & FN_STRICT != 0 && !self.is_outside_of_code()
    }
    /// Where a constant is called for, numbers are rounded as at the start of the program.
    fn without_strictness<T>(&mut self, read: impl FnOnce(&mut Tu) -> T) -> T {
        let strict = self.f.flags & FN_STRICT;
        self.f.flags &= !FN_STRICT;
        let it = self.wanting_constant(read);
        self.f.flags |= strict;
        it
    }
    pub(crate) fn wanting_constant<T>(&mut self, read: impl FnOnce(&mut Tu) -> T) -> T {
        let outer = core::mem::replace(&mut self.f.wants_constant, true);
        let it = read(self);
        self.f.wants_constant = outer;
        it
    }
    /// ARM64 has no instructions for `long double`.
    #[inline(always)]
    pub(crate) fn effects_of_computing(&mut self, ty: u8) -> u8 {
        if ty <= I64 {
            return 0;
        }
        let stays = self.is_strict() as u8 * (F_SIDE | F_VOL);
        match ty == F80 && self.convention == Convention::Aapcs {
            true => stays | self.note_call(),
            false => stays,
        }
    }
    /// Of a tree that takes one register, so that it goes on at one side only.
    fn may_raise_exception(&self, mut n: u32) -> bool {
        let computes = |n: u32| (ADD..=BITCAST).contains(&self.nd(n).op);
        while self.nd(n).ty <= I64 && computes(n) {
            let d = self.nd(n);
            let has_two = matches!(d.op, ADD..=UMULHI | CMP);
            let goes_on =
                computes(d.b * has_two as u32) || self.nd(d.b * has_two as u32).op == INSN;
            n = if goes_on { d.b } else { d.a };
        }
        self.nd(n).ty > I64 || self.nd(n).op == INSN
    }
    fn may_fold_to_integer(&self, ty: u8, v: f64) -> bool {
        !self.is_strict() || v.abs() < (1u64 << (MT_SIZE[ty as usize] * 8 - 1)) as f64
    }
    /// From or to a floating point number.
    pub(crate) fn convert(&mut self, op: u8, ty: u8, a: u32) -> u32 {
        if let Some(known) = self.known_long_double(a) {
            let v = match ty {
                F32 => known.to_f32() as f64,
                _ => known.to_f64(),
            };
            let back = LongDouble::from_f64(known.format(), v);
            if op != F2F && self.may_fold_to_integer(ty, v) {
                return self.iconst(ty, known.to_integer(64) as i64);
            } else if op == F2F && (!self.is_strict() || back.to_bytes() == known.to_bytes()) {
                return self.fconst(ty, v);
            }
        }
        let effects = self.effects_of_computing(ty.max(self.nd(a).ty));
        let n = self.un(op, ty, 0, a);
        self.ir.nodes[n].fl |= effects;
        n
    }
    pub(crate) fn bin(&mut self, mut op: u8, ty: u8, mut a: u32, mut b: u32) -> u32 {
        let (oa, ob) = (self.nd(a).op, self.nd(b).op);
        if oa == CONST {
            if ob == CONST {
                if let Some(v) = self.fold(op, ty, self.nd(a).imm(), self.nd(b).imm()) {
                    return self.iconst(ty, v);
                }
            } else if matches!(op, ADD | MUL | AND | OR | XOR) {
                std::mem::swap(&mut a, &mut b);
            }
        } else if oa == FCONST
            && ob == FCONST
            && ty != F80
            && (!self.is_strict() || is_exact(op, ty, self.fval(a), self.fval(b)))
        {
            return self.fold_float(op, ty, self.fval(a), self.fval(b));
        } else if op == SUB
            && oa == ob
            && (oa == GADDR || oa == LADDR)
            && self.nd(a).a == self.nd(b).a
        {
            let d = if oa == GADDR {
                self.nd(a).imm().wrapping_sub(self.nd(b).imm())
            } else {
                self.nd(a).b as i32 as i64 - self.nd(b).b as i32 as i64
            };
            return self.iconst(ty, d);
        } else if (op, oa, ob) == (SUB, TRUNC, TRUNC) && self.is_outside_of_code() {
            let whole = self.bin(SUB, I64, self.nd(a).a, self.nd(b).a);
            return self.trunc(whole);
        }
        if self.is_const(b) {
            let c = self.nd(b).imm();
            let u = if ty == I32 { c as u32 as u64 } else { c as u64 };
            match op {
                ADD => return self.add_off(a, c),
                SUB => {
                    return self.add_off(
                        a,
                        if ty == I32 {
                            c.wrapping_neg() as i32 as i64
                        } else {
                            c.wrapping_neg()
                        },
                    );
                }
                MUL | DIV | UDIV if c == 1 => return a,
                MUL | UDIV if u.is_power_of_two() => {
                    op = if op == MUL { ir::SHL } else { ir::SHR };
                    b = self.iconst(I32, u.trailing_zeros() as i64);
                }
                UMOD if u.is_power_of_two() => {
                    op = AND;
                    b = self.iconst(ty, c.wrapping_sub(1));
                }
                OR | XOR | ir::SHL | ir::SHR | SAR if c == 0 => return a,
                AND if c == -1 => return a,
                AND | MUL if c == 0 => {
                    self.f.folds = self.f.folds.wrapping_add(1);
                    return self.comma(a, b);
                }
                _ => {}
            }
        } else if op == OR {
            let (x, y) = (*self.nd(a), *self.nd(b));
            if (x.op == ir::SHL && y.op == ir::SHR) || (x.op == ir::SHR && y.op == ir::SHL) {
                let (p, q) = (self.nd(x.a), self.nd(y.a));
                if p.op == VAR && q.op == VAR && p.a == q.a && p.fl == 0 {
                    let bits = if ty == I64 { 64 } else { 32 };
                    let (kept, op) = match (self.nd(x.b), self.nd(y.b)) {
                        (m, n) if m.op == CONST && n.op == CONST => {
                            (m.b as u64 + n.b as u64 == bits as u64).then_some(x)
                        }
                        _ => self.rotation_by_variable(x, y, bits),
                    }
                    .map_or((x, NOP), |it| {
                        (it, if it.op == ir::SHL { ROL } else { ROR })
                    });
                    if op != NOP {
                        return self.mk2(op, ty, 0, 0, kept.a, kept.b, 0);
                    }
                }
            }
        }
        let trap = if (DIV..=UMOD).contains(&op) && ty <= I64 {
            F_TRAP
        } else if ty == F80
            && !self.is_strict()
            && let (Some(x), Some(y)) = (self.known_long_double(a), self.known_long_double(b))
        {
            return self.long_double(match op {
                ADD => x.add(y),
                SUB => x.sub(y),
                MUL => x.mul(y),
                _ => x.div(y),
            });
        } else {
            self.effects_of_computing(ty)
        };
        let fl = self.fl2(a, b) | trap;
        self.mk(op, ty, fl, 0, a, b, 0)
    }
    /// `x` tells the optimizer more.
    #[inline(always)]
    pub(crate) fn bin_with(&mut self, op: u8, ty: u8, x: u8, a: u32, b: u32) -> u32 {
        let first = self.ir.nodes.n();
        let n = self.bin(op, ty, a, b);
        if self.g.tier.is_optimizing && n >= first {
            self.describe_arithmetic(n, x, a, b);
        }
        n
    }
    #[cold]
    fn describe_arithmetic(&mut self, n: u32, x: u8, a: u32, b: u32) {
        let (d, least) = (*self.nd(n), |ty| {
            if ty == I32 { i32::MIN as i64 } else { i64::MIN }
        });
        let is_least = |it: u32| self.is_const(it) && self.nd(it).imm() == least(d.ty);
        if matches!(d.op, ADD | SUB | MUL | ir::SHL) && !is_least(a) && !is_least(b) {
            self.ir.nodes[n].x = match d.a {
                it if it == a => x,
                it if it == b => x & EXACT,
                _ => 0,
            };
        }
    }
    /// The one of two shifts whose direction and distance are to be kept.
    #[cold]
    fn rotation_by_variable(&self, x: Node, y: Node, bits: i64) -> Option<Node> {
        let bare = |mut n: u32| loop {
            let d = *self.nd(n);
            match d.op {
                TRUNC => n = d.a,
                AND if self.is_const(d.b) && self.nd(d.b).imm() == bits - 1 => n = d.a,
                _ => return d,
            }
        };
        let negates = |shift: Node, other: Node| {
            let (d, v) = (bare(shift.b), bare(other.b));
            let of = match d.op {
                NEG => d.a,
                SUB if self.is_const(d.a) && self.nd(d.a).imm() % bits == 0 => d.b,
                _ => return false,
            };
            v.op == VAR && v.fl == 0 && bare(of).op == VAR && bare(of).a == v.a
        };
        let (plain, negated) = match negates(x, y) {
            true => (y, x),
            false => (x, y),
        };
        let has_to_go_right = self.g.options.target.arch == Arch::Arm64 && plain.op == ir::SHL;
        negates(negated, plain).then_some(if has_to_go_right { negated } else { plain })
    }
    #[cold]
    fn fold_order(&mut self, cc: u8, order: Option<Ordering>) -> u32 {
        let holds = match order {
            None => cc == C_NE || cc == C_UNORD,
            Some(_) if cc >= C_UNORD => cc == C_ORD,
            Some(order) => fold_cmp(cc, I64, order as i64, 0),
        };
        self.iconst(I32, holds as i64)
    }
    pub(crate) fn cmp(&mut self, mut cc: u8, mut a: u32, mut b: u32) -> u32 {
        let (x, y) = (*self.nd(a), *self.nd(b));
        if x.op == CONST {
            if y.op == CONST {
                return self.iconst(I32, fold_cmp(cc, x.ty, x.imm(), y.imm()) as i64);
            }
            if matches!(y.op, GADDR | LADDR) {
                return self.cmp(SWAPPED[cc as usize], b, a);
            }
            std::mem::swap(&mut a, &mut b);
            cc = SWAPPED[cc as usize];
        } else if x.op == FCONST && y.op == FCONST {
            let order = self.fval(a).partial_cmp(&self.fval(b));
            if order.is_some() || !self.is_strict() {
                self.note_fold();
                return self.fold_order(cc, order);
            }
        } else if x.ty == F80 {
            if let (Some(p), Some(q)) = (self.known_long_double(a), self.known_long_double(b))
                && (p.compare(q).is_some() || !self.is_strict())
            {
                return self.fold_order(cc, p.compare(q));
            }
        } else if x.op == GADDR && y.op == GADDR {
            if let Some(holds) = self.compare_addresses(cc, &x, &y) {
                self.note_fold();
                return self.iconst(I32, holds as i64);
            }
        } else if cc <= C_NE && y.op == CONST && y.imm() == 0 {
            if x.op == CMP {
                return if cc == C_NE { a } else { self.negate(a) };
            }
            if matches!(x.op, LADDR | LABELADDR) || (x.op == GADDR && !self.g.link.may_be_null(x.a))
            {
                self.note_fold();
                // It may yet be declared weak.
                let is_open = x.op == GADDR && x.a != 0 && !self.g.link.defines(x.a);
                self.f.folds = self.f.folds.wrapping_add(is_open as u32);
                if x.op == GADDR && self.g.link.syms[x.a].fl & crate::link::G_LOCAL == 0 {
                    self.taken_for_present.insert(x.a);
                }
                return self.iconst(I32, cc as i64);
            }
        }
        if cc <= C_NE && x.ty == I64 && self.nd(b).op != CONST {
            self.f.flags |= FN_COMPARES_WORDS;
        }
        let fl = self.fl2(a, b) | self.effects_of_computing(x.ty);
        self.mk(CMP, I32, fl, cc, a, b, 0)
    }
    #[cold]
    fn compare_addresses(&self, cc: u8, x: &Node, y: &Node) -> Option<bool> {
        let l = &self.g.link;
        if x.a != y.a {
            let is_inside = |d: &Node| {
                let object = &l.syms[d.a];
                object.fl & (G_DEFINED | G_WEAK) == G_DEFINED
                    && object.alias == 0
                    && (d.imm() as u64) < object.size as u64
            };
            let differ = cc <= C_NE && self.is_outside_of_code() && is_inside(x) && is_inside(y);
            return differ.then_some(cc == C_NE);
        }
        // No object is so close to either end of the address space, or to its middle.
        let is_near = |d: &Node| match l.may_be_null(d.a) {
            true => d.imm() >= 0,
            false => d.imm() > -4096,
        } && d.imm() < 1 << 40;
        let signed = if cc >= C_B { cc - C_B + C_LT } else { cc };
        (cc <= C_NE || (is_near(x) && is_near(y))).then(|| fold_cmp(signed, I64, x.imm(), y.imm()))
    }
    /// Not zero exactly where `n` is zero.
    pub(crate) fn negate(&mut self, n: u32) -> u32 {
        let d = *self.nd(n);
        if d.op == CMP {
            let cc = if self.nd(d.a).ty >= F32 && (C_LT..=C_GT).contains(&(d.x & 15)) {
                d.x ^ C_NEG
            } else {
                d.x ^ 1
            };
            return self.mk(CMP, I32, d.fl, cc, d.a, d.b, d.c);
        }
        let z = self.iconst(d.ty, 0);
        self.cmp(C_EQ, n, z)
    }
    pub(crate) fn copy(&mut self, dst: u32, from: u32, size: i64) -> u32 {
        let call = if size > 64 { self.note_call() } else { 0 };
        let fl = self.fl2(dst, from);
        let fl = fl & 15 | F_SIDE | F_TRAP | call | (fl & 0xf0).max(0x30);
        self.mk(COPY, VOID, fl, 0, dst, from, size as u32)
    }
    /// The optimizer does not know what the address is.
    #[cold]
    fn disguised(&mut self, address: u32) -> u32 {
        self.escapes(address);
        let fl = self.nd(address).fl & !F_VOL | F_SIDE | 0x10;
        self.mk(ASM, I64, fl, 0, address, 0, 0)
    }
    #[cold]
    fn copy_here_and_now(&mut self, to: u32, from: u32, size: i64) -> u32 {
        let copy = self.copy(to, from, size);
        let fence = self.mk(FENCE, VOID, F_SIDE, 0, 0, 0, 0);
        self.comma(copy, fence)
    }
    #[cold]
    extern "C" fn load_volatile_aggregate(&mut self, e: Ex) -> Ex {
        let size = self.t(e.ty).size;
        if size <= 0 || self.in_static != 0 {
            return e;
        }
        let (room, from) = (self.temp_agg(e.ty), self.disguised(e.n));
        let (to, again) = (self.laddr(room, 0), self.laddr(room, 0));
        let to = self.disguised(to);
        let copy = self.copy_here_and_now(to, from, size);
        Ex {
            fl: X_TEMP,
            ..memx(self.comma(copy, again), e.ty & !Q_VOL)
        }
    }
    pub(crate) fn zero(&mut self, dst: u32, size: i64) -> u32 {
        let call = if size > 128 { self.note_call() } else { 0 };
        let fl = self.nd(dst).fl;
        self.mk(
            ZERO,
            VOID,
            fl & INHERITED | F_SIDE | F_TRAP | call | (fl & 0xf0).max(0x10),
            0,
            dst,
            0,
            size as u32,
        )
    }
    pub(crate) fn note_call(&mut self) -> u8 {
        self.ir.scopes[self.f.scope].calls = 1;
        self.f.expr_calls = true;
        self.f.short = 0;
        F_CALL
    }
    /// The variable has just been set. It lives across no call if none is pending and none is to come.
    fn short_lived(&mut self, v: u32, pending: bool) {
        self.f.short = if pending { 0 } else { v };
    }
    pub(crate) fn is_simple(&self, n: u32) -> bool {
        let d = self.nd(n);
        match d.op {
            CONST | LADDR | GADDR => true,
            VAR => d.fl == 0 && self.ir.vars[d.a].fl & V_ADDR == 0,
            ADD => self.is_const(d.b) && self.nd(d.a).op == VAR && self.is_simple(d.a),
            _ => false,
        }
    }
    /// A node for the first use of a value and one for any later use.
    pub(crate) fn twice(&mut self, n: u32) -> (u32, u32) {
        if self.is_simple(n) {
            return (n, n);
        }
        let d = *self.nd(n);
        if d.op == ADD && self.is_const(d.b) {
            let (first, again) = self.twice(d.a);
            let c = self.nd(d.b).imm();
            return (self.add_off(first, c), self.add_off(again, c));
        }
        let t = self.temp(d.ty);
        (self.set_var(t, n), self.var_node(t))
    }
    /// Evaluates now.
    pub(crate) fn stash(&mut self, n: u32) -> u32 {
        if matches!(self.nd(n).op, CONST | LADDR | GADDR | FCONST)
            || (self.is_outside_of_code() && self.is_known(n))
        {
            return n;
        }
        let t = self.temp(self.nd(n).ty);
        let s = self.set_var(t, n);
        self.eval(s);
        self.var_node(t)
    }
    pub(crate) fn temp_agg(&mut self, ty: Ty) -> u32 {
        self.expr_scope();
        let t = *self.t(ty);
        let room = t.size.max(0).saturating_add(t.align as i64);
        self.f.bytes_of_objects = self.f.bytes_of_objects.saturating_add(room);
        self.new_var(
            AGG,
            align_up(t.size.max(1) as u64, 8) as u32,
            t.align.max(8),
        )
    }
    #[cold]
    pub(crate) fn address_of_temp(&mut self, ty: Ty) -> u32 {
        let v = self.temp_agg(ty);
        self.laddr(v, 0)
    }

    // ---- values
    #[inline(always)]
    pub(crate) fn rv(&mut self, e: Ex) -> Res<Ex> {
        match e.k {
            E_RV => Ok(e),
            E_VAR if e.aux == 0 => Ok(rvx(self.var_node(e.n), e.ty & !3)),
            _ => self.rv_slow(e),
        }
    }
    #[inline(never)]
    extern "C" fn rv_slow(&mut self, e: Ex) -> Res<Ex> {
        if e.k == E_MEM {
            let t = self.t(e.ty);
            let (mt, kind, base) = (t.mt, t.kind, t.base);
            if t.fl & TF_ATOMIC != 0 && (mt < AGG || e.fl & X_TEMP == 0) {
                if mt > F64 {
                    return self.access_atomic(b"__atomic_load_n", e, None);
                }
                return Ok(rvx(self.load_atomic(mt, e.n), self.without_atomic(e.ty)));
            }
            if e.fl & X_BITFIELD != 0 {
                return self.load_bits(e);
            } else if mt < AGG {
                let vol = e.ty & Q_VOL != 0;
                if (e.ty & 3 == Q_CONST || (!vol && self.may_be_literal(e.n)))
                    && let Some(n) = self.constant_at(mt, e.n)
                {
                    if !self.g.link.syms[self.nd(e.n).a].is_constexpr {
                        self.note_fold();
                    }
                    return Ok(rvx(n, e.ty & !3));
                }
                let t = self.t(e.ty);
                let is_aligned =
                    mt >= V128 && t.align as i64 >= t.size && !self.g.misplaces_vectors;
                let n = self.load(mt, e.n, vol);
                if is_aligned {
                    self.ir.nodes[n].c = ALIGNED;
                }
                return Ok(rvx(n, e.ty & !3));
            }
            return Ok(match kind {
                KARRAY | KVLA => {
                    self.escapes(e.n);
                    rvx(e.n, self.ptr_to(base | e.ty & 3))
                }
                KFUNC => Ex {
                    fl: e.fl,
                    ..rvx(e.n, self.ptr_to(e.ty))
                },
                KI128 | KU128 => self.load_wide(e),
                KCOMPLEX => self.load_complex(e)?,
                KVOID => {
                    let z = self.iconst(I32, 0);
                    rvx(self.comma(e.n, z), T_VOID)
                }
                _ if self.t(e.ty).size < 0 => return self.err_about("incomplete type", e.ty),
                _ if e.fl & X_TEMP == 0 && self.depth != 0 && self.has_volatile_parts(e.ty) => {
                    self.load_volatile_aggregate(e)
                }
                kind => Ex {
                    fl: e.fl | X_NO_LVALUE,
                    ty: e.ty & !((kind == KVECTOR) as u32 * Q_CONST),
                    ..e
                },
            });
        }
        if e.k == E_COND {
            let t = self.temp(I32);
            self.short_lived(
                t,
                self.f.expr_calls && (self.nd(e.n).fl & F_CALL == 0 || e.fl & X_TEMP == 0),
            );
            let (lf, end) = (self.label(), self.label());
            self.jump_if(e, false, lf)?;
            for (v, l) in [(1, lf), (0, end)] {
                let c = self.iconst(I32, v);
                let s = self.set_var(t, c);
                self.eval(s);
                if v == 1 {
                    self.jmp(end);
                }
                self.place(l);
            }
            let value = rvx(self.var_node(t), T_INT);
            return if e.bfw == IS_LONG {
                self.cast(value, T_LONG)
            } else {
                Ok(value)
            };
        } else if e.k == E_REG {
            return Ok(self.read_global_register(e));
        } else if e.k == E_VAR {
            let value = *self.nd(e.aux);
            if value.op == FCONST && self.in_static == 0 {
                return Ok(rvx(self.var_node(e.n), e.ty & !3));
            }
            self.note_fold();
            return Ok(rvx(self.ir.nodes.add(value), e.ty & !3));
        }
        Ok(e)
    }
    #[inline(always)]
    fn may_be_literal(&self, address: u32) -> bool {
        let d = self.nd(address);
        d.op == GADDR
            && (d.a == 0
                || (self.in_static != 0 && self.g.link.syms[d.a].fl & G_HOLDS_ADDRESSES == 0)
                || (self.is_outside_of_code() && self.g.link.name(d.a).is_empty()))
    }
    pub(crate) fn constant_at(&mut self, mt: u8, address: u32) -> Option<u32> {
        let (d, l) = (*self.nd(address), &mut self.g.link);
        if d.op != GADDR || mt > F80 {
            return None;
        }
        let (object, size) = (l.syms[d.a], MT_SIZE[mt as usize] as usize);
        let has_addresses = !object.is_known(self.in_static != 0) && d.a != 0;
        if has_addresses
            && (self.in_static == 0
                || object.fl & (G_HOLDS_ADDRESSES | G_WEAK) != G_HOLDS_ADDRESSES)
        {
            return None;
        }
        let mut at = u32::try_from(d.imm()).ok()?;
        if d.a != 0 && at as usize + size <= object.size as usize {
            at += (object.addr - l.base) as u32;
        } else if d.a != 0 || !l.holds_literals(at, size as u32) {
            return None;
        }
        let mut bytes = [0; 16];
        l.read(at, &mut bytes[..size]);
        let bits = i128::from_le_bytes(bytes) as i64;
        if has_addresses {
            l.note_use_in_initializer(d.a);
            l.give_away(d.a);
            let in_program = bits.wrapping_sub(l.base as i64);
            let was_noted = l.runs_here() && mt == I64 && area_near(in_program).is_some();
            let found = l.address_among(d.a, at, size as u32);
            if let Some((place, g)) = found.or_else(|| was_noted.then_some((at, 0))) {
                let offset = if g == 0 { in_program } else { bits };
                return ((place, mt) == (at, I64) && g != u32::MAX).then(|| self.gaddr(g, offset));
            }
        }
        let number = match mt {
            F80 => {
                let format = self.g.options.target.long_double()?;
                return Some(self.long_double(LongDouble::from_bytes(format, bytes)));
            }
            F32 => f32::from_bits(bits as u32) as f64,
            F64 => f64::from_bits(bits as u64),
            I8 => return Some(self.iconst(I32, bits as i8 as i64)),
            I16 => return Some(self.iconst(I32, bits as i16 as i64)),
            _ => return Some(self.iconst(vt_of(mt), bits)),
        };
        if number.is_nan() {
            let bits = (self.in_static != 0).then(|| self.iconst(mt - 2, bits))?;
            return Some(self.from_bits(bits, mt));
        }
        Some(self.fconst(mt, number))
    }
    #[cold]
    extern "C" fn load_bits(&mut self, e: Ex) -> Res<Ex> {
        if self.are_wide_bits(e) {
            return self.load_wide_bits(e);
        }
        let unit = e.aux as u8 & !HAS_NEIGHBOURS;
        let known = match e.ty & 3 {
            Q_CONST => self.constant_at(unit, e.n),
            _ => None,
        };
        let n = known.unwrap_or_else(|| self.load_unit(unit, e.n, e.ty & Q_VOL != 0));
        Ok(self.extract_bits(n, e, e.bfo))
    }
    pub(crate) extern "C" fn extract_bits(&mut self, n: u32, e: Ex, off: u8) -> Ex {
        let vt = self.nd(n).ty;
        let bits = if vt == I64 { 64 } else { 32 };
        let unsigned = self.is_unsigned(e.ty);
        let n = if unsigned && e.bfw < 32 {
            let s = self.iconst(I32, off as i64);
            let n = self.bin(ir::SHR, vt, n, s);
            let m = self.iconst(vt, (1i64 << e.bfw) - 1);
            self.bin(AND, vt, n, m)
        } else {
            let s = self.iconst(I32, bits - e.bfw as i64 - off as i64);
            let n = self.bin(ir::SHL, vt, n, s);
            let s = self.iconst(I32, bits - e.bfw as i64);
            self.bin(if unsigned { ir::SHR } else { SAR }, vt, n, s)
        };
        if e.bfw <= 32 {
            let to = if self.t(e.ty).mt < I32 {
                e.ty & !3
            } else if e.bfw == 32 && unsigned {
                T_UINT
            } else {
                T_INT
            };
            return rvx(if vt == I64 { self.trunc(n) } else { n }, to);
        }
        Ex {
            fl: (self.g.options.target.is_linux() && e.bfw < 64) as u8 * X_BITFIELD,
            bfw: e.bfw,
            ..rvx(n, e.ty & !3)
        }
    }
    /// For GCC a bit-field that is wider than `int` has a type of its own.
    #[cold]
    fn common_bits(&self, l: Ex, r: Ex) -> Option<(Ty, u8)> {
        let [a, b] = [l, r].map(|e| match e.fl & X_BITFIELD {
            0 => (self.t(e.ty).size * 8, self.is_unsigned(e.ty), e.ty),
            _ => (e.bfw as i64, self.is_unsigned(e.ty), e.ty),
        });
        let is_integer = |it: &Ex| matches!(it.k, E_RV | E_PAIR) && self.is_int(it.ty);
        let wider = if (a.0, a.1) >= (b.0, b.1) { a } else { b };
        ([l, r].iter().all(is_integer)).then_some((wider.2 & !3, wider.0 as u8))
    }
    pub(crate) extern "C" fn in_width(&mut self, e: Ex, width: u8) -> Ex {
        match width {
            64 | 128.. => e,
            ..64 => self.wrap_bits(e, width),
            _ => self.wrap_wide_bits(e, width),
        }
    }
    /// A unit of 3, 5, 6 or 7 bytes is read in two halves that may overlap.
    pub(crate) fn load_unit(&mut self, unit: u8, a: u32, vol: bool) -> u32 {
        if unit < 16 {
            return self.load(unit, a, vol);
        }
        let a = if self.is_simple(a) { a } else { self.stash(a) };
        let (mt, at) = if unit == 19 {
            (U16, 1)
        } else {
            (I32, unit as i64 - 20)
        };
        let b = self.add_off(a, at);
        let (lo, hi) = (self.load(mt, a, vol), self.load(mt, b, vol));
        let (lo, hi, s) = (
            self.widen(lo, true),
            self.widen(hi, true),
            self.iconst(I32, at * 8),
        );
        let hi = self.bin(ir::SHL, I64, hi, s);
        self.bin(OR, I64, lo, hi)
    }
    pub(crate) fn store_unit(&mut self, unit: u8, a: u32, v: u32, vol: bool) -> u32 {
        if unit < 16 {
            return self.store(unit, a, v, vol);
        }
        let (mt, at) = if unit == 19 {
            (U16, 1)
        } else {
            (I32, unit as i64 - 20)
        };
        let (first, again) = self.twice(v);
        let (b, s) = (self.add_off(a, at), self.iconst(I32, at * 8));
        let hi = self.bin(ir::SHR, I64, again, s);
        let (lo, hi) = (self.trunc(first), self.trunc(hi));
        let (x, y) = (self.store(mt, a, lo, vol), self.store(mt, b, hi, vol));
        self.comma(x, y)
    }
    /// An integer in the width of another one, whatever the upper bits become.
    pub(crate) fn resize(&mut self, n: u32, vt: u8) -> u32 {
        if self.nd(n).ty == vt {
            n
        } else if vt == I32 {
            self.trunc(n)
        } else {
            self.widen(n, true)
        }
    }
    pub(crate) extern "C" fn discard(&mut self, e: Ex) -> Res {
        match e.k {
            E_COND => {
                self.eval(e.n);
                self.place(e.aux);
                self.place(e.ty);
            }
            E_PAIR => {}
            E_RV => {
                let n = self.unused(e.n);
                self.eval(n)
            }
            _ if self.t(e.ty).fl & TF_ATOMIC != 0 && e.fl & X_TEMP == 0 => {
                let v = self.rv(e)?;
                return self.discard(v);
            }
            _ if e.ty & Q_VOL != 0 && self.t(e.ty).mt < AGG => {
                let v = self.rv(e)?;
                self.eval(v.n)
            }
            E_MEM
                if e.ty & Q_VOL != 0
                    && e.fl & X_TEMP == 0
                    && self.depth != 0
                    && self.t(e.ty).size > 0
                    && (self.is_pair(e.ty) || self.is_record(e.ty) || self.is_vector(e.ty)) =>
            {
                let v = self.rv(e)?;
                return self.discard(Ex { ty: v.ty & !3, ..v });
            }
            E_MEM => {
                let n = self.unused(e.n);
                self.eval(n)
            }
            _ => {}
        }
        Ok(())
    }
    /// An address that was kept for the sake of the value need not be kept if nothing uses the value.
    #[inline(always)]
    fn unused(&mut self, n: u32) -> u32 {
        let d = *self.nd(n);
        if d.op != ir::COMMA
            || !matches!(self.nd(d.a).op, COPY | ZERO | STORE)
            || self.nd(d.b).fl & F_SIDE != 0
        {
            return n;
        }
        let (first, again) = (*self.nd(self.nd(d.a).a), *self.nd(d.b));
        if first.op == SETVAR && again.op == VAR && again.a == first.a {
            self.ir.vars[first.a].weight = 0;
            self.ir.nodes[d.a].a = first.b;
        }
        d.a
    }
    /// An integer that is not zero where the value is true.
    pub(crate) extern "C" fn truth(&mut self, e: Ex) -> Res<u32> {
        let e = self.rv(e)?;
        if e.k == E_MEM || e.ty == T_VOID {
            return self.err_about("scalar required, not", e.ty);
        } else if e.k == E_PAIR && self.is_complex(e.ty) {
            return self.truth_of_complex(e);
        } else if e.k == E_PAIR {
            return Ok(self.bin(OR, I64, e.n, e.aux));
        }
        let ty = self.nd(e.n).ty;
        if ty == I32 && self.kind(e.ty) >= KVECTOR {
            if self.is_vector(e.ty) {
                return self.err_about("scalar required, not", e.ty);
            }
            let all_but_sign = self.iconst(I32, 0x7fff);
            return Ok(self.bin(AND, I32, e.n, all_but_sign));
        }
        if ty >= F32 {
            if self.is_quad(e.ty) {
                return Ok(self.truth_of_quad(e.n));
            } else if ty > F80 || e.k != E_RV || self.is_vector(e.ty) {
                return self.err_about("scalar required, not", e.ty);
            }
            let z = self.fconst(ty, 0.0);
            return Ok(self.cmp(C_NE, e.n, z));
        }
        let d = self.nd(e.n);
        if matches!(d.op, GADDR | LADDR) {
            let z = self.iconst(I64, 0);
            return Ok(self.cmp(C_NE, e.n, z));
        }
        Ok(if d.op == ZEXT && self.nd(d.a).op == CMP {
            d.a
        } else {
            e.n
        })
    }
    pub(crate) extern "C" fn jump_if(&mut self, e: Ex, want: bool, to: u32) -> Res {
        let (n, lt, lf) = if e.k == E_COND {
            (e.n, e.aux, e.ty)
        } else {
            (self.truth(e)?, 0, 0)
        };
        let hint = if e.fl & X_LIKELY != 0 {
            2 - want as u8
        } else if e.fl & X_UNLIKELY != 0 {
            1 + want as u8
        } else {
            0
        };
        if self.is_const(n) {
            if (self.nd(n).imm() != 0) == want {
                self.jmp(to);
            }
        } else {
            self.stmt(if want { S_BRT } else { S_BRF }, hint, n, to);
        }
        let (same, other) = if want { (lt, lf) } else { (lf, lt) };
        if same != 0 {
            self.ir.alias[same] = to;
        }
        if other != 0 {
            self.place(other);
        }
        Ok(())
    }
    pub(crate) fn ext(&mut self, mt: u8, n: u32) -> u32 {
        let d = *self.nd(n);
        match d.op {
            CONST => {
                let v = d.imm();
                self.iconst(
                    I32,
                    match mt {
                        I8 => v as i8 as i64,
                        U8 => v as u8 as i64,
                        I16 => v as i16 as i64,
                        _ => v as u16 as i64,
                    },
                )
            }
            CMP => n,
            LOAD | VAR if d.x == mt => n,
            AND if self.is_const(d.b)
                && (0..[128, 256, 32768, 65536][mt as usize]).contains(&self.nd(d.b).imm()) =>
            {
                n
            }
            EXT if MT_SIZE[d.x as usize] >= MT_SIZE[mt as usize] => self.un(EXT, I32, mt, d.a),
            _ => self.un(EXT, I32, mt, n),
        }
    }
    pub(crate) fn widen(&mut self, n: u32, unsigned: bool) -> u32 {
        let d = self.nd(n);
        if d.op == CONST {
            let v = d.imm();
            return self.iconst(I64, if unsigned { v as u32 as i64 } else { v });
        }
        let unsigned = unsigned
            || (matches!(d.op, LOAD | VAR | EXT) && (d.x == U8 || d.x == U16))
            || d.op == CMP;
        if unsigned && d.op == VAR {
            let v = d.a;
            self.ir.vars[v].fl |= V_ZEXT;
        }
        self.un(if unsigned { ZEXT } else { SEXT }, I64, 0, n)
    }
    pub(crate) fn trunc(&mut self, n: u32) -> u32 {
        let d = *self.nd(n);
        match d.op {
            CONST => self.iconst(I32, d.imm()),
            SEXT | ZEXT => d.a,
            _ => self.un(TRUNC, I32, 0, n),
        }
    }
    /// The value of a scalar as a node of another scalar type.
    #[inline(always)]
    pub(crate) fn conv(&mut self, e: Ex, to: Ty) -> Res<u32> {
        let e = self.rv(e)?;
        if e.ty >> 2 == to >> 2 && e.k == E_RV {
            return Ok(e.n);
        }
        self.conv_slow(e, to)
    }
    #[inline(never)]
    extern "C" fn conv_slow(&mut self, e: Ex, to: Ty) -> Res<u32> {
        let (t, f) = (self.t(to), self.t(e.ty));
        let (tm, fm, tk, fu, tu) = (
            t.mt,
            f.mt,
            t.kind,
            f.fl & TF_UNSIGNED != 0,
            t.fl & TF_UNSIGNED != 0,
        );
        if let (KPTR, KFLOAT..=KLDOUBLE | KSOFT..) | (KFLOAT..=KLDOUBLE | KSOFT.., KPTR) =
            (tk, f.kind)
        {
            return self.bad_conversion(e.ty, to);
        }
        if tk.max(f.kind) >= KVECTOR {
            if tk == KVECTOR || f.kind == KVECTOR {
                return Ok(self.cast_vector(e, to)?.n);
            } else if f.kind == KCOMPLEX {
                return self.conv_from_complex(e, to);
            }
            return self.conv_with_half(e, to);
        }
        if tk == KBOOL {
            let n = self.truth(e)?;
            let z = self.iconst(self.nd(n).ty, 0);
            return Ok(self.cmp(C_NE, n, z));
        }
        if e.k == E_PAIR && tm < AGG {
            if tm >= F32 {
                return self.wide_to_float(e, to);
            }
            return self.conv_slow(rvx(e.n, T_ULLONG), to);
        }
        if tm == fm && tm < AGG {
            return Ok(e.n);
        }
        if tm >= AGG || fm >= AGG {
            return self.bad_conversion(e.ty, to);
        }
        let n = e.n;
        if tm <= I64 {
            let n = if fm >= F32 {
                let big = tm == I64 || (tm == I32 && tu);
                let r = if self.nd(n).op == FCONST
                    && self.may_fold_to_integer(if big { I64 } else { I32 }, self.fval(n))
                {
                    let v = self.fval(n);
                    self.iconst(
                        if big { I64 } else { I32 },
                        if tm == I64 && tu && v >= 0.0 {
                            v as u64 as i64
                        } else if big {
                            v as i64
                        } else {
                            v as i32 as i64
                        },
                    )
                } else {
                    let r = self.convert(
                        if tm == I64 && tu { F2U } else { F2I },
                        if big { I64 } else { I32 },
                        n,
                    );
                    if big && tm == I32 && self.nd(r).op == F2I {
                        self.ir.nodes[r].x = FOR_32_BITS;
                    }
                    r
                };
                if tm == I64 {
                    return Ok(r);
                }
                if big { self.trunc(r) } else { r }
            } else if tm == I64 {
                return Ok(self.widen(n, fu));
            } else if fm == I64 {
                self.trunc(n)
            } else {
                n
            };
            if tm == I32 || (fm == U8 && tm >= I16) || (fm == I8 && tm == I16) {
                return Ok(n);
            }
            return Ok(self.ext(tm, n));
        }
        if fm >= F32 {
            let is_single = |v: f64| (v as f32 as f64).to_bits() == v.to_bits();
            if self.nd(n).op == FCONST
                && (tm != F32 || !self.is_strict() || is_single(self.fval(n)))
            {
                return Ok(self.fconst(tm, self.fval(n)));
            } else if self.nd(n).op == BITCAST && fm == F32 && self.is_const(self.nd(n).a) {
                let not_a_number = f32::from_bits(self.nd(self.nd(n).a).b);
                return Ok(self.fconst(tm, not_a_number as f64));
            }
            return Ok(self.convert(F2F, tm, n));
        }
        if self.is_const(n) {
            let v = self.nd(n).imm();
            let v = if fm == I32 && fu { v as u32 as i64 } else { v };
            let exact = if fu { v as u64 as i128 } else { v as i128 };
            let near = match tm {
                F32 => exact as f32 as f64,
                _ => exact as f64,
            };
            if near as i128 == exact || (tm != F80 && !self.is_strict()) {
                return Ok(self.fconst(tm, near));
            }
            if let (F80, Some(format)) = (tm, self.g.options.target.long_double()) {
                let it = LongDouble::from_integer(format, exact < 0, exact.unsigned_abs());
                return Ok(self.long_double(it));
            }
        }
        if fu && fm == I64 {
            return Ok(self.convert(U2F, tm, n));
        }
        let n = if fu && fm == I32 {
            self.widen(n, true)
        } else {
            n
        };
        Ok(self.convert(I2F, tm, n))
    }
    pub(crate) extern "C" fn cast(&mut self, e: Ex, to: Ty) -> Res<Ex> {
        match self.kind(to) {
            KVOID => {
                if e.k != E_RV {
                    self.discard(e)?;
                    return Ok(rvx(0, T_VOID));
                }
                Ok(rvx(e.n, T_VOID))
            }
            KVECTOR => self.cast_vector(e, to),
            KI128 | KU128 => self.to_wide(e, to),
            KCOMPLEX => self.to_complex(e, to),
            KSTRUCT | KUNION => self.to_record(e, to, false),
            _ => Ok(rvx(self.conv(e, to)?, self.without_atomic(to))),
        }
    }
    extern "C" fn to_record(&mut self, e: Ex, to: Ty, is_asked_for: bool) -> Res<Ex> {
        let e = self.rv(e)?;
        if self.hold_the_same(e.ty, to) {
            return Ok(e);
        }
        let t = *self.t(to);
        let is_transparent = t.fl & TF_TRANSPARENT != 0;
        for i in 0..t.n * (t.kind == KUNION && (is_asked_for || is_transparent)) as u32 {
            let m = self.members[t.first + i];
            if self.hold_the_same(m.ty, e.ty)
                || (is_transparent
                    && self.t(m.ty).mt < AGG
                    && (self.kind(e.ty) == KPTR || self.is_const(e.n)))
            {
                if self.is_outside_of_code() && self.may_initialize_static(e) {
                    return self.static_union(to, m.ty, e);
                }
                let v = self.temp_agg(to);
                let a = self.laddr(v, 0);
                if m.is_bf || self.t(m.ty).size < t.size {
                    let zeros = self.zero(a, t.size);
                    self.eval(zeros);
                }
                let s = self.assign(member_at(a, m.ty & !3, m), e)?;
                self.discard(s)?;
                return Ok(Ex {
                    fl: X_TEMP,
                    ..memx(a, to)
                });
            }
        }
        self.bad_conversion(e.ty, to)
    }
    #[inline(always)]
    pub(crate) fn promote(&mut self, e: Ex) -> Res<Ex> {
        let mut e = self.rv(e)?;
        if self.kind(e.ty) < KINT {
            if self.kind(e.ty) == KVOID {
                return self.err_about("arithmetic type required, not", e.ty);
            }
            e.ty = T_INT;
        }
        Ok(e)
    }
    #[inline(always)]
    pub(crate) fn common_type(&mut self, a: Ty, b: Ty) -> Res<Ty> {
        let (x, y) = (self.kind(a), self.kind(b));
        if x > KLDOUBLE || y > KLDOUBLE || x == KVOID || y == KVOID {
            if x == KCOMPLEX || y == KCOMPLEX {
                return self.common_complex_type(a, b);
            } else if x == KSOFT || y == KSOFT {
                return self.common_type_with_half(a, b);
            }
            let other = if x > KLDOUBLE || x == KVOID { a } else { b };
            return self.err_about("arithmetic type required, not", other);
        }
        let (hi, lo) = (x.max(y).max(KINT), x.min(y));
        if hi >= KFLOAT && self.t(a).base | self.t(b).base != 0 {
            return Ok(self.common_type_of_formats(a, b));
        }
        let takes_unsigned = lo == self.as_large_as_next && hi == lo + 1;
        Ok((hi as u32 + takes_unsigned as u32) << 2)
    }

    /// Of two with the same format, `_Float64` goes ahead of `double`, and that ahead of `_Float32x`.
    #[cold]
    fn common_type_of_formats(&self, a: Ty, b: Ty) -> Ty {
        let rank = |ty: Ty| match *self.t(ty) {
            t if t.kind < KFLOAT => (I32, 0, 0),
            t if t.base == 0 => (t.mt, 1, (t.kind as Ty) << 2),
            t => (
                t.mt,
                !matches!(t.base, T_FLOAT32X | T_FLOAT64X) as u8 * 2,
                t.base,
            ),
        };
        rank(a).max(rank(b)).2
    }

    // ---- operators
    pub(crate) extern "C" fn ptr_add(&mut self, p: Ex, i: Ex, op: u8) -> Res<Ex> {
        let base = self.t(p.ty).base;
        if !self.is_int(i.ty) {
            return self.invalid_operands(if op == ADD { "+" } else { "-" }, p.ty, i.ty);
        } else if self.is_incomplete(base) {
            return self.err_about("arithmetic with a pointer to the incomplete type", base);
        }
        let i = if self.t(i.ty).mt == I64 {
            i.n
        } else {
            self.conv(i, T_LLONG)?
        };
        let bt = self.t(base);
        let off = if bt.kind == KVLA || bt.size != 1 && bt.kind != KFUNC {
            let s = self.size_node(base);
            self.bin(MUL, I64, i, s)
        } else {
            i
        };
        Ok(rvx(self.bin_with(op, I64, POINTS, p.n, off), p.ty))
    }
    /// Arithmetic on a bit-field wider than an int wraps at its width.
    #[cold]
    extern "C" fn wrap_bits(&mut self, r: Ex, w: u8) -> Ex {
        self.extract_bits(r.n, Ex { bfw: w, ..r }, 0)
    }
    /// For `-ftrapv`.
    #[cold]
    pub(crate) fn unless_it_overflows(&mut self, op: u8, vt: u8, a: u32, b: u32) -> u32 {
        if self.is_outside_of_code() || (self.is_const(a) && self.is_const(b)) {
            return self.bin(op, vt, a, b);
        }
        let [a, b] = [a, b].map(|it| if vt == I32 { self.widen(it, false) } else { it });
        let (a, b) = (self.stash(a), self.stash(b));
        let r = self.bin(op, I64, a, b);
        let r = self.stash(r);
        let overflows = if vt == I32 {
            let low = self.trunc(r);
            let back = self.widen(low, false);
            self.cmp(C_NE, back, r)
        } else if op == MUL {
            let (high, by) = (self.bin(MULHI, I64, a, b), self.iconst(I32, 63));
            let sign = self.bin(SAR, I64, r, by);
            self.cmp(C_NE, high, sign)
        } else {
            let other = if op == ADD { r } else { a };
            let (first, second) = (self.bin(XOR, I64, a, r), self.bin(XOR, I64, b, other));
            let (both, zero) = (self.bin(AND, I64, first, second), self.iconst(I64, 0));
            self.cmp(C_LT, both, zero)
        };
        let fits = self.label();
        self.stmt(S_BRF, 0, overflows, fits);
        let n = self.call_runtime("abort", VOID, &[]);
        self.eval(n);
        self.place(fits);
        if vt == I32 { self.trunc(r) } else { r }
    }
    pub(crate) extern "C" fn binop(&mut self, k: u8, l: Ex, r: Ex) -> Res<Ex> {
        let (lk, rk) = (self.kind(l.ty), self.kind(r.ty));
        if lk.max(rk) >= KPTR {
            if lk == KVECTOR || rk == KVECTOR {
                return self.binop_of_vectors(k, l, r);
            } else if lk == KCOMPLEX || rk == KCOMPLEX {
                return self.binop_of_complex(k, l, r);
            } else if lk == KSOFT || rk == KSOFT {
                return self.binop_with_half(k, l, r);
            } else if ![l, r]
                .iter()
                .all(|it| self.kind(it.ty) == KPTR || self.is_int(it.ty))
            {
                return self.invalid_operands(SPELL[k as usize], l.ty, r.ty);
            }
            return match k {
                PLUS => {
                    if lk == KPTR {
                        self.ptr_add(l, r, ADD)
                    } else {
                        self.ptr_add(r, l, ADD)
                    }
                }
                MINUS if rk != KPTR => self.ptr_add(l, r, SUB),
                MINUS if lk == KPTR => {
                    let [base, other] = [l, r].map(|it| self.t(it.ty).base);
                    if self.t(base).size < 0
                        || !(self.compatible(base | 3, other | 3)
                            || self.g.options.target.follows_microsoft())
                    {
                        return self.invalid_operands("-", l.ty, r.ty);
                    }
                    let d = self.bin(SUB, I64, l.n, r.n);
                    let s = self.size_node(base);
                    let size = self.t(base).size;
                    if self.is_const(s) && size > 1 && (size as u64).is_power_of_two() {
                        let s = self.iconst(I32, size.trailing_zeros() as i64);
                        return Ok(rvx(self.bin(SAR, I64, d, s), self.t_ptrdiff));
                    }
                    if self.is_const(s) && size > 1 && !self.is_const(d) {
                        // The division is exact: a shift and a multiplication by the inverse.
                        let tz = size.trailing_zeros();
                        let odd = (size >> tz) as u64;
                        let mut inv = odd;
                        for _ in 0..5 {
                            inv = inv.wrapping_mul(2u64.wrapping_sub(odd.wrapping_mul(inv)));
                        }
                        let (s, m) = (self.iconst(I32, tz as i64), self.iconst(I64, inv as i64));
                        let d = self.bin(SAR, I64, d, s);
                        return Ok(rvx(self.bin(MUL, I64, d, m), self.t_ptrdiff));
                    }
                    Ok(rvx(
                        if size <= 1 && self.is_const(s) {
                            d
                        } else {
                            self.bin(DIV, I64, d, s)
                        },
                        self.t_ptrdiff,
                    ))
                }
                LT..=NE => {
                    let (a, b) = (self.conv(l, T_ULLONG)?, self.conv(r, T_ULLONG)?);
                    Ok(rvx(
                        self.cmp([C_B, C_A, C_BE, C_AE, C_EQ, C_NE][(k - LT) as usize], a, b),
                        T_INT,
                    ))
                }
                _ => self.invalid_operands(SPELL[k as usize], l.ty, r.ty),
            };
        }
        if k == lex::SHL || k == lex::SHR {
            if lk > KU128 || rk > KU128 || lk == KVOID {
                return self.invalid_operands(SPELL[k as usize], l.ty, r.ty);
            }
            let l = self.promote(l)?;
            let s = self.conv(r, T_INT)?;
            if l.k == E_PAIR {
                let e = self.wide_shift(k, l, s);
                return Ok(self.as_wide_as(e, l));
            }
            let op = if k == lex::SHL {
                ir::SHL
            } else if self.is_unsigned(l.ty) {
                ir::SHR
            } else {
                SAR
            };
            let vt = self.nd(l.n).ty;
            let res = rvx(self.bin(op, vt, l.n, s), l.ty);
            return Ok(if l.fl & X_BITFIELD != 0 {
                self.wrap_bits(res, l.bfw)
            } else {
                res
            });
        }
        let (mut ty, mut width) = (self.common_type(l.ty, r.ty)?, 64);
        if ty == T_I128 || ty == T_U128 {
            if (l.fl | r.fl) & X_BITFIELD != 0
                && let Some(common) = self.common_bits(l, r)
            {
                return self.binop_of_wide_bits(k, [l, r], common);
            }
            if self.f.features & TRAPS != 0 && ty == T_I128 && matches!(k, PLUS | MINUS | STAR) {
                return self.wide_unless_it_overflows(k, l, r);
            }
            return self.wide_binop(k, l, r, ty);
        }
        let (mut a, mut b) = (self.conv(l, ty)?, self.conv(r, ty)?);
        if (l.fl | r.fl) & X_BITFIELD != 0
            && let Some(common) = self.common_bits(l, r)
        {
            (ty, width) = common;
            [a, b] = [a, b].map(|it| self.in_width(rvx(it, ty), width).n);
        }
        let t = self.t(ty);
        let (vt, u) = (t.mt, t.fl & TF_UNSIGNED != 0);
        if vt >= AGG {
            return self.invalid_operands(SPELL[k as usize], l.ty, r.ty);
        }
        if k >= LT {
            let cc = if u {
                [C_B, C_A, C_BE, C_AE, C_EQ, C_NE]
            } else {
                [C_LT, C_GT, C_LE, C_GE, C_EQ, C_NE]
            }[(k - LT) as usize];
            let n = self.cmp(cc, a, b);
            if vt > I64 && k < EQ && self.nd(n).fl & F_VOL != 0 {
                self.ir.nodes[n].c = SIGNALS;
            }
            return Ok(rvx(n, T_INT));
        }
        let op = match k {
            PLUS => ADD,
            MINUS => SUB,
            STAR => MUL,
            SLASH => {
                if u {
                    UDIV
                } else {
                    DIV
                }
            }
            PERCENT => {
                if u {
                    UMOD
                } else {
                    MOD
                }
            }
            AMP => AND,
            CARET => XOR,
            _ => OR,
        };
        if vt >= F32 && op >= MOD {
            return self.invalid_operands(SPELL[k as usize], l.ty, r.ty);
        }
        let x = (!u && self.f.features & WRAPS == 0) as u8 * EXACT;
        if x != 0 && self.f.features & TRAPS != 0 && op <= MUL && vt <= I64 {
            return Ok(rvx(self.unless_it_overflows(op, vt, a, b), ty));
        }
        let res = rvx(self.bin_with(op, vt, x, a, b), ty);
        Ok(self.in_width(res, width))
    }
    extern "C" fn binary(&mut self, mut l: Ex, min: u8) -> Res<Ex> {
        const MOST_IN_ONE_TREE: u32 = 1024;
        let mut operands = 0;
        loop {
            let k = self.tok.k();
            let p = prec(k);
            if p < min {
                return Ok(l);
            }
            self.next()?;
            if p <= 2 {
                l = self.logical(l, k == OROR, p)?;
                continue;
            }
            let written = l;
            l = self.rv(l)?;
            let end = self.now();
            let mut r = self.unary()?;
            if prec(self.tok.k()) > p {
                r = self.binary(r, p + 1)?;
            }
            r = self.rv(r)?;
            self.order_operands(k, written, [&mut l, &mut r], end);
            l = self.binop(k, l, r)?;
            operands += 1;
            if operands % MOST_IN_ONE_TREE == 0 && l.k == E_RV && !self.is_outside_of_code() {
                l.n = self.stash(l.n);
            }
        }
    }
    /// With the operators that bind more tightly.
    #[inline(always)]
    pub(crate) fn operand_above(&mut self, p: u8) -> Res<Ex> {
        let r = self.unary()?;
        self.binary(r, p + 1)
    }
    extern "C" fn logical(&mut self, l: Ex, is_or: bool, p: u8) -> Res<Ex> {
        let l = if l.k == E_COND && !self.vectors.may_be_operands_of_tests {
            l
        } else if l.k != E_COND && self.is_vector(l.ty) {
            return self.logical_of_vectors(l, is_or, p);
        } else {
            Ex {
                fl: l.fl,
                ..rvx(self.truth(l)?, T_INT)
            }
        };
        if l.k == E_RV && self.is_const(l.n) {
            let decided = (self.nd(l.n).imm() != 0) == is_or;
            let (mark, end) = (self.mark(), self.now());
            let r = self.operand_above(p)?;
            if r.k != E_COND && self.is_vector(r.ty) {
                return self.logical_with_vector(l, 0, is_or, r);
            } else if decided {
                let is_known = r.k != E_COND && {
                    let n = self.truth(r)?;
                    self.is_const(n)
                };
                self.drop_operand(mark, is_known);
                return Ok(rvx(self.iconst(I32, is_or as i64), T_INT));
            }
            return Ok(if r.k == E_COND {
                Ex { bfw: 0, ..r }
            } else {
                let n = self.conv(r, T_BOOL)?;
                rvx(self.beside_constant(n, end), T_INT)
            });
        }
        let (out, skip) = (self.label(), self.ir.stmts.n());
        self.jump_if(l, is_or, out)?;
        let r = self.operand_above(p)?;
        let (n, mut lt, mut lf) = if r.k == E_COND {
            (r.n, r.aux, r.ty)
        } else if self.is_vector(r.ty) {
            return self.logical_with_vector(l, skip, is_or, r);
        } else {
            (self.truth(r)?, 0, 0)
        };
        let same = if is_or { &mut lt } else { &mut lf };
        if *same != 0 {
            self.ir.alias[*same] = out;
        }
        *same = out;
        Ok(Ex {
            n,
            ty: lf,
            aux: lt,
            k: E_COND,
            fl: r.fl & (X_LIKELY | X_UNLIKELY),
            bfo: 0,
            bfw: 0,
        })
    }
    /// It is not evaluated, but it counts for whether the expression is constant.
    fn drop_operand(&mut self, mark: Mark, is_known: bool) {
        let is_constant = is_known && (mark.folds ^ self.f.folds).is_multiple_of(IS_BEHIND_COMMA);
        self.drop_code_since(mark);
        if !is_constant {
            self.note_fold();
        }
    }
    extern "C" fn is_null(&self, e: Ex) -> bool {
        (e.k == E_RV
            && e.fl & X_FOLDED == 0
            && self.is_const(e.n)
            && self.nd(e.n).imm() == 0
            && (self.kind(e.ty) != KPTR || self.t(e.ty).base == T_VOID))
            || self.t(e.ty).fl & TF_NULLPTR != 0
    }
    extern "C" fn cond_type(&mut self, a: Ex, b: Ex) -> Res<Ty> {
        let (x, y) = (self.kind(a.ty), self.kind(b.ty));
        if x == KVOID || y == KVOID {
            Ok(T_VOID)
        } else if x == KPTR && y == KPTR {
            let (p, q) = (self.t(a.ty).base, self.t(b.ty).base);
            Ok(if self.is_null(b) {
                a.ty
            } else if self.is_null(a) {
                b.ty
            } else {
                let has_void = self.kind(p) == KVOID || self.kind(q) == KVOID;
                let are_functions = self.kind(p) == KFUNC && self.kind(q) == KFUNC;
                if !has_void && !are_functions && !self.compatible(p | 3, q | 3) {
                    return Ok(self.t_voidp);
                }
                let qualifiers = match has_void && !self.g.options.is_c23() {
                    true => (p | q) & 3,
                    false => self.qualifiers_of_elements(p) | self.qualifiers_of_elements(q),
                };
                let to = match (self.kind(p), self.kind(q)) {
                    (_, KVOID) => q,
                    (KPTR | KARRAY | KVLA | KFUNC, _) if (p ^ q) & !3 != 0 => self.composite(q, p),
                    _ if self.t(p).size < 0 => q,
                    _ => p,
                };
                self.ptr_to(to | qualifiers)
            })
        } else if match (x, y) {
            (KPTR, _) => !self.is_int(b.ty),
            (_, KPTR) => !self.is_int(a.ty),
            (KSTRUCT | KUNION, _) | (_, KSTRUCT | KUNION) => !self.hold_the_same(a.ty, b.ty),
            _ => false,
        } {
            self.invalid_operands("?:", a.ty, b.ty)
        } else if y == KVECTOR {
            Ok(b.ty & !3)
        } else if x == KPTR || (KSTRUCT..=KVECTOR).contains(&x) {
            Ok(a.ty & !3)
        } else if y == KPTR {
            Ok(b.ty)
        } else {
            self.common_type(a.ty, b.ty)
        }
    }
    fn cond_type_and_width(&mut self, a: Ex, b: Ex) -> Res<(Ty, u8)> {
        if (a.fl | b.fl) & X_BITFIELD != 0
            && let Some(it) = self.common_bits(a, b)
        {
            return Ok(it);
        }
        Ok((self.cond_type(a, b)?, 64))
    }
    #[inline(always)]
    fn arm(&mut self, read: impl FnOnce(&mut Self) -> Res<Ex>) -> Res<Ex> {
        let folds = self.f.folds;
        let e = read(self)?;
        let mut e = self.rv(e)?;
        if folds != self.f.folds {
            e.fl |= X_FOLDED;
        }
        Ok(e)
    }
    /// Returns the statement that is going to hand the value over.
    fn end_of_first_arm(&mut self, end: u32) -> u32 {
        let slot = self.ir.stmts.add(Stmt {
            op: S_NOP,
            x: 0,
            pad: 0,
            a: 0,
            b: 0,
            c: 0,
        });
        self.jmp(end);
        slot
    }
    /// It may take statements, for which there is no room where the first arm has ended.
    #[cold]
    fn cast_by_detour(&mut self, a: Ex, ty: Ty, slot: u32, end: u32) -> Res<(Ex, u32)> {
        let (detour, back) = (self.label(), self.label());
        self.ir.stmts[slot + 1].b = detour;
        self.jmp(back);
        self.place(detour);
        let a = self.cast(a, ty)?;
        let slot = self.end_of_first_arm(end);
        self.place(back);
        Ok((a, slot))
    }
    #[inline(never)]
    extern "C" fn ternary(&mut self, c: Ex, has_acted: bool) -> Res<Ex> {
        let mut c = c;
        let mut first = None;
        if c.k != E_COND && self.is_vector(c.ty) {
            return self.choice_by_lanes(c);
        } else if self.tok.k() == COLON {
            c = self.rv(c)?;
            if c.k == E_RV {
                c.n = self.stash(c.n);
            }
            first = Some(c);
        }
        if c.k != E_COND {
            c = Ex {
                fl: c.fl,
                ..rvx(self.truth(c)?, T_INT)
            };
            if self.is_const(c.n) {
                let yes = self.nd(c.n).imm() != 0;
                let mark = self.mark();
                let a = first.map_or_else(|| self.arm(|it| it.expr()), Ok)?;
                if !yes {
                    self.drop_operand(mark, self.is_const(a.n));
                }
                self.expect(COLON)?;
                let mark = self.mark();
                let b = self.arm(Self::conditional)?;
                if yes {
                    self.drop_operand(mark, self.is_const(b.n));
                }
                let (ty, width) = self.cond_type_and_width(a, b)?;
                let mut e = self.cast(if yes { a } else { b }, ty)?;
                if has_acted {
                    e = self.as_if_chosen(e);
                }
                return Ok(self.in_width(e, width));
            }
        }
        let (had_scope, had_calls) = (self.f.expr_scope != 0, self.f.expr_calls);
        let mark = self.mark();
        self.expr_scope();
        let start = self.ir.stmts.n();
        let (other, end) = (self.label(), self.label());
        self.jump_if(c, false, other)?;
        let is_first_tested = first.is_some();
        let mut a = first.map_or_else(|| self.arm(|it| it.expr()), Ok)?;
        let mut slot = self.end_of_first_arm(end);
        self.place(other);
        self.expect(COLON)?;
        let mut b = self.arm(Self::conditional)?;
        let (ty, width) = self.cond_type_and_width(a, b)?;
        let mt = self.t(ty).mt;
        if (a.ty ^ b.ty) & !3 != 0 && matches!(self.kind(self.real_type(ty)), KSOFT | KVECTOR) {
            b = self.cast(b, ty)?;
            (a, slot) = self.cast_by_detour(a, ty, slot, end)?;
        }
        if mt == AGG && (a.k != E_MEM || b.k != E_MEM) && !self.is_pair(ty) {
            return self.err("the operands do not go together");
        }
        let (first, result);
        if mt == VOID {
            first = if a.k == E_PAIR { 0 } else { a.n };
            self.discard(b)?;
            result = rvx(0, T_VOID);
        } else if self.is_wide(ty) {
            let (lo, hi) = (self.temp(I64), self.temp(I64));
            first = self.set_pair(lo, hi, a)?;
            let s = self.set_pair(lo, hi, b)?;
            self.eval(s);
            result = pair(self.var_node(lo), self.var_node(hi), ty);
        } else if self.is_complex(ty) {
            let vt = vt_of(self.t(self.t(ty).base).mt);
            let parts = [self.temp(vt), self.temp(vt)];
            first = self.set_parts(parts, a, ty)?;
            let s = self.set_parts(parts, b, ty)?;
            self.eval(s);
            result = pair(self.var_node(parts[0]), self.var_node(parts[1]), ty);
        } else if mt == AGG && self.t(ty).size <= MOST_BYTES_COPIED_BY_CHOICE {
            let (t, size) = (self.temp_agg(ty), self.t(ty).size);
            let to = self.laddr(t, 0);
            first = self.copy(to, a.n, size);
            let s = self.copy(to, b.n, size);
            self.eval(s);
            result = Ex {
                fl: X_TEMP,
                ..memx(to, ty)
            };
        } else {
            let (x, y) = if mt == AGG {
                (a.n, b.n)
            } else {
                (self.conv(a, ty)?, self.conv(b, ty)?)
            };
            let (fx, fy) = (self.nd(x).fl, self.nd(y).fl);
            if mt <= I64
                && c.k != E_COND
                && self.ir.stmts.n() == start + 4
                && (fx | fy) & INHERITED == 0
                && fx.max(fy) < 0x20
                && c.fl & (X_LIKELY | X_UNLIKELY) == 0
                && !self.may_raise_exception(x)
                && !self.may_raise_exception(y)
            {
                let acts = self.f.acts;
                self.drop_code_since(mark);
                self.f.acts = acts;
                if !had_scope {
                    self.f.expr_scope = 0;
                }
                let e = rvx(self.select(c.n, x, y), ty);
                return Ok(self.in_width(e, width));
            }
            let t = self.temp(if mt == AGG { I64 } else { vt_of(mt) });
            first = self.set_var(t, x);
            let s = self.set_var(t, y);
            self.eval(s);
            let n = self.var_node(t);
            self.short_lived(t, had_calls);
            self.f.choice = [t, slot, self.ir.stmts.n() + 1];
            if is_first_tested {
                self.choices.clear();
            } else if self.t(self.f.ret).mt < I32 {
                self.choices.push(t);
            }
            result = if mt == AGG {
                Ex {
                    fl: X_NO_LVALUE,
                    ..memx(n, ty)
                }
            } else {
                self.in_width(rvx(n, ty), width)
            };
        }
        self.ir.stmts[slot] = Stmt {
            op: S_EVAL,
            x: 0,
            pad: self.f.weight as u16,
            a: first,
            b: 0,
            c: 0,
        };
        self.place(end);
        Ok(match result.k {
            E_PAIR => self.in_width(result, width),
            _ => result,
        })
    }
    #[inline(always)]
    pub(crate) fn conditional(&mut self) -> Res<Ex> {
        let acts = self.f.acts;
        let mut e = self.unary()?;
        if prec(self.tok.k()) != 0 {
            e = self.binary(e, 1)?;
        }
        if self.tok.k() == QUEST {
            self.next()?;
            return self.ternary(e, acts != self.f.acts);
        }
        Ok(e)
    }
    #[inline(always)]
    fn to_be_modified(&mut self, l: Ex) -> Res<Ex> {
        self.require_modifiable(l)?;
        Ok(match l.k == E_RV && l.fl & X_TEMP != 0 {
            true => self.object_for_literal(l),
            false => l,
        })
    }
    pub(crate) extern "C" fn assignment(&mut self) -> Res<Ex> {
        let start = self.now();
        let l = self.conditional()?;
        let k = self.tok.k();
        if k < ASSIGN || k > OREQ {
            return Ok(l);
        }
        self.assignment_to(l, start)
    }
    #[inline(never)]
    extern "C" fn assignment_to(&mut self, l: Ex, start: sequence::Moment) -> Res<Ex> {
        let k = self.tok.k();
        let mut l = self.to_be_modified(l)?;
        self.next()?;
        let (end, goal) = (self.now(), self.goal(k, l, start));
        let goal = core::mem::replace(&mut self.f.goal, goal);
        let r = self.assignment()?;
        let mut r = self.rv(r)?;
        self.f.goal = goal;
        let value = self.nd(r.n);
        let shows = match l.k {
            E_MEM => start != self.now() || (self.nd(l.n).fl | value.fl) & F_SIDE != 0,
            _ => l.k == E_VAR && k != ASSIGN && value.fl & F_SIDE != 0,
        };
        if shows && (value.op != CONST || end != self.now()) {
            self.order_assignment(k, &mut l, &mut r, [start, end]);
        }
        if k == ASSIGN {
            return self.assign(l, r);
        }
        self.assign_op(l, k - MULEQ + STAR, r, false)
    }
    #[inline(always)]
    pub(crate) fn expr(&mut self) -> Res<Ex> {
        let e = self.assignment()?;
        match self.tok.k() {
            lex::COMMA => self.last_of_list(e),
            _ => Ok(e),
        }
    }
    #[inline(never)]
    extern "C" fn last_of_list(&mut self, mut e: Ex) -> Res<Ex> {
        while self.tok.k() == lex::COMMA {
            self.discard(e)?;
            self.f.folds = self.f.folds.wrapping_add(IS_BEHIND_COMMA);
            self.next()?;
            e = self.assignment()?;
            if self.tok.k() != lex::COMMA && e.k != E_COND {
                e = self.rv(e)?;
            }
        }
        Ok(e)
    }
    #[cold]
    extern "C" fn store_bits(&mut self, l: Ex, first: u32, again: u32, val: u32) -> Ex {
        let mt = l.aux as u8 & !HAS_NEIGHBOURS;
        let vt = if mt >= 16 { I64 } else { vt_of(mt) };
        let val = self.resize(val, vt);
        let vol = l.ty & Q_VOL != 0;
        let mask = u64::MAX.unbounded_shr(64 - l.bfw as u32) as i64;
        let (v1, v2) = self.twice(val);
        let m = self.iconst(vt, mask);
        let bits = self.bin(AND, vt, v2, m);
        let s = self.iconst(I32, l.bfo as i64);
        let bits = self.bin(ir::SHL, vt, bits, s);
        let old = self.load_unit(mt, again, vol);
        let keep = self.iconst(vt, !(mask << l.bfo));
        let old = self.bin(AND, vt, old, keep);
        let new = self.bin(OR, vt, old, bits);
        let st = if mt == l.aux as u8 {
            self.store_unit(mt, again, new, vol)
        } else {
            let (skipped, bytes) = (l.bfo as i64 / 8, (l.bfo % 8 + l.bfw).div_ceil(8));
            let (at, s) = (self.add_off(again, skipped), self.iconst(I32, skipped * 8));
            let (own, unit) = (self.bin(ir::SHR, vt, new, s), unit_of(bytes as u64));
            let own = self.resize(own, if unit >= 16 { I64 } else { vt_of(unit) });
            self.store_unit(unit, at, own, vol)
        };
        let mut r = self.extract_bits(v2, l, 0);
        r.n = self.comma(st, r.n);
        r.n = self.comma(v1, r.n);
        r.n = self.comma(first, r.n);
        r
    }
    pub(crate) extern "C" fn assign(&mut self, l: Ex, r: Ex) -> Res<Ex> {
        if l.k == E_VAR {
            let v = self.conv(r, l.ty)?;
            return Ok(rvx(self.set_var(l.n, v), l.ty & !3));
        }
        if l.k != E_MEM {
            return self.write_global_register(l, r);
        }
        let t = self.t(l.ty);
        let (mt, size, atomic) = (t.mt, t.size, t.fl & TF_ATOMIC != 0);
        if atomic && mt > F64 {
            return self.store_large_atomic(l, r);
        } else if l.fl & X_BITFIELD != 0 && self.are_wide_bits(l) {
            return self.store_wide_bits(l, r);
        }
        if mt < AGG {
            let v = self.conv(r, l.ty)?;
            if l.fl & X_BITFIELD != 0 {
                let (first, again) = self.twice(l.n);
                return Ok(self.store_bits(l, first, again, v));
            }
            if atomic {
                let (v1, v2) = self.twice(v);
                let s = self.store_atomic(mt, l.n, v1, false);
                return Ok(rvx(self.comma(s, v2), self.without_atomic(l.ty)));
            }
            if mt > V128
                && let Some(e) = self.assign_without_register(l, v)
            {
                return Ok(e);
            }
            return Ok(rvx(self.store(mt, l.n, v, l.ty & Q_VOL != 0), l.ty & !3));
        }
        if self.is_wide(l.ty) {
            return self.store_wide(l, r);
        } else if self.is_complex(l.ty) {
            return self.store_complex(l, r);
        }
        if !(self.is_record(l.ty) || self.is_vector(l.ty)) || size < 0 {
            return self.err_about("cannot assign to", l.ty);
        }
        let r = self.cast(r, l.ty)?;
        let (first, again) = self.twice(l.n);
        let c = if self.has_volatile_parts(l.ty) {
            let to = self.disguised(first);
            self.copy_here_and_now(to, r.n, size)
        } else {
            self.copy(first, r.n, size)
        };
        Ok(Ex {
            fl: X_TEMP,
            ..memx(self.comma(c, again), l.ty)
        })
    }
    extern "C" fn with_effects_behind_it(&mut self, e: Ex) -> Ex {
        match e.k == E_RV && self.nd(e.n).fl & F_SIDE != 0 {
            true => Ex {
                n: self.stash(e.n),
                ..e
            },
            false => e,
        }
    }
    /// `l op= r`, or with `post` the same that yields the old value.
    pub(crate) extern "C" fn assign_op(&mut self, l: Ex, k: u8, mut r: Ex, post: bool) -> Res<Ex> {
        let ty = l.ty & !3;
        // What `r` does comes first, which an operation of the processor sees to by itself.
        let is_plain = |it: &Type| it.mt <= F64 && it.kind <= KPTR;
        let traps = self.f.features & TRAPS != 0;
        if traps || !is_plain(self.t(ty)) || !is_plain(self.t(r.ty)) || l.ty & Q_VOL != 0 {
            r = self.with_effects_behind_it(r);
        }
        if l.k == E_VAR && !(post && self.kind(ty) >= KVECTOR) {
            let old = self.rv(l)?;
            let new = self.binop(k, old, r)?;
            let new = self.conv(new, ty)?;
            let s = self.set_var(l.n, new);
            if post {
                self.ir.nodes[s].op = POSTSET;
            }
            return Ok(rvx(s, ty));
        }
        if l.k != E_MEM && l.k != E_VAR {
            return self.update_global_register(l, k, r, post);
        }
        let t = *self.t(ty);
        if (t.kind == KVECTOR && t.fl & TF_ATOMIC == 0) || l.k == E_VAR {
            return self.update_vector(l, k, r, post);
        }
        let vol = l.ty & Q_VOL != 0;
        if l.fl & X_BITFIELD == 0
            && (!(vol || traps) || t.fl & TF_ATOMIC != 0)
            && t.mt <= I64
            && t.kind != KBOOL
            && matches!(k, PLUS | MINUS | AMP | CARET | BAR)
            && self.t(r.ty).mt <= I64
            && self.is_int(r.ty)
            && (t.kind < KPTR || (t.kind == KPTR && k <= MINUS))
        {
            let vt = vt_of(t.mt);
            let v = if t.kind == KPTR {
                let z = self.iconst(I64, 0);
                self.ptr_add(rvx(z, ty), r, ADD)?.n
            } else {
                self.conv(r, if vt == I64 { T_LLONG } else { T_INT })?
            };
            let op = match k {
                PLUS => ADD,
                MINUS => SUB,
                AMP => AND,
                CARET => XOR,
                _ => OR,
            };
            let is_signed = t.mt >= I32 && !self.is_unsigned(ty) && !self.is_unsigned(r.ty);
            let x = match t.kind {
                KPTR => POINTS,
                _ if op <= SUB && is_signed && self.t(r.ty).size <= t.size => EXACT,
                _ => 0,
            } & !((self.f.features & WRAPS != 0) as u8 * EXACT);
            if t.fl & TF_ATOMIC != 0 {
                let (ty, (v1, v2)) = (self.without_atomic(ty), self.twice(v));
                let old = self.mk2(ATOMIC, vt, F_SIDE | 0x30, t.mt, l.n, v1, op as u32);
                if post {
                    return Ok(rvx(old, ty));
                }
                let new = self.bin(op, vt, old, v2);
                return Ok(rvx(if t.mt < I32 { self.ext(t.mt, new) } else { new }, ty));
            }
            return Ok(rvx(
                self.mk2(
                    RMW,
                    vt,
                    F_SIDE | F_TRAP | if post { F_POST } else { 0 },
                    t.mt,
                    l.n,
                    v,
                    op as u32 | (x as u32) << 8,
                ),
                ty,
            ));
        }
        if t.fl & TF_ATOMIC != 0 && l.fl & X_BITFIELD == 0 {
            return self.update_atomic(l, k, r, post);
        }
        if self.is_pair(ty)
            || self.is_pair(r.ty)
            || self.are_wide_bits(l)
            || traps
            || t.kind.max(self.kind(r.ty)) >= KSOFT
        {
            r = self.with_effects_behind_it(r);
            let a = Ex {
                n: self.stash(l.n),
                ..l
            };
            let mut old = self.rv(a)?;
            if old.k == E_RV {
                old.n = self.stash(old.n);
            }
            let new = self.binop(k, old, r)?;
            let new = self.assign(a, new)?;
            if post {
                self.discard(new)?;
                return Ok(old);
            }
            return Ok(new);
        }
        r = self.with_effects_behind_it(r);
        let (first, again) = self.twice(l.n);
        let mut old = self.rv(Ex { n: again, ..l })?;
        let mut kept = old;
        if post {
            let tv = self.temp(self.nd(old.n).ty);
            old.n = self.set_var(tv, old.n);
            kept.n = self.var_node(tv);
        }
        let new = self.binop(k, old, r)?;
        let new = self.conv(new, ty)?;
        let mut res = if l.fl & X_BITFIELD != 0 {
            self.store_bits(l, first, again, new)
        } else {
            let s = self.store(t.mt, again, new, vol);
            rvx(self.comma(first, s), ty)
        };
        if post {
            res = Ex {
                n: self.comma(res.n, kept.n),
                ..kept
            };
        }
        Ok(res)
    }
    pub(crate) extern "C" fn deref(&mut self, e: Ex) -> Res<Ex> {
        let t = self.t(e.ty);
        if t.kind != KPTR || t.fl & TF_NULLPTR != 0 {
            return self.err_about("pointer required, not", e.ty);
        }
        Ok(memx(e.n, t.base))
    }
    pub(crate) extern "C" fn address_of(&mut self, e: Ex) -> Res<Ex> {
        match e.k {
            E_VAR => Ok(rvx(self.laddr(e.n, 0), self.ptr_to(e.ty))),
            E_MEM => {
                self.escapes(e.n);
                Ok(rvx(e.n, self.ptr_to(e.ty)))
            }
            E_RV if e.fl & X_TEMP != 0 => {
                let object = self.object_for_literal(e);
                self.address_of(object)
            }
            _ => self.err("lvalue required"),
        }
    }
    pub(crate) extern "C" fn type_of(&mut self, e: Ex) -> Ty {
        if e.k == E_COND {
            return if e.bfw == IS_LONG { T_LONG } else { T_INT };
        }
        match self.t(e.ty) {
            t if t.kind == KSOFT && t.mt == F32 => t.base,
            t if t.kind == KCOMPLEX => self.complex_as_it_is_kept(e.ty),
            _ if e.k == E_MEM && self.is_record(e.ty) && e.is_only_value() => e.ty & !3,
            _ => e.ty,
        }
    }
    /// The operand of this keyword, which is not evaluated unless its type is yet to be computed.
    pub(crate) extern "C" fn unevaluated(&mut self, keyword: u8) -> Res<Ex> {
        let mark = self.mark();
        let e = match keyword {
            K_TYPEOF => self.expr()?,
            _ => self.unary()?,
        };
        let ty = self.type_of(e);
        if e.k == E_MEM && e.fl & X_BITFIELD != 0 {
            return self.err("the operand is a bit-field");
        }
        if match keyword {
            K_TYPEOF => self.is_variably_modified(ty),
            _ => keyword == K_SIZEOF && self.kind(ty) == KVLA,
        } {
            self.discard(e)?;
        } else {
            self.rewind(mark);
        }
        Ok(Ex { ty, ..e })
    }
    /// Of a variable or a member.
    fn declared_alignment(&mut self, e: Ex) -> Option<u32> {
        match e.k {
            _ if e.fl & X_NO_LVALUE != 0 => None,
            E_VAR | E_MEM if e.bfo != 0 => Some(1 << (e.bfo - 1)),
            E_VAR => Some(self.ir.vars[e.n].align),
            E_MEM if e.aux != 0 => {
                let s = self.syms[self.lookup(e.aux)];
                match s.kind {
                    SY_AGG if s.body != 0 => Some(1 << (s.body - 1)),
                    SY_AGG => Some(self.ir.vars[s.v].align),
                    SY_VLA => (s.val != 0).then_some(s.val as u32),
                    _ => self.alignment_asked_for(s.v),
                }
            }
            _ => None,
        }
    }
    /// The keyword has been read.
    extern "C" fn size_or_align(&mut self, keyword: u8) -> Res<Ex> {
        let is_size = keyword == K_SIZEOF;
        let ty;
        if self.tok.k() == LP && {
            let t = self.peek()?;
            self.starts_type(t)
        } {
            self.next()?;
            let mark = self.mark();
            let s = self.type_name_with_storage()?;
            self.expect(RP)?;
            ty = if self.tok.k() == LC {
                let e = self.compound_literal(&s)?;
                let e = self.postfix(e)?;
                self.discard(e)?;
                e.ty
            } else {
                s.ty
            };
            if !is_size || self.kind(ty) != KVLA {
                self.rewind(mark);
            }
        } else {
            let e = self.unevaluated(keyword)?;
            ty = e.ty;
            if !is_size && let Some(align) = self.declared_alignment(e) {
                return Ok(rvx(self.iconst(I64, align as i64), self.t_size));
            }
        }
        if self.is_incomplete(ty) && (is_size || self.kind(ty) != KARRAY) {
            return self.err_about("incomplete type", ty);
        } else if !is_size {
            return Ok(rvx(self.iconst(I64, self.t(ty).align as i64), self.t_size));
        }
        Ok(rvx(self.size_node(ty), self.t_size))
    }
    #[inline(never)]
    #[cold]
    extern "C" fn literal_made_here(&mut self, s: &Spec) -> Res<Ex> {
        let mut e = self.compound_literal(s)?;
        e.fl |= (e.k == E_MEM) as u8 * X_MADE_HERE;
        Ok(e)
    }
    pub(crate) extern "C" fn unary(&mut self) -> Res<Ex> {
        self.check_depth()?;
        let t = self.tok;
        let e = match t.k() {
            IDENT => self.ident()?,
            SMALL => {
                self.next()?;
                rvx(self.iconst(I32, self.idents[t.v()].sym as i64), T_INT)
            }
            NUM => self.number()?,
            LP => {
                self.next()?;
                if self.starts_type(self.tok) {
                    let s = self.type_name_with_storage()?;
                    self.expect(RP)?;
                    if self.tok.k() != LC {
                        let e = self.unary()?;
                        if self.kind(s.ty) == KUNION {
                            return self.to_record(e, s.ty, true);
                        } else if e.k == E_RV && self.kind(e.ty) == KPTR {
                            self.note_fold();
                        }
                        let t = self.t(s.ty);
                        return match t.insists_on != 0 || t.align as i64 != t.size {
                            true => self.cast(e, self.main_variant(s.ty)),
                            false => self.cast(e, s.ty),
                        };
                    }
                    self.literal_made_here(&s)?
                } else if self.tok.k() == LC {
                    self.stmt_expr()?
                } else {
                    let e = self.expr()?;
                    self.expect(RP)?;
                    match self.vectors.ahead_of_parenthesis {
                        Some(_) => self.lanes_in_parentheses(e)?,
                        None => e,
                    }
                }
            }
            STAR => {
                self.next()?;
                let e = self.unary()?;
                let e = self.rv(e)?;
                return self.deref(e);
            }
            AMP => {
                self.next()?;
                let e = self.unary()?;
                if e.k == E_MEM
                    && (e.fl & X_BITFIELD != 0 || e.is_only_value())
                    && self.kind(e.ty) != KFUNC
                {
                    return self.err("this has no address");
                }
                return self.address_of(e);
            }
            lex::NOT => {
                self.next()?;
                let e = self.unary()?;
                let hint = if e.fl & (X_LIKELY | X_UNLIKELY) != 0 {
                    e.fl & (X_LIKELY | X_UNLIKELY) ^ (X_LIKELY | X_UNLIKELY)
                } else {
                    0
                };
                if e.k == E_COND {
                    return Ok(Ex {
                        n: self.negate(e.n),
                        ty: e.aux,
                        aux: e.ty,
                        fl: hint,
                        bfw: 0,
                        ..e
                    });
                } else if self.is_vector(e.ty) {
                    return self.compared_with_zero(EQ, e);
                }
                let n = self.truth(e)?;
                return Ok(Ex {
                    fl: hint,
                    ..rvx(self.negate(n), T_INT)
                });
            }
            STR => self.string()?,
            CHR => {
                let (v, pfx) = self.parse_char(t.v())?;
                self.next()?;
                rvx(
                    self.iconst(I32, v),
                    match pfx {
                        b'8' => T_UCHAR,
                        b'u' => T_USHORT,
                        b'U' => T_UINT,
                        b'L' => self.t_wchar,
                        _ => T_INT,
                    },
                )
            }
            _ => return self.unary_rare(),
        };
        if matches!(self.tok.k(), LP | LB | DOT | ARROW | INC | DEC) {
            self.postfix(e)
        } else {
            Ok(e)
        }
    }
    #[inline(never)]
    extern "C" fn unary_rare(&mut self) -> Res<Ex> {
        let k = self.tok.k();
        match k {
            MINUS | TILDE | PLUS => {
                self.next()?;
                let e = self.unary()?;
                self.unop(k, e)
            }
            INC | DEC => {
                self.next()?;
                let e = self.unary()?;
                let e = self.to_be_modified(e)?;
                let one = rvx(self.iconst(I32, 1), T_INT);
                self.assign_op(e, if k == INC { PLUS } else { MINUS }, one, false)
            }
            K_SIZEOF | K_ALIGNOF => {
                self.next()?;
                self.size_or_align(k)
            }
            K_EXTENSION => {
                self.next()?;
                self.unary()
            }
            ANDAND if self.f.is_in_body => {
                self.next()?;
                let l = self.identifier()?;
                let l = self.user_label(l)?;
                self.next()?;
                self.f.flags |= FN_LABELADDR;
                self.f.nlabels += 1;
                if self.in_static == 0 {
                    self.f.flags |= FN_ONE_CODE;
                }
                Ok(rvx(self.mk(LABELADDR, I64, 0x10, 0, l, 0, 0), self.t_voidp))
            }
            K_FUNC if self.takes_name_of_function_for_string() => {
                let e = self.string()?;
                self.postfix(e)
            }
            K_FUNC => {
                self.next()?;
                let name = [self.name(self.f.name), b"\0"].concat();
                let g = self.g.link.string(&name, 1);
                let ty = self.array_of(T_CHAR | Q_CONST, name.len() as i64)?;
                let e = memx(self.gaddr(0, g as i64), ty);
                self.postfix(e)
            }
            K_GENERIC => {
                let e = self.generic()?;
                self.postfix(e)
            }
            K_REAL | K_IMAG => {
                self.next()?;
                let e = self.unary()?;
                self.part_of_number(e, k == K_IMAG)
            }
            _ => self.err("expression expected"),
        }
    }
    /// `-`, `~` or `+`.
    pub(crate) extern "C" fn unop(&mut self, k: u8, e: Ex) -> Res<Ex> {
        let mut e = self.promote(e)?;
        if self.is_vector(e.ty) {
            return self.unop_of_vector(k, e);
        } else if self.is_complex(e.ty) {
            return self.unop_of_complex(k, e);
        } else if self.is_quad(e.ty) && k != TILDE {
            return Ok(if k == PLUS {
                e
            } else {
                self.negative_of_quad(e)
            });
        } else if self.is_half(e.ty) && k != TILDE {
            if self.t(e.ty).base != T_FP16 {
                return Ok(if k == PLUS {
                    e
                } else {
                    self.negative_of_half(e)
                });
            }
            e = self.half_as_float(e);
        }
        if self.kind(e.ty) > if k == TILDE { KU128 } else { KLDOUBLE } {
            return self.err_about("invalid operand of type", e.ty);
        }
        if k == PLUS {
            return Ok(e);
        }
        if e.k == E_PAIR {
            let c = rvx(self.iconst(I32, if k == MINUS { 0 } else { -1 }), T_INT);
            if k == MINUS && e.fl & X_BITFIELD == 0 {
                return self.binop(MINUS, c, e);
            }
            let whole = self.wide_binop(if k == MINUS { MINUS } else { CARET }, c, e, e.ty)?;
            return Ok(self.as_wide_as(whole, e));
        }
        let d = *self.nd(e.n);
        let n = match d.op {
            CONST => self.iconst(
                d.ty,
                if k == MINUS {
                    d.imm().wrapping_neg()
                } else {
                    !d.imm()
                },
            ),
            FCONST => self.fconst(d.ty, -self.fval(e.n)),
            BITCAST if d.ty == F32 && self.is_const(d.a) => {
                let bits = self.iconst(I32, self.nd(d.a).imm() ^ i32::MIN as i64);
                self.un(BITCAST, F32, 0, bits)
            }
            LOAD if let Some(known) = self.known_long_double(e.n) => self.long_double(known.neg()),
            _ if k == MINUS && self.f.features & TRAPS != 0 && self.is_int(e.ty) => {
                let zero = rvx(self.iconst(I32, 0), T_INT);
                return self.binop(MINUS, zero, e);
            }
            _ => self.un(if k == MINUS { NEG } else { ir::NOT }, d.ty, 0, e.n),
        };
        Ok(if e.fl & X_BITFIELD != 0 {
            self.wrap_bits(rvx(n, e.ty), e.bfw)
        } else {
            rvx(n, e.ty)
        })
    }
    /// One to choose from. `Err` is the name of a builtin, for which the call is yet to come.
    pub(crate) fn alternative(&mut self) -> Res<Result<Ex, Tok>> {
        let t = self.tok;
        if t.k() == IDENT
            && matches!(self.syms[self.lookup(t.v())].kind, 0 | SY_BUILTIN)
            && matches!(self.peek()?.k(), lex::COMMA | RP)
            && self.is_builtin(t.v())
        {
            self.next()?;
            return Ok(Err(t));
        }
        let outer = core::mem::replace(&mut self.start_of_alternative, t);
        let e = self.assignment()?;
        self.start_of_alternative = outer;
        Ok(self.chosen_builtin.take().map_or(Ok(e), Err))
    }
    /// Ahead of the closing parenthesis of the choice that has begun there.
    pub(crate) extern "C" fn chosen(&mut self, it: Result<Ex, Tok>, start: Tok) -> Res<Ex> {
        let name = match it {
            Ok(e) => return Ok(e),
            Err(name) => name,
        };
        if start == self.start_of_alternative && matches!(self.peek()?.k(), lex::COMMA | RP) {
            self.chosen_builtin = Some(name);
            return Ok(rvx(self.iconst(I32, 0), T_INT));
        }
        self.call_within_parentheses(|it| match it.syms[it.lookup(name.v())] {
            s if s.kind == SY_BUILTIN => it.builtin(name.v(), s.v),
            _ => it.undeclared(name),
        })
    }
    #[cold]
    extern "C" fn generic(&mut self) -> Res<Ex> {
        let start = self.tok;
        self.next()?;
        self.expect(LP)?;
        let mark = self.mark();
        let ty = if self.starts_type(self.tok) {
            self.type_name()?
        } else {
            let c = self.assignment()?;
            match c.k == E_MEM && (self.is_record(c.ty) || c.fl & X_BITFIELD != 0) {
                true => self.without_atomic(c.ty),
                false => self.rv(c)?.ty & !3,
            }
        };
        self.rewind(mark);
        let (mut found, mut exact, mut has_default) = (None, false, false);
        while self.eat(lex::COMMA)? {
            if self.tok.k() == K_DEFAULT && core::mem::replace(&mut has_default, true) {
                return self.err("second default");
            }
            let is_default = self.eat(K_DEFAULT)?;
            let hit = !is_default && {
                let t = self.type_name()?;
                self.compatible_to_the_letter(t, ty)
            };
            self.expect(COLON)?;
            let here = self.mark();
            if hit && !exact {
                self.rewind(mark);
            }
            let e = self.alternative()?;
            if !exact && (hit || is_default) {
                found = Some(e);
                exact = hit;
            } else {
                self.rewind(here);
            }
        }
        let Some(found) = found else {
            self.expect(RP)?;
            return self.err_about("no association of _Generic for", ty);
        };
        let e = self.chosen(found, start)?;
        self.expect(RP)?;
        Ok(e)
    }
    #[inline(always)]
    fn number(&mut self) -> Res<Ex> {
        let at = self.tok.v();
        self.next()?;
        self.number_at(at)
    }
    #[inline(always)]
    fn number_at(&mut self, at: u32) -> Res<Ex> {
        let (v, fl) = self.parse_int(at);
        if fl & !4 == 0 && v <= i32::MAX as u64 {
            return Ok(rvx(self.iconst(I32, v as i64), T_INT));
        }
        if fl & 8 != 0 {
            return self.float_number(at);
        } else if fl >> 8 != 0 {
            let types = [[T_CHAR, T_UCHAR], [T_SHORT, T_USHORT], [T_INT, T_UINT]];
            let ty = types[(fl >> 12) as usize][fl as usize & 1];
            return Ok(rvx(self.iconst(I32, v as i32 as i64), ty));
        }
        let first = [T_INT, T_LONG, 0, T_LLONG][(fl >> 1 & 1 | fl >> 3 & 2) as usize];
        let may_be = |ty: Ty| match self.is_unsigned(ty) {
            true => fl & 1 != 0 || fl & 4 == 0,
            false => fl & 1 == 0,
        };
        let stays_signed = fl & 17 == 16 && self.g.options.target.follows_microsoft();
        let ty = (first..=T_ULLONG)
            .step_by(4)
            .find(|&ty| stays_signed || (may_be(ty) && self.holds(ty, v as i128)));
        if ty.is_none() && self.g.options.target.is_linux() && !self.g.options.is_c90() {
            let e = rvx(self.iconst(I64, v as i64), T_ULLONG);
            return self.cast(e, T_I128);
        }
        let ty = ty.unwrap_or_else(|| first.max(self.t_ptrdiff) + 4);
        Ok(rvx(self.iconst(self.t(ty).mt, v as i64), ty))
    }
    pub(crate) fn long_double(&mut self, v: LongDouble) -> u32 {
        if LongDouble::from_f64(v.format(), v.to_f64()) == v {
            return self.fconst(F80, v.to_f64());
        }
        let g = self.literal(&v.to_bytes(), 16);
        let a = self.gaddr(0, g as i64);
        self.load(F80, a, false)
    }
    #[cold]
    extern "C" fn long_double_number(&mut self, at: u32, ty: Ty) -> Res<Ex> {
        let literal = Literal::at(&self.g.text[at as usize..]);
        let target = self.g.options.target;
        let n = match target.long_double() {
            _ if ty == T_FLOAT128 && !target.is_linux() => return self.err("bad number"),
            _ if self.is_quad(ty) => self.quad(literal.to_long_double(Format::QUADRUPLE)),
            Some(format) => self.long_double(literal.to_long_double(format)),
            None => self.fconst(F64, literal.to_f64()),
        };
        Ok(rvx(n, ty))
    }
    #[inline(never)]
    extern "C" fn float_number(&mut self, at: u32) -> Res<Ex> {
        let text = self.spell(Tok::new(NUM, 0, at));
        if bun_highway::narrow::index_of_char(text, b'\'').is_some() {
            let at = self.without_separators(at);
            return self.number_at(at);
        } else if let Some(mark) = bun_highway::narrow::index_of_any_char(text, b"iIjJ") {
            let without = [&text[..mark], &text[mark + 1..]].concat();
            if bun_highway::narrow::index_of_any_char(&without, b"iIjJ").is_some() {
                return self.err("bad number");
            }
            let at = self.g.text.add(&[&without]);
            let (real, imaginary) = (rvx(self.iconst(I32, 0), T_INT), self.number_at(at)?);
            let ty = self.complex_of(imaginary.ty)?;
            return self.complex_from(real, imaginary, ty);
        }
        let literal = Literal::at(&self.g.text[at as usize..]);
        let &[suffix, next, third, fourth, fifth] =
            chunk(&self.g.text, at as usize + literal.len());
        match suffix | 32 {
            _ if !literal.is_written_as_float() || text.len() > literal.len() + 5 => {
                self.err("bad number")
            }
            b'f' if [next, third] == *b"16" && !is_id(fourth) => {
                let values = (literal.to_half(false), literal.to_f32());
                Ok(self.literal_half(values, T_HALF))
            }
            b'b' if [next | 32, third, fourth] == *b"f16" && !is_id(fifth) => {
                let values = (literal.to_half(true), literal.to_f32());
                Ok(self.literal_half(values, T_BRAIN))
            }
            b'f' if matches!(&[next, third], b"32" | b"64") => {
                let ty = match (next, fourth) {
                    (b'6', b'x') if !is_id(fifth) => {
                        return self.long_double_number(at, T_FLOAT64X);
                    }
                    (_, b'x') if !is_id(fifth) => T_FLOAT32X,
                    _ if is_id(fourth) => return self.err("bad number"),
                    (b'3', _) => T_FLOAT32,
                    _ => T_FLOAT64,
                };
                let v = match ty {
                    T_FLOAT32 => literal.to_f32() as f64,
                    _ => literal.to_f64(),
                };
                Ok(rvx(self.fconst(self.t(ty).mt, v), ty))
            }
            b'f' if [next, third, fourth] == *b"128" && !is_id(fifth) => {
                self.long_double_number(at, T_FLOAT128)
            }
            b'f' | b'l' | b'q' | b'w' if text.len() != literal.len() + 1 => self.err("bad number"),
            b'f' => Ok(rvx(self.fconst(F32, literal.to_f32() as f64), T_FLOAT)),
            b'l' => self.long_double_number(at, T_LDOUBLE),
            b'q' if self.is_quad(T_FLOAT128) => self.long_double_number(at, T_FLOAT128),
            b'q' if self.g.options.target.is_linux() => self.long_double_number(at, T_LDOUBLE),
            b'w' if self.convention == Convention::SystemV => {
                self.long_double_number(at, T_LDOUBLE)
            }
            _ if text.len() != literal.len() + (suffix | 32 == b'd') as usize => {
                self.err("bad number")
            }
            _ => Ok(rvx(self.fconst(F64, literal.to_f64()), T_DOUBLE)),
        }
    }
    /// The bytes of adjacent string literals, and the type of an element.
    fn takes_name_of_function_for_string(&mut self) -> bool {
        if self.tok.k() != K_FUNC || !self.g.options.target.follows_microsoft() {
            return false;
        }
        let name = self.name(self.f.name).to_vec();
        self.tok = Tok::new(STR, 0, self.g.text.add(&[b"\"", &name, b"\""]));
        true
    }
    pub(crate) fn string_bytes(&mut self, out: &mut Vec<u8>) -> Res<Ty> {
        let (mut parts, first) = ([0u32; 8], self.tok);
        let mut more = Vec::new();
        let (mut n, mut ty, mut narrow, mut prefix) = (0, T_CHAR, T_CHAR, None);
        while self.tok.k() == STR || self.takes_name_of_function_for_string() {
            if n < 8 {
                parts[n] = self.tok.v()
            } else {
                more.push(self.tok.v())
            }
            n += 1;
            let &start = chunk(&self.g.text, self.tok.v() as usize);
            match &start {
                [b'L', _] => ty = self.t_wchar,
                [b'U', _] => ty = T_UINT,
                [b'u', b'"'] => ty = T_USHORT,
                [b'u', b'8'] if self.g.options.is_c23() => narrow = T_UCHAR,
                _ => {}
            }
            if start[0] != b'"' && *prefix.get_or_insert(start) != start {
                return self.err("strings with different prefixes cannot be joined");
            }
            self.next()?;
        }
        for &at in parts[..n.min(8)].iter().chain(more.iter()) {
            if out.len() > MOST_BYTES_OF_TEXT / 4 {
                return self.err("the string is too long");
            }
            let (s, mut p) = (&*self.g.text, at as usize);
            while s[p] != b'"' {
                p += 1;
            }
            p += 1;
            while s[p] != b'"' {
                if s[p] == b'\n' || s[p] == 0 {
                    return self.err("unterminated string");
                }
                if ty == T_CHAR {
                    let &[c, kind, high, low, behind] = chunk(s, p);
                    let [high, low, behind] = [high, low, behind].map(|c| HEX_DIGITS[c as usize]);
                    if c != b'\\' {
                        out.push(c);
                        p += 1;
                        continue;
                    } else if kind == b'x' && high | low < 16 && behind > 15 {
                        out.push(high << 4 | low);
                        p += 4;
                        continue;
                    }
                }
                let mut ucn = false;
                let Some(c) = Self::unescape(s, &mut p, ty != T_CHAR, &mut ucn) else {
                    continue;
                };
                if ucn && names_no_character(c) {
                    return self.err_at(At::Previous(first), "bad escape sequence");
                } else if ty == T_CHAR {
                    if ucn {
                        out.extend_from_slice(
                            char::from_u32(c)
                                .unwrap_or(char::REPLACEMENT_CHARACTER)
                                .encode_utf8(&mut [0; 4])
                                .as_bytes(),
                        )
                    } else {
                        out.push(c as u8)
                    }
                } else if ty == T_USHORT {
                    if c > 0xffff {
                        out.extend_from_slice(&((0xd7c0 + (c >> 10)) as u16).to_le_bytes());
                        out.extend_from_slice(&((0xdc00 | c & 0x3ff) as u16).to_le_bytes());
                    } else {
                        out.extend_from_slice(&(c as u16).to_le_bytes());
                    }
                } else {
                    out.extend_from_slice(&c.to_le_bytes());
                }
            }
        }
        out.extend_from_slice(&[0; 4][..self.t(ty).size as usize]);
        Ok(if ty == T_CHAR { narrow } else { ty })
    }
    extern "C" fn string(&mut self) -> Res<Ex> {
        let mut buf = std::mem::take(&mut self.g.link.strbuf);
        buf.clear();
        let ty = self.string_bytes(&mut buf)?;
        let size = self.t(ty).size;
        let g = self.g.link.string(&buf, size as u64);
        let aty = self.array_of(ty, buf.len() as i64 / size)?;
        self.g.link.strbuf = buf;
        Ok(Ex {
            fl: X_STRING,
            ..memx(self.gaddr(0, g as i64), aty)
        })
    }
    #[inline(always)]
    fn ident(&mut self) -> Res<Ex> {
        let name = self.tok;
        let id = name.v();
        let si = self.lookup(id);
        let s = self.syms[si];
        self.next()?;
        match s.kind {
            SY_VAR => Ok(Ex {
                k: E_VAR,
                aux: s.val as u32,
                bfo: s.body as u8,
                ..rvx(s.v, s.ty)
            }),
            SY_AGG => Ok(Ex {
                aux: id,
                ..memx(self.mk(LADDR, I64, 0, 0, s.v, 0, 0), s.ty)
            }),
            SY_GLOBAL => {
                if !self.declared_builtins.is_empty()
                    && (self.tok.k() == LP || (self.tok.k() == RP && self.peek()?.k() == LP))
                    && s.body == 0
                    && let Some(&before) = self.declared_builtins.get(&id)
                    && self.is_declared_like_builtin(id, s.ty)?
                    && self.is_left_to_builtin(id)
                {
                    return match self.syms[before].kind {
                        SY_BUILTIN => self.builtin(id, self.syms[before].v),
                        _ => self.undeclared(name),
                    };
                }
                if self.tok.k() != LP {
                    self.note_if_pointer_may_enable_traps(id);
                }
                let g = if s.v != 0 { s.v } else { self.gsym_of(si) };
                let it = &mut self.g.link.syms[g];
                it.may_move &= self.depth == 0;
                it.is_named_by_code |= self.depth != 0;
                let mut e = memx(self.mk(GADDR, I64, 0, 0, g, 0, 0), s.ty);
                if s.fl & SF_INLINE_ONLY != 0 {
                    self.offer_inline_definition(e.n, s.body, self.tok.k() == LP);
                }
                if s.fl & (SF_NORETURN | SF_TWICE) != 0 && self.kind(s.ty) == KFUNC {
                    e.fl = (s.fl & (SF_NORETURN | SF_TWICE)) << 2;
                }
                e.aux = id;
                Ok(e)
            }
            SY_ENUM if self.is_wide(s.ty) => {
                let kept_in = T_LLONG + self.is_unsigned(s.ty) as u32 * 4;
                let e = rvx(self.iconst(I64, s.val), kept_in);
                self.cast(e, s.ty)
            }
            SY_ENUM => Ok(rvx(self.iconst(vt_of(self.t(s.ty).mt), s.val), s.ty)),
            SY_VLA => Ok(Ex {
                aux: id,
                ..memx(self.var_node(s.v), s.ty)
            }),
            SY_BUILTIN => self.builtin(id, s.v),
            SY_TLS => Ok(Ex {
                aux: id,
                ..self.thread_local(si)
            }),
            SY_REGISTER => Ok(Ex {
                k: E_REG,
                ..rvx(s.v, s.ty)
            }),
            SY_VALUE => Ok(Self::value_named(&s)),
            _ => self.undeclared(name),
        }
    }
    pub(crate) fn offer_inline_definition(&mut self, address: u32, body: u32, is_called: bool) {
        let (d, copy) = (&mut self.ir.nodes[address], self.g.bodies[body].for_calls);
        if copy == 0 {
        } else if is_called {
            d.a = self.g.link.aliased(copy);
        } else {
            d.x = HAS_INLINE_DEFINITION;
            self.inline_definitions.insert(d.a, copy);
        }
    }
    #[cold]
    fn take_inline_definition(&mut self, address: u32) -> u32 {
        let copy = self.inline_definitions.get(&self.nd(address).a);
        match copy.map(|&it| self.g.link.aliased(it)) {
            Some(copy) => self.gaddr(copy, 0),
            None => address,
        }
    }
    #[cold]
    extern "C" fn undeclared(&mut self, name: Tok) -> Res<Ex> {
        let id = name.v();
        let is_called = self.tok.k() == LP;
        if (is_called || self.name(id).starts_with(b"__builtin_"))
            && let Some(e) = self.library_function(id)
        {
            return Ok(e);
        }
        match self.name(id) {
            b"false" => return Ok(rvx(self.iconst(I32, 0), T_BOOL)),
            b"true" => return Ok(rvx(self.iconst(I32, 1), T_BOOL)),
            b"nullptr" => return Ok(rvx(self.iconst(I64, 0), self.t_nullptr)),
            b"alignof" => return self.size_or_align(K_ALIGNOF),
            b"__noop" if self.g.options.target.follows_microsoft() => {
                if is_called {
                    let mark = self.mark();
                    self.next()?;
                    self.drop_args()?;
                    self.expect(RP)?;
                    self.rewind(mark);
                }
                return Ok(rvx(self.iconst(I32, 0), T_INT));
            }
            b"__builtin_available" if self.g.options.target.system == System::MacOs => {
                return self.whether_system_is_new_enough();
            }
            b"__builtin_has_attribute" => return self.err("unsupported: __builtin_has_attribute"),
            _ => {}
        }
        if self.tok.k() == RP && matches!(self.peek()?.k(), LP | RP) && self.is_builtin(id) {
            return self.call_within_parentheses(|it| it.undeclared(name));
        } else if !is_called {
            let message = format!("{} is not declared", lossy(self.name(id)));
            return self.err_at(At::Previous(name), &message);
        }
        if let Some(e) = self.rare_builtin(id)? {
            return Ok(e);
        } else if let Some(e) = self.intrinsic(id)? {
            return Ok(e);
        }
        let ty = self.new_type(KFUNC, AGG, 1, 1, T_INT);
        self.tm(ty).fl = TF_OLD;
        let si = self.declare_in_block(id, ty, K_EXTERN, Default::default())?;
        let g = self.gsym_of(si);
        Ok(Ex {
            aux: id,
            ..memx(self.gaddr(g, 0), ty)
        })
    }
    /// `((name))(arguments)` is read as `((name(arguments)))`.
    #[cold]
    pub(crate) fn call_within_parentheses(
        &mut self,
        call: impl FnOnce(&mut Tu) -> Res<Ex>,
    ) -> Res<Ex> {
        let (parenthesis, mut count) = (self.tok, 0);
        while self.eat(RP)? {
            count += 1;
        }
        let e = call(self)?;
        let behind = core::mem::replace(&mut self.tok, parenthesis);
        self.read_next(behind);
        (1..count).for_each(|_| self.read_next(parenthesis));
        Ok(e)
    }
    /// An array in it is an object, which is not the one from which the value comes.
    #[cold]
    extern "C" fn copy_of_value(&mut self, e: Ex) -> Ex {
        if self.is_outside_of_code() {
            return e;
        }
        let to = self.address_of_temp(e.ty);
        let copy = self.copy(to, e.n, self.t(e.ty).size);
        self.eval(copy);
        Ex {
            fl: X_TEMP,
            ..memx(to, e.ty)
        }
    }
    pub(crate) extern "C" fn postfix(&mut self, mut e: Ex) -> Res<Ex> {
        loop {
            match self.tok.k() {
                k @ (ARROW | DOT) => {
                    if k == ARROW {
                        e = self.rv(e)?;
                        e = self.deref(e)?;
                    }
                    self.next()?;
                    if e.k != E_COND && self.is_vector(e.ty) {
                        e = self.member_of_vector(e)?;
                        continue;
                    } else if e.k != E_MEM || !self.is_record(e.ty) {
                        let ty = self.type_of(e);
                        return self.err_about("struct or union required, not", ty);
                    }
                    let m = self.identifier()?;
                    let mut m = self.find_member(e.ty, m)?;
                    self.next()?;
                    if m.unit & FITS_ITS_TYPE != 0 && (m.ty | e.ty) & Q_VOL != 0 {
                        m = self.in_unit_of_its_type(m);
                    }
                    if self.kind(m.ty) == KARRAY
                        && e.is_only_value()
                        && (e.fl & X_TEMP == 0 || self.t(e.ty).align > 16)
                    {
                        e = self.copy_of_value(e);
                    }
                    let mut at = self.add_off(e.n, m.off as i64);
                    if m.off > u16::MAX as u32 {
                        let off = self.iconst(I64, m.off as i64);
                        at = self.bin_with(ADD, I64, POINTS, e.n, off);
                    }
                    let is_only_value = e.is_only_value();
                    e = member_at(at, m.ty | e.ty & 3, m);
                    e.fl |= is_only_value as u8 * X_NO_LVALUE;
                }
                LP => e = self.call(e)?,
                LB if e.k != E_COND && self.is_vector(e.ty) => e = self.subscript_of_vector(e)?,
                LB => {
                    e = self.rv(e)?;
                    let end = self.now();
                    self.next()?;
                    let i = self.expr()?;
                    let mut i = self.rv(i)?;
                    self.order_operands(LB, e, [&mut e, &mut i], end);
                    self.expect(RB)?;
                    e = if self.kind(e.ty) == KPTR {
                        self.ptr_add(e, i, ADD)?
                    } else if self.kind(i.ty) == KPTR {
                        self.ptr_add(i, e, ADD)?
                    } else {
                        return self.invalid_operands("[]", e.ty, i.ty);
                    };
                    e = self.deref(e)?;
                    if self.kind(e.ty) == KFUNC {
                        return self.err_about("there are no arrays of", e.ty);
                    }
                }
                k @ (INC | DEC) => {
                    e = self.to_be_modified(e)?;
                    self.next()?;
                    let one = rvx(self.iconst(I32, 1), T_INT);
                    e = self.assign_op(e, if k == INC { PLUS } else { MINUS }, one, true)?;
                }
                _ => return Ok(e),
            }
        }
    }
    /// One of the `parts` of a struct as a value for a register.
    pub(crate) fn piece(&mut self, addr: u32, (off, mt): (u32, u8), size: i64) -> u32 {
        let a = self.add_off(addr, off as i64);
        let mt = match (mt, size - off as i64) {
            (F64, 2) => {
                let bits = self.load(U16, a, false);
                return self.un(BITCAST, F32, 0, bits);
            }
            (F64, ..=4) => F32,
            (I64, 1) => U8,
            (I64, 2) => U16,
            (I64, 4) => I32,
            _ => mt,
        };
        self.load(mt, a, false)
    }
    /// An address from which each of the `parts` can be read whole, for any number of uses.
    pub(crate) extern "C" fn whole_pieces(&mut self, e: Ex, abi: u8) -> u32 {
        let (address, copy) = self.whole_pieces_to_be(e, abi);
        copy.into_iter().for_each(|it| self.eval(it));
        address
    }
    fn at_hand(&mut self, n: u32) -> u32 {
        if self.is_simple(n) { n } else { self.stash(n) }
    }
    /// And what has yet to put them there.
    fn whole_pieces_to_be(&mut self, e: Ex, abi: u8) -> (u32, Option<u32>) {
        if abi >= ABI_HALVES {
            let (from, room) = (self.stash(e.n), self.room_for_halves());
            let spread = self.laddr(room, 0);
            self.move_halves(abi, (spread, 4), (from, 2));
            return (spread, None);
        }
        let (size, from) = (self.t(e.ty).size, self.at_hand(e.n));
        if matches!(size % 8, 0 | 1 | 2 | 4) {
            return (from, None);
        }
        let v = self.temp_agg(e.ty);
        let a = self.laddr(v, 0);
        (a, Some(self.copy(a, from, size)))
    }
    #[inline(never)]
    extern "C" fn pass_aggregate(&mut self, mut a: Ex, ty: Ty, places: &mut Places) -> Res {
        if self.is_complex(a.ty) {
            a = self.complex_in_memory(a)?;
        }
        let size = self.t(a.ty).size;
        match self.pass(places, ty) {
            Passed::NotAtAll => return self.discard(a),
            Passed::InRegisters(_) if a.k == E_PAIR => {
                let (low, high) = (places.scalar(I64), places.scalar(I64));
                self.args.extend(&[a.n, low, a.aux, high]);
            }
            Passed::OnStack(at) if a.k == E_PAIR => {
                self.args
                    .extend(&[a.n, A_STACK | at, a.aux, A_STACK | (at + 8)]);
            }
            Passed::InRegisters(abi) => {
                let (addr, copy) = self.whole_pieces_to_be(a, abi);
                self.copies_of_arguments.extend(copy.as_slice());
                for part in parts(abi) {
                    let n = self.piece(addr, part, size);
                    self.args.extend(&[n, places.scalar(part.1)]);
                }
            }
            Passed::OnStack(at) => {
                let size = self.iconst(I64, size);
                let n = self.mk2(OPAQUE, I64, 0, 0, a.n, size, 0);
                self.args.extend(&[n, A_COPY | at]);
            }
            Passed::ByReference => {
                let mut copy = a.n;
                if a.k == E_PAIR {
                    copy = self.address_of_temp(a.ty);
                    self.store_wide(memx(copy, a.ty), a)?;
                } else if a.fl & X_TEMP == 0
                    || self.nd(copy).op != LADDR
                    || !self.nd(copy).b.is_multiple_of(16)
                {
                    copy = self.address_of_temp(a.ty);
                    let from = self.at_hand(a.n);
                    let c = self.copy(copy, from, size);
                    self.copies_of_arguments.push(c);
                }
                let room = &mut self.ir.vars[self.ir.nodes[copy].a];
                room.align = room.align.max(16);
                self.escapes(copy);
                places.lends_copies = true;
                self.args.extend(&[copy, places.scalar(I64)]);
            }
        }
        Ok(())
    }
    /// Of an argument that has been promoted.
    pub(crate) extern "C" fn type_without_prototype(&mut self, a: Ex) -> Ty {
        match *self.t(a.ty) {
            t if matches!((t.kind, t.base), (KFLOAT, 0) | (KSOFT, T_FP16)) => T_DOUBLE,
            _ => self.type_of(a),
        }
    }
    pub(crate) extern "C" fn call(&mut self, callee: Ex) -> Res<Ex> {
        let begins_statement = core::mem::take(&mut self.f.at_statement);
        let mut f = self.rv(callee)?;
        let fty = self.t(f.ty).base;
        if self.kind(f.ty) != KPTR || self.kind(fty) != KFUNC {
            return self.err_about("function required, not", f.ty);
        }
        let d = self.nd(f.n);
        if (d.op, d.x, d.imm()) == (GADDR, HAS_INLINE_DEFINITION, 0) {
            f.n = self.take_inline_definition(f.n);
        }
        let ft = *self.t(fty);
        let must_be_left_by = !self.last_parentheses.is_empty() && self.begins_last_call();
        if (self.g.tuning.inline_always != 0 || self.g.has_always_inline)
            && !must_be_left_by
            && (ft.fl == 0 || (ft.fl == TF_OLD && self.peek()?.k() == RP))
            && !(callee.k == E_MEM && self.idents[callee.aux].special >= crate::builtin::LIBC0)
        {
            if let Some(t) = self.inline_candidate(f)? {
                if t.f.nparams == ft.n + (self.t(ft.base).mt == AGG) as u32 && self.fits(&t, fty) {
                    return self.inline_call(&t, fty);
                }
            } else if self.g.has_always_inline && callee.k == E_MEM {
                self.note_if_yet_to_be_defined(callee);
            }
        }
        if ft.fl & TF_VARIADIC != 0
            && ft.len == 0
            && let Some(body) = self.body_with_pack(f)?
        {
            return self.call_with_pack(callee, body);
        }
        let base = self.args.n();
        let mut places = self.places_for(&ft)?;
        let convention = places.convention;
        places.begin_call(ft.fl);
        let features = self.features_for_call(callee, f.n);
        self.pass_vectors_as_with(features);
        let ret = ft.base & !3;
        let rmt = match self.may_come_back_in_memory(ret) {
            true => AGG,
            false => self.t(ret).mt,
        };
        self.f.flags |= (ft.n == 0 && rmt == I64) as u32 * FN_ASKS;
        let (mut result, mut abi, mut in_memory) = (0, 0, 0);
        if rmt == AGG {
            self.require_object_type(ret)?;
            abi = self.following(convention, |it| it.classify_result(ret));
            if (ABI_HALVES..ABI_MEM).contains(&abi) {
                result = self.room_for_halves();
            } else if abi != ABI_MEM {
                result = self.temp_agg(ret);
                self.ir.vars[result].align = self.ir.vars[result].align.min(16);
            } else {
                in_memory = self.address_of_temp(ret);
                self.args.extend(&[in_memory, places.address_of_result()]);
                if self.nd(in_memory).op == LADDR {
                    result = self.nd(in_memory).a;
                }
            }
        }
        let mut target = f.n;
        if self.t(f.ty).fl & TF_BLOCK != 0 {
            target = self.pass_block(target, &mut places);
        }
        let (start, mut effects) = (self.now(), self.nd(target).fl & F_SIDE);
        let goal = core::mem::take(&mut self.f.goal);
        let bases = [self.args.n(), self.turns.n(), self.copies_of_arguments.n()];
        self.next()?;
        let (mut i, mut dropped) = (0, ft.len);
        while self.tok.k() != RP {
            if ft.fl & TF_VARIADIC != 0 && self.unpack_arguments()? {
                continue;
            }
            let begin = self.now();
            let is_dropped = dropped & 1 != 0;
            dropped >>= 1;
            if is_dropped {
                let unused = self.assignment()?;
                self.discard(unused)?;
                self.eat(lex::COMMA)?;
                continue;
            }
            let a = self.assignment()?;
            let mut a = self.rv(a)?;
            let mut pty = if i < ft.n {
                self.params[ft.first + i].ty
            } else {
                if ft.fl & (TF_VARIADIC | TF_OLD) == 0 {
                    return self.err("too many arguments");
                }
                if ft.fl & TF_VARIADIC != 0 {
                    places.begin_unnamed();
                }
                a = self.promote(a)?;
                match ft.fl == TF_OLD && self.converts_argument(callee, a.ty) {
                    true => ret,
                    false => self.type_without_prototype(a),
                }
            };
            let mut mt = self.t(pty).mt;
            if mt == V128 && places.takes_vectors_for_integers() {
                (a, pty, mt) = (self.cast(a, pty)?, T_U128, AGG);
            }
            let mut n = 0;
            if mt > V128 {
                a = self.large_argument(a, goal);
            }
            if mt < AGG {
                n = self.conv(a, pty)?
            } else {
                a = self.cast(a, pty)?;
                if self.passed_as(pty) != pty {
                    pty = self.passed_as(pty);
                    a = self.rv(Ex { ty: pty, ..a })?;
                    (n, mt) = (a.n, self.t(pty).mt);
                }
                if self.is_complex(pty)
                    && ft.n == 1
                    && self.nd(target).op == GADDR
                    && callee.k == E_MEM
                    && let Some(e) = self.libc_call_with_complex(callee, a, ret)?
                {
                    self.args.truncate(base);
                    self.turns.truncate(bases[1]);
                    self.f.goal = goal;
                    self.expect(RP)?;
                    return Ok(e);
                }
            }
            let first = self.args.n();
            self.pass_vectors_as_with(features);
            if mt < AGG {
                if self.kind(pty) >= KVECTOR || mt == F80 {
                    (n, mt) =
                        self.following(convention, |it| it.rare_argument(n, pty, &mut places));
                }
                if mt > I64 && mt < V128 && places.floats != Floats::OwnRegisters {
                    (n, mt) = self.pass_float_like_integer(n, mt, &places);
                }
                self.args.push(n);
                let place = match self.kind(pty) >= KVECTOR {
                    true => self.following(convention, |it| {
                        it.place_of_rare_argument(pty, mt, &mut places)
                    }),
                    false => places.scalar(mt),
                };
                self.args.push(place);
            } else {
                self.following(convention, |it| it.pass_aggregate(a, pty, &mut places))?;
            }
            let kind = match mt {
                AGG => Argument::Part,
                _ => Argument::Value,
            };
            for at in (first..self.args.n()).step_by(2) {
                effects |= self.nd(self.args[at]).fl & F_SIDE;
                self.turns.push(self.turn_since(begin, kind));
            }
            i += 1;
            if self.tok.k() != lex::COMMA {
                break;
            }
            self.next()?;
            if self.tok.k() == RP {
                return self.err("expression expected");
            }
        }
        let mut begins = self.ir.stmts.n();
        if start != self.now()
            || effects != 0
            || self.copies_of_arguments.n() != bases[2]
            || self.has_effects_on_the_way(goal)
        {
            [target, begins] = self.order_call((target, start), bases, goal);
        }
        self.turns.truncate(bases[1]);
        self.f.goal = goal;
        if i < ft.n && ft.fl & TF_OLD == 0 {
            return self.err("too few arguments");
        }
        if places.are_too_many() {
            return self.err("the arguments are too large");
        }
        self.expect(RP)?;
        if (self.is_outside_of_code() || self.f.wants_constant || self.takes_quad(&ft))
            && callee.k == E_MEM
            && callee.aux != 0
            && let Some(n) = self.value_of_function(callee, base, rmt)
        {
            self.args.truncate(base);
            return Ok(rvx(n, ret));
        }
        if callee.k == E_MEM
            && self.kind(callee.ty) == KFUNC
            && callee.aux != 0
            && self.idents[callee.aux].special >= crate::builtin::LIBC0
            && rmt != AGG
            && !must_be_left_by
        {
            let is_unused = begins_statement && self.tok.k() == SEMI;
            if let Some(e) = self.libc_call(callee, base, rmt, is_unused)? {
                self.args.truncate(base);
                self.note_value_of_call(e, begins);
                return Ok(match rmt == VOID || self.nd(e.n).ty == vt_of(rmt) {
                    _ if e.ty == T_VOID => e,
                    true => rvx(e.n, ret),
                    false if ft.fl & TF_OLD != 0 => e,
                    false => rvx(self.conv(e, ret)?, ret),
                });
            }
        }
        let mut x = if ft.fl & (TF_VARIADIC | TF_OLD) != 0 {
            CALL_VARARG
        } else {
            0
        };
        let d = self.nd(target);
        if f.fl & X_TWICE != 0 || (d.op == GADDR && self.g.link.syms[d.a].returns_twice) {
            x |= CALL_TWICE;
            self.f.flags |= FN_TWICE;
            self.f.nlabels += 1;
            if self.args.n() == base + 2 && self.g.options.target.follows_microsoft() {
                self.pass_frame(ESTABLISHER_FRAME);
            }
        }
        if f.fl & X_NORETURN != 0 {
            x |= CALL_NORETURN;
        }
        if self.g.has_what_has_to_return
            && callee.k == E_MEM
            && self.features_for(self.lookup(callee.aux)) & features::HAS_TO_RETURN != 0
        {
            self.f.flags |= FN_KEEPS_FRAME;
        }
        if rmt == AGG && abi != ABI_MEM {
            x |= CALL_MULTI;
        }
        let comes_as = match self.kind(ret) {
            KVECTOR.. if rmt != AGG => self.following(convention, |it| it.type_in_calls(ret)),
            _ => rmt,
        };
        let mut stack_pointer = 0;
        if places.align > 16 {
            (target, stack_pointer) = (self.stash(target), self.align_stack(base, &mut places));
        }
        let mut n = self.emit_call(
            target,
            base,
            x,
            match comes_as {
                AGG => VOID,
                mt => vt_of(mt),
            },
            places.stack,
            places.fpr,
            result,
            match abi {
                ABI_HALVES..ABI_MEM => ABI_FLOATS | abi & 3,
                _ => abi,
            },
        );
        let call = n;
        if stack_pointer != 0 {
            let back = self.mk(SPRESTORE, VOID, F_SIDE | 0x10, 0, stack_pointer, 0, 0);
            if rmt < AGG {
                let value = self.stash(n);
                n = self.comma(back, value);
            } else {
                n = self.comma(n, back);
            }
        }
        let e = if rmt == AGG {
            self.eval(n);
            let mut at = if result != 0 {
                self.laddr(result, 0)
            } else {
                in_memory
            };
            if (ABI_HALVES..ABI_MEM).contains(&abi) {
                let spread = core::mem::replace(&mut at, self.address_of_temp(ret));
                self.move_halves(abi, (at, 2), (spread, 4));
            }
            let e = Ex {
                fl: X_TEMP,
                ..memx(at, ret)
            };
            if self.is_wide(ret) || self.t(ret).mt != AGG {
                self.rv(e)?
            } else {
                e
            }
        } else {
            if comes_as != rmt {
                n = self.same_bits(n, rmt);
            }
            if rmt < I32 {
                n = self.un(EXT, I32, rmt, n);
            }
            rvx(n, ret)
        };
        let returns_alike = convention == self.convention_of_function()
            && ((features ^ self.f.features) & (AVX | AVX512F) == 0
                || !matches!(self.t(ret).size, 32 | 64));
        if rmt < I32 && stack_pointer == 0 && returns_alike {
            self.ir.nodes[e.n].c = self.kind_of_narrow_result(ret);
        }
        self.note_value_of_call(e, begins);
        self.f.last_call = LastCall {
            node: call * (stack_pointer == 0 && returns_alike) as u32,
            aligns_stack: stack_pointer != 0,
            result: [e.k as u32, e.n, e.aux],
            ty: ret,
            end: self.ir.stmts.n(),
            lends_copies: places.lends_copies,
        };
        Ok(e)
    }
    /// Other compilers go by the caller, and are saved by inlining where that is wrong.
    #[inline(always)]
    fn features_for_call(&mut self, callee: Ex, target: u32) -> Features {
        match self.g.has_wide_vectors {
            true => self.features_for_call_that_may_pass_vectors(callee, target),
            false => self.f.features,
        }
    }
    #[cold]
    extern "C" fn features_for_call_that_may_pass_vectors(
        &mut self,
        callee: Ex,
        target: u32,
    ) -> Features {
        let d = *self.nd(target);
        let g = if d.op == GADDR { d.a } else { 0 };
        if let Some(features) = self.features_of_body(g) {
            return features;
        }
        let s = self.lookup(callee.aux * (g != 0 && callee.k == E_MEM) as u32);
        let (mut features, mut is_here) = (self.f.features, false);
        if g != 0 && self.syms[s].kind == SY_GLOBAL && self.syms[s].v == g {
            is_here = self.syms[s].fl & SF_STATIC != 0 && self.g.link.defines(g);
            features = match is_here {
                true => self.features_for(s),
                false => features | self.features_noted_for(s).unwrap_or(0),
            };
        }
        let function = match self.kind(callee.ty) {
            KFUNC => callee.ty,
            _ => self.t(callee.ty).base,
        };
        if (self.types_in_function(function)).any(|it| matches!(self.t(it).size, 32 | 64)) {
            self.f.passes_vectors_its_own_way |= !is_here;
            if g != 0 {
                self.assume(g, Assumed::Features(features));
            }
        }
        features
    }
    pub(crate) fn features_of_body(&self, g: u32) -> Option<Features> {
        let l = &self.g.link;
        let body = Some(l.syms[l.aliased(g)].body).filter(|&it| it != 0)?;
        Some(self.features_of(&self.g.bodies[body]))
    }
    extern "C" fn note_if_yet_to_be_defined(&mut self, callee: Ex) {
        let s = self.syms[self.lookup(callee.aux)];
        if s.kind == SY_GLOBAL
            && s.fl & SF_ALWAYS_INLINE != 0
            && self.g.link.syms[s.v].body == 0
            && !self.g.link.defines(s.v)
        {
            self.assume(s.v, Assumed::CanBeCalled);
        }
    }
    #[cold]
    fn is_left_to_builtin(&mut self, id: u32) -> bool {
        let g = (self.g.link).global(self.idents[id].name(&self.long_names), true);
        self.assume(g, Assumed::IsMissing);
        !self.g.link.defines(g)
    }
    /// Returns the function, which takes its block for the first argument.
    #[cold]
    fn pass_block(&mut self, block: u32, places: &mut Places) -> u32 {
        let block = self.stash(block);
        self.args.extend(&[block, places.scalar(I64)]);
        let invoke = self.add_off(block, 16);
        self.load(I64, invoke, false)
    }
    #[cold]
    fn rare_argument(&mut self, n: u32, ty: Ty, places: &mut Places) -> (u32, u8) {
        if self.is_value_by_reference(ty) {
            places.lends_copies = true;
            return (self.address_of_copy(n, ty), I64);
        }
        let mt = self.type_of_argument(ty, places);
        (self.same_bits(n, mt), mt)
    }
    fn address_of_copy(&mut self, n: u32, ty: Ty) -> u32 {
        let room = if self.t(ty).size < 16 { T_U128 } else { ty };
        let copy = self.address_of_temp(room);
        let it = &mut self.ir.vars[self.ir.nodes[copy].a];
        it.align = it.align.max(it.size);
        self.escapes(copy);
        let s = self.store(self.t(ty).mt, copy, n, false);
        self.comma(s, copy)
    }
    #[cold]
    fn pass_float_like_integer(&mut self, n: u32, mt: u8, places: &Places) -> (u32, u8) {
        if places.floats == Floats::LikeIntegers {
            return (self.bits_as(as_integer(mt), n), as_integer(mt));
        }
        let n = self.stash(n);
        if let Some(place) = places.next_gpr() {
            let bits = self.bits_as(as_integer(mt), n);
            self.args.extend(&[bits, place]);
        }
        (n, mt)
    }
    /// For arguments that ask for more than a call gives them. Returns what the stack pointer has been.
    #[cold]
    fn align_stack(&mut self, base: u32, places: &mut Places) -> u32 {
        for i in (base..self.args.n()).step_by(2) {
            let d = *self.nd(self.args[i]);
            self.args[i] = if d.op == OPAQUE {
                let address = self.stash(d.a);
                self.mk2(OPAQUE, I64, 0, 0, address, d.b, 0)
            } else {
                self.stash(self.args[i])
            };
        }
        self.f.flags |= FN_ALLOCA;
        places.stack = align_up(places.stack as u64, places.align as u64) as u32;
        let former = self.mk(SPSAVE, I64, F_SIDE | 0x10, 0, 0, 0, 0);
        let (former, mask) = (self.stash(former), self.iconst(I64, -(places.align as i64)));
        let aligned = self.bin(AND, I64, former, mask);
        let set = self.mk(SPRESTORE, VOID, F_SIDE | 0x10, 0, aligned, 0, 0);
        self.eval(set);
        former
    }
    /// In `extra`: bytes on the stack, vector registers, result variable, its classes, then the arguments.
    pub(crate) fn emit_call(
        &mut self,
        mut target: u32,
        base: u32,
        mut x: u8,
        ty: u8,
        stack: u32,
        fpr: u32,
        result: u32,
        abi: u8,
    ) -> u32 {
        let at = self.ir.extra.n();
        self.f.out = self.f.out.max(stack);
        self.ir.extra.extend(&[stack, fpr, result, abi as u32]);
        self.ir.extra.extend(self.args.slice(base, self.args.n()));
        let count = (self.args.n() - base) / 2;
        self.args.truncate(base);
        let d = self.nd(target);
        if d.op == GADDR && d.imm() == 0 && d.a != 0 {
            x |= CALL_DIRECT;
            target = d.a;
        }
        self.note_call();
        self.note_action();
        self.mk(
            CALL,
            ty,
            F_CALL | F_SIDE | F_TRAP | 0x10,
            x,
            target,
            at,
            count,
        )
    }
    #[cold]
    pub(crate) fn call_runtime(&mut self, name: &str, ty: u8, args: &[u32]) -> u32 {
        match self.asm.reserved {
            0 => self.call_by_name(name, ty, args),
            _ => self.call_keeping_global_registers(name, ty, args),
        }
    }
    pub(crate) fn call_by_name(&mut self, name: &str, ty: u8, args: &[u32]) -> u32 {
        let base = self.args.n();
        let mut places = self.places();
        for &a in args {
            let place = places.scalar(self.nd(a).ty);
            self.args.extend(&[a, place]);
        }
        let g = self.g.link.global(name.as_bytes(), true);
        let target = self.gaddr(g, 0);
        self.emit_call(target, base, 0, ty, places.stack, places.fpr, 0, 0)
    }
    /// What takes more than 64 bits comes to the highest number.
    pub(crate) fn const_int(&mut self) -> Res<i64> {
        let v = self.const_with_sign()?;
        Ok(if has_64_bits(v) { v as i64 } else { i64::MAX })
    }
    pub(crate) fn const_with_sign(&mut self) -> Res<i128> {
        Ok(self.const_with_type()?.0)
    }
    /// A basic one.
    pub(crate) fn const_with_type(&mut self) -> Res<(i128, Ty)> {
        let mark = self.mark();
        let e = self.without_strictness(Self::conditional)?;
        let e = self.rv(e)?;
        self.drop_code_since(mark);
        if !self.is_const(e.n) || (e.k == E_PAIR && !self.is_const(e.aux)) {
            return self.err("constant expression required");
        } else if !self.is_int(e.ty) {
            return self.err_about("integer required, not", e.ty);
        }
        let v = self.nd(e.n).imm();
        let v = match (self.t(e.ty).mt, self.is_unsigned(e.ty)) {
            _ if e.k == E_PAIR => (self.nd(e.aux).imm() as i128) << 64 | v as u64 as i128,
            (I32, true) => v as u32 as i128,
            (I64, true) => v as u64 as i128,
            _ => v as i128,
        };
        Ok((v, (self.kind(e.ty) as Ty) << 2))
    }
}
