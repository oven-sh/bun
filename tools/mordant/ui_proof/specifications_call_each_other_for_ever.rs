// Neither call terminates, and the definitions contradict each other.

#[cfg(proof)]
mod proof {
    use mordant_ghost::*;

    #[mordant::decreases(n)]
    pub fn one(n: Int) -> bool {
        !other(n) //~ this recursion may not terminate, because the `decreases` value may be negative or may not decrease //~ counterexample
    }

    #[mordant::decreases(n)]
    pub fn other(n: Int) -> bool {
        one(n) //~ this recursion may not terminate, because the `decreases` value may be negative or may not decrease //~ counterexample
    }
}
