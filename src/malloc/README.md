# bun_malloc

Bun's memory allocator. It replaced Bun's fork of mimalloc and keeps its C interface (`mi_*`), which JavaScriptCore links
against, and its `MIMALLOC_*` environment variables. `src/global_allocator` gives it the names `malloc` and `operator new`.

The one big difference from mimalloc: **nothing about a block is stored in or next to it.** There are no free lists. A bit
in a separate mapping says whether a block is live. So

- `free` knows exactly whether it was given a live block,
- an overflow or a write to a freed block cannot steer the allocator,
- free memory is never touched, and any free part of a page can go back to the system,
- the allocator's logic deals in integers and atomics, and is safe Rust.

The price is a longer fast path. A loop that does nothing but allocate and free one small block is slower than with
mimalloc.

## Layout

| Name  | What it is                                                                        | File       |
| ----- | --------------------------------------------------------------------------------- | ---------- |
| arena | Reserved address space, handed out in slices of 64 KiB without a lock             | `arena.rs` |
| page  | One or more slices, with a record of 64 bytes and a bitmap                        | `page.rs`  |
| slab  | A page of one slice with equal blocks of up to 16 KiB                             | `slab.rs`  |
| runs  | A page of up to 64 units, with blocks of any number of units, up to 512 KiB       | `run.rs`   |
| huge  | A page that is one block. It can grow and shrink where it is                      | `huge.rs`  |
| heap  | A set of blocks that can be freed at once. Any thread can allocate in it          | `heap.rs`  |
| shard | The pages that one thread has of one heap                                         | `shard.rs` |
| map   | From an address to its page's record. The first 4 GiB take one shift and one mask | `map.rs`   |

## Who may change a page

`Page::list` says where a page is, and so who may change its live bits.

| `List`                    | Who                                                 |
| ------------------------- | --------------------------------------------------- |
| `CURRENT`, a shard's list | `Page::thread`, with plain stores                   |
| `LOOSE`, an orphans' list | Nobody, until a thread gets it from `orphans::hold` |
| `HELD`                    | The one thread that has it in hand                  |

Every other thread frees a block by setting its bit in a second, _remote_ bitmap, and then `has_remote`. Whoever puts a page
down publishes its list and then reads `has_remote`. Both are `SeqCst`, so one of the two sees the other. If the free changes
where the page belongs, the freeing thread moves an orphan itself, and posts any other page to its thread's inbox.

After a remote free sets its bit, the page can end and its record can become another page's. Everything the free does from
there on has to be harmless to any page, and `orphans::hold` can fail for any orphan at any time.

A page that a thread fills in one go becomes an orphan, so that it can be released while that thread sleeps. The thread
takes it back if it frees in it.

After `mi_thread_share_slabs`, a thread adopts an orphan for each of its first blocks and leaves it again at once. So a
thousand threads with a few blocks of each size fill the same slabs. In hardened builds the call does nothing.

## Giving memory back

The scavenger's thread purges slices that stay free, within `purge_delay`. A thread that is about to block calls
`mi_on_thread_idle_start`, and the scavenger _sweeps_ it while it sleeps: it releases the thread's empty pages and discards
the free parts of the others (`sweep.rs`). Sweeps skip the orphans that are already swept, and the threads that have not woken
since their last sweep. So a remote free in such a page always moves or posts it.

On Linux and Windows, purged memory reads as zeros without being resident, so `calloc` does not touch it. macOS keeps
the contents until it needs the memory, so there a purge first clears what is resident. A huge zeroed block that is mostly not
resident gets a mapping of its own there, unless such mappings turned out to be filled. On Linux its untouched end is
discarded, and of the rest only the pages that do not read as zeros are cleared. On Windows it is committed anew from 16 MiB on.
`MADV_ZERO` is no substitute on macOS: `vm_object_zero` succeeds without clearing a resident page that also has a compressed copy.

On Windows, `MIMALLOC_ALLOW_THP=1` gives arenas pages of 64 KiB: fewer page faults, and more memory that is resident.

A purge of many slices also discards their bitmaps and page records. They stay mapped, and a stale reference reads
zeros. The records of heaps and threads are only kept for reuse.

## Huge pages

On Linux, while an exclusive arena (the heap of a compiled program) grows beyond `huge_pages_from`, the scavenger faults in
4 to 32 MiB of huge pages in front of it. They count as dirty slices, and are purged a second after the growth stops. The option is
off (0) until the program starts a `Thread`, and stays off on one core if the system gives no huge pages.

Only the page that is being faulted in has `MADV_HUGEPAGE`. So a thread that allocates never waits for the system to compact
memory (it takes small pages if the scavenger is behind), and `khugepaged` does not fill purged holes again.

## VM objects on macOS

macOS keeps the pages of a mapping in VM objects of up to 128 MiB, and a page fault locks its object. So each _group_ of 64
slices gets its own object before it is first used (`os/mach.rs`), and threads in different groups do not wait for each other.
Arenas from `mi_manage_os_memory_ex` are left as they are.

On Apple silicon, a purge of a whole group maps over it, which frees the object, unless there is an `RLIMIT_AS` or
`RLIMIT_DATA` or the build has ASAN. Pages that are purged any other way do not count towards the footprint when they are used again.

Mapping over part of an object is no substitute: the old pages stay in it, and before macOS 26 `MADV_FREE_REUSABLE` silently
does nothing for an object that two map entries share.

Unless there is an `RLIMIT_AS` or `RLIMIT_DATA`, `realloc` of 8 MiB or more puts the new block as far into a group as the old
one, and moves the objects of its whole groups with `mach_vm_remap`.

