// No input satisfies the `requires`, whatever value `pair` has.
#[cfg(proof)]
mod proof {
    use mordant_ghost::*;

    #[mordant::decreases(n)]
    pub fn count(n: Int) -> Int {
        if n <= 0 { int(0) } else { count(n - 1) + 1 }
    }

    #[mordant::trusted("any two bytes")]
    pub fn pair(_n: Int) -> [u8; 2] {
        [0; 2]
    }
}

#[mordant::requires(proof::count(int(40)) != 40 && (!test || proof::pair(int(0))[1] == 2))]
#[mordant::ensures(true)]
fn never(test: bool) {} //~ no input was found that satisfies `requires` and the type invariants
