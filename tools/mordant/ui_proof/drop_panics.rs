// The panic is in the drop of a local.

struct Guard {
    done: bool,
}

impl Drop for Guard {
    fn drop(&mut self) {
        assert!(self.done); //~ this may panic //~ counterexample
    }
}

#[mordant::ensures(result == n)]
pub fn same(n: u8) -> u8 {
    let _guard = Guard { done: n > 0 };
    n
}
