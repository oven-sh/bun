//! `ModuleTable`: the dev server's modules, in insertion order.

use bun_ast::Loader;
use bun_collections::StringArrayHashMap;
use bun_collections::array_hash_map::{
    ArrayHashAdapter, ArrayHashContext, BoxedSliceContext, MapEntry, StringContext,
    VacantEntry as MapVacantEntry,
};
use bun_collections::smallvec::SmallVec;
use enum_map::Enum as _;

use super::memory_cost::{memory_cost_array_hash_map, memory_cost_array_list};

/// A module is its resolved path plus a key loader, as in `bun_bundler::ModuleMap`. Row `i` has the path `keys()[i]`.
pub(crate) struct ModuleTable<V> {
    /// Keys are paths and the hash is of the path alone: the map's own lookups would take any row of a path.
    map: StringArrayHashMap<V>,
    /// The key loader of each row. Not allocated before the first keyed row: a row past its end is bare.
    key_loaders: Vec<Option<Loader>>,
    /// The count of rows that have a key loader.
    keyed_count: usize,
}

/// The rows of one path. Indices, so the table can change while they are visited.
pub(crate) type ModulesOfPath = SmallVec<[usize; 4]>;

struct Key<'a> {
    path: &'a [u8],
    key_loader: Option<Loader>,
    /// Of the path, by the map's own context: `entry_ref` and `re_index` store the same one.
    hash: u32,
}

impl<'a> Key<'a> {
    #[inline]
    fn new(path: &'a [u8], key_loader: Option<Loader>) -> Self {
        Key {
            path,
            key_loader,
            hash: ArrayHashContext::hash(&StringContext, path),
        }
    }
}

struct KeyAdapter<'a> {
    key_loaders: &'a [Option<Loader>],
}

impl ArrayHashAdapter<Key<'_>, Box<[u8]>> for KeyAdapter<'_> {
    #[inline]
    fn hash(&self, key: &Key<'_>) -> u32 {
        key.hash
    }

    #[inline]
    fn eql(&self, a: &Key<'_>, b: &Box<[u8]>, b_index: usize) -> bool {
        self.key_loaders.get(b_index).copied().flatten() == a.key_loader && **b == *a.path
    }
}

/// See `bun_collections::MapEntry`.
pub(crate) enum Entry<'a, V> {
    Occupied(OccupiedEntry<'a, V>),
    Vacant(VacantEntry<'a, V>),
}

pub(crate) struct OccupiedEntry<'a, V> {
    index: usize,
    value: &'a mut V,
}

pub(crate) struct VacantEntry<'a, V> {
    inner: MapVacantEntry<'a, Box<[u8]>, V, BoxedSliceContext<StringContext>>,
    key_loaders: &'a mut Vec<Option<Loader>>,
    keyed_count: &'a mut usize,
    key_loader: Option<Loader>,
}

impl<'a, V> Entry<'a, V> {
    /// The index the row has, or gets when it is inserted.
    #[inline]
    pub(crate) fn index(&self) -> usize {
        match self {
            Entry::Occupied(entry) => entry.index,
            Entry::Vacant(entry) => entry.inner.index(),
        }
    }

    /// Inserts or overwrites.
    pub(crate) fn insert(self, value: V) -> &'a mut V {
        match self {
            Entry::Occupied(entry) => {
                *entry.value = value;
                entry.value
            }
            Entry::Vacant(entry) => entry.insert(value),
        }
    }
}

impl<'a, V> OccupiedEntry<'a, V> {
    #[inline]
    pub(crate) fn into_mut(self) -> &'a mut V {
        self.value
    }
}

impl<'a, V> VacantEntry<'a, V> {
    pub(crate) fn insert(self, value: V) -> &'a mut V {
        if self.key_loader.is_some() {
            // The rows that the column does not reach yet are bare.
            let index = self.inner.index();
            self.key_loaders.resize(index + 1, None);
            self.key_loaders[index] = self.key_loader;
            *self.keyed_count += 1;
        }
        self.inner.insert(value)
    }
}

impl<V> Default for ModuleTable<V> {
    fn default() -> Self {
        Self {
            map: StringArrayHashMap::default(),
            key_loaders: Vec::new(),
            keyed_count: 0,
        }
    }
}

