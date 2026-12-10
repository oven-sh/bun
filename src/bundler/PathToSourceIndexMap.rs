use std::alloc::Global;
use std::borrow::Cow;

use bun_ast::{ImportRecord, ImportRecordFlags};
use bun_collections::string_hash_map::EntryRef;
use bun_collections::{StringHashMap, StringHashMapKey};
use bun_paths::fs::is_file_namespace;
use bun_sort::SharedSort;

use crate::IndexStringMap::IndexInt;

/// Abstracts over the two structurally-identical `Path` ports (`bun_paths::fs::Path`
/// and `bun_resolver::fs::Path`) so the bundler can key the map with either while
/// the crates converge.
pub trait PathLike {
    fn path_text(&self) -> &[u8];
    /// With the ignored suffix, if there is one.
    fn path_namespace(&self) -> Cow<'_, [u8]>;
}

// `bun_resolver::fs::Path` is now a re-export of `bun_paths::fs::Path` (D090),
// so a single impl covers both.
impl PathLike for bun_paths::fs::Path<'_> {
    #[inline]
    fn path_text(&self) -> &[u8] {
        self.text
    }
    #[inline]
    fn path_namespace(&self) -> Cow<'_, [u8]> {
        match self.ignored_suffix() {
            b"" => self.namespace.into(),
            suffix if self.is_file() => suffix.into(),
            suffix => [self.namespace, suffix].concat().into(),
        }
    }
}

/// What tells the module of `record` from others with its path: the text inside `with { ... }`. Usually empty.
pub(crate) fn variant_of(record: &ImportRecord) -> Vec<u8> {
    let mut entries: Vec<(&[u8], &[u8])> = Vec::new();
    if record.flags.contains(ImportRecordFlags::KEYED_BY_LOADER)
        && let Some(loader) = record.loader
    {
        entries.push((b"type", loader.type_attribute().as_bytes()));
    }
    if record
        .flags
        .contains(ImportRecordFlags::KEYED_BY_ATTRIBUTES)
    {
        entries.extend(
            record
                .attributes
                .entries
                .iter()
                .map(|entry| (entry.key, entry.value)),
        );
        entries.shared_sort_unstable();
        entries.dedup();
    }

    // The text becomes part of a pretty path, which is printed in comments.
    fn push_escaped(text: &mut Vec<u8>, bytes: &[u8]) {
        for &byte in bytes {
            if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.') {
                text.push(byte);
            } else {
                text.extend_from_slice(format!("%{byte:02X}").as_bytes());
            }
        }
    }
    let mut text = Vec::new();
    for (key, value) in entries {
        if !text.is_empty() {
            text.extend_from_slice(b", ");
        }
        push_escaped(&mut text, key);
        text.extend_from_slice(b": '");
        push_escaped(&mut text, value);
        text.push(b'\'');
    }
    text
}

/// The modules of one namespace.
struct Table<V> {
    by_path: StringHashMap<V>,
    /// By `variant_of`, then by path. Rare.
    by_variant: Option<Box<StringHashMap<StringHashMap<V>>>>,
}

impl<V> Default for Table<V> {
    fn default() -> Self {
        Table {
            by_path: StringHashMap::default(),
            by_variant: None,
        }
    }
}

impl<V> Table<V> {
    fn map(&mut self, variant: &[u8]) -> &mut StringHashMap<V> {
        if variant.is_empty() {
            return &mut self.by_path;
        }
        bun_core::handle_oom(self.by_variant.get_or_insert_default().get_or_put(variant)).value_ptr
    }

    fn drain(&mut self) -> impl Iterator<Item = (StringHashMapKey, &[u8], V)> {
        let by_path = self
            .by_path
            .drain()
            .map(|(text, value)| (text, &b""[..], value));
        let by_variant = self.by_variant.iter_mut().flat_map(|by_variant| {
            by_variant.iter_mut().flat_map(|(variant, map)| {
                map.drain()
                    .map(move |(text, value)| (text, &**variant, value))
            })
        });
        by_path.chain(by_variant)
    }
}

impl<V: Copy + Default> Table<V> {
    fn get(&self, text: &[u8], variant: &[u8]) -> Option<V> {
        match variant {
            b"" => self.by_path.get(text).copied(),
            _ => self.by_variant.as_ref()?.get(variant)?.get(text).copied(),
        }
    }

    fn get_or_put(
        &mut self,
        text: &[u8],
        variant: &[u8],
    ) -> Result<GetOrPutResult<'_, V>, bun_alloc::AllocError> {
        // PERF: bun_collections::StringHashMap is keyed by `Box<[u8]>`, so we dupe here.
        // Revisit once StringHashMap gains a borrowed-key variant.
        self.map(variant).get_or_put(text)
    }

    /// Forgets the modules of `text` under every variant.
    fn remove(&mut self, text: &[u8]) -> bool {
        let mut removed = self.by_path.remove(text).is_some();
        if let Some(by_variant) = &mut self.by_variant {
            for map in by_variant.values_mut() {
                removed |= map.remove(text).is_some();
            }
        }
        removed
    }
}

/// A module is its namespace, its resolved path, and a variant (`variant_of`).
/// The functions that take `text` are for files.
pub struct ModuleMap<V> {
    files: Table<V>,
    /// Every namespace but `file`. Only plugins and a few virtual modules fill it, and a lookup does not allocate.
    namespaces: Option<Box<StringHashMap<Table<V>>>>,
}

