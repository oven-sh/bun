//! Chooses the instructions.
use super::*;
use crate::a64::*;
use crate::asm::{MEANING, MEANS_EXTRACT};
use crate::features::LSE;
use crate::float::{Format, LongDouble};
use crate::ir::*;
use crate::opt::World;
use crate::opt::cfg::Cfg;
use crate::opt::func::*;
use crate::opt::known::{mask_of, swapped};
use crate::opt::library::*;
use crate::opt::mir::*;
use crate::opt::place::{self, *};

struct Arm64;
type S<'a> = Selector<'a>;

// In `marks`.
/// Something lies at a distance from the address.
const IS_BASE: u8 = 32;
/// The address of a variable, for which its page is not enough.
const IS_WHOLE: u8 = 64;

/// The values for the fields `N`, `M` and `A`. Where there is none, the bits say all.
#[derive(Copy, Clone)]
struct Word {
    bits: u32,
    values: [V; 3],
}
fn word(bits: u32, n: V, m: V) -> Word {
    Word {
        bits,
        values: [n, m, 0],
    }
}

#[derive(Copy, Clone)]
struct Place {
    m: Address,
    base: V,
    index: V,
}

const MOST_COMPARISONS: usize = 4;
/// Comparisons in a row, of which each but the first depends on those ahead of it.
#[derive(Copy, Clone)]
struct Test {
    words: [Word; MOST_COMPARISONS],
    count: usize,
    cc: u8,
}

/// How a value is computed.
enum Form {
    SameAs(V),
    Word(Word),
    /// The second has the result in these fields.
    Twice(Word, u32, u8),
    Change(V, Word),
    Tested(Word, Test),
    Other,
}

fn is_only(s: &S<'_>, v: V) -> bool {
    s.f.uses[v] == 1 && s.f.at(v).floats()
}
fn is_zero(s: &S<'_>, v: V) -> bool {
    let d = s.f.at(v);
    (d.op == CONST || (d.op == FCONST && d.ty <= F64)) && d.imm() == 0
}
/// Where the number 31 stands for zero.
fn with_zeros(s: &S<'_>, mut it: Word) -> Word {
    for (v, shift) in it.values.iter_mut().zip([5, 16, 10]) {
        if *v != 0 && s.f.constant(*v) == Some(0) {
            (*v, it.bits) = (0, it.bits | 31 << shift);
        }
    }
    it
}
/// The number of ones, if they are the lowest bits.
fn low_ones(mask: u64) -> Option<u32> {
    (mask != 0 && mask & mask.wrapping_add(1) == 0).then(|| mask.count_ones())
}
fn bitfield(ins: u32, ty: u8, immr: u32, imms: u32) -> u32 {
    wide(ty) | wide(ty) >> 9 | ins | immr << 16 | imms << 10
}
/// So many bits from the position `from` go to the lowest.
fn extract(ins: u32, ty: u8, v: V, from: u32, count: u32) -> Word {
    word(
        bitfield(ins, ty, from, (from + count).min(bits_of(ty)) - 1),
        v,
        0,
    )
}
/// So many of the lowest bits go to the position `to`.
fn insert(ins: u32, ty: u8, v: V, to: u32, count: u32) -> Word {
    let bits = bits_of(ty);
    word(
        bitfield(ins, ty, (bits - to) % bits, count.min(bits - to) - 1),
        v,
        0,
    )
}
/// The lowest bits of another value: how many, and how they are extended.
fn as_field(s: &S<'_>, v: V) -> Option<(V, u32, u32)> {
    let d = s.f.at(v);
    match d.op {
        _ if !d.floats() || d.arity() == 0 || is_fused_load(s, d.a) => None,
        SEXT => match s.f.at(d.a) {
            it if it.op == EXT && matches!(it.x, I8 | I16) => Some((it.a, 8 << (it.x / 2), SBFM)),
            _ => Some((d.a, 32, SBFM)),
        },
        ZEXT => match as_field(s, d.a) {
            Some(it) if it.2 == UBFM && is_only(s, d.a) => Some(it),
            _ => Some((d.a, 32, UBFM)),
        },
        EXT => Some((d.a, 8 << (d.x / 2), if d.x % 2 == 0 { SBFM } else { UBFM })),
        AND => Some((
            d.a,
            low_ones(s.f.constant(d.b)? as u64 & mask_of(d.ty))?,
            UBFM,
        )),
        _ => None,
    }
}
/// What an addition can extend: the value and the bits for it.
fn extended(s: &S<'_>, ty: u8, v: V) -> Option<(V, u32)> {
    let (of, count, how) =
        as_field(s, v).filter(|it| matches!(it.1, 8 | 16) || (it.1 == 32 && ty == I64))?;
    let is_free = s.f.at(v).op == ZEXT && count == 32 && s.is_zeroed(of);
    (!is_free).then_some((
        of,
        EXTENDS | ((how == SBFM) as u32) << 15 | (count / 16) << 13,
    ))
}
/// The second operand, and what is done to it on the way.
fn second(s: &S<'_>, ty: u8, v: V, is_logical: bool) -> (V, u32) {
    let d = s.f.at(v);
    match s
        .f
        .constant(d.b * (SHL..=ROR).contains(&d.op) as u32)
        .filter(|_| d.floats())
    {
        Some(by)
            if d.op == SHL
                && by <= 4
                && !is_logical
                && let Some((of, how)) = extended(s, ty, d.a) =>
        {
            (of, how | (by as u32) << 10)
        }
        Some(by) if s.f.uses[v] == 1 || (d.op == SHL && by <= 4) => match d.op {
            SHL | SHR | SAR => (d.a, ((d.op - SHL) as u32) << 22 | (by as u32) << 10),
            ROR if is_logical => (d.a, 3 << 22 | (by as u32) << 10),
            _ => (v, 0),
        },
        _ if is_logical => (v, 0),
        _ => extended(s, ty, v).unwrap_or((v, 0)),
    }
}
/// The first operand may only be zero if the second is not extended.
fn with_second(s: &S<'_>, bits: u32, ty: u8, a: V, b: V) -> Word {
    match second(s, ty, b, false) {
        (m, how) if how & EXTENDS == 0 => with_zeros(s, word(wide(ty) | bits | how, a, m)),
        _ if is_zero(s, a) => with_zeros(s, word(wide(ty) | bits, a, b)),
        (m, how) => word(wide(ty) | bits | how, a, m),
    }
}
/// The bits of an addition or a subtraction, which `subtracts` swaps.
fn immediate(ty: u8, c: i64, subtracts: bool) -> Option<u32> {
    let (size, ins) = (
        c.unsigned_abs(),
        if (c < 0) != subtracts {
            SUB_IMM
        } else {
            ADD_IMM
        },
    );
    match size {
        ..0x1000 => Some(wide(ty) | ins | (size as u32) << 10),
        ..0x100_0000 if size & 0xfff == 0 => Some(wide(ty) | ins | 1 << 22 | size as u32 >> 2),
        _ => None,
    }
}