impl<V> ModuleTable<V> {
    #[inline]
    pub(crate) fn len(&self) -> usize {
        self.map.count()
    }

    /// The path of each row. Empty for a tombstone.
    #[inline]
    pub(crate) fn keys(&self) -> &[Box<[u8]>] {
        self.map.keys()
    }

    #[inline]
    pub(crate) fn values(&self) -> &[V] {
        self.map.values()
    }

    #[inline]
    pub(crate) fn values_mut(&mut self) -> &mut [V] {
        self.map.values_mut()
    }

    /// `None` for a bare row.
    #[inline]
    pub(crate) fn key_loader_at(&self, index: usize) -> Option<Loader> {
        self.key_loaders.get(index).copied().flatten()
    }

    /// Only then can two rows hold one path.
    #[inline]
    pub(crate) fn has_keyed_rows(&self) -> bool {
        self.keyed_count > 0
    }

    #[inline]
    fn find(&self, key: &Key<'_>) -> Option<usize> {
        let adapter = KeyAdapter {
            key_loaders: &self.key_loaders,
        };
        self.map.get_index_adapted(key, &adapter)
    }

    #[inline]
    pub(crate) fn get_index(&self, path: &[u8], key_loader: Option<Loader>) -> Option<usize> {
        self.find(&Key::new(path, key_loader))
    }

    pub(crate) fn get(&self, path: &[u8], key_loader: Option<Loader>) -> Option<&V> {
        self.get_index(path, key_loader)
            .map(|index| &self.map.values()[index])
    }

