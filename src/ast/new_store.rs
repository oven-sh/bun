//! This "Store" is a specialized memory allocation strategy very similar to an
//! arena, used for allocating expression and statement nodes during JavaScript
//! parsing and visiting. Allocations are grouped into large blocks, where each
//! block is treated as a fixed-buffer arena. When a block runs out of
//! space, a new one is created; all blocks are joined as a linked list.
//!
//! Similarly to an arena, you can call .reset() to reset state, reusing memory
//! across operations.

/// Compile-time membership check for
/// the type list of a `new_store!`-generated store.
///
/// `new_store!` implements this for every `$T` in its list (with `S` = the
/// generated `Store` type), and bounds `Store::allocate`/`Store::append` (and
/// the `thread_local_ast_store!` front-end `append`) on it. Allocating a type
/// the store was not declared with is therefore a compile error.
pub trait StoredIn<S>: sealed::Sealed<S> {}

#[doc(hidden)]
pub mod sealed {
    /// Sealing supertrait — only `new_store!` expansions implement it.
    pub trait Sealed<S> {}
}

/// Rust cannot take a slice of types as a generic parameter, and the body
/// derives array sizes and alignment from that list (which would require
/// `generic_const_exprs`). Per PORTING.md this falls under the
/// `macro_rules!` type-generator exception: heterogeneous type-list
/// iteration that determines struct layout.
///
/// Usage: `new_store!(ExprStore, [EArray, EBinary, /* ... */], 256);`
/// emits `pub mod ExprStore { pub struct Store { ... } /* Block, ... */ }`.
#[macro_export]
macro_rules! new_store {
    ($mod_name:ident, [$($T:ty),+ $(,)?], $count:expr) => {
        pub mod $mod_name {
            #[allow(unused_imports)]
            use super::*;
            use ::bun_ptr::{AliasableBox, CellExt as _, OptionCellExt as _};
            use ::core::cell::Cell;
            use ::core::mem::{align_of, size_of, MaybeUninit};
            use ::core::ptr::{addr_of_mut, NonNull};

            const LARGEST_SIZE: usize = {
                let sizes = [$(size_of::<$T>()),+];
                let mut largest_size = 0;
                let mut i = 0;
                while i < sizes.len() {
                    assert!(sizes[i] > 0, "NewStore does not support 0 size type");
                    if sizes[i] > largest_size { largest_size = sizes[i]; }
                    i += 1;
                }
                largest_size
            };
            const LARGEST_ALIGN: usize = {
                let aligns = [$(align_of::<$T>()),+];
                let mut largest_align = 1;
                let mut i = 0;
                while i < aligns.len() {
                    if aligns[i] > largest_align { largest_align = aligns[i]; }
                    i += 1;
                }
                largest_align
            };

            // Allocation goes through the global mimalloc allocator
            // (#[global_allocator]); Box/alloc use it.
            // The log scope is declared once at crate level:
            // `bun_output::declare_scope!(Store, hidden);`

            pub struct Store {
                /// Lazily-allocated head of the block chain — `None` until the
                /// first [`Store::allocate`]. Owns the entire `Box<Block>`
                /// `next`-linked list; [`Store::destroy`] walks it iteratively.
                head: Cell<Option<AliasableBox<Block>>>,
                /// Null unless created, dangling while `head` is `None`, else the block being filled.
                current: Cell<*mut Block>,
            }

            // `buffer` needs `align(LARGEST_ALIGN)` but `#[repr(align(N))]`
            // requires a literal. Over-approximate with align(16) — every AST payload
            // type is `<= 16` aligned (asserted below). Switch to a
            // `#[repr(C)] union AlignUnion { $($T),+ }` element type if a >16-aligned
            // payload is ever introduced.
            const _: () = assert!(LARGEST_ALIGN <= 16, "NewStore payload type with align>16; bump Block repr(align)");
            pub(crate) const BLOCK_SIZE: usize = LARGEST_SIZE * $count * 2;
            #[repr(C, align(16))]
            pub struct Block {
                buffer: [MaybeUninit<u8>; BLOCK_SIZE],
                bytes_used: BlockSize,
                next: Option<Box<Block>>,
            }

            // Only the types listed in this `new_store!`
            // invocation may be allocated from this store. `allocate`/`append`
            // are bounded on `StoredIn<Store>`, so an unsupported type is a
            // compile error.
            $(
                impl $crate::new_store::sealed::Sealed<Store> for $T {}
                impl $crate::new_store::StoredIn<Store> for $T {}
            )+

            impl Block {
                pub const SIZE: usize = BLOCK_SIZE;

                // PERF: could pick the smallest uN that fits; using u32 (Block::SIZE
                // for AST node stores fits comfortably). Profile.

                /// Initialize the non-buffer fields without touching the (large,
                /// `MaybeUninit`-wrapped) `buffer`.
                #[inline]
                pub fn zero(this: &mut MaybeUninit<Block>) {
                    let this = this.as_mut_ptr();
                    // SAFETY: `this` is a valid `MaybeUninit<Block>` allocation
                    // — non-null, aligned, writable. `addr_of_mut!` projects
                    // field pointers without forming a `&Block` to uninit data.
                    unsafe {
                        addr_of_mut!((*this).bytes_used).write(0);
                        addr_of_mut!((*this).next).write(None);
                    }
                }

                pub fn try_alloc<T>(block: &mut Block) -> Option<NonNull<T>> {
                    // Align `bytes_used` forward to `align_of::<T>()`.
                    let start = ((block.bytes_used as usize) + align_of::<T>() - 1)
                        & !(align_of::<T>() - 1);
                    if start + size_of::<T>() > block.buffer.len() {
                        return None;
                    }

                    block.bytes_used =
                        BlockSize::try_from(start + size_of::<T>()).unwrap();

                    let slot = &mut block.buffer[start..start + size_of::<T>()];
                    Some(NonNull::from(slot).cast::<T>())
                }

                /// Heap-allocate a Block without placing the (large) buffer on the stack.
                fn new_boxed() -> Box<Block> {
                    let mut b: Box<MaybeUninit<Block>> = Box::new_uninit();
                    Block::zero(&mut b);
                    // SAFETY: `zero` initialized every non-buffer field; `buffer` is
                    // `[MaybeUninit<u8>; _]` and is valid uninitialized.
                    unsafe { b.assume_init() }
                }
            }

            type BlockSize = u32;

            impl Store {
                pub(crate) const fn new() -> Store {
                    Store {
                        head: Cell::new(None),
                        current: Cell::new(::core::ptr::null_mut()),
                    }
                }

                pub(crate) fn create(&self) {
                    if !self.is_created() {
                        self.current.set(::core::ptr::dangling_mut());
                    }
                }

                pub(crate) fn is_created(&self) -> bool {
                    !self.current.get().is_null()
                }

                /// Frees the blocks in a loop, because the drop glue of `Box<Block>` recurses along `next`.
                pub(crate) fn destroy(&self) {
                    self.current.set(::core::ptr::null_mut());
                    let mut it = self.head.take().map(AliasableBox::into_box);
                    while let Some(mut block) = it {
                        #[cfg(debug_assertions)]
                        {
                            block.buffer = [MaybeUninit::new(0xAA); Block::SIZE];
                        }
                        it = block.next.take();
                        drop(block);
                    }
                }

                pub(crate) fn reset(&self) {
                    /* scoped_log elided — debug_logs feature only */

                    // Nothing was ever allocated on this thread — the first
                    // `Block` is still un-materialised (`head` is `None`; the
                    // next `allocate()` mallocs it). Equivalent to a fresh store.
                    let Some(mut head) = self.head.take() else {
                        return;
                    };

                    #[cfg(debug_assertions)]
                    {
                        // `next: Option<Box<Block>>` makes the chain a safe
                        // singly-linked list; walk it via `&mut` reborrows.
                        let mut it: Option<&mut Block> = Some(&mut *head);
                        while let Some(block) = it {
                            block.buffer = [MaybeUninit::new(0xAA); Block::SIZE];
                            it = block.next.as_deref_mut();
                        }
                    }

                    // Rewind to the head block; overflow blocks keep their stale
                    // `bytes_used` until `allocate()` advances onto them and
                    // zeroes them then (matches the pre-split behaviour).
                    head.bytes_used = 0;
                    self.current.set(head.as_ptr());
                    self.head.put_back(Some(head));
                }

                fn allocate<T: $crate::new_store::StoredIn<Store>>(&self) -> NonNull<T> {
                    debug_assert!(size_of::<T>() > 0); // don't allocate!

                    // Lazily materialise the first `Block` on first use — this is
                    // the only `~BLOCK_SIZE` allocation a never-written store
                    // would otherwise pay up front (see the `head` doc).
                    if self.head.is_none() {
                        assert!(self.is_created(), concat!(stringify!($mod_name), " must be init'd"));
                        let block = AliasableBox::from(Block::new_boxed());
                        self.current.set(block.as_ptr());
                        self.head.set(Some(block));
                    }

                    // SAFETY: `head` is `Some`, so `current` points into its chain. `Store` is `!Sync`,
                    // and nothing below calls `allocate`, `reset` or `destroy`.
                    let current: &mut Block = unsafe { &mut *self.current.get() };
                    if let Some(ptr) = Block::try_alloc::<T>(current) {
                        return ptr;
                    }

                    // The active block is full — advance to the next one,
                    // allocating it if the chain ends here.
                    let next_block: &mut Block = match &mut current.next {
                        Some(next) => {
                            next.bytes_used = 0;
                            next
                        }
                        slot @ None => slot.insert(Block::new_boxed()),
                    };
                    self.current.set(&raw mut *next_block);

                    // An empty block has room: `BLOCK_SIZE = LARGEST_SIZE * count * 2`.
                    Block::try_alloc::<T>(next_block).unwrap_or_else(|| unreachable!())
                }

                #[inline]
                pub(crate) fn append<T: $crate::new_store::StoredIn<Store>>(
                    &self,
                    data: T,
                ) -> NonNull<T> {
                    let ptr = self.allocate::<T>();
                    /* scoped_log elided — debug_logs feature only */
                    // SAFETY: `allocate` returned aligned, in-bounds, exclusive storage for T.
                    unsafe { ptr.as_ptr().write(data) };
                    ptr
                }

                // Type-list membership is enforced by the
                // `StoredIn<Store>` impls generated above `impl Block`.
            }
        }
    };
}

