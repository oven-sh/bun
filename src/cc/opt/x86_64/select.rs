//! Chooses the instructions.
use super::*;
use crate::asm::{MEANING, MEANS_INSERT, SHIFT_OF_SIZE};
use crate::features::{AVX, BMI, BMI2};
use crate::ir::*;
use crate::opt::World;
use crate::opt::cfg::Cfg;
use crate::opt::fold::is_unsigned;
use crate::opt::func::*;
use crate::opt::known::{bits_of, mask_of};
use crate::opt::mir::*;
use crate::opt::place::{self, *};

struct X64;
type S<'a> = Selector<'a>;

fn wide(ty: u8) -> i64 {
    if ty == I64 { WIDE } else { 0 }
}
fn scalar(ty: u8) -> i64 {
    VECTOR | E0F | if ty == F32 { PF3 } else { PF2 }
}
pub(super) fn bits_of_vector(ty: u8) -> i64 {
    match ty {
        V256 => BITS_256,
        V512 => BITS_512,
        _ => 0,
    }
}
pub(super) fn opcode_of_load(mt: u8) -> i64 {
    match mt {
        I8 => E0F | OF_BYTE | 0xbe,
        U8 => E0F | OF_BYTE | 0xb6,
        I16 => E0F | 0xbf,
        U16 => E0F | 0xb7,
        I32 | I64 => wide(mt) | 0x8b,
        F32 | F64 => scalar(mt) | 0x10,
        _ => VECTOR | E0F | bits_of_vector(mt) | 0x10,
    }
}
fn code_of_alu(op: u8) -> u8 {
    match op {
        ADD => 0,
        OR => 1,
        AND => 4,
        SUB => 5,
        _ => 6,
    }
}
fn code_of_shift(op: u8) -> u8 {
    [4, 5, 7, 0, 1][(op - SHL) as usize]
}

#[derive(Copy, Clone)]
struct Place {
    m: Address,
    base: V,
    index: V,
}

#[derive(Copy, Clone, PartialEq)]
enum Last {
    Register(V),
    Number(i64),
    /// What a load reads, or a constant.
    Memory(V),
}

#[derive(Copy, Clone)]
struct Test {
    kind: u8,
    cc: u8,
    of: u8,
    first: Last,
    last: Last,
}

/// How a value is computed.
enum Form {
    SameAs(V),
    Read(i64, Last),
    Alu(u8, V, Last),
    Lea(Place),
    Three(i64, V, Last),
    Carry(u8, V, i64, Test),
    SetIf(Test),
    Choose(Test, V, V),
    ShiftTwo(V, V, i64),
    Other,
}

fn small(s: &S<'_>, v: V) -> Option<i64> {
    s.f.constant(v).filter(|&c| c as i32 as i64 == c)
}
fn is_literal(s: &S<'_>, v: V) -> bool {
    let d = s.f.at(v);
    d.op == VCONST || (d.op == FCONST && d.ty <= F64 && d.imm() != 0)
}
fn last(s: &S<'_>, v: V, b: B) -> Last {
    match small(s, v) {
        Some(c) => Last::Number(c),
        None => register_or_memory(s, v, b),
    }
}
fn register_or_memory(s: &S<'_>, v: V, b: B) -> Last {
    match is_fused_load(s, v) || (is_literal(s, v) && s.c.loop_of[b as usize] == NONE) {
        true => Last::Memory(v),
        false => Last::Register(v),
    }
}
fn scaled(s: &S<'_>, v: V) -> Option<(V, u8)> {
    let (index, by) = s.f.as_op(v, SHL).filter(|it| it.1 <= 3)?;
    (s.marks[v as usize] & IS_COMPUTED == 0).then_some((index, by as u8))
}
fn without_registers(s: &S<'_>, v: V, offset: i64) -> Option<Address> {
    const NEAR: u64 = 1 << 18;
    let d = s.f.at(v);
    let at = match d.op {
        SLOT => return s.f.address_in_slot(d.a, offset),
        OUT => AT_ARGUMENTS,
        FRAMEADDR if d.x == ESTABLISHER_FRAME => return Some(Address::at(AT_ARGUMENTS, 1, 0)),
        FRAMEADDR => AT_FRAME,
        GADDR if d.x & THROUGH_WORD == 0 && offset.unsigned_abs() < NEAR => {
            let offset = i32::try_from(offset.wrapping_add(d.imm())).ok()?;
            return Some(Address::at(AT_SYMBOL, d.a, offset));
        }
        _ => return None,
    };
    (offset.unsigned_abs() < 1 << 30).then(|| Address::at(at, d.a, offset as i32))
}
fn sum(s: &S<'_>, mut base: V, mut index: V, offset: i64) -> Place {
    let is_on_stack = |v: V| matches!(s.f.at(v).op, SLOT | OUT | FRAMEADDR);
    if scaled(s, base).is_some() && scaled(s, index).is_none() || is_on_stack(index) {
        (base, index) = (index, base);
    }
    let (index, shift) = scaled(s, index).unwrap_or((index, 0));
    let on_stack = without_registers(s, base, offset).filter(|_| is_on_stack(base));
    let (m, base) = match on_stack {
        Some(m) => (m, 0),
        None => (Address::at(AT_REGISTERS, 0, offset as i32), base),
    };
    Place {
        m: Address { shift, ..m },
        base,
        index,
    }
}
fn place_of(s: &S<'_>, address: V, b: B) -> Place {
    let (mut v, mut offset) = s.f.parts_of_address(address);
    if offset as i32 as i64 != offset {
        (v, offset) = (address, 0);
    }
    if let Some(m) = without_registers(s, v, offset) {
        return Place {
            m,
            base: 0,
            index: 0,
        };
    }
    let d = s.f.at(v);
    if d.op == ADD
        && s.f.at(d.b).op != CONST
        && s.marks[v as usize] & IS_COMPUTED == 0
        && !s.is_invariant(v, b)
        && !is_fused_load(s, d.a)
        && !is_fused_load(s, d.b)
    {
        return sum(s, d.a, d.b, offset);
    }
    Place {
        m: Address::at(AT_REGISTERS, 0, offset as i32),
        base: v,
        index: 0,
    }
}

fn test_of(s: &S<'_>, c: V, b: B) -> Test {
    const CODES: [u8; 10] = [4, 5, 12, 13, 14, 15, 2, 3, 6, 7];
    let (f, d) = (s.f, *s.f.at(c));
    if d.op != CMP || !d.floats() {
        return test_for_zero(s, c, NOT_EQUAL, b);
    }
    let (ty, mut cc) = (f.ty(d.a), d.x);
    if ty > I64 {
        return test_of_floats(s, &d, b);
    }
    match (cc, f.constant(d.b)) {
        _ if is_fused_load(s, d.a) => {
            let (of, mut last) = (f.at(d.a).x, last(s, d.b, b));
            if matches!(of, U8 | U16) && (C_LT..=C_GT).contains(&cc) {
                cc += C_B - C_LT;
            }
            if let (Last::Number(c), U8 | U16) = (last, of) {
                last = Last::Number(if of == U8 {
                    c as i8 as i64
                } else {
                    c as i16 as i64
                });
            }
            let first = Last::Memory(d.a);
            return Test {
                kind: COMPARE,
                cc: CODES[cc as usize],
                of,
                first,
                last,
            };
        }
        (C_EQ | C_NE, Some(0)) => return test_for_zero(s, d.a, CODES[cc as usize], b),
        (C_LT, Some(0)) | (C_GT, Some(-1)) | (C_GT, Some(0)) | (C_LT, Some(1)) => {
            let cc = match (cc, f.constant(d.b)) {
                (C_LT, Some(0)) => SIGN,
                (C_GT, Some(-1)) => SIGN + 1,
                (C_GT, _) => 15,
                _ => 14,
            };
            let it = Last::Register(d.a);
            return Test {
                kind: TEST,
                cc,
                of: ty,
                first: it,
                last: it,
            };
        }
        (_, Some(k @ 0..=255))
            if (cc <= C_NE || is_unsigned(cc))
                && f.uses[d.a] == 1
                && let Some((v, 255)) = f.as_op(d.a, AND) =>
        {
            let (first, last) = (Last::Register(v), Last::Number(k as i8 as i64));
            return Test {
                kind: COMPARE,
                cc: CODES[cc as usize],
                of: U8,
                first,
                last,
            };
        }
        _ => {}
    }
    let (first, last) = (Last::Register(d.a), last(s, d.b, b));
    Test {
        kind: COMPARE,
        cc: CODES[cc as usize],
        of: ty,
        first,
        last,
    }
}
fn test_for_zero(s: &S<'_>, v: V, cc: u8, b: B) -> Test {
    let (f, d) = (s.f, *s.f.at(v));
    let (of, it) = (d.ty, Last::Register(v));
    if d.op != AND || f.uses[v] != 1 {
        return Test {
            kind: TEST,
            cc,
            of,
            first: it,
            last: it,
        };
    }
    let bit = |first: V, last: Last| {
        let cc = BELOW + (cc == EQUAL) as u8;
        Test {
            kind: TEST_BIT,
            cc,
            of,
            first: Last::Register(first),
            last,
        }
    };
    let is_one_shifted = |v: V| f.at(v).op == SHL && f.constant(f.at(v).a) == Some(1);
    match f.constant(d.b) {
        Some(1)
            if f.at(d.a).op == SHR
                && f.uses[d.a] == 1
                && f.at(f.at(d.a).b).op != CONST
                && !is_fused_load(s, f.at(d.a).a) =>
        {
            bit(f.at(d.a).a, Last::Register(f.at(d.a).b))
        }
        Some(c) if is_fused_load(s, d.a) => {
            let (of, first) = (f.at(d.a).x, Last::Memory(d.a));
            Test {
                kind: TEST,
                cc,
                of,
                first,
                last: Last::Number(c),
            }
        }
        Some(c) if c as i32 as i64 != c && (c as u64).is_power_of_two() => {
            bit(d.a, Last::Number(c.trailing_zeros() as i64))
        }
        None if is_one_shifted(d.a) => bit(d.b, Last::Register(f.at(d.a).b)),
        None if is_one_shifted(d.b) => bit(d.a, Last::Register(f.at(d.b).b)),
        _ => {
            let (x, y) = if is_fused_load(s, d.a) {
                (d.b, d.a)
            } else {
                (d.a, d.b)
            };
            Test {
                kind: TEST,
                cc,
                of,
                first: Last::Register(x),
                last: last(s, y, b),
            }
        }
    }
}
fn test_of_floats(s: &S<'_>, d: &Inst, b: B) -> Test {
    let is_swapped = matches!(d.x & 15, C_LT | C_LE);
    let (x, y) = if is_swapped { (d.b, d.a) } else { (d.a, d.b) };
    let cc = match d.x & 15 {
        C_EQ => EQUAL_FLOATS,
        C_NE => UNEQUAL_FLOATS,
        C_LT | C_GT => ABOVE,
        C_LE | C_GE => BELOW + 1,
        C_UNORD => PARITY,
        _ => PARITY + 1,
    } ^ (d.x & C_NEG != 0) as u8;
    let last = if s.f.ty(y) == F80 {
        Last::Register(y)
    } else {
        register_or_memory(s, y, b)
    };
    let first = Last::Register(x);
    Test {
        kind: COMPARE_FLOATS + d.c as u8,
        cc,
        of: s.f.ty(x),
        first,
        last,
    }
}
/// A comparison that leaves its result, or the opposite, in the carry.
fn carry(s: &S<'_>, v: V, b: B) -> Option<Test> {
    let f = s.f;
    let c = f.without_widening(v);
    let d = f.at(c);
    if d.op != CMP
        || f.uses[c] != 1
        || f.ty(d.a) > I64
        || is_fused_load(s, d.a)
        || is_fused_load(s, d.b)
    {
        return None;
    }
    let test = |cc: u8, first: V, last: Last| {
        Some(Test {
            kind: COMPARE,
            cc,
            of: f.ty(first),
            first: Last::Register(first),
            last,
        })
    };
    match (d.x, small(s, d.b)) {
        (C_B | C_AE, _) => test(BELOW + d.x - C_B, d.a, last(s, d.b, b)),
        (C_A, Some(k)) if k != -1 && k != i32::MAX as i64 => {
            test(BELOW + 1, d.a, Last::Number(k + 1))
        }
        (C_A | C_BE, None) => test(BELOW + (d.x == C_BE) as u8, d.b, Last::Register(d.a)),
        (C_EQ | C_NE, Some(0)) if f.at(d.a).op != AND => test(BELOW + d.x, d.a, Last::Number(1)),
        _ => None,
    }
}

