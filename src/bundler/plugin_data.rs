//! `pluginData` goes from an `onResolve` result to `onLoad`, and from an `onLoad` result to the `onResolve` of each import.

use bun_ast::{Loader, LoaderHashTable};
use bun_collections::StringHashMap;
use bun_resolver::PluginData;
use bun_resolver::fs::PathResolverExt as _;
use bun_threading::Guarded;

use crate::bundle_v2::api::JSBundler::{
    Load, LoadOwner, Resolve, ResolveOwner, ResolveValue, With,
};

#[derive(Default)]
pub struct PluginDataSlots {
    /// No request will get its value, so the next value takes its place.
    free: Guarded<Option<PluginData>>,
    /// By what tells modules apart. A module is loaded for the first answer that names it.
    first_answers: Guarded<StringHashMap<PluginData>>,
    /// By path. `--aot` has no parse task to carry the data, and loads each path once.
    /// The one task of a page can be that of an import with a suffix, which has none.
    resolved: Guarded<StringHashMap<PluginData>>,
    loaded: Guarded<StringHashMap<PluginData>>,
}

fn key(namespace: &[u8], path: &[u8]) -> Vec<u8> {
    match namespace {
        b"" => [b"file\0", path].concat(),
        _ => [namespace, b"\0", path].concat(),
    }
}

fn append_attributes(key: &mut Vec<u8>, with: &With) {
    for text in with.iter().flat_map(|(name, value)| [name, value]) {
        key.push(0);
        key.extend_from_slice(text);
    }
}

impl PluginDataSlots {
    pub fn take_free(&self) -> Option<PluginData> {
        self.free.lock().take()
    }

    /// Runs on the plugins' thread, which can be thousands of answers ahead of the bundle thread.
    pub(crate) fn add_resolve(&self, resolve: &mut Resolve, loaders: &LoaderHashTable) {
        let (Some(data), ResolveValue::Success(answer)) = (resolve.returned_data, &resolve.value)
        else {
            return;
        };
        let mut key = key(&answer.namespace, &answer.path);
        if !matches!(resolve.owner, ResolveOwner::Bundle) {
            let unused = match answer.suffix.is_empty() {
                true => self.resolved.lock().fetch_put(&key, data),
                false => Some(data),
            };
            *self.free.lock() = unused;
            return;
        }

        let record = &resolve.import_record;
        append_attributes(&mut key, &record.with);
        let page_key_len = key.len();
        key.extend_from_slice(&[0, record.original_target as u8, record.kind as u8]);
        key.extend_from_slice(&answer.suffix);
        let mut first_answers = self.first_answers.lock();
        match first_answers.get(&key[..]) {
            Some(&first) => *self.free.lock() = resolve.returned_data.replace(first),
            None => {
                first_answers.put(&key, data);
                if answer.suffix.is_empty()
                    && bun_paths::fs::Path::init(&answer.path).loader(loaders) == Some(Loader::Html)
                {
                    self.resolved.lock().put(&key[..page_key_len], data);
                }
            }
        }
    }

    pub(crate) fn add_load(&self, load: &Load) {
        if let (
            Some(data),
            LoadOwner::Waiter {
                namespace, path, ..
            },
        ) = (load.returned_data, &load.owner)
        {
            self.loaded.lock().put(&key(namespace, path), data);
        }
    }
}

impl Resolve<'_> {
    pub fn plugin_data(&self, slots: &PluginDataSlots) -> Option<PluginData> {
        let record = &self.import_record;
        match self.owner {
            ResolveOwner::Bundle => record.plugin_data,
            ResolveOwner::Waiter(_) | ResolveOwner::Batch(..) => {
                let importer = key(record.importer_namespace, record.source_file);
                slots.loaded.lock().get(&importer[..]).copied()
            }
        }
    }
}

impl Load<'_> {
    pub fn plugin_data(&self, slots: &PluginDataSlots) -> Option<PluginData> {
        if let LoadOwner::Bundle(task) = &self.owner
            && (task.plugin_data.is_some() || self.path_loader != Some(Loader::Html))
        {
            return task.plugin_data;
        }
        let path = self.owner.path();
        let mut key = key(path.namespace, path.text);
        if matches!(self.owner, LoadOwner::Bundle(_)) {
            append_attributes(&mut key, &self.owner.with().unwrap_or_default());
        }
        slots.resolved.lock().get(&key[..]).copied()
    }
}
