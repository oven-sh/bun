// An item would change what the code means, and an `allow` would hide a misspelt pattern.

pub struct Own;

trait Answer {
    const YES: bool = false;
}

impl Answer for Own {}

#[mordant::ensures({ impl Own { const YES: bool = true; } result })] //~ mordant: items and attributes aren't allowed inside this attribute
pub fn item() -> bool {
    Own::YES
}

#[mordant::ensures(match result { #[allow(unused_variables)] MAX => true })] //~ mordant: items and attributes aren't allowed inside this attribute
pub fn attribute() -> u8 {
    8
}
