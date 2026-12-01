use std::alloc::Global;

use bun_collections::string_hash_map::EntryRef;
use bun_collections::{StringHashMap, StringHashMapKey};
use bun_paths::fs::is_file_namespace;
use enum_map::EnumMap;

use crate::IndexStringMap::IndexInt;
use crate::options::Loader;

/// Abstracts over the two structurally-identical `Path` ports (`bun_paths::fs::Path`
/// and `bun_resolver::fs::Path`) so the bundler can key the map with either while
/// the crates converge.
pub trait PathLike {
    fn path_text(&self) -> &[u8];
    fn path_namespace(&self) -> &[u8];
}

// `bun_resolver::fs::Path` is now a re-export of `bun_paths::fs::Path` (D090),
// so a single impl covers both.
impl PathLike for bun_paths::fs::Path<'_> {
    #[inline]
    fn path_text(&self) -> &[u8] {
        self.text
    }
    #[inline]
    fn path_namespace(&self) -> &[u8] {
        self.namespace
    }
}

/// The modules of one namespace.
struct Table<V> {
    by_path: StringHashMap<V>,
    /// The `Some(loader)` keys: a `with { type }` import of a file under another loader. Rare.
    by_loader: Option<Box<EnumMap<Loader, StringHashMap<V>>>>,
}

impl<V> Default for Table<V> {
    fn default() -> Self {
        Table {
            by_path: StringHashMap::default(),
            by_loader: None,
        }
    }
}

impl<V> Table<V> {
    fn map(&mut self, key_loader: Option<Loader>) -> &mut StringHashMap<V> {
        match key_loader {
            None => &mut self.by_path,
            Some(loader) => &mut self
                .by_loader
                .get_or_insert_with(|| Box::new(EnumMap::from_fn(|_| StringHashMap::default())))
                [loader],
        }
    }

    fn drain(&mut self) -> impl Iterator<Item = (StringHashMapKey, Option<Loader>, V)> {
        let by_path = self
            .by_path
            .drain()
            .map(|(text, value)| (text, None, value));
        let by_loader = self.by_loader.iter_mut().flat_map(|by_loader| {
            by_loader.iter_mut().flat_map(|(loader, map)| {
                map.drain()
                    .map(move |(text, value)| (text, Some(loader), value))
            })
        });
        by_path.chain(by_loader)
    }
}

impl<V: Copy + Default> Table<V> {
    fn get(&self, text: &[u8], key_loader: Option<Loader>) -> Option<V> {
        match key_loader {
            None => self.by_path.get(text).copied(),
            Some(loader) => self.by_loader.as_ref()?[loader].get(text).copied(),
        }
    }

    fn get_or_put(
        &mut self,
        text: &[u8],
        key_loader: Option<Loader>,
    ) -> Result<GetOrPutResult<'_, V>, bun_alloc::AllocError> {
        // PERF: bun_collections::StringHashMap is keyed by `Box<[u8]>`, so we dupe here.
        // Revisit once StringHashMap gains a borrowed-key variant.
        self.map(key_loader).get_or_put(text)
    }

    /// Forgets the modules of `text` under every key loader.
    fn remove(&mut self, text: &[u8]) -> bool {
        let mut removed = self.by_path.remove(text).is_some();
        if let Some(by_loader) = &mut self.by_loader {
            for map in by_loader.values_mut() {
                removed |= map.remove(text).is_some();
            }
        }
        removed
    }
}

/// What names a module besides its path.
#[derive(Clone, Copy, Default)]
pub struct ModuleKey<'q> {
    /// `None` for the loader the path gets by default.
    pub loader: Option<Loader>,
    /// The `?query` of an import whose file resolves only without it, unless the query chose `loader`. Else empty.
    pub query: &'q [u8],
}

impl From<Option<Loader>> for ModuleKey<'_> {
    fn from(loader: Option<Loader>) -> Self {
        ModuleKey { loader, query: b"" }
    }
}

/// The modules of one query.
struct Namespaces<V> {
    files: Table<V>,
    /// Every namespace but `file`. Only plugins and a few virtual modules fill it, and a lookup does not allocate.
    others: Option<Box<StringHashMap<Table<V>>>>,
}