    /// The path is copied only if the module is not in the table.
    pub(crate) fn entry(&mut self, path: &[u8], key_loader: Option<Loader>) -> Entry<'_, V> {
        let inner = if self.keyed_count == 0 && key_loader.is_none() {
            // Every row is bare, so the map's own lookup compares all there is.
            self.map.entry_ref(path)
        } else {
            let key = Key::new(path, key_loader);
            if let Some(index) = self.find(&key) {
                return Entry::Occupied(OccupiedEntry {
                    index,
                    value: &mut self.map.values_mut()[index],
                });
            }
            let adapter = KeyAdapter {
                key_loaders: &self.key_loaders,
            };
            self.map.entry_adapted(&key, &adapter, Box::from(path))
        };
        match inner {
            MapEntry::Occupied(entry) => Entry::Occupied(OccupiedEntry {
                index: entry.index(),
                value: entry.into_mut(),
            }),
            MapEntry::Vacant(inner) => Entry::Vacant(VacantEntry {
                inner,
                key_loaders: &mut self.key_loaders,
                keyed_count: &mut self.keyed_count,
                key_loader,
            }),
        }
    }

    /// The bare row of `path`, then its keyed rows in the order of `Loader`. One lookup while no row is keyed.
    pub(crate) fn modules_of_path(&self, path: &[u8]) -> ModulesOfPath {
        let mut key = Key::new(path, None);
        let mut rows = ModulesOfPath::new();
        rows.extend(self.find(&key));
        if self.keyed_count > 0 {
            for loader in 0..Loader::LENGTH {
                key.key_loader = Some(Loader::from_usize(loader));
                rows.extend(self.find(&key));
            }
        }
        rows
    }

    /// True if another row holds the path of row `index`.
    pub(crate) fn path_has_other_module(&self, index: usize) -> bool {
        self.keyed_count > 0
            && self
                .modules_of_path(&self.map.keys()[index])
                .into_iter()
                .any(|other| other != index)
    }

    /// Frees the path of a row. The row keeps its index, so the indices of the other rows stay valid.
    pub(crate) fn tombstone(&mut self, index: usize) {
        self.map.keys_mut()[index] = Box::default();
        if self
            .key_loaders
            .get_mut(index)
            .and_then(Option::take)
            .is_some()
        {
            self.keyed_count -= 1;
        }
    }

    /// Removes the row of a key. The last row takes its index.
    pub(crate) fn swap_remove(&mut self, path: &[u8], key_loader: Option<Loader>) -> Option<V> {
        let index = self.get_index(path, key_loader)?;
        let last = self.map.count() - 1;
        let moved = self.key_loader_at(last);
        let (_, value) = self.map.swap_remove_at(index);
        if let Some(slot) = self.key_loaders.get_mut(index) {
            *slot = moved;
        }
        self.key_loaders.truncate(last);
        self.keyed_count -= usize::from(key_loader.is_some());
        Some(value)
    }

    /// Zero until the first keyed row.
    pub(crate) fn key_loaders_cost(&self) -> usize {
        memory_cost_array_list(&self.key_loaders)
    }

    /// Does not count the paths.
    pub(crate) fn memory_cost(&self) -> usize {
        memory_cost_array_hash_map(&self.map) + self.key_loaders_cost()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(table: &mut ModuleTable<u32>, path: &[u8], key_loader: Option<Loader>) -> usize {
        let entry = table.entry(path, key_loader);
        assert!(matches!(entry, Entry::Vacant(_)));
        let index = entry.index();
        entry.insert(index as u32);
        index
    }

    fn path(i: usize) -> Vec<u8> {
        format!("/project/src/file-{i}.ts").into_bytes()
    }

    #[test]
    fn bare_rows_do_not_allocate_the_key_loader_column() {
        let mut table = ModuleTable::<u32>::default();
        // Past the size at which the map builds its index.
        for i in 0..100 {
            assert_eq!(put(&mut table, &path(i), None), i);
        }
        for i in 0..100 {
            assert!(matches!(table.entry(&path(i), None), Entry::Occupied(_)));
            assert_eq!(table.get_index(&path(i), None), Some(i));
            assert_eq!(table.get(&path(i), None), Some(&(i as u32)));
            assert_eq!(table.get_index(&path(i), Some(Loader::Text)), None);
            assert_eq!(table.key_loader_at(i), None);
            assert_eq!(table.modules_of_path(&path(i)).as_slice(), &[i]);
            assert!(!table.path_has_other_module(i));
        }
        table.tombstone(3);
        assert_eq!(table.get_index(&path(3), None), None);
        assert_eq!(table.swap_remove(&path(4), None), Some(4));
        assert_eq!(table.get_index(&path(99), None), Some(4));
        assert_eq!(table.len(), 99);
        assert_eq!(table.keyed_count, 0);
        assert_eq!(table.key_loaders.capacity(), 0);
        assert_eq!(table.key_loaders_cost(), 0);
        assert!(!table.has_keyed_rows());

        // The first keyed row allocates the column, up to its own index.
        let keyed = put(&mut table, &path(0), Some(Loader::Text));
        assert_eq!(keyed, 99);
        assert_eq!(table.keyed_count, 1);
        assert_eq!(table.key_loaders.len(), 100);
        assert!(table.key_loaders.capacity() >= 100);
        assert!(table.key_loaders_cost() > 0);
        assert!(table.has_keyed_rows());
    }

    #[test]
    fn first_keyed_row_fills_the_column_for_the_rows_before_it() {
        let mut table = ModuleTable::<u32>::default();
        for i in 0..20 {
            put(&mut table, &path(i), None);
        }
        let text = put(&mut table, &path(7), Some(Loader::Text));
        assert_eq!(text, 20);
        assert_eq!(table.key_loaders.len(), 21);
        assert_eq!(table.keyed_count, 1);
        for i in 0..20 {
            assert_eq!(table.key_loader_at(i), None);
        }
        assert_eq!(table.key_loader_at(text), Some(Loader::Text));

        // One path, two rows.
        assert_eq!(table.get_index(&path(7), None), Some(7));
        assert_eq!(table.get_index(&path(7), Some(Loader::Text)), Some(text));
        assert_eq!(table.get_index(&path(7), Some(Loader::Toml)), None);
        assert_eq!(table.get(&path(7), Some(Loader::Text)), Some(&20));
        let entry = table.entry(&path(7), Some(Loader::Text));
        assert!(matches!(entry, Entry::Occupied(_)));
        assert_eq!(entry.index(), text);
        let entry = table.entry(&path(7), None);
        assert!(matches!(entry, Entry::Occupied(_)));
        assert_eq!(entry.index(), 7);
        assert_eq!(*entry.insert(70), 70);
        assert_eq!(table.values()[7], 70);
        assert_eq!(table.values()[text], 20);

        // A bare row behind the last keyed row is past the end of the column.
        let bare = put(&mut table, &path(100), None);
        assert_eq!(table.key_loaders.len(), 21);
        assert_eq!(table.key_loader_at(bare), None);
        assert_eq!(table.get_index(&path(100), None), Some(bare));
        assert_eq!(table.get_index(&path(100), Some(Loader::Text)), None);

        // A keyed row whose path has no bare row.
        let toml = put(&mut table, &path(200), Some(Loader::Toml));
        assert_eq!(table.key_loader_at(bare), None);
        assert_eq!(table.key_loader_at(toml), Some(Loader::Toml));
        assert_eq!(table.get_index(&path(200), None), None);
        assert_eq!(table.keyed_count, 2);
        assert_eq!(table.len(), 23);
    }

    #[test]
    fn modules_of_path_yields_every_row_of_the_path() {
        let mut table = ModuleTable::<u32>::default();
        let other = put(&mut table, b"/other.ts", None);
        let text = put(&mut table, b"/settings.data", Some(Loader::Text));
        let bare = put(&mut table, b"/settings.data", None);
        let toml = put(&mut table, b"/settings.data", Some(Loader::Toml));
        let keyed_only = put(&mut table, b"/keyed.css", Some(Loader::Text));

        assert_eq!(
            table.modules_of_path(b"/settings.data").as_slice(),
            &[bare, toml, text]
        );
        assert_eq!(table.modules_of_path(b"/other.ts").as_slice(), &[other]);
        assert_eq!(
            table.modules_of_path(b"/keyed.css").as_slice(),
            &[keyed_only]
        );
        assert!(table.modules_of_path(b"/missing.ts").is_empty());

        assert!(table.path_has_other_module(text));
        assert!(table.path_has_other_module(bare));
        assert!(!table.path_has_other_module(other));
        assert!(!table.path_has_other_module(keyed_only));
    }

    #[test]
    fn tombstone_and_swap_remove_keep_the_keyed_count() {
        let mut table = ModuleTable::<u32>::default();
        let bare = put(&mut table, b"/a.data", None);
        let text = put(&mut table, b"/a.data", Some(Loader::Text));
        let toml = put(&mut table, b"/a.data", Some(Loader::Toml));
        let last = put(&mut table, b"/b.ts", None);
        assert_eq!(table.keyed_count, 2);

        table.tombstone(text);
        assert_eq!(table.keyed_count, 1);
        assert_eq!(table.len(), 4);
        assert!(table.keys()[text].is_empty());
        assert_eq!(table.key_loader_at(text), None);
        assert_eq!(table.get_index(b"/a.data", Some(Loader::Text)), None);
        assert_eq!(table.modules_of_path(b"/a.data").as_slice(), &[bare, toml]);
        // The index of a tombstone is not given out again.
        assert_eq!(put(&mut table, b"/a.data", Some(Loader::Text)), 4);
        assert_eq!(table.keyed_count, 2);

        table.tombstone(bare);
        assert_eq!(table.keyed_count, 2);
        assert_eq!(table.get_index(b"/a.data", None), None);
        assert_eq!(table.modules_of_path(b"/a.data").as_slice(), &[toml, 4]);

        // The last row is keyed and takes the index of a bare row.
        assert_eq!(table.swap_remove(b"/b.ts", None), Some(last as u32));
        assert_eq!(table.get_index(b"/a.data", Some(Loader::Text)), Some(last));
        assert_eq!(table.key_loader_at(last), Some(Loader::Text));
        assert_eq!(table.keyed_count, 2);
        assert_eq!(table.len(), 4);

        // A keyed row is removed and the last row, also keyed, takes its index.
        assert_eq!(
            table.swap_remove(b"/a.data", Some(Loader::Toml)),
            Some(toml as u32)
        );
        assert_eq!(table.get_index(b"/a.data", Some(Loader::Toml)), None);
        assert_eq!(table.get_index(b"/a.data", Some(Loader::Text)), Some(toml));
        assert_eq!(table.keyed_count, 1);
        assert_eq!(table.len(), 3);

        assert_eq!(table.swap_remove(b"/a.data", Some(Loader::Text)), Some(4));
        assert_eq!(table.swap_remove(b"/a.data", Some(Loader::Text)), None);
        assert_eq!(table.keyed_count, 0);
        assert!(table.modules_of_path(b"/a.data").is_empty());
    }
}
