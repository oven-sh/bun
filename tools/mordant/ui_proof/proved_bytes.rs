// True claims about conversions between integers and bytes.

#[mordant::ensures(int(result) == 256 * int(bytes[0]) + int(bytes[1]))]
pub fn big_end(bytes: [u8; 2]) -> u16 {
    u16::from_be_bytes(bytes)
}

#[mordant::ensures(int(result) == int(bytes[0]) + 256 * int(bytes[1]))]
pub fn little_end(bytes: [u8; 2]) -> u16 {
    u16::from_le_bytes(bytes)
}

#[mordant::ensures(int(result[3]) == int(number) % 256)]
pub fn to_big_end(number: u32) -> [u8; 4] {
    number.to_be_bytes()
}

#[mordant::ensures(result == number)]
pub fn there_and_back(number: i32) -> i32 {
    i32::from_le_bytes(number.to_le_bytes())
}
//~ note: `proved_bytes`: proved 4 function(s), and checked 0 caller(s)
//~ assumed: the target is little-endian