impl<V> Default for Namespaces<V> {
    fn default() -> Self {
        Namespaces {
            files: Table::default(),
            others: None,
        }
    }
}

impl<V> Namespaces<V> {
    fn table_mut(&mut self, namespace: &[u8]) -> Result<&mut Table<V>, bun_alloc::AllocError> {
        if is_file_namespace(namespace) {
            return Ok(&mut self.files);
        }
        Ok(self
            .others
            .get_or_insert_default()
            .get_or_put(namespace)?
            .value_ptr)
    }

    /// (namespace, text, key loader, value). The namespace of a file is empty.
    fn drain(&mut self) -> impl Iterator<Item = (&[u8], StringHashMapKey, Option<Loader>, V)> {
        let files = self
            .files
            .drain()
            .map(|(text, loader, value)| (&b""[..], text, loader, value));
        let others = self.others.iter_mut().flat_map(|others| {
            others.iter_mut().flat_map(|(namespace, table)| {
                table
                    .drain()
                    .map(move |(text, loader, value)| (&**namespace, text, loader, value))
            })
        });
        files.chain(others)
    }
}

impl<V: Copy + Default> Namespaces<V> {
    fn table(&self, namespace: &[u8]) -> Option<&Table<V>> {
        if is_file_namespace(namespace) {
            return Some(&self.files);
        }
        self.others.as_ref()?.get(namespace)
    }

    /// Forgets the modules of `path` under every key loader.
    fn remove_path(&mut self, path: &impl PathLike) -> bool {
        let namespace = path.path_namespace();
        if is_file_namespace(namespace) {
            return self.files.remove(path.path_text());
        }
        self.others
            .as_mut()
            .and_then(|others| others.get_mut(namespace))
            .is_some_and(|table| table.remove(path.path_text()))
    }
}

/// A module is its namespace, its resolved path, and a `ModuleKey`.
/// The functions that take `text` are for files.
pub struct ModuleMap<V> {
    /// The modules of the empty query.
    plain: Namespaces<V>,
    /// By query. Only an import like `./a.js?v=2` fills it, and a lookup does not allocate.
    queries: Option<Box<StringHashMap<Namespaces<V>>>>,
}

pub type PathToSourceIndexMap = ModuleMap<IndexInt>;

/// std `HashMap::entry` doesn't expose
/// `found_existing` + value-ptr together, so we hand-roll a thin shim.
pub(crate) type GetOrPutResult<'a, V> = bun_collections::string_hash_map::GetOrPutResult<'a, V>;

impl<V> Default for ModuleMap<V> {
    fn default() -> Self {
        ModuleMap {
            plain: Namespaces::default(),
            queries: None,
        }
    }
}

impl<V> ModuleMap<V> {
    #[inline]
    fn of_query_mut(&mut self, query: &[u8]) -> Result<&mut Namespaces<V>, bun_alloc::AllocError> {
        if query.is_empty() {
            return Ok(&mut self.plain);
        }
        self.of_nonempty_query_mut(query)
    }

    #[cold]
    fn of_nonempty_query_mut(
        &mut self,
        query: &[u8],
    ) -> Result<&mut Namespaces<V>, bun_alloc::AllocError> {
        Ok(self
            .queries
            .get_or_insert_default()
            .get_or_put(query)?
            .value_ptr)
    }

    fn of_every_query_mut(&mut self) -> impl Iterator<Item = &mut Namespaces<V>> {
        let queries = self.queries.iter_mut();
        core::iter::once(&mut self.plain).chain(queries.flat_map(|queries| queries.values_mut()))
    }

    pub(crate) fn entry_ref_keyed<'k>(
        &mut self,
        path: &'k impl PathLike,
        key: ModuleKey<'_>,
    ) -> EntryRef<'_, 'k, V, Global> {
        self.of_query_mut(key.query)
            .and_then(|namespaces| namespaces.table_mut(path.path_namespace()))
            .expect("oom")
            .map(key.loader)
            .entry_ref(path.path_text())
    }

    pub(crate) fn reserve(&mut self, additional: usize) {
        self.plain.files.by_path.reserve(additional);
    }

    pub(crate) fn clear(&mut self) {
        self.plain.files.by_path.clear();
        self.plain.files.by_loader = None;
        self.plain.others = None;
        self.queries = None;
    }

    /// (namespace, text, key, value). The namespace of a file is empty.
    pub(crate) fn drain(
        &mut self,
    ) -> impl Iterator<Item = (&[u8], StringHashMapKey, ModuleKey<'_>, V)> {
        let plain = self
            .plain
            .drain()
            .map(|(namespace, text, loader, value)| (namespace, text, loader.into(), value));
        let queries = self.queries.iter_mut().flat_map(|queries| {
            queries.iter_mut().flat_map(|(query, namespaces)| {
                namespaces
                    .drain()
                    .map(move |(namespace, text, loader, value)| {
                        (namespace, text, ModuleKey { loader, query }, value)
                    })
            })
        });
        plain.chain(queries)
    }
}

