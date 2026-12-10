use bun_alloc as allocators;
use bun_core::Generation;
use bun_core::feature_flags as FeatureFlags;
use bun_sys::Fd;

use crate::fs;
use crate::package_json::PackageJSON;
use crate::tsconfig_json::TSConfigJSON;

pub use allocators::IndexType;

pub type Index = IndexType;

/// A value in [`hash_map_instance`]: immutable and never freed.
pub type DirInfoRef = &'static DirInfo;

pub struct DirInfo {
    // These objects are immutable, so we can just point to the parent directory
    // and avoid having to lock the cache again
    pub(crate) parent: Option<DirInfoRef>,

    // A pointer to the enclosing dirInfo with a valid "browser" field in
    // package.json. We need this to remap paths after they have been resolved.
    pub(crate) parent_browser_scope: Option<DirInfoRef>,
    // The `&'static` manifests below are leaked boxes.
    pub(crate) enclosing_tsconfig_json: Option<&'static TSConfigJSON>,

    /// package.json used for bundling
    /// it's the deepest one in the hierarchy with a "name" field
    /// or, if using `bun run`, the name field is optional
    /// https://github.com/oven-sh/bun/issues/229
    pub enclosing_package_json: Option<&'static PackageJSON>,

    /// The nearest package.json in this directory or above it, with or without
    /// a "name". The bundler takes the module type of a `.js`-like file in this
    /// directory from its "type" (`finalize_result`), as esbuild does. The
    /// lookup does not stop at a "node_modules" directory, so a package with no
    /// package.json of its own gets the one above it. `enclosing_package_json`
    /// skips a nameless package.json.
    pub package_json_for_module_type: Option<&'static PackageJSON>,

    pub(crate) package_json_for_dependencies: Option<&'static PackageJSON>,

    // lifetime — slice into BSS-backed path storage; never individually freed
    pub abs_path: &'static [u8],
    pub(crate) entries: Index,
    /// Is there a "package.json" file?
    pub package_json: Option<&'static PackageJSON>,
    /// Is there a "tsconfig.json" file in this directory or a parent directory?
    pub(crate) tsconfig_json: Option<&'static TSConfigJSON>,
    /// If non-empty, this is the real absolute path resolving any symlinks
    // lifetime — slice into BSS-backed path storage; never individually freed
    pub abs_real_path: &'static [u8],

    pub(crate) flags: Flags,
}

impl Default for DirInfo {
    fn default() -> Self {
        Self {
            parent: None,
            parent_browser_scope: None,
            enclosing_tsconfig_json: None,
            enclosing_package_json: None,
            package_json_for_module_type: None,
            package_json_for_dependencies: None,
            abs_path: b"",
            entries: Index::default(),
            package_json: None,
            tsconfig_json: None,
            abs_real_path: b"",
            flags: Flags::empty(),
        }
    }
}

impl DirInfo {
    /// Is there a "node_modules" subdirectory?
    #[inline]
    pub(crate) fn has_node_modules(&self) -> bool {
        self.flags.contains(Flags::HasNodeModules)
    }

    /// Is this a "node_modules" directory?
    #[inline]
    pub(crate) fn is_node_modules(&self) -> bool {
        self.flags.contains(Flags::IsNodeModules)
    }

    /// Is this inside a "node_modules" directory?
    #[inline]
    pub(crate) fn is_inside_node_modules(&self) -> bool {
        self.flags.contains(Flags::InsideNodeModules)
    }

    pub(crate) fn get_file_descriptor(&self) -> Fd {
        if FeatureFlags::STORE_FILE_DESCRIPTORS {
            // Scalar field read; see `get_entries_const` for the contract.
            return self.get_entries_const().map_or(Fd::INVALID, |e| e.fd);
        }
        Fd::INVALID
    }

