//! How the instructions of ARM64 are encoded.
use crate::ir::{ADD, AND, F64, I32, I64, OR, SUB};

pub(crate) const EQ: u8 = 0;
pub(crate) const NE: u8 = 1;
pub(crate) const LO: u8 = 3;
pub(crate) const MI: u8 = 4;
pub(crate) const VS: u8 = 6;
pub(crate) const HI: u8 = 8;
pub(crate) const LT: u8 = 11;
pub(crate) const GT: u8 = 12;
pub(crate) static CC: [u8; 10] = [EQ, NE, LT, LT ^ 1, GT ^ 1, GT, LO, LO ^ 1, HI ^ 1, HI];
pub(crate) static CC_OF_FLOATS: [u8; 6] = [EQ, NE, MI, LT ^ 1, HI ^ 1, GT];

pub(crate) const WIDE: u32 = 1 << 31;
pub(crate) const SETS_FLAGS: u32 = 1 << 29;
pub(crate) const ADD_IMM: u32 = 0x1100_0000;
pub(crate) const SUB_IMM: u32 = 0x5100_0000;
pub(crate) const ADD_REG: u32 = 0x0b00_0000;
pub(crate) const SUB_REG: u32 = 0x4b00_0000;
pub(crate) const ADC: u32 = 0x1a00_0000;
pub(crate) const SBC: u32 = 0x5a00_0000;
pub(crate) const AND_REG: u32 = 0x0a00_0000;
pub(crate) const ORR_REG: u32 = 0x2a00_0000;
pub(crate) const EOR_REG: u32 = 0x4a00_0000;
pub(crate) const ANDS_REG: u32 = 0x6a00_0000;
/// From a logical instruction to the one that takes an immediate.
pub(crate) const TO_IMM: u32 = 0x1800_0000;
/// An addition extends its second operand, and a logical instruction inverts it.
pub(crate) const EXTENDS: u32 = 1 << 21;
pub(crate) const INVERTS: u32 = 1 << 21;
pub(crate) const UXTW: u32 = 2 << 13;
pub(crate) const UXTX: u32 = 3 << 13;
pub(crate) const SXTW: u32 = 6 << 13;
pub(crate) const SCALES: u32 = 1 << 12;
pub(crate) const MOVN: u32 = 0x1280_0000;
pub(crate) const MOVZ: u32 = 0x5280_0000;
pub(crate) const MOVK: u32 = 0x7280_0000;
pub(crate) const SBFM: u32 = 0x1300_0000;
pub(crate) const UBFM: u32 = 0x5300_0000;
pub(crate) const EXTR: u32 = 0x1380_0000;
pub(crate) const UDIV_REG: u32 = 0x1ac0_0800;
pub(crate) const SDIV_REG: u32 = 0x1ac0_0c00;
pub(crate) const LSLV: u32 = 0x1ac0_2000;
pub(crate) const RBIT: u32 = 0x5ac0_0000;
pub(crate) const CLZ_REG: u32 = 0x5ac0_1000;
pub(crate) const MADD: u32 = 0x1b00_0000;
pub(crate) const SMADDL: u32 = 0x9b20_0000;
pub(crate) const UMADDL: u32 = 0x9ba0_0000;
pub(crate) const SUBTRACTS_PRODUCT: u32 = 1 << 15;
pub(crate) const CSEL: u32 = 0x1a80_0000;
pub(crate) const CSINC: u32 = 0x1a80_0400;
pub(crate) const CSINV: u32 = 0x5a80_0000;
pub(crate) const B_IMM: u32 = 0x1400_0000;
pub(crate) const BL: u32 = 0x9400_0000;
pub(crate) const B_COND: u32 = 0x5400_0000;
pub(crate) const CBZ: u32 = 0x3400_0000;
pub(crate) const TBZ: u32 = 0x3600_0000;
pub(crate) const IF_NOT_ZERO: u32 = 1 << 24;
pub(crate) const BR_REG: u32 = 0xd61f_0000;
pub(crate) const BLR: u32 = 0xd63f_0000;
pub(crate) const RET_LR: u32 = 0xd65f_03c0;
pub(crate) const ADR: u32 = 0x1000_0000;
pub(crate) const ADRP: u32 = 0x9000_0000;
pub(crate) const LOADS_IT: u32 = 1 << 22;
pub(crate) const STP_X: u32 = 0xa900_0000;
pub(crate) const STP_D: u32 = 0x6d00_0000;
pub(crate) const STP_Q: u32 = 0xad00_0000;
pub(crate) const MOVES_BASE_FIRST: u32 = 1 << 23;
pub(crate) const LDP_X_AND_MOVE_BASE: u32 = 0xa8c0_0000;
pub(crate) const LDAR: u32 = 0x08df_fc00;
pub(crate) const STLR: u32 = 0x089f_fc00;
pub(crate) const LDAXR: u32 = 0x085f_fc00;
pub(crate) const STLXR: u32 = 0x0800_fc00;
pub(crate) const FMOV: u32 = 0x1e20_4000;
pub(crate) const FMOV_TO_GPR: u32 = 0x1e26_0000;
pub(crate) const FMOV_FROM_GPR: u32 = 0x1e27_0000;
pub(crate) const FCMP: u32 = 0x1e20_2000;
pub(crate) const NO_OPERATION: u32 = 0xd503_201f;
pub(crate) const NOT_SCALED: u32 = !(1 << 24);
pub(crate) static LOADS: [u32; 10] = [
    0x39c0_0000,
    0x3940_0000,
    0x79c0_0000,
    0x7940_0000,
    0xb940_0000,
    0xf940_0000,
    0xbd40_0000,
    0xfd40_0000,
    0x3dc0_0000,
    0x3dc0_0000,
];
pub(crate) static LOADS_TO_64_BITS: [u32; 5] = [
    0x3980_0000,
    0x3940_0000,
    0x7980_0000,
    0x7940_0000,
    0xb980_0000,
];
pub(crate) static STORES: [u32; 10] = [
    0x3900_0000,
    0x3900_0000,
    0x7900_0000,
    0x7900_0000,
    0xb900_0000,
    0xf900_0000,
    0xbd00_0000,
    0xfd00_0000,
    0x3d80_0000,
    0x3d80_0000,
];
/// By the logarithm of the size.
pub(crate) static STORES_OF_VECTORS: [u32; 5] = [
    0x3d00_0000,
    0x7d00_0000,
    0xbd00_0000,
    0xfd00_0000,
    0x3d80_0000,
];
pub(crate) static LOG_OF_SIZE: [u8; 10] = [0, 0, 1, 1, 2, 3, 2, 3, 4, 4];

