/// A vector with indices of 32 bits.
#[derive(Clone)]
pub(crate) struct UVec<T>(Vec<T>);

impl<T> Default for UVec<T> {
    fn default() -> Self {
        UVec(Vec::new())
    }
}

impl<T: Copy> UVec<T> {
    pub(crate) fn new(capacity: usize) -> Self {
        UVec(Vec::with_capacity(capacity))
    }
    pub(crate) fn with_first(capacity: usize, first: T) -> Self {
        let mut v = Self::new(capacity);
        v.push(first);
        v
    }
    #[inline(always)]
    pub(crate) fn push(&mut self, v: T) {
        self.0.push(v);
    }
    #[inline(always)]
    pub(crate) fn add(&mut self, v: T) -> u32 {
        let at = self.n();
        self.0.push(v);
        at
    }
    #[inline(always)]
    pub(crate) fn pop(&mut self) -> T {
        self.0.pop().expect("is not empty")
    }
    #[inline(always)]
    pub(crate) fn last(&mut self) -> &mut T {
        self.0.last_mut().expect("is not empty")
    }
    #[inline(always)]
    pub(crate) fn n(&self) -> u32 {
        self.0.len() as u32
    }
    #[inline(always)]
    pub(crate) fn truncate(&mut self, n: u32) {
        self.0.truncate(n as usize);
    }
    #[inline(always)]
    pub(crate) fn clear(&mut self) {
        self.0.clear();
    }
    pub(crate) fn fill(&mut self, n: usize, v: T) {
        self.0.clear();
        self.0.resize(n, v);
    }
    pub(crate) fn reserve(&mut self, more: usize) {
        self.0.reserve(more);
    }
    pub(crate) fn resize(&mut self, n: u32, v: T) {
        self.0.resize(n as usize, v);
    }
    #[inline(always)]
    pub(crate) fn extend(&mut self, s: &[T]) {
        self.0.extend_from_slice(s);
    }
    #[inline(always)]
    pub(crate) fn extend_from_within(&mut self, a: u32, b: u32) {
        self.0.extend_from_within(a as usize..b as usize);
    }
    #[inline(always)]
    pub(crate) fn slice(&self, a: u32, b: u32) -> &[T] {
        &self.0[a as usize..b as usize]
    }
    #[inline(always)]
    pub(crate) fn slice_mut(&mut self, a: u32, b: u32) -> &mut [T] {
        &mut self.0[a as usize..b as usize]
    }
    #[inline(always)]
    pub(crate) fn all(&self) -> &[T] {
        &self.0
    }
    #[inline(always)]
    pub(crate) fn all_mut(&mut self) -> &mut [T] {
        &mut self.0
    }
    #[inline(always)]
    pub(crate) fn len(&self) -> usize {
        self.0.len()
    }
    #[inline(always)]
    pub(crate) fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl<T> std::ops::Index<u32> for UVec<T> {
    type Output = T;
    #[inline(always)]
    fn index(&self, i: u32) -> &T {
        &self.0[i as usize]
    }
}
impl<T> std::ops::IndexMut<u32> for UVec<T> {
    #[inline(always)]
    fn index_mut(&mut self, i: u32) -> &mut T {
        &mut self.0[i as usize]
    }
}

#[inline(always)]
pub(crate) fn align_up(n: u64, a: u64) -> u64 {
    (n + a - 1) & !(a - 1)
}

/// The `N` bytes at `at`.
#[inline(always)]
pub(crate) fn chunk<const N: usize>(bytes: &[u8], at: usize) -> &[u8; N] {
    bytes[at..at + N].as_array().expect("has N bytes")
}

#[inline(always)]
pub(crate) fn chunk_mut<const N: usize>(bytes: &mut [u8], at: usize) -> &mut [u8; N] {
    bytes[at..at + N].as_mut_array().expect("has N bytes")
}

pub(crate) const fn index_of(names: &[&str], name: &str) -> usize {
    let mut i = 0;
    while !names[i].eq_ignore_ascii_case(name) {
        i += 1;
    }
    i
}

/// A stable sort of less than `1 << 24` indices by keys of 40 bits, which all callers share.
pub(crate) fn sort_indices(indices: &mut [usize], key: &dyn Fn(usize) -> u64) {
    let mut keys: Vec<u64> = indices.iter().map(|&i| key(i) << 24 | i as u64).collect();
    keys.sort_unstable();
    for (index, key) in indices.iter_mut().zip(keys) {
        *index = key as usize & 0xff_ffff;
    }
}

pub(crate) fn lossy(s: &[u8]) -> String {
    bstr::BStr::new(s).to_string()
}
