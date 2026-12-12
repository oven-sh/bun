use crate::expr::*;
use crate::float::{Format, LongDouble};
use crate::ir::{self, *};
use crate::lex::{self, *};
use crate::types::*;
use crate::*;

impl Tu {
    extern "C" fn stashed(&mut self, lo: u32, hi: u32, ty: Ty) -> Ex {
        let lo = self.stash(lo);
        let hi = self.stash(hi);
        pair(lo, hi, ty)
    }
    #[cold]
    pub(crate) extern "C" fn load_wide(&mut self, e: Ex) -> Ex {
        let a = if self.is_simple(e.n) {
            e.n
        } else {
            self.stash(e.n)
        };
        let b = self.add_off(a, 8);
        let vol = e.ty & Q_VOL != 0;
        if e.ty & 3 == Q_CONST
            && let (Some(lo), Some(hi)) = (self.constant_at(I64, a), self.constant_at(I64, b))
        {
            return pair(lo, hi, e.ty);
        }
        let (lo, hi) = (self.load(I64, a, vol), self.load(I64, b, vol));
        self.stashed(lo, hi, e.ty)
    }
    pub(crate) extern "C" fn store_wide(&mut self, l: Ex, r: Ex) -> Res<Ex> {
        let a = if self.is_simple(l.n) {
            l.n
        } else {
            self.stash(l.n)
        };
        let r = self.to_wide(r, l.ty)?;
        let b = self.add_off(a, 8);
        for (at, v) in [(a, r.n), (b, r.aux)] {
            let s = self.store(I64, at, v, l.ty & Q_VOL != 0);
            self.eval(s);
        }
        Ok(r)
    }
    pub(crate) extern "C" fn are_wide_bits(&self, e: Ex) -> bool {
        e.fl & X_BITFIELD != 0 && (self.is_wide(e.ty) || bytes_of_unit(e.aux as u8) > 8)
    }
    /// The places and the units of the halves of the bytes that a bit-field takes. The upper one may not be there.
    fn halves_of_bits(&mut self, e: Ex) -> impl Iterator<Item = (u32, u8)> + use<> {
        let (a, bytes) = (self.stash(e.n), (e.bfo % 8 + e.bfw).div_ceil(8) as u64);
        let low = self.add_off(a, e.bfo as i64 / 8);
        let high = self.add_off(low, 8);
        let both = [(low, bytes.min(8)), (high, bytes.saturating_sub(8))];
        (both.into_iter().filter(|it| it.1 != 0)).map(|(at, bytes)| (at, unit_of(bytes)))
    }
    extern "C" fn load_halves(&mut self, e: Ex) -> Ex {
        let mut halves = [self.iconst(I64, 0); 2];
        for (half, (at, unit)) in halves.iter_mut().zip(self.halves_of_bits(e)) {
            let known = (e.ty & 3 == Q_CONST).then(|| self.constant_at(unit, at));
            let n =
                (known.flatten()).unwrap_or_else(|| self.load_unit(unit, at, e.ty & Q_VOL != 0));
            *half = self.resize(n, I64);
        }
        self.stashed(halves[0], halves[1], T_U128)
    }
    /// Those from `first` on.
    extern "C" fn extract_wide_bits(&mut self, bits: Ex, e: Ex, first: u8) -> Ex {
        let unused = 128 - e.bfw as i64;
        let (up, down) = (
            self.iconst(I32, unused - first as i64),
            self.iconst(I32, unused),
        );
        let wide = T_I128 + self.is_unsigned(e.ty) as u32 * 4;
        let bits = self.wide_shift(lex::SHL, pair(bits.n, bits.aux, wide), up);
        let value = self.wide_shift(lex::SHR, bits, down);
        let has_own_type = self.g.options.target.is_linux() && e.bfw < 128;
        if e.bfw <= 32 || !self.is_wide(e.ty) {
            self.extract_bits(value.n, e, 0)
        } else if has_own_type && e.bfw <= 64 {
            let ty = T_LONG + self.is_unsigned(e.ty) as u32 * 4;
            self.extract_bits(value.n, Ex { ty, ..e }, 0)
        } else {
            Ex {
                fl: has_own_type as u8 * X_BITFIELD,
                bfw: e.bfw,
                ..value
            }
        }
    }
    #[cold]
    pub(crate) extern "C" fn wrap_wide_bits(&mut self, e: Ex, width: u8) -> Ex {
        self.extract_wide_bits(e, Ex { bfw: width, ..e }, 0)
    }
    #[cold]
    pub(crate) extern "C" fn as_wide_as(&mut self, e: Ex, other: Ex) -> Ex {
        match other.fl & X_BITFIELD {
            0 => e,
            _ => self.wrap_wide_bits(e, other.bfw),
        }
    }
    #[cold]
    pub(crate) fn binop_of_wide_bits(
        &mut self,
        k: u8,
        [l, r]: [Ex; 2],
        (ty, width): (Ty, u8),
    ) -> Res<Ex> {
        let (l, r) = (self.to_wide(l, ty)?, self.to_wide(r, ty)?);
        let (l, r) = (self.in_width(l, width), self.in_width(r, width));
        let e = self.wide_binop(k, l, r, ty)?;
        Ok(if k < LT { self.in_width(e, width) } else { e })
    }
    #[cold]
    pub(crate) extern "C" fn load_wide_bits(&mut self, e: Ex) -> Res<Ex> {
        let bits = self.load_halves(e);
        Ok(self.extract_wide_bits(bits, e, e.bfo % 8))
    }
    #[cold]
    pub(crate) extern "C" fn store_wide_bits(&mut self, l: Ex, r: Ex) -> Res<Ex> {
        let l = Ex {
            n: self.stash(l.n),
            ..l
        };
        let value = self.cast(r, l.ty)?;
        let value = self.to_wide(value, T_U128)?;
        let (old, first) = (self.load_halves(l), self.iconst(I32, l.bfo as i64 % 8));
        let new = self.wide_shift(lex::SHL, value, first);
        let mask = u128::MAX >> (128 - l.bfw) << (l.bfo % 8);
        let halves = [(old.n, new.n, mask), (old.aux, new.aux, mask >> 64)];
        for ((at, unit), (old, new, mask)) in self.halves_of_bits(l).zip(halves) {
            let (take, keep) = (
                self.iconst(I64, mask as i64),
                self.iconst(I64, !mask as i64),
            );
            let (new, old) = (self.bin(AND, I64, new, take), self.bin(AND, I64, old, keep));
            let both = self.bin(OR, I64, old, new);
            let both = self.resize(both, if unit >= 16 { I64 } else { vt_of(unit) });
            let s = self.store_unit(unit, at, both, l.ty & Q_VOL != 0);
            self.eval(s);
        }
        Ok(self.extract_wide_bits(value, l, 0))
    }
    fn widens_with_zeros(&self, ty: Ty) -> bool {
        self.is_unsigned(ty) && !(self.kind(ty) == KPTR && self.g.options.target.is_linux())
    }
    /// One node that converts a value and puts it into two variables.
    #[cold]
    pub(crate) extern "C" fn set_pair(&mut self, lo: u32, hi: u32, e: Ex) -> Res<u32> {
        if e.k == E_PAIR {
            let (a, b) = (self.set_var(lo, e.n), self.set_var(hi, e.aux));
            return Ok(self.comma(a, b));
        }
        let v = self.conv(e, T_LLONG)?;
        let a = self.set_var(lo, v);
        let top = if self.widens_with_zeros(e.ty) {
            self.iconst(I64, 0)
        } else {
            let (x, s) = (self.var_node(lo), self.iconst(I32, 63));
            self.bin(SAR, I64, x, s)
        };
        let b = self.set_var(hi, top);
        Ok(self.comma(a, b))
    }
    pub(crate) extern "C" fn to_wide(&mut self, e: Ex, to: Ty) -> Res<Ex> {
        let e = self.rv(e)?;
        let e = self.real_part(e);
        if e.k == E_PAIR {
            return Ok(pair(e.n, e.aux, to));
        }
        if self.is_vector(e.ty) {
            return self.cast_vector(e, to);
        } else if self.is_half(e.ty) {
            let e = self.half_as_float(e);
            return self.to_wide(e, to);
        }
        if self.is_float(e.ty) || self.is_quad(e.ty) {
            let known = match self.known_long_double(e.n) {
                None if self.is_quad(e.ty) => self.known_quad(e.n),
                None if self.nd(e.n).op == FCONST => {
                    Some(LongDouble::from_f64(Format::QUADRUPLE, self.fval(e.n)))
                }
                it => it,
            };
            if let Some(v) = known.map(|it| it.to_integer(128)) {
                let (low, high) = (v as i64, (v >> 64) as i64);
                return Ok(pair(self.iconst(I64, low), self.iconst(I64, high), to));
            }
            if self.is_quad(e.ty) {
                let of_library = ["__fixtfti", "__fixunstfti"][self.is_unsigned(to) as usize];
                let name = format!("by way of {of_library}");
                self.define_unless_defined(&name, &|| {
                    let body = format!("{{__int128 {of_library}(__float128);*z={of_library}(x);}}");
                    ["void(__int128*z,__float128 x)".into(), body]
                })?;
                return Ok(self.wide_call(&name, &[e.n], to));
            } else if self.t(e.ty).mt != F80 {
                let x = self.conv(e, T_DOUBLE)?;
                return Ok(self.wide_call("__bun_cc_double_to_int128", &[x], to));
            }
            let v = self.temp_agg(T_U128);
            let a = self.laddr(v, 0);
            let s = self.store(F80, a, e.n, false);
            self.eval(s);
            let bits = self.load_wide(memx(a, T_U128));
            let halves = [bits.n, bits.aux];
            return Ok(self.wide_call("__bun_cc_long_double_to_int128", &halves, to));
        }
        let lo = self.conv(e, T_LLONG)?;
        let lo = self.stash(lo);
        if self.widens_with_zeros(e.ty) {
            return Ok(pair(lo, self.iconst(I64, 0), to));
        }
        let s = self.iconst(I32, 63);
        let hi = self.bin(SAR, I64, lo, s);
        Ok(pair(lo, hi, to))
    }
    fn wide_call(&mut self, name: &str, args: &[u32], ty: Ty) -> Ex {
        let v = self.temp_agg(T_U128);
        let a = self.laddr(v, 0);
        let c = self.call_runtime(name, VOID, &[&[a], args].concat());
        self.eval(c);
        self.load_wide(memx(a, ty))
    }
    #[cold]
    pub(crate) extern "C" fn wide_to_float(&mut self, e: Ex, to: Ty) -> Res<u32> {
        let is_unsigned = self.is_unsigned(e.ty);
        if self.t(to).mt == F80 {
            // All is exact but the sum.
            let high = rvx(e.aux, if is_unsigned { T_ULLONG } else { T_LLONG });
            let (low, high) = (self.conv(rvx(e.n, T_ULLONG), to)?, self.conv(high, to)?);
            let weight = self.fconst(F80, 18446744073709551616.0);
            let high = self.bin(MUL, F80, high, weight);
            return Ok(self.bin(ADD, F80, high, low));
        }
        if self.is_const(e.n) && self.is_const(e.aux) && !self.is_strict() {
            let v = (self.nd(e.aux).imm() as i128) << 64 | self.nd(e.n).imm() as u64 as i128;
            let mt = self.t(to).mt;
            let near = match (mt, is_unsigned) {
                (F32, true) => v as u128 as f32 as f64,
                (F32, false) => v as f32 as f64,
                (_, true) => v as u128 as f64,
                (_, false) => v as f64,
            };
            return Ok(self.fconst(mt, near));
        }
        let u = self.iconst(I32, is_unsigned as i64);
        if self.kind(to) == KFLOAT {
            return Ok(self.call_runtime("__bun_cc_int128_to_float", F32, &[e.n, e.aux, u]));
        }
        Ok(self.call_runtime("__bun_cc_int128_to_double", F64, &[e.n, e.aux, u]))
    }
    #[cold]
    pub(crate) extern "C" fn wide_shift(&mut self, k: u8, l: Ex, s: u32) -> Ex {
        let op = if k == lex::SHL {
            ir::SHL
        } else if self.is_unsigned(l.ty) {
            ir::SHR
        } else {
            SAR
        };
        if !self.is_const(s) {
            let o = self.iconst(I32, (op - ir::SHL) as i64);
            return self.wide_call("__bun_cc_shift128", &[l.n, l.aux, s, o], l.ty);
        }
        let c = self.nd(s).imm() & 127;
        if c == 0 {
            return l;
        }
        let (near, far, zero) = (
            self.iconst(I32, c & 63),
            self.iconst(I32, 64 - (c & 63)),
            self.iconst(I64, 0),
        );
        let (lo, hi);
        if op == ir::SHL {
            if c >= 64 {
                (lo, hi) = (zero, self.bin(op, I64, l.n, near));
            } else {
                let (a, b) = (
                    self.bin(op, I64, l.aux, near),
                    self.bin(ir::SHR, I64, l.n, far),
                );
                (lo, hi) = (self.bin(op, I64, l.n, near), self.bin(OR, I64, a, b));
            }
        } else if c >= 64 {
            let s = self.iconst(I32, 63);
            (lo, hi) = (
                self.bin(op, I64, l.aux, near),
                if op == SAR {
                    self.bin(SAR, I64, l.aux, s)
                } else {
                    zero
                },
            );
        } else {
            let (a, b) = (
                self.bin(ir::SHR, I64, l.n, near),
                self.bin(ir::SHL, I64, l.aux, far),
            );
            (lo, hi) = (self.bin(OR, I64, a, b), self.bin(op, I64, l.aux, near));
        }
        self.stashed(lo, hi, l.ty)
    }
    #[cold]
    pub(crate) extern "C" fn wide_unless_it_overflows(&mut self, k: u8, l: Ex, r: Ex) -> Res<Ex> {
        let (l, r) = (self.to_wide(l, T_I128)?, self.to_wide(r, T_I128)?);
        let are_known = [l.n, l.aux, r.n, r.aux].iter().all(|&it| self.is_const(it));
        if are_known || self.is_outside_of_code() {
            return self.wide_binop(k, l, r, T_I128);
        }
        let name = match k {
            PLUS => "add",
            MINUS => "sub",
            _ => "mul",
        };
        let text = format!("({{T r;if(__builtin_{name}_overflow(a,b,&r))__builtin_abort();r;}});");
        self.evaluate(text.as_bytes(), &[(b"T", T_I128)], &[(b"a", l), (b"b", r)])
    }
    #[cold]
    pub(crate) extern "C" fn wide_binop(&mut self, k: u8, l: Ex, r: Ex, ty: Ty) -> Res<Ex> {
        let (l, r) = (self.to_wide(l, ty)?, self.to_wide(r, ty)?);
        let u = self.is_unsigned(ty);
        let (lo, hi);
        match k {
            PLUS | MINUS => {
                let op = if k == PLUS { ADD } else { SUB };
                let x = self.bin(op, I64, l.n, r.n);
                lo = self.stash(x);
                let carry = if k == PLUS {
                    self.cmp(C_B, lo, l.n)
                } else {
                    self.cmp(C_B, l.n, r.n)
                };
                let carry = self.widen(carry, true);
                let x = self.bin(op, I64, l.aux, r.aux);
                hi = self.bin(op, I64, x, carry);
                let hi = self.stash(hi);
                return Ok(pair(lo, hi, ty));
            }
            STAR => {
                lo = self.bin(MUL, I64, l.n, r.n);
                let (a, b, c) = (
                    self.bin(UMULHI, I64, l.n, r.n),
                    self.bin(MUL, I64, l.n, r.aux),
                    self.bin(MUL, I64, l.aux, r.n),
                );
                let x = self.bin(ADD, I64, a, b);
                hi = self.bin(ADD, I64, x, c);
            }
            SLASH | PERCENT => {
                if [l.n, l.aux, r.n, r.aux].iter().all(|&n| self.is_const(n)) {
                    let v = |e: Ex| {
                        (self.nd(e.aux).imm() as i128) << 64 | self.nd(e.n).imm() as u64 as i128
                    };
                    let (a, b) = (v(l), v(r));
                    let q = match (k == SLASH, u) {
                        (true, true) => (a as u128).checked_div(b as u128).map(|q| q as i128),
                        (true, false) => a.checked_div(b),
                        (false, true) => (a as u128).checked_rem(b as u128).map(|q| q as i128),
                        _ => a.checked_rem(b),
                    };
                    if let Some(q) = q {
                        let (lo, hi) = (q as i64, (q >> 64) as i64);
                        return Ok(pair(self.iconst(I64, lo), self.iconst(I64, hi), ty));
                    }
                }
                let o = self.iconst(I32, (k == PERCENT) as i64 * 2 + u as i64);
                return Ok(self.wide_call("__bun_cc_divide128", &[l.n, l.aux, r.n, r.aux, o], ty));
            }
            AMP | CARET | BAR => {
                let op = if k == AMP {
                    AND
                } else if k == BAR {
                    OR
                } else {
                    XOR
                };
                (lo, hi) = (self.bin(op, I64, l.n, r.n), self.bin(op, I64, l.aux, r.aux));
            }
            EQ | NE => {
                let (a, b) = (
                    self.bin(XOR, I64, l.n, r.n),
                    self.bin(XOR, I64, l.aux, r.aux),
                );
                let (x, z) = (self.bin(OR, I64, a, b), self.iconst(I64, 0));
                return Ok(rvx(
                    self.cmp(if k == EQ { C_EQ } else { C_NE }, x, z),
                    T_INT,
                ));
            }
            _ => {
                let strict = if k == LT || k == LE {
                    if u { C_B } else { C_LT }
                } else if u {
                    C_A
                } else {
                    C_GT
                };
                let (a, e, b) = (
                    self.cmp(strict, l.aux, r.aux),
                    self.cmp(C_EQ, l.aux, r.aux),
                    self.cmp([C_B, C_A, C_BE, C_AE][(k - LT) as usize], l.n, r.n),
                );
                let x = self.bin(AND, I32, e, b);
                return Ok(rvx(self.bin(OR, I32, a, x), T_INT));
            }
        }
        Ok(self.stashed(lo, hi, ty))
    }
}