#[inline(always)]
pub(crate) fn wide(ty: u8) -> u32 {
    ((ty == I64) as u32) << 31
}
#[inline(always)]
pub(crate) fn bits_of(ty: u8) -> u32 {
    if ty == I64 { 64 } else { 32 }
}
#[inline(always)]
pub(crate) fn double(ty: u8) -> u32 {
    ((ty == F64) as u32) << 22
}
#[inline(always)]
pub(crate) fn rrr(ins: u32, d: u8, n: u8, m: u8) -> u32 {
    ins | (m as u32 & 31) << 16 | (n as u32 & 31) << 5 | d as u32 & 31
}
pub(crate) fn alu_code(op: u8) -> u32 {
    match op {
        ADD => ADD_REG,
        SUB => SUB_REG,
        AND => AND_REG,
        OR => ORR_REG,
        _ => EOR_REG,
    }
}
/// None if the branch does not get that far.
#[inline(always)]
pub(crate) fn aimed(ins: u32, at: u32, target: u32) -> Option<u32> {
    let (bits, shift) = if ins & 0x7c00_0000 == B_IMM {
        (26, 0)
    } else if ins & 0x7e00_0000 == TBZ {
        (14, 5)
    } else {
        (19, 5)
    };
    let words = target.wrapping_sub(at) as i32 >> 2;
    let kept = words << (32 - bits);
    (kept >> (32 - bits) == words).then_some(ins | kept as u32 >> (32 - bits) << shift)
}
/// The immediate of a logical instruction: a run of ones that is rotated and repeated.
pub(crate) fn bitmask(ty: u8, v: i64) -> Option<u32> {
    let v = if ty == I64 {
        v as u64
    } else {
        v as u32 as u64 * 0x1_0000_0001
    };
    let rotation = (v & v.wrapping_add(1)).trailing_zeros();
    let normal = v.rotate_right(rotation);
    let ones = normal.trailing_ones();
    let size = normal.leading_zeros() + ones;
    (v != 0 && v != u64::MAX && v.rotate_right(size) == v).then(|| {
        let immr = rotation.wrapping_neg() & (size - 1);
        let imms = ((size << 1).wrapping_neg() | (ones - 1)) & 63;
        size >> 6 << 22 | immr << 16 | imms << 10
    })
}
pub(crate) fn set_to_number(ty: u8, d: u8, v: i64, mut put: impl FnMut(u32)) {
    let ty = if v as u32 as i64 == v { I32 } else { ty };
    let (w, halves) = (wide(ty), bits_of(ty) / 16);
    let half = |i: u32| (v >> (i * 16)) as u32 & 0xffff;
    let count = |of: u32| (0..halves).filter(|&i| half(i) == of).count() as u32;
    let (zeros, ones) = (count(0), count(0xffff));
    if zeros.max(ones) + 1 < halves
        && let Some(mask) = bitmask(ty, v)
    {
        return put(rrr(w | (ORR_REG ^ TO_IMM) | mask, d, 31, 0));
    }
    let (rest, mut ins) = if ones > zeros {
        (0xffff, MOVN)
    } else {
        (0, MOVZ)
    };
    for i in (0..halves).filter(|&i| half(i) != rest) {
        let imm = half(i) ^ if ins == MOVN { rest } else { 0 };
        put(w | ins | i << 21 | imm << 5 | d as u32);
        ins = MOVK;
    }
    if ins != MOVK {
        put(w | ins | d as u32);
    }
}