fn operands_of_carried(s: &S<'_>, it: Carried) -> [(V, Last); 2] {
    let of = |v: V| match alu(s, s.f.at(v), s.at) {
        Form::Alu(_, a, last) => (a, last),
        _ => unreachable!(),
    };
    let high = match it.includes_rest {
        true => of(it.rest),
        false => (it.rest, Last::Number(0)),
    };
    [of(it.low), high]
}
fn with_carry(s: &mut S<'_>, it: Carried) {
    let operands = operands_of_carried(s, it);
    for ((a, last), v) in operands.into_iter().zip([it.low, it.high]) {
        let (ty, adds) = (s.f.ty(v), s.f.at(v).op == ADD);
        let code = match (v == it.low, adds) {
            (true, true) => 0,
            (true, false) => 5,
            (false, true) => 2,
            (false, false) => 3,
        };
        let commutes = (adds && matches!(last, Last::Register(_))) as u8 * COMMUTES;
        let in_place = !matches!(last, Last::Memory(_)) as u8 * IN_PLACE;
        let (r, apart) = (s.result(v), !adds as u8 * APART);
        let mut draft = Draft::new(ALU, ty, code, 0);
        draft.d.form = (v == it.low) as u8 * SETS_CARRY;
        let draft = draft.with(operand(r, DEF | TIED | commutes | in_place, ty));
        let draft = draft.reads(s, a, OR_MEMORY);
        draft.last(s, last, OR_MEMORY | apart).add_with(s, apart);
    }
    s.note_carried(it);
}

fn form_of(s: &S<'_>, v: V, b: B) -> Form {
    let (f, d) = (s.f, *s.f.at(v));
    let has = |feature| f.features & feature != 0;
    let from = if d.arity() == 0 { VOID } else { f.ty(d.a) };
    let rm = |v: V| register_or_memory(s, v, b);
    match d.op {
        ADD..=XOR if d.ty > I64 => Form::Other,
        SQRT | I2F..=BITCAST if d.ty == F80 || from == F80 => Form::Other,
        ADD | SUB if let Some(test) = carry(s, d.b, b) => {
            // x + !c is x - c + 1
            let (is_opposite, adds) = (test.cc != BELOW, d.op == ADD);
            let number = if !is_opposite { 0 } else { -1 };
            Form::Carry(if adds != is_opposite { 2 } else { 3 }, d.a, number, test)
        }
        ADD if let Some(test) = carry(s, d.a, b)
            && f.at(d.b).op != CONST =>
        {
            let is_opposite = test.cc != BELOW;
            Form::Carry(2 + is_opposite as u8, d.b, -(is_opposite as i64), test)
        }
        ADD if is_fused_load(s, d.a) || is_fused_load(s, d.b) => alu(s, &d, b),
        ADD => match small(s, d.b) {
            Some(c) if let Some(m) = without_registers(s, d.a, c) => Form::Lea(Place {
                m,
                base: 0,
                index: 0,
            }),
            Some(c) if let Some((index, shift)) = scaled(s, d.a) => {
                let m = Address::at(AT_REGISTERS, 0, c as i32);
                match shift {
                    1 => Form::Lea(Place {
                        m,
                        base: index,
                        index,
                    }),
                    _ => Form::Lea(Place {
                        m: Address { shift, ..m },
                        base: 0,
                        index,
                    }),
                }
            }
            Some(_) => alu(s, &d, b),
            None => match sum(s, d.a, d.b, 0) {
                it if it.m.shift != 0 || it.base == 0 => Form::Lea(it),
                _ => alu(s, &d, b),
            },
        },
        AND => match f.constant(d.b) {
            Some(255) if !is_fused_load(s, d.a) => {
                Form::Read(opcode_of_load(U8), Last::Register(d.a))
            }
            Some(65535) if !is_fused_load(s, d.a) => {
                Form::Read(opcode_of_load(U16), Last::Register(d.a))
            }
            None if has(BMI) => {
                for (x, y) in [(d.a, d.b), (d.b, d.a)] {
                    let other = f.at(x);
                    if other.op == NOT && f.uses[x] == 1 && !is_fused_load(s, other.a) {
                        return Form::Three(E38 | wide(d.ty) | 0xf2, other.a, rm(y));
                    }
                    if let Some((one_shifted, -1)) = f.as_op(x, ADD)
                        && has(BMI2)
                        && f.uses[x] == 1
                        && f.at(one_shifted).op == SHL
                        && f.constant(f.at(one_shifted).a) == Some(1)
                        && f.known[f.at(one_shifted).b].lo >= 0
                        && f.known[f.at(one_shifted).b].hi < bits_of(d.ty) as i64
                    {
                        return Form::Three(E38 | wide(d.ty) | 0xf5, f.at(one_shifted).b, rm(y));
                    }
                }
                alu(s, &d, b)
            }
            _ => alu(s, &d, b),
        },
        OR if let (Some((high, m)), Some((low, n))) = halves(s, &d)
            && m + n == bits_of(d.ty) as i64 =>
        {
            Form::ShiftTwo(high, low, m)
        }
        OR if f.known[d.a].zeros | f.known[d.b].zeros == !0
            && !is_fused_load(s, d.a)
            && !is_fused_load(s, d.b)
            && let Some(((index, shift), other)) = [(d.a, d.b), (d.b, d.a)]
                .into_iter()
                .find_map(|(it, other)| {
                    let scaled = f.as_op(it, SHL).filter(|by| by.1 <= 3 && f.uses[it] == 1);
                    Some((scaled?, other))
                }) =>
        {
            let (base, offset) = small(s, other).map_or((other, 0), |c| (0, c));
            let m = Address {
                shift: shift as u8,
                ..Address::at(AT_REGISTERS, 0, offset as i32)
            };
            Form::Lea(Place { m, base, index })
        }
        SUB | OR | XOR => alu(s, &d, b),
        SHL..=SAR if has(BMI2) && f.at(d.b).op != CONST => {
            let prefix = [P66, PF2, PF3][(d.op - SHL) as usize];
            Form::Three(E38 | prefix | wide(d.ty) | 0xf7, d.b, rm(d.a))
        }
        NEG if d.ty <= I64
            && let Some(test) = carry(s, d.a, b).filter(|it| it.cc == BELOW) =>
        {
            Form::Carry(3, 0, 0, test)
        }
        SQRT => Form::Read(scalar(d.ty) | MERGES | WAITS | 0x51, rm(d.a)),
        F2F => Form::Read(scalar(from) | MERGES | WAITS | 0x5a, rm(d.a)),
        I2F => Form::Read(scalar(d.ty) | wide(from) | MERGES | WAITS | 0x2a, rm(d.a)),
        F2I => Form::Read(
            scalar(from) | wide(d.ty) | 0x2c | (d.x & ROUNDING != 0) as i64,
            rm(d.a),
        ),
        ROUND => {
            let opcode = VECTOR | MERGES | WAITS | P66 | E3A | (0x0a + (d.ty == F64) as i64);
            Form::Read(
                opcode | WITH_BYTE | (ROUNDING_ON_X64[d.x as usize] as i64) << 24,
                rm(d.a),
            )
        }
        CLZ => Form::Read(PF3 | E0F | wide(from) | 0xbd, rm(d.a)),
        CTZ if f.features & BMI != 0 => Form::Read(PF3 | E0F | wide(from) | 0xbc, rm(d.a)),
        // Of zero they leave what has been in the result.
        HIGHEST_BIT | CTZ => {
            let opcode = if d.op == CTZ { PF3 | 0xbc } else { 0xbd };
            let keeps = (from == I32 && !s.is_zeroed(d.a)) as i64 * MAY_KEEP_UPPER_HALF;
            Form::Read(
                E0F | wide(from) | WAITS | keeps | opcode,
                Last::Register(d.a),
            )
        }
        POPCNT => Form::Read(PF3 | E0F | wide(from) | WAITS | 0xb8, rm(d.a)),
        EXT => Form::Read(opcode_of_load(d.x), Last::Register(d.a)),
        SEXT => match *f.at(d.a) {
            load if is_fused_load(s, d.a) && load.x < I32 => {
                Form::Read(opcode_of_load(load.x) | WIDE, Last::Memory(d.a))
            }
            it if it.op == EXT && f.uses[d.a] == 1 => {
                Form::Read(opcode_of_load(it.x) | WIDE, Last::Register(it.a))
            }
            _ => Form::Read(WIDE | 0x63, rm(d.a)),
        },
        ZEXT if s.is_zeroed(d.a) => Form::SameAs(d.a),
        ZEXT => Form::Read(0x8b, Last::Register(d.a)),
        TRUNC => Form::SameAs(d.a),
        BITCAST if d.ty > I64 && from > I64 && d.ty <= from => Form::SameAs(d.a),
        BITCAST if from <= I64 => Form::Read(VECTOR | P66 | E0F | wide(from) | 0x6e, rm(d.a)),
        CMP => Form::SetIf(test_of_value(s, v, b)),
        SELECT => Form::Choose(test_of(s, d.a, b), d.b, d.c),
        _ => Form::Other,
    }
}
fn test_of_value(s: &S<'_>, v: V, b: B) -> Test {
    match s.f.at(v).floats() {
        true => test_of(s, v, b),
        false => test_of_floats(s, s.f.at(v), b),
    }
}
fn halves(s: &S<'_>, d: &Inst) -> (Option<(V, i64)>, Option<(V, i64)>) {
    let (x, y) = if s.f.at(d.a).op == SHL {
        (d.a, d.b)
    } else {
        (d.b, d.a)
    };
    let only = |v: V, op: u8| s.f.as_op(v, op).filter(|_| s.f.uses[v] == 1 && d.ty == I64);
    (only(x, SHL), only(y, SHR))
}
fn alu(s: &S<'_>, d: &Inst, b: B) -> Form {
    let is_swapped = d.op != SUB && is_fused_load(s, d.a) && s.f.at(d.b).op != CONST;
    let (x, y) = if is_swapped { (d.b, d.a) } else { (d.a, d.b) };
    Form::Alu(code_of_alu(d.op), x, last(s, y, b))
}
/// What is done to the place where it is stored again, and the other operand.
fn change_in_place(s: &S<'_>, store: &Inst) -> Option<(Inst, V)> {
    let d = *s.f.at(store.b);
    let other = || if is_fused_load(s, d.a) { d.b } else { d.a };
    (s.is_fused(store.b) && d.floats()).then(|| (d, other()))
}

