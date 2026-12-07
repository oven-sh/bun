mod emit;
mod pairs;
mod select;

use super::func::Func;
use super::mir::{Code, FIRST_OWN, Machine, Ops, one};
use crate::ir::{F64, FN_ALLOCA, FN_FRAME, FN_TWICE, numbered};
use crate::target::System;
pub(super) use emit::emit;
pub(super) use select::select;

const X15: u8 = 15;
/// Within an instruction, or within moves that are meant to happen at once.
const X16: u8 = 16;
const X17: u8 = 17;
/// Where the frame begins, if the stack pointer moves.
const BASE: u8 = 28;
const FP: u8 = 29;
const LR: u8 = 30;
const SP: u8 = 31;
const ZR: u8 = 31;
const V0: u8 = 32;
const V31: u8 = 63;

// Results come first, and the registers of the address last.
// `WORD`: the lower half of `imm`, whose fields `x` get the operands. The upper half, if any, follows, and has the result in its fields `of`.
// `CHANGE`: the same, once the first operand has been brought to the result. `TESTED`: the same, with the condition `cc`.
// `READ`, `WRITE`: `imm` is the form with an unsigned offset, and `x` the logarithm of the size.
numbered! { NAMES from FIRST_OWN;
    ENTER, WORD, CHANGE, TESTED, READ, WRITE, ADDRESS, PAGE, COUNT_BITS, CHANGE_SIGN,
    CALL_TO, BRANCH, JUMP_TO, LEAVE_BY_CALL, RETURN, END,
    LOOP_TO_CHANGE, COMPARE_EXCHANGE, ALLOCATE, RESTORE_STACK, PATTERN,
}

// Fields for registers, in the order in which they are filled.
const D: u8 = 1;
const N: u8 = 2;
const M: u8 = 4;
const A: u8 = 8;

// In `form`.
/// Of a call: `imm` is the symbol.
const IS_NAMED: u8 = 1;
const THROUGH_WORD_WITH_CODE: u8 = 2;
/// Of an access: it happens just as it is.
const IS_VOLATILE: u8 = 1;
/// Of a store.
const OF_ZERO: u8 = 2;
/// Of an access: by so many bits `NOT_WITH_LOWER` and `NOT_WITH_HIGHER` are shifted.
const SHIFT_OF_PARTNERS: u8 = 2;
/// Of a branch: it looks at a register, and `imm` is the instruction.
const WITHOUT_FLAGS: u8 = 1;
/// If the first register that it looks at has the number, it has it in all 64 bits.
const TELLS_ALL: u8 = 2;

const SAVED: u64 = 0x1ff8_0000 | one(FP) | 0xff << 40;

pub(super) fn machine(f: &Func, code: &Code) -> Machine {
    static GENERAL: [u8; 27] = [
        8, 9, 10, 11, 12, 13, 14, 15, 17, 7, 6, 5, 4, 3, 2, 1, 0, 19, 20, 21, 22, 23, 24, 25, 26,
        27, BASE,
    ];
    static OF_CALLERS: [u8; 28] = [
        8, 9, 10, 11, 12, 13, 14, 15, 17, 7, 6, 5, 4, 3, 2, 1, 0, LR, 19, 20, 21, 22, 23, 24, 25,
        26, 27, BASE,
    ];
    static VECTORS: [u8; 31] = [
        48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 39, 38, 37, 36, 35, 34, 33, 32,
        40, 41, 42, 43, 44, 45, 46, 47,
    ];
    let reserved = (f.flags & FN_ALLOCA != 0) as usize;
    Machine {
        order: [
            if code.calls {
                &OF_CALLERS[..28 - reserved]
            } else {
                &GENERAL[..27 - reserved]
            },
            &VECTORS,
            &VECTORS,
        ],
        saved: SAVED,
        widest_saved: F64,
        scratch_vector: V31,
        scratch_integer: Some(X16),
        first_vector: V0,
        stack_pointer: SP,
        kept_in_frame: (f.flags & (FN_ALLOCA | FN_FRAME | FN_TWICE) == 0
            && f.target.system != System::Windows)
            .then_some(SAVED | one(LR)),
        ops: Ops {
            branch: BRANCH,
            computed_jump: JUMP_TO,
            returns: RETURN,
            end: END,
            call: CALL_TO,
            pattern: PATTERN,
        },
    }
}