fn on_stack(s: &S<'_>, v: V, offset: i64) -> Option<Address> {
    let d = s.f.at(v);
    let at = match d.op {
        SLOT => return s.f.address_in_slot(d.a, offset),
        OUT => AT_ARGUMENTS,
        FRAMEADDR => AT_FRAME,
        _ => return None,
    };
    (offset.unsigned_abs() < 1 << 30).then(|| {
        Address::at(
            at,
            if at == AT_FRAME { d.x as u32 } else { d.a },
            offset as i32,
        )
    })
}
/// The address of a variable or a function that is near, which is not computed from another one.
fn as_symbol(s: &S<'_>, v: V) -> Option<Address> {
    const NEAR: u64 = 1 << 18;
    let (base, offset) = s.f.parts_of_address(v);
    let d = s.f.at(base);
    if d.op != GADDR
        || d.x & THROUGH_WORD != 0
        || offset.unsigned_abs() >= NEAR
        || (base != v && s.f.uses[base] != 1)
    {
        return None;
    }
    Some(Address::at(
        AT_SYMBOL,
        d.a,
        i32::try_from(offset.wrapping_add(d.imm())).ok()?,
    ))
}
fn is_page(s: &S<'_>, v: V) -> bool {
    s.marks[v as usize] & IS_WHOLE == 0 && as_symbol(s, v).is_some()
}
fn place_of(s: &S<'_>, address: V, log: u8, b: B) -> Place {
    let f = s.f;
    let (v, offset) = f.parts_of_address(address);
    if let Some(m) = on_stack(s, v, offset) {
        return Place {
            m,
            base: 0,
            index: 0,
        };
    } else if let Some(m) = as_symbol(s, address) {
        let m = if is_page(s, address) {
            m
        } else {
            Address::at(AT_REGISTERS, 0, 0)
        };
        return Place {
            m,
            base: address,
            index: 0,
        };
    } else if offset != 0 {
        let is_near =
            (-256..256).contains(&offset) || (offset as u64).rotate_right(log as u32) < 1 << 12;
        return match is_near
            || (offset.abs() < 0xff_f000 && f.uses[address] == 1 && !s.is_invariant(address, b))
        {
            true => Place {
                m: Address::at(AT_REGISTERS, 0, offset as i32),
                base: v,
                index: 0,
            },
            false => Place {
                m: Address::at(AT_REGISTERS, 0, 0),
                base: address,
                index: 0,
            },
        };
    }
    let (d, mut it) = (
        f.at(v),
        Place {
            m: Address::at(AT_REGISTERS, 0, 0),
            base: v,
            index: 0,
        },
    );
    if d.op != ADD
        || !d.floats()
        || s.marks[v as usize] & (IS_COMPUTED | IS_BASE) != 0
        || s.is_invariant(v, b)
    {
        return it;
    }
    // `shift` has the bits that say what is done with the index.
    let parts = |v: V| {
        let (v, scales) = f
            .as_op(v, SHL)
            .filter(|it| it.1 == log as i64)
            .map_or((v, 0), |it| (it.0, SCALES));
        match extended(s, I64, v).map(|it| (it.0, it.1 & !EXTENDS)) {
            Some((of, how @ (UXTW | SXTW))) => (of, how | scales),
            _ => (v, UXTX | scales),
        }
    };
    let is_other_shift = |v: V| f.as_op(v, SHL).is_some_and(|it| it.1 != log as i64);
    let (base, index) = if parts(d.a).1 != UXTX && parts(d.b).1 == UXTX {
        (d.b, d.a)
    } else {
        (d.a, d.b)
    };
    if !is_other_shift(base)
        && !is_other_shift(index)
        && !matches!(f.at(index).op, MUL | CONST)
        && f.at(base).op != MUL
    {
        (it.base, it.index, it.m.shift) = (base, parts(index).0, (parts(index).1 >> 12) as u8);
    }
    it
}
fn place_of_access(s: &S<'_>, d: &Inst, b: B) -> Place {
    match d.op != PREFETCH && d.fl & IN_ORDER != 0 {
        true => Place {
            m: Address::at(AT_REGISTERS, 0, 0),
            base: d.a,
            index: 0,
        },
        false => place_of(s, d.a, log_of(d), b),
    }
}
fn log_of(d: &Inst) -> u8 {
    if d.op == PREFETCH {
        3
    } else {
        LOG_OF_SIZE[d.x as usize]
    }
}

/// One instruction, whose result goes nowhere, and the condition.
fn comparison(s: &S<'_>, c: V) -> (Word, u8) {
    let (f, d) = (s.f, *s.f.at(c));
    if d.op != CMP {
        return (test_for_zero(s, c), NE);
    }
    let ty = f.ty(d.a);
    if ty > I64 {
        let cc = match d.x & 15 {
            C_UNORD => VS,
            C_ORD => VS ^ 1,
            cc => CC_OF_FLOATS[cc as usize],
        };
        let is_with_zero = f.number_in(d.b) == Some(0.0);
        let it = word(
            FCMP | double(ty) | d.c << 4 | (is_with_zero as u32) << 3,
            d.a,
            d.b * !is_with_zero as u32,
        );
        return (it, cc ^ d.x >> 4);
    }
    let with = |c: i64| immediate(ty, c, true).map(|bits| word(bits | SETS_FLAGS | 31, d.a, 0));
    match (d.x, f.constant(d.b)) {
        (C_EQ | C_NE, Some(0)) => return (test_for_zero(s, d.a), d.x),
        (C_LT, Some(0)) => return (test_for_zero(s, d.a), MI),
        (C_GT, Some(-1)) => return (test_for_zero(s, d.a), MI ^ 1),
        (_, Some(c)) if let Some(it) = with(c) => return (it, CC[d.x as usize]),
        // x < c is x <= c - 1
        (C_LT | C_B, Some(c)) if let Some(it) = with(c.wrapping_sub(1)) => {
            return (it, CC[d.x as usize + 2]);
        }
        (C_GT | C_A, Some(c)) if let Some(it) = with(c.wrapping_add(1)) => {
            return (it, CC[d.x as usize - 2]);
        }
        (C_EQ | C_NE, None) if f.at(d.b).op == NEG && is_only(s, d.b) => {
            return (
                with_second(s, ADD_REG | SETS_FLAGS | 31, ty, d.a, f.at(d.b).a),
                d.x,
            );
        }
        _ => {}
    }
    let is_swapped = second(s, ty, d.a, false).1 != 0 && second(s, ty, d.b, false).1 == 0;
    let (cc, a, b) = if is_swapped {
        (swapped(d.x), d.b, d.a)
    } else {
        (d.x, d.a, d.b)
    };
    (
        with_second(s, SUB_REG | SETS_FLAGS | 31, ty, a, b),
        CC[cc as usize],
    )
}
fn test_for_zero(s: &S<'_>, v: V) -> Word {
    let d = *s.f.at(v);
    match d.op {
        AND if is_only(s, v) => {
            let it = logical(s, &d);
            Word {
                bits: it.bits | 3 << 29 | 31,
                ..it
            }
        }
        SUB if is_only(s, v) => with_second(s, SUB_REG | SETS_FLAGS | 31, d.ty, d.a, d.b),
        ADD if is_only(s, v) && s.f.at(d.b).op != CONST => {
            with_second(s, ADD_REG | SETS_FLAGS | 31, d.ty, d.a, d.b)
        }
        _ => word(wide(d.ty) | SUB_IMM | SETS_FLAGS | 31, v, 0),
    }
}
/// The form that only compares if a condition holds.
fn conditional(s: &S<'_>, c: V) -> (Word, u8) {
    const CCMP: u32 = 0x7a40_0000;
    const CCMN: u32 = 0x3a40_0000;
    const WITH_NUMBER: u32 = 1 << 11;
    let (f, d) = (s.f, *s.f.at(c));
    let ty = f.ty(d.a);
    if ty > I64 {
        return (word(0x1e20_0400 | double(ty), d.a, d.b), comparison(s, c).1);
    }
    let with = |cc: u8, c: i64| match c {
        0..32 => Some((
            word(wide(ty) | CCMP | WITH_NUMBER | (c as u32) << 16, d.a, 0),
            CC[cc as usize],
        )),
        -31..0 => Some((
            word(wide(ty) | CCMN | WITH_NUMBER | (-c as u32) << 16, d.a, 0),
            CC[cc as usize],
        )),
        _ => None,
    };
    let small = f.constant(d.b).and_then(|c| match d.x {
        C_LT | C_B if c == 32 => with(d.x + 2, 31),
        cc => with(cc, c),
    });
    small.unwrap_or_else(|| (word(wide(ty) | CCMP, d.a, d.b), CC[d.x as usize]))
}
/// Flags with which the condition holds.
fn flags_for(cc: u8) -> u32 {
    [4, 0, 2, 0, 8, 0, 1, 0, 2, 0, 0, 8, 0, 4][cc as usize]
}
/// The number of comparisons, if it can be done with nothing else.
fn length_of_chain(s: &S<'_>, c: V, is_first: bool, most: usize) -> Option<usize> {
    let d = s.f.at(c);
    match d.op {
        CMP if d.floats() => Some(1),
        _ if !d.floats() || !(is_first || s.f.uses[c] == 1) => None,
        AND | OR if d.ty == I32 && most > 1 => {
            let (a, b) = (
                length_of_chain(s, d.a, false, most - 1)?,
                length_of_chain(s, d.b, false, most - 1)?,
            );
            (a.min(b) == 1).then_some(a + b)
        }
        _ => None,
    }
}
fn test_of(s: &S<'_>, c: V, is_itself: bool) -> Test {
    let d = *s.f.at(c);
    let is_chain = d.op != CMP && length_of_chain(s, c, is_itself, MOST_COMPARISONS).is_some();
    if !is_chain {
        let (first, cc) = if d.floats() || is_itself {
            comparison(s, c)
        } else {
            (test_for_zero(s, c), NE)
        };
        return Test {
            words: [first; MOST_COMPARISONS],
            count: 1,
            cc,
        };
    }
    let is_awkward =
        |v: V| s.f.at(v).op != CMP || conditional(s, v).0.values != comparison(s, v).0.values;
    let (first, last) = if s.f.at(d.b).op != CMP || (is_awkward(d.b) && !is_awkward(d.a)) {
        (d.b, d.a)
    } else {
        (d.a, d.b)
    };
    let (mut it, (next, cc)) = (test_of(s, first, false), conditional(s, last));
    let is_or = (d.op == OR) as u8;
    let bits = next.bits | ((it.cc ^ is_or) as u32) << 12 | flags_for(cc ^ is_or ^ 1);
    it.words[it.count] = Word { bits, ..next };
    Test {
        count: it.count + 1,
        cc,
        ..it
    }
}
/// A branch that needs no flags.
fn jump_on_register(s: &S<'_>, c: V) -> Option<Word> {
    let (f, d) = (s.f, *s.f.at(c));
    let on_bit = |v: V, bit: u32, is_set: bool| {
        word(
            TBZ | (is_set as u32) << 24 | bit >> 5 << 31 | (bit & 31) << 19,
            v,
            0,
        )
    };
    let (v, is_set) = match (d.op, d.x, f.constant(d.b * (d.op == CMP) as u32)) {
        (CMP, ..) if !d.floats() => (c, true),
        (CMP, C_EQ | C_NE, Some(0)) => (d.a, d.x == C_NE),
        (CMP, C_LT, Some(0)) | (CMP, C_GT, Some(-1)) => {
            return Some(on_bit(d.a, bits_of(f.ty(d.a)) - 1, d.x == C_LT));
        }
        (CMP, ..) => return None,
        _ if length_of_chain(s, c, false, MOST_COMPARISONS).is_some() => return None,
        _ => (c, true),
    };
    match f.as_op(v, AND) {
        Some((of, mask)) if (mask as u64 & mask_of(f.ty(v))).is_power_of_two() => {
            let bit = mask.trailing_zeros();
            Some(match f.as_op(of, SHR).or(f.as_op(of, SAR)) {
                Some((whole, by)) if bit + (by as u32) < bits_of(f.ty(v)) => {
                    on_bit(whole, bit + by as u32, is_set)
                }
                _ => on_bit(of, bit, is_set),
            })
        }
        _ if matches!(f.at(v).op, AND | SUB) && is_only(s, v) => None,
        _ => Some(word(wide(f.ty(v)) | CBZ | (is_set as u32) << 24, v, 0)),
    }
}
/// A condition that is used for its value.
fn as_truth(s: &S<'_>, v: V) -> Option<Test> {
    let c = if s.f.at(v).op == ZEXT && is_only(s, v) {
        s.f.at(v).a
    } else {
        v
    };
    length_of_chain(s, c, false, MOST_COMPARISONS).map(|_| test_of(s, c, false))
}

