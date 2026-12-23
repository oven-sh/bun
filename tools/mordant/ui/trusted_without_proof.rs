// The attributes of a `trusted` function are assumed, not proved.

#![feature(register_tool)]
#![register_tool(mordant)]

#[mordant::trusted("the system gives no more than it is asked for")]
#[mordant::ensures(result <= most)]
fn trusted_is_flagged(most: usize) -> usize {
    most / 2
}

#[mordant::ensures(result <= most)]
fn proved_is_fine(most: usize) -> usize {
    trusted_is_flagged(most)
}

macro_rules! trusted {
    ($name:ident) => {
        #[mordant::trusted("returns")]
        fn $name() {}
    };
}

trusted!(each_expansion);
trusted!(is_flagged);

fn main() {
    each_expansion();
    is_flagged();
    println!("{}", proved_is_fine(4));
}
