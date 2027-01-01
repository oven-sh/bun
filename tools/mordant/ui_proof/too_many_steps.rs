macro_rules! loops {
    ($inner:ident) => {};
    ($inner:ident $outer:ident $($rest:ident)*) => {
        fn $outer(mut sum: u8) -> u8 {
            for it in 0..8 {
                sum ^= $inner(it);
            }
            sum
        }
        loops!($outer $($rest)*);
    };
}

fn a(it: u8) -> u8 {
    it
}

loops!(a b c d e f g h i j k);

#[mordant::ensures(result == 9)]
pub fn outermost() -> u8 { //~ not supported by `prove`: this takes too many steps to check. Split it, or simplify its types
    k(0)
}
