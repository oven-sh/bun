// No `char` has this value, so nothing satisfies the `requires`.

pub enum A {
    P(Box<B>, Box<B>),
    Q(Box<C>, Box<C>),
    R(Box<A>, Box<B>, Box<C>),
    Leaf(char),
}
pub enum B {
    P(Box<A>, Box<A>),
    Q(Box<C>, Box<C>),
    R(Box<A>, Box<B>, Box<C>),
}
pub enum C {
    P(Box<A>, Box<A>),
    Q(Box<B>, Box<B>),
    R(Box<A>, Box<B>, Box<C>),
}

#[mordant::requires(match b {
    B::P(one, _) => matches!(**one, A::Leaf(it) if it as u32 == 0xd800),
    _ => false,
})]
#[mordant::ensures(result == 1)]
fn first(b: &B) -> u8 { //~ no input was found that satisfies `requires` and the type invariants
    if let B::P(..) = b { 1 } else { 0 }
}
