//! The file names that this process has created or removed, and when, for
//! `Entry::is_shadowed_by` and `Entry::is_removed`.
//!
//! A cached listing answers "no such file" for a name that was created after it was read,
//! and "a file" for one that was removed. Whoever creates or removes a file by its path says
//! so here, and the resolver then asks the disk about that one name before it takes a file
//! with another extension in its place.

use core::sync::atomic::{AtomicU32, Ordering::Relaxed};

/// A time on the clock of this module, as [`now`] gives it.
pub(crate) type Stamp = u32;

/// An `Entry` keeps a stamp in this many bits.
pub(crate) const STAMP_BITS: u32 = 27;
/// The clock stops here. Nothing is known to be older than a name that was noted then.
const LAST_STAMP: Stamp = (1 << STAMP_BITS) - 1;

static CLOCK: Clock = Clock::new();
pub(crate) static CREATED: Names = Names::new();
pub(crate) static REMOVED: Names = Names::new();

/// This process has created the file `path`. Call it after the file is on disk.
pub fn note_created(path: &[u8]) {
    CREATED.note(&CLOCK, path);
}

/// This process has created files whose names nobody has in hand: a folder was copied, an archive extracted.
pub fn note_any_created() {
    CREATED.note_any(&CLOCK);
}

/// This process has removed the file `path`, or given it another name.
pub fn note_removed(path: &[u8]) {
    REMOVED.note(&CLOCK, path);
}

/// Read it before the disk is asked: a name that is noted after that is newer than the stamp.
pub(crate) fn now() -> Stamp {
    CLOCK.now()
}

/// Bit 0: a name was noted since the last [`Clock::now`]. The rest is the time, which moves
/// only then, so a process that writes files and resolves nothing leaves it where it is.
struct Clock(AtomicU32);

impl Clock {
    const fn new() -> Self {
        Self(AtomicU32::new(0))
    }

    fn now(&self) -> Stamp {
        let mut clock = self.0.load(Relaxed);
        while clock & 1 != 0 && clock >> 1 < LAST_STAMP {
            // Clears bit 0 and adds one to the rest.
            match self
                .0
                .compare_exchange_weak(clock, clock + 1, Relaxed, Relaxed)
            {
                Ok(_) => clock += 1,
                Err(seen) => clock = seen,
            }
        }
        (clock >> 1).min(LAST_STAMP)
    }

    /// The stamp that each later [`Self::now`] is at or after, and that no earlier one has reached.
    fn next_stamp(&self) -> Stamp {
        let mut clock = self.0.load(Relaxed);
        if clock & 1 == 0 {
            clock = self.0.fetch_or(1, Relaxed);
        }
        ((clock >> 1) + 1).min(LAST_STAMP)
    }
}

const SLOTS: usize = 4096;

/// By the hash of a file name: the stamp that a file of that name was last noted before.
pub(crate) struct Names {
    by_name: [AtomicU32; SLOTS],
    unnamed: AtomicU32,
    /// The highest of all the others: one load says that nothing was noted.
    last: AtomicU32,
}

impl Names {
    const fn new() -> Self {
        Self {
            by_name: [const { AtomicU32::new(0) }; SLOTS],
            unnamed: AtomicU32::new(0),
            last: AtomicU32::new(0),
        }
    }

    fn note(&self, clock: &Clock, path: &[u8]) {
        let stamp = clock.next_stamp();
        raise(&self.by_name[slot_of(path)], stamp);
        raise(&self.last, stamp);
    }

    fn note_any(&self, clock: &Clock) {
        let stamp = clock.next_stamp();
        raise(&self.unnamed, stamp);
        raise(&self.last, stamp);
    }

    /// Whether a file of any name may have been noted after `stamp`.
    #[inline]
    pub(crate) fn any_since(&self, stamp: Stamp) -> bool {
        stamp >= LAST_STAMP || self.last.load(Relaxed) > stamp
    }

    /// Whether a file named `name` may have been noted after `stamp`. Two names can share a slot.
    pub(crate) fn since(&self, name: &[u8], stamp: Stamp) -> bool {
        stamp >= LAST_STAMP
            || self.unnamed.load(Relaxed) > stamp
            || self.by_name[slot_of(name)].load(Relaxed) > stamp
    }
}

fn raise(noted: &AtomicU32, stamp: Stamp) {
    if noted.load(Relaxed) < stamp {
        noted.fetch_max(stamp, Relaxed);
    }
}

/// For the name that `path` ends with. The listing does not tell `Name.js` from `name.js`,
/// and bit 5 is all that a letter and its capital differ in.
fn slot_of(path: &[u8]) -> usize {
    let mut hash = 0x811c_9dc5_u32;
    for &byte in path.iter().rev() {
        if bun_paths::is_sep(byte) {
            break;
        }
        hash = (hash ^ u32::from(byte | 0x20)).wrapping_mul(0x0100_0193);
    }
    (hash ^ (hash >> 12) ^ (hash >> 24)) as usize % SLOTS
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_is_noted_since_the_stamps_before_it_only() {
        let (clock, names) = (Clock::new(), Names::new());
        let listed_at = clock.now();
        assert!(!names.any_since(listed_at));

        names.note(&clock, b"/dir/Mod.js");
        assert!(names.any_since(listed_at));
        assert!(names.since(b"mod.js", listed_at));
        assert!(!names.since(b"other.js", listed_at));

        let asked_at = clock.now();
        assert!(asked_at > listed_at);
        assert!(!names.any_since(asked_at));
        assert!(!names.since(b"mod.js", asked_at));
        assert_eq!(clock.now(), asked_at, "the clock moves only after a note");

        names.note(&clock, b"mod.js");
        names.note(&clock, b"mod.js");
        assert!(names.since(b"mod.js", asked_at));
        assert_eq!(
            clock.now(),
            asked_at + 1,
            "and once for all the notes between two reads"
        );
    }

    #[test]
    fn a_note_without_a_name_is_for_every_name() {
        let (clock, names) = (Clock::new(), Names::new());
        let listed_at = clock.now();
        names.note_any(&clock);
        assert!(names.since(b"mod.js", listed_at));
        assert!(!names.since(b"mod.js", clock.now()));
    }

    #[test]
    fn the_names_of_one_clock_do_not_answer_for_each_other() {
        let (clock, created, removed) = (Clock::new(), Names::new(), Names::new());
        let listed_at = clock.now();
        created.note(&clock, b"mod.js");
        assert!(!removed.any_since(listed_at));
        removed.note(&clock, b"mod.js");
        assert!(removed.since(b"mod.js", listed_at));
    }

    #[test]
    fn at_the_end_of_the_clock_every_name_counts_as_noted() {
        let clock = Clock(AtomicU32::new((LAST_STAMP - 1) << 1));
        let names = Names::new();
        names.note(&clock, b"mod.js");
        let last = clock.now();
        assert_eq!(last, LAST_STAMP);
        assert!(names.any_since(last));
        assert!(names.since(b"never-noted.js", last));
        names.note(&clock, b"mod.js");
        assert_eq!(clock.now(), LAST_STAMP);
    }
}
