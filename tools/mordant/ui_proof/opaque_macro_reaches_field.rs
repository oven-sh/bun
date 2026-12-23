#![feature(rustc_attrs)]

#[mordant::invariant(self.0 < 10)]
pub struct Digit(u8);

#[macro_export]
#[rustc_macro_transparency = "opaque"]
macro_rules! digit { //~ this kind of macro can let other crates reach private items
    ($n:expr) => {
        Digit($n)
    };
}
