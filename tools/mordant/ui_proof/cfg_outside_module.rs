// The proved code would differ from the code of a normal build.

#[cfg(proof)] //~ this name is reserved for `#[cfg(proof)] mod proof` and `#[mordant::..]` attributes
const MOST: u8 = 1;
#[cfg(not(proof))]
const MOST: u8 = 200;

#[mordant::ensures(result < 10)] //~ not proved
pub fn most() -> u8 { //~ `ensures` may not hold
    if cfg!(proof) { 0 } else { MOST }
}
