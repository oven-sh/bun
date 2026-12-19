use core::cell::Cell;
use core::ptr::NonNull;

use bun_ptr::RefPtr;

/// The bytes that a subprocess may still write to the pipes that are read against this budget.
#[derive(bun_ptr::CellRefCounted)]
pub struct MaxBuf {
    ref_count: Cell<u32>,
    kind: Kind,
    state: Cell<State>,
    remaining_bytes: Cell<i64>,
}

#[derive(Copy, Clone)]
enum State {
    /// Not the reader's owner, which is a `FileReader` once script has asked for the stream.
    Owned(Owner),
    /// The owner is gone, and the limit with it.
    Disowned,
    /// The owner was told that the budget is gone. No reader of the budget reads after that.
    Exhausted,
}

/// The `Subprocess`, and how it is told that the budget is gone.
#[derive(Copy, Clone)]
pub struct Owner {
    pub ptr: NonNull<()>,
    pub on_overflow: unsafe fn(NonNull<()>, Kind),
}

/// How far the read that crosses `maxBuffer` may overshoot it: one Node-sized
/// stdio read. Must stay nonzero, Node's `spawnSync` documents `stdout`
/// exceeding `maxBuffer` by up to one read.
const OVERREAD_ALLOWANCE: u64 = 64 * 1024;

/// The owner's ref. The owner is not called once this is dropped.
pub struct OwnerRef(RefPtr<MaxBuf>);

impl OwnerRef {
    /// SAFETY: `owner.on_overflow` can be called with `owner.ptr` until the returned ref is dropped.
    pub unsafe fn new(bytes: i64, kind: Kind, owner: Owner) -> OwnerRef {
        OwnerRef(RefPtr::new(MaxBuf {
            ref_count: Cell::new(1),
            kind,
            state: Cell::new(State::Owned(owner)),
            remaining_bytes: Cell::new(bytes),
        }))
    }

    pub fn for_reader(&self) -> RefPtr<MaxBuf> {
        self.0.clone()
    }
}

impl Drop for OwnerRef {
    fn drop(&mut self) {
        if let State::Owned(_) = self.0.state.get() {
            self.0.state.set(State::Disowned);
        }
    }
}

impl MaxBuf {
    /// `true` if the budget is gone and the owner has been told, which happens once.
    pub(crate) fn on_read_bytes(&self, bytes: u64) -> bool {
        let delta = i64::try_from(bytes).unwrap_or(0);
        let remaining = self.remaining_bytes.get().checked_sub(delta).unwrap_or(-1);
        self.remaining_bytes.set(remaining);
        if remaining >= 0 {
            return false;
        }
        if let State::Owned(owner) = self.state.get() {
            self.state.set(State::Exhausted);
            // SAFETY: `OwnerRef::new`'s contract. Its drop would have made the state `Disowned`.
            unsafe { (owner.on_overflow)(owner.ptr, self.kind) };
        }
        self.is_exhausted()
    }

    /// `true` once another reader of the budget has used it up: this one reads nothing more.
    pub(crate) fn is_exhausted(&self) -> bool {
        matches!(self.state.get(), State::Exhausted)
    }

    /// Trims `len` to the remaining budget plus `OVERREAD_ALLOWANCE`: unclamped,
    /// a 256 KB scratch read off a socketpair overshoots `maxBuffer` by hundreds
    /// of KB. Never makes it zero (that would read as EOF).
    pub(crate) fn clamp_read_len(&self, len: usize) -> usize {
        let remaining = u64::try_from(self.remaining_bytes.get()).unwrap_or(0);
        let limit =
            usize::try_from(remaining.saturating_add(OVERREAD_ALLOWANCE)).unwrap_or(usize::MAX);
        len.min(limit)
    }
}

#[derive(Copy, Clone, Eq, PartialEq, Debug)]
pub enum Kind {
    Stdout,
    Stderr,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn budget(bytes: i64, overflows: &Cell<u32>) -> OwnerRef {
        unsafe fn count(overflows: NonNull<()>, _: Kind) {
            // SAFETY: the cell that `budget` was given.
            unsafe { overflows.cast::<Cell<u32>>().as_ref() }.update(|n| n + 1);
        }
        let owner = Owner {
            ptr: NonNull::from(overflows).cast(),
            on_overflow: count,
        };
        // SAFETY: every test declares the cell first.
        unsafe { OwnerRef::new(bytes, Kind::Stdout, owner) }
    }

    #[test]
    fn two_readers_outlive_the_owner() {
        let overflows = Cell::new(0);
        let owner = budget(1, &overflows);
        let (a, b) = (owner.for_reader(), owner.for_reader());
        drop(owner);
        drop(a);
        assert!(!b.on_read_bytes(2));
        assert_eq!(overflows.get(), 0);
    }

    #[test]
    fn two_readers_share_the_budget_and_overflow_once() {
        let overflows = Cell::new(0);
        let owner = budget(1, &overflows);
        let (a, b) = (owner.for_reader(), owner.for_reader());
        assert!(!a.on_read_bytes(1));
        assert!(!a.is_exhausted());
        assert!(b.on_read_bytes(1));
        assert!(a.is_exhausted());
        assert!(a.on_read_bytes(1));
        drop((a, b));
        assert_eq!(overflows.get(), 1);
    }
}
