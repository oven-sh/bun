use std::hash::RandomState;

use bun_collections::hashbrown::HashMap;
use bun_collections::index_sort::try_sort_slice_unstable_by as sort_by;
use bun_paths::{OSPath, OSPathChar, Path, SEP};
use bun_sys::{E, FileKind, Mode, S, Stat, Tag};
use bun_tar::{Dialect, MemoryDecoder};
use bun_zip::EntryKind;

use super::{
    Budget, DIRECTORY_LEN, DeferredSymlinks, Destination, Filter, destination_of, identity,
    is_excluded, most_contents_of, path_for, selects, with_path,
};
use crate::input::Result;
use crate::{Failure, WriteStrategy, any_length, display_path, open_memory, read_data_into};

#[derive(Clone, Copy)]
enum State {
    /// Made for what is in it, and its own entry can still come.
    Implied,
    /// Not selected, but what is in it can be.
    PassedOver(Mode),
    /// With the time at which it was modified.
    Settled(Option<i64>),
}

/// An entry comes without notice of those behind it.
struct Directories {
    by_path: HashMap<Vec<OSPathChar>, State, RandomState>,
    has_passed_over: bool,
    disk_left: u64,
    memory_left: usize,
}

impl Directories {
    fn new(archive_len: usize) -> Self {
        Self {
            by_path: HashMap::default(),
            has_passed_over: false,
            disk_left: most_contents_of(archive_len as u64),
            // Names take next to nothing once they are compressed.
            memory_left: archive_len.max(128 * 1024 * 1024),
        }
    }

    #[inline(never)]
    fn note(&mut self, path: &[OSPathChar], state: State) -> Result<()> {
        if let Some(noted) = self.by_path.get_mut(path) {
            *noted = state;
            return Ok(());
        }
        let memory = size_of::<(Vec<OSPathChar>, State)>() + size_of_val(path);
        let left =
            (self.disk_left.checked_sub(DIRECTORY_LEN)).zip(self.memory_left.checked_sub(memory));
        (self.disk_left, self.memory_left) = left.ok_or(Failure::TooManyDirectories)?;
        let mut key = Vec::new();
        key.try_reserve_exact(path.len())?;
        key.extend_from_slice(path);
        (self.by_path.try_reserve(1)).map_err(|_| bun_alloc::AllocError)?;
        self.by_path.insert(key, state);
        Ok(())
    }

    fn state(&self, path: &[OSPathChar]) -> Option<State> {
        self.by_path.get(path).copied()
    }

    fn pass_over(&mut self, disk: &Destination, path: &OSPath, perm: Mode) -> Result<()> {
        match self.state(path) {
            None => {
                self.has_passed_over = true;
                self.note(path, State::PassedOver(perm))
            }
            Some(State::Implied) => {
                disk.take_permissions(path, perm).map_err(Failure::Write)?;
                self.note(path, State::Settled(None))
            }
            Some(State::PassedOver(_) | State::Settled(_)) => Ok(()),
        }
    }

    fn make(
        &mut self,
        disk: &Destination,
        path: &OSPath,
        perm: Mode,
        modified: Option<i64>,
    ) -> Result<()> {
        let made = match self.state(path) {
            Some(State::Implied) => disk.take_permissions(path, perm),
            _ => disk.make_directory(path, Some(perm)),
        };
        made.map_err(Failure::Write)?;
        self.note(path, State::Settled(modified))
    }

    /// Whatever is wrong with one of them comes up later.
    fn make_folder_of(&mut self, disk: &Destination, path: &OSPath) -> Result<()> {
        let Some(folder) = path.dirname() else {
            return Ok(());
        };
        if let Some(State::Implied | State::Settled(_)) = self.state(folder) {
            return Ok(());
        }
        if self.has_passed_over {
            let ends = (path.iter().enumerate()).filter(|(_, it)| **it == OSPathChar::from(SEP));
            for (end, _) in ends {
                if let Some(State::PassedOver(perm)) = self.state(&path[..end]) {
                    let outer = OSPath::from(&path[..end]);
                    self.imply_folder_of(disk, &outer)?;
                    let _ = disk.make_directory(&outer, Some(perm));
                    self.note(&outer, State::Settled(None))?;
                }
            }
        }
        self.imply_folder_of(disk, path)
    }

    fn imply_folder_of(&mut self, disk: &Destination, path: &OSPath) -> Result<()> {
        let mut noted = Ok(());
        disk.make_folder_of(path, &mut |made| {
            if noted.is_ok() && self.state(made).is_none() {
                noted = self.note(made, State::Implied);
            }
        });
        noted
    }
}

/// The symlinks that were in the destination. No others are made before the last entry.
#[derive(Default)]
struct Detours {
    has_followed: bool,
    last_folder: OSPath,
    last_real: Option<bun_sys::Result<Vec<u8>>>,
}

