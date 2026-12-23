use core::alloc::{Allocator, Layout};
use core::cell::Cell;
use core::mem::MaybeUninit;
use core::ops::Deref;
use core::ptr::NonNull;

use crate::{Arena, mimalloc};

/// Every block starts and ends at a multiple of this.
const ALIGN: usize = 8;
const MIN_REFILL_SIZE: usize = 256;
/// The longest block that `bun_malloc` serves from a slab.
const MAX_FIRST_CHUNK_SIZE: usize = 16 << 10;
/// Shorter chunks cause more cache misses in a walk that reads from two allocators.
const MAX_REFILL_SIZE: usize = 64 << 10;
const STACK_BUFFER_SIZE: usize = 4 << 10;

struct ChunkHeader {
    prev: Option<NonNull<ChunkHeader>>,
    chunk_size: usize,
}

const HEADER_SIZE: usize = size_of::<ChunkHeader>();
/// A longer block has a chunk of its own.
const MAX_BLOCK_SIZE_IN_SHARED_CHUNK: usize = MAX_FIRST_CHUNK_SIZE - HEADER_SIZE;

/// Bump allocation in chunks from `A`, which it frees on drop. It never drops the values in them.
pub struct BumpAlloc<A: Allocator> {
    alloc: A,
    cursor: Cell<*mut u8>,
    end: Cell<*mut u8>,
    newest_chunk: Cell<Option<NonNull<ChunkHeader>>>,
}

/// Where AST nodes and `AstArenaVec` buffers are allocated. It derefs to the backing arena for everything else.
pub struct AstArena<'a> {
    node_bump: BumpAlloc<&'a Arena>,
    /// A tree that is larger than the CPU cache is slower to walk if its lists are interleaved with its nodes.
    list_bump: BumpAlloc<&'a Arena>,
}

// SAFETY: the pointers lead only into chunks that this value owns, or a buffer that it borrows mutably.
unsafe impl<A: Allocator + Send> Send for BumpAlloc<A> {}

impl<A: Allocator> BumpAlloc<A> {
    pub const fn new_in(alloc: A) -> Self {
        BumpAlloc {
            alloc,
            cursor: Cell::new(core::ptr::without_provenance_mut(ALIGN)),
            end: Cell::new(core::ptr::without_provenance_mut(ALIGN)),
            newest_chunk: Cell::new(None),
        }
    }

    /// Unless there is something to fill already, allocates a chunk for `size` bytes, up to `MAX_FIRST_CHUNK_SIZE`.
    pub fn reserve_first_chunk(&self, size: usize) {
        if !cfg!(bun_asan) && self.is_cursor_unset() {
            let size = size.min(MAX_FIRST_CHUNK_SIZE - HEADER_SIZE);
            self.refill(HEADER_SIZE + size.next_multiple_of(ALIGN));
        }
    }

    fn is_cursor_unset(&self) -> bool {
        self.cursor.get().addr() == ALIGN
    }

    fn newest_chunk_header(&self) -> Option<&ChunkHeader> {
        let chunk = self.newest_chunk.get()?;
        // SAFETY: `alloc_chunk` initialized the header, and only `drop` frees it.
        Some(unsafe { chunk.as_ref() })
    }

    #[inline]
    #[allow(clippy::mut_from_ref)]
    pub fn bump_alloc<T>(&self, value: T) -> &mut T {
        self.bump_alloc_uninit_slice(1)[0].write(value)
    }

    #[inline]
    #[allow(clippy::mut_from_ref)]
    pub fn bump_alloc_uninit_slice<T>(&self, len: usize) -> &mut [MaybeUninit<T>] {
        const { assert!(align_of::<T>() <= ALIGN) };
        let layout = Layout::array::<T>(len).unwrap_or_else(|_| crate::out_of_memory());
        // SAFETY: the block is long enough, aligned, disjoint from every other block, and lives as long as `self`.
        unsafe { core::slice::from_raw_parts_mut(self.alloc_bytes(layout.size()).cast(), len) }
    }

    /// `size` is at most `isize::MAX`.
    #[inline]
    fn alloc_bytes(&self, size: usize) -> *mut u8 {
        let size = size.next_multiple_of(ALIGN);
        let start = self.cursor.get();
        if !self.fits_in_shared_chunk(start, size) {
            return self.alloc_bytes_slow(size);
        }
        self.cursor.set(start.wrapping_add(size));
        start
    }

    fn fits_in_shared_chunk(&self, start: *mut u8, size: usize) -> bool {
        // The sum cannot wrap: `size` is capped, and no x64 or arm64 user address is within the cap of `usize::MAX`.
        size <= MAX_BLOCK_SIZE_IN_SHARED_CHUNK && start.wrapping_add(size) <= self.end.get()
    }

    #[cold]
    fn alloc_bytes_slow(&self, size: usize) -> *mut u8 {
        let next_size = match self.newest_chunk_header() {
            Some(header) => header.chunk_size * 2,
            None if self.is_cursor_unset() => MIN_REFILL_SIZE,
            // The buffer of `with_buffer_in` is full.
            None => MAX_FIRST_CHUNK_SIZE,
        };
        let next_size = next_size.clamp(MIN_REFILL_SIZE, MAX_REFILL_SIZE);
        // A chunk of its own leaves the free space after `cursor` in use, and lets ASAN see the end of the block.
        if cfg!(bun_asan) || size > (next_size / 2).min(MAX_BLOCK_SIZE_IN_SHARED_CHUNK) {
            return self.alloc_chunk(HEADER_SIZE + size);
        }
        self.refill(next_size);
        self.alloc_bytes(size)
    }

