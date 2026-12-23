// The type's `==` is always true, which doesn't make the values the same.

pub struct Loose(pub u8);

impl PartialEq for Loose {
    fn eq(&self, _: &Loose) -> bool {
        true
    }
}

#[mordant::ensures(result.same(&Loose(0)))] //~ not proved
pub fn one() -> Loose { //~ `ensures` may not hold
    let one = Loose(1);
    assert!(one == Loose(0));
    one
}