fn needs_place(place: Place, out: &mut Vec<V>) {
    out.extend([place.base, place.index].into_iter().filter(|&it| it != 0));
}
fn needs_last(s: &S<'_>, last: Last, b: B, out: &mut Vec<V>) {
    match last {
        Last::Register(v) => out.push(v),
        Last::Memory(v) if s.f.at(v).op == LOAD => needs_place(place_of(s, s.f.at(v).a, b), out),
        _ => {}
    }
}
fn needs_test(s: &S<'_>, test: Test, b: B, out: &mut Vec<V>) {
    needs_last(s, test.first, b, out);
    needs_last(s, test.last, b, out);
}

/// An instruction that is being put together.
struct Draft {
    d: MInst,
    operands: Vec<Operand>,
    place: Option<Place>,
}

impl Draft {
    fn new(op: u8, ty: u8, x: u8, imm: i64) -> Draft {
        Draft {
            d: MInst::new(op, ty, x, imm),
            operands: Vec::with_capacity(6),
            place: None,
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
        let apart = (self.d.op == SHIFT) as u8 * APART;
        let it = fixed(s.register(v), USE | apart, register, s.f.ty(v));
        self.with(it)
    }
    fn at(mut self, place: Place) -> Draft {
        self.place = Some(place);
        self
    }
    fn at_address(self, s: &S<'_>, address: V) -> Draft {
        self.at(place_of(s, address, s.at))
    }
    fn last(mut self, s: &mut S<'_>, last: Last, how: u8) -> Draft {
        match last {
            Last::Register(v) => return self.reads(s, v, how),
            Last::Number(c) => (self.d.form, self.d.imm) = (self.d.form | IS_NUMBER, c),
            Last::Memory(v) => {
                self.d.form |= IS_MEMORY;
                self.place = Some(memory_of(s, v));
            }
        }
        self
    }
    fn test(mut self, s: &mut S<'_>, test: Test) -> Draft {
        (self.d.x, self.d.cc, self.d.of) = (self.d.x | test.kind, test.cc, test.of);
        let (has_no_memory, count) = (matches!(test.first, Last::Register(_)), self.operands.len());
        let may_lie_in_memory = match test.kind {
            COMPARE | TEST => !matches!(test.last, Last::Memory(_)),
            _ => false,
        };
        self = match test.first {
            Last::Memory(v) => {
                self.d.form |= FIRST_IS_MEMORY;
                self.at(memory_of(s, v))
            }
            first => self.last(s, first, may_lie_in_memory as u8 * OR_MEMORY),
        };
        let how = (has_no_memory && test.kind != TEST_BIT && test.of != F80) as u8 * OR_MEMORY;
        self = self.last(s, test.last, how);
        self.operands[count..]
            .iter_mut()
            .for_each(|it| it.fixed = 1);
        self
    }
    fn add(self, s: &mut S<'_>) -> u32 {
        self.add_with(s, 0)
    }
    /// `how` goes for the registers of the address.
    fn add_with(mut self, s: &mut S<'_>, how: u8) -> u32 {
        if let Some(place) = self.place {
            self.d.m = place.m;
            for (v, number) in [
                (place.base, &mut self.d.m.base),
                (place.index, &mut self.d.m.index),
            ] {
                if v != 0 {
                    *number = self.operands.len() as u8;
                    self.operands.push(operand(s.register(v), USE | how, I64));
                }
            }
        }
        s.add(self.d, &self.operands)
    }
}

fn literal(s: &mut S<'_>, bytes: &[u8]) -> Place {
    Place {
        m: s.code.literal(bytes),
        base: 0,
        index: 0,
    }
}
fn memory_of(s: &mut S<'_>, v: V) -> Place {
    let d = *s.f.at(v);
    match d.op {
        LOAD => place_of(s, d.a, s.at),
        FCONST if d.ty == F80 && type_in_memory(&d) == F32 => {
            literal(s, &(f64::from_bits(d.imm() as u64) as f32).to_le_bytes())
        }
        FCONST => literal(s, &d.imm().to_le_bytes()[..if d.ty == F32 { 4 } else { 8 }]),
        _ => {
            let words = s.f.extra.slice(d.b, d.b + d.c).iter();
            let bytes: Vec<u8> = words.flat_map(|it| it.to_le_bytes()).collect();
            literal(s, &bytes)
        }
    }
}
/// Of a load, or of a constant for the x87.
fn type_in_memory(d: &Inst) -> u8 {
    let number = f64::from_bits(d.imm() as u64);
    match d.op {
        FCONST if number as f32 as f64 == number => F32,
        FCONST => F64,
        _ => d.x,
    }
}
fn has_vex_in(s: &S<'_>, b: B) -> bool {
    s.f.features & AVX != 0 || s.f.block(b).has_avx2
}
fn is_windows(s: &S<'_>) -> bool {
    s.f.target.follows_microsoft()
}
fn register_of_place(s: &S<'_>, place: u32) -> u8 {
    match (place < A_FPR, is_windows(s)) {
        (false, _) => XMM0 + place as u8,
        (_, true) => [RCX, RDX, 8, 9][place as usize],
        _ => [RDI, RSI, RDX, RCX, 8, 9][place as usize],
    }
}
fn registers_of_results(types: impl Iterator<Item = u8>) -> impl Iterator<Item = u8> {
    types.scan([RAX, XMM0, ST0], |next, ty| {
        let it = &mut next[(ty > I64) as usize + (ty == F80) as usize];
        Some(core::mem::replace(
            it,
            if *it == RAX { RDX } else { *it + 1 },
        ))
    })
}
fn clears_upper_halves(s: &S<'_>, mut values: impl Iterator<Item = V>) -> u8 {
    (has_vex_in(s, s.at) && !values.any(|it| s.f.ty(it) > V128)) as u8 * CLEARS_UPPER_HALVES
}

fn multiply_by(s: &mut S<'_>, v: V, d: &Inst, c: i64) {
    let ty = d.ty;
    let lea = |s: &mut S<'_>, to: R, base: R, index: R, shift: u8| {
        let mut d = MInst::new(LEA, ty, 0, 0);
        d.m = Address {
            base: 1,
            index: 2,
            shift,
            ..Address::at(AT_REGISTERS, 0, 0)
        };
        s.add(
            d,
            &[
                operand(to, DEF, ty),
                operand(base, USE, I64),
                operand(index, USE, I64),
            ],
        );
    };
    let shift_of = |c: i64| {
        [3, 5, 9]
            .iter()
            .position(|&it| it == c)
            .map(|it| it as u8 + 1)
    };
    let two = |s: &mut S<'_>, op: u8, x: u8, to: R, a: R, b: Result<R, i64>| {
        let draft = Draft::new(op, ty, x, 0).with(operand(to, DEF | TIED, ty));
        let draft = draft.with(operand(a, USE, ty));
        match b {
            Ok(b) => draft.with(operand(b, USE, ty)).add(s),
            Err(c) => draft.last(s, Last::Number(c), 0).add(s),
        };
    };
    let odd = c >> c.trailing_zeros();
    let factors = [3, 5, 9]
        .into_iter()
        .find(|it| c % it == 0 && shift_of(c / it).is_some());
    let above = [2, 4, 8]
        .into_iter()
        .find(|it| (c - 1) % it == 0 && shift_of((c - 1) / it).is_some());
    let is_simple = shift_of(odd).is_some() || factors.is_some() || above.is_some();
    let is_next_to_power = c > 0 && ((c - 1) & (c - 2) == 0 || c & (c + 1) == 0);
    if is_fused_load(s, d.a) || !(is_simple || is_next_to_power) {
        let draft = Draft::new(MULTIPLY_BY, ty, 0, c);
        let last = register_or_memory(s, d.a, s.at);
        let r = s.code.new_register(ty);
        draft
            .with(operand(r, DEF, ty))
            .last(s, last, OR_MEMORY)
            .add(s);
        return s.bind(v, r);
    }
    let (a, r, between) = (s.register(d.a), s.result(v), s.code.new_register(ty));
    if let Some(shift) = shift_of(c) {
        lea(s, r, a, a, shift);
    } else if let Some(shift) = shift_of(odd) {
        lea(s, between, a, a, shift);
        two(s, SHIFT, 4, r, between, Err(c.trailing_zeros() as i64));
    } else if let Some(factor) = factors {
        lea(s, between, a, a, shift_of(factor).expect("is one"));
        lea(
            s,
            r,
            between,
            between,
            shift_of(c / factor).expect("is one"),
        );
    } else if let Some(scale) = above {
        lea(s, between, a, a, shift_of((c - 1) / scale).expect("is one"));
        lea(s, r, a, between, scale.trailing_zeros() as u8);
    } else {
        let is_below = c & (c + 1) == 0;
        let power = if is_below { c + 1 } else { c - 1 };
        two(s, SHIFT, 4, between, a, Err(power.trailing_zeros() as i64));
        two(s, ALU, if is_below { 5 } else { 0 }, r, between, Ok(a));
    }
}

