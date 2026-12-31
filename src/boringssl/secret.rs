use core::ops::{Deref, DerefMut};

unsafe extern "C" {
    fn OPENSSL_cleanse(ptr: *mut u8, len: usize);
}

/// Bytes that are zeroed when they are dropped. It cannot grow, which would leave a copy behind, and
/// has no `Debug`, `Clone` or `PartialEq`.
pub struct Secret(Vec<u8>);

impl Secret {
    /// `len` bytes: `parts`, which are no more than that, and then `padding`.
    pub fn try_padded(parts: &[&[u8]], padding: u8, len: usize) -> Option<Self> {
        let mut bytes = Vec::new();
        bytes.try_reserve_exact(len).ok()?;
        for part in parts {
            assert!(part.len() <= len - bytes.len());
            bytes.extend_from_slice(part);
        }
        bytes.resize(len, padding);
        Some(Self(bytes))
    }

    pub fn try_zeroed(len: usize) -> Option<Self> {
        Self::try_padded(&[], 0, len)
    }

    pub fn try_concat(parts: &[&[u8]]) -> Option<Self> {
        Self::try_padded(parts, 0, parts.iter().map(|it| it.len()).sum())
    }

    pub fn try_copy(bytes: &[u8]) -> Option<Self> {
        Self::try_concat(&[bytes])
    }

    pub fn try_random(len: usize) -> Option<Self> {
        let mut secret = Self::try_zeroed(len)?;
        bun_boringssl_sys::rand_bytes(&mut secret);
        Some(secret)
    }

    /// What is cut off is zeroed now: the rest can become a key, and live long.
    #[must_use]
    pub fn truncated(mut self, len: usize) -> Self {
        if let Some(rest @ [_, ..]) = self.0.get_mut(len..) {
            // SAFETY: a slice.
            unsafe { OPENSSL_cleanse(rest.as_mut_ptr(), rest.len()) }
        }
        self.0.truncate(len);
        self
    }
}

impl From<Vec<u8>> for Secret {
    fn from(bytes: Vec<u8>) -> Self {
        Self(bytes)
    }
}

impl Deref for Secret {
    type Target = [u8];
    fn deref(&self) -> &[u8] {
        &self.0
    }
}

impl DerefMut for Secret {
    fn deref_mut(&mut self) -> &mut [u8] {
        &mut self.0
    }
}

impl Drop for Secret {
    fn drop(&mut self) {
        // SAFETY: all of the allocation of a `Vec`.
        unsafe { OPENSSL_cleanse(self.0.as_mut_ptr(), self.0.capacity()) }
    }
}
