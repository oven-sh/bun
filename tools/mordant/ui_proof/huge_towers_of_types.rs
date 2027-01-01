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
pub fn swaps(one: &mut boxes::Top, other: &mut boxes::Top, count: u8) { //~ not supported by `prove`: `huge_towers_of_types::boxes::Top`, because it has too many fields, with those of the types in it
    #[mordant::invariant(true)]
    for _ in 0..count {
        std::mem::swap(one, other);
    }
}

#[mordant::ensures(true)]
pub fn swaps_lower_floors(one: &mut boxes::H, other: &mut boxes::H, count: u8) {
    #[mordant::invariant(true)]
    for _ in 0..count { //~ not supported by `prove`: a loop that changes too many fields
        std::mem::swap(one, other);
    }
}

#[mordant::trusted("test")]
#[mordant::ensures(true)]
fn makes_nothing() -> nothing::Top { //~ not supported by `prove`: `huge_towers_of_types::nothing::K`, because it has too many fields, with those of the types in it
    std::process::abort()
}

#[mordant::ensures(true)]
pub fn takes_nothing() {
    makes_nothing(); //~ not supported by `prove`: `huge_towers_of_types::nothing::K`, because it has too many fields, with those of the types in it
}

#[mordant::ensures(true)]
pub fn ignores(_: &bytes::Top) {} //~ not supported by `prove`: `&huge_towers_of_types::bytes::Top`, because it has too many fields, with those of the types in it

#[mordant::requires(small < 5)] //~ not proved
fn needs(small: u8) -> u8 {
    small + 1
}

pub fn checks(_: &bytes::Top, small: u8) -> u8 {
    needs(small % 5)
}

pub fn forgets_to_check(_: &bytes::Top, small: u8) -> u8 {
    needs(small) //~ `requires` of `needs` may not hold //~ counterexample
}

pub union Either {
    tower: std::mem::ManuallyDrop<bytes::Top>,
    byte: u8,
}

pub fn reads_union(either: &Either) -> &bytes::Top {
    unsafe { &either.tower }
}

type Pair<T> = (T, T);

#[mordant::requires(small < 5)] //~ the types that this attribute reads are too large for `prove`
fn long_type(_pairs: &Pair<Pair<Pair<Pair<Pair<Pair<Pair<Pair<u8>>>>>>>>, small: u8) -> u8 { //~ a type in this signature is too large for `prove` //~ not supported by `prove`: the types that this attribute reads are too large for `prove`, in `huge_towers_of_types::long_type`
    small + 1
}

pub struct Long(Pair<Pair<Pair<Pair<Pair<Pair<Pair<Pair<u8>>>>>>>>);

#[mordant::trusted("test")]
#[mordant::ensures(result < 5)] //~ the types that this attribute reads are too large for `prove`
pub fn long_field(_long: Long) -> u8 { //~ not supported by `prove`: the types that this attribute reads are too large for `prove`, in `huge_towers_of_types::long_field`
    0
}
