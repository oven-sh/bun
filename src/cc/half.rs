//! `_Float16`, `__bf16` and `__fp16`, whose values are kept as integers.
use crate::expr::*;
use crate::features::{AVX512FP16, F16C, FP16};
use crate::float::{float_from_half, half_from_double};
use crate::ir::{self, *};
use crate::lex::*;
use crate::target::Arch;
use crate::types::*;
use crate::*;

impl Tu {
    pub(crate) fn is_half(&self, ty: Ty) -> bool {
        self.kind(ty) == KSOFT && self.t(ty).size == 2
    }

    fn has(&self, on_x64: features::Features, on_arm64: features::Features) -> bool {
        let wanted = match self.g.options.target.arch {
            Arch::X64 => on_x64,
            Arch::Arm64 => on_arm64,
        };
        (self.f.features | self.g.features_of_machine) & wanted == wanted
    }

    /// Exactly.
    #[cold]
    pub(crate) extern "C" fn half_as_float(&mut self, e: Ex) -> Ex {
        let (t, mut n) = (*self.t(e.ty), e.n);
        if t.mt == F32 {
            return rvx(n, T_FLOAT);
        } else if t.base == T_BRAIN {
            let by = self.iconst(I32, 16);
            n = self.bin(ir::SHL, I32, n, by);
            return rvx(self.same_bits(n, F32), T_FLOAT);
        } else if self.is_const(n) {
            let bits = float_from_half(self.nd(n).imm() as u16).to_bits();
            let bits = self.iconst(I32, bits as i64);
            return rvx(self.same_bits(bits, F32), T_FLOAT);
        } else if !self.has(F16C, 0) {
            return rvx(
                self.call_runtime("__bun_cc_float_from_half", F32, &[n]),
                T_FLOAT,
            );
        }
        // No different from the call.
        self.note_action();
        n = self.same_bits(n, F32);
        let description = match self.g.options.target.arch {
            Arch::X64 => "=r vcvtph2ps %1,%0",
            Arch::Arm64 => "=r fcvt %s0,%h1",
        };
        rvx(self.insn(F32, description, &[n]), T_FLOAT)
    }

    fn half_from(&mut self, n: u32, is_brain: bool) -> Res<u32> {
        let d = *self.nd(n);
        let description = match (self.g.options.target.arch, d.ty) {
            _ if is_brain => None,
            (Arch::X64, F32) if self.has(F16C, 0) => Some("=r vcvtps2ph $4,%1,%0"),
            (Arch::X64, F64) if self.has(AVX512FP16, 0) => Some("=r vcvtsd2sh %1,%1,%0"),
            (Arch::Arm64, F32) => Some("=r fcvt %h0,%s1"),
            (Arch::Arm64, F64) => Some("=r fcvt %h0,%d1"),
            _ => None,
        };
        if let Some(value) = self.known_float(n)
            && (description.is_none() || !self.is_strict())
        {
            let bits = half_from_double(value, is_brain);
            return Ok(self.iconst(I32, bits as i64));
        } else if let Some(description) = description {
            self.note_action();
            let n = self.insn(F32, description, &[n]);
            return Ok(self.lane(n, U16, 0));
        }
        let flag = self.iconst(I32, is_brain as i64);
        if d.ty != F80 {
            let n = self.convert(F2F, F64, n);
            let n = if d.ty == F64 { self.nd(n).a } else { n };
            return Ok(self.call_runtime("__bun_cc_half_from_double", I32, &[n, flag]));
        }
        if let Some(known) = self.known_long_double(n) {
            return Ok(self.iconst(I32, known.to_half(is_brain) as i64));
        }
        let room = self.address_of_temp(T_LDOUBLE);
        let s = self.store(F80, room, n, false);
        let n = self.call_runtime("__bun_cc_half_from_long_double", I32, &[room, flag]);
        Ok(self.comma(s, n))
    }

    #[cold]
    pub(crate) extern "C" fn conv_with_half(&mut self, mut e: Ex, to: Ty) -> Res<u32> {
        let (from, t) = (*self.t(e.ty), *self.t(to));
        let is_number = |it: &Type| matches!(it.kind, KBOOL..=KLDOUBLE | KSOFT);
        if !is_number(&from) || !is_number(&t) {
            return self.err("bad conversion");
        } else if from.mt == V128 || t.mt == V128 {
            return self.conv_with_quad(e, to);
        }
        if from.kind == KSOFT {
            let is_brain = |it: &Type| it.base == T_BRAIN;
            if t.kind == KSOFT && from.mt == t.mt && is_brain(&from) == is_brain(&t) {
                return Ok(e.n);
            }
            e = self.half_as_float(e);
        }
        if t.kind != KSOFT {
            return self.conv(e, to);
        } else if t.mt == F32 {
            return self.conv(e, T_FLOAT);
        }
        let is_brain = t.base == T_BRAIN;
        if is_brain && (from.mt == I64 || e.k == E_PAIR) {
            e = self.kept_value(e)?;
            e = self.apply_generic(b"__bun_cc_with_53_bits", None, vec![e])?;
        }
        let n = match self.is_float(e.ty) {
            true => e.n,
            false => self.conv(e, if is_brain { T_DOUBLE } else { T_FLOAT })?,
        };
        self.half_from(n, is_brain)
    }

