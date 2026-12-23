// Inlining would hide that the function returns a different value at compile time.

#![feature(core_intrinsics, const_eval_select, rustc_attrs)]
#![allow(internal_features)]

const fn computed() -> u8 {
    9
}

#[rustc_force_inline]
fn run() -> u8 {
    2
}

pub const fn select() -> u8 {
    core::intrinsics::const_eval_select((), computed, run)
}
