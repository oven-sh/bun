//! Code that has been compiled beforehand, in the memory in which it runs.
use crate::os::{self, Room};
use crate::stack::no_address_space;
use bun_cc::relocatable::is_for;
use bun_cc::segments::{Layout, Loaded, Placement, damaged, place};
use bun_cc::{Diagnostic, Target};
use core::ops::Range;

/// Their code may run for as long as they live.
pub struct Segments {
    base: *mut u8,
    layout: Layout,
    _room: Option<Room>,
}

// SAFETY: memory belongs to the process, and each program is bound by one thread.
unsafe impl Send for Segments {}
// SAFETY: as above.
unsafe impl Sync for Segments {}

impl Segments {
    fn within(room: Room, layout: Layout) -> Segments {
        Segments {
            base: room.base(),
            layout,
            _room: Some(room),
        }
    }

    /// # Safety
    /// The system has loaded them there with the executable, and nothing else takes them.
    pub unsafe fn where_loaded(base: *mut u8, layout: Layout) -> Segments {
        let _room = None;
        Segments {
            base,
            layout,
            _room,
        }
    }

    /// In memory that is first written and then run.
    pub fn of_relocatable(bytes: &[u8]) -> Result<Segments, Diagnostic> {
        let placement = Placement {
            address: 0,
            page: os::bytes_of_page(),
            functions_ahead: &[],
        };
        if !is_for(bytes, Target::HOST) {
            return Err(damaged());
        }
        let placed = place(&[bytes], &placement)?;
        let room = Room::with_copy(&placed.bytes, placed.layout).ok_or_else(no_address_space)?;
        Ok(Segments::within(room, placed.layout))
    }

    /// At `hint`, if there is room.
    ///
    /// # Safety
    /// The file holds them at `offset`.
    #[cfg(target_os = "linux")]
    pub unsafe fn mapped_from(
        file: core::ffi::c_int,
        offset: i64,
        layout: Layout,
        hint: usize,
    ) -> Option<Segments> {
        // SAFETY: as the caller says.
        let room = unsafe { Room::with_file(file, offset, layout, hint) }?;
        Some(Segments::within(room, layout))
    }

    /// # Safety
    /// As for `where_loaded`.
    #[cfg(target_os = "linux")]
    pub unsafe fn moved_from(loaded: *mut u8, layout: Layout, hint: usize) -> Option<Segments> {
        // SAFETY: as the caller says.
        let room = unsafe { Room::with_pages_from(loaded, layout, hint) }?;
        Some(Segments::within(room, layout))
    }

    pub fn code(&self) -> Range<usize> {
        let base = self.base.addr();
        base + self.layout.code as usize..base + self.layout.data as usize
    }
}

impl Loaded for Segments {
    fn base(&self) -> u64 {
        self.base as u64
    }

    fn constants(&self) -> &[u8] {
        // SAFETY: they can be read, and nothing writes to them.
        unsafe { core::slice::from_raw_parts(self.base, self.layout.code as usize) }
    }

    fn add_to_word(&self, at: u32, value: u64) {
        assert!(at >= self.layout.data && at <= self.layout.end - 8);
        // SAFETY: it lies in the data of a program that has not started.
        unsafe {
            let word = self.base.add(at as usize).cast::<[u8; 8]>();
            *word = u64::from_ne_bytes(*word).wrapping_add(value).to_ne_bytes();
        }
    }

    fn seal(&self, part: Range<u32>) {
        assert!(part.start >= self.layout.data && part.end <= self.layout.end);
        // SAFETY: it lies in the data, into which there are no references.
        unsafe { os::allow_reading_only(self.base.add(part.start as usize), part.len()) };
    }
}