    /// Generation-checked listing accessor for call sites that already hold
    /// `entries_mutex` (the mutex is non-recursive); see
    /// [`RealFS::entries_at_locked`](fs::RealFS::entries_at_locked). The
    /// `DirEntry` is a slot in the BSSMap-backed `EntriesOptionMap` singleton
    /// (ARENA — process lifetime), so a `&'static` reborrow of the
    /// `&'static` returned by `entries_at_locked` is sound and needs no
    /// `unsafe` here. The `.data` map must only be probed/iterated while the
    /// lock is held; use [`get_entry`](Self::get_entry) for one-shot lookups.
    pub fn get_entries_ref_locked(&self, generation: Generation) -> Option<&'static fs::DirEntry> {
        fs::FileSystem::instance()
            .fs
            .entries_at_locked(self.entries, generation)?
            .as_entries()
    }

    /// Generation-checked lookup of one basename in this directory's cached
    /// listing, performed in a single `entries_mutex` critical section. A
    /// concurrent resolver with another generation rewrites the `DirEntry` in
    /// place under that lock ([`RealFS::entries_at_locked`](fs::RealFS::entries_at_locked)
    /// drops the old `data` map's buckets), so probing the map after the lock
    /// is released can walk freed buckets.
    pub(crate) fn get_entry(
        &self,
        generation: Generation,
        query: &[u8],
    ) -> Option<fs::EntryLookup> {
        let rfs = &mut fs::FileSystem::instance().fs;
        // `MutexGuard` stores the mutex by raw pointer, so holding it does not
        // keep `rfs` borrowed.
        let _lock = rfs.entries_mutex.lock_guard();
        rfs.entries_at_locked(self.entries, generation)?
            .as_entries()?
            .get(query)
    }

    /// As-cached listing access with no generation check and no locking.
    /// Scalar fields (`fd`, `dir`) may be read through this unlocked; the
    /// `.data` map must only be probed/iterated while `entries_mutex` is held
    /// (a concurrent stale-generation re-read rewrites it in place).
    pub fn get_entries_const(&self) -> Option<&fs::DirEntry> {
        fs::FileSystem::instance()
            .fs
            .entries
            .at_index(self.entries)?
            .as_entries()
    }

    /// The enclosing browser scope, which can be this directory.
    pub(crate) fn get_enclosing_browser_scope(&'static self) -> Option<DirInfoRef> {
        if self.flags.contains(Flags::IsBrowserScope) {
            return Some(self);
        }
        self.parent_browser_scope
    }
}

