// The error shows the calls that lead to the unsupported construct.

fn inner(get: fn() -> u8) -> u8 {
    get() //~ not supported by `prove`: a call through a function pointer or `dyn` //~ reached through `unsupported_behind_calls::outer` -> `unsupported_behind_calls::middle` -> `unsupported_behind_calls::inner`
}

fn middle(get: fn() -> u8) -> u8 {
    inner(get)
}

#[mordant::ensures(true)]
pub fn outer(get: fn() -> u8) -> u8 {
    middle(get)
}
