//! `__float128` on x64, whose values are kept as vectors.
use crate::expr::*;
use crate::float::{Format, LongDouble};
use crate::ir::*;
use crate::lex::*;
use crate::types::*;
use crate::*;

const FROM_EXTENDED: &str = "{union{long double f;struct{unsigned long long m;unsigned short t;}p;}u={x};\
    unsigned long long m=u.p.m,t=u.p.t,e=t&32767;union{unsigned long long w[2];__float128 f;}\
    v={{m<<49,t<<48|m<<1>>16|(!e&m>>63)<<48|(unsigned long long)(e==32767&&m<<1)<<47}};return v.f;}";
/// To nearest, ties to even.
const TO_EXTENDED: &str = "{union{__float128 f;unsigned long long w[2];}v={x};\
    unsigned long long h=v.w[1],e=h>>48&32767,one=1ull<<63,m=(e?one:0)|h<<16>>1|v.w[0]>>49,r=v.w[0]<<15;\
    if(e==32767){if(m<<1|r)m|=one>>1;}else if(r>one||r==one&&m&1){if(!++m)m=one,e++;else if(m==one)e=1;}\
    union{struct{unsigned long long m;unsigned short t;}p;long double f;}u={{m,h>>63<<15|e}};return u.f;}";

impl Tu {
    pub(crate) fn is_quad(&self, ty: Ty) -> bool {
        let t = self.t(ty);
        (t.kind, t.mt) == (KSOFT, V128)
    }

    pub(crate) fn quad(&mut self, v: LongDouble) -> u32 {
        self.value_of_bytes(V128, &v.to_bytes())
    }

    pub(crate) fn known_quad(&mut self, n: u32) -> Option<LongDouble> {
        let bytes = self.bytes_of_constant(n)?;
        let bytes = *bytes.first_chunk().filter(|_| self.nd(n).ty == V128)?;
        Some(LongDouble::from_bytes(Format::QUADRUPLE, bytes))
    }

    fn call_of_text(&mut self, [name, ty, body]: [&str; 3], mt: u8, n: u32) -> Res<u32> {
        self.define_unless_defined(name, &|| [ty.into(), body.into()])?;
        Ok(self.call_runtime(name, mt, &[n]))
    }

    pub(crate) fn known_as_quad(&mut self, e: Ex) -> Option<LongDouble> {
        if let Some(value) = self.known_float(e.n) {
            return Some(LongDouble::from_f64(Format::QUADRUPLE, value));
        } else if !self.is_const(e.n) {
            return Some(self.known_long_double(e.n)?.in_format(Format::QUADRUPLE));
        }
        let (is_negative, magnitude) = self.known_sign_and_magnitude(e)?;
        let known = LongDouble::from_integer(Format::QUADRUPLE, is_negative, magnitude);
        Some(known)
    }

    /// Of an integer.
    pub(crate) fn known_sign_and_magnitude(&self, e: Ex) -> Option<(bool, u128)> {
        let (d, is_unsigned) = (self.nd(e.n), self.is_unsigned(e.ty));
        let exact = match d.op {
            CONST if e.k == E_PAIR && !self.is_const(e.aux) => return None,
            CONST if e.k == E_PAIR => (self.nd(e.aux).imm() as i128) << 64 | d.imm() as u64 as i128,
            CONST if is_unsigned && d.ty == I32 => d.imm() as u32 as i128,
            CONST if is_unsigned => d.imm() as u64 as i128,
            CONST => d.imm() as i128,
            _ => return None,
        };
        Some(match exact < 0 && !is_unsigned {
            true => (true, exact.unsigned_abs()),
            false => (false, exact as u128),
        })
    }

    /// A `float` that is no number keeps its bits in an integer.
    pub(crate) fn known_float(&self, n: u32) -> Option<f64> {
        match *self.nd(n) {
            d if d.op == FCONST => Some(self.fval(n)),
            d if (d.op, d.ty) == (BITCAST, F32) && self.is_const(d.a) => {
                Some(f32::from_bits(self.nd(d.a).imm() as u32) as f64)
            }
            _ => None,
        }
    }

    extern "C" fn quad_from(&mut self, mut e: Ex) -> Res<u32> {
        if self.is_half(e.ty) {
            e = self.half_as_float(e);
        }
        if let Some(known) = self.known_as_quad(e) {
            return Ok(self.quad(known));
        }
        let is_unsigned = self.is_unsigned(e.ty) as usize;
        if e.k == E_PAIR {
            let name = ["__floattitf", "__floatuntitf"][is_unsigned];
            return Ok(self.call_runtime(name, V128, &[e.n, e.aux]));
        }
        let name = match self.nd(e.n).ty {
            I32 => ["__floatsitf", "__floatunsitf"][is_unsigned],
            I64 => ["__floatditf", "__floatunditf"][is_unsigned],
            F32 => "__extendsftf2",
            F64 => "__extenddftf2",
            _ => {
                let text = [
                    "quad from long double",
                    "__float128(long double x)",
                    FROM_EXTENDED,
                ];
                return self.call_of_text(text, V128, e.n);
            }
        };
        Ok(self.call_runtime(name, V128, &[e.n]))
    }

