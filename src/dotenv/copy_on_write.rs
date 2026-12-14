use core::mem::ManuallyDrop;
use core::ops::{Deref, DerefMut};
use std::sync::Arc;

use bun_alloc::AllocError;

use crate::HashTable;

/// A [`HashTable`] whose clones, once it is shared, are only copied when they are changed.
#[derive(Default)]
pub struct CopyOnWrite {
    /// With `is_alias`, this has the bits of `shared` and owns nothing, so a reader need not tell the two apart.
    table: ManuallyDrop<HashTable>,
    /// Kept after the copy: `Bun.spawn()` borrows `PATH` while script can change other variables.
    shared: Option<Arc<HashTable>>,
    is_alias: bool,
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
            is_alias: true,
        }
    }

    pub fn share(&mut self) {
        if !self.is_alias {
            *self = Self::alias_of(Arc::new(core::mem::take(&mut *self.table)));
        }
    }

    pub(crate) fn try_clone(&self) -> Result<Self, AllocError> {
        match &self.shared {
            Some(shared) if self.is_alias => Ok(Self::alias_of(Arc::clone(shared))),
            _ => HashTable::clone(&self.table).map(Self::from),
        }
    }
}

impl From<HashTable> for CopyOnWrite {
    fn from(table: HashTable) -> Self {
        Self {
            table: ManuallyDrop::new(table),
            shared: None,
            is_alias: false,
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
            this.table = ManuallyDrop::new(bun_core::handle_oom(HashTable::clone(&this.table)));
            this.is_alias = false;
        }
        if self.is_alias {
            copy(self);
        }
        &mut self.table
    }
}

impl Drop for CopyOnWrite {
    fn drop(&mut self) {
        if !self.is_alias {
            // SAFETY: the table is this one's own, and is not used again.
            unsafe { ManuallyDrop::drop(&mut self.table) };
        }
    }
}
