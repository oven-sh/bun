// A misspelt attribute is an error.

#[mordant::ensure(result < n)] //~ cannot find `ensure` in `mordant` //~ could not find `ensure` in `mordant`
pub fn half(n: u32) -> u32 {
    n
}
