//! `_Complex`. A value is a pair of nodes.
use crate::expr::*;
use crate::float::LongDouble;
use crate::ir::*;
use crate::lex::{self, *};
use crate::target::Arch;
use crate::types::*;
use crate::*;

/// What is infinite stays so, though a part of it may be NaN.
const PRODUCT: &str = "{T v[4]={a,b,c,d},x=a*c-b*d,y=a*d+b*c;if(x!=x&&y!=y){\
    int p[2]={__builtin_isinf(a)|__builtin_isinf(b),__builtin_isinf(c)|__builtin_isinf(d)};\
    if(p[0]|p[1]|__builtin_isinf(a*c)|__builtin_isinf(b*d)|__builtin_isinf(a*d)|__builtin_isinf(b*c)){\
    for(int i=0;i<4;i++)if(p[i/2]||v[i]!=v[i]){T r=__builtin_isinf(v[i]);v[i]=__builtin_signbit(v[i])?-r:r;}\
    x=__builtin_inf()*(v[0]*v[2]-v[1]*v[3]);y=__builtin_inf()*(v[0]*v[3]+v[1]*v[2]);}}z[0]=x;z[1]=y;}";
/// The algorithm of Baudin and Smith, which `float` does not need. `H` is half the largest number, `N` the smallest normal one, and `E` one by the distance from one to the next.
const QUOTIENT: &str = "{T v[4]={a,b,c,d},s=1,r,t,x,y,m=a<0?-a:a,n=b<0?-b:b,p=c<0?-c:c,q=d<0?-d:d;\
    if(sizeof(T)==4){double u=c,w=d,e=u*u+w*w;x=(a*u+b*w)/e;y=(b*u-a*w)/e;}else{\
    if(n>m)m=n;if(q>p)t=a,a=b,b=-t,t=c,c=d,d=-t,p=q;\
    if(m>=H)a/=2,b/=2,s*=2;if(p>=H)c/=2,d/=2,s/=2;if(m<=N*E*2)a*=E*E*2,b*=E*E*2,s/=E*E*2;if(p<=N*E*2)c*=E*E*2,d*=E*E*2,s*=E*E*2;\
    r=d/c;t=c+d*r;\
    if(d==0)x=(a+b*r)/t,y=(b-a*r)/t;else if(r>-N&&r<N)x=(a+d*(b/c))/t,y=(b-d*(a/c))/t;else x=b*r!=0||b==0?(a+b*r)/t:a/t+b/t*r,y=a*r!=0||a==0?(b-a*r)/t:b/t-a/t*r;\
    x*=s;y*=s;}if(x!=x&&y!=y){\
    int f[2]={__builtin_isinf(v[0])|__builtin_isinf(v[1]),__builtin_isinf(v[2])|__builtin_isinf(v[3])},i=f[1]*2;\
    if(v[2]==0&&v[3]==0)t=__builtin_signbit(v[2])?-__builtin_inf():__builtin_inf(),x=t*v[0],y=t*v[1];\
    else if(f[0]!=f[1]&&__builtin_isfinite(v[2-i])&&__builtin_isfinite(v[3-i])){\
    for(int k=i;k<i+2;k++)r=__builtin_isinf(v[k]),v[k]=__builtin_signbit(v[k])?-r:r;\
    if(m>=H||n>=H)v[0]/=2,v[1]/=2;t=i?0:__builtin_inf();x=t*(v[0]*v[2]+v[1]*v[3]);y=t*(v[1]*v[2]-v[0]*v[3]);}}z[0]=x;z[1]=y;}";

#[derive(Copy, Clone)]
struct Parts {
    real: Ex,
    /// None for a real number.
    imaginary: Option<Ex>,
}

impl Tu {
    pub(crate) fn is_complex(&self, ty: Ty) -> bool {
        self.kind(ty) == KCOMPLEX
    }

    #[cold]
    pub(crate) fn complex_of(&mut self, real: Ty) -> Res<Ty> {
        let t = *self.t(real);
        let real = match t.kind {
            KFLOAT..=KLDOUBLE | KSOFT if t.base != 0 => t.base >> 2,
            kind => kind as u32,
        };
        if !matches!(t.kind, KCHAR..=KULLONG | KFLOAT..=KLDOUBLE | KSOFT) {
            return self.err("unsupported: complex numbers of this type");
        }
        Ok(self.complex_with_parts(real << 2))
    }