fn logical(s: &S<'_>, d: &Inst) -> Word {
    let (ins, f) = (wide(d.ty) | alu_code(d.op), s.f);
    if let Some(mask) = f.constant(d.b).and_then(|c| bitmask(d.ty, c)) {
        return word((ins ^ TO_IMM) | mask, d.a, 0);
    }
    for (x, y) in [(d.a, d.b), (d.b, d.a)] {
        if f.at(y).op == NOT && is_only(s, y) {
            let (m, how) = second(s, d.ty, f.at(y).a, true);
            return word(ins | INVERTS | how, x, m);
        }
    }
    let (a, b) = if second(s, d.ty, d.b, true).1 == 0 {
        (d.b, d.a)
    } else {
        (d.a, d.b)
    };
    let (m, how) = second(s, d.ty, b, true);
    word(ins | how, a, m)
}
/// The factors, and the instruction that adds their product.
fn product(s: &S<'_>, d: &Inst, more_bits: u32) -> Word {
    let half = |v: V, how: u32| match as_field(s, v) {
        Some((of, 32, it)) if it == how => Some(of),
        _ => {
            let (k, least) = (s.f.known[v], if how == SBFM { -1 << 31 } else { 0 });
            (k.lo >= least && k.hi < least + (1 << 32)).then_some(v)
        }
    };
    for (how, ins) in [(SBFM, SMADDL), (UBFM, UMADDL)] {
        if let (I64, Some(x), Some(y)) = (d.ty, half(d.a, how), half(d.b, how)) {
            return word(ins | more_bits, x, y);
        }
    }
    word(wide(d.ty) | MADD | more_bits, d.a, d.b)
}
/// With shifts and additions.
fn times(ty: u8, a: V, c: i64) -> Option<Form> {
    let (zeros, w) = (c.trailing_zeros(), wide(ty));
    let (odd, log) = (c >> zeros, |it: i64| {
        (it > 1 && it & (it - 1) == 0).then(|| it.trailing_zeros() << 10)
    });
    let shift = insert(UBFM, ty, 0, zeros, 64).bits;
    if let Some(by) = log(odd.wrapping_sub(1)) {
        let sum = word(w | ADD_REG | by, a, a);
        Some(if zeros == 0 {
            Form::Word(sum)
        } else {
            Form::Twice(sum, shift, D | N)
        })
    } else if let Some(by) = log(1i64.wrapping_sub(odd)) {
        let rest = word(w | SUB_REG | by, a, a);
        Some(if zeros == 0 {
            Form::Word(rest)
        } else {
            Form::Twice(rest, shift, D | N)
        })
    } else {
        let by = log(odd.wrapping_add(1))?;
        Some(Form::Twice(
            word(w | SUB_REG | by, a, a),
            w | SUB_REG | zeros << 10 | 31 << 5,
            D | M,
        ))
    }
}
fn is_product(s: &S<'_>, v: V) -> bool {
    let d = s.f.at(v);
    d.op == MUL
        && is_only(s, v)
        && s.f
            .constant(d.b)
            .is_none_or(|c| times(d.ty, d.a, c).is_none())
}
/// The other operand, and two numbers without sign of which it matters whether the first is less.
fn as_sum_with_carry(s: &S<'_>, d: &Inst) -> Option<(V, [V; 2])> {
    let f = s.f;
    let ways = [(d.a, d.b), (d.b, d.a)].into_iter();
    let mut ways = ways.take((d.op == ADD) as usize * 2 + (d.op == SUB) as usize);
    ways.find_map(|(rest, carry)| {
        let test = f.without_widening(carry);
        let d = f.at(test);
        match d.x {
            _ if d.op != CMP || f.uses[test] != 1 || f.ty(d.a) > I64 => None,
            C_B => Some((rest, [d.a, d.b])),
            C_A => Some((rest, [d.b, d.a])),
            _ => None,
        }
    })
}
fn words_of_carried(s: &S<'_>, it: Carried) -> [Word; 2] {
    let (low, high, rest) = (s.f.at(it.low), s.f.at(it.high), s.f.at(it.rest));
    let [first, second] = match low.op {
        ADD => [ADD_REG, ADC],
        _ => [SUB_REG, SBC],
    };
    let second = match it.includes_rest {
        true => word(wide(high.ty) | second, rest.a, rest.b),
        false => word(wide(high.ty) | second | 31 << 16, it.rest, 0),
    };
    let first = match s.f.constant(low.b) {
        Some(c @ 1..0x1000) if low.op == ADD => word(
            wide(low.ty) | ADD_IMM | SETS_FLAGS | (c as u32) << 10,
            low.a,
            0,
        ),
        _ => word(wide(low.ty) | first | SETS_FLAGS, low.a, low.b),
    };
    [first, second].map(|it| with_zeros(s, it))
}
fn sum(s: &S<'_>, v: V, d: &Inst) -> Form {
    let (f, ty, subtracts) = (s.f, d.ty, d.op == SUB);
    if let (Some(c), ADD) = (f.constant(d.b), d.op) {
        if on_stack(s, d.a, c).is_some() || as_symbol(s, v).is_some() {
            return Form::Other;
        } else if let Some(bits) = immediate(ty, c, false) {
            return Form::Word(word(bits, d.a, 0));
        } else if let (Some(high), Some(low)) = (
            immediate(ty, c / 4096 * 4096, false),
            immediate(ty, c % 4096, false),
        ) {
            return Form::Twice(word(high, d.a, 0), low, D | N);
        }
    }
    for (x, y) in [(d.a, d.b), (d.b, d.a)]
        .into_iter()
        .take(2 - subtracts as usize)
    {
        if is_product(s, y) {
            let mut it = product(s, f.at(y), subtracts as u32 * SUBTRACTS_PRODUCT);
            it.values[2] = x;
            return Form::Word(with_zeros(s, it));
        } else if let Some(test) = as_truth(s, y).filter(|_| !subtracts) {
            return Form::Tested(
                word(wide(ty) | CSINC, x, x),
                Test {
                    cc: test.cc ^ 1,
                    ..test
                },
            );
        }
    }
    let is_swapped = !subtracts && second(s, ty, d.b, false).1 == 0;
    let (a, b) = if is_swapped { (d.b, d.a) } else { (d.a, d.b) };
    Form::Word(with_second(s, alu_code(d.op), ty, a, b))
}
/// Some bits of one value are replaced by those of another.
fn merger(s: &S<'_>, d: &Inst) -> Option<Form> {
    const BFM: u32 = 0x3300_0000;
    let (f, ty) = (s.f, d.ty);
    if let (Some((high, m)), Some((low, n))) = (
        f.as_op(d.a, SHL).or(f.as_op(d.b, SHL)),
        f.as_op(d.b, SHR).or(f.as_op(d.a, SHR)),
    ) && m + n == bits_of(ty) as i64
    {
        return Some(Form::Word(word(bitfield(EXTR, ty, 0, n as u32), high, low)));
    }
    [(d.a, d.b), (d.b, d.a)].into_iter().find_map(|(x, y)| {
        let (rest, kept) = f.as_op(x, AND).filter(|_| is_only(s, x) && is_only(s, y))?;
        let gap = !kept as u64 & mask_of(ty);
        let (to, count) = (gap.trailing_zeros(), low_ones(gap >> gap.trailing_zeros())?);
        let (inner, mask) = f
            .as_op(y, AND)
            .map_or((y, gap), |it| (it.0, it.1 as u64 & mask_of(ty)));
        if f.known[y].zeros & mask_of(ty) | gap != mask_of(ty) || mask != gap {
            return None;
        }
        let word = match (f.as_op(inner, SHL), f.as_op(inner, SHR)) {
            (Some((of, by)), _) if by == to as i64 => {
                let field = as_field(s, of).filter(|it| it.1 >= count && is_only(s, of));
                insert(BFM, ty, field.map_or(of, |it| it.0), to, count)
            }
            (_, Some((of, by))) if to == 0 && by as u32 + count <= bits_of(ty) => {
                extract(BFM, ty, of, by as u32, count)
            }
            _ if to == 0 => extract(BFM, ty, inner, 0, count),
            _ => return None,
        };
        Some(Form::Change(rest, word))
    })
}
fn shift(s: &S<'_>, d: &Inst, by: u32) -> Word {
    let (f, ty, bits) = (s.f, d.ty, bits_of(d.ty));
    let (field, ins) = (as_field(s, d.a), if d.op == SAR { SBFM } else { UBFM });
    match (d.op, field, f.as_op(d.a, SHL)) {
        (ROR, ..) => word(bitfield(EXTR, ty, 0, by), d.a, d.a),
        (SHL, Some((of, count, how)), _) => insert(how, ty, of, by, count),
        (SHL, ..) => insert(UBFM, ty, d.a, by, bits),
        (_, Some((of, count, how)), _) if how == ins && by < count => {
            extract(how, ty, of, by, count - by)
        }
        (_, _, Some((of, left))) if left as u32 <= by => {
            extract(ins, ty, of, by - left as u32, bits - by)
        }
        (_, _, Some((of, left))) => insert(ins, ty, of, left as u32 - by, bits - left as u32),
        _ => extract(ins, ty, d.a, by, bits),
    }
}
/// Of what `as_field` has found.
fn field(s: &S<'_>, ty: u8, (of, count, how): (V, u32, u32)) -> Word {
    let (f, bits) = (s.f, bits_of(s.f.ty(of)));
    let shifted = f
        .as_op(of, SHR)
        .filter(|it| how == UBFM || it.1 as u32 + count <= bits);
    match shifted.or_else(|| {
        f.as_op(of, SAR)
            .filter(|it| how == SBFM || it.1 as u32 + count <= bits)
    }) {
        Some((whole, by)) => extract(how, ty, whole, by as u32, count.min(bits - by as u32)),
        // Some processors pass the result of this on to a load more quickly.
        None if how == UBFM
            && let Some(mask) = bitmask(ty, !(-1 << count)) =>
        {
            word(wide(ty) | (alu_code(AND) ^ TO_IMM) | mask, of, 0)
        }
        None => extract(how, ty, of, 0, count),
    }
}
fn choice(s: &S<'_>, d: &Inst) -> Form {
    const CSNEG: u32 = 0x5a80_0400;
    let (f, test) = (s.f, test_of(s, d.a, false));
    if d.ty > I64 {
        let bits = if d.ty <= F64 {
            0x1e20_0c00 | double(d.ty)
        } else {
            0
        };
        return Form::Tested(word(bits, d.b, d.c), test);
    }
    let changed = |v: V, other: V| {
        let (it, is_cheaper) = (f.at(v), |of: V| is_only(s, v) || of == other);
        match (it.op, f.constant(v)) {
            (_, Some(1)) => Some((CSINC | 31 << 16, 0)),
            (_, Some(-1)) => Some((CSINV | 31 << 16, 0)),
            (_, Some(c)) => {
                let k = f.constant(other)?;
                let ways = [
                    (CSINC, k.wrapping_add(1)),
                    (CSINV, !k),
                    (CSNEG, k.wrapping_neg()),
                ];
                ways.into_iter()
                    .find(|it| it.1 == c)
                    .map(|it| (it.0, other))
            }
            (ADD, _) if f.constant(it.b) == Some(1) && is_cheaper(it.a) => Some((CSINC, it.a)),
            (NOT, _) if is_cheaper(it.a) => Some((CSINV, it.a)),
            (NEG, _) if is_cheaper(it.a) => Some((CSNEG, it.a)),
            _ => None,
        }
    };
    let (ins, n, m, cc) = match (changed(d.c, d.b), changed(d.b, d.c)) {
        (Some((ins, m)), _) => (ins, d.b, m, test.cc),
        (_, Some((ins, m))) => (ins, d.c, m, test.cc ^ 1),
        _ => (CSEL, d.b, d.c, test.cc),
    };
    Form::Tested(
        with_zeros(s, word(wide(d.ty) | ins, n, m)),
        Test { cc, ..test },
    )
}