    /// One of the two is of this type.
    pub(crate) extern "C" fn conv_with_quad(&mut self, e: Ex, to: Ty) -> Res<u32> {
        let (t, is_unsigned) = (*self.t(to), self.is_unsigned(to) as usize);
        if !self.is_quad(e.ty) {
            return self.quad_from(e);
        } else if t.mt == V128 {
            return Ok(e.n);
        } else if t.kind == KBOOL {
            return Ok(self.truth_of_quad(e.n));
        }
        let known = self.known_quad(e.n);
        if t.kind == KSOFT {
            let is_brain = t.base == T_BRAIN;
            return if let Some(it) = known {
                Ok(self.iconst(I32, it.to_half(is_brain) as i64))
            } else if is_brain {
                let e = self.kept_value(e)?;
                let e = self.apply_generic(b"__bun_cc_rounded_to_odd", None, vec![e])?;
                let e = self.cast(e, T_LDOUBLE)?;
                self.conv(e, to)
            } else {
                let n = self.call_runtime("__trunctfhf2", F32, &[e.n]);
                Ok(self.lane(n, U16, 0))
            };
        }
        let (name, ty) = match (t.mt, known) {
            (F32, Some(it)) => return Ok(self.fconst(F32, it.to_f32() as f64)),
            (F64, Some(it)) => return Ok(self.fconst(F64, it.to_f64())),
            (F80, Some(it)) => return Ok(self.long_double(it.in_format(Format::EXTENDED))),
            (_, Some(it)) => {
                let n = self.iconst(I64, it.to_integer(64) as i64);
                return self.conv(rvx(n, T_LLONG), to);
            }
            (F32, _) => ("__trunctfsf2", T_FLOAT),
            (F64, _) => ("__trunctfdf2", T_DOUBLE),
            (F80, _) => {
                let text = [
                    "long double from quad",
                    "long double(__float128 x)",
                    TO_EXTENDED,
                ];
                return self.call_of_text(text, F80, e.n);
            }
            (I64, _) => (["__fixtfdi", "__fixunstfdi"][is_unsigned], T_LLONG),
            (I32, _) => (["__fixtfsi", "__fixunstfsi"][is_unsigned], T_INT),
            _ => ("__fixtfsi", T_INT),
        };
        let n = self.call_runtime(name, self.t(ty).mt, &[e.n]);
        self.conv(rvx(n, ty), to)
    }

    /// One or zero.
    #[cold]
    pub(crate) fn truth_of_quad(&mut self, n: u32) -> u32 {
        let zero = self.value_of_bytes(V128, &[0; 16]);
        self.comparison_of_quads(NE, n, zero)
    }

    fn comparison_of_quads(&mut self, k: u8, a: u32, b: u32) -> u32 {
        let (name, cc) = [
            ("__lttf2", C_LT),
            ("__gttf2", C_GT),
            ("__letf2", C_LE),
            ("__getf2", C_GE),
            ("__eqtf2", C_EQ),
            ("__netf2", C_NE),
        ][(k - LT) as usize];
        let order = match (self.known_quad(a), self.known_quad(b)) {
            (Some(x), Some(y)) => match x.compare(y) {
                Some(order) => self.iconst(I32, order as i64),
                None => return self.iconst(I32, (k == NE) as i64),
            },
            _ => self.call_runtime(name, I32, &[a, b]),
        };
        let zero = self.iconst(I32, 0);
        self.cmp(cc, order, zero)
    }

    /// One or zero.
    pub(crate) fn are_unordered(&mut self, ty: Ty, a: u32, b: u32) -> u32 {
        if !self.is_quad(ty) {
            return self.cmp(C_UNORD, a, b);
        } else if let (Some(x), Some(y)) = (self.known_quad(a), self.known_quad(b)) {
            return self.iconst(I32, x.compare(y).is_none() as i64);
        }
        let (n, zero) = (
            self.call_runtime("__unordtf2", I32, &[a, b]),
            self.iconst(I32, 0),
        );
        self.cmp(C_NE, n, zero)
    }

    pub(crate) extern "C" fn binop_of_quads(&mut self, k: u8, l: Ex, r: Ex) -> Res<Ex> {
        let (a, b) = (self.conv(l, T_FLOAT128)?, self.conv(r, T_FLOAT128)?);
        let (name, fold): (_, fn(_, _) -> _) = match k {
            LT..=NE => return Ok(rvx(self.comparison_of_quads(k, a, b), T_INT)),
            PLUS => ("__addtf3", LongDouble::add),
            MINUS => ("__subtf3", LongDouble::sub),
            STAR => ("__multf3", LongDouble::mul),
            SLASH => ("__divtf3", LongDouble::div),
            _ => return self.invalid_operands(SPELL[k as usize], l.ty, r.ty),
        };
        let n = match (self.known_quad(a), self.known_quad(b)) {
            (Some(x), Some(y)) => self.quad(fold(x, y)),
            _ => self.call_runtime(name, V128, &[a, b]),
        };
        Ok(rvx(n, T_FLOAT128))
    }

    #[cold]
    pub(crate) extern "C" fn negative_of_quad(&mut self, e: Ex) -> Ex {
        let n = match self.known_quad(e.n) {
            Some(it) => self.quad(it.neg()),
            None => {
                let sign = self.value_of_bytes(V128, &(1u128 << 127).to_le_bytes());
                self.registers().sse("pxor", true, e.n, sign)
            }
        };
        rvx(n, e.ty)
    }
}
