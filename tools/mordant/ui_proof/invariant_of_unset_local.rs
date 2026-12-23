#[mordant::invariant(*self.0 != 255)]
struct Small(Box<u8>);

#[mordant::requires(by != 0)] //~ not proved
fn share(by: u8) -> u8 {
    100 / by
}

pub fn caller(by: u8, other: fn()) -> u8 {
    if by >= 1 {
        let _small = Small(Box::new(by - 1));
    }
    other();
    share(by) //~ `requires` of `share` may not hold //~ counterexample
}