impl Detours {
    /// Whether they lead `path` to one that is excluded.
    fn lead_astray(
        &mut self,
        disk: &Destination,
        path: &OSPath,
        kind: EntryKind,
        filter: Option<Filter<'_>>,
    ) -> Result<bool> {
        if self.has_followed && filter.is_none() {
            return Ok(false);
        }
        let folder = match kind {
            EntryKind::Directory => path,
            EntryKind::File | EntryKind::Symlink => path.dirname().unwrap_or_default(),
        };
        if folder != &**self.last_folder {
            self.last_folder.set(folder);
            self.last_real = disk.where_symlinks_lead(folder);
            self.has_followed |= self.last_real.is_some();
        }
        match (filter, &self.last_real) {
            (None, _) | (_, None) => Ok(false),
            (Some(filter), Some(Ok(real))) => {
                let real = Path::join(&[real, &Path::from(&path[folder.len()..])]);
                Ok(is_excluded(filter, &real, kind))
            }
            (_, Some(Err(_))) if kind == EntryKind::Symlink => Ok(true),
            (_, Some(Err(err))) => Err(Failure::Write(with_path(err, path))),
        }
    }
}

fn write(
    reader: &mut MemoryDecoder<'_>,
    file: bun_sys::File,
    path: &OSPath,
    strategy: &mut WriteStrategy,
    budget: Option<&mut Budget>,
) -> Result<bun_sys::File> {
    let written = match budget {
        None => read_data_into(reader, file, strategy, any_length).map_err(Failure::from),
        Some(budget) => {
            let mut paid = 0;
            read_data_into(reader, file, strategy, |len| {
                let more = len.max(0).unsigned_abs().saturating_sub(paid);
                paid += more;
                budget.spend(more)
            })
        }
    };
    written.map_err(|error| match error {
        Failure::Write(err) => Failure::Write(with_path(&err, path)),
        error => error,
    })
}

/// Returns how many files, directories and symlinks there are now. With `budget`, an error leaves the files in front of the one that took too much.
#[optimize(size)]
pub fn tarball(
    data: &[u8],
    root: &[u8],
    filter: Option<Filter<'_>>,
    restores_times: bool,
    mut budget: Option<Budget>,
) -> Result<u32> {
    let mut reader = open_memory(data, Dialect::General)?;
    let disk = Destination::make(root).map_err(Failure::Write)?;
    let was_empty = cfg!(windows) || disk.is_empty();
    let (mut directories, mut detours) = (Directories::new(data.len()), Detours::default());
    let (mut symlinks, mut extracted) = (DeferredSymlinks::default(), Vec::new());
    let (mut strategy, mut count) = (WriteStrategy::default(), 0u32);

    while let Some(entry) = reader.next_entry()? {
        let kind = match entry.kind() {
            FileKind::File => EntryKind::File,
            FileKind::Directory => EntryKind::Directory,
            FileKind::SymLink => EntryKind::Symlink,
            _ => continue,
        };
        let name = display_path(entry)?;
        let Some(destination) = destination_of(&name, kind)? else {
            continue;
        };
        let perm = match entry.perm() & 0o777 {
            // Also what a writer leaves in a field that it has not been told to fill.
            0 => 0o600,
            perm => perm,
        };
        let modified = restores_times.then(|| entry.mtime().saturating_mul(1000));
        let is_selected = filter.is_none_or(|filter| selects(filter, &destination));
        let path = match path_for(&destination) {
            Ok(path) => path,
            Err(_) if !is_selected => continue,
            Err(err) => return Err(Failure::Write(err)),
        };
        if !is_selected || (!was_empty && detours.lead_astray(&disk, &path, kind, filter)?) {
            if kind == EntryKind::Directory {
                directories.pass_over(&disk, &path, perm)?;
            }
            continue;
        }

        if kind == EntryKind::Symlink {
            let target = entry.symlink().unwrap_or_default();
            if symlinks.add(&path, target, modified, filter)? {
                directories.make_folder_of(&disk, &path)?;
            }
            continue;
        }
        // Behind a damaged extended header, the slash does not make it a directory.
        if kind == EntryKind::File && name.ends_with(b"/") {
            let err = bun_sys::Error::from_code(E::EISDIR, Tag::open);
            return Err(Failure::Write(with_path(&err, &path)));
        }
        directories.make_folder_of(&disk, &path)?;
        count += 1;
        if kind == EntryKind::Directory {
            directories.make(&disk, &path, perm, modified)?;
            continue;
        }
        let file = (disk.create_file(&path, Some(perm))).map_err(Failure::Write)?;
        // A hard link can state the size of its file.
        let written = match entry.size() {
            1.. => write(&mut reader, file, &path, &mut strategy, budget.as_mut()),
            _ => Ok(file),
        };
        let file = written.inspect_err(|_| _ = disk.remove_file(&path))?;
        disk.set_modified(file.fd(), modified);
        if !was_empty && let Ok(stat) = bun_sys::fstat(file.fd()) {
            extracted.try_reserve(1)?;
            extracted.extend(identity(&stat));
        }
    }

    sort_by(&mut extracted, Ord::cmp)?;
    let is_kept = |stat: &Stat| match S::ISLNK(stat.st_mode as _) {
        true => detours.has_followed,
        false => was_empty || identity(stat).is_none_or(|it| extracted.binary_search(&it).is_ok()),
    };
    count += (symlinks.create(&disk, &is_kept, filter)).map_err(Failure::Write)?;
    let mut path = OSPath::new();
    for (noted, state) in &directories.by_path {
        if let &State::Settled(modified @ Some(_)) = state {
            path.set(&**noted);
            disk.set_modified_of_directory(&path, modified);
        }
    }
    Ok(count)
}
