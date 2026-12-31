// The macro expands in other crates with access to the private field.

#![feature(decl_macro)]

#[mordant::invariant(self.0 > 0)]
pub struct Positive(u8);

pub macro zero() { //~ this kind of macro can let other crates reach private items
    Positive(0)
}
