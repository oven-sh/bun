use core::mem::ManuallyDrop;
use core::ops::{Deref, DerefMut};
use std::sync::Arc;

use bun_alloc::AllocError;

use crate::HashTable;

/// A [`HashTable`] whose clones, once it is shared, are only copied when they are changed.
#[derive(Default)]
pub struct CopyOnWrite {
    /// With `shared`, this has the same bits and owns nothing, so a reader need not tell the two apart.
    table: ManuallyDrop<HashTable>,
    shared: Option<Arc<HashTable>>,
}

impl CopyOnWrite {
    fn alias_of(shared: Arc<HashTable>) -> Self {
        Self {
            // SAFETY: `shared` keeps the storage alive, and neither table is changed while it does.
            table: unsafe {
                Arc::as_ptr(&shared)
                    .cast::<ManuallyDrop<HashTable>>()
                    .read()
            },
            shared: Some(shared),
        }
    }

    pub fn share(&mut self) {
        if self.shared.is_none() {
            *self = Self::alias_of(Arc::new(core::mem::take(&mut *self.table)));
        }
    }

    pub(crate) fn try_clone(&self) -> Result<Self, AllocError> {
        match &self.shared {
            Some(shared) => Ok(Self::alias_of(Arc::clone(shared))),
            None => HashTable::clone(&self.table).map(Self::from),
        }
    }
}

impl From<HashTable> for CopyOnWrite {
    fn from(table: HashTable) -> Self {
        Self {
            table: ManuallyDrop::new(table),
            shared: None,
        }
    }
}

impl Deref for CopyOnWrite {
    type Target = HashTable;

    #[inline]
    fn deref(&self) -> &HashTable {
        &self.table
    }
}

impl DerefMut for CopyOnWrite {
    #[inline]
    fn deref_mut(&mut self) -> &mut HashTable {
        #[cold]
        fn copy(this: &mut CopyOnWrite) {
            *this = bun_core::handle_oom(HashTable::clone(&this.table)).into();
        }
        if self.shared.is_some() {
            copy(self);
        }
        &mut self.table
    }
}

impl Drop for CopyOnWrite {
    fn drop(&mut self) {
        if self.shared.is_none() {
            // SAFETY: the table is this one's own, and is not used again.
            unsafe { ManuallyDrop::drop(&mut self.table) };
        }
    }
}