fn form_of(s: &S<'_>, v: V) -> Form {
    const BOTH_ZERO: u32 = 31 << 16 | 31 << 5;
    let (f, d) = (s.f, *s.f.at(v));
    let (ty, from) = (d.ty, if d.arity() == 0 { VOID } else { f.ty(d.a) });
    let (w, one) = (wide(ty), |bits: u32| Form::Word(word(bits, d.a, 0)));
    let two = |bits: u32| Form::Word(with_zeros(s, word(bits, d.a, d.b)));
    let opposite = |test: Test| Test {
        cc: test.cc ^ 1,
        ..test
    };
    match d.op {
        ADD..=F2F if ty == F80 || from == F80 => Form::Other,
        ADD | SUB | MUL | DIV if ty > I64 => {
            two(0x1e20_0800 | double(ty) | [2, 3, 0, 1][(d.op - ADD) as usize] << 12)
        }
        FMIN | FMAX => two(0x1e20_6800 | double(ty) | ((d.op == FMIN) as u32) << 12),
        ADD | SUB => sum(s, v, &d),
        MUL => f
            .constant(d.b)
            .and_then(|c| times(ty, d.a, c))
            .unwrap_or_else(|| Form::Word(product(s, &d, 31 << 10))),
        DIV => two(w | SDIV_REG),
        UDIV => two(w | UDIV_REG),
        MULHI => two(0x9b40_7c00),
        UMULHI => two(0x9bc0_7c00),
        CMP => Form::Tested(word(CSINC | BOTH_ZERO, 0, 0), opposite(test_of(s, v, true))),
        AND | OR if length_of_chain(s, v, true, MOST_COMPARISONS).is_some() => {
            Form::Tested(word(CSINC | BOTH_ZERO, 0, 0), opposite(test_of(s, v, true)))
        }
        AND if let Some(it) = as_field(s, v) => Form::Word(field(s, ty, it)),
        AND if let (Some((of, by)), Some(mask)) = (f.as_op(d.a, SHL), f.constant(d.b))
            && let Some(count) = low_ones((mask as u64 & mask_of(ty)) >> by) =>
        {
            Form::Word(insert(UBFM, ty, of, by as u32, count))
        }
        OR if let Some(it) = merger(s, &d) => it,
        AND | OR | XOR => Form::Word(logical(s, &d)),
        SHL..=ROR => match f.constant(d.b) {
            Some(by) => Form::Word(shift(s, &d, by as u32 % bits_of(ty))),
            None => two(w | LSLV | [0, 1, 2, 0, 3][(d.op - SHL) as usize] << 10),
        },
        NEG if ty > I64 && f.at(d.a).op == MUL && is_only(s, d.a) => {
            Form::Word(word(0x1e20_8800 | double(ty), f.at(d.a).a, f.at(d.a).b))
        }
        FABS | NEG | SQRT if ty > I64 => {
            one(FMOV | double(ty) | [2, 0, 1, 3][(d.op - NEG) as usize] << 15)
        }
        NEG if let Some(test) = as_truth(s, d.a) => {
            Form::Tested(word(w | CSINV | BOTH_ZERO, 0, 0), opposite(test))
        }
        NEG if is_product(s, d.a) => {
            Form::Word(product(s, f.at(d.a), SUBTRACTS_PRODUCT | 31 << 10))
        }
        NEG | NOT => {
            let (m, how) = Some(second(s, ty, d.a, true))
                .filter(|it| d.op == NOT || it.1 >> 22 != 3)
                .unwrap_or((d.a, 0));
            Form::Word(word(
                w | if d.op == NEG {
                    SUB_REG
                } else {
                    ORR_REG | INVERTS
                } | how
                    | 31 << 5,
                0,
                m,
            ))
        }
        CLZ => one(wide(from) | CLZ_REG),
        CTZ => Form::Twice(word(wide(from) | RBIT, d.a, 0), wide(from) | CLZ_REG, D | N),
        BSWAP if d.x == U16 => Form::Twice(
            word(RBIT | 2 << 10, d.a, 0),
            extract(UBFM, I32, 0, 16, 16).bits,
            D | N,
        ),
        BSWAP => one(w | RBIT | (LOG_OF_SIZE[d.x as usize] as u32) << 10),
        SEXT if is_fused_load(s, d.a) => Form::Other,
        ZEXT if s.is_zeroed(d.a) => Form::SameAs(d.a),
        ZEXT => Form::Word(word(ORR_REG | 31 << 5, 0, d.a)),
        EXT | SEXT => Form::Word(field(s, ty, as_field(s, v).expect("is one"))),
        TRUNC => Form::SameAs(d.a),
        F2F => one(FMOV | double(from) | 4 << 15 | double(ty) >> 7),
        I2F | U2F => one(wide(from) | double(ty) | 0x1e22_0000 | ((d.op == U2F) as u32) << 16),
        F2I | F2U => {
            let how = [0x38, 0x30, 0x28, 0, 0, 0, 0x20, 0x24][(d.x & ROUNDING) as usize];
            let is_narrow = d.x & FOR_32_BITS != 0;
            let (w, is_unsigned) = (w * !is_narrow as u32, is_narrow || d.op == F2U);
            one(w | double(from) | (0x1e00 | how | is_unsigned as u32) << 16)
        }
        ROUND => one(double(ty) | 0x1e24_4000 | [0, 2, 1, 3, 6, 7, 0, 4][d.x as usize] << 15),
        BITCAST if ty <= I64 => one(w | w >> 9 | FMOV_TO_GPR),
        BITCAST if from <= I64 => one(wide(from) | wide(from) >> 9 | FMOV_FROM_GPR),
        BITCAST if MT_SIZE[ty as usize] <= MT_SIZE[from as usize] => Form::SameAs(d.a),
        BITCAST | ASM => Form::Change(d.a, word(0, 0, 0)),
        SELECT => choice(s, &d),
        _ => Form::Other,
    }
}