    fn complex_with_parts(&mut self, real: Ty) -> Ty {
        let at = real as usize >> 2;
        if self.complex_types[at] == 0 {
            let t = *self.t(real);
            self.complex_types[at] = self.new_type(KCOMPLEX, AGG, t.size * 2, t.align, real);
        }
        self.complex_types[at]
    }

    /// The parts may be waiting to be rounded.
    pub(crate) fn complex_as_it_is_kept(&self, ty: Ty) -> Ty {
        match self.t(self.t(ty).base) {
            real if (real.kind, real.mt) == (KSOFT, F32) => {
                self.complex_types[real.base as usize >> 2]
            }
            _ => ty,
        }
    }

    pub(crate) fn real_type(&self, ty: Ty) -> Ty {
        match self.t(ty) {
            t if t.kind == KCOMPLEX => t.base,
            _ => ty,
        }
    }

    #[cold]
    pub(crate) extern "C" fn common_complex_type(&mut self, a: Ty, b: Ty) -> Res<Ty> {
        let (x, y) = (self.real_type(a), self.real_type(b));
        // The parts are not promoted.
        let real = match (self.kind(x), self.kind(y)) {
            (p @ KCHAR..KINT, q @ KCHAR..KINT) if self.is_complex(a) && self.is_complex(b) => {
                (p.max(q) as u32) << 2
            }
            _ => self.common_type(x, y)?,
        };
        let kept = self.complex_of(real)?;
        Ok(match (self.kind(real), self.t(real).mt) {
            (KSOFT, F32) => self.complex_with_parts(real),
            _ => kept,
        })
    }

    pub(crate) fn is_known(&mut self, n: u32) -> bool {
        matches!(self.nd(n).op, CONST | FCONST)
            || self.known_long_double(n).is_some()
            || self.known_quad(n).is_some()
    }

    /// In this type, for any number of uses.
    extern "C" fn kept_as(&mut self, e: Ex, ty: Ty) -> Res<Ex> {
        let n = self.conv(e, ty)?;
        Ok(rvx(if self.is_known(n) { n } else { self.stash(n) }, ty))
    }

    #[cold]
    pub(crate) extern "C" fn complex_from(&mut self, real: Ex, imaginary: Ex, ty: Ty) -> Res<Ex> {
        let base = self.t(ty).base;
        let (real, imaginary) = (self.kept_as(real, base)?, self.kept_as(imaginary, base)?);
        Ok(pair(real.n, imaginary.n, ty))
    }

    /// Of a value.
    extern "C" fn parts_of(&self, e: Ex) -> Parts {
        let base = self.real_type(e.ty);
        match self.is_complex(e.ty) {
            true => Parts {
                real: rvx(e.n, base),
                imaginary: Some(rvx(e.aux, base)),
            },
            false => Parts {
                real: e,
                imaginary: None,
            },
        }
    }

    extern "C" fn zero_of(&mut self, ty: Ty) -> Res<Ex> {
        let zero = rvx(self.iconst(I32, 0), T_INT);
        self.cast(zero, ty)
    }

    /// The address is simple.
    fn places_of_parts(&mut self, e: Ex) -> [Ex; 2] {
        let t = *self.t(e.ty);
        [e.n, self.add_off(e.n, t.size / 2)].map(|at| memx(at, t.base | e.ty & 3))
    }

    #[cold]
    pub(crate) extern "C" fn load_complex(&mut self, mut e: Ex) -> Res<Ex> {
        if !self.is_simple(e.n) {
            e.n = self.stash(e.n);
        }
        let [real, imaginary] = self.places_of_parts(e);
        self.complex_from(real, imaginary, e.ty)
    }

    #[cold]
    pub(crate) extern "C" fn store_complex(&mut self, mut l: Ex, r: Ex) -> Res<Ex> {
        if !self.is_simple(l.n) {
            l.n = self.stash(l.n);
        }
        let r = self.to_complex(r, l.ty)?;
        for (place, n) in self.places_of_parts(l).into_iter().zip([r.n, r.aux]) {
            let s = self.assign(place, rvx(n, place.ty & !3))?;
            self.discard(s)?;
        }
        Ok(r)
    }

    #[cold]
    pub(crate) extern "C" fn complex_in_memory(&mut self, e: Ex) -> Res<Ex> {
        let ty = self.type_of(e);
        let room = memx(self.address_of_temp(ty), ty);
        self.store_complex(room, e)?;
        Ok(Ex { fl: X_TEMP, ..room })
    }

