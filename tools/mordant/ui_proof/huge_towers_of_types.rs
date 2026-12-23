// No type is recursive, but each has several of the one below it.

macro_rules! tower {
    ($name:ident, $leaf:ty, $wrap:ident) => {
        pub mod $name {
            use super::*;
            tower!(@floors $wrap, $leaf, A B C D E F G H I J K L M N O P Q R S Top);
        }
    };
    (@floors $wrap:ident, $below:ty, $this:ident $($above:ident)*) => {
        pub struct $this($wrap<$below>, $wrap<$below>, $wrap<$below>, $wrap<$below>);
        tower!(@floors $wrap, $this, $($above)*);
    };
    (@floors $wrap:ident, $below:ty,) => {};
}

type Plain<T> = T;
pub enum Never {}

tower!(boxes, u8, Box);
tower!(lists, u8, Vec);
tower!(bytes, Result<u8, Never>, Plain);
tower!(nothing, (), Plain);

#[mordant::requires(small < 5)]
fn needs_example(_tower: &lists::Top, small: u8) -> u8 { //~ not supported by `prove`: this takes too many steps to check. Split it, or simplify its types
    small + 1
}

#[mordant::ensures(true)]
pub fn swaps(one: &mut boxes::Top, other: &mut boxes::Top, count: u8) {
    #[mordant::invariant(true)]
    for _ in 0..count { //~ not supported by `prove`: a loop that changes too many fields
        std::mem::swap(one, other);
    }
}

#[mordant::trusted("test")]
#[mordant::ensures(true)]
fn makes_nothing() -> nothing::Top { //~ not supported by `prove`: this takes too many steps to check. Split it, or simplify its types
    std::process::abort()
}

#[mordant::ensures(true)]
pub fn takes_nothing() { //~ not supported by `prove`: this takes too many steps to check. Split it, or simplify its types
    makes_nothing();
}

pub union Either {
    tower: std::mem::ManuallyDrop<bytes::Top>,
    byte: u8,
}

pub fn reads_union(either: &Either) -> &bytes::Top {
    unsafe { &either.tower }
}

type Pair<T> = (T, T);

#[mordant::requires(small < 5)]
fn long_type(_pairs: &Pair<Pair<Pair<Pair<Pair<Pair<Pair<Pair<u8>>>>>>>>, small: u8) -> u8 { //~ `prove` doesn't support functions that take or return closures yet //~ not supported by `prove`: an attribute whose body isn't available
    small + 1
}
