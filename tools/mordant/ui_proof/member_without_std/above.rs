#[mordant::ensures(implies!(!bytes.is_empty(), result == bytes[0]))]
pub fn first(bytes: &[u8]) -> u8 {
    if bytes.is_empty() { 0 } else { below::first(bytes) }
}