    #[cold]
    pub(crate) extern "C" fn to_complex(&mut self, e: Ex, to: Ty) -> Res<Ex> {
        let e = self.rv(e)?;
        let Parts { real, imaginary } = self.parts_of(e);
        if imaginary.is_some() && real.ty == self.t(to).base {
            return Ok(pair(e.n, e.aux, to));
        } else if matches!(self.kind(real.ty), KVOID | KPTR..=KVECTOR) {
            return self.err("bad conversion");
        }
        let imaginary = imaginary.map_or_else(|| self.zero_of(T_INT), Ok)?;
        self.complex_from(real, imaginary, to)
    }

    pub(crate) extern "C" fn real_part(&self, e: Ex) -> Ex {
        self.parts_of(e).real
    }

    #[cold]
    pub(crate) extern "C" fn conv_from_complex(&mut self, e: Ex, to: Ty) -> Res<u32> {
        match self.kind(to) {
            KBOOL => self.truth(e),
            KCHAR..=KLDOUBLE | KSOFT => self.conv(self.real_part(e), to),
            _ => self.err("bad conversion"),
        }
    }

    /// One or zero.
    #[cold]
    pub(crate) extern "C" fn truth_of_complex(&mut self, e: Ex) -> Res<u32> {
        let base = self.t(e.ty).base;
        let (a, b) = (
            self.conv(rvx(e.n, base), T_BOOL)?,
            self.conv(rvx(e.aux, base), T_BOOL)?,
        );
        Ok(self.bin(OR, I32, a, b))
    }

    /// One node that converts a value and puts it into two variables.
    #[cold]
    pub(crate) fn set_parts(&mut self, variables: [u32; 2], e: Ex, ty: Ty) -> Res<u32> {
        let (Parts { real, imaginary }, base) = (self.parts_of(e), self.t(ty).base);
        let imaginary = imaginary.map_or_else(|| self.zero_of(T_INT), Ok)?;
        let (a, b) = (self.conv(real, base)?, self.conv(imaginary, base)?);
        let (a, b) = (self.set_var(variables[0], a), self.set_var(variables[1], b));
        Ok(self.comma(a, b))
    }

    /// `__real__` and `__imag__`.
    #[cold]
    pub(crate) extern "C" fn part_of_number(&mut self, e: Ex, is_imaginary: bool) -> Res<Ex> {
        if e.k == E_MEM && self.is_complex(e.ty) && self.t(e.ty).fl & TF_ATOMIC == 0 {
            return Ok(self.places_of_parts(e)[is_imaginary as usize]);
        } else if !(is_imaginary || e.k == E_COND)
            && !matches!(self.kind(e.ty), KVOID | KPTR..=KVECTOR | KCOMPLEX)
        {
            return Ok(e);
        }
        let value = self.rv(e)?;
        let Parts { real, imaginary } = self.parts_of(value);
        match (imaginary, is_imaginary) {
            _ if matches!(self.kind(real.ty), KVOID | KPTR..=KVECTOR) => {
                self.err("invalid operand")
            }
            (Some(it), true) => Ok(it),
            (_, false) => Ok(real),
            (None, true) => {
                self.discard(real)?;
                self.zero_of(real.ty)
            }
        }
    }

    /// The tilde gives the conjugate.
    #[cold]
    pub(crate) extern "C" fn unop_of_complex(&mut self, k: u8, e: Ex) -> Res<Ex> {
        let base = self.t(e.ty).base;
        let (mut real, mut imaginary) = (rvx(e.n, base), rvx(e.aux, base));
        if k == MINUS {
            real = self.unop(MINUS, real)?;
        }
        if k != PLUS {
            imaginary = self.unop(MINUS, imaginary)?;
        }
        self.complex_from(real, imaginary, e.ty)
    }

    extern "C" fn parts_in(&mut self, e: Ex, ty: Ty) -> Res<Parts> {
        let Parts { real, imaginary } = self.parts_of(e);
        Ok(Parts {
            real: self.kept_as(real, ty)?,
            imaginary: imaginary.map(|it| self.kept_as(it, ty)).transpose()?,
        })
    }

    /// `a * b + c * d`, or the difference.
    fn two_products(&mut self, [a, b]: [Ex; 2], k: u8, [c, d]: [Ex; 2]) -> Res<Ex> {
        let (first, second) = (self.binop(STAR, a, b)?, self.binop(STAR, c, d)?);
        self.binop(k, first, second)
    }

