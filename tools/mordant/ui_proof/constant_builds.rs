// A constant breaks the invariant: as an item, in a `const` block, and promoted.

#[mordant::invariant(self.0 > 0)]
pub struct Positive(u8);

pub const ITEM: Positive = Positive(0); //~ `prove` can't check a `requires` or an invariant inside a constant yet

pub static STATIC: Positive = Positive(0); //~ `prove` can't check a `requires` or an invariant inside a constant yet

pub fn block() -> Positive {
    const { Positive(0) } //~ `prove` can't check a `requires` or an invariant inside a constant yet //~ not supported by `prove`: a constant of type `constant_builds::Positive`
}

pub fn promoted() -> &'static Positive {
    &Positive(0) //~ `prove` can't check a `requires` or an invariant inside a constant yet //~ not supported by `prove`: creating a value that has an invariant in an unsupported way
}
