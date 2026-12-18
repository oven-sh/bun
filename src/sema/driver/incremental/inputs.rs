//! What a check has read from the file system, and whether that is still so.

use crate::host;
use bun_sema::atom::Interner;
use bun_sema::hir;
use bun_sema::json::Json;
use bun_sema::program::surface::{hash_of, hash_of_bytes};
use bun_sema::resolve::{CaseSensitivity, Host, ParseOptions, ScriptKind, is_script_to_host_alone};
use bun_sema::session::{Arena, Session};
use bun_sema::util::{ShardedMap, SharedSort};
use bun_threading::Guarded;
use std::borrow::Cow;
use std::sync::atomic::{AtomicU8, Ordering};

/// The text has to be compared.
pub(super) const NO_STAMP: u64 = 0;
const STAMP_OF_BUNDLED: u64 = 1;
/// A second write within one tick of the file system's clock leaves the times as they are. FAT has the longest tick.
const SECONDS_PER_TICK: i64 = 2;

/// Hashes of what `stat` says. The projects of a request share them. A file's is taken before its text is read.
pub(crate) struct Stamps {
    by_path: ShardedMap<Vec<u8>, u64>,
    began: i64,
}

impl Stamps {
    pub(crate) fn new() -> Stamps {
        Stamps {
            by_path: ShardedMap::default(),
            began: bun_core::time::timestamp(),
        }
    }

    pub(super) fn of(&self, host: &dyn Host, path: &[u8]) -> u64 {
        if host::is_bundled(path) {
            return STAMP_OF_BUNDLED;
        }
        // Another project has emitted it into memory.
        if host.origin(path) != 0 {
            return NO_STAMP;
        }
        // What a schema compiles to depends on the files that it imports.
        if is_script_to_host_alone(host, path) {
            return NO_STAMP;
        }
        if let Some(&known) = self.by_path.get_ref(path) {
            return known;
        }
        let stamp = host::stat(path).and_then(|it| {
            let seconds = [it.st_mtime, it.st_ctime];
            let rest = (it.st_mtime_nsec, it.st_ctime_nsec, it.st_size, it.st_ino);
            let is_settled = seconds.iter().all(|&it| it < self.began - SECONDS_PER_TICK);
            is_settled.then(|| hash_of(&(seconds, rest)))
        });
        *(self.by_path).insert_ref(path.to_vec(), stamp.unwrap_or(NO_STAMP))
    }

    /// The stamp and the hash of the text that the file has now, given those it had. `None` if it can't be read.
    pub(super) fn version(
        &self,
        host: &dyn Host,
        path: &[u8],
        old: (u64, u64),
    ) -> Option<(u64, u64)> {
        match self.of(host, path) {
            STAMP_OF_BUNDLED => Some((STAMP_OF_BUNDLED, 0)),
            stamp if stamp != NO_STAMP && stamp == old.0 => Some(old),
            stamp if host.is_file(path) => Some((stamp, hash_of_bytes(&host.read(path)?))),
            _ => None,
        }
    }
}

#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum QueryKind {
    Read,
    IsFile,
    IsDir,
    RealPath,
    Entries,
    IsScript,
}

impl QueryKind {
    pub(super) const ALL: [Self; 6] = [
        Self::Read,
        Self::IsFile,
        Self::IsDir,
        Self::RealPath,
        Self::Entries,
        Self::IsScript,
    ];
}

/// A question to the `Host`, other than for the text of a source file.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(super) struct Query<'a> {
    pub(super) path: Cow<'a, [u8]>,
    pub(super) kind: QueryKind,
    /// A hash, unless it's a boolean.
    pub(super) answer: u64,
    /// For `QueryKind::Read`.
    pub(super) stamp: u64,
}

impl Query<'_> {
    pub(super) fn holds(&self, host: &dyn Host, stamps: &Stamps) -> bool {
        let path = &self.path[..];
        let answer = match self.kind {
            QueryKind::Read => {
                let version = stamps.version(host, path, (self.stamp, self.answer));
                version.map_or(0, |it| it.1)
            }
            QueryKind::IsFile => host.is_file(path).into(),
            QueryKind::IsDir => host.is_dir(path).into(),
            QueryKind::RealPath => hash_of_bytes(&host.realpath(path)),
            QueryKind::Entries => hash_of(&host.entries(path)),
            QueryKind::IsScript => is_script_to_host_alone(host, path).into(),
        };
        answer == self.answer
    }
}

