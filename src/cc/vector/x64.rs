use super::{Element, Registers, size_of};
use crate::features::*;
use crate::ir::{self, *};
use crate::lex::{self, *};

fn letter(e: Element) -> char {
    b"bwdq"[e.size.ilog2() as usize] as char
}

fn floats(e: Element) -> &'static str {
    if e.mt == F32 { "ps" } else { "pd" }
}

impl dyn Registers + '_ {
    /// `name` may go on with a number.
    pub(crate) fn sse(&mut self, name: &str, commutes: bool, a: u32, b: u32) -> u32 {
        let ty = self.type_of(a);
        let adds = ["padd", "psub", "por", "pxor"]
            .iter()
            .any(|it| name.starts_with(it));
        let flag = [["", "a"], ["c", "ca"]][commutes as usize][adds as usize];
        let text = match ty {
            V256 | V512 => format!("=ro{flag} v{name} %2,%1,%0"),
            V128 => format!("=0o{flag} ~{name} %2,[%1,]%0"),
            _ => format!("=0r{flag} ~{name} %2,[%1,]%0"),
        };
        self.insn(ty, &text, &[a, b])
    }

    /// With one operand.
    pub(crate) fn sse1(&mut self, name: &str, ty: u8, a: u32) -> u32 {
        let from = self.type_of(a);
        let prefix = if ty.max(from) > V128 { 'v' } else { '~' };
        let place = if from >= V128 { 'o' } else { 'r' };
        self.insn(ty, &format!("={place} {prefix}{name} %1,%0"), &[a])
    }

    fn avx(&mut self, name: &str, a: u32, b: u32) -> u32 {
        let ty = self.type_of(a);
        let place = if ty >= V128 { 'o' } else { 'r' };
        self.insn(ty, &format!("=r{place} {name} %2,%1,%0"), &[a, b])
    }

    /// Whether there are the instructions of this part of AVX-512 for registers of this type.
    pub(crate) fn has_avx512(&self, part: Features, ty: u8) -> bool {
        let wanted = part | if ty == V512 { 0 } else { AVX512VL };
        self.features_with(ty) & wanted == wanted
    }

    pub(super) fn computes_integers(&self, size: u32, ty: u8) -> bool {
        match ty {
            V256 => self.features_with(ty) & AVX2 != 0,
            V512 => size >= 4 || self.has_avx512(AVX512BW, ty),
            _ => true,
        }
    }

    pub(crate) fn bitwise(&mut self, name: &str, a: u32, b: u32) -> u32 {
        let ty = self.type_of(a);
        let name = match ty {
            V512 => format!("p{name}q"),
            _ if self.computes_integers(8, ty) => format!("p{name}"),
            _ => format!("{name}ps"),
        };
        self.sse(&name, true, a, b)
    }

    fn inverse_of(&mut self, a: u32) -> u32 {
        let all = self.repeated(self.type_of(a), &[255]);
        self.bitwise("xor", a, all)
    }

    fn sign_bits(&mut self, ty: u8, e: Element) -> u32 {
        self.repeated(ty, &[0, 0, 0, 0, 0, 0, 0, 128][8 - e.size as usize..])
    }

    pub(super) fn negative_on_x64(&mut self, e: Element, a: u32) -> u32 {
        let signs = self.sign_bits(self.type_of(a), e);
        match self.type_of(a) {
            V512 => self.bitwise("xor", a, signs),
            _ => self.sse("xorps", true, a, signs),
        }
    }

    fn shift_by(&mut self, name: &str, a: u32, count: u32) -> u32 {
        let ty = self.type_of(a);
        let text = if ty > V128 || name == "psraq" {
            format!("=rn v{name} %u2,%1,%0|vmovd %k2,%xS; v{name} %xS,%1,%0")
        } else {
            format!("=0n ~{name} %u2,[%1,]%0|~movd %k2,%S; ~{name} %S,[%1,]%0")
        };
        self.insn(ty, &text, &[a, count])
    }

    fn shift_by_number(&mut self, name: &str, a: u32, count: i64) -> u32 {
        let count = self.number(count);
        self.shift_by(name, a, count)
    }

    /// `signs` tells where the sign has got to.
    fn extend_signs(&mut self, e: Element, shifted: u32, signs: u32) -> u32 {
        let signs = self.rereadable(signs);
        let flipped = self.bitwise("xor", shifted, signs);
        self.sse(&format!("psub{}", letter(e)), false, flipped, signs)
    }

    pub(super) fn shift_on_x64(&mut self, k: u8, e: Element, a: u32, count: u32) -> Option<u32> {
        let ty = self.type_of(a);
        if !self.computes_integers(e.size, ty) {
            return None;
        }
        let keeps_sign = k == lex::SHR && !e.is_unsigned;
        let name = if k == lex::SHL { "psll" } else { "psrl" };
        if e.size == 1 {
            let count = match self.number_in(count).filter(|_| keeps_sign) {
                Some(number) => self.number((number as u32).min(7) as i64),
                None => count,
            };
            let op = if k == lex::SHL { ir::SHL } else { ir::SHR };
            let shifted_byte = |it: &mut Self, byte: i64| {
                let byte = it.number(byte);
                let byte = it.scalar(op, byte, count);
                it.splat(ty, U8, byte)
            };
            let (words, mask) = (
                self.shift_by(&format!("{name}w"), a, count),
                shifted_byte(self, 255),
            );
            let n = self.bitwise("and", words, mask);
            if !keeps_sign {
                return Some(n);
            }
            let signs = shifted_byte(self, 128);
            return Some(self.extend_signs(e, n, signs));
        }
        if keeps_sign && e.size == 8 && !self.has_avx512(AVX512F, ty) {
            let signs = self.sign_bits(ty, e);
            let (n, signs) = (
                self.shift_by("psrlq", a, count),
                self.shift_by("psrlq", signs, count),
            );
            return Some(self.extend_signs(e, n, signs));
        }
        let name = if keeps_sign { "psra" } else { name };
        Some(self.shift_by(&format!("{name}{}", letter(e)), a, count))
    }

    fn shift_each(&mut self, k: u8, e: Element, a: u32, counts: u32) -> Option<u32> {
        let ty = self.type_of(a);
        let is_there = match e.size {
            1 => false,
            2 => self.has_avx512(AVX512BW, ty),
            _ => self.features_with(ty) & AVX2 != 0,
        };
        let keeps_sign = k == lex::SHR && !e.is_unsigned;
        if !is_there {
            return None;
        } else if keeps_sign && e.size == 8 && !self.has_avx512(AVX512F, ty) {
            let (counts, signs) = (self.rereadable(counts), self.sign_bits(ty, e));
            let (n, signs) = (
                self.avx("vpsrlvq", a, counts),
                self.avx("vpsrlvq", signs, counts),
            );
            return Some(self.extend_signs(e, n, signs));
        }
        let name = match k {
            lex::SHL => "vpsllv",
            _ if keeps_sign => "vpsrav",
            _ => "vpsrlv",
        };
        Some(self.avx(&format!("{name}{}", letter(e)), a, counts))
    }

    fn multiply(&mut self, e: Element, a: u32, b: u32) -> u32 {
        let ty = self.type_of(a);
        match e.size {
            2 => return self.sse("pmullw", true, a, b),
            4 => return self.sse("pmulld", true, a, b),
            8 if self.has_avx512(AVX512DQ, ty) => return self.avx("vpmullq", a, b),
            _ => {}
        }
        let (a, b) = (self.rereadable(a), self.rereadable(b));
        if e.size == 1 {
            let (even, mask) = (self.sse("pmullw", true, a, b), self.repeated(ty, &[255, 0]));
            let even = self.bitwise("and", even, mask);
            let (x, mask) = (
                self.shift_by_number("psrlw", a, 8),
                self.repeated(ty, &[0, 255]),
            );
            let y = self.bitwise("and", b, mask);
            let odd = self.sse("pmullw", true, x, y);
            return self.bitwise("or", even, odd);
        }
        let (x, y) = (
            self.shift_by_number("psrlq", a, 32),
            self.shift_by_number("psrlq", b, 32),
        );
        let (x, y) = (
            self.sse("pmuludq", true, x, b),
            self.sse("pmuludq", true, y, a),
        );
        let high = self.sse("paddq", true, x, y);
        let (high, low) = (
            self.shift_by_number("psllq", high, 32),
            self.sse("pmuludq", true, a, b),
        );
        self.sse("paddq", true, high, low)
    }

    fn compare_512_bits(&mut self, k: u8, e: Element, a: u32, b: u32) -> u32 {
        let (letter, sign) = (letter(e), if e.is_unsigned { "u" } else { "" });
        let (name, conditions) = match e.is_float() {
            true => (format!("vcmp{}", floats(e)), [1, 14, 2, 13, 0, 4]),
            false => (format!("vpcmp{sign}{letter}"), [1, 6, 2, 5, 0, 4]),
        };
        let spread = match e.size {
            1 | 2 => format!("vpmovm2{letter} %%k1,%0"),
            _ => format!("vpternlog{letter} $255,%0,%0,%0{{%%k1}}{{z}}"),
        };
        let condition = conditions[(k - LT) as usize];
        let text = format!("=ro {name} ${condition},%2,%1,%%k1; {spread}");
        self.insn(V512, &text, &[a, b])
    }

    fn compare(&mut self, k: u8, e: Element, a: u32, b: u32) -> u32 {
        let (ty, letter) = (self.type_of(a), letter(e));
        if ty == V512 {
            return self.compare_512_bits(k, e, a, b);
        } else if e.is_float() {
            let (a, b) = if matches!(k, GT | GE) { (b, a) } else { (a, b) };
            let condition = ["lt", "lt", "le", "le", "eq", "neq"][(k - LT) as usize];
            return self.sse(&format!("cmp{condition}{}", floats(e)), k >= EQ, a, b);
        }
        let (n, is_opposite) = if k >= EQ {
            (self.sse(&format!("pcmpeq{letter}"), true, a, b), k == NE)
        } else if e.is_unsigned && e.size < 8 {
            let (a, name) = (
                self.rereadable(a),
                if matches!(k, GE | LT) { "max" } else { "min" },
            );
            let n = self.sse(&format!("p{name}u{letter}"), true, b, a);
            (self.sse(&format!("pcmpeq{letter}"), true, n, a), k <= GT)
        } else {
            let (mut a, mut b) = if matches!(k, LT | GE) { (b, a) } else { (a, b) };
            if e.is_unsigned {
                let signs = self.sign_bits(ty, e);
                (a, b) = (self.bitwise("xor", a, signs), self.bitwise("xor", b, signs));
            }
            (self.sse(&format!("pcmpgt{letter}"), false, a, b), k >= LE)
        };
        if is_opposite { self.inverse_of(n) } else { n }
    }

    pub(super) fn compute_on_x64(&mut self, k: u8, e: Element, a: u32, b: u32) -> Option<u32> {
        match k {
            AMP => return Some(self.bitwise("and", a, b)),
            BAR => return Some(self.bitwise("or", a, b)),
            CARET => return Some(self.bitwise("xor", a, b)),
            // What lies in the other lanes is not to raise exceptions.
            SLASH if e.mt == F32 && self.type_of(a) == F64 => {
                let text = "=0r ~movddup %2,%S;~movddup %1,%0;~divps %S,[%0,]%0";
                return Some(self.insn(F64, text, &[a, b]));
            }
            _ if e.is_float() && k < LT => {
                let name = ["mul", "div", "", "add", "sub"][(k - STAR) as usize];
                let commutes = matches!(k, STAR | PLUS);
                return Some(self.sse(&format!("{name}{}", floats(e)), commutes, a, b));
            }
            _ if !e.is_float() && !self.computes_integers(e.size, self.type_of(a)) => return None,
            _ => {}
        }
        Some(match k {
            PLUS => self.sse(&format!("padd{}", letter(e)), true, a, b),
            MINUS => self.sse(&format!("psub{}", letter(e)), false, a, b),
            STAR => self.multiply(e, a, b),
            lex::SHL | lex::SHR => self.shift_each(k, e, a, b)?,
            LT..=NE => self.compare(k, e, a, b),
            _ => return None,
        })
    }

    pub(super) fn convert_on_x64(&mut self, a: Element, b: Element, ty: u8, n: u32) -> Option<u32> {
        let from = self.type_of(n);
        let widest = ty.max(from);
        let sign = if a.is_unsigned || b.is_unsigned {
            "u"
        } else {
            ""
        };
        let whole = |e: Element| if e.size == 4 { "dq" } else { "qq" };
        let name = match (a.is_float(), b.is_float()) {
            (false, false) if !self.computes_integers(b.size, ty) => return None,
            (false, false) => {
                let sign = if a.is_unsigned { 'z' } else { 's' };
                format!("pmov{sign}x{}{}", letter(a), letter(b))
            }
            (true, true) => format!("cvt{}2{}", floats(a), floats(b)),
            (true, false) => format!("cvtt{}2{sign}{}", floats(a), whole(b)),
            (false, true) => format!("cvt{sign}{}2{}", whole(a), floats(b)),
        };
        let integer = if a.is_float() { b } else { a };
        if a.is_float() != b.is_float() && (integer.size == 8 || integer.is_unsigned) {
            let part = if integer.size == 8 { AVX512DQ } else { AVX512F };
            return (self.has_avx512(part, widest))
                .then(|| self.insn(ty, &format!("=r v{name} %1,%0"), &[n]));
        }
        let prefix = if widest > V128 { 'v' } else { '~' };
        let place = if a.size <= b.size && size_of(widest) >= 16 {
            'o'
        } else {
            'r'
        };
        Some(self.insn(ty, &format!("={place} {prefix}{name} %1,%0"), &[n]))
    }

    pub(super) fn splat_on_x64(&mut self, ty: u8, mt: u8, scalar: u32) -> u32 {
        let (size, features) = (size_of(mt), self.features_with(ty));
        let letter = b"bwdq"[size.ilog2() as usize] as char;
        let (to_vector, width) = if mt == I64 {
            ("movq", 'q')
        } else {
            ("movd", 'k')
        };
        let text = if features & AVX2 == 0 && ty > V128 {
            let half = self.splat_on_x64(V128, mt, scalar);
            return self.insn(ty, "=rsx vinsertf128 $1,%1,%t1,%0", &[half]);
        } else if ty == V512 && size < 4 && features & AVX512BW == 0 {
            let half = self.splat_on_x64(V256, mt, scalar);
            return self.insn(ty, "=rsy vinsertf64x4 $1,%1,%g1,%0", &[half]);
        } else if features & AVX2 != 0 {
            match mt {
                F32 => "=osd vbroadcastss %1,%0".into(),
                F64 if ty > V128 => "=osq vbroadcastsd %1,%0".into(),
                F64 => "=osq vmovddup %1,%0".into(),
                I32 | I64 if self.is_load(scalar) => {
                    let same = self.same_bits(scalar, mt + 2);
                    return self.splat_on_x64(ty, mt + 2, same);
                }
                _ => format!("=rs{letter} v{to_vector} %{width}1,%x0; vpbroadcast{letter} %x0,%0"),
            }
        } else {
            let spread = match mt {
                F32 => return self.insn(ty, "=rsd ~pshufd $0,%1,%0", &[scalar]),
                F64 => return self.insn(ty, "=osq ~movddup %1,%0", &[scalar]),
                I8 | U8 => "~punpcklbw %0,[%0,]%0; ~pshuflw $0,%0,%0; ~pshufd $0,%0,%0",
                I16 | U16 => "~pshuflw $0,%0,%0; ~pshufd $0,%0,%0",
                I32 => "~pshufd $0,%0,%0",
                _ => "~pshufd $68,%0,%0",
            };
            format!("=rs{letter} ~{to_vector} %{width}1,%0; {spread}")
        };
        self.insn(ty, &text, &[scalar])
    }
}
