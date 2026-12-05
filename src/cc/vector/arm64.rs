use super::Element;
use crate::ir::*;
use crate::lex::{self, *};
use crate::target::Arch;
use crate::*;

/// How many there are in a register of this type, and of what size.
pub(super) fn lanes(ty: u8, size: u32) -> &'static str {
    [["8b", "4h", "2s", "1d"], ["16b", "8h", "4s", "2d"]][(ty == V128) as usize]
        [size.ilog2() as usize]
}

impl Tu {
    pub(super) fn neon(&mut self, name: &str, size: u32, a: u32, b: u32) -> u32 {
        let ty = self.nd(a).ty;
        let t = lanes(ty, size);
        self.insn(ty, &format!("=rr {name} %0.{t},%1.{t},%2.{t}"), &[a, b])
    }

    pub(super) fn neon1(&mut self, name: &str, size: u32, a: u32) -> u32 {
        let ty = self.nd(a).ty;
        let t = lanes(ty, size);
        self.insn(ty, &format!("=r {name} %0.{t},%1.{t}"), &[a])
    }

    pub(super) fn negative_of(&mut self, e: Element, a: u32) -> u32 {
        match self.arch() {
            Arch::X64 => self.negative_on_x64(e, a),
            Arch::Arm64 if self.nd(a).ty == e.mt => self.un(NEG, e.mt, 0, a),
            Arch::Arm64 => self.neon1("fneg", e.size, a),
        }
    }

    pub(super) fn shift_on_arm64(&mut self, k: u8, e: Element, a: u32, count: u32) -> u32 {
        let (ty, sign) = (self.nd(a).ty, if e.is_unsigned { 'u' } else { 's' });
        let (is_left, t) = (k == lex::SHL, lanes(ty, e.size));
        let [to, from, by] = match t {
            "1d" => ["%d0".into(), "%d1".into(), "%dS".into()],
            _ => ['0', '1', 'S'].map(|it| format!("%{it}.{t}")),
        };
        let number = self.nd(count).imm();
        if self.is_const(count) && number == 0 {
            return a;
        } else if self.is_const(count) && (0..e.size as i64 * 8).contains(&number) {
            let name = if is_left {
                "shl".into()
            } else {
                format!("{sign}shr")
            };
            return self.insn(ty, &format!("=r {name} {to},{from},#{number}"), &[a]);
        }
        // Only the lowest byte of a lane counts.
        let negate = if is_left { "" } else { "neg %S.16b,%S.16b\n" };
        let text = format!("=rr dup %S.16b,%w2\n{negate}{sign}shl {to},{from},{by}");
        self.insn(ty, &text, &[a, count])
    }

    pub(super) fn compute_on_arm64(&mut self, k: u8, e: Element, a: u32, b: u32) -> Option<u32> {
        let (a, b) = if matches!(k, LT | LE) { (b, a) } else { (a, b) };
        let bytes = MT_SIZE[self.nd(a).ty as usize] as usize;
        let name = match (k, e.is_float()) {
            (AMP, _) => return Some(self.neon("and", 1, a, b)),
            (BAR, _) => return Some(self.neon("orr", 1, a, b)),
            (CARET, _)
                if (self.bytes_of_constant(b))
                    .is_some_and(|it| it[..bytes] == [255; 16][..bytes]) =>
            {
                return Some(self.neon1("mvn", 1, a));
            }
            (CARET, _) => return Some(self.neon("eor", 1, a, b)),
            (PLUS, true) => "fadd",
            (MINUS, true) => "fsub",
            (STAR, true) => "fmul",
            (SLASH, true) => "fdiv",
            (LT | GT, true) => "fcmgt",
            (LE | GE, true) => "fcmge",
            (_, true) => "fcmeq",
            (PLUS, _) => "add",
            (MINUS, _) if self.bytes_of_constant(a) == Some([0; 64]) => {
                return Some(self.neon1("neg", e.size, b));
            }
            (MINUS, _) => "sub",
            (STAR, _) if e.size < 8 => "mul",
            (lex::SHL, _) => "ushl",
            (lex::SHR, _) => {
                let b = self.neon1("neg", e.size, b);
                let name = if e.is_unsigned { "ushl" } else { "sshl" };
                return Some(self.neon(name, e.size, a, b));
            }
            (LT | GT, _) if e.is_unsigned => "cmhi",
            (LE | GE, _) if e.is_unsigned => "cmhs",
            (LT | GT, _) => "cmgt",
            (LE | GE, _) => "cmge",
            (EQ | NE, _) => "cmeq",
            _ => return None,
        };
        let n = self.neon(name, e.size, a, b);
        Some(if k == NE { self.neon1("mvn", 1, n) } else { n })
    }

    pub(super) fn convert_on_arm64(
        &mut self,
        a: Element,
        b: Element,
        ty: u8,
        n: u32,
    ) -> Option<u32> {
        let sign = if a.is_unsigned || b.is_unsigned {
            'u'
        } else {
            's'
        };
        Some(match (a.is_float(), b.is_float()) {
            (false, false) => {
                let (sign, mut size) = (if a.is_unsigned { 'u' } else { 's' }, a.size);
                let (mut text, mut from) = (String::from("=r "), '1');
                while size < b.size {
                    let (narrow, wide) = (lanes(F64, size), lanes(V128, size * 2));
                    text += &format!("{sign}xtl %0.{wide},%{from}.{narrow}\n");
                    (size, from) = (size * 2, '0');
                }
                self.insn(ty, &text, &[n])
            }
            (true, true) if a.size < b.size => self.insn(ty, "=r fcvtl %0.2d,%1.2s", &[n]),
            (true, true) => self.insn(ty, "=r fcvtn %0.2s,%1.2d", &[n]),
            _ if a.size != b.size => return None,
            (true, false) => self.neon1(&format!("fcvtz{sign}"), a.size, n),
            (false, true) => self.neon1(&format!("{sign}cvtf"), a.size, n),
        })
    }
}