pub type PathToSourceIndexMap = ModuleMap<IndexInt>;

/// std `HashMap::entry` doesn't expose
/// `found_existing` + value-ptr together, so we hand-roll a thin shim.
pub(crate) type GetOrPutResult<'a, V> = bun_collections::string_hash_map::GetOrPutResult<'a, V>;

impl<V> Default for ModuleMap<V> {
    fn default() -> Self {
        ModuleMap {
            files: Table::default(),
            namespaces: None,
        }
    }
}

impl<V> ModuleMap<V> {
    fn table_mut(&mut self, namespace: &[u8]) -> Result<&mut Table<V>, bun_alloc::AllocError> {
        if is_file_namespace(namespace) {
            return Ok(&mut self.files);
        }
        Ok(self
            .namespaces
            .get_or_insert_default()
            .get_or_put(namespace)?
            .value_ptr)
    }

    pub(crate) fn entry_ref_keyed<'k>(
        &mut self,
        path: &'k impl PathLike,
        variant: &[u8],
    ) -> EntryRef<'_, 'k, V, Global> {
        self.table_mut(&path.path_namespace())
            .expect("oom")
            .map(variant)
            .entry_ref(path.path_text())
    }

    pub(crate) fn reserve(&mut self, additional: usize) {
        self.files.by_path.reserve(additional);
    }

    pub(crate) fn clear(&mut self) {
        self.files.by_path.clear();
        self.files.by_variant = None;
        self.namespaces = None;
    }

    /// (namespace, text, variant, value). The namespace of a file is empty.
    pub(crate) fn drain(&mut self) -> impl Iterator<Item = (&[u8], StringHashMapKey, &[u8], V)> {
        let files = self
            .files
            .drain()
            .map(|(text, variant, value)| (&b""[..], text, variant, value));
        let others = self.namespaces.iter_mut().flat_map(|namespaces| {
            namespaces.iter_mut().flat_map(|(namespace, table)| {
                table
                    .drain()
                    .map(move |(text, variant, value)| (&**namespace, text, variant, value))
            })
        });
        files.chain(others)
    }
}

impl<V: Copy + Default> ModuleMap<V> {
    fn table(&self, namespace: &[u8]) -> Option<&Table<V>> {
        if is_file_namespace(namespace) {
            return Some(&self.files);
        }
        self.namespaces.as_ref()?.get(namespace)
    }

    pub(crate) fn get(&self, text: impl AsRef<[u8]>) -> Option<V> {
        self.files.get(text.as_ref(), b"")
    }

    // Takes `&[u8]` (not `impl AsRef<[u8]>`)
    // to avoid E0283 inference ambiguity at `.into()` call sites in bundle_v2.
    pub(crate) fn put(&mut self, text: &[u8], value: V) -> Result<(), bun_alloc::AllocError> {
        *self.files.get_or_put(text, b"")?.value_ptr = value;
        Ok(())
    }

    /// Forgets the modules of `text` under every variant.
    pub fn remove(&mut self, text: impl AsRef<[u8]>) -> bool {
        self.files.remove(text.as_ref())
    }

    pub(crate) fn get_path(&self, path: &impl PathLike) -> Option<V> {
        self.get_keyed(path, b"")
    }

    pub(crate) fn put_path(
        &mut self,
        path: &impl PathLike,
        value: V,
    ) -> Result<(), bun_alloc::AllocError> {
        self.put_keyed(path, b"", value)
    }

    pub(crate) fn get_or_put_path(
        &mut self,
        path: &impl PathLike,
    ) -> Result<GetOrPutResult<'_, V>, bun_alloc::AllocError> {
        self.get_or_put_keyed(path, b"")
    }

    pub(crate) fn remove_path(&mut self, path: &impl PathLike) -> bool {
        let namespace: &[u8] = &path.path_namespace();
        if is_file_namespace(namespace) {
            return self.files.remove(path.path_text());
        }
        self.namespaces
            .as_mut()
            .and_then(|namespaces| namespaces.get_mut(namespace))
            .is_some_and(|table| table.remove(path.path_text()))
    }

    pub(crate) fn get_keyed(&self, path: &impl PathLike, variant: &[u8]) -> Option<V> {
        self.table(&path.path_namespace())?
            .get(path.path_text(), variant)
    }

    pub(crate) fn put_keyed(
        &mut self,
        path: &impl PathLike,
        variant: &[u8],
        value: V,
    ) -> Result<(), bun_alloc::AllocError> {
        *self.get_or_put_keyed(path, variant)?.value_ptr = value;
        Ok(())
    }

    pub(crate) fn get_or_put_keyed(
        &mut self,
        path: &impl PathLike,
        variant: &[u8],
    ) -> Result<GetOrPutResult<'_, V>, bun_alloc::AllocError> {
        self.get_or_put_key(&path.path_namespace(), path.path_text(), variant)
    }

    /// The parts of a key that `drain` gave.
    pub(crate) fn get_or_put_key(
        &mut self,
        namespace: &[u8],
        text: &[u8],
        variant: &[u8],
    ) -> Result<GetOrPutResult<'_, V>, bun_alloc::AllocError> {
        self.table_mut(namespace)?.get_or_put(text, variant)
    }
}