    #[cold]
    pub(crate) extern "C" fn binop_of_complex(&mut self, k: u8, l: Ex, r: Ex) -> Res<Ex> {
        let mut ty = self.common_complex_type(l.ty, r.ty)?;
        let base = self.t(ty).base;
        let wider = if self.is_half(base) { T_FLOAT } else { base };
        if wider != base && base != T_FP16 && !self.rounds_at_once(self.t(base).base) {
            ty = self.complex_with_parts(self.t(base).base + 4);
        }
        let (l, r) = (self.parts_in(l, wider)?, self.parts_in(r, wider)?);
        let (a, c, zero) = (l.real, r.real, self.zero_of(wider)?);
        let [real, imaginary] = match (k, l.imaginary, r.imaginary) {
            (EQ | NE, b, d) => {
                let (b, d) = (b.unwrap_or(zero), d.unwrap_or(zero));
                let (real, imaginary) = (self.binop(k, a, c)?, self.binop(k, b, d)?);
                return self.binop(if k == EQ { AMP } else { BAR }, real, imaginary);
            }
            (PLUS | MINUS, Some(b), Some(d)) => [self.binop(k, a, c)?, self.binop(k, b, d)?],
            (PLUS, Some(it), None) | (PLUS, None, Some(it)) | (MINUS, Some(it), None) => {
                [self.binop(k, a, c)?, it]
            }
            (MINUS, None, Some(d)) => [self.binop(k, a, c)?, self.unop(MINUS, d)?],
            (STAR | SLASH, Some(b), None) => [self.binop(k, a, c)?, self.binop(k, b, c)?],
            (STAR, None, Some(d)) => [self.binop(k, a, c)?, self.binop(k, a, d)?],
            (STAR, Some(b), Some(d)) => self.product([a, b, c, d])?,
            (SLASH, b, Some(d)) => self.quotient([a, b.unwrap_or(zero), c, d])?,
            _ => return self.err("invalid operands"),
        };
        self.complex_from(real, imaginary, ty)
    }

    fn known_as_quads(&mut self, parts: [Ex; 4]) -> Option<[LongDouble; 4]> {
        let [a, b, c, d] = parts.map(|it| self.known_quad(it.n).or_else(|| self.known_as_quad(it)));
        Some([a?, b?, c?, d?])
    }

    fn from_quads(&mut self, [real, imaginary]: [LongDouble; 2], ty: Ty) -> [Ex; 2] {
        [real, imaginary].map(|it| {
            let n = match (self.t(ty).mt, self.g.options.target.long_double()) {
                (F32, _) => self.fconst(F32, it.to_f32() as f64),
                (F80, Some(format)) => self.long_double(it.in_format(format)),
                (V128, _) => self.quad(it),
                _ => self.fconst(F64, it.to_f64()),
            };
            rvx(n, ty)
        })
    }

    fn product(&mut self, parts: [Ex; 4]) -> Res<[Ex; 2]> {
        let ([a, b, c, d], ty) = (parts, parts[0].ty);
        let real = self.two_products([a, c], MINUS, [b, d])?;
        let imaginary = self.two_products([a, d], PLUS, [b, c])?;
        let is_unordered = match !self.is_int(ty) {
            true => self.are_unordered(ty, real.n, imaginary.n),
            false => 0,
        };
        if is_unordered == 0 || (self.is_const(is_unordered) && self.nd(is_unordered).imm() == 0) {
            return Ok([real, imaginary]);
        } else if self.is_outside_of_code()
            && let Some(known) = self.known_as_quads(parts)
        {
            return Ok(self.from_quads(LongDouble::complex_product(known), ty));
        }
        let mt = self.t(ty).mt;
        let (variables, done) = ([self.temp(mt), self.temp(mt)], self.label());
        let set = |me: &mut Self, values: [Ex; 2]| {
            for (v, value) in variables.into_iter().zip(values) {
                let n = me.set_var(v, value.n);
                me.eval(n);
            }
        };
        set(self, [real, imaginary]);
        let [x, y] = variables.map(|v| self.var_node(v));
        let is_unordered = self.are_unordered(ty, x, y);
        self.stmt(S_BRF, 1, is_unordered, done);
        let again = self.computed_by("product", PRODUCT, parts)?;
        set(self, again);
        self.place(done);
        Ok([rvx(x, ty), rvx(y, ty)])
    }

