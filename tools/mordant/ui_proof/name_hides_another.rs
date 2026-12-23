// In each, a name refers to something other than it appears to.

#[mordant::ensures(matches!(result, Some(n) if n == n))] //~ this pattern matches any value, because `n` shadows another variable
pub fn parameter(n: u8) -> Option<u8> {
    Some(n ^ 1)
}

pub fn int(n: u8) -> u8 {
    n ^ 1
}

#[mordant::ensures(int(result) == int(n))] //~ this name is ambiguous, because the module defines it too //~ this name is ambiguous, because the module defines it too
pub fn function(n: u8) -> u8 {
    n
}