#[derive(Default)]
pub(super) struct Queries {
    /// A bit for each `QueryKind`, and one for a read without a stamp, which may have failed after another succeeded.
    asked: ShardedMap<Vec<u8>, AtomicU8>,
    all: Guarded<Vec<Query<'static>>>,
}

impl Queries {
    pub(super) fn into_sorted(
        mut self,
        is_needed: impl FnMut(&Query) -> bool,
    ) -> Vec<Query<'static>> {
        let mut all = std::mem::take(self.all.get_mut());
        all.retain(is_needed);
        all.shared_sort_unstable();
        all
    }
}

pub(super) enum View<'a> {
    /// The whole program is loaded, and what that asks is recorded.
    Whole(&'a Queries),
    /// The source files for which this returns a text read as empty modules that begin with it.
    Without(&'a (dyn Fn(&[u8]) -> Option<Vec<u8>> + Sync)),
}

pub(super) struct IncrementalHost<'a> {
    pub(super) host: &'a dyn Host,
    pub(super) stamps: &'a Stamps,
    pub(super) view: View<'a>,
    pub(super) parked: &'a Guarded<Vec<Session>>,
}

impl IncrementalHost<'_> {
    fn stand_in(&self, path: &[u8]) -> Option<Vec<u8>> {
        match self.view {
            View::Whole(_) => None,
            View::Without(stand_in) => stand_in(path),
        }
    }

    fn record(&self, kind: QueryKind, path: &[u8], stamp: u64, answer: &dyn Fn() -> u64) {
        let View::Whole(queries) = self.view else {
            return;
        };
        let asked = match queries.asked.get_ref(path) {
            Some(known) => known,
            None => queries.asked.insert_ref(path.to_vec(), AtomicU8::new(0)),
        };
        let bit = match (kind, stamp) {
            (QueryKind::Read, NO_STAMP) => 1 << QueryKind::ALL.len(),
            _ => 1 << kind as u8,
        };
        if asked.load(Ordering::Relaxed) & bit == 0
            && asked.fetch_or(bit, Ordering::Relaxed) & bit == 0
        {
            let query = Query {
                path: path.to_vec().into(),
                kind,
                answer: answer(),
                stamp,
            };
            queries.all.lock().push(query);
        }
    }
}

macro_rules! forward {
    ($(fn $name:ident$(<$s:lifetime>)?($($argument:ident: $type:ty),*) $(-> $result:ty)?;)*) => {$(
        fn $name$(<$s>)?(&self, $($argument: $type),*) $(-> $result)? {
            self.host.$name($($argument),*)
        }
    )*};
}

