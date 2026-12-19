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

/// What it points to is compared by address.
impl PartialEq for DirInfo {
    fn eq(&self, other: &Self) -> bool {
        fn same<T>(a: Option<&T>, b: Option<&T>) -> bool {
            a.map(core::ptr::from_ref) == b.map(core::ptr::from_ref)
        }
        let Self {
            parent,
            parent_browser_scope,
            enclosing_tsconfig_json,
            enclosing_package_json,
            package_json_for_module_type,
            package_json_for_dependencies,
            abs_path,
            entries,
            package_json,
            tsconfig_json,
            abs_real_path,
            flags,
        } = *self;
        same(parent, other.parent)
            && same(parent_browser_scope, other.parent_browser_scope)
            && same(enclosing_tsconfig_json, other.enclosing_tsconfig_json)
            && same(enclosing_package_json, other.enclosing_package_json)
            && same(
                package_json_for_module_type,
                other.package_json_for_module_type,
            )
            && same(
                package_json_for_dependencies,
                other.package_json_for_dependencies,
            )
            && abs_path == other.abs_path
            && entries == other.entries
            && same(package_json, other.package_json)
            && same(tsconfig_json, other.tsconfig_json)
            && abs_real_path == other.abs_real_path
            && flags == other.flags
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
            let mut entries_map = fs::FileSystem::get().fs.entries.lock();
            return self
                .get_cached_entries(&mut entries_map)
                .map_or(Fd::INVALID, |e| e.fd);
        }
        Fd::INVALID
    }

    /// Generation-checked listing; see [`EntriesMap::entries_at`](fs::EntriesMap::entries_at).
    pub fn get_entries<'l>(
        &self,
        entries_map: &'l mut fs::EntriesMap,
        generation: Generation,
    ) -> Option<&'l fs::DirEntry> {
        entries_map
            .entries_at(self.entries, generation)?
            .as_entries()
    }

    /// Generation-checked lookup of one basename in this directory's cached
    /// listing, performed in a single `entries` critical section. A
    /// concurrent resolver with another generation rewrites the `DirEntry` in
    /// place under that lock ([`EntriesMap::entries_at`](fs::EntriesMap::entries_at)
    /// drops the old `data` map's buckets), so probing the map after the lock
    /// is released can walk freed buckets.
    pub(crate) fn get_entry(
        &self,
        generation: Generation,
        query: &[u8],
    ) -> Option<fs::EntryLookup> {
        self.get_entries(&mut fs::FileSystem::get().fs.entries.lock(), generation)?
            .get(query)
    }

    /// As-cached listing access with no generation check.
    pub fn get_cached_entries<'l>(
        &self,
        entries_map: &'l mut fs::EntriesMap,
    ) -> Option<&'l fs::DirEntry> {
        entries_map.at_index(self.entries)?.as_entries()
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
        /// This directory has files that the "paths" or "baseUrl" of its installed package are for
        const HasPackageSources = 1 << 4;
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
    fn string_list_has_no_last_block() {
        let list = BSSStringList::<4, 8>::init();
        assert!((0..=4 + 4096 * 2048).all(|_| list.append(&&b""[..]).is_ok()));
    }

    #[test]
    fn dir_info_equals_only_one_that_points_to_the_same() {
        use super::{DirInfo, Flags};
        fn leak<T: Default>() -> Option<&'static T> {
            Some(Box::leak(Box::default()))
        }
        let changes: [fn(&mut DirInfo); 12] = [
            |it| it.parent = leak(),
            |it| it.parent_browser_scope = leak(),
            |it| it.enclosing_tsconfig_json = leak(),
            |it| it.enclosing_package_json = leak(),
            |it| it.package_json_for_module_type = leak(),
            |it| it.package_json_for_dependencies = leak(),
            |it| it.package_json = leak(),
            |it| it.tsconfig_json = leak(),
            |it| it.abs_path = Vec::leak([it.abs_path, b"a"].concat()),
            |it| it.abs_real_path = Vec::leak([it.abs_real_path, b"a"].concat()),
            // SAFETY: only this test thread reads the index of a key, which nothing has put.
            |it| it.entries = unsafe { &mut *unused_map() }.get_or_put(b"a").index,
            |it| it.flags.toggle(Flags::HasNodeModules),
        ];
        for (i, change) in changes.into_iter().enumerate() {
            let (mut a, mut b) = (DirInfo::default(), DirInfo::default());
            assert!(a == b);
            change(&mut a);
            assert!(a != b);
            change(&mut b);
            assert_eq!(a == b, i >= 8);
        }
    }

    bun_alloc::bss_map_inner! { unused_map : usize, 4, true }

    #[test]
    fn once_map_takes_back_an_equal_value() {
        let map = BSSOnceMap::<usize, 4>::init();
        let first = map.put(&map.get_or_put(b"a"), 1, false).unwrap();
        for is_missing_meanwhile in [false, true] {
            assert!(map.remove(b"a"));
            if is_missing_meanwhile {
                map.mark_not_found(&map.get_or_put(b"a"));
                assert!(map.remove(b"a"));
            }
            let result = map.get_or_put(b"a");
            assert!(!result.has_checked_if_exists());
            assert_eq!(map.removed_value(&result), Some(&1));
            assert!(core::ptr::eq(map.put(&result, 1, false).unwrap(), first));
            assert_eq!(map.removed_value(&result), None);
            assert_eq!(map.get_or_put(b"a").value(), Some(&1));
        }

        assert!(map.remove(b"a"));
        let result = map.get_or_put(b"a");
        assert!(map.remove(b"a"));
        let second = map.put(&result, 2, false).unwrap();
        assert_eq!((first, second), (&1, &2));
        let again = map.put(&map.get_or_put(b"a"), 2, false).unwrap();
        assert!(core::ptr::eq(again, second));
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

    bun_alloc::bss_map_inner! { linking_map : usize, 4, true }

    #[test]
    fn map_links_a_key_to_a_slot_that_it_has_lost() {
        // SAFETY: no other code uses this singleton.
        let map = unsafe { &mut *linking_map() };
        for i in 0..8 {
            let key = &[i as u8];
            let mut result = map.get_or_put(key);
            map.put(&mut result, i).unwrap();
            let first = result.index;
            map.put(&mut result, i + 1).unwrap();
            assert_eq!(map.at_index(first).copied(), Some(i));
            assert!(map.remove(key));
            let mut result = map.get_or_put(key);
            assert_eq!(*map.link(&mut result, first), i);
            assert!(result.index == first);
            assert_eq!(map.get(key).copied(), Some(i));
        }
    }

    bun_alloc::bss_map_inner! { first_map : usize, 4, true }
    bun_alloc::bss_map_inner! { second_map : usize, 4, true }

    #[test]
    fn each_map_has_its_own_hash_of_a_key() {
        // SAFETY: no other code uses these singletons.
        let [first, second] = [first_map(), second_map()].map(|map| unsafe { &mut *map });
        assert_eq!(first.get_or_put(b"/a").hash, first.get_or_put(b"/a/").hash);
        assert_ne!(first.get_or_put(b"/a").hash, second.get_or_put(b"/a").hash);
    }

    bun_alloc::bss_map_inner! { overflowing_map : usize, 4, true }

    #[test]
    fn map_finds_values_after_overflow() {
        // SAFETY: no other code uses this singleton.
        let map = unsafe { &mut *overflowing_map() };
        let indices: Vec<IndexType> = (0..OVERFLOWING)
            .map(|i| {
                let mut result = map.get_or_put(i.to_string().as_bytes());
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
}