    fn quotient(&mut self, parts: [Ex; 4]) -> Res<[Ex; 2]> {
        let ([a, b, c, d], ty) = (parts, parts[0].ty);
        if !self.is_int(ty) {
            let folds = self.is_outside_of_code() || (self.t(ty).mt < F80 && !self.is_strict());
            let known = self.known_as_quads(parts).filter(|_| folds);
            let result = known.map(LongDouble::complex_quotient);
            let has_value = |it: &[LongDouble; 2]| !it.iter().any(|it| it.is_nan());
            return match result.filter(|it| has_value(it) || self.is_outside_of_code()) {
                Some(result) => Ok(self.from_quads(result, ty)),
                None => self.computed_by("quotient", QUOTIENT, parts),
            };
        } else if self.g.options.target.is_linux() {
            return self.quotient_of_integers(parts);
        }
        let below = self.two_products([c, c], PLUS, [d, d])?;
        let below = self.kept_as(below, below.ty)?;
        let real = self.two_products([a, c], PLUS, [b, d])?;
        let imaginary = self.two_products([b, c], MINUS, [a, d])?;
        Ok([
            self.binop(SLASH, real, below)?,
            self.binop(SLASH, imaginary, below)?,
        ])
    }

    /// As GCC has it: the method of Smith, though all its divisions are cut off.
    fn quotient_of_integers(&mut self, parts: [Ex; 4]) -> Res<[Ex; 2]> {
        const TEXTS: [&[u8]; 2] = [
            b"(U)(c<0?-c:c)<(U)(d<0?-d:d)?(a*(c/d)+b)/(c*(c/d)+d):(b*(d/c)+a)/(d*(d/c)+c);",
            b"(U)(c<0?-c:c)<(U)(d<0?-d:d)?(b*(c/d)-a)/(c*(c/d)+d):(b-a*(d/c))/(d*(d/c)+c);",
        ];
        let values = Vec::from_iter(b"abcd".chunks(1).zip(parts));
        let types = [(&b"U"[..], parts[0].ty)];
        let real = self.evaluate(TEXTS[0], &types, &values)?;
        let real = self.kept_as(real, parts[0].ty)?;
        Ok([real, self.evaluate(TEXTS[1], &types, &values)?])
    }

    fn computed_by(&mut self, name: &str, text: &str, parts: [Ex; 4]) -> Res<[Ex; 2]> {
        let ty = parts[0].ty;
        let words = match (self.t(ty).mt, self.g.options.target.arch) {
            (F80, Arch::X64) => ["0x1p16383L", "0x1p-16382L", "0x1p63L"],
            (F80, Arch::Arm64) => ["0x1p16383L", "0x1p-16382L", "0x1p112L"],
            (V128, _) => ["0x1p16383q", "0x1p-16382q", "0x1p112q"],
            _ => ["0x1p1023", "0x1p-1022", "0x1p52"],
        };
        let real = match self.kind(ty) {
            KSOFT => "__float128",
            kind => ["float", "double", "long double"][(kind - KFLOAT) as usize],
        };
        let name = format!("complex {name} {real}");
        self.define_unless_defined(&name, &|| {
            let [half, normal, by] = words;
            let spelled = text.chars().map(|c| match c {
                'T' => real.into(),
                'H' => half.into(),
                'N' => normal.into(),
                'E' => by.into(),
                c => String::from(c),
            });
            let parameters = format!("{real}*z,{real} a,{real} b,{real} c,{real} d");
            [format!("void({parameters})"), spelled.collect()]
        })?;
        let result = self.complex_of(ty)?;
        let result = memx(self.address_of_temp(result), result);
        let [a, b, c, d] = parts.map(|it| it.n);
        let call = self.call_runtime(&name, VOID, &[result.n, a, b, c, d]);
        self.eval(call);
        let [real, imaginary] = self.places_of_parts(result);
        Ok([self.rv(real)?, self.rv(imaginary)?])
    }

    /// `{real, imaginary}`, of which the brace has been read.
    #[cold]
    pub(crate) extern "C" fn complex_in_braces(&mut self, ty: Ty) -> Res<Ex> {
        let mut e = self.zero_of(T_INT)?;
        if self.eat(LC)? {
            e = self.complex_in_braces(ty)?;
        } else if self.tok.k() != RC {
            e = self.assignment()?;
        }
        if self.eat(lex::COMMA)? && self.tok.k() != RC {
            let real = self.kept_as(e, self.t(ty).base)?;
            let imaginary = self.assignment()?;
            e = self.complex_from(real, imaginary, ty)?;
            self.eat(lex::COMMA)?;
        }
        self.expect(RC)?;
        Ok(e)
    }
}