fn divide(s: &mut S<'_>, v: V, d: &Inst) {
    let f = s.f;
    let twin = Inst {
        op: if d.op <= UDIV { d.op + 2 } else { d.op - 2 },
        ..*d
    };
    let twin = match d.floats() {
        true => f.interned(&twin).filter(|&it| f.uses[it] != 0),
        false => {
            let behind = f.block(s.at).insts.iter().skip_while(|&&it| it != v);
            behind.copied().find(|&it| *f.at(it) == twin)
        }
    };
    let is_signed = matches!(d.op, DIV | MOD);
    let mut draft = Draft::new(DIVIDE, d.ty, if is_signed { 7 } else { 6 }, 0);
    let (a, last) = (s.register(d.a), register_or_memory(s, d.b, s.at));
    for (is_meant, register) in [(d.op <= UDIV, RAX), (d.op > UDIV, RDX)] {
        let r = s.code.new_register(d.ty);
        draft = draft.with(fixed(r, DEF, register, d.ty));
        if let Some(it) = if is_meant { Some(v) } else { twin } {
            s.bind(it, r);
        }
    }
    draft.d.form |= (d.ty == I64 && s.often[s.at as usize] > 0.05) as u8 * TRIES_32_BITS;
    let at = draft
        .with(fixed(a, USE, RAX, d.ty))
        .last(s, last, OR_MEMORY)
        .add(s);
    s.code.clobbers.push((at, [one(RDX), 0]));
}

fn call(s: &mut S<'_>, v: V, d: &Inst) {
    let f = s.f;
    let is_tail = d.fl & TAIL != 0;
    let mut draft = Draft::new(if is_tail { LEAVE_BY_CALL } else { CALL_TO }, VOID, 0, 0);
    if is_tail {
        draft.d.m = s.note_tail_call(d);
    }
    s.is_supported &= is_tail || d.x & CALL_TAIL == 0;
    let mut halves = Vec::new();
    if d.x & CALL_MULTI != 0 {
        let types = crate::abi::parts_of_result(f.extra[d.b + 3] as u8).map(|it| it.1);
        let registers: Vec<u8> = registers_of_results(types).collect();
        let (are_joined, parts) = (
            is_windows(s) && registers.len() == 2,
            s.parts_of(v).collect::<Vec<V>>(),
        );
        // It has to be known that they are occupied.
        for (&register, i) in registers.iter().zip(0..).filter(|it| *it.0 >= ST0) {
            if !parts.iter().any(|&it| f.at(it).b == i) {
                draft = draft.with(fixed(s.code.new_register(F80), DEF, register, F80));
            }
        }
        for part in parts {
            let r = s.result(part);
            match are_joined {
                true => halves.push((r, f.at(part).b)),
                false => {
                    draft = draft.with(fixed(r, DEF, registers[f.at(part).b as usize], f.ty(part)))
                }
            }
        }
    } else if d.ty != VOID && !is_tail {
        let register = registers_of_results([d.ty].into_iter())
            .next()
            .expect("is one");
        draft = draft.with(fixed(s.result(v), DEF, register, d.ty));
    }
    let joined = if halves.is_empty() {
        0
    } else {
        s.code.new_register(V128)
    };
    if joined != 0 {
        draft = draft.with(fixed(joined, DEF, XMM0, V128));
    }
    if d.x & CALL_DIRECT != 0 {
        draft.d.imm = d.a as i64;
        draft.d.form |= IS_NUMBER | ((d.x & THROUGH_WORD != 0) as u8 * THROUGH_WORD_WITH_CODE);
    } else if is_tail {
        draft = draft.reads_in(s, d.a, R11);
    } else {
        draft.d.x = draft.operands.len() as u8;
        let callee = register_or_memory(s, d.a, s.at);
        draft = draft.last(s, callee, OR_MEMORY);
    }
    for &[value, place, _] in f.arguments(v) {
        draft = draft.reads_in(s, value, register_of_place(s, place));
    }
    if d.x & CALL_VARARG != 0 && !is_windows(s) {
        let r = s.code.new_register(I32);
        let at = Draft::new(NUMBER, I32, 0, f.extra[d.b + 1] as i64)
            .with(operand(r, DEF, I32))
            .add(s);
        s.code.can_be_remade(r, at, false);
        draft = draft.with(fixed(r, USE, RAX, I32));
    }
    draft.d.form |= clears_upper_halves(s, f.arguments(v).iter().map(|it| it[0]));
    let at = draft.add(s);
    if !is_tail {
        let registers = [0xffff_ffff | ALL_ON_X87, machine(f).saved];
        s.note_call(at, d.x & CALL_TWICE != 0, f.extra[d.b], registers);
    }
    for (r, half) in halves {
        let draft = Draft::new(TO_GENERAL, I64, half as u8, 0).with(operand(r, DEF, I64));
        draft.with(operand(joined, USE, V128)).add(s);
    }
}

fn atomic(s: &mut S<'_>, v: V, d: &Inst) {
    let (op, is_used) = (d.c as u8, s.f.uses[v] != 0);
    if d.op == CMPXCHG {
        let r = s.code.new_register(d.ty);
        let draft = Draft::new(COMPARE_EXCHANGE, d.x, 0, 0).with(fixed(r, DEF, RAX, d.ty));
        draft
            .reads_in(s, d.b, RAX)
            .reads(s, d.c, 0)
            .at_address(s, d.a)
            .add(s);
        s.bind(v, r);
    } else if !is_used && op != NOP {
        let mut draft = Draft::new(CHANGE, d.x, code_of_alu(op), 0);
        draft.d.cc = 1;
        let last = last(s, d.b, s.at);
        draft.last(s, last, 0).at_address(s, d.a).add(s);
    } else if matches!(op, NOP | ADD | SUB) {
        let r = s.code.new_register(d.ty);
        let draft = Draft::new(ATOMICALLY, d.x, op, 0).with(operand(r, DEF | TIED, d.ty));
        draft.reads(s, d.b, 0).at_address(s, d.a).add_with(s, APART);
        s.bind(v, r);
    } else {
        let (r, new) = (s.code.new_register(d.ty), s.code.new_register(d.ty));
        let draft = Draft::new(LOOP_TO_CHANGE, d.x, code_of_alu(op), 0);
        let draft = draft
            .with(fixed(r, DEF, RAX, d.ty))
            .with(operand(new, DEF | APART, d.ty));
        let at = draft
            .reads(s, d.b, APART)
            .at_address(s, d.a)
            .add_with(s, APART);
        s.code.clobbers.push((at, [one(RAX), 0]));
        s.bind(v, r);
    }
}