// ───────────────────────────────────────────────────────────────────────────
// thread_local_ast_store! — the per-thread *front-end* wrapper around a
// `new_store!`-generated slab.
//
// `Expr` and `Stmt` each need the same `#[thread_local]` slot and fns. The two hand-written copies in
// expr.rs / stmt.rs were byte-for-byte twins modulo the backing type and the
// "Expr"/"Stmt" panic-string label. This macro stamps out one
// `pub mod Store { … }` per call site so the duplication lives here once.
//
// Why a macro and not a generic struct: `#[thread_local] static` cannot be
// generic over `T`, so a `struct Front<B>` with `static INSTANCE: B`
// is rejected; the storage must be monomorphised at the item level.
//
// Usage (inside `pub mod data { use super::*; … }`):
//   crate::thread_local_ast_store!(expr_store::Store, "Expr");
//
// Expects in scope via `use super::*;`: the `$Backing` path and a
// `type Disabler = DebugOnlyDisabler<…>;` alias for the debug re-entrancy
// guard called from `append()`.
#[macro_export]
macro_rules! thread_local_ast_store {
    ($Backing:path, $label:literal) => {
        #[allow(non_snake_case)]
        pub mod Store {
            use super::*;
            use $crate::ast_memory_allocator::{NODE_ARENA, has_node_arena};
            type Backing = $Backing;

            // A bare `__thread` slot: the `LocalKey` wrapper of `thread_local!` shows up in parser profiles.
            #[thread_local]
            static INSTANCE: Backing = Backing::new();

            pub fn create() {
                if has_node_arena() {
                    return;
                }
                INSTANCE.create();
            }

            /// create || reset
            pub(crate) fn begin() {
                if has_node_arena() {
                    return;
                }
                INSTANCE.create();
                INSTANCE.reset();
            }

            pub fn reset() {
                if has_node_arena() {
                    return;
                }
                assert!(
                    INSTANCE.is_created(),
                    concat!($label, " Store::reset: not created")
                );
                INSTANCE.reset();
            }

            pub fn deinit() {
                if has_node_arena() {
                    return;
                }
                INSTANCE.destroy();
            }

            #[inline]
            pub(crate) fn assert() {
                if cfg!(debug_assertions) {
                    if !INSTANCE.is_created() && !has_node_arena() {
                        unreachable!("Store must be init'd");
                    }
                }
            }

            // A copy for each place that makes a node adds up in the binary.
            #[cfg_attr(not(bun_asan), inline(never))]
            // ASAN gives the `value` of each call its own stack slot, in the parser's recursive frames.
            #[cfg_attr(bun_asan, inline)]
            pub fn append<T: $crate::new_store::StoredIn<Backing>>(
                value: T,
            ) -> $crate::StoreRef<T> {
                // SAFETY: an arena stays in place from `push`/`enter` until `pop`/`Scope::exit` overwrites
                // `NODE_ARENA`, and scopes exit in reverse order.
                if let Some(arena) = unsafe { NODE_ARENA.get().as_ref() } {
                    return $crate::StoreRef::from_bump(arena.alloc(value));
                }
                Disabler::assert();
                // The slab returns stable addresses until reset().
                $crate::StoreRef::from_non_null(INSTANCE.append(value))
            }
        }
    };
}

#[cfg(test)]
mod tests {
    use crate::S;
    use crate::stmt::stmt_store::{BLOCK_SIZE, Store};

    #[test]
    fn appends_fill_new_blocks_and_reuse_them_after_reset() {
        let store = Store::new();
        store.create();
        let [first, second] = [(); 2].map(|()| {
            let slots: Vec<_> = (0..=2 * BLOCK_SIZE / size_of::<S::Import>())
                .map(|_| store.append(S::Import::default()))
                .collect();
            store.reset();
            slots
        });
        assert_eq!(first, second);
        store.destroy();
    }
}
