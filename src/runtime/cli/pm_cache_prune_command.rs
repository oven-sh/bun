//! Removes package directories neither extracted (mtime) nor linked from (atime) for `--max-age`.

use bstr::BStr;
use bun_core::fmt::escape_control_chars;
use bun_core::{Output, ZBox, ZStr, fmt as bun_fmt};
use bun_install::package_manager_real::directories::CacheEntryKind as Kind;
use bun_sys::{self, Dir, E, EntryKind, PosixStat};

pub(crate) struct PmCachePruneCommand;

pub(crate) const DEFAULT_MAX_AGE_DAYS: u32 = 30;

fn plural(n: usize) -> &'static str {
    if n == 1 { "" } else { "s" }
}

struct Entry {
    name: ZBox,
    kind: EntryKind,
}

fn read_entries(dir: &Dir, path: &[u8]) -> Option<Vec<Entry>> {
    let mut iter = bun_sys::iterate_dir(dir.fd());
    let mut entries = Vec::new();
    loop {
        match iter.next() {
            Ok(Some(entry)) => {
                let name = ZBox::from_bytes(entry.name.slice_u8());
                // DT_UNKNOWN: NFS, FUSE and bind mounts do not fill d_type.
                let kind = if entry.kind() == EntryKind::Unknown {
                    match bun_sys::lstatat(dir.fd(), &name) {
                        Ok(st) => bun_sys::kind_from_mode(st.st_mode as bun_sys::Mode),
                        Err(_) => EntryKind::Unknown,
                    }
                } else {
                    entry.kind()
                };
                entries.push(Entry { name, kind });
            }
            Ok(None) => return Some(entries),
            Err(err) => {
                Output::err(err, "Could not read {s}", (BStr::new(path),));
                return None;
            }
        }
    }
}

/// How the name of a directory starts while it's deleted.
const DELETING: &str = ".deleting-";

/// An install takes what's left of a package for all of it, so the name goes before the files.
fn delete_directory(parent: &Dir, name: &ZStr) -> bun_sys::Maybe<()> {
    if !name.as_bytes().starts_with(DELETING.as_bytes()) {
        let unique = bun_wyhash::hash(name.as_bytes()) ^ bun_core::time::nano_timestamp() as u64;
        let aside = ZBox::from_bytes(format!("{DELETING}{unique:016x}"));
        if bun_sys::renameat(parent.fd(), name, parent.fd(), &aside).is_ok() {
            return parent.delete_tree(aside.as_bytes());
        }
    }
    parent.delete_tree(name.as_bytes())
}

/// Sum of the file sizes under `dir`. Symlinks are not followed.
fn tree_size(dir: &Dir, path: &[u8]) -> u64 {
    let Some(entries) = read_entries(dir, path) else {
        return 0;
    };
    let mut total: u64 = 0;
    for entry in &entries {
        match entry.kind {
            EntryKind::Directory => {
                if let Ok(sub) = dir.open_at(entry.name.as_bytes()) {
                    total += tree_size(&sub, path);
                }
            }
            EntryKind::File => {
                if let Ok(st) = bun_sys::lstatat(dir.fd(), &entry.name) {
                    total += PosixStat::init(&st).size;
                }
            }
            _ => {}
        }
    }
    total
}

struct Prune {
    root: Vec<u8>,
    cutoff_sec: i64,
    dry_run: bool,
    checked: usize,
    removed: usize,
    failed: usize,
    bytes: u64,
}

impl Prune {
    /// `prefix` is `dir` relative to the cache root, which is either empty or `@scope/`.
    fn prune_dir(&mut self, dir: &Dir, prefix: &[u8], in_scope: bool) {
        let read_path: &[u8] = if prefix.is_empty() {
            &self.root
        } else {
            prefix
        };
        let Some(entries) = read_entries(dir, read_path) else {
            self.failed += 1;
            return;
        };

        for entry in &entries {
            let name = entry.name.as_bytes();
            match Kind::from_name(name, entry.kind, in_scope) {
                Kind::Package => self.prune_package(dir, entry, prefix),
                Kind::Scope => {
                    let sub_prefix = [prefix, name, b"/"].concat();
                    let sub = match dir.open_at(name) {
                        Ok(sub) => sub,
                        Err(err) => {
                            Output::err(err, "Could not open {s}", (BStr::new(&sub_prefix),));
                            self.failed += 1;
                            continue;
                        }
                    };
                    self.prune_dir(&sub, &sub_prefix, true);
                    drop(sub);
                    if !self.dry_run {
                        self.remove_if_empty(dir, entry, &sub_prefix);
                    }
                }
                // An earlier run was interrupted.
                Kind::Other if !self.dry_run && name.starts_with(DELETING.as_bytes()) => {
                    if let Err(err) = dir.delete_tree(name) {
                        let display = [prefix, name].concat();
                        Output::err(err, "Could not delete {s}", (BStr::new(&display),));
                        self.failed += 1;
                    }
                }
                Kind::Index | Kind::Other => {}
            }
        }

        if self.dry_run {
            return;
        }
        for entry in &entries {
            let name = entry.name.as_bytes();
            if Kind::from_name(name, entry.kind, in_scope) != Kind::Index {
                continue;
            }
            let display = [prefix, name].concat();
            match dir.open_at(name) {
                Ok(index) => self.remove_dangling_links(&index, &display),
                Err(err) => {
                    Output::err(err, "Could not open {s}", (BStr::new(&display),));
                    self.failed += 1;
                    continue;
                }
            }
            self.remove_if_empty(dir, entry, &display);
        }
    }