/// Each result and operand has four `words`: its kind, its type and the numbers of its registers, and then a number or the rest of an address.
fn pattern(s: &mut S<'_>, v: V, d: &Inst) {
    let (f, patterns) = (s.f, s.world.patterns_with(d.a));
    let it = patterns.at(d.a);
    let has_vex = has_vex_in(s, s.at);
    let (mut operands, mut words, mut near) = (Vec::new(), Vec::new(), Address::NONE);
    let values: Vec<R> = f
        .extra
        .slice(d.b, d.b + d.c)
        .iter()
        .zip(it.results..)
        .map(|(&value, i)| {
            let how = patterns.how(it, i);
            let is_register = !is_number_in_pattern(s, how, value) && how & H_MEMORY == 0;
            let is_read = how & H_OR_MEMORY != 0
                && register_or_memory(s, value, s.at) != Last::Register(value);
            if is_register && !is_read {
                s.register(value)
            } else {
                0
            }
        })
        .collect();
    let parts: Vec<V> = s.parts_of(v).collect();
    let continues = |i: u32| {
        let how = if i < d.c {
            patterns.how(it, it.results + i)
        } else {
            0
        };
        how & H_CONTINUES != 0 && !(how & H_UNLESS_VEX != 0 && has_vex)
    };
    let any_continues = continues(0);
    let mut results = Vec::new();
    for i in 0..it.results {
        let (how, ty) = (patterns.how(it, i), f.extra[d.b + d.c + i] as u8);
        let r = s.code.new_register(ty);
        results.push(
            if it.results == 1 {
                Some(v)
            } else {
                parts.iter().copied().find(|&p| f.at(p).b == i)
            }
            .map(|p| (p, r)),
        );
        words.extend([
            u32::from_le_bytes([B_REGISTER, ty, operands.len() as u8, 0]),
            0,
            0,
            0,
        ]);
        if how & H_ANY != H_ANY {
            operands.push(fixed(r, DEF, how as u8, ty));
        } else if continues(i) {
            let commutes = it.effects & P_COMMUTES != 0 && values.get(1).is_some_and(|&it| it != 0);
            operands.push(operand(r, DEF | TIED | (commutes as u8 * COMMUTES), ty));
            // With several results the copies are not to get in each other's way.
            let mut first = values[i as usize];
            if it.results > 1 {
                first = s.code.new_register(ty);
                let both = [
                    operand(first, DEF, ty),
                    operand(values[i as usize], USE | OR_MEMORY, ty),
                ];
                s.add(MInst::new(COPIES, VOID, 0, 0), &both);
                operands.last_mut().expect("has been added").r = first;
                results[i as usize] = results[i as usize].map(|it| (it.0, first));
                operands.last_mut().expect("has been added").how = DEF;
            }
            operands.push(operand(first, USE, f.ty(f.extra[d.b + i])));
        } else {
            operands.push(operand(r, DEF | ((how & H_APART != 0) as u8 * APART), ty));
        }
    }
    let mut may_take_memory = true;
    for i in 0..d.c {
        let (how, value) = (patterns.how(it, it.results + i), f.extra[d.b + i]);
        let (ty, number) = (f.ty(value), operands.len() as u8);
        let commutes = i == 1 && operands.first().is_some_and(|it| it.how & COMMUTES != 0);
        let apart = (how & H_APART != 0 || (any_continues && !commutes)) as u8 * APART;
        if continues(i) {
            words.extend_from_within(i as usize * 4..i as usize * 4 + 4);
            let last = words.len() - 4;
            words[last] = words[last] & !0xff00 | (ty as u32) << 8;
        } else if is_number_in_pattern(s, how, value) {
            words.extend([
                u32::from_le_bytes([B_NUMBER, ty, 0, 0]),
                f.at(value).b,
                f.at(value).c,
                0,
            ]);
        } else if values[i as usize] == 0 {
            let place = if how & H_MEMORY != 0 {
                place_of(s, value, s.at)
            } else {
                memory_of(s, value)
            };
            may_take_memory = false;
            if place.m.at >= AT_SYMBOL {
                s.is_supported &= near == Address::NONE;
                near = place.m;
                words.extend([u32::from_le_bytes([B_NEAR, ty, 0, 0]), 0, 0, 0]);
                continue;
            }
            let mut numbers = [NO_OPERAND; 2];
            for (v, number) in [place.base, place.index].into_iter().zip(&mut numbers) {
                if v != 0 {
                    *number = operands.len() as u8;
                    operands.push(operand(s.register(v), USE | apart, I64));
                }
            }
            let head = u32::from_le_bytes([B_MEMORY, ty, numbers[0], numbers[1]]);
            let kind = place.m.at as u32 | (place.m.shift as u32) << 8;
            words.extend([head, place.m.offset as u32, place.m.symbol, kind]);
            (s.code.slots_of_patterns).extend((place.m.at == AT_SLOT).then_some(place.m.symbol));
        } else {
            s.is_supported &= how & (H_NUMBER | H_OR_REGISTER) != H_NUMBER;
            words.extend([u32::from_le_bytes([B_REGISTER, ty, number, 0]), 0, 0, 0]);
            let r = values[i as usize];
            operands.push(if how & H_ANY != H_ANY {
                fixed(r, USE | apart, how as u8, ty)
            } else {
                let is_aligned = has_vex || ty <= V128;
                let or_memory =
                    how & H_OR_MEMORY != 0 && may_take_memory && is_aligned && !commutes;
                may_take_memory &= !or_memory;
                operand(r, USE | apart | (or_memory as u8 * OR_MEMORY), ty)
            });
        }
    }
    let mut inst = MInst::new(
        PATTERN,
        d.ty,
        NO_OPERAND,
        d.a as i64 | (s.code.words.len() as i64) << 32,
    );
    if it.effects & P_TAKES_INTEGER != 0 {
        inst.x = operands.len() as u8;
        operands.push(operand(s.code.new_register(I64), DEF | APART, I64));
    }
    s.is_supported &= operands.len() < NO_OPERAND as usize;
    inst.m = near;
    s.code.has_assembly |= it.effects & P_IS_STATEMENT != 0;
    s.code.words.extend(words);
    let early = (0..it.results)
        .filter(|&i| patterns.how(it, i) & H_ANY != H_ANY && patterns.how(it, i) & H_APART != 0);
    let early = early.fold(0, |all, i| all | one(patterns.how(it, i) as u8));
    inst.form = !d.floats() as u8 * MAY_USE_X87;
    let clobbered = patterns.clobbered(it) | (!d.floats() as u64 * ALL_ON_X87);
    let at = s.add(inst, &operands);
    if clobbered | early != 0 {
        s.code.clobbers.push((at, [clobbered | early, clobbered]));
    }
    results
        .into_iter()
        .flatten()
        .for_each(|(v, r)| s.bind(v, r));
}

fn floats(s: &mut S<'_>, v: V, d: &Inst) {
    let (ty, has_vex) = (d.ty, has_vex_in(s, s.at));
    let (opcode, commutes) = match d.op {
        ADD => (scalar(ty) | 0x58, true),
        MUL => (scalar(ty) | 0x59, true),
        SUB => (scalar(ty) | 0x5c, false),
        DIV => (scalar(ty) | 0x5e, false),
        FMIN => (scalar(ty) | 0x5d, false),
        FMAX => (scalar(ty) | 0x5f, false),
        NEG => (VECTOR | E0F | 0x57, false),
        _ => (VECTOR | E0F | 0x54, false),
    };
    let r = s.code.new_register(ty);
    let draft = Draft::new(FLOAT, ty, 0, opcode | MERGES);
    if matches!(d.op, NEG | FABS) {
        let sign = if ty == F32 {
            0x8000_0000_8000_0000u64
        } else {
            1 << 63
        };
        let mask = if d.op == NEG { sign } else { !sign }.to_le_bytes();
        let mut draft = draft
            .with(operand(r, DEF | (!has_vex as u8 * TIED), ty))
            .reads(s, d.a, 0);
        draft.d.form = IS_MEMORY;
        draft.at(literal(s, &[mask, mask].concat())).add(s);
        return s.bind(v, r);
    }
    let (x, y) = if commutes && is_fused_load(s, d.a) {
        (d.b, d.a)
    } else {
        (d.a, d.b)
    };
    let last = register_or_memory(s, y, s.at);
    let how = match (has_vex, commutes && last == Last::Register(y)) {
        (true, _) => [DEF, 0, OR_MEMORY],
        (_, true) => [DEF | TIED | COMMUTES, OR_MEMORY, OR_MEMORY],
        _ => [DEF | TIED, OR_MEMORY, OR_MEMORY | APART],
    };
    draft
        .with(operand(r, how[0], ty))
        .reads(s, x, how[1])
        .last(s, last, how[2])
        .add(s);
    s.bind(v, r);
}

fn last_for_x87(s: &S<'_>, v: V) -> Last {
    match is_fused_load(s, v) || s.f.at(v).op == FCONST {
        true => Last::Memory(v),
        false => Last::Register(v),
    }
}
/// It is converted on the way.
fn stored_by_x87(s: &S<'_>, store: &Inst) -> Option<V> {
    let d = s.f.at(store.b);
    let converts = matches!(d.op, F2F | F2I) && d.floats() && s.f.ty(d.a) == F80;
    match converts && s.f.uses[store.b] == 1 && store.x == d.ty {
        true => Some(d.a),
        false => (d.ty == F80).then_some(store.b),
    }
}
fn x87(s: &mut S<'_>, v: V, d: &Inst) {
    let (f, r) = (s.f, s.code.new_register(d.ty));
    let go_between = Place {
        m: Address::at(AT_SLOT, f.go_between, 0),
        base: 0,
        index: 0,
    };
    let reads = |s: &mut S<'_>, mut draft: Draft, last: Last| {
        draft.d.of = match last {
            Last::Memory(v) => type_in_memory(f.at(v)),
            _ => F80,
        };
        draft.last(s, last, OR_MEMORY)
    };
    match d.op {
        FCONST | LOAD => {
            let draft = Draft::new(TO_X87, F80, 0, 0).with(operand(r, DEF, F80));
            let at = match f.number_in(v).map(f64::to_bits) {
                Some(0) => Draft {
                    d: MInst::new(TO_X87, F80, 0xee, 0),
                    ..draft
                }
                .add(s),
                Some(0x3ff0_0000_0000_0000) => Draft {
                    d: MInst::new(TO_X87, F80, 0xe8, 0),
                    ..draft
                }
                .add(s),
                _ => reads(s, draft, Last::Memory(v)).add(s),
            };
            if d.floats() && s.code.insts[at as usize].count == 1 {
                s.code.can_be_remade(r, at, true);
            }
        }
        PARAM => {
            let mut draft = Draft::new(TO_X87, F80, 0, 0).with(operand(r, DEF, F80));
            (draft.d.form, draft.d.of) = (IS_MEMORY, F80);
            let m = Address::at(AT_FRAME, 0, 16 + (d.a & A_OFFSET) as i32);
            let at = draft
                .at(Place {
                    m,
                    base: 0,
                    index: 0,
                })
                .add(s);
            s.code.can_be_remade(r, at, true);
        }
        ADD..=DIV => {
            let is_swapped = matches!(d.op, ADD | MUL) && is_fused_load(s, d.a);
            let (x, y) = if is_swapped { (d.b, d.a) } else { (d.a, d.b) };
            let code = [0, 4, 1, 6][(d.op - ADD) as usize];
            let last = last_for_x87(s, y);
            let commutes = (last == Last::Register(y)) as u8 * COMMUTES;
            let draft =
                Draft::new(TWO_ON_X87, F80, code, 0).with(operand(r, DEF | TIED | commutes, F80));
            let draft = draft.reads(s, x, OR_MEMORY);
            reads(s, draft, last).add(s);
        }
        NEG | FABS | SQRT => {
            let code = [0xe0, 0, 0xe1, 0xfa][(d.op - NEG) as usize];
            let draft = Draft::new(ONE_ON_X87, F80, code, 0).with(operand(r, DEF | TIED, F80));
            draft.reads(s, d.a, OR_MEMORY).add(s);
        }
        _ if d.ty != F80 => {
            let draft =
                Draft::new(FROM_X87, d.ty, (d.op == BITCAST) as u8, 0).with(operand(r, DEF, d.ty));
            draft.reads(s, d.a, OR_MEMORY).at(go_between).add(s);
        }
        _ => {
            let mut draft = Draft::new(TO_X87, F80, 0, 0).with(operand(r, DEF, F80));
            draft.d.of = if d.op == BITCAST { F80 } else { f.ty(d.a) };
            match register_or_memory(s, d.a, s.at) {
                Last::Register(a) => draft.reads(s, a, OR_MEMORY).at(go_between).add(s),
                last => draft.last(s, last, 0).add(s),
            };
        }
    }
    s.bind(v, r);
}

