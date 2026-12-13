use core::marker::PhantomData;
use core::mem::MaybeUninit;

use bun_alloc::AllocError;
use bun_core::ffi::FfiSlice;

use crate::bindgen::{JsHandle, JsLocal};
use crate::virtual_machine::VirtualMachine;
use crate::{JSValue, VM};

bun_opaque::opaque_handle! {
    /// `Bun::MarkedList`.
    pub(crate) struct RawMarkedList;
}

unsafe extern "C" {
    fn Bun__MarkedList__construct(local: *mut RawMarkedList, vm: &VM);
    fn Bun__MarkedList__destroy(list: *mut RawMarkedList);
    safe fn Bun__MarkedList__push(list: &RawMarkedList, value: JSValue);
    safe fn Bun__MarkedList__tryPush(list: &RawMarkedList, value: JSValue) -> bool;
    safe fn Bun__MarkedList__pushEmpty(list: &RawMarkedList, count: usize);
    safe fn Bun__MarkedList__size(list: &RawMarkedList) -> usize;
    safe fn Bun__MarkedList__data(list: &RawMarkedList) -> *mut JSValue;
    safe fn Bun__MarkedList__truncate(list: &RawMarkedList, length: usize);
}

/// Room for a `Bun::MarkedList`.
type Storage = MaybeUninit<[usize; 21]>;

impl RawMarkedList {
    /// # Safety
    /// The list is not changed while the result is in use.
    #[inline]
    unsafe fn as_slice(&self) -> &[JSValue] {
        let (data, size) = (Bun__MarkedList__data(self), Bun__MarkedList__size(self));
        // SAFETY: it is never null, and that many have been written.
        unsafe { core::slice::from_raw_parts(data, size) }
    }
}

/// A list of handles of one type, which the collector sees. A slot can be empty.
pub struct MarkedList<'l, H>(&'l RawMarkedList, PhantomData<fn(H) -> H>);

impl<H> Clone for MarkedList<'_, H> {
    #[inline]
    fn clone(&self) -> Self {
        *self
    }
}
impl<H> Copy for MarkedList<'_, H> {}

impl<'l, H: JsHandle> MarkedList<'l, H> {
    #[inline]
    pub fn scope<R>(f: impl FnOnce(MarkedList<'_, H>) -> R) -> R {
        let mut storage = Storage::uninit();
        let list = storage.as_mut_ptr().cast();
        // SAFETY: a local is on the stack, which the collector scans. It stays where it is until it is destroyed.
        unsafe {
            Bun__MarkedList__construct(list, VirtualMachine::get().jsc_vm());
            scopeguard::defer! { Bun__MarkedList__destroy(list) }
            f(MarkedList(&*list, PhantomData))
        }
    }

    #[inline]
    pub fn push(self, value: H) {
        // SAFETY: it comes out as an `H` only.
        Bun__MarkedList__push(self.0, unsafe { value.into_raw() });
    }

    /// Leaves a slot for [`set`](Self::set).
    #[inline]
    pub fn push_empty(self) {
        Bun__MarkedList__push(self.0, JSValue::ZERO);
    }

    pub fn push_empty_slots(self, count: usize) {
        Bun__MarkedList__pushEmpty(self.0, count);
    }

    #[inline]
    #[expect(clippy::len_without_is_empty)]
    pub fn len(self) -> usize {
        Bun__MarkedList__size(self.0)
    }

    #[inline]
    pub fn get(self, index: usize) -> Option<H> {
        // SAFETY: the value is copied at once, and the list holds what `into_raw` made.
        unsafe {
            let value = *self.0.as_slice().get(index)?;
            (!value.is_empty()).then(|| H::from_raw(value))
        }
    }

    #[inline]
    pub fn set(self, index: usize, value: H) {
        assert!(index < self.len());
        // SAFETY: as in `push`. The collector reads the list while this thread is stopped.
        unsafe { *Bun__MarkedList__data(self.0).add(index) = value.into_raw() };
    }

    #[inline]
    pub fn truncate(self, length: usize) {
        Bun__MarkedList__truncate(self.0, length);
    }

    #[inline]
    pub fn position(self, address: usize) -> Option<usize> {
        // SAFETY: nothing here changes it.
        let all = unsafe { self.0.as_slice() };
        all.iter().position(|it| it.encoded() == address)
    }

    /// # Safety
    /// What is added to it is an `H`, and JavaScript does not get what is no JS value.
    #[inline]
    pub(crate) unsafe fn raw(self) -> &'l RawMarkedList {
        self.0
    }
}

/// A [`MarkedList`] without empty slots.
#[derive(Clone, Copy)]
pub struct MarkedValues<'l, 'a>(MarkedList<'l, JsLocal<'a>>);

impl<'a> MarkedValues<'_, 'a> {
    #[inline]
    pub fn scope<R>(f: impl FnOnce(MarkedValues<'_, 'a>) -> R) -> R {
        MarkedList::scope(|list| f(MarkedValues(list)))
    }

    #[inline]
    pub fn push(self, value: JsLocal<'a>) {
        self.0.push(value);
    }

    #[inline]
    pub fn try_push(self, value: JsLocal<'a>) -> Result<(), AllocError> {
        (Bun__MarkedList__tryPush(self.0.0, value.to_js()).then_some(())).ok_or(AllocError)
    }

    #[inline]
    #[expect(clippy::len_without_is_empty)]
    pub fn len(self) -> usize {
        self.0.len()
    }

    #[inline]
    pub fn get(self, index: usize) -> Option<JsLocal<'a>> {
        self.0.get(index)
    }

    #[inline]
    pub fn truncate(self, length: usize) {
        self.0.truncate(length);
    }

    /// Removes the values from `start` on, once `f` has read them and `padding` empty ones.
    ///
    /// # Safety
    /// `f` does not change the list.
    #[inline]
    pub(crate) unsafe fn take<R>(
        self,
        start: usize,
        padding: usize,
        f: impl FnOnce(&FfiSlice<'_, JSValue>) -> R,
    ) -> R {
        (0..padding).for_each(|_| self.0.push_empty());
        // SAFETY: forwarded.
        let result = f(&FfiSlice::new(unsafe { &self.0.0.as_slice()[start..] }));
        self.truncate(start);
        result
    }
}