fn needs_word(it: &Word, out: &mut Vec<V>) {
    out.extend(it.values.into_iter().filter(|&v| v != 0));
}
fn needs_test(test: &Test, out: &mut Vec<V>) {
    test.words[..test.count]
        .iter()
        .for_each(|it| needs_word(it, out));
}
fn needs_place(place: Place, out: &mut Vec<V>) {
    out.extend([place.base, place.index].into_iter().filter(|&it| it != 0));
}

/// An instruction that is being put together.
struct Draft {
    d: MInst,
    operands: Vec<Operand>,
}

impl Draft {
    fn new(op: u8, ty: u8, x: u8, imm: i64) -> Draft {
        Draft {
            d: MInst::new(op, ty, x, imm),
            operands: Vec::with_capacity(6),
        }
    }
    fn with(mut self, it: Operand) -> Draft {
        self.operands.push(it);
        self
    }
    fn reads(self, s: &mut S<'_>, v: V, how: u8) -> Draft {
        let it = operand(s.register(v), USE | how, s.f.ty(v));
        self.with(it)
    }
    fn reads_in(self, s: &mut S<'_>, v: V, register: u8) -> Draft {
        let it = fixed(s.register(v), USE, register, s.f.ty(v));
        self.with(it)
    }
    /// Returns the fields.
    fn read_for(&mut self, s: &mut S<'_>, it: &Word, how: u8) -> u8 {
        let mut fields = 0;
        for (v, field) in it.values.into_iter().zip([N, M, A]).filter(|it| it.0 != 0) {
            self.operands
                .push(operand(s.register(v), USE | how, s.f.ty(v)));
            fields |= field;
        }
        fields
    }
    fn word(mut self, s: &mut S<'_>, it: &Word, how: u8) -> Draft {
        self.d.x |= self.read_for(s, it, how);
        self.d.imm |= it.bits as i64;
        self
    }
    /// The upper half of `imm` tells where in `words` the comparisons are, each with its fields. `of` is their number.
    fn test(mut self, s: &mut S<'_>, test: &Test) -> Draft {
        let fields: Vec<u8> = test.words[..test.count]
            .iter()
            .map(|it| self.read_for(s, it, 0))
            .collect();
        (self.d.cc, self.d.of) = (test.cc, test.count as u8);
        self.d.imm |= (s.code.words.len() as i64) << 32;
        s.code.words.extend(
            test.words
                .iter()
                .zip(fields)
                .flat_map(|(it, fields)| [it.bits, fields as u32]),
        );
        self
    }
    fn at(mut self, s: &mut S<'_>, place: Place) -> Draft {
        self.d.m = place.m;
        for (v, number) in [
            (place.base, &mut self.d.m.base),
            (place.index, &mut self.d.m.index),
        ] {
            if v != 0 {
                *number = self.operands.len() as u8;
                self.operands.push(operand(s.register(v), USE, s.f.ty(v)));
            }
        }
        self
    }
    fn add(self, s: &mut S<'_>) -> u32 {
        s.add(self.d, &self.operands)
    }
}

fn register_of_place(place: u32) -> u8 {
    place as u8 + if place < A_FPR { 0 } else { V0 }
}
fn register_of_result(ty: u8, number: u32) -> u8 {
    number as u8 + if ty <= I64 { 0 } else { V0 }
}
fn named(s: &S<'_>, mut draft: Draft, symbol: u32, manner: u8) -> Draft {
    // The linker knows a way that takes less room.
    let takes_detour = !s.world.link.runs_here() && s.often[s.at as usize] < 2.0;
    draft.d.imm = symbol as i64;
    draft.d.form =
        IS_NAMED | ((manner & THROUGH_WORD != 0 && !takes_detour) as u8 * THROUGH_WORD_WITH_CODE);
    draft
}
fn call(s: &mut S<'_>, v: V, d: &Inst) {
    let (f, is_tail) = (s.f, d.fl & TAIL != 0);
    let mut draft = Draft::new(if is_tail { LEAVE_BY_CALL } else { CALL_TO }, VOID, 0, 0);
    if is_tail {
        draft.d.m = s.note_tail_call(d);
    }
    s.is_supported &= is_tail || d.x & CALL_TAIL == 0;
    if d.x & CALL_MULTI != 0 {
        for part in s.parts_of(v).collect::<Vec<V>>() {
            let register = register_of_result(f.ty(part), f.at(part).b);
            draft = draft.with(fixed(s.result(part), DEF, register, f.ty(part)));
        }
    } else if d.ty != VOID && !is_tail {
        draft = draft.with(fixed(s.result(v), DEF, register_of_result(d.ty, 0), d.ty));
    }
    if d.x & CALL_DIRECT != 0 {
        draft = named(s, draft, d.a, d.x);
    } else if is_tail {
        draft = draft.reads_in(s, d.a, X15);
    } else {
        draft.d.x = draft.operands.len() as u8;
        draft = draft.reads(s, d.a, 0);
    }
    for &[value, place, _] in f.arguments(v) {
        draft = draft.reads_in(s, value, register_of_place(place));
    }
    let at = draft.add(s);
    if !is_tail {
        s.note_call(at, d.x & CALL_TWICE != 0, f.extra[d.b], [!0, SAVED]);
    }
}
/// There are no instructions for it.
fn long_double(s: &mut S<'_>, v: V, d: &Inst) {
    let (from, r) = (s.f.ty(d.a), s.code.new_register(d.ty));
    if matches!(d.op, NEG | FABS) {
        let (ins, mask) = if d.op == NEG {
            (EOR_REG, i64::MIN)
        } else {
            (AND_REG, i64::MAX)
        };
        let bits = WIDE | (ins ^ TO_IMM) | bitmask(I64, mask).expect("is a run of ones");
        Draft::new(CHANGE_SIGN, F80, 0, bits as i64)
            .with(operand(r, DEF | TIED, F80))
            .reads(s, d.a, 0)
            .add(s);
        return s.bind(v, r);
    }
    let helper = match (d.op, d.ty.min(from)) {
        (ADD..=DIV, _) => ADD_QUADS + d.op - ADD,
        (ORDER, _) => d.x,
        (I2F, ty) => QUAD_FROM_I32 + ty - I32,
        (U2F, _) => QUAD_FROM_U64,
        (F2I, ty) => I32_FROM_QUAD + ty - I32,
        (F2U, _) => U64_FROM_QUAD,
        (_, ty) if from == F80 => F32_FROM_QUAD + ty - F32,
        (_, ty) => QUAD_FROM_F32 + ty - F32,
    };
    let symbol = s.world.library[helper as usize];
    let draft =
        Draft::new(CALL_TO, VOID, 0, 0).with(fixed(r, DEF, register_of_result(d.ty, 0), d.ty));
    let mut draft = named(
        s,
        draft,
        symbol,
        s.world
            .manner_of_call(symbol, s.f.symbol)
            .unwrap_or(THROUGH_WORD),
    );
    for (it, i) in s.f.operands(v).zip(0..) {
        draft = draft.reads_in(s, it, register_of_result(from, i));
    }
    let at = draft.add(s);
    s.note_call(at, false, 0, [!0, SAVED]);
    s.bind(v, r);
}