    /// If `block` ends at `cursor` and `new_size` bytes fit, returns its address with the provenance of the chunk.
    fn try_grow_last_block(
        &self,
        block: *mut u8,
        old_size: usize,
        new_size: usize,
    ) -> Option<*mut u8> {
        let start = (self.cursor.get()).wrapping_sub(old_size.next_multiple_of(ALIGN));
        let new_size = new_size.next_multiple_of(ALIGN);
        if start != block || !self.fits_in_shared_chunk(start, new_size) {
            return None;
        }
        self.cursor.set(start.wrapping_add(new_size));
        Some(start)
    }

    fn refill(&self, chunk_size: usize) {
        let start = self.alloc_chunk(chunk_size);
        self.cursor.set(start);
        self.end.set(start.wrapping_add(chunk_size - HEADER_SIZE));
    }

    /// Returns the address after the header.
    fn alloc_chunk(&self, chunk_size: usize) -> *mut u8 {
        let block = Layout::from_size_align(chunk_size, ALIGN)
            .ok()
            .and_then(|layout| self.alloc.allocate(layout).ok());
        let chunk = block.unwrap_or_else(|| crate::out_of_memory()).cast();
        let prev = self.newest_chunk.replace(Some(chunk));
        // SAFETY: the block is new, aligned, and at least `HEADER_SIZE` bytes long.
        unsafe { chunk.write(ChunkHeader { prev, chunk_size }) };
        chunk.as_ptr().wrapping_add(1).cast()
    }
}

impl<A: Allocator> Drop for BumpAlloc<A> {
    fn drop(&mut self) {
        let mut next = self.newest_chunk.get();
        while let Some(chunk) = next {
            // SAFETY: `alloc_chunk` allocated the chunk with this layout, and no borrow of `self` is left.
            unsafe {
                let ChunkHeader { prev, chunk_size } = chunk.read();
                let layout = Layout::from_size_align_unchecked(chunk_size, ALIGN);
                self.alloc.deallocate(chunk.cast(), layout);
                next = prev;
            }
        }
    }
}

impl Arena {
    /// It is never dropped: its chunks stay until this arena is reset or destroyed, which the default heap never is.
    pub fn alloc_ast_arena(&self) -> &AstArena<'_> {
        self.alloc(AstArena::new_in(self))
    }
}

impl<'a> AstArena<'a> {
    pub const fn new_in(backing_arena: &'a Arena) -> Self {
        AstArena {
            node_bump: BumpAlloc::new_in(backing_arena),
            list_bump: BumpAlloc::new_in(backing_arena),
        }
    }

    /// Fills `buffer` before it allocates a chunk, which in a new or reset arena takes a new page.
    pub fn with_buffer_in(
        buffer: &'a mut MaybeUninit<[u64; STACK_BUFFER_SIZE / ALIGN]>,
        backing_arena: &'a Arena,
    ) -> Self {
        let this = Self::new_in(backing_arena);
        if !cfg!(bun_asan) {
            let start = buffer.as_mut_ptr();
            this.node_bump.cursor.set(start.cast());
            this.node_bump.end.set(start.wrapping_add(1).cast());
        }
        this
    }

    #[inline]
    pub fn alloc_node<T>(&self, node: T) -> &mut T {
        self.node_bump.bump_alloc(node)
    }

    /// The lists of a small tree share the chunks of its nodes.
    #[inline]
    pub fn alloc_list_buffer<T>(&self, capacity: usize) -> &mut [MaybeUninit<T>] {
        let bump = match self.node_bump.newest_chunk_header() {
            Some(header) if header.chunk_size > MAX_FIRST_CHUNK_SIZE => &self.list_bump,
            _ => &self.node_bump,
        };
        bump.bump_alloc_uninit_slice(capacity)
    }

    /// Nodes and lists share it.
    pub fn reserve_first_chunk(&self, size: usize) {
        self.node_bump.reserve_first_chunk(size);
    }

    /// Room for the tree of most short sources: JavaScript takes 2 to 5 bytes per source byte, JSON5 5 to 8.
    pub fn reserve_for_source(&self, len: usize) {
        self.reserve_first_chunk(1024 + len * 6);
    }

    /// Makes room for `new_capacity` elements without moving `block`, if it is the last list or has its own chunk.
    /// SAFETY: unless `old_capacity` is 0, `block` starts a live `AstArena` block of that capacity, `<= new_capacity`.
    pub unsafe fn try_grow_in_place<T>(
        &self,
        block: NonNull<T>,
        old_capacity: usize,
        new_capacity: usize,
    ) -> Option<NonNull<T>> {
        let old_size = old_capacity * size_of::<T>();
        let new_size = Layout::array::<T>(new_capacity).ok()?.size();
        if old_size <= MAX_BLOCK_SIZE_IN_SHARED_CHUNK {
            // Not `node_bump`: a block of another arena can end where the buffer of `with_buffer_in` starts.
            let block = block.as_ptr().cast();
            let block = (self.list_bump).try_grow_last_block(block, old_size, new_size)?;
            return NonNull::new(block.cast());
        }
        let chunk = block.as_ptr().wrapping_byte_sub(HEADER_SIZE);
        let chunk_size = HEADER_SIZE + new_size;
        // SAFETY: the chunk is a live block of an `Arena`. The size in its header remains valid for freeing it.
        unsafe {
            let chunk = NonNull::new(mimalloc::mi_expand(chunk.cast(), chunk_size))?;
            Some(chunk.byte_add(HEADER_SIZE).cast())
        }
    }
}

impl Deref for AstArena<'_> {
    type Target = Arena;
    #[inline]
    fn deref(&self) -> &Arena {
        self.node_bump.alloc
    }
}