fn other(s: &mut S<'_>, v: V, d: &Inst) {
    let (f, ty) = (s.f, d.ty);
    let tied = |s: &mut S<'_>, draft: Draft, how: u8| {
        let r = s.code.new_register(ty);
        let draft = draft
            .with(operand(r, DEF | TIED | how, ty))
            .reads(s, d.a, OR_MEMORY);
        (r, draft)
    };
    match d.op {
        FCONST | LOAD | PARAM | ADD..=BITCAST if ty == F80 => x87(s, v, d),
        F2I..=BITCAST if f.ty(d.a) == F80 => x87(s, v, d),
        STORE if let Some(value) = stored_by_x87(s, d) => {
            let mut draft = Draft::new(FROM_X87, d.x, 0, 0).reads(s, value, OR_MEMORY);
            draft.d.form = IS_MEMORY;
            draft.at_address(s, d.a).add(s);
        }
        CONST | FCONST | VCONST | GADDR | SLOT | OUT | TABLE | FRAMEADDR | LABELADDR => {
            let r = s.result(v);
            let at_place = |m: Address| Place {
                m,
                base: 0,
                index: 0,
            };
            let draft = match d.op {
                CONST => Draft::new(NUMBER, ty, 0, d.imm()),
                FCONST | VCONST if is_literal(s, v) => {
                    Draft::new(READ, ty, 0, opcode_of_load(ty)).last(s, Last::Memory(v), 0)
                }
                FCONST => Draft::new(SAME_BITS, ty, d.b as u8, 0),
                LABELADDR => Draft::new(LEA, ty, 0, 0).at(at_place(Address::at(AT_LABEL, d.a, 0))),
                TABLE => {
                    let m = Address::at(AT_TABLE, s.number_of_table(d.a), 0);
                    Draft::new(LEA, ty, 0, 0).at(at_place(m))
                }
                GADDR if d.x & THROUGH_WORD != 0 => {
                    let mut draft = Draft::new(READ, ty, 0, opcode_of_load(I64));
                    draft.d.form = IS_MEMORY;
                    draft.at(at_place(Address::at(AT_WORD_WITH_ADDRESS, d.a, 0)))
                }
                _ => {
                    let m = without_registers(s, v, 0);
                    s.is_supported &= m.is_some();
                    Draft::new(LEA, ty, 0, 0).at(at_place(m.unwrap_or(Address::NONE)))
                }
            };
            let is_read = draft.d.op == READ;
            let at = draft.with(operand(r, DEF, ty)).add(s);
            s.code.can_be_remade(r, at, is_read);
        }
        PARAM => {
            let r = s.result(v);
            let mut draft = Draft::new(READ, ty, 0, opcode_of_load(d.x));
            draft.d.form = IS_MEMORY;
            let m = Address::at(AT_FRAME, 0, 16 + (d.a & A_OFFSET) as i32);
            let at = draft
                .with(operand(r, DEF, ty))
                .at(Place {
                    m,
                    base: 0,
                    index: 0,
                })
                .add(s);
            s.code.can_be_remade(r, at, d.x == ty && ty <= F64);
        }
        LOAD => {
            let r = s.code.new_register(ty);
            let draft = Draft::new(READ, ty, 0, opcode_of_load(d.x)).with(operand(r, DEF, ty));
            let at = draft.last(s, Last::Memory(v), 0).add(s);
            if d.floats() && s.code.insts[at as usize].count == 1 {
                s.code
                    .can_be_remade(r, at, d.x == ty && (ty <= F64 || d.fl & IS_ALIGNED != 0));
            }
            s.bind(v, r);
        }
        STORE => match change_in_place(s, d) {
            Some((change, other)) => {
                let draft = match change.op {
                    NEG | NOT => Draft::new(CHANGE, d.x, 8 + 2 + (change.op == NEG) as u8, 0),
                    SHL..=ROR => Draft::new(
                        CHANGE,
                        d.x,
                        16 + code_of_shift(change.op),
                        f.at(other).imm(),
                    ),
                    op => {
                        let last = last(s, other, s.at);
                        Draft::new(CHANGE, d.x, code_of_alu(op), 0).last(s, last, 0)
                    }
                };
                draft.at_address(s, d.a).add(s);
            }
            None => {
                let value = stored(s, d);
                Draft::new(WRITE, d.x, 0, 0)
                    .last(s, value, 0)
                    .at_address(s, d.a)
                    .add(s);
            }
        },
        ADD | SUB | MUL | DIV | NEG | FABS | FMIN | FMAX if ty > I64 => floats(s, v, d),
        MUL if let Some(high) = [UMULHI, MULHI].into_iter().find_map(|op| {
            f.interned(&Inst { op, fl: 0, ..*d })
                .filter(|&it| s.is_due(it))
        }) =>
        {
            other(s, high, f.at(high));
        }
        MUL => match small(s, d.b) {
            Some(c) => multiply_by(s, v, d, c),
            None => {
                let (x, y) = if is_fused_load(s, d.a) {
                    (d.b, d.a)
                } else {
                    (d.a, d.b)
                };
                let (r, last) = (s.code.new_register(ty), register_or_memory(s, y, s.at));
                let commutes = (last == Last::Register(y)) as u8 * COMMUTES;
                let draft =
                    Draft::new(MULTIPLY, ty, 0, 0).with(operand(r, DEF | TIED | commutes, ty));
                draft.reads(s, x, OR_MEMORY).last(s, last, OR_MEMORY).add(s);
                s.bind(v, r);
            }
        },
        MULHI | UMULHI => {
            let low = [0, EXACT].map(|fl| f.interned(&Inst { op: MUL, fl, ..*d }));
            let r = [s.code.new_register(ty), s.code.new_register(ty)];
            let draft = Draft::new(MULTIPLY_WIDE, ty, if d.op == MULHI { 5 } else { 4 }, 0);
            let draft = draft
                .with(fixed(r[0], DEF, RAX, ty))
                .with(fixed(r[1], DEF, RDX, ty));
            let (x, y) = if f.at(d.b).op == CONST {
                (d.b, d.a)
            } else {
                (d.a, d.b)
            };
            draft.reads_in(s, x, RAX).reads(s, y, OR_MEMORY).add(s);
            s.bind(v, r[1]);
            for low in low.into_iter().flatten() {
                s.bind(low, r[0]);
            }
        }
        DIV..=UMOD => divide(s, v, d),
        SHL..=ROR => {
            let (r, draft) = tied(s, Draft::new(SHIFT, ty, code_of_shift(d.op), 0), IN_PLACE);
            match f.constant(d.b) {
                Some(c) => draft.last(s, Last::Number(c), 0).add(s),
                None => draft.reads_in(s, d.b, RCX).add(s),
            };
            s.bind(v, r);
        }
        NEG | NOT => {
            let (r, draft) = tied(
                s,
                Draft::new(UNARY, ty, 2 + (d.op == NEG) as u8, 0),
                IN_PLACE,
            );
            draft.add(s);
            s.bind(v, r);
        }
        BSWAP => {
            let (r, draft) = tied(s, Draft::new(SWAP_BYTES, ty, d.x, 0), 0);
            draft.add(s);
            s.bind(v, r);
        }
        ASM => {
            let (r, draft) = tied(s, Draft::new(BARRIER, ty, 2, 0), 0);
            draft.add(s);
            s.bind(v, r);
        }
        BITCAST if ty > I64 => {
            let (r, draft) = tied(s, Draft::new(BARRIER, f.ty(d.a), 2, 0), 0);
            draft.add(s);
            s.bind(v, r);
        }
        BITCAST => {
            let r = s.code.new_register(ty);
            let draft = Draft::new(TO_GENERAL, ty, 0, 0).with(operand(r, DEF, ty));
            draft.reads(s, d.a, OR_MEMORY).add(s);
            s.bind(v, r);
        }
        CALL => call(s, v, d),
        ATOMIC | CMPXCHG => atomic(s, v, d),
        INSN => pattern(s, v, d),
        FENCE => drop(Draft::new(BARRIER, VOID, (d.x != 0) as u8, 0).add(s)),
        PREFETCH => drop(Draft::new(FETCH, VOID, 0, 0).at_address(s, d.a).add(s)),
        ALLOCA => {
            let (r, mut draft) = tied(s, Draft::new(ALLOCATE, I64, 0, 0), 0);
            if is_windows(s) {
                draft = draft.with(operand(s.code.new_register(I64), DEF | APART, I64));
            }
            draft.add(s);
            s.bind(v, r);
        }
        SPSAVE => {
            let mut draft = Draft::new(SAVE_STACK, I64, 0, 0).with(operand(s.result(v), DEF, I64));
            draft.d.m = Address::at(AT_ARGUMENTS, 0, 0);
            draft.add(s);
        }
        SPRESTORE => drop(Draft::new(RESTORE_STACK, I64, 0, 0).reads(s, d.a, 0).add(s)),
        JMP => drop(Draft::new(JUMP, VOID, 0, 0).add(s)),
        BR => {
            let test = test_of(s, d.a, s.at);
            let mut draft = Draft::new(BRANCH, VOID, 0, 0).test(s, test);
            if let (Last::Register(v), I32..) = (test.first, test.of) {
                draft.d.form |= (test.of == I64 || s.is_zeroed(v)) as u8 * TELLS_ALL;
            }
            draft.add(s);
        }
        SWITCH | IJMP => {
            let target = register_or_memory(s, d.a, s.at);
            (Draft::new(JUMP_TO, VOID, 0, 0).last(s, target, OR_MEMORY)).add(s);
        }
        RET => {
            let values = f.extra.slice(d.b, d.b + d.c);
            let mut draft = Draft::new(RETURN, VOID, (is_windows(s) && d.c == 2) as u8, 0);
            let registers = registers_of_results(values.iter().map(|&it| f.ty(it)));
            for (&value, register) in values.iter().zip(registers) {
                draft = draft.reads_in(s, value, register);
            }
            draft.d.form = clears_upper_halves(s, values.iter().copied());
            draft.add(s);
        }
        STOP => {
            Draft::new(if d.x == NEVER_RUNS { END } else { TRAP_HERE }, VOID, 0, 0).add(s);
        }
        _ => unreachable!("{}", d.op),
    }
}
fn stored(s: &S<'_>, d: &Inst) -> Last {
    let value = s.f.at(d.b);
    match value.op {
        FCONST if d.x == F32 => Last::Number(value.b as i32 as i64),
        FCONST if d.x == F64 && value.imm() == 0 => Last::Number(0),
        _ => small(s, d.b).map_or(Last::Register(d.b), Last::Number),
    }
}

