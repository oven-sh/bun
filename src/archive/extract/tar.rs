use std::hash::RandomState;

use bun_collections::hashbrown::{HashMap, HashSet};
use bun_collections::index_sort::try_sort_slice_unstable_by as sort_by;
use bun_paths::{OSPath, OSPathChar, Path, SEP};
use bun_sys::{E, Mode, S, Stat, Tag};
use bun_tar::{Dialect, MemoryDecoder};

use super::{
    DIRECTORY_LEN, DeferredSymlinks, Destination, Filter, Identity, LinkTargets, Linked, Role,
    destination_of, identity, is_excluded, most_contents_of, path_for, role, selects, with_path,
};
use crate::input::Result;
use crate::{Failure, ReadDataError, WriteStrategy, display_path, open_memory, read_data_into};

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
        role: Role,
        filter: Option<Filter<'_>>,
    ) -> Result<bool> {
        if self.has_followed && filter.is_none() {
            return Ok(false);
        }
        let folder = match role {
            Role::Directory => path,
            _ => path.dirname().unwrap_or_default(),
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
                Ok(is_excluded(
                    filter,
                    &real,
                    matches!(role, Role::File | Role::HardLink),
                ))
            }
            (_, Some(Err(_))) if role == Role::SymLink => Ok(true),
            (_, Some(Err(err))) => Err(Failure::Write(with_path(err, path))),
        }
    }
}

fn write(
    reader: &mut MemoryDecoder<'_>,
    file: bun_sys::File,
    path: &OSPath,
    strategy: &mut WriteStrategy,
) -> Result<bun_sys::File> {
    read_data_into(reader, file, strategy).map_err(|error| match error {
        ReadDataError::Archive(error) => error.into(),
        ReadDataError::Sys(err) => Failure::Write(with_path(&err, path)),
    })
}

/// The files that were written where there were others, which a hard link and a symlink have to tell them from.
enum Written {
    Listed(Vec<Identity>),
    /// From the first hard link on, which looks one up while there are more to come.
    Indexed(HashSet<Identity, RandomState>),
}

impl Written {
    fn add(&mut self, stat: &Stat) -> Result<()> {
        let Some(file) = identity(stat) else {
            return Ok(());
        };
        match self {
            Self::Listed(list) => {
                list.try_reserve(1)?;
                list.push(file);
            }
            Self::Indexed(set) => {
                set.try_reserve(1).map_err(|_| bun_alloc::AllocError)?;
                set.insert(file);
            }
        }
        Ok(())
    }

    fn index(&mut self) -> Result<()> {
        if let Self::Listed(list) = self {
            let mut set = HashSet::default();
            (set.try_reserve(list.len())).map_err(|_| bun_alloc::AllocError)?;
            set.extend(list.drain(..));
            *self = Self::Indexed(set);
        }
        Ok(())
    }

    /// Once there are no more to come.
    fn close(&mut self) -> Result<()> {
        match self {
            Self::Listed(list) => Ok(sort_by(list, Ord::cmp)?),
            Self::Indexed(_) => Ok(()),
        }
    }

    /// After [`index`](Self::index) or [`close`](Self::close).
    fn has(&self, file: &Identity) -> bool {
        match self {
            Self::Listed(sorted) => sorted.binary_search(file).is_ok(),
            Self::Indexed(set) => set.contains(file),
        }
    }
}

/// Where the first `count` entries have put a file, for the first hard link, which has to be to one of them.
/// Whether the file of each is still what is there is for the disk to say.
#[optimize(size)]
fn files_of_first(
    count: usize,
    data: &[u8],
    filter: Option<Filter<'_>>,
) -> Result<LinkTargets<()>> {
    let mut files = LinkTargets::new(data.len());
    let mut reader = open_memory(data, Dialect::General)?;
    for _ in 0..count {
        let Some(entry) = reader.next_entry()? else {
            break;
        };
        if role(entry) != Role::File {
            continue;
        }
        let Some(destination) = destination_of(&display_path(entry)?, false)? else {
            continue;
        };
        let is_selected = filter.is_none_or(|filter| selects(filter, &destination));
        if is_selected && path_for(&destination).is_ok() {
            files.add(&destination, ())?;
        }
    }
    Ok(files)
}

