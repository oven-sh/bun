#[mordant::trusted("its callers check the index")]
fn third(all: &[u8]) -> u8 {
    all[2]
}

#[mordant::ensures(true)]
pub fn proved(all: &[u8]) -> u8 {
    third(all) //~ not supported by `prove`: calling `bare_trusted_called::third`, which is trusted and has no contract. If it never panics and terminates, add `ensures(true)`, or call it through a trusted function that has a contract
}