    /// One of them is of this kind.
    #[cold]
    pub(crate) extern "C" fn common_type_with_half(&mut self, a: Ty, b: Ty) -> Res<Ty> {
        let promoted = |ty: Ty| match self.t(ty) {
            t if t.kind == KSOFT && t.base == T_FP16 => T_FLOAT,
            _ => ty & !3,
        };
        let (a, b) = (promoted(a), promoted(b));
        let (half, other) = match self.kind(a) {
            KSOFT => (a, b),
            _ => (b, a),
        };
        let (t, o) = (*self.t(half), *self.t(other));
        match o.kind {
            KBOOL..=KLDOUBLE | KSOFT if t.mt == V128 || o.mt == V128 => Ok(T_FLOAT128),
            KSOFT if o.base != t.base => Ok(T_FLOAT),
            KSOFT => Ok(t.base + (t.mt.max(o.mt) == F32) as u32 * 4),
            KBOOL..=KLDOUBLE if t.kind != KSOFT => self.common_type(a, b),
            KBOOL..=KU128 => Ok(t.base + (t.mt == F32) as u32 * 4),
            KFLOAT..=KLDOUBLE => Ok(other),
            _ => self.err("arithmetic type required"),
        }
    }

    /// Where the processor cannot compute with them, rounding waits for an assignment or a cast.
    #[cold]
    pub(crate) extern "C" fn binop_with_half(&mut self, k: u8, l: Ex, r: Ex) -> Res<Ex> {
        let ty = self.common_type_with_half(l.ty, r.ty)?;
        if self.is_quad(ty) {
            return self.binop_of_quads(k, l, r);
        } else if !self.is_half(ty) {
            let (l, r) = (self.cast(l, ty)?, self.cast(r, ty)?);
            return self.binop(k, l, r);
        }
        let base = self.t(ty).base;
        let rounds = self.rounds_at_once(base);
        let (l, r) = match rounds {
            true => (self.cast(l, base)?, self.cast(r, base)?),
            false => (l, r),
        };
        let (l, r) = (self.cast(l, T_FLOAT)?, self.cast(r, T_FLOAT)?);
        let e = self.binop(k, l, r)?;
        if k >= LT {
            Ok(e)
        } else if rounds {
            self.cast(e, base)
        } else {
            Ok(rvx(e.n, base + 4))
        }
    }

    /// That shows in the values, so the machine has no say.
    pub(crate) fn rounds_at_once(&self, base: Ty) -> bool {
        let target = self.g.options.target;
        let computes_halves = match target.arch {
            Arch::X64 => AVX512FP16,
            Arch::Arm64 => FP16,
        };
        (base == T_HALF && self.f.features & computes_halves != 0)
            || self.g.options.rounds_halves
            || (base == T_HALF && target.arch == Arch::Arm64 && !target.is_linux())
    }

    /// For GCC it has the precision with which it computes.
    #[cold]
    pub(crate) fn literal_half(&mut self, (bits, wider): (u64, f32), ty: Ty) -> Ex {
        let narrow = rvx(self.iconst(I32, bits as i64), ty);
        let exact = self.half_as_float(narrow).n;
        if self.rounds_at_once(ty)
            || !self.g.options.target.is_linux()
            || (self.nd(exact).op == FCONST && self.fval(exact) == wider as f64)
        {
            return narrow;
        }
        rvx(self.fconst(F32, wider as f64), ty + 4)
    }

    #[cold]
    pub(crate) extern "C" fn negative_of_half(&mut self, e: Ex) -> Ex {
        let n = match self.t(e.ty).mt {
            F32 if self.nd(e.n).op == FCONST => self.fconst(F32, -self.fval(e.n)),
            F32 => self.un(NEG, F32, 0, e.n),
            _ => {
                let sign = self.iconst(I32, 0x8000);
                self.bin(XOR, I32, e.n, sign)
            }
        };
        rvx(n, e.ty)
    }

    /// For where the value counts as it is, with no type to convert it to.
    pub(crate) extern "C" fn rounded(&mut self, e: Ex) -> Res<Ex> {
        match *self.t(e.ty) {
            t if t.kind == KSOFT && t.mt == F32 => self.cast(e, t.base),
            t if t.kind == KCOMPLEX && e.k == E_PAIR => {
                self.to_complex(e, self.complex_as_it_is_kept(e.ty))
            }
            _ => Ok(e),
        }
    }
}
