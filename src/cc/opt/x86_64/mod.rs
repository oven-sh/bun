mod emit;
mod select;

use super::func::Func;
use super::mir::{FIRST_OWN, Machine, Ops, one};
use crate::ir::{FN_ALLOCA, FN_FRAME, FN_SAVE_ALL, FN_TWICE, V128, numbered};
use crate::target::System;
pub(super) use emit::emit;
pub(super) use select::select;

const RAX: u8 = 0;
const RCX: u8 = 1;
const RDX: u8 = 2;
const RBX: u8 = 3;
const RSP: u8 = 4;
const RBP: u8 = 5;
const RSI: u8 = 6;
const RDI: u8 = 7;
const R10: u8 = 10;
const R11: u8 = 11;
const XMM0: u8 = 16;
/// Between instructions, each place on the stack of the x87 is a register like any other. The last two stay free for what is pushed.
const ST0: u8 = 32;
const ON_X87: [u8; 6] = [32, 33, 34, 35, 36, 37];
const ALL_ON_X87: u64 = 63 << ST0;

// Results come first, and the registers of the address last.
numbered! { NAMES from FIRST_OWN;
    ENTER, LEA, READ, WRITE, CHANGE, ALU, MULTIPLY, MULTIPLY_BY, MULTIPLY_WIDE, DIVIDE, SHIFT, SHIFT_TWO, UNARY, SWAP_BYTES, THREE,
    SET_IF, CHOOSE, CHOOSE_FLOAT, WITH_CARRY, FLOAT, SAME_BITS, TO_GENERAL,
    TO_X87, FROM_X87, TWO_ON_X87, ONE_ON_X87,
    CALL_TO, BRANCH, JUMP_TO, LEAVE_BY_CALL, RETURN, TRAP_HERE, END,
    ATOMICALLY, COMPARE_EXCHANGE, LOOP_TO_CHANGE, BARRIER, FETCH, ALLOCATE, SAVE_STACK, RESTORE_STACK, PATTERN,
}

// In `form`: the last operand is a register, or else
const IS_NUMBER: u8 = 1;
const IS_MEMORY: u8 = 2;
/// The one ahead of it lies in memory.
const FIRST_IS_MEMORY: u8 = 4;
/// Of a call.
const THROUGH_WORD_WITH_CODE: u8 = 8;
const CLEARS_UPPER_HALVES: u8 = 16;
/// Of an addition or subtraction: the next one takes the carry.
const SETS_CARRY: u8 = 8;
/// Of `PATTERN`.
const MAY_USE_X87: u8 = 8;
/// Of a branch: if the first register that it looks at has the number, it has it in all 64 bits.
const TELLS_ALL: u8 = 32;
/// Of a division: both numbers may well be small.
const TRIES_32_BITS: u8 = 64;

// In `x`: what sets the flags.
const COMPARE: u8 = 0;
const TEST: u8 = 1;
const TEST_BIT: u8 = 2;
const COMPARE_FLOATS: u8 = 3;
const COMPARE_FLOATS_IN_ORDER: u8 = 4;

// Conditions, of which the last two take two flags.
const BELOW: u8 = 2;
const EQUAL: u8 = 4;
const NOT_EQUAL: u8 = 5;
const ABOVE: u8 = 7;
const SIGN: u8 = 8;
const PARITY: u8 = 10;
const EQUAL_FLOATS: u8 = 16;
const UNEQUAL_FLOATS: u8 = 17;

// Ahead of the last byte of an opcode.
const E0F: i64 = 1 << 8;
const E38: i64 = 2 << 8;
const E3A: i64 = 3 << 8;
const P66: i64 = 1 << 10;
const PF3: i64 = 2 << 10;
const PF2: i64 = 3 << 10;
const WIDE: i64 = 1 << 12;
/// The register in place of memory has eight bits.
const OF_BYTE: i64 = 1 << 13;
/// So has the other one.
const BYTE_REGISTER: i64 = 1 << 14;
/// It has a form with VEX.
const VECTOR: i64 = 1 << 15;
const BITS_256: i64 = 1 << 16;
const BITS_512: i64 = 1 << 17;
/// With VEX, a third register has what the result does not change.
const MERGES: i64 = 1 << 18;
/// Waits for what the result has held, unless that is cleared.
const WAITS: i64 = 1 << 19;
/// The byte from bit 24 on follows.
const WITH_BYTE: i64 = 1 << 20;
/// The upper half of the operand, which is not zero, stays if the lower half is.
const MAY_KEEP_UPPER_HALF: i64 = 1 << 21;

const VECTORS: [u8; 15] = [16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30];
const VECTORS_OF_WINDOWS: [u8; 15] = [16, 17, 18, 19, 20, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31];

fn has_frame_pointer(f: &Func) -> bool {
    f.flags & (FN_ALLOCA | FN_FRAME | FN_SAVE_ALL) != 0
        || f.features & crate::features::FRAME_POINTER != 0
        || f.target.system == System::MacOs
}

pub(super) fn machine(f: &Func) -> Machine {
    static SYSTEM_V: [u8; 15] = [
        RAX, RCX, RDX, RSI, RDI, 8, 9, 10, R11, RBX, 14, 15, 12, 13, RBP,
    ];
    static WINDOWS: [u8; 15] = [
        RAX, RCX, RDX, 8, 9, 10, R11, RSI, RDI, RBX, 14, 15, 12, 13, RBP,
    ];
    let count = 15 - has_frame_pointer(f) as usize;
    let of_both = one(RBX) | one(RBP) | 0xf000;
    let ops = Ops {
        branch: BRANCH,
        computed_jump: JUMP_TO,
        returns: RETURN,
        end: END,
        call: CALL_TO,
        pattern: PATTERN,
    };
    match f.target.follows_microsoft() {
        true => Machine {
            order: [&WINDOWS[..count], &VECTORS_OF_WINDOWS, &ON_X87],
            saved: of_both | one(RSI) | one(RDI) | 0xffc0_0000,
            widest_saved: V128,
            scratch_vector: XMM0 + 5,
            scratch_integer: None,
            first_vector: XMM0,
            stack_pointer: RSP,
            kept_in_frame: None,
            ops,
        },
        false => Machine {
            order: [&SYSTEM_V[..count], &VECTORS, &ON_X87],
            saved: of_both,
            widest_saved: V128,
            scratch_vector: XMM0 + 15,
            scratch_integer: None,
            first_vector: XMM0,
            stack_pointer: RSP,
            kept_in_frame: (f.flags & (FN_ALLOCA | FN_FRAME | FN_SAVE_ALL | FN_TWICE) == 0)
                .then_some(of_both),
            ops,
        },
    }
}