## Running out of address space

A block of 4 KiB or more that finds no slice goes in a gap between larger ones. An allocation that still fails is tried once
more after a collection. Once no arena fits, the first block of 64 KiB to 16 MiB to fail does so 16 MiB early, for threads' stacks.

4 MiB of the first arena are kept for slabs, and used when nothing else is left. JavaScript can catch the failure of a large
buffer, and the garbage collector then needs small blocks that it cannot do without. They stay committed, so that a
commit limit cannot refuse them. Another 4 MiB are kept for records, which are never put in an arena.

## Domains

With `--cfg=bun_hardened_malloc` (64-bit Linux), what is allocated for one purpose never gets an address that another purpose
had. `domain.rs` has 12 domains, each with a window of 2 TiB. The main heap and ordinary heaps are domain 0.
`mi_heap_new_in_domain` makes a heap of another one, and `mi_realloc` leaves a block in its domain.

Whatever would take memory from somewhere else is off or stays in domain 0: spares, the 4 MiB of last resort, guarded
samples, and mappings outside the arenas. An allocation that does not fit in its window fails. The windows end at 74 TiB, or
64 TiB on arm64: a kernel with addresses of 39 or 42 bits does not have them.

A domain's arenas are _sparse_. Nothing of them is mapped at first. `Arena::map` maps 256 KiB at a time, and a purge
unmaps what is free, so that a limit on address space (`RLIMIT_AS`) counts only what is in use. The system then may put
another mapping there: `MAP_FIXED_NOREPLACE` fails, and those slices are not used again. A quarter of
`vm.max_map_count` is the most stretches that unmapping may make. From there on it only shortens or removes them.

Under a limit the allocator stops before the system would, and leaves the rest to stacks and files. Who plans by what a
limit leaves (the start of a Worker, the growth of the range of cells) asks `mi_domain_room`.

`mi_heap_new_typed` makes a heap that also never gives an address to a block of another size. Its domain's arenas are
divided into groups of 4 MiB, and a group belongs to one heap and size for good. `free` still unmaps the memory.

Most sizes hold a few KiB, and a group in use keeps a page table and a system page of records resident. So a size whose
pages fit starts in a _plot_ of 256 KiB, which is also its own for good. Eight plots of one heap share a group, and the
allocator never maps the 256 KiB behind each. An overflow that runs off a plot faults there. One that skips that far reaches
the next plot or, from the last one, the next group, which can be another heap's.

## Locks

No fast path takes one. `thread::fork` has all of them in the order in which they nest. The first allocation of
the process registers its handlers, so no other thread may `fork` during that one.

On macOS a lock holds the Mach port of its holder, so that a thread that waits for it lends the holder its priority.
There `fork` copies one mapping at a time while other threads run. Its child must not allocate if they were allocating.

## `unsafe`

Records live in memory that is never unmapped and never reused for another type (`meta.rs`), and every field that changes is
an atomic (`cell.rs`). So a record is a plain `&'static`, and a race or a stale reference is not undefined behavior. A logic
error in safe code can still hand out a block twice.

The crate denies `unsafe`. `lib.rs` allows it in seven modules and forbids it in all but five others, where each function that
needs it says so.

What is left is system calls (`os/`), the C interface (`capi.rs`, `global.rs`), touching a block's bytes (`block.rs`), two
hints to the processor (`cpu.rs`), and the places that give memory away.

## Hardening

| Check                                                                                                    | Builds       |
| -------------------------------------------------------------------------------------------------------- | ------------ |
| Double free, and `realloc` or `usable_size` of a freed block, until it is reused                         | all          |
| A pointer into a block, or to memory that is not the allocator's                                         | all          |
| Use of a destroyed heap, until its record is reused                                                      | all          |
| Arenas at a random address, far from the records. Bitmaps between guard pages                            | all          |
| `MIMALLOC_GUARDED_SAMPLE_RATE=<bytes>`: a guard page after sampled blocks, which also fault after `free` | all          |
| Blocks in random order. `free` overwrites the first 256 bytes                                            | `--hardened` |
| A canary after each block. The size and alignment given to `mi_free_size_aligned`                        | debug, ASAN  |
| New and freed blocks are filled                                                                          | debug        |
| Freed blocks and the slack after a block are poisoned                                                    | ASAN         |

A failed check panics. The executable's `free` and `operator delete` let memory that is not the allocator's pass, because
shared libraries allocate some of what they are given. If another thread frees a block and its own thread frees it again, that is caught later, when the
remote bits are merged, and before the block is handed out again.

Two threads that free one block at the same moment may both pass. A release build leaves a freed block as it was, and can
hand it out again at once. A block outside the arenas, such as one of over 2 GiB, is unmapped, and the system can map anything
there. The page records of the first 4 GiB are a `static`, without guard pages.

## Not carried over from mimalloc

What nothing in Bun or JavaScriptCore calls: subprocesses, QSBR, NUMA affinity, most of the `mi_theap_*` functions,
`mi_heap_delete`, `mi_heap_visit_blocks`, the output, error and deferred-free hooks, binary heap snapshots, Valgrind
annotations and the many aliases. `MIMALLOC_PROFILE` writes the text format of `pprof` only. `options.rs` has the options.

## Testing

```sh
cargo test -p bun_malloc                             # also with RUSTFLAGS=--cfg=bun_debug, --cfg=bun_hardened or --cfg=bun_hardened_malloc
STRESS=100 cargo test -p bun_malloc --release
bun run rust:miri -p bun_malloc                      # without aliasing checks
bun bench/malloc/run.ts <checkout of oven-sh/mimalloc>
```
