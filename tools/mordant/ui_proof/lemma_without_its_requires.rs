// A call of a lemma has to satisfy its `requires`.

#[cfg(proof)]
mod proof {
    use mordant_ghost::*;

    #[mordant::requires(n < 5)] //~ not proved
    #[mordant::ensures(n < 9)]
    pub fn small(n: Int) {}
}

#[mordant::ensures(result < 9)]
pub fn same(n: u8) -> u8 {
    #[mordant::by(proof::small(int(n)))] //~ `requires` of `small` may not hold //~ counterexample
    let copy = n;
    copy
}
