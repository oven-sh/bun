// The definition would make a number greater than itself.

#[cfg(proof)]
mod proof {
    use mordant_ghost::*;

    pub fn more(n: Int) -> Int { //~ not supported by `prove`: recursion without `decreases` in `specification_never_ends::proof::more`
        more(n) + 1
    }
}

#[mordant::ensures(proof::more(int(n)) == 7)]
pub fn anything(n: u8) {}