    fn remove_if_empty(&mut self, dir: &Dir, entry: &Entry, display: &[u8]) {
        match bun_sys::rmdirat(dir.fd(), &entry.name) {
            Ok(()) => {}
            Err(err) if matches!(err.get_errno(), E::ENOTEMPTY | E::EEXIST | E::ENOENT) => {}
            Err(err) => {
                Output::err(err, "Could not delete {s}", (BStr::new(display),));
                self.failed += 1;
            }
        }
    }

    fn remove_dangling_links(&mut self, index: &Dir, prefix: &[u8]) {
        let Some(entries) = read_entries(index, prefix) else {
            self.failed += 1;
            return;
        };
        for entry in &entries {
            if entry.kind != EntryKind::SymLink {
                continue;
            }
            match bun_sys::fstatat(index.fd(), &entry.name) {
                Err(err) if err.get_errno() == E::ENOENT => {}
                _ => continue,
            }
            if let Err(err) = bun_sys::unlinkat(index.fd(), &entry.name)
                .or_else(|_| bun_sys::rmdirat(index.fd(), &entry.name))
            {
                let display = [prefix, b"/", entry.name.as_bytes()].concat();
                Output::err(err, "Could not delete {s}", (BStr::new(&display),));
                self.failed += 1;
            }
        }
    }

    fn prune_package(&mut self, dir: &Dir, entry: &Entry, prefix: &[u8]) {
        let name = entry.name.as_bytes();
        let st = match bun_sys::lstatat(dir.fd(), &entry.name) {
            Ok(st) => st,
            Err(err) => {
                if err.get_errno() != E::ENOENT {
                    Output::err(err, "Could not stat {s}", (BStr::new(name),));
                    self.failed += 1;
                }
                return;
            }
        };
        self.checked += 1;
        let last_used = bun_sys::stat_mtime(&st)
            .sec
            .max(bun_sys::stat_atime(&st).sec);
        if last_used > self.cutoff_sec {
            return;
        }

        let display = [prefix, name].concat();
        if self.dry_run {
            // The size isn't printed, because reading the directory would refresh the atime that
            // made it a candidate.
            bun_core::prettyln!("<r><red>-<r> {}", escape_control_chars(&display));
        } else {
            let size = match dir.open_at(name) {
                Ok(sub) => tree_size(&sub, &display),
                Err(_) => 0,
            };
            if let Err(err) = delete_directory(dir, &entry.name) {
                Output::err(err, "Could not delete {s}", (BStr::new(&display),));
                self.failed += 1;
                return;
            }
            self.bytes += size;
        }
        self.removed += 1;
    }
}

impl PmCachePruneCommand {
    /// Deletes everything in the cache. Continues past an entry that cannot be deleted, and reports
    /// the first error. Returns whether anything failed.
    pub(crate) fn clear(cache_dir: &Dir, cache_path: &[u8]) -> bool {
        let Some(entries) = read_entries(cache_dir, cache_path) else {
            return true;
        };
        let mut result = Ok(());
        for entry in &entries {
            let deleted = if entry.kind == EntryKind::Directory {
                delete_directory(cache_dir, &entry.name)
            } else {
                cache_dir.delete_tree(entry.name.as_bytes())
            };
            result = result.and(deleted);
        }
        let Err(err) = result else {
            return false;
        };
        Output::err(err, "Could not delete {s}", (BStr::new(cache_path),));
        true
    }

    /// Returns whether anything failed.
    pub(crate) fn exec(cache_path: &[u8], max_age_days: u32, dry_run: bool) -> bool {
        let cache_dir = match Dir::open(cache_path) {
            Ok(dir) => dir,
            Err(err) if err.get_errno() == E::ENOENT => {
                bun_core::prettyln!(
                    "<r><green>Done<r>! No cache directory <d>(nothing to prune)<r>"
                );
                return false;
            }
            Err(err) => {
                Output::err(err, "Could not open {s}", (BStr::new(cache_path),));
                return true;
            }
        };

        let now = bun_core::time::timestamp();
        let max_age_sec = i64::from(max_age_days) * i64::from(bun_core::time::S_PER_DAY);
        let mut prune = Prune {
            root: cache_path.to_vec(),
            cutoff_sec: now.saturating_sub(max_age_sec),
            dry_run,
            checked: 0,
            removed: 0,
            failed: 0,
            bytes: 0,
        };
        prune.prune_dir(&cache_dir, b"", false);
        Output::flush();

        let checked = prune.checked;
        let n = prune.removed;
        if n == 0 && prune.failed == 0 {
            bun_core::prettyln!(
                "<r><green>Done<r>! Checked <green>{} package{}<r>, none older than {} day{} <d>(nothing to prune)<r>",
                checked,
                plural(checked),
                max_age_days,
                plural(max_age_days as usize)
            );
        } else if dry_run {
            bun_core::prettyln!(
                "<r><b>{}<r> package{} older than {} day{} can be removed <d>(checked {})<r>",
                n,
                plural(n),
                max_age_days,
                plural(max_age_days as usize),
                checked
            );
            bun_core::prettyln!("<d>Run without --dry-run to remove them.<r>");
        } else {
            bun_core::pretty!(
                "<r>Removed <b>{}<r> package{} older than {} day{} <d>({})<r>",
                n,
                plural(n),
                max_age_days,
                plural(max_age_days as usize),
                bun_fmt::size(prune.bytes as usize, Default::default())
            );
            if prune.failed > 0 {
                bun_core::pretty!(", <red>{} failed<r>", prune.failed);
            }
            bun_core::prettyln!("");
        }
        Output::flush();
        prune.failed > 0
    }
}
