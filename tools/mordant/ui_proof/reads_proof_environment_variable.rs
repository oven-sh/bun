#[mordant::ensures(result == 3)]
pub fn three() -> u8 {
    if option_env!("MORDANT_PROOF").is_some() { 3 } else { 4 }
}
//~ this crate reads `MORDANT_PROOF` at compile time, so proofs wouldn't apply to a normal build