fn atomic(s: &mut S<'_>, v: V, d: &Inst) {
    const LDADDAL: u32 = 0x38e0_0000;
    let (log, op, r) = (
        LOG_OF_SIZE[d.x as usize] as u32,
        d.c as u8,
        s.code.new_register(d.ty),
    );
    let has_lse = s.f.features & LSE != 0;
    if d.op == CMPXCHG && has_lse {
        let draft = Draft::new(COMPARE_EXCHANGE, d.ty, 0, (0x08e0_fc00 | log << 30) as i64);
        let draft = draft.with(operand(r, DEF | TIED, d.ty)).reads(s, d.b, 0);
        draft.reads(s, d.a, APART).reads(s, d.c, APART).add(s);
    } else if has_lse {
        let mut value = s.register(d.b);
        if matches!(op, SUB | AND) {
            let bits = wide(d.ty)
                | if op == SUB {
                    SUB_REG
                } else {
                    ORR_REG | INVERTS
                }
                | 31 << 5;
            let opposite = s.code.new_register(d.ty);
            let draft =
                Draft::new(WORD, d.ty, D | M, bits as i64).with(operand(opposite, DEF, d.ty));
            draft.with(operand(value, USE, d.ty)).add(s);
            value = opposite;
        }
        let code = match op {
            ADD | SUB => 0,
            AND => 1,
            XOR => 2,
            OR => 3,
            _ => 8,
        };
        let mut draft = Draft::new(
            WORD,
            d.ty,
            D | N | M,
            (LDADDAL | log << 30 | code << 12) as i64,
        );
        draft.d.form = IS_VOLATILE;
        draft
            .with(operand(r, DEF, d.ty))
            .reads(s, d.a, 0)
            .with(operand(value, USE, d.ty))
            .add(s);
    } else {
        let change = match d.op {
            CMPXCHG => SUB_REG | SETS_FLAGS | EXTENDS | log << 13,
            _ if op == NOP => 0,
            _ => alu_code(op),
        };
        let draft = Draft::new(LOOP_TO_CHANGE, d.ty, log as u8, change as i64).with(operand(
            r,
            DEF | APART,
            d.ty,
        ));
        let draft = draft.with(operand(s.code.new_register(I32), DEF | APART, I32));
        let draft = draft.reads(s, d.a, APART).reads(s, d.b, APART);
        if d.op == CMPXCHG {
            draft.reads(s, d.c, APART)
        } else {
            draft
        }
        .add(s);
    }
    s.bind(v, r);
}

/// Each result and operand has three `words`: its kind, its type and the number of its register, and then a number.
fn pattern(s: &mut S<'_>, v: V, d: &Inst) {
    let (f, patterns) = (s.f, s.world.patterns_with(d.a));
    let it = patterns.at(d.a);
    let (mut operands, mut words, mut results) = (Vec::new(), Vec::new(), Vec::new());
    let (values, parts) = (
        f.extra.slice(d.b, d.b + d.c),
        s.parts_of(v).collect::<Vec<V>>(),
    );
    let how_of = |i: u32| {
        if i < d.c {
            patterns.how(it, it.results + i)
        } else {
            0
        }
    };
    let (mut named, mut early) = (patterns.clobbered(it), 0);
    for i in 0..it.results {
        let (how, ty) = (patterns.how(it, i), f.extra[d.b + d.c + i] as u8);
        let r = s.code.new_register(ty);
        words.extend([
            u32::from_le_bytes([B_REGISTER, ty, operands.len() as u8, 0]),
            0,
            0,
        ]);
        if how & H_ANY != H_ANY {
            operands.push(fixed(r, DEF, how as u8, ty));
            named |= one(how as u8);
            early |= (how & H_APART != 0) as u64 * one(how as u8);
        } else if how_of(i) & H_CONTINUES == 0 {
            operands.push(operand(r, DEF | ((how & H_APART != 0) as u8 * APART), ty));
        } else if it.results == 1 {
            let first = values[0];
            operands.extend([
                operand(r, DEF | TIED, ty),
                operand(s.register(first), USE, f.ty(first)),
            ]);
        } else {
            // The copies are not to get in each other's way.
            let both = [
                operand(r, DEF, ty),
                operand(s.register(values[i as usize]), USE | OR_MEMORY, ty),
            ];
            s.add(MInst::new(COPIES, VOID, 0, 0), &both);
            operands.extend([operand(r, DEF, ty), operand(r, USE, ty)]);
        }
        let part = if it.results == 1 {
            Some(v)
        } else {
            parts.iter().copied().find(|&p| f.at(p).b == i)
        };
        results.extend(part.map(|it| (it, r)));
    }
    for (&value, i) in values.iter().zip(0..) {
        let (how, ty) = (how_of(i), f.ty(value));
        let apart = (how & H_APART != 0 || how_of(0) & H_CONTINUES != 0) as u8 * APART;
        if how & H_CONTINUES != 0 {
            words.extend([words[i as usize * 3] & !0xff00 | (ty as u32) << 8, 0, 0]);
        } else if is_number_in_pattern(s, how, value) {
            words.extend([
                u32::from_le_bytes([B_NUMBER, ty, 0, 0]),
                f.at(value).b,
                f.at(value).c,
            ]);
        } else {
            s.is_supported &= how & (H_NUMBER | H_OR_REGISTER) != H_NUMBER;
            let kind = if how & H_MEMORY != 0 {
                B_MEMORY
            } else {
                B_REGISTER
            };
            words.extend([
                u32::from_le_bytes([kind, ty, operands.len() as u8, 0]),
                0,
                0,
            ]);
            let r = s.register(value);
            if how & H_ANY != H_ANY {
                named |= one(how as u8);
                operands.push(fixed(r, USE | apart, how as u8, ty));
            } else {
                operands.push(operand(r, USE | apart, ty));
            }
        }
    }
    s.is_supported &= operands.len() < NO_OPERAND as usize
        && (f.flags & FN_ALLOCA == 0 || named & one(BASE) == 0);
    s.code.has_assembly |= it.effects & P_IS_STATEMENT != 0;
    let inst = MInst::new(
        PATTERN,
        d.ty,
        0,
        d.a as i64 | (s.code.words.len() as i64) << 32,
    );
    s.code.words.extend(words);
    let by_calls = (it.effects & P_IS_STATEMENT != 0) as u64 * (one(X17) | one(LR));
    let (at, clobbered) = (s.add(inst, &operands), patterns.clobbered(it) | by_calls);
    if clobbered | early != 0 {
        s.code.clobbers.push((at, [clobbered | early, clobbered]));
    }
    results.into_iter().for_each(|(v, r)| s.bind(v, r));
}

