//! Thread-locals of a JS thread, which it shares with the Python threads that take turns with it in its VM.

use core::cell::{Cell, RefCell};
use core::ffi::c_void;
use core::ptr;
use core::sync::atomic::{AtomicU8, Ordering};

type Destroy = unsafe extern "C" fn(*mut c_void);

pub struct Table([Cell<(*mut c_void, Option<Destroy>)>; 32]);

struct Owner(*mut Table);

impl Drop for Owner {
    fn drop(&mut self) {
        // SAFETY: `own_table` made the box, and the threads that shared it no longer run in the VM.
        let table = unsafe { crate::heap::take(self.0) };
        for slot in &table.0 {
            if let (value, Some(destroy)) = slot.get() {
                // SAFETY: `value` is what the `create` that came with `destroy` returned.
                unsafe { destroy(value) };
                slot.set((ptr::null_mut(), None));
            }
        }
        TABLE.set(ptr::null());
    }
}

#[thread_local]
static TABLE: Cell<*const Table> = Cell::new(ptr::null());

thread_local!(static OWNER: Cell<Option<Owner>> = const { Cell::new(None) });

#[cold]
fn own_table() -> *const Table {
    let table = Table([const { Cell::new((ptr::null_mut(), None)) }; 32]);
    let table = crate::heap::into_raw(Box::new(table));
    let _ = OWNER.try_with(|owner| owner.set(Some(Owner(table))));
    TABLE.set(table);
    table
}

pub fn prepare_to_share() {
    if TABLE.get().is_null() {
        own_table();
    }
}

/// # Safety
/// `table` is null or that of a thread that outlives the exchange and does not use it meanwhile.
pub unsafe fn swap(table: &mut *const Table) {
    *table = TABLE.replace(*table);
}

#[cold]
fn fill(index: &AtomicU8, create: extern "C" fn() -> *mut c_void, destroy: Destroy) -> *mut c_void {
    static LAST: AtomicU8 = AtomicU8::new(0);
    static LOCK: crate::Mutex<()> = crate::Mutex::new(());
    prepare_to_share();
    {
        let _guard = LOCK.lock();
        if index.load(Ordering::Relaxed) == 0 {
            index.store(LAST.fetch_add(1, Ordering::Relaxed) + 1, Ordering::Relaxed);
        }
    }
    let value = create();
    // SAFETY: see `swap`.
    let table = unsafe { &*TABLE.get() };
    table.0[usize::from(index.load(Ordering::Relaxed))].set((value, Some(destroy)));
    value
}

/// Null if there is no value yet.
#[inline]
fn find(index: &AtomicU8) -> *mut c_void {
    // SAFETY: see `swap`.
    match unsafe { TABLE.get().as_ref() } {
        Some(table) => {
            table.0[usize::from(index.load(Ordering::Relaxed)) % 32]
                .get()
                .0
        }
        None => ptr::null_mut(),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn Bun__vmLocal(
    index: &AtomicU8,
    create: extern "C" fn() -> *mut c_void,
    destroy: Destroy,
) -> *mut c_void {
    match find(index) {
        value if value.is_null() => fill(index, create, destroy),
        value => value,
    }
}

pub struct VmLocal<T> {
    index: AtomicU8,
    create: extern "C" fn() -> *mut c_void,
    value: core::marker::PhantomData<fn() -> T>,
}

impl<T> VmLocal<T> {
    /// # Safety
    /// `create` returns a `Box<T>`.
    #[doc(hidden)]
    pub const unsafe fn new(create: extern "C" fn() -> *mut c_void) -> Self {
        Self {
            index: AtomicU8::new(0),
            create,
            value: core::marker::PhantomData,
        }
    }

    #[inline]
    pub fn with<R>(&'static self, f: impl FnOnce(&T) -> R) -> R {
        unsafe extern "C" fn destroy<T>(value: *mut c_void) {
            // SAFETY: see `new`.
            unsafe { crate::heap::destroy(value.cast::<T>()) }
        }
        let mut value = find(&self.index);
        if value.is_null() {
            value = fill(&self.index, self.create, destroy::<T>);
        }
        // SAFETY: a `Box<T>` that lives as long as the table.
        f(unsafe { &*value.cast::<T>() })
    }
}

impl<T> VmLocal<Cell<T>> {
    #[inline]
    pub fn get(&'static self) -> T
    where
        T: Copy,
    {
        self.with(Cell::get)
    }

    #[inline]
    pub fn set(&'static self, value: T) {
        self.with(|cell| cell.set(value));
    }

    #[inline]
    pub fn take(&'static self) -> T
    where
        T: Default,
    {
        self.with(Cell::take)
    }
}

impl<T> VmLocal<RefCell<T>> {
    #[inline]
    pub fn with_borrow<R>(&'static self, f: impl FnOnce(&T) -> R) -> R {
        self.with(|cell| f(&cell.borrow()))
    }

    #[inline]
    pub fn with_borrow_mut<R>(&'static self, f: impl FnOnce(&mut T) -> R) -> R {
        self.with(|cell| f(&mut cell.borrow_mut()))
    }
}

/// `thread_local!` for what belongs to the VM of a thread.
#[macro_export]
macro_rules! vm_local {
    ($($(#[$attribute:meta])* $visibility:vis static $name:ident: $type:ty = $value:expr;)*) => {$(
        $(#[$attribute])*
        $visibility static $name: $crate::vm_local::VmLocal<$type> = {
            extern "C" fn create() -> *mut ::core::ffi::c_void {
                $crate::heap::into_raw(::std::boxed::Box::<$type>::new($value)).cast()
            }
            // SAFETY: `create` returns a box of the type.
            unsafe { $crate::vm_local::VmLocal::new(create) }
        };
    )*};
}
