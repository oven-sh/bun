use crate::os::Region;
use std::alloc::{Layout, alloc, dealloc, handle_alloc_error, realloc};

unsafe extern "C" {
    pub(crate) fn strtod(s: *const u8, end: *mut *const u8) -> f64;
    pub(crate) fn strtof(s: *const u8, end: *mut *const u8) -> f32;
}

/// A vector of plain data. Indexing is checked only with debug assertions.
pub(crate) struct UVec<T: Copy> {
    pub(crate) ptr: *mut T,
    pub(crate) len: usize,
    pub(crate) cap: usize,
    region: Option<Region>,
}

impl<T: Copy> UVec<T> {
    pub(crate) fn new(cap: usize) -> Self {
        let cap = cap.max(4);
        let ptr = unsafe { alloc(Self::layout(cap)) };
        if ptr.is_null() {
            handle_alloc_error(Self::layout(cap));
        }
        UVec {
            ptr: ptr.cast::<T>(),
            len: 0,
            cap,
            region: None,
        }
    }
    pub(crate) fn with_first(cap: usize, first: T) -> Self {
        let mut v = Self::new(cap);
        v.push(first);
        v
    }
    fn layout(cap: usize) -> Layout {
        Layout::array::<T>(cap).expect("indices have 32 bits")
    }
    /// `n` elements, all zero, that never move.
    pub(crate) fn reserved(n: usize) -> Self {
        let Some(region) = Region::new(n * size_of::<T>()) else {
            crate::program::fail_with("could not reserve address space for the C compiler".into())
        };
        UVec {
            ptr: region.ptr.cast::<T>(),
            len: n,
            cap: n,
            region: Some(region),
        }
    }
    #[cold]
    #[inline(never)]
    fn grow(&mut self, need: usize) {
        if self.region.is_some() || need > u32::MAX as usize {
            crate::program::fail_with("the program is too large".into());
        }
        let cap = (self.cap * 2).max(need);
        let ptr = unsafe {
            realloc(
                self.ptr.cast::<u8>(),
                Self::layout(self.cap),
                Self::layout(cap).size(),
            )
        };
        if ptr.is_null() {
            handle_alloc_error(Self::layout(cap));
        }
        (self.ptr, self.cap) = (ptr.cast::<T>(), cap);
    }
    #[inline(always)]
    pub(crate) fn push(&mut self, v: T) {
        if self.len == self.cap {
            self.grow(self.len + 1);
        }
        unsafe { self.ptr.add(self.len).write(v) };
        self.len += 1;
    }
    #[inline(always)]
    pub(crate) fn add(&mut self, v: T) -> u32 {
        self.push(v);
        (self.len - 1) as u32
    }
    #[inline(always)]
    pub(crate) fn reserve(&mut self, n: usize) {
        if self.len + n > self.cap {
            self.grow(self.len + n);
        }
    }
    #[inline(always)]
    pub(crate) fn pop(&mut self) -> T {
        debug_assert!(self.len != 0);
        self.len -= 1;
        unsafe { *self.ptr.add(self.len) }
    }
    #[inline(always)]
    pub(crate) fn last(&mut self) -> &mut T {
        unsafe { &mut *self.ptr.add(self.len - 1) }
    }
    #[inline(always)]
    pub(crate) fn n(&self) -> u32 {
        self.len as u32
    }
    #[inline(always)]
    pub(crate) fn truncate(&mut self, n: u32) {
        self.len = n as usize;
    }
    pub(crate) fn fill(&mut self, n: usize, v: T) {
        self.len = 0;
        self.reserve(n);
        for i in 0..n {
            unsafe { self.ptr.add(i).write(v) };
        }
        self.len = n;
    }
    pub(crate) fn extend(&mut self, s: &[T]) {
        self.reserve(s.len());
        unsafe { std::ptr::copy_nonoverlapping(s.as_ptr(), self.ptr.add(self.len), s.len()) };
        self.len += s.len();
    }
    #[inline(always)]
    pub(crate) fn slice(&self, a: u32, b: u32) -> &'static [T] {
        debug_assert!(a <= b && b as usize <= self.len);
        unsafe { std::slice::from_raw_parts(self.ptr.add(a as usize), (b - a) as usize) }
    }
    pub(crate) fn slice_mut(&mut self, a: u32, b: u32) -> &'static mut [T] {
        unsafe { std::slice::from_raw_parts_mut(self.ptr.add(a as usize), (b - a) as usize) }
    }
    pub(crate) fn all(&self) -> &'static [T] {
        self.slice(0, self.n())
    }
}

impl<T: Copy> Drop for UVec<T> {
    fn drop(&mut self) {
        if self.region.is_none() {
            unsafe { dealloc(self.ptr.cast::<u8>(), Self::layout(self.cap)) }
        }
    }
}

impl<T: Copy> std::ops::Index<u32> for UVec<T> {
    type Output = T;
    #[inline(always)]
    fn index(&self, i: u32) -> &T {
        debug_assert!((i as usize) < self.len);
        unsafe { &*self.ptr.add(i as usize) }
    }
}
impl<T: Copy> std::ops::IndexMut<u32> for UVec<T> {
    #[inline(always)]
    fn index_mut(&mut self, i: u32) -> &mut T {
        debug_assert!((i as usize) < self.len);
        unsafe { &mut *self.ptr.add(i as usize) }
    }
}

#[inline(always)]
pub(crate) fn align_up(n: u64, a: u64) -> u64 {
    (n + a - 1) & !(a - 1)
}

pub(crate) const fn index_of(names: &[&str], name: &str) -> usize {
    let mut i = 0;
    while !names[i].eq_ignore_ascii_case(name) {
        i += 1;
    }
    i
}

pub(crate) fn lossy(s: &[u8]) -> String {
    bstr::BStr::new(s).to_string()
}
