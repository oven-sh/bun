// Each type leads to each other one in many ways.

macro_rules! tree {
    ($name:ident) => {
        pub enum $name {
            Leaf(u8),
            One(Box<A>, Box<B>, Box<C>, Box<D>, Box<E>, Box<F>, Box<G>, Box<H>),
            Two(Box<A>, Box<B>, Box<C>, Box<D>, Box<E>, Box<F>, Box<G>, Box<H>),
            Three(Box<A>, Box<B>, Box<C>, Box<D>, Box<E>, Box<F>, Box<G>, Box<H>),
            Four(Box<A>, Box<B>, Box<C>, Box<D>, Box<E>, Box<F>, Box<G>, Box<H>),
            Five(Box<A>, Box<B>, Box<C>, Box<D>, Box<E>, Box<F>, Box<G>, Box<H>),
            Six(Box<A>, Box<B>, Box<C>, Box<D>, Box<E>, Box<F>, Box<G>, Box<H>),
        }
    };
}
tree!(A);
tree!(B);
tree!(C);
tree!(D);
tree!(E);
tree!(F);
tree!(G);
tree!(H);

#[mordant::ensures(result < 2)]
pub fn is_inner(tree: &A) -> u8 { //~ not supported by `prove`: this takes too many steps to check. Split it, or simplify its types
    if let A::Leaf(_) = tree { 0 } else { 1 }
}