/// `movi`, `mvni` or `fmov`, for these bits in both halves.
fn repeated_constant(bits: u64) -> Option<u32> {
    let twice = |it: u64| it << 32 | it;
    let forms = [0, 2, 4, 6, 8, 10, 12, 13, 14, 15].map(|mode| [(mode, 0), (mode, 1)]);
    forms.into_iter().flatten().find_map(|(mode, other)| {
        let flip = (other as u64).wrapping_neg();
        let byte_at = |at: u32| (bits ^ flip) >> at & 255;
        let (byte, made) = match (mode, other) {
            (..8, _) => (
                byte_at(mode * 4),
                twice(byte_at(mode * 4) << (mode * 4)) ^ flip,
            ),
            (..12, _) => {
                let at = mode * 4 - 32;
                (
                    byte_at(at),
                    ((byte_at(at) << at) * 0x1_0001_0001_0001) ^ flip,
                )
            }
            (..14, _) => {
                let at = mode * 8 - 88;
                (byte_at(at), twice(((byte_at(at) + 1) << at) - 1) ^ flip)
            }
            (14, 0) => (byte_at(0), byte_at(0) * 0x101_0101_0101_0101),
            (14, _) => {
                let lowest = bits & 0x101_0101_0101_0101;
                (
                    lowest.wrapping_mul(0x102_0408_1020_4080) >> 56,
                    lowest * 255,
                )
            }
            (_, 0) => {
                let fits = matches!(bits >> 25 & 0x3f, 0x1f | 0x20) as u64;
                (
                    bits >> 24 & 0x80 | bits >> 19 & 0x7f,
                    fits * twice(bits & 0xfff8_0000),
                )
            }
            _ => {
                let fits = matches!(bits >> 54 & 0x1ff, 0xff | 0x100) as u64;
                (
                    bits >> 56 & 0x80 | bits >> 48 & 0x7f,
                    fits * (bits >> 48 << 48),
                )
            }
        };
        let byte = byte as u32;
        (made == bits)
            .then_some(0x4f00_0400 | other << 29 | byte >> 5 << 16 | mode << 12 | (byte & 31) << 5)
    })
}
/// The instruction that has it all in itself.
fn short_constant(f: &Func, d: &Inst) -> Option<u32> {
    let bits = if d.ty == F32 {
        (f32::from_bits(d.b) as f64).to_bits()
    } else {
        d.imm() as u64
    };
    match (d.op, d.ty) {
        (FCONST, _) if bits == 0 => Some(0x6f00_e400),
        (FCONST, V128) => Some(0x6f07_e7e0),
        (FCONST, F32 | F64) if bits << 16 == 0 && matches!(bits >> 54 & 0x1ff, 0xff | 0x100) => {
            Some(
                0x1e20_1000 | double(d.ty) | ((bits >> 56 & 0x80 | bits >> 48 & 0x7f) as u32) << 13,
            )
        }
        (FCONST, F64) => repeated_constant(bits).map(|it| it & !(1 << 30)),
        (VCONST, V128) => match *f.extra.slice(d.b, d.b + d.c) {
            [a, b, c, d] if [a, b] == [c, d] => repeated_constant((b as u64) << 32 | a as u64),
            _ => None,
        },
        _ => None,
    }
}
/// From nothing.
fn make(s: &mut S<'_>, v: V, d: &Inst) {
    let (f, ty) = (s.f, d.ty);
    let at = |mut draft: Draft, m: Address| {
        draft.d.m = m;
        draft
    };
    let read = |mt: u8| {
        Draft::new(
            READ,
            mt,
            LOG_OF_SIZE[mt as usize],
            LOADS[mt as usize] as i64,
        )
    };
    let address = || Draft::new(ADDRESS, I64, 0, 0);
    let draft = match d.op {
        CONST => Draft::new(NUMBER, ty, 0, d.imm()),
        FCONST | VCONST if let Some(bits) = short_constant(f, d) => {
            Draft::new(WORD, ty, D, bits as i64)
        }
        FCONST | VCONST => {
            let bytes: Vec<u8> = match (d.op, ty) {
                (FCONST, F80) => {
                    LongDouble::from_f64(Format::QUADRUPLE, f64::from_bits(d.imm() as u64))
                        .to_bytes()
                        .into()
                }
                (FCONST, _) => d.imm().to_le_bytes()[..MT_SIZE[ty as usize] as usize].into(),
                _ => f
                    .extra
                    .slice(d.b, d.b + d.c)
                    .iter()
                    .flat_map(|it| it.to_le_bytes())
                    .collect(),
            };
            at(read(ty), s.code.literal(&bytes))
        }
        PARAM => at(
            read(d.x),
            Address::at(AT_FRAME, 0, 16 + (d.a & A_OFFSET) as i32),
        ),
        LABELADDR => at(address(), Address::at(AT_LABEL, d.a, 0)),
        TABLE => at(address(), Address::at(AT_TABLE, s.number_of_table(d.a), 0)),
        GADDR if d.x & THROUGH_WORD != 0 => {
            at(read(I64), Address::at(AT_WORD_WITH_ADDRESS, d.a, 0))
        }
        _ => {
            let (base, offset) = f.parts_of_address(v);
            let m = on_stack(s, base, offset).or_else(|| as_symbol(s, v));
            s.is_supported &= m.is_some();
            at(
                if is_page(s, v) {
                    Draft::new(PAGE, I64, 0, 0)
                } else {
                    address()
                },
                m.unwrap_or(Address::NONE),
            )
        }
    };
    let r = s.result(v);
    let at = draft.with(operand(r, DEF, ty)).add(s);
    s.code.can_be_remade(r, at, false);
}
fn load(s: &mut S<'_>, v: V, load: &Inst, ty: u8) {
    let (log, r) = (log_of(load), s.code.new_register(ty));
    let place = place_of_access(s, load, s.at);
    if load.fl & IN_ORDER != 0 {
        let then = if matches!(load.x, I8 | I16) {
            extract(SBFM, I32, 0, 0, 8 << log).bits
        } else {
            0
        };
        let mut draft = Draft::new(
            WORD,
            ty,
            D | N,
            (LDAR | (log as u32) << 30) as i64 | (then as i64) << 32,
        );
        (draft.d.of, draft.d.form) = (D | N, IS_VOLATILE);
        draft
            .with(operand(r, DEF, ty))
            .reads(s, place.base, 0)
            .add(s);
        return s.bind(v, r);
    }
    let bits = if ty == load.ty {
        LOADS[load.x as usize]
    } else {
        LOADS_TO_64_BITS[load.x as usize]
    };
    let mut draft = Draft::new(READ, load.x, log, bits as i64)
        .with(operand(r, DEF, ty))
        .at(s, place);
    draft.d.form = ((load.fl & VOLATILE != 0) as u8 * IS_VOLATILE)
        | (load.fl & (NOT_WITH_LOWER | NOT_WITH_HIGHER)) << SHIFT_OF_PARTNERS;
    let at = draft.add(s);
    if load.floats() && s.code.insts[at as usize].count == 1 {
        s.code.can_be_remade(r, at, false);
    }
    s.bind(v, r);
}
fn store(s: &mut S<'_>, d: &Inst) {
    let (log, place, is_zero) = (log_of(d), place_of_access(s, d, s.at), is_zero(s, d.b));
    let mt = if is_zero && d.x > I64 { d.x - 2 } else { d.x };
    let mut draft = match d.fl & IN_ORDER {
        0 => Draft::new(WRITE, mt, log, STORES[mt as usize] as i64),
        _ => Draft::new(
            WORD,
            mt,
            N | (!is_zero as u8 * D),
            (STLR | (log as u32) << 30 | (is_zero as u32 * 31)) as i64,
        ),
    };
    draft.d.form = ((d.fl & (VOLATILE | IN_ORDER) != 0) as u8 * IS_VOLATILE)
        | (is_zero as u8 * OF_ZERO)
        | (d.fl & (NOT_WITH_LOWER | NOT_WITH_HIGHER)) << SHIFT_OF_PARTNERS;
    if !is_zero {
        draft = draft.reads(s, d.b, 0);
    }
    match d.fl & IN_ORDER {
        0 => draft.at(s, place).add(s),
        _ => draft.reads(s, place.base, 0).add(s),
    };
}

fn tells_all(s: &S<'_>, it: &Word) -> u8 {
    (it.bits & WIDE != 0 || s.is_zeroed(it.values[0])) as u8 * TELLS_ALL
}
fn other(s: &mut S<'_>, v: V, d: &Inst) {
    let f = s.f;
    let alone = |s: &mut S<'_>, bits: u32| {
        let mut draft = Draft::new(WORD, VOID, 0, bits as i64);
        draft.d.form = IS_VOLATILE;
        draft.add(s);
    };
    match d.op {
        ADD..=F2F | ORDER if d.ty == F80 || f.ty(d.a) == F80 => long_double(s, v, d),
        CONST | FCONST | VCONST | GADDR | SLOT | OUT | TABLE | FRAMEADDR | LABELADDR | PARAM
        | ADD => make(s, v, d),
        LOAD => load(s, v, d, d.ty),
        SEXT => load(s, v, f.at(d.a), I64),
        STORE => store(s, d),
        POPCNT => {
            let r = s.code.new_register(I32);
            Draft::new(COUNT_BITS, f.ty(d.a), 0, 0)
                .with(operand(r, DEF, I32))
                .reads(s, d.a, 0)
                .add(s);
            s.bind(v, r);
        }
        CALL => call(s, v, d),
        ATOMIC | CMPXCHG => atomic(s, v, d),
        INSN => pattern(s, v, d),
        FENCE => alone(s, if d.x != 0 { 0xd503_3bbf } else { 0 }),
        PREFETCH => {
            let mut draft = Draft::new(WRITE, VOID, 3, 0xf980_0000);
            draft.d.form = IS_VOLATILE | OF_ZERO;
            let place = place_of_access(s, d, s.at);
            draft.at(s, place).add(s);
        }
        ALLOCA => {
            let r = s.code.new_register(I64);
            Draft::new(ALLOCATE, I64, 0, 0)
                .with(operand(r, DEF, I64))
                .reads(s, d.a, 0)
                .add(s);
            s.bind(v, r);
        }
        SPSAVE => {
            let mut draft = Draft::new(ADDRESS, I64, 1, 0).with(operand(s.result(v), DEF, I64));
            draft.d.m = Address::at(AT_ARGUMENTS, 0, 0);
            draft.add(s);
        }
        SPRESTORE => drop(Draft::new(RESTORE_STACK, I64, 0, 0).reads(s, d.a, 0).add(s)),
        JMP => drop(Draft::new(JUMP, VOID, 0, 0).add(s)),
        BR => match jump_on_register(s, d.a) {
            Some(it) => {
                let mut draft = Draft::new(BRANCH, VOID, 0, 0).word(s, &it, 0);
                draft.d.form = WITHOUT_FLAGS | tells_all(s, &it);
                draft.add(s);
            }
            None => {
                let test = test_of(s, d.a, false);
                let mut draft = Draft::new(BRANCH, VOID, 0, 0).test(s, &test);
                draft.d.form = tells_all(s, &test.words[0]);
                draft.add(s);
            }
        },
        SWITCH | IJMP => drop(Draft::new(JUMP_TO, VOID, 0, 0).reads(s, d.a, 0).add(s)),
        RET => {
            let mut draft = Draft::new(RETURN, VOID, 0, 0);
            for (&value, i) in f.extra.slice(d.b, d.b + d.c).iter().zip(0..) {
                draft = draft.reads_in(s, value, register_of_result(f.ty(value), i));
            }
            draft.add(s);
        }
        STOP => drop(Draft::new(END, VOID, (d.x != NEVER_RUNS) as u8, 0).add(s)),
        _ => unreachable!("{}", d.op),
    }
}