bun_alloc::bss_singleton! { pub(crate) fn hash_map_instance() -> &'static HashMap }

bitflags::bitflags! {
    #[derive(Clone, Copy, Default, PartialEq, Eq, Debug)]
    pub struct Flags: u8 {
        /// This directory is a node_modules directory
        const IsNodeModules     = 1 << 0;
        /// This directory has a node_modules subdirectory
        const HasNodeModules    = 1 << 1;
        const InsideNodeModules = 1 << 2;
        /// The package.json of this directory has a valid "browser" field
        const IsBrowserScope    = 1 << 3;
    }
}
impl Flags {
    #[inline]
    pub(crate) fn set_present(&mut self, flag: Flags, present: bool) {
        self.set(flag, present);
    }
}
/// Allows addressing individual flags as `DirInfo::Flag::X`.
pub use Flags as Flag;

// Goal: Really fast, low allocation directory map exploiting cache locality where we don't worry about lifetimes much.
// 1. Don't store the keys or values of directories that don't exist
// 2. Don't expect a provided key to exist after it's queried
// 3. Store whether a directory has been queried and whether that query was successful.
// 4. Allocate onto the https://en.wikipedia.org/wiki/.bss#BSS_in_C instead of the heap, so we can avoid memory leaks
//
// COUNT mirrors `fs::preallocate::counts::DIR_ENTRY`.
pub type HashMap = allocators::BSSOnceMap<DirInfo, 2048>;

// Tests of `bun_alloc` types: `scripts/rust-test.ts` does not run that crate.
#[cfg(test)]
mod tests {
    use super::allocators::{BSSList, BSSOnceMap, BSSStringList, IndexType};

    const OVERFLOWING: usize = 2 * 2048 + 8;

    #[test]
    fn list_slots_are_distinct_after_overflow() {
        let list = BSSList::<usize, 4>::init();
        let slots: Vec<&usize> = (0..OVERFLOWING)
            .map(|i| &*list.append_uninit().unwrap().write(i))
            .collect();
        assert!(slots.into_iter().copied().eq(0..OVERFLOWING));
    }

    #[test]
    fn string_list_moves_to_the_heap_when_the_backing_buffer_is_full() {
        let list = BSSStringList::<4, 8>::init();
        let too_long = list.append(&&[b'x'; 30][..]).unwrap();
        let longest = list.append(&&[&[b'y'; 20][..], &[b'z'; 9]][..]).unwrap();
        assert_eq!(list.as_interned(too_long), None);
        assert_eq!(list.as_interned(&longest[19..21]), Some(&b"yz"[..]));
        let strings: Vec<[&[u8]; 3]> = (0..OVERFLOWING)
            .map(|i| {
                let lower = list.append_lower_case(format!("A{i}").as_bytes());
                let parts = list.append(&&[lower.unwrap(), b"B"][..]);
                [lower, parts, list.append(&format_args!("C{i}"))].map(Result::unwrap)
            })
            .collect();
        for (i, strings) in strings.into_iter().enumerate() {
            let expected = [format!("a{i}"), format!("a{i}B"), format!("C{i}")];
            assert_eq!(strings, expected.each_ref().map(String::as_bytes));
        }
    }

    #[test]
    fn once_map_values_outlive_their_keys() {
        let map = BSSOnceMap::<usize, 4>::init();
        let values: Vec<&usize> = (0..OVERFLOWING)
            .map(|i| {
                let unknown = map.get_or_put(b"a");
                assert!(!unknown.has_checked_if_exists());
                let value = map.put(&unknown, i, false).unwrap();
                assert!(core::ptr::eq(map.get_or_put(b"a").value().unwrap(), value));
                assert!(map.remove(b"a"));
                value
            })
            .collect();
        assert!(values.into_iter().copied().eq(0..OVERFLOWING));
        assert!(!map.remove(b"a"));

        map.mark_not_found(&map.get_or_put(b"a"));
        let not_found = map.get_or_put(b"a");
        assert!(not_found.has_checked_if_exists() && not_found.value().is_none());
    }

    #[test]
    fn once_map_overlapping_puts() {
        let map = BSSOnceMap::<usize, 4>::init();
        for (key, first, second) in [(b"a", true, false), (b"b", false, true)] {
            let results = [map.get_or_put(key), map.get_or_put(key)];
            map.put(&results[0], first as usize, first).unwrap();
            assert_eq!(map.put(&results[1], second as usize, second), Ok(&1));
            assert_eq!(map.get_or_put(key).value(), Some(&1));
        }
        for replace in [false, true] {
            let result = map.get_or_put(b"c");
            assert!(map.remove(b"c"));
            assert_eq!(map.put(&result, 2, replace), Ok(&2));
            assert!(!map.remove(b"c"));
        }
    }

    #[test]
    fn once_map_fails_after_the_last_block() {
        let map = BSSOnceMap::<u8, 4>::init();
        let result = map.get_or_put(b"a");
        let count = core::iter::from_fn(|| map.put(&result, 0, true).ok()).count();
        assert_eq!(count, 4 + 4096 * 2048);
    }

    bun_alloc::bss_map_inner! { overflowing_map : usize, 4, true }

    #[test]
    fn map_finds_values_after_overflow() {
        // SAFETY: no other code uses this singleton.
        let map = unsafe { &mut *overflowing_map() };
        let indices: Vec<IndexType> = (0..OVERFLOWING)
            .map(|i| {
                let mut result = map.get_or_put(i.to_string().as_bytes()).unwrap();
                map.put(&mut result, i).unwrap();
                map.put(&mut result, i + 1).unwrap();
                result.index
            })
            .collect();
        for (i, index) in indices.into_iter().enumerate() {
            assert_eq!(map.at_index(index).copied(), Some(i + 1));
            assert_eq!(map.get(i.to_string().as_bytes()).copied(), Some(i + 1));
        }
    }

    bun_alloc::bss_map_inner! { busted_map : u32, 4, true }

    /// A caller retries a miss when `remove` says that the folder was looked up. Another thread can remove it first.
    #[test]
    fn map_remove_answers_for_a_key_that_another_caller_removed_first() {
        use bun_alloc::ItemStatus;
        // SAFETY: no other code uses this singleton.
        let map = unsafe { &mut *busted_map() };

        assert!(!map.remove(b"/never/looked/up"));
        assert!(!map.remove(b"/never/looked/up"));

        let mut cached = map.get_or_put(b"/cached").unwrap();
        map.put(&mut cached, 7).unwrap();
        assert_eq!(map.get(b"/cached").copied(), Some(7));
        assert!(map.remove(b"/cached"));
        assert!(map.remove(b"/cached"));
        // The key reads as one that was never put.
        assert!(map.get(b"/cached").is_none());
        let mut again = map.get_or_put(b"/cached").unwrap();
        assert!(matches!(again.status, ItemStatus::Unknown));
        assert!(!again.has_checked_if_exists());
        // The next value goes in under the kept key.
        map.put(&mut again, 9).unwrap();
        assert_eq!(map.get(b"/cached").copied(), Some(9));
        assert!(map.remove(b"/cached"));
        assert!(map.get(b"/cached").is_none());

        let missing = map.get_or_put(b"/missing").unwrap();
        map.mark_not_found(missing);
        assert!(matches!(
            map.get_or_put(b"/missing").unwrap().status,
            ItemStatus::NotFound
        ));
        assert!(map.remove(b"/missing"));
        assert!(map.remove(b"/missing"));
        assert!(matches!(
            map.get_or_put(b"/missing").unwrap().status,
            ItemStatus::Unknown
        ));
    }
}
