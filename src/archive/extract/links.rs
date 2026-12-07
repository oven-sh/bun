//! A hard link in a tarball is another name for a file that the same archive gave before it. To anything else there is none.

use std::hash::RandomState;

use bun_alloc::AllocError;
use bun_collections::hashbrown::HashMap;
use bun_sys::FileKind;
use bun_tar::Entry;

use super::{destination_of, folded};
use crate::{Failure, display_hard_link};

/// What `extract()`, `files()` and `Bun.inspect` make of an entry.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Directory,
    File,
    SymLink,
    /// To what [`LinkTargets::target_of`] finds.
    HardLink,
    /// A device, a pipe, or a hard link that names no file.
    Skipped,
}

pub fn role(entry: &Entry) -> Role {
    match entry.hard_link() {
        Some([]) => return Role::Skipped,
        Some(_) => return Role::HardLink,
        None => {}
    }
    match entry.kind() {
        FileKind::Directory => Role::Directory,
        FileKind::File => Role::File,
        FileKind::SymLink => Role::SymLink,
        _ => Role::Skipped,
    }
}

/// The files that a hard link can be to, by their [`destination_of`], each with what its reader knows it by.
/// Made at the first hard link: an archive without one does not pay for it.
pub struct LinkTargets<T> {
    by_destination: HashMap<Vec<u8>, T, RandomState>,
    memory_left: usize,
    /// A file has been left out.
    is_full: bool,
}

impl<T: Copy> LinkTargets<T> {
    pub fn new(archive_len: usize) -> Self {
        Self {
            by_destination: HashMap::default(),
            // Names take next to nothing once they are compressed.
            memory_left: archive_len.max(128 * 1024 * 1024),
            is_full: false,
        }
    }

    /// Also for a hard link, with the file that it is to: the next one can be to it.
    ///
    /// Once the names have taken the memory that there is for them, no more are kept. An archive without a hard
    /// link to one of those files is read as before.
    pub fn add(&mut self, destination: &[u8], file: T) -> Result<(), AllocError> {
        if let Some(known) = self.by_destination.get_mut(destination) {
            *known = file;
            return Ok(());
        }
        let memory = size_of::<(Vec<u8>, T)>() + destination.len();
        let Some(left) = self.memory_left.checked_sub(memory) else {
            self.is_full = true;
            return Ok(());
        };
        self.memory_left = left;
        let mut key = Vec::new();
        key.try_reserve_exact(destination.len())
            .map_err(|_| AllocError)?;
        key.extend_from_slice(destination);
        (self.by_destination.try_reserve(1)).map_err(|_| AllocError)?;
        self.by_destination.insert(key, file);
        Ok(())
    }

    /// The file that the hard link at `destination` is to, and where it is. `None` for one to itself, to nothing that was added, or without a place of its own.
    /// Fails for one that can be to a file that was left out.
    pub fn target_of(
        &self,
        entry: &Entry,
        destination: &[u8],
    ) -> Result<Option<(Vec<u8>, T)>, Failure> {
        if destination.is_empty() {
            return Ok(None);
        }
        for name in display_hard_link(entry)?.into_iter().flatten() {
            let Some(target) = destination_of(&name, false)? else {
                continue;
            };
            let is_itself = match cfg!(windows) {
                true => folded(&target).as_bytes() == folded(destination).as_bytes(),
                false => target == destination,
            };
            if is_itself {
                return Ok(None);
            }
            if let Some(&file) = self.by_destination.get(&target) {
                return Ok(Some((target, file)));
            }
        }
        match self.is_full {
            true => Err(Failure::TooManyHardLinks),
            false => Ok(None),
        }
    }
}
