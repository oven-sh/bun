#[cfg(proof)]
mod proof {
    pub fn twice(n: u8) -> u8 {
        let mut sum = 0u8;
        for _ in 0..2 { //~ not supported by `prove`: a loop in an attribute or specification function (use recursion or `forall`)
            sum = sum.wrapping_add(n);
        }
        sum
    }
}

#[mordant::ensures(result == proof::twice(n))]
pub fn twice(n: u8) -> u8 {
    n.wrapping_mul(2)
}