impl Host for IncrementalHost<'_> {
    fn read(&self, path: &[u8]) -> Option<Cow<'static, [u8]>> {
        let stamp = self.stamps.of(self.host, path);
        let text = self.host.read(path);
        if stamp != STAMP_OF_BUNDLED {
            // The next read can succeed without a change to the file.
            let stamp = if text.is_some() { stamp } else { NO_STAMP };
            self.record(QueryKind::Read, path, stamp, &|| {
                text.as_deref().map_or(0, hash_of_bytes)
            });
        }
        text
    }
    fn read_source(&self, path: &[u8]) -> Cow<'static, [u8]> {
        match self.stand_in(path) {
            Some(_) if path.ends_with(b".json") => Cow::Borrowed(b"{}"),
            Some(text) => [&text[..], b"export {};"].concat().into(),
            None => {
                self.stamps.of(self.host, path);
                self.host.read_source(path)
            }
        }
    }
    fn origin(&self, path: &[u8]) -> usize {
        match self.stand_in(path).is_some() {
            // Keeps the empty module from the programs that share parsed files with this one.
            true => usize::MAX,
            false => self.host.origin(path),
        }
    }
    fn is_file(&self, path: &[u8]) -> bool {
        let answer = self.host.is_file(path);
        self.record(QueryKind::IsFile, path, NO_STAMP, &|| answer.into());
        answer
    }
    fn is_dir(&self, path: &[u8]) -> bool {
        let answer = self.host.is_dir(path);
        self.record(QueryKind::IsDir, path, NO_STAMP, &|| answer.into());
        answer
    }
    fn realpath(&self, path: &[u8]) -> Vec<u8> {
        let answer = self.host.realpath(path);
        self.record(QueryKind::RealPath, path, NO_STAMP, &|| {
            hash_of_bytes(&answer)
        });
        answer
    }
    fn entries(&self, path: &[u8]) -> (Vec<Vec<u8>>, Vec<Vec<u8>>) {
        let answer = self.host.entries(path);
        self.record(QueryKind::Entries, path, NO_STAMP, &|| hash_of(&answer));
        answer
    }
    fn script_kind(&self, path: &[u8]) -> Option<ScriptKind> {
        let answer = self.host.script_kind(path);
        // A schema is none if it has a declaration file.
        if ScriptKind::from_file_name(path).is_none() && !bun_paths::extension(path).is_empty() {
            let is_script = answer.is_some();
            self.record(QueryKind::IsScript, path, NO_STAMP, &|| is_script.into());
        }
        answer
    }
    fn drop_before_the_process_ends(&self, session: Session) {
        self.parked.lock().push(session);
    }
    fn list_dir(&self, path: &[u8]) -> Vec<Vec<u8>> {
        let (mut files, directories) = self.entries(path);
        files.extend(directories);
        files
    }

    forward! {
        fn read_uncompiled(path: &[u8]) -> Option<Cow<'static, [u8]>>;
        fn take_unreadable() -> Vec<Vec<u8>>;
        fn case_sensitivity() -> CaseSensitivity;
        fn extra_file_extensions() -> &[(Vec<u8>, ScriptKind)];
        fn scripts_of_page(page: &[u8]) -> Vec<Vec<u8>>;
        fn parse<'s>(arena: &'s Arena, path: &[u8], text: &[u8], atoms: &Interner<'s>, options: ParseOptions)
            -> hir::File<'s>;
        fn parse_head<'s>(arena: &'s Arena, path: &[u8], text: &[u8], atoms: &Interner<'s>, options: ParseOptions)
            -> Option<hir::File<'s>>;
        fn parse_package_json(arena: &Arena, text: &[u8]) -> Option<Json>;
        fn parse_json(arena: &Arena, text: &[u8]) -> Option<Json>;
        fn parallel(count: usize, work: &(dyn Fn(usize) + Sync));
        fn parallel_while(count: usize, work: &(dyn Fn(usize) + Sync), meanwhile: &mut dyn FnMut());
        fn run_regions_inline(work: &mut dyn FnMut());
        fn is_single_threaded() -> bool;
        fn ends_the_process(has_a_run: bool) -> bool;
        fn helpers_now() -> Option<usize>;
        fn with_helpers(helpers: usize, count: usize, work: &(dyn Fn(usize) + Sync));
        fn loaded();
        fn threads() -> usize;
        fn io_pool() -> Option<&bun_threading::ThreadPool>;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[cfg_attr(miri, ignore)]
    fn a_failed_read_is_repeated_although_the_file_has_the_same_stamp() {
        let (root, path) = (b"/no-such-directory", b"/no-such-directory/package.json");
        let files = host::AlreadyRead::from_iter([(path.to_vec(), b"{}".to_vec())]);
        let works = host::Disk::with_already_read(1, files, root);
        let fails = host::Disk::with_already_read(1, Default::default(), root);
        let stamps = Stamps::new();
        stamps.by_path.insert_ref(path.to_vec(), 7);
        let holds_after = |hosts: &[&dyn Host]| {
            let (queries, parked) = (Queries::default(), Guarded::default());
            for &host in hosts {
                let recording = IncrementalHost {
                    host,
                    stamps: &stamps,
                    view: View::Whole(&queries),
                    parked: &parked,
                };
                recording.read(path);
            }
            (queries.into_sorted(|_| true).iter()).all(|it| it.holds(&works, &stamps))
        };
        assert!(holds_after(&[&works]));
        assert!(!holds_after(&[&fails]));
        assert!(!holds_after(&[&works, &fails]));
    }
}
