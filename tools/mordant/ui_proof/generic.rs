// Generic functions can't have attributes or call a function with `requires`.

#[mordant::ensures(true)]
pub fn with_attribute<const N: usize>() -> usize { //~ `prove` doesn't support generic functions yet
    N
}

#[mordant::requires(n > 0)]
fn positive(n: u8) -> u8 {
    n - 1
}

pub fn caller<T: Into<u8>>(n: T) -> u8 {
    positive(n.into()) //~ `prove` doesn't support generic functions yet
}
