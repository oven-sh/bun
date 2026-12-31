// These calls are evaluated at compile time.

#[mordant::requires(count > 0)]
const fn before(count: u8) -> u8 {
    count.wrapping_sub(1)
}

pub const ITEM: u8 = before(0); //~ `prove` can't check a `requires` or an invariant inside a constant yet

pub static STATIC: u8 = before(0); //~ `prove` can't check a `requires` or an invariant inside a constant yet

pub type Array = [u8; before(0) as usize]; //~ `prove` can't check a `requires` or an invariant inside a constant yet

struct Generic<const COUNT: u8>;

impl<const COUNT: u8> Generic<COUNT> {
    const BEFORE: u8 = before(COUNT); //~ `prove` can't check a `requires` or an invariant inside a constant yet
}