/// Whether the instruction for `user` can read the value from memory.
fn can_read(s: &S<'_>, user: V, load: V) -> bool {
    let (f, d, mt) = (s.f, *s.f.at(user), s.f.at(load).x);
    let is_whole = mt == f.ty(load);
    let other = if d.arity() != 2 {
        0
    } else if d.a == load {
        d.b
    } else {
        d.a
    };
    let number = f.constant(other);
    let has = |feature| f.features & feature != 0;
    if d.arity() == 2 && (is_fused_load(s, other) || d.a == d.b) {
        return false;
    }
    match d.op {
        ADD | MUL if mt == F80 => f.at(other).op != FCONST,
        SUB | DIV if mt == F80 => d.b == load,
        _ if mt == F80 => false,
        ADD if s.marks[user as usize] & IS_COMPUTED == 0 => false,
        ADD | SUB
            if d.ty <= I64 && (carry(s, other, 0).is_some() || scaled(s, other).is_some()) =>
        {
            false
        }
        ADD | OR | XOR | AND if d.ty <= I64 => is_whole && number.is_none(),
        ADD | MUL => is_whole,
        SUB | DIV..=UMOD | FMIN | FMAX => is_whole && d.b == load,
        SHL..=SAR => is_whole && d.a == load && number.is_none() && has(BMI2),
        SQRT | ROUND | F2F | I2F | F2I | CLZ | POPCNT => is_whole,
        CTZ => is_whole && has(BMI),
        SEXT => matches!(mt, I8 | I16 | I32),
        CMP if f.ty(load) > I64 => {
            load == if matches!(d.x & 15, C_LT | C_LE) {
                d.a
            } else {
                d.b
            }
        }
        CMP => match (small(s, other), mt) {
            (Some(c), U8) => (0..256).contains(&c),
            (Some(c), U16) => (0..128).contains(&c),
            (Some(c), I8 | I16) => c as i8 as i64 == c,
            _ => is_whole,
        },
        INSN => {
            let (patterns, operands) = (s.world.patterns_with(d.a), f.extra.slice(d.b, d.b + d.c));
            let it = patterns.at(d.a);
            let how = |i: usize| patterns.how(it, it.results + i as u32);
            let fits = has_vex_in(s, s.earliest[load as usize])
                || mt != V128
                || f.at(load).fl & IS_ALIGNED != 0;
            let takes_memory = |(i, &v): (usize, &V)| {
                how(i) & H_MEMORY != 0
                    || (how(i) & H_OR_MEMORY != 0 && (is_fused_load(s, v) || is_literal(s, v)))
            };
            let at = operands
                .iter()
                .position(|&it| it == load)
                .expect("is used there");
            let inserts_it = it.effects & MEANING == MEANS_INSERT
                && 1 << (it.effects >> SHIFT_OF_SIZE & 7) == f.bytes_of(mt);
            (is_whole || inserts_it)
                && fits
                && how(at) & H_OR_MEMORY != 0
                && !operands.iter().enumerate().any(takes_memory)
        }
        _ => false,
    }
}

/// Whether `and`, which is used once, is compared with zero right in memory.
fn can_test(s: &S<'_>, and: V, load: V) -> bool {
    let (f, mt) = (s.f, s.f.at(load).x);
    let (test, other) = (
        f.at(s.user_of[and as usize]),
        f.at(and).a + f.at(and).b - load,
    );
    let is_for_zero =
        test.op == BR || (test.op == CMP && test.x <= C_NE && f.constant(test.b) == Some(0));
    is_for_zero
        && match small(s, other) {
            Some(c) => mt >= I32 || c as u64 & !mask_of_type(mt) == 0,
            None => mt >= I32 && !matches!(f.at(other).op, CONST | SHL) && !is_fused_load(s, other),
        }
}

impl Select for X64 {
    fn needs(s: &S<'_>, v: V, b: B, out: &mut Vec<V>) {
        let (f, d) = (s.f, *s.f.at(v));
        if s.is_fused(v) {
            return;
        } else if let Some(it) = s.carried_now(v) {
            for (a, last) in operands_of_carried(s, it) {
                out.push(a);
                needs_last(s, last, b, out);
            }
            return;
        }
        match form_of(s, v, b) {
            Form::SameAs(a) => out.push(a),
            Form::Read(_, last) => needs_last(s, last, b, out),
            Form::Alu(_, a, last) | Form::Three(_, a, last) => {
                out.push(a);
                needs_last(s, last, b, out);
            }
            Form::Lea(place) => needs_place(place, out),
            Form::Carry(_, a, _, test) => {
                out.extend((a != 0).then_some(a));
                needs_test(s, test, b, out);
            }
            Form::SetIf(test) => needs_test(s, test, b, out),
            Form::Choose(test, yes, no) => {
                out.extend([yes, no]);
                needs_test(s, test, b, out);
            }
            Form::ShiftTwo(high, low, _) => out.extend([high, low]),
            Form::Other => match d.op {
                PART => {}
                LOAD | PREFETCH => needs_place(place_of(s, d.a, b), out),
                STORE => {
                    match change_in_place(s, &d) {
                        _ if let Some(value) = stored_by_x87(s, &d) => out.push(value),
                        Some((change, _)) if change.arity() == 1 => {}
                        Some((_, other)) => needs_last(s, last(s, other, b), b, out),
                        None => needs_last(s, stored(s, &d), b, out),
                    }
                    needs_place(place_of(s, d.a, b), out);
                }
                ATOMIC | CMPXCHG => {
                    let takes_number = d.op == ATOMIC && f.uses[v] == 0 && d.c as u8 != NOP;
                    match takes_number {
                        true => needs_last(s, last(s, d.b, b), b, out),
                        false => out.extend(f.operands(v).skip(1)),
                    }
                    needs_place(place_of(s, d.a, b), out);
                }
                BR => needs_test(s, test_of(s, d.a, b), b, out),
                MUL | SHL..=ROR
                    if d.ty <= I64
                        && small(s, d.b).is_some()
                        && (d.op != MUL
                            || f.interned(&Inst {
                                op: UMULHI,
                                fl: 0,
                                ..d
                            })
                            .is_none()) =>
                {
                    needs_last(s, register_or_memory(s, d.a, b), b, out);
                }
                INSN => {
                    let patterns = s.world.patterns_with(d.a);
                    let it = patterns.at(d.a);
                    for (value, i) in f.operands(v).zip(it.results..) {
                        let how = patterns.how(it, i);
                        if how & H_MEMORY != 0 {
                            needs_place(place_of(s, value, b), out);
                        } else if how & H_OR_MEMORY != 0 {
                            needs_last(s, register_or_memory(s, value, b), b, out);
                        } else if !is_number_in_pattern(s, how, value) {
                            out.push(value);
                        }
                    }
                }
                ADD..=DIV if d.ty == F80 && !is_fused_load(s, d.a) => {
                    out.push(d.a);
                    needs_last(s, last_for_x87(s, d.b), b, out);
                }
                ADD..=DIV | FMIN | FMAX if d.ty > I64 && !is_fused_load(s, d.a) => {
                    out.push(d.a);
                    needs_last(s, register_or_memory(s, d.b, b), b, out);
                }
                _ => {
                    for it in f.operands(v) {
                        let last = if is_fused_load(s, it) {
                            Last::Memory(it)
                        } else {
                            Last::Register(it)
                        };
                        needs_last(s, last, b, out);
                    }
                }
            },
        }
    }