/// Finds out how addresses are used.
fn survey(s: &mut S<'_>) {
    let f = s.f;
    let pinned =
        s.c.order
            .iter()
            .flat_map(|&b| f.block(b).phis.iter().chain(&f.block(b).insts))
            .copied();
    let floating = (1..f.insts.n()).filter(|&v| f.uses[v] != 0 && f.at(v).floats());
    for v in pinned.chain(floating) {
        let d = f.at(v);
        let is_access =
            matches!(d.op, LOAD | STORE | PREFETCH) && (d.op == PREFETCH || d.fl & IN_ORDER == 0);
        for (i, it) in f.operands(v).enumerate() {
            let fits = |m: Address| s.world.is_aligned(m.symbol, m.offset, 1 << log_of(d));
            let is_enough = is_access && i == 0 && as_symbol(s, it).is_some_and(fits);
            s.marks[it as usize] |= !is_enough as u8 * IS_WHOLE;
        }
        if is_access && let (base, ..=-1 | 1..) = f.parts_of_address(d.a) {
            s.marks[base as usize] |= IS_BASE;
        }
    }
}

impl Select for Arm64 {
    fn needs(s: &S<'_>, v: V, b: B, out: &mut Vec<V>) {
        let (f, d) = (s.f, *s.f.at(v));
        match form_of(s, v) {
            _ if s.is_fused(v) => {}
            _ if let Some(it) = s.carried_now(v) => {
                (words_of_carried(s, it).iter()).for_each(|it| needs_word(it, out));
            }
            Form::SameAs(a) => out.push(a),
            Form::Word(it) | Form::Twice(it, ..) => needs_word(&it, out),
            Form::Change(first, it) => {
                out.push(first);
                needs_word(&it, out);
            }
            Form::Tested(it, test) => {
                needs_word(&it, out);
                needs_test(&test, out);
            }
            Form::Other => match d.op {
                PART => {}
                ADD if d.ty == I64 => {}
                LOAD | PREFETCH => needs_place(place_of_access(s, &d, b), out),
                SEXT => needs_place(place_of_access(s, f.at(d.a), b), out),
                STORE => {
                    out.extend((!is_zero(s, d.b)).then_some(d.b));
                    needs_place(place_of_access(s, &d, b), out);
                }
                BR => match jump_on_register(s, d.a) {
                    Some(it) => needs_word(&it, out),
                    None => needs_test(&test_of(s, d.a, false), out),
                },
                INSN => {
                    let patterns = s.world.patterns_with(d.a);
                    let it = patterns.at(d.a);
                    let operands = f.operands(v).zip(it.results..);
                    out.extend(
                        operands
                            .filter(|&(v, i)| !is_number_in_pattern(s, patterns.how(it, i), v))
                            .map(|it| it.0),
                    );
                }
                _ => out.extend(f.operands(v)),
            },
        }
    }

    fn fuse(s: &mut S<'_>, b: B) {
        if b == 0 {
            survey(s);
        }
        for &v in &s.f.block(b).insts {
            let d = s.f.at(v);
            if d.op == LOAD
                && s.f.uses[v] == 1
                && d.fl & (VOLATILE | IN_ORDER) == 0
                && Self::can_be_fused(s, v)
            {
                s.marks[v as usize] |= FUSED;
            }
        }
    }

    fn can_be_fused(s: &S<'_>, load: V) -> bool {
        s.f.at(s.user_of[load as usize]).op == SEXT && matches!(s.f.at(load).x, I8 | I16 | I32)
    }

    fn enter(s: &mut S<'_>) {
        let (f, mut draft) = (s.f, Draft::new(ENTER, VOID, 0, 0));
        for &v in &f.block(0).insts {
            let d = f.at(v);
            if d.op == PARAM && d.a < A_STACK {
                draft = draft.with(fixed(s.result(v), DEF, register_of_place(d.a), d.ty));
            }
        }
        draft.add(s);
    }

    fn as_carried(s: &S<'_>, high: V) -> Option<Carried> {
        let (f, d) = (s.f, s.f.at(high));
        if !matches!(d.op, ADD | SUB) || d.ty > I64 {
            return None;
        }
        let (rest, [less, more]) = as_sum_with_carry(s, d)?;
        let (it, carry) = (f.at(less), d.a + d.b - rest);
        let low = match d.op {
            ADD => (it.op == ADD && (more == it.a || more == it.b)).then_some(less)?,
            _ => [0, EXACT]
                .into_iter()
                .find_map(|fl| f.interned(&Inst::new(SUB, it.ty, 0, less, more, 0).with(fl)))?,
        };
        let is_plain = |it: Word| it.bits & !WIDE == if d.op == ADD { ADD_REG } else { SUB_REG };
        (s.is_due(low) && !s.is_fused(low) && !s.is_fused(rest)).then(|| Carried {
            low,
            high,
            rest,
            includes_rest: f.at(rest).op == d.op
                && f.uses[rest] == 1
                && s.is_due(rest)
                && as_sum_with_carry(s, f.at(rest)).is_none()
                && matches!(form_of(s, rest), Form::Word(it) if is_plain(it)),
            carry: [carry, f.without_widening(carry)],
        })
    }

    fn emit(s: &mut S<'_>, v: V) {
        if let Some(it) = s.carried_now(v) {
            for (word, v) in words_of_carried(s, it).iter().zip([it.low, it.high]) {
                let (ty, r) = (s.f.ty(v), s.result(v));
                let draft = Draft::new(WORD, ty, D, 0).with(operand(r, DEF, ty));
                draft.word(s, word, 0).add(s);
            }
            return s.note_carried(it);
        }
        let d = *s.f.at(v);
        let (ty, form) = (d.ty, form_of(s, v));
        let start = |s: &mut S<'_>, op: u8, how: u8| {
            let r = s.code.new_register(ty);
            (r, Draft::new(op, ty, D, 0).with(operand(r, DEF | how, ty)))
        };
        let (r, draft) = match form {
            Form::SameAs(a) => {
                let r = s.register(a);
                return s.bind(v, r);
            }
            Form::Other => return other(s, v, &d),
            Form::Word(it) => {
                let (r, draft) = start(s, WORD, 0);
                (r, draft.word(s, &it, 0))
            }
            Form::Twice(it, then, fields) => {
                let (r, mut draft) = start(s, WORD, 0);
                (draft.d.imm, draft.d.of) = ((then as i64) << 32, fields);
                (r, draft.word(s, &it, 0))
            }
            Form::Change(first, it) => {
                let (r, draft) = start(s, CHANGE, TIED);
                (r, draft.reads(s, first, 0).word(s, &it, APART))
            }
            Form::Tested(it, test) => {
                let (r, draft) = start(s, TESTED, 0);
                (r, draft.word(s, &it, 0).test(s, &test))
            }
        };
        draft.add(s);
        s.bind(v, r);
    }

    fn is_trivial(s: &S<'_>, v: V) -> bool {
        let d = s.f.at(v);
        match d.op {
            CONST => {
                let mut count = 0;
                set_to_number(d.ty, 0, d.imm(), |_| count += 1);
                count == 1
            }
            FCONST | VCONST => short_constant(s.f, d).is_some(),
            SLOT | OUT | TABLE | FRAMEADDR | LABELADDR => true,
            _ => {
                is_page(s, v)
                    || (d.op == ADD
                        && s.f
                            .constant(d.b)
                            .is_some_and(|c| on_stack(s, d.a, c).is_some()))
            }
        }
    }
}

fn is_zeroed(s: &S<'_>, v: V) -> bool {
    let d = s.f.at(v);
    match d.op {
        TRUNC => s.f.known[d.a].zeros >> 32 == 0xffff_ffff,
        PARAM => d.a >= A_STACK,
        F2I | F2U if s.f.ty(d.a) == F80 => false,
        CONST | LOAD | ADD..=BITCAST | SELECT => true,
        INSN => s.world.patterns_with(d.a).at(d.a).effects & MEANING == MEANS_EXTRACT,
        _ => false,
    }
}

pub(in crate::opt) fn select(f: &Func, c: &Cfg, world: &World<'_>) -> Option<Code> {
    // `BASE` would be lost.
    if f.flags & (FN_ALLOCA | FN_SAVE_ALL) == FN_ALLOCA | FN_SAVE_ALL {
        return None;
    }
    place::select::<Arm64>(f, c, world, is_zeroed)
}
