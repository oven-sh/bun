//! The part of a shared cache folder's name that says which bytes are in it.

use bun_sha_hmac::sha::SHA256;

use crate::Integrity;

#[derive(Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) struct ContentKey(pub(crate) [u8; Self::LEN]);

impl ContentKey {
    pub(crate) const LEN: usize = 16;

    /// `name` without the `_<32 hex>` that it may end in.
    pub(crate) fn strip_from(name: &[u8]) -> &[u8] {
        match name.split_last_chunk::<{ 1 + 2 * ContentKey::LEN }>() {
            Some((rest, [b'_', key @ ..]))
                if key.iter().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) =>
            {
                rest
            }
            _ => name,
        }
    }

    /// For a tarball that is known to hash to `integrity`. `None` if that holds no hash.
    pub(crate) fn verified(integrity: &Integrity) -> Option<Self> {
        integrity.slice().first_chunk().copied().map(Self)
    }

    /// For whatever `url` served: there is no `integrity`, or `--no-verify` left it unchecked.
    pub(crate) fn unverified(url: &[u8], integrity: &Integrity) -> Self {
        let mut hasher = KeyHasher::new(b"unverified");
        hasher.field(url);
        hasher.field(integrity.slice());
        hasher.finish()
    }

    pub(crate) fn to_hex(self) -> String {
        format!("{:032x}", u128::from_be_bytes(self.0))
    }
}

/// SHA-256 of a list of length-prefixed fields.
pub(crate) struct KeyHasher(SHA256);

impl KeyHasher {
    pub(crate) fn new(purpose: &[u8]) -> Self {
        let mut hasher = Self(SHA256::init());
        hasher.field(purpose);
        hasher
    }

    pub(crate) fn field(&mut self, bytes: &[u8]) {
        self.0.update(&(bytes.len() as u64).to_le_bytes());
        self.0.update(bytes);
    }

    pub(crate) fn finish(mut self) -> ContentKey {
        let mut digest = [0; 32];
        self.0.r#final(&mut digest);
        ContentKey(core::array::from_fn(|i| digest[i]))
    }
}
