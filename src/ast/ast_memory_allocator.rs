use core::cell::Cell;
use core::ptr;

use bun_alloc::Arena;
use bun_alloc::ast_alloc::{self, AstAllocState};

use crate::expr;
use crate::stmt;

// `bun_alloc::Arena` (`MimallocArena`) has no inline stack buffer with heap
// fallback; instead the owned arena is recycled
// per thread via `ARENA_POOL` below so the per-module callers don't pay a fresh
// `mi_heap_new` + first-segment page faults every file. (The `AstAlloc` side
// *does* have an inline buffer now — see `bun_alloc::ast_alloc::AstAllocState`.)

// ── Thread-local arena pool ──────────────────────────────────────────────
//
// With one owned `MimallocArena` per `ASTMemoryAllocator`, a fresh per-module
// instance (`RuntimeTranspilerStore::run`, `Bun.Transpiler.*`, the dev server)
// would pay a fresh `mi_heap_new` + first-segment page faults every file, and
// `enter()`'s reset would then destroy-and-recreate that just-created heap
// before it was even used.
//
// Instead, recycle one `MimallocArena` per thread: `Drop` cleans the arena
// (`reset()` bulk-frees this module's nodes — leaving it pristine) and parks
// it here; the next `ASTMemoryAllocator` on this thread reclaims it, reusing
// its committed pages. The pool holds at most one arena (nested scopes — rare
// — fall back to a fresh `Arena::new()`). `#[thread_local]` (not the
// `thread_local!` macro) so there is no destructor: a parked arena at thread
// exit is reclaimed by mimalloc's own thread-teardown, avoiding an unspecified
// destructor-ordering hazard with `mi_heap_destroy`.
#[thread_local]
static ARENA_POOL: Cell<Option<Arena>> = Cell::new(None);

#[inline]
fn take_pooled_arena() -> Arena {
    ARENA_POOL.take().unwrap_or_default()
}

/// Park a *clean* (reset) arena for reuse by the next `ASTMemoryAllocator` on
/// this thread. If the slot is already occupied (nested scopes), the surplus
/// arena is dropped here (`mi_heap_destroy`).
#[inline]
fn return_pooled_arena(arena: Arena) {
    drop(ARENA_POOL.replace(Some(arena)));
}

/// Arena for new nodes (null: block stores). Unlike `DATA_STORE_OVERRIDE`, `pop` clears it instead of restoring it.
#[thread_local]
pub(crate) static NODE_ARENA: Cell<*const Arena> = Cell::new(ptr::null());

/// Whether this thread allocates new nodes in an `ASTMemoryAllocator`.
#[inline]
pub fn has_node_arena() -> bool {
    !NODE_ARENA.get().is_null()
}

pub struct ASTMemoryAllocator<'a> {
    arena: Arena,
    /// Used instead of `self.arena` if set.
    external_arena: Option<&'a Arena>,
    /// `true` once a scope on this instance armed `arena` for allocation (via
    /// [`Self::enter`] / [`Self::push`]) since the last reset. Lets
    /// [`Self::enter`] / [`Self::reset`] skip the `mi_heap_destroy` +
    /// `mi_heap_new` churn when `arena` is already pristine — the common case
    /// for the per-module callers, each of which takes a freshly-pooled (clean)
    /// arena and arms it exactly once.
    arena_dirty: bool,
    /// The `AstAlloc` state for this allocator's scope. Owned here while no
    /// scope is active; in the `AST_ALLOC` thread-local while pushed
    /// (`ast_pushed` disambiguates).
    ast_state: Option<Box<AstAllocState>>,
    /// `true` while `ast_state` is installed in the `AST_ALLOC` thread-local.
    ast_pushed: bool,
    previous_logger: *const Arena,
    /// The `AST_ALLOC` occupant displaced by `push()`, restored by `pop()`.
    previous_ast_state: Option<Box<AstAllocState>>,
}

impl Default for ASTMemoryAllocator<'_> {
    fn default() -> Self {
        Self {
            arena: take_pooled_arena(),
            external_arena: None,
            arena_dirty: false,
            ast_state: None,
            ast_pushed: false,
            previous_logger: ptr::null(),
            previous_ast_state: None,
        }
    }
}

