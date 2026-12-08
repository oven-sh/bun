//! Code that has been compiled beforehand, in the memory in which it runs.
use crate::known::{Found, Known};
use crate::os::{self, Room};
use crate::stack::no_address_space;
use bun_cc::relocatable::is_for;
use bun_cc::segments::{Layout, Loaded, Placement, damaged, function_at, place};
use bun_cc::{Diagnostic, Target};
use core::ops::Range;

/// Their code may run for as long as they live.
pub struct Segments {
    _known: Option<Known>,
    base: *mut u8,
    layout: Layout,
    _room: Option<Room>,
}

// SAFETY: memory belongs to the process, and each program is bound by one thread.
unsafe impl Send for Segments {}
// SAFETY: as above.
unsafe impl Sync for Segments {}

#[cfg(all(target_os = "linux", target_env = "gnu"))]
impl Drop for Segments {
    fn drop(&mut self) {
        crate::known::forks::forget(self.base.addr());
    }
}

impl Segments {
    #[cfg(target_os = "linux")]
    fn note_use(&self, known: &Known) {
        let (base, it) = (self.base.addr(), self.layout);
        if self._room.is_some() {
            known.note_use(0, base + it.code as usize..base + it.data as usize);
            known.note_use(1, base + it.data as usize..base + it.end as usize);
        }
    }

    fn within(room: Room, layout: Layout) -> Segments {
        Segments {
            _known: None,
            base: room.base(),
            layout,
            _room: Some(room),
        }
    }

    pub(crate) fn known(mut self) -> Segments {
        let (base, Layout { code, data, .. }) = (self.base.expose_provenance(), self.layout);
        let find_function = move |address: usize, found: Found<'_>| {
            let constants = core::ptr::with_exposed_provenance(base);
            // SAFETY: as in `constants`. `Known` ends ahead of them.
            let constants = unsafe { core::slice::from_raw_parts(constants, code as usize) };
            if let Some(name) = function_at(constants, (address - base) as u32) {
                found(name, b"");
            }
        };
        let code = base + code as usize..base + data as usize;
        let known = Known::new(base, code, Box::new(find_function));
        #[cfg(target_os = "linux")]
        self.note_use(&known);
        self._known = Some(known);
        self
    }

    /// # Safety
    /// The system has loaded them there with the executable, and nothing else takes them.
    pub unsafe fn where_loaded(base: *mut u8, layout: Layout) -> Segments {
        let (_known, _room) = (None, None);
        let it = Segments {
            _known,
            base,
            layout,
            _room,
        };
        it.known()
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
        Some(Segments::within(room, layout).known())
    }

    /// # Safety
    /// As for `where_loaded`.
    #[cfg(target_os = "linux")]
    pub unsafe fn moved_from(loaded: *mut u8, layout: Layout, hint: usize) -> Option<Segments> {
        // SAFETY: as the caller says.
        let room = unsafe { Room::with_pages_from(loaded, layout, hint) }?;
        Some(Segments::within(room, layout).known())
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
