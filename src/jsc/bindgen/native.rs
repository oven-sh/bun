//! What is generated for `b.native` calls these. To C++ an `Rc<T>` is the address of the `T`.

use core::ffi::c_void;
use core::mem::ManuallyDrop;
use std::rc::{Rc, Weak};

/// C++ takes the ref over.
#[inline]
pub fn leak<T>(object: Rc<T>) -> *const c_void {
    Rc::into_raw(object).cast()
}

/// # Safety
/// `object` came from [`leak`] on this thread, and a ref is held for `'a`.
#[inline]
pub unsafe fn borrow<'a, T>(object: *const c_void) -> &'a T {
    // SAFETY: fn contract.
    unsafe { &*object.cast() }
}

/// # Safety
/// `object` came from [`leak`] on this thread, and a ref is held.
#[inline]
pub unsafe fn share<T>(object: *const c_void) -> Rc<T> {
    // SAFETY: fn contract.
    unsafe {
        add_ref::<T>(object);
        Rc::from_raw(object.cast())
    }
}

/// # Safety
/// As [`share`].
#[inline]
pub unsafe fn add_ref<T>(object: *const c_void) {
    // SAFETY: fn contract.
    unsafe { Rc::increment_strong_count(object.cast::<T>()) }
}

/// # Safety
/// As [`share`], and the caller gives that ref up.
#[inline]
pub unsafe fn release<T>(object: *const c_void) {
    // SAFETY: fn contract.
    unsafe { Rc::decrement_strong_count(object.cast::<T>()) }
}

/// # Safety
/// As [`share`].
#[inline]
pub unsafe fn add_weak_ref<T>(object: *const c_void) {
    // SAFETY: fn contract.
    let _ = Rc::downgrade(&unsafe { share::<T>(object) }).into_raw();
}

/// # Safety
/// The caller gives up what it got from [`add_weak_ref`], on this thread.
#[inline]
pub unsafe fn release_weak<T>(object: *const c_void) {
    // SAFETY: fn contract.
    drop(unsafe { Weak::from_raw(object.cast::<T>()) });
}

/// # Safety
/// The caller has what it got from [`add_weak_ref`], on this thread.
#[inline]
pub unsafe fn is_alive<T>(object: *const c_void) -> bool {
    // SAFETY: fn contract.
    ManuallyDrop::new(unsafe { Weak::from_raw(object.cast::<T>()) }).strong_count() > 0
}
