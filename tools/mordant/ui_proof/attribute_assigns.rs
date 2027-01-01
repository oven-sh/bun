// An attribute cannot change its copy of an argument.

#[mordant::ensures({ n = result; result == n })] //~ cannot assign to immutable argument `n` //~ cannot assign to immutable argument
pub fn flip(mut n: u8) -> u8 {
    n ^= 1;
    n
}