/// Returns how many files, directories, symlinks and hard links there are now.
#[optimize(size)]
pub fn tarball(
    data: &[u8],
    root: &[u8],
    filter: Option<Filter<'_>>,
    restores_times: bool,
) -> Result<u32> {
    let mut reader = open_memory(data, Dialect::General)?;
    let disk = Destination::make(root).map_err(Failure::Write)?;
    let was_empty = cfg!(windows) || disk.is_empty();
    let (mut directories, mut detours) = (Directories::new(data.len()), Detours::default());
    let (mut symlinks, mut extracted) = (DeferredSymlinks::default(), Written::Listed(Vec::new()));
    let (mut strategy, mut count) = (WriteStrategy::default(), 0u32);
    // By name, the files that a hard link can be to, and how many entries there were before it.
    let (mut linkable, mut passed): (Option<LinkTargets<()>>, usize) = (None, 0);
    let mut copies_left = most_contents_of(data.len() as u64);

    while let Some(entry) = reader.next_entry()? {
        passed += 1;
        let role = role(entry);
        if role == Role::Skipped {
            continue;
        }
        let is_directory = role == Role::Directory;
        let name = display_path(entry)?;
        let Some(destination) = destination_of(&name, is_directory)? else {
            continue;
        };
        let perm = match entry.perm() & 0o777 {
            // Also what a writer leaves in a field that it has not been told to fill.
            0 => 0o600,
            perm => perm,
        };
        let modified = restores_times.then(|| entry.mtime().saturating_mul(1000));
        let is_selected = filter.is_none_or(|filter| selects(filter, &destination));
        // Only a file that this has written counts as written by this.
        let is_ours = |extracted: &Written, stat: &Stat| {
            was_empty || identity(stat).is_some_and(|it| extracted.has(&it))
        };
        // A hard link that is not made is no reason to fail, so whether it is one to make comes before all else about it.
        let link = match role {
            Role::HardLink if !is_selected => continue,
            Role::HardLink => {
                let files = match &mut linkable {
                    Some(files) => files,
                    None => linkable.insert(files_of_first(passed - 1, data, filter)?),
                };
                let Some((target, ())) = files.target_of(entry, &destination)? else {
                    continue;
                };
                let Ok(target) = path_for(&target) else {
                    continue;
                };
                if !was_empty {
                    extracted.index()?;
                }
                let found = disk.file_to_link(&target, &|stat| is_ours(&extracted, stat));
                match found.map_err(Failure::Write)? {
                    Some(found) => Some((target, found)),
                    None => continue,
                }
            }
            _ => None,
        };
        let path = match path_for(&destination) {
            Ok(path) => path,
            Err(_) if !is_selected => continue,
            Err(err) => return Err(Failure::Write(err)),
        };
        if !is_selected || (!was_empty && detours.lead_astray(&disk, &path, role, filter)?) {
            if is_directory {
                directories.pass_over(&disk, &path, perm)?;
            }
            continue;
        }

        if role == Role::SymLink {
            let target = entry.symlink().unwrap_or_default();
            if symlinks.add(&path, target, modified, filter)? {
                directories.make_folder_of(&disk, &path)?;
            }
            continue;
        }
        // Behind a damaged extended header, the slash does not make it a directory.
        if !is_directory && name.ends_with(b"/") {
            let err = bun_sys::Error::from_code(E::EISDIR, Tag::open);
            return Err(Failure::Write(with_path(&err, &path)));
        }
        directories.make_folder_of(&disk, &path)?;
        if is_directory {
            count += 1;
            directories.make(&disk, &path, perm, modified)?;
            continue;
        }
        let file = if let Some((target, found)) = link {
            let is_ours = |stat: &Stat| is_ours(&extracted, stat);
            match disk.link_file(&target, found, &path, &is_ours, &mut copies_left)? {
                Linked::Name => None,
                Linked::Copy(file) => Some(file),
                Linked::Gone => continue,
            }
        } else {
            let file = (disk.create_file(&path, Some(perm))).map_err(Failure::Write)?;
            let written = match entry.size() {
                1.. => write(&mut reader, file, &path, &mut strategy),
                _ => Ok(file),
            };
            Some(written.inspect_err(|_| _ = disk.remove_file(&path))?)
        };
        count += 1;
        // A hard link has the time of its file.
        if let Some(file) = file {
            disk.set_modified(file.fd(), modified);
            if !was_empty && let Ok(stat) = bun_sys::fstat(file.fd()) {
                extracted.add(&stat)?;
            }
        }
        if let Some(files) = &mut linkable {
            files.add(&destination, ())?;
        }
    }

    extracted.close()?;
    let is_kept = |stat: &Stat| match S::ISLNK(stat.st_mode as _) {
        true => detours.has_followed,
        false => was_empty || identity(stat).is_none_or(|it| extracted.has(&it)),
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
