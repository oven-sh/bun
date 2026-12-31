// False claims about conversions between integers and bytes.

#[mordant::ensures(int(result) == int(bytes[0]) + 256 * int(bytes[1]))] //~ not proved
pub fn big_end(bytes: [u8; 2]) -> u16 { //~ `ensures` may not hold //~ counterexample
    u16::from_be_bytes(bytes)
}

#[mordant::ensures(result >= 0)] //~ not proved
pub fn signed(bytes: [u8; 2]) -> i16 { //~ `ensures` may not hold //~ counterexample
    i16::from_le_bytes(bytes)
}

#[mordant::ensures(result == number)] //~ not proved
pub fn turned(number: u32) -> u32 { //~ `ensures` may not hold //~ counterexample
    u32::from_le_bytes(number.to_be_bytes())
}