    fn fuse(s: &mut S<'_>, b: B) {
        let f = s.f;
        let insts = &f.block(b).insts;
        let mut writes = vec![0; insts.len() + 1];
        for (i, &v) in insts.iter().enumerate() {
            let d = f.at(v);
            let is_argument = d.op == STORE && f.at(f.parts_of_address(d.a).0).op == OUT;
            writes[i + 1] = writes[i] + !(f.is_removable(v) || is_argument) as u32;
        }
        for (&v, at) in insts.iter().zip(1..writes.len()).rev() {
            let d = *f.at(v);
            if d.op != LOAD || f.uses[v] != 1 || d.fl & (VOLATILE | IN_ORDER) != 0 {
                continue;
            }
            // Up to the instruction that is not a part of this.
            let is_unchanged_until =
                |end: u32| d.fl & UNCHANGING != 0 || writes[end as usize - 1] == writes[at];
            let user = s.user_of[v as usize];
            let (it, next) = (*f.at(user), s.user_of[user as usize]);
            let is_here = |v: V| !f.at(v).floats() && f.block_of[v] == b;
            if !it.floats() {
                let is_callee =
                    it.op == CALL && it.fl & TAIL == 0 && it.x & CALL_DIRECT == 0 && it.a == v;
                let can = is_callee
                    || it.op == IJMP
                    || (it.op != PHI && it.arity() != 3 && can_read(s, user, v));
                if can && is_here(user) && is_unchanged_until(s.position[user as usize]) {
                    s.marks[v as usize] |= FUSED;
                }
                continue;
            } else if s.earliest[user as usize] != b || !s.may_be_computed_in(user, b) {
                continue;
            }
            let is_only = f.uses[user] == 1;
            let store = *f.at(next);
            if is_only
                && store.op == STORE
                && is_here(next)
                && (store.a, store.b) == (d.a, user)
                && MT_SIZE[store.x as usize] == MT_SIZE[d.x as usize]
                && store.fl & (VOLATILE | IN_ORDER) == 0
                && is_unchanged_until(s.position[next as usize])
                && it.ty <= I64
                && match it.op {
                    ADD | AND | OR | XOR => !is_fused_load(s, it.a + it.b - v),
                    SUB => it.a == v && !is_fused_load(s, it.b),
                    NEG | NOT => true,
                    SHL..=ROR => d.x >= I32 && it.a == v && f.at(it.b).op == CONST,
                    _ => false,
                }
            {
                s.marks[v as usize] |= FUSED;
                s.marks[user as usize] |= FUSED;
                continue;
            }
            let end = insts.len() as u32;
            let decides = |v: V| f.uses[v] == 1 && s.user_of[v as usize] == insts[insts.len() - 1];
            let can = if it.op == AND && is_only && (decides(user) || decides(next)) {
                f.end(b).op == BR && can_test(s, user, v) && is_unchanged_until(end)
            } else if it.op == CMP {
                decides(user)
                    && f.end(b).op == BR
                    && can_read(s, user, v)
                    && is_unchanged_until(end)
            } else {
                is_materialized(s, user)
                    && can_read(s, user, v)
                    && is_unchanged_until(s.position[user as usize].max(at as u32) + 1)
            };
            s.marks[v as usize] |= can as u8 * FUSED;
        }
    }

    fn can_be_fused(s: &S<'_>, load: V) -> bool {
        let (f, user) = (s.f, s.user_of[load as usize]);
        let it = f.at(user);
        match it.op {
            CALL => it.fl & TAIL == 0 && it.x & CALL_DIRECT == 0 && it.a == load,
            IJMP => true,
            _ if s.is_fused(user) => false,
            AND if !is_materialized(s, user) => {
                f.at(s.user_of[user as usize]).op != SELECT && can_test(s, user, load)
            }
            CMP => f.uses[user] == 1 && can_read(s, user, load),
            _ => can_read(s, user, load),
        }
    }

    fn enter(s: &mut S<'_>) {
        let f = s.f;
        let mut draft = Draft::new(ENTER, VOID, 0, 0);
        for &v in &f.block(0).insts {
            let d = f.at(v);
            if d.op == PARAM && d.a < A_STACK {
                draft = draft.with(fixed(s.result(v), DEF, register_of_place(s, d.a), d.ty));
            }
        }
        draft.add(s);
    }

    fn as_carried(s: &S<'_>, high: V) -> Option<Carried> {
        let f = s.f;
        if !matches!(f.at(high).op, ADD | SUB) {
            return None;
        }
        let Form::Carry(code, rest @ 1.., 0, test) = form_of(s, high, s.at) else {
            return None;
        };
        let Last::Register(first) = test.first else {
            return None;
        };
        let d = f.at(first);
        let low = match test.last {
            Last::Register(it) if d.op == ADD && (it == d.a || it == d.b) => first,
            Last::Number(c) if d.op == ADD && small(s, d.b) == Some(c) => first,
            Last::Register(it) => [0, EXACT]
                .into_iter()
                .find_map(|fl| f.interned(&Inst::new(SUB, d.ty, 0, first, it, 0).with(fl)))?,
            _ => return None,
        };
        let op = if code == 2 { ADD } else { SUB };
        let carry = f.at(high).a + f.at(high).b - rest;
        (s.is_due(low) && !s.is_fused(low) && !s.is_fused(rest)).then_some(Carried {
            low,
            high,
            rest,
            includes_rest: f.at(rest).op == op
                && f.uses[rest] == 1
                && s.is_due(rest)
                && matches!(form_of(s, rest, s.at), Form::Alu(..)),
            carry: [carry, f.without_widening(carry)],
        })
    }

    fn emit(s: &mut S<'_>, v: V) {
        if let Some(it) = s.carried_now(v) {
            return with_carry(s, it);
        }
        let d = *s.f.at(v);
        let ty = d.ty;
        let form = form_of(s, v, s.at);
        match form {
            Form::SameAs(a) => {
                let r = s.register(a);
                return s.bind(v, r);
            }
            Form::Other => return other(s, v, &d),
            _ => {}
        }
        let r = s.code.new_register(ty);
        match form {
            Form::Read(opcode, last) => {
                let draft = Draft::new(READ, ty, 0, opcode).with(operand(r, DEF, ty));
                draft.last(s, last, OR_MEMORY).add(s);
            }
            Form::Alu(code, a, last) => {
                let is_register = matches!(last, Last::Register(_));
                let commutes = (code != 5 && is_register) as u8 * COMMUTES;
                let in_place = !matches!(last, Last::Memory(_)) as u8 * IN_PLACE;
                let draft = Draft::new(ALU, ty, code, 0);
                let draft = draft.with(operand(r, DEF | TIED | commutes | in_place, ty));
                let draft = draft.reads(s, a, OR_MEMORY).last(s, last, OR_MEMORY);
                draft.add_with(s, (code == 5) as u8 * APART);
            }
            Form::Lea(place) => {
                let at = Draft::new(LEA, ty, 0, 0)
                    .with(operand(r, DEF, ty))
                    .at(place)
                    .add(s);
                if place.base == 0 && place.index == 0 {
                    s.code.can_be_remade(r, at, false);
                }
            }
            Form::Three(opcode, a, last) => {
                let draft = Draft::new(THREE, ty, 0, opcode | VECTOR | MERGES);
                draft
                    .with(operand(r, DEF, ty))
                    .reads(s, a, 0)
                    .last(s, last, OR_MEMORY)
                    .add(s);
            }
            Form::Carry(code, a, number, test) => {
                let draft = Draft::new(WITH_CARRY, ty, (code << 4) | ((number != 0) as u8 * 8), 0);
                let draft = match a {
                    0 => draft.with(operand(r, DEF, ty)),
                    _ => draft
                        .with(operand(r, DEF | TIED, ty))
                        .reads(s, a, OR_MEMORY),
                };
                draft.test(s, test).add(s);
            }
            Form::SetIf(test) => {
                Draft::new(SET_IF, ty, 0, 0)
                    .with(operand(r, DEF | APART, ty))
                    .test(s, test)
                    .add(s);
            }
            Form::Choose(test, yes, no) => {
                let (op, how) = if ty <= I64 {
                    (CHOOSE, OR_MEMORY)
                } else {
                    (CHOOSE_FLOAT, 0)
                };
                let draft = Draft::new(op, ty, 0, 0).with(operand(r, DEF | TIED | COMMUTES, ty));
                draft
                    .reads(s, no, how)
                    .reads(s, yes, how)
                    .test(s, test)
                    .add(s);
            }
            Form::ShiftTwo(high, low, by) => {
                let draft = Draft::new(SHIFT_TWO, ty, 0, by).with(operand(r, DEF | TIED, ty));
                draft.reads(s, high, OR_MEMORY).reads(s, low, APART).add(s);
            }
            Form::SameAs(_) | Form::Other => unreachable!(),
        }
        s.bind(v, r);
    }

    fn is_trivial(s: &S<'_>, v: V) -> bool {
        let d = s.f.at(v);
        matches!(
            d.op,
            CONST | FCONST | VCONST | GADDR | SLOT | OUT | TABLE | FRAMEADDR | LABELADDR
        ) || (d.op == ADD && small(s, d.b).is_some_and(|c| without_registers(s, d.a, c).is_some()))
    }
}

fn mask_of_type(mt: u8) -> u64 {
    mask_of(I64) >> (64 - 8 * MT_SIZE[mt as usize])
}
/// It is no part of the instruction of what uses it.
fn is_materialized(s: &S<'_>, v: V) -> bool {
    let (f, d) = (s.f, s.f.at(v));
    if f.uses[v] != 1 {
        return true;
    }
    let user = f.at(s.user_of[v as usize]);
    !(d.op == AND && matches!(user.op, CMP | SELECT | BR))
}

fn is_zeroed(s: &S<'_>, v: V) -> bool {
    let d = s.f.at(v);
    match d.op {
        TRUNC => s.f.known[d.a].zeros >> 32 == 0xffff_ffff,
        PARAM => d.a >= A_STACK,
        CONST | LOAD | ADD..=BITCAST | SELECT | HIGHEST_BIT => true,
        _ => false,
    }
}

pub(in crate::opt) fn select(f: &Func, c: &Cfg, world: &World<'_>) -> Option<Code> {
    place::select::<X64>(f, c, world, is_zeroed)
}
