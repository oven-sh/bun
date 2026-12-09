fn argument() -> u32 {
    std::env::args().nth(1).unwrap().parse().unwrap()
}

/// In place of SipHash, which would handicap Rust against the JavaScript maps.
#[derive(Default)]
struct FastHasher(u64);
impl std::hash::Hasher for FastHasher {
    fn write(&mut self, bytes: &[u8]) {
        for &byte in bytes {
            self.0 = self.0.wrapping_mul(257).wrapping_add(byte.into());
        }
    }
    fn finish(&self) -> u64 {
        (self.0 ^ self.0 >> 32)
            .wrapping_mul(0x9e3779b97f4a7c15)
            .rotate_left(26)
    }
}
type Map<K, V> = std::collections::HashMap<K, V, std::hash::BuildHasherDefault<FastHasher>>;