impl<V: Copy + Default> ModuleMap<V> {
    #[inline]
    fn of_query(&self, query: &[u8]) -> Option<&Namespaces<V>> {
        if query.is_empty() {
            return Some(&self.plain);
        }
        self.of_nonempty_query(query)
    }

    #[cold]
    fn of_nonempty_query(&self, query: &[u8]) -> Option<&Namespaces<V>> {
        self.queries.as_ref()?.get(query)
    }

    pub(crate) fn get(&self, text: impl AsRef<[u8]>) -> Option<V> {
        self.plain.files.get(text.as_ref(), None)
    }

    // Takes `&[u8]` (not `impl AsRef<[u8]>`)
    // to avoid E0283 inference ambiguity at `.into()` call sites in bundle_v2.
    pub(crate) fn put(&mut self, text: &[u8], value: V) -> Result<(), bun_alloc::AllocError> {
        *self.plain.files.get_or_put(text, None)?.value_ptr = value;
        Ok(())
    }

    /// Forgets the modules of `text` under every key.
    pub fn remove(&mut self, text: impl AsRef<[u8]>) -> bool {
        let text = text.as_ref();
        self.of_every_query_mut().fold(false, |removed, modules| {
            modules.files.remove(text) | removed
        })
    }

    pub(crate) fn get_path(&self, path: &impl PathLike) -> Option<V> {
        self.get_keyed(path, ModuleKey::default())
    }

    pub(crate) fn put_path(
        &mut self,
        path: &impl PathLike,
        value: V,
    ) -> Result<(), bun_alloc::AllocError> {
        self.put_keyed(path, ModuleKey::default(), value)
    }

    pub(crate) fn get_or_put_path(
        &mut self,
        path: &impl PathLike,
    ) -> Result<GetOrPutResult<'_, V>, bun_alloc::AllocError> {
        self.get_or_put_keyed(path, ModuleKey::default())
    }

    /// Forgets the modules of `path` under every key.
    pub(crate) fn remove_path(&mut self, path: &impl PathLike) -> bool {
        self.of_every_query_mut().fold(false, |removed, modules| {
            modules.remove_path(path) | removed
        })
    }

    // The lookup of every import record: only the test of the query is added to `Table::get`.
    #[inline(always)]
    pub(crate) fn get_keyed(&self, path: &impl PathLike, key: ModuleKey<'_>) -> Option<V> {
        self.of_query(key.query)?
            .table(path.path_namespace())?
            .get(path.path_text(), key.loader)
    }

    pub(crate) fn put_keyed(
        &mut self,
        path: &impl PathLike,
        key: ModuleKey<'_>,
        value: V,
    ) -> Result<(), bun_alloc::AllocError> {
        *self.get_or_put_keyed(path, key)?.value_ptr = value;
        Ok(())
    }

    pub(crate) fn get_or_put_keyed(
        &mut self,
        path: &impl PathLike,
        key: ModuleKey<'_>,
    ) -> Result<GetOrPutResult<'_, V>, bun_alloc::AllocError> {
        self.get_or_put_key(path.path_namespace(), path.path_text(), key)
    }

    /// The parts of a key that `drain` gave.
    pub(crate) fn get_or_put_key(
        &mut self,
        namespace: &[u8],
        text: &[u8],
        key: ModuleKey<'_>,
    ) -> Result<GetOrPutResult<'_, V>, bun_alloc::AllocError> {
        self.of_query_mut(key.query)?
            .table_mut(namespace)?
            .get_or_put(text, key.loader)
    }
}
