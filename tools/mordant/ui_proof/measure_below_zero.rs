// The measure decreases without a lower bound.

#[cfg(proof)]
mod proof {
    use mordant_ghost::*;

    #[mordant::ensures(false)]
    #[mordant::decreases(n)]
    pub fn falls(n: Int) { //~ this function never returns
        falls(n - 1); //~ this recursion may not terminate, because the `decreases` value may be negative or may not decrease //~ counterexample
    }
}
