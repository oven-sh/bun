// No input satisfies this, because the argument is a result of the same function.

#[cfg(proof)]
mod proof {
    use mordant_ghost::*;

    #[mordant::trusted("a test")]
    pub fn any(n: Int) -> Int {
        n
    }

    #[mordant::decreases(n)]
    pub fn later(n: Int, k: Int) -> Int {
        if n <= 0 { any(k) } else { later(n - 1, k) }
    }
}

#[mordant::requires(proof::any(proof::later(int(40), int(1))) == 2 && proof::any(int(1)) == 1)]
fn never(n: u8) -> u8 { //~ no input was found that satisfies `requires` and the type invariants
    n
}
