use core::ops::{Deref, DerefMut};

use bun_core::vec::BorrowedCursor;
use bun_core::{secure_zero, secure_zero_uninit};

/// Bytes that are zeroed when they are dropped. It cannot grow, which would leave a copy behind, and
/// has no `Debug`, `Clone` or `PartialEq`.
#[derive(Default)]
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
        bun_core::vec::try_zeroed(len).ok().map(Self)
    }

    pub fn try_concat(parts: &[&[u8]]) -> Option<Self> {
        Self::try_padded(parts, 0, parts.iter().map(|it| it.len()).sum())
    }

    pub fn try_copy(bytes: &[u8]) -> Option<Self> {
        Self::try_concat(&[bytes])
    }

    pub fn try_random(len: usize) -> Option<Self> {
        let mut secret = Self::try_zeroed(len)?;
        crate::rand_bytes(&mut secret);
        Some(secret)
    }

    pub fn try_with_capacity(capacity: usize) -> Option<Self> {
        let mut bytes = Vec::new();
        bytes.try_reserve_exact(capacity).ok()?;
        Some(Self(bytes))
    }

    /// [`append_with`](bun_core::vec::append_with)
    pub fn append_with<R>(
        &mut self,
        max: usize,
        fill: impl FnOnce(BorrowedCursor<'_, u8>) -> R,
    ) -> R {
        bun_core::vec::append_with(&mut self.0, max, fill)
    }

    /// `None` if there is no memory, or if `fill` returns `false`.
    #[inline]
    pub fn try_new_with(
        capacity: usize,
        fill: impl FnOnce(BorrowedCursor<'_, u8>) -> bool,
    ) -> Option<Self> {
        let mut secret = Self::try_with_capacity(capacity)?;
        secret.append_with(capacity, fill).then_some(secret)
    }

    #[must_use]
    pub fn truncated(mut self, len: usize) -> Self {
        if len < self.0.len() {
            secure_zero(&mut self.0[len..]);
            self.0.truncate(len);
        }
        self
    }

    /// Stays as it is if there is no memory for the copy.
    pub fn shrink_if_half_unused(&mut self) {
        if self.0.len() < self.0.capacity() / 2
            && let Some(copy) = Self::try_copy(self)
        {
            *self = copy;
        }
    }

    pub fn into_vec_without_zeroing(mut self) -> Vec<u8> {
        core::mem::take(&mut self.0)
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
        self.0.clear();
        secure_zero_uninit(self.0.spare_capacity_mut());
    }
}