impl Drop for ASTMemoryAllocator<'_> {
    fn drop(&mut self) {
        // Recycle the AstAlloc state (whose spill pointer targets the arena's
        // heap) before the arena can be reset/destroyed below.
        debug_assert!(
            !self.ast_pushed,
            "ASTMemoryAllocator dropped while its AstAllocState is still installed"
        );
        if let Some(state) = self.ast_state.take() {
            ast_alloc::release_state(state);
        }
        if self.external_arena.is_some() {
            // Borrowed arena: the caller owns its lifecycle.
            return;
        }
        // Recycle the owned arena for the next `ASTMemoryAllocator` on this
        // thread (see `ARENA_POOL`). Clean it first so a pooled arena is always
        // pristine — `push()` callers (the bundler workers) allocate straight
        // into it with no intervening `reset()`. By the time this runs nothing
        // aliases `self.arena`: `enter()`'s returned `Scope` borrows `&mut
        // self`, so it drops first and `Scope::exit()` has already restored the
        // `NODE_ARENA` / `data_store_override` /
        // `ast_alloc` thread-locals; `push()` callers pair with `pop()` before
        // teardown.
        if self.arena_dirty {
            self.arena.reset();
        }
        // Move the (now-clean) owned arena out; leave a no-op `borrowing_default`
        // arena behind so the field's own `Drop` does nothing.
        let arena = core::mem::replace(&mut self.arena, Arena::borrowing_default());
        return_pooled_arena(arena);
    }
}

impl<'a> ASTMemoryAllocator<'a> {
    /// Construct an allocator that routes every allocation into `arena`
    /// instead of owning a heap of its own. The caller owns its reset/destroy.
    pub fn borrowing(arena: &'a Arena) -> Self {
        Self {
            arena: Arena::borrowing_default(),
            external_arena: Some(arena),
            arena_dirty: false,
            ast_state: None,
            ast_pushed: false,
            previous_logger: ptr::null(),
            previous_ast_state: None,
        }
    }

    /// Like `borrowing`, for many files that are read again long after they are parsed.
    pub fn filling_in_sequence(arena: &'a Arena) -> Self {
        let mut this = Self::borrowing(arena);
        let state = this.ast_state.insert(ast_alloc::acquire_state());
        // SAFETY: `this` borrows `arena`, and ends the sequence when it gives up the state.
        unsafe { state.fill_in_sequence(arena.heap_ptr()) };
        this
    }

    /// The arena every allocation routes to: the caller-owned one for
    /// [`Self::borrowing`] instances, else the owned pooled one.
    #[inline]
    fn arena(&self) -> &Arena {
        self.external_arena.unwrap_or(&self.arena)
    }

    /// Bulk-free everything allocated through this allocator's `AstAlloc`
    /// state, wherever the state currently lives (owned here, or installed by
    /// a `push()` that has not been `pop()`ed).
    fn reset_ast_state(&mut self) {
        if let Some(state) = self.ast_state.as_deref_mut() {
            state.reset();
        } else if self.ast_pushed {
            debug_assert!(
                self.ast_state_is_active(),
                "ASTMemoryAllocator::reset while another AstAllocState is installed"
            );
            ast_alloc::reset_active_state();
        }
    }

    /// Take this allocator's `AstAlloc` state without recycling it. The caller
    /// keeps the box alive for as long as `AstVec`s allocated under this
    /// allocator's scope are read, then drops it.
    pub fn into_ast_state(mut self) -> Option<Box<AstAllocState>> {
        self.ast_state.as_mut()?.end_sequence();
        self.ast_state.take()
    }

    /// Debug-only: is the installed `AST_ALLOC` state the one this allocator
    /// pushed? Only meaningful while `ast_pushed`.
    fn ast_state_is_active(&self) -> bool {
        !ast_alloc::active_state_id().is_null()
    }

    pub fn enter(&mut self) -> Scope<'_, 'a> {
        // `enter()` must release any bytes bump-allocated by the previous
        // `enter()`, i.e. `arena.reset()` — otherwise a thread-local
        // `ASTMemoryAllocator` reused across `RuntimeTranspilerStore::run()`
        // calls grows unboundedly (one full AST worth of nodes per import).
        //
        // ...but a *pristine* arena (fresh from `default()` / the thread-local
        // pool, or just `reset()`) has nothing to discard, so the
        // `mi_heap_destroy` + `mi_heap_new` round-trip is skipped in that case
        // (the common one — per-module callers create a fresh instance,
        // `enter()` once, and drop it). A borrowed arena is never reset here.
        self.reset();
        Scope::enter(Some(self))
    }

    fn reset(&mut self) {
        // Skip the `mi_heap_destroy` + `mi_heap_new` when already pristine.
        if self.arena_dirty {
            // The AST state's spill pointer targets the arena's heap; null it
            // before that heap is destroyed.
            self.reset_ast_state();
            if self.external_arena.is_none() {
                self.arena.reset();
            }
            self.arena_dirty = false;
        }
    }

    /// Per-iteration reset for hot reuse paths (`initialize_mini_store`'s
    /// per-workspace-child re-entry). Thin delegate to
    /// [`bun_alloc::Arena::reset_retain_with_limit`].
    pub fn reset_retain_with_limit(&mut self, limit: usize) {
        if self.arena_dirty {
            debug_assert!(
                self.external_arena.is_none(),
                "reset_retain_with_limit on a borrowing ASTMemoryAllocator"
            );
            // The AstAlloc state follows the arena's retain-or-recycle
            // decision: callers like `--define` hold `StoreRef`s across a
            // retained reset, so only clear it when the heap is recycled.
            if !self.arena.reset_retain_with_limit(limit) {
                self.reset_ast_state();
            }
            self.arena_dirty = false;
        }
    }

