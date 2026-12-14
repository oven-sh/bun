//! On x64 only the registers for vectors can choose between floating point numbers without a branch.
use super::*;

impl Func {
    pub(in crate::opt) fn yields_mask_for(&self, condition: V, ty: u8) -> bool {
        let test = self.at(condition);
        matches!(ty, F32 | F64) && test.op == CMP && test.floats() && self.ty(test.a) == ty
    }
}

/// Uses have been counted. A sweep has to follow.
pub(in crate::opt) fn take_out_lanes(f: &mut Func, patterns: &mut Patterns) -> bool {
    let (mut m, mut has_changed) = (Maker::of(f, patterns), false);
    for v in 1..m.f.first_uncounted {
        let d = *m.f.at(v);
        if d.op == LANE && m.f.uses[v] != 0 {
            let value = (&mut m as &mut dyn Registers).lane(d.a, d.x, d.b);
            m.f.replace(v, value);
            has_changed = true;
        }
    }
    has_changed
}

/// Uses have been counted. A sweep has to follow.
pub(in crate::opt) fn choose_by_masks(f: &mut Func, patterns: &mut Patterns) -> bool {
    let (mut m, mut has_changed) = (Maker::of(f, patterns), false);
    for v in 1..m.f.first_uncounted {
        let d = *m.f.at(v);
        if d.op != SELECT || m.f.uses[v] == 0 || !m.f.yields_mask_for(d.a, d.ty) {
            continue;
        }
        let (test, letter) = (*m.f.at(d.a), if d.ty == F32 { 's' } else { 'd' });
        let (cc, a, b) = match test.x & 15 {
            cc @ (C_GT | C_GE) => (swapped(cc), test.b, test.a),
            cc => (cc, test.a, test.b),
        };
        let number = match cc {
            C_EQ => 0,
            C_LT => 1,
            C_LE => 2,
            C_UNORD => 3,
            C_NE => 4,
            _ => 7,
        } ^ ((test.x & C_NEG != 0) as u8 * 4);
        let is_zero = |v: V| m.f.at(v).op == FCONST && m.f.at(v).imm() == 0;
        let (number, yes, no) = if is_zero(d.b) {
            (number ^ 4, d.c, d.b)
        } else {
            (number, d.b, d.c)
        };
        let is_cleared = is_zero(no);
        let mask = m.insn(
            d.ty,
            &format!("=0o ~cmps{letter} ${number},%2,[%1,]%0"),
            &[a, b],
        );
        let chosen = match (is_cleared, m.features & AVX != 0) {
            (true, _) => m.insn(d.ty, "=0rc ~andps %2,[%1,]%0", &[mask, yes]),
            (_, true) => m.insn(
                d.ty,
                &format!("=rrr vblendvp{letter} %3,%2,%1,%0"),
                &[no, yes, mask],
            ),
            _ => m.insn(
                d.ty,
                &format!("=trz ~blendvp{letter} %3,%2,[%1,]%0"),
                &[no, yes, mask],
            ),
        };
        m.f.replace(v, chosen);
        has_changed = true;
    }
    has_changed
}
