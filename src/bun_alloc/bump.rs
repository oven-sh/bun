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
    end: Cell<*mut u8>,
    /// The bytes before `end` that no block has yet.
    free_len: Cell<u32>,
    prefaults_refills: bool,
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
            end: Cell::new(core::ptr::without_provenance_mut(ALIGN)),
            free_len: Cell::new(0),
            prefaults_refills: false,
            newest_chunk: Cell::new(None),
        }
    }

    /// Unless there is something to fill already, allocates a chunk for `size` bytes, up to `MAX_FIRST_CHUNK_SIZE`.
    pub fn reserve_first_chunk(&self, size: usize) {
        if !cfg!(bun_asan) && self.is_end_unset() {
            let size = size.min(MAX_FIRST_CHUNK_SIZE - HEADER_SIZE);
            self.refill(HEADER_SIZE + size.next_multiple_of(ALIGN));
        }
    }

    fn is_end_unset(&self) -> bool {
        self.end.get().addr() == ALIGN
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

    /// `size` is at most `isize::MAX`. Inlined at its 2,200 call sites, this adds about 60 KB of code.
    #[inline(never)]
    fn alloc_bytes(&self, size: usize) -> *mut u8 {
        let size = size.next_multiple_of(ALIGN);
        let free_len = self.free_len.get() as usize;
        if size > free_len.min(MAX_BLOCK_SIZE_IN_SHARED_CHUNK) {
            return self.alloc_bytes_slow(size);
        }
        self.free_len.set((free_len - size) as u32);
        self.end.get().wrapping_sub(free_len)
    }

    #[cold]
    fn alloc_bytes_slow(&self, size: usize) -> *mut u8 {
        let next_size = match self.newest_chunk_header() {
            Some(header) => header.chunk_size * 2,
            None if self.is_end_unset() => MIN_REFILL_SIZE,
            // The buffer of `with_buffer_in` is full.
            None => MAX_FIRST_CHUNK_SIZE,
        };
        let next_size = next_size.clamp(MIN_REFILL_SIZE, MAX_REFILL_SIZE);
        // A chunk of its own keeps the free bytes available, and lets ASAN see the end of the block.
        if cfg!(bun_asan) || size > (next_size / 2).min(MAX_BLOCK_SIZE_IN_SHARED_CHUNK) {
            return self.alloc_chunk(HEADER_SIZE + size);
        }
        self.refill(next_size);
        self.alloc_bytes(size)
    }

    /// If the free bytes follow `block` and `new_size` bytes fit, returns its address with the chunk's provenance.
    fn try_grow_last_block(
        &self,
        block: *mut u8,
        old_size: usize,
        new_size: usize,
    ) -> Option<*mut u8> {
        let len_to_end = old_size.next_multiple_of(ALIGN) + self.free_len.get() as usize;
        let start = self.end.get().wrapping_sub(len_to_end);
        let new_size = new_size.next_multiple_of(ALIGN);
        if start != block || new_size > len_to_end.min(MAX_BLOCK_SIZE_IN_SHARED_CHUNK) {
            return None;
        }
        self.free_len.set((len_to_end - new_size) as u32);
        Some(start)
    }

    fn refill(&self, chunk_size: usize) {
        let (start, len) = (self.alloc_chunk(chunk_size), chunk_size - HEADER_SIZE);
        if self.prefaults_refills {
            // SAFETY: the chunk is new and has `len` bytes after its header, which nothing else refers to.
            crate::prefault::<u8>(unsafe { core::slice::from_raw_parts_mut(start.cast(), len) });
        }
        self.end.set(start.wrapping_add(len));
        self.free_len.set(len as u32);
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

    /// For an arena that grows until a build ends. In memory that is already resident, a prefault is wasted work.
    pub fn new_prefaulting_in(backing_arena: &'a Arena) -> Self {
        let mut this = Self::new_in(backing_arena);
        this.node_bump.prefaults_refills = true;
        this.list_bump.prefaults_refills = true;
        this
    }

    /// Fills `buffer` before it allocates a chunk, which in a new or reset arena takes a new page.
    pub fn with_buffer_in(
        buffer: &'a mut MaybeUninit<[u64; STACK_BUFFER_SIZE / ALIGN]>,
        backing_arena: &'a Arena,
    ) -> Self {
        let this = Self::new_in(backing_arena);
        if !cfg!(bun_asan) {
            let end = buffer.as_mut_ptr().wrapping_add(1);
            this.node_bump.end.set(end.cast());
            this.node_bump.free_len.set(STACK_BUFFER_SIZE as u32);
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
