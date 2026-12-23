#![feature(rustc_attrs)]

#[rustc_force_inline]
#[mordant::trusted("does nothing")]
fn nothing() {} //~ forced inlining would hide this function from `prove`

#[mordant::ensures(result == 1)]
pub fn zero() -> u8 { //~ a macro changed this after a `mordant` attribute was expanded. Put it above
    nothing();
    0
}