    pub fn push(&mut self) {
        // `push()` arms `arena` for allocation (the bundler workers allocate
        // directly into it across many modules with no intervening `reset()`).
        self.arena_dirty = true;
        let arena: *const Arena = self.arena();
        NODE_ARENA.set(arena);
        let spill = self.arena().heap_ptr();
        if !self.ast_pushed {
            // Capture the outer override only on the first (un-popped) push so
            // a re-arming `push()` doesn't clobber the saved outer value.
            self.previous_logger = crate::data_store_override();
            crate::set_data_store_override(arena);
            let mut state = self
                .ast_state
                .take()
                .unwrap_or_else(ast_alloc::acquire_state);
            // `AstVec` spill allocations share this allocator's arena.
            state.set_spill_heap(spill);
            self.previous_ast_state = ast_alloc::swap_state(Some(state));
            self.ast_pushed = true;
        } else {
            // Re-arming push (no intervening `pop()`, e.g. `initialize_mini_store`):
            // re-publish the override and re-point the spill at the (possibly
            // recycled) arena heap.
            crate::set_data_store_override(arena);
            ast_alloc::set_active_spill_heap(spill);
        }
    }

    pub fn pop(&mut self) {
        NODE_ARENA.set(ptr::null());
        crate::set_data_store_override(self.previous_logger);
        if self.ast_pushed {
            // Take the state back; its contents stay alive until the owner
            // resets or drops this allocator.
            self.ast_state = ast_alloc::swap_state(self.previous_ast_state.take());
            self.ast_pushed = false;
            debug_assert!(
                self.ast_state.is_some(),
                "ASTMemoryAllocator::pop: the pushed AstAllocState was uninstalled by someone else"
            );
        }
        self.previous_logger = ptr::null();
    }
}

pub struct Scope<'s, 'a> {
    current: Option<&'s mut ASTMemoryAllocator<'a>>,
    previous_node_arena: *const Arena,
    previous_logger: *const Arena,
    /// The `AST_ALLOC` occupant displaced by `enter()`, restored by `exit()`.
    previous_ast_state: Option<Box<AstAllocState>>,
}

impl<'s, 'a> Scope<'s, 'a> {
    pub fn enter(mut current: Option<&'s mut ASTMemoryAllocator<'a>>) -> Self {
        let previous_logger = crate::data_store_override();

        let (arena, previous_ast_state) = match &mut current {
            Some(r) => {
                debug_assert!(
                    !r.ast_pushed,
                    "ASTMemoryAllocator::enter while its AstAllocState is already installed (push without pop)"
                );
                // Install this allocator's `AstAlloc` state; spill shares its arena.
                let mut state = r.ast_state.take().unwrap_or_else(ast_alloc::acquire_state);
                state.set_spill_heap(r.arena().heap_ptr());
                let previous = ast_alloc::swap_state(Some(state));
                r.ast_pushed = true;
                r.arena_dirty = true;
                (ptr::from_ref(r.arena()), previous)
            }
            None => {
                // Block-store scope with no `ASTMemoryAllocator`: detach
                // `AstAlloc` to the global-mimalloc fallback.
                (ptr::null(), ast_alloc::swap_state(None))
            }
        };

        let previous_node_arena = NODE_ARENA.replace(arena);
        crate::set_data_store_override(arena);

        if arena.is_null() {
            stmt::data::Store::begin();
            expr::data::Store::begin();
        }

        Self {
            current,
            previous_node_arena,
            previous_logger,
            previous_ast_state,
        }
    }

    fn exit(&mut self) {
        NODE_ARENA.set(self.previous_node_arena);
        crate::set_data_store_override(self.previous_logger);
        // Restore the `AST_ALLOC` occupant displaced by `enter()`.
        let installed = ast_alloc::swap_state(self.previous_ast_state.take());
        match self.current.as_deref_mut() {
            Some(r) => {
                debug_assert!(
                    installed.is_some(),
                    "ASTMemoryAllocator::Scope::exit: the installed AstAllocState was taken by someone else"
                );
                r.ast_state = installed;
                r.ast_pushed = false;
            }
            None => {
                // `Scope::enter(None)` installed nothing, so nothing should come back out.
                debug_assert!(installed.is_none());
            }
        }
    }
}

// RAII: `let _scope = alloc.enter();` restores the previous
// `NODE_ARENA` on every return path.
impl Drop for Scope<'_, '_> {
    fn drop(&mut self) {
        self.exit();
    }
}
