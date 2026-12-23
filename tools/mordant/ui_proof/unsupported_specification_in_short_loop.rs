#[cfg(proof)]
mod proof {
    #[mordant::trusted("a descriptor is not plain data")]
    pub fn first_byte(_descriptor: i32) -> u8 {
        0
    }
}

#[mordant::ensures(true)]
pub fn thrice(descriptor: i32) {
    let mut at = 0;
    while at < 3 {
        #[mordant::by(assert!(proof::first_byte(descriptor) == proof::first_byte(descriptor)))] //~ not supported by `prove`: the parameters of the trusted function `unsupported_specification_in_short_loop::proof::first_byte` (it needs at least one, each an `Int` or a `Seq` of primitive integers)
        let next = at + 1;
        at = next;
    }
}
