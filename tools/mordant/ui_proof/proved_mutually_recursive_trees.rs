pub enum A {
    P(Box<B>, Box<B>),
    Q(Box<C>, Box<C>),
    R(Box<A>, Box<B>, Box<C>),
    Leaf(u8),
    Many(Vec<B>),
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

#[mordant::requires(matches!(a, A::R(..)) && matches!(b, B::R(..)) && matches!(c, C::R(..)))]
#[mordant::ensures(result == 1)]
fn all_three(a: &A, b: &B, c: &C) -> u8 {
    match (a, b, c) {
        (A::R(..), B::R(..), C::R(..)) => 1,
        _ => 0,
    }
}

#[mordant::requires(match b {
    B::P(one, other) => matches!(**one, A::Leaf(7)) && matches!(**other, A::Many(_)),
    _ => false,
})]
#[mordant::ensures(result == 1)]
fn both_kinds_of_leaf(b: &B) -> u8 {
    if let B::P(..) = b { 1 } else { 0 }
}

#[mordant::invariant(!matches!(self.tree, A::Leaf(_)))]
pub struct Holder {
    tree: A,
}

impl Holder {
    #[mordant::ensures(result == 1)]
    pub fn is_inner(&self) -> u8 {
        if let A::Leaf(_) = self.tree { 0 } else { 1 }
    }
}

#[mordant::trusted("an example")]
#[mordant::ensures(matches!(result, C::R(..)))]
pub fn make() -> C {
    todo!()
}
//~ note: `proved_mutually_recursive_trees`: proved 3 function(s), and checked 0 caller(s)
//~ trusted: `make`
//~ assumed: the attributes of proved_mutually_recursive_trees::make, and that it writes only to cells and through the `&mut` passed to it
