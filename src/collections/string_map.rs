//! A `StringArrayHashMap<Box<[u8]>>` plus a `dupe_keys` flag controlling
//! whether `insert` clones the key bytes. Values are always cloned.

use bun_alloc::AllocError;

use crate::array_hash_map::StringArrayHashMap;

pub struct StringMap {
    pub(crate) map: StringArrayHashMap<Box<[u8]>>,
    pub dupe_keys: bool,
}

impl StringMap {
    pub fn init(dupe_keys: bool) -> Self {
        Self {
            map: StringArrayHashMap::default(),
            dupe_keys,
        }
    }

    #[inline]
    pub fn keys(&self) -> &[Box<[u8]>] {
        self.map.keys()
    }

    #[inline]
    pub fn values(&self) -> &[Box<[u8]>] {
        self.map.values()
    }

    #[inline]
    pub fn count(&self) -> usize {
        self.map.count()
    }

    /// Dupe `value`; `key` is duped on miss regardless (`Box<[u8]>` forces a
    /// copy), so the `dupe_keys` flag is kept for API parity only.
    pub fn insert(&mut self, key: &[u8], value: &[u8]) -> Result<(), AllocError> {
        let _ = self.dupe_keys;
        self.map.put(key, Box::from(value))
    }

    /// Alias for [`insert`](Self::insert).
    #[inline]
    pub fn put(&mut self, key: &[u8], value: &[u8]) -> Result<(), AllocError> {
        self.insert(key, value)
    }

    // `deinit` → Drop on the inner Vecs.
}
