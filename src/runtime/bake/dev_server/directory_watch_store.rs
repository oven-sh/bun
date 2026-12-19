//! `DirectoryWatchStore`: directory watches that retry failed import resolutions.

use super::incremental_graph::AnyFileIndex;
use super::*;
use bun_ast::ImportKind;
use bun_paths::{Path, dirname_or_root};

/// `DevServer.DirectoryWatchStore` — sparse map of directories under watch
/// for resolution-failure recovery.
///
/// When a file fails to import a relative path, directory watchers are added
/// so that when a matching file is created, the dependencies can be rebuilt.
/// This handles HMR cases where a user writes an import before creating the
/// file, or moves files around. A package that is not found is retried when one is
/// installed. Not thread-safe.
///
/// Known gap: when the importing file fixes its resolution (the failing
/// import is removed or renamed), nothing walks this store to release the
/// now-unneeded watcher; it stays until the directory changes or the file
/// is evicted from the incremental graph.
#[derive(Default)]
pub(crate) struct DirectoryWatchStore {
    pub(crate) watches: StringArrayHashMap<Entry>,
    pub(crate) dependencies: Vec<Dep>,
    /// Dependencies cannot be re-ordered. This list tracks what indexes are free.
    pub(crate) dependencies_free_list: Vec<u32>,
}

impl DirectoryWatchStore {
    /// Returns a dependency slot to the free list so it can be reused.
    pub(crate) fn free_dependency_index(&mut self, index: u32) {
        self.dependencies[index as usize].specifier = Box::default();
        if index as usize == self.dependencies.len() - 1 {
            self.dependencies.truncate(self.dependencies.len() - 1);
        } else {
            self.dependencies_free_list.push(index);
        }
    }
}

impl DevServer {
    /// Expects dependency list to be already freed.
    pub(crate) fn free_directory_watch(&mut self, entry_index: usize) {
        let store = &mut self.directory_watchers;
        let entry = store.watches.values()[entry_index];

        bun_core::scoped_log!(DevServer, "DirectoryWatchStore.freeEntry({})", entry_index);

        self.bun_watcher.remove_at_index(entry.watch_index);

        // The Box key drops on swap_remove_at.
        let _ = store.watches.swap_remove_at(entry_index);

        if store.watches.len() == 0 {
            // Every remaining dependency slot must be in the free list.
            debug_assert_eq!(store.dependencies.len(), store.dependencies_free_list.len());
            store.dependencies.clear();
            store.dependencies_free_list.clear();
        }
    }
}
/// `DirectoryWatchStore.Entry` — per-watched-directory state.
#[derive(Copy, Clone, Default)]
pub(crate) struct Entry {
    /// `Dep.Index` — head of the singly-linked dep chain for this dir.
    pub(crate) first_dep: u32,
    /// To pass to `Watcher::remove_at_index`.
    pub(crate) watch_index: bun_watcher::WatchItemIndex,
}
/// `DirectoryWatchStore.Dep` — one resolution-failure to retry on dir change.
pub(crate) struct Dep {
    pub(crate) next: Option<u32>,
    /// The file with the failed import.
    pub(crate) source_file: AnyFileIndex,
    /// The specifier that failed. Allocated memory.
    pub(crate) specifier: Box<[u8]>,
    /// Where it was looked up. What does not resolve in one graph, or for `require()`, can resolve in another, or for `import`.
    pub(crate) resolved_in: Graph,
    pub(crate) kind: ImportKind,
}

impl DevServer {
    /// Registers a directory watch so that a failed import resolution is
    /// retried when the containing directory changes. Takes a `bun_resolver::path_of_specifier`.
    pub(crate) fn track_resolution_failure(
        &mut self,
        import_source: &[u8],
        specifier: &[u8],
        kind: ImportKind,
        resolved_in: Graph,
        renderer: Graph,
        loader: bun_ast::Loader,
    ) {
        use bun_ast::Loader;
        // When it does not resolve to a file path, there is nothing to track.
        if specifier.is_empty() {
            return;
        }
        if !bun_paths::is_absolute(import_source) {
            return;
        }

        match loader {
            Loader::Tsx | Loader::Ts | Loader::Jsx | Loader::Js => {
                if bun_resolver::is_package_path(specifier) {
                    return self.track_missing_package(
                        import_source,
                        specifier,
                        kind,
                        resolved_in,
                        renderer,
                    );
                }
                if !(specifier.starts_with(b"./")
                    || specifier.starts_with(b"../")
                    // From the `resolveDir` of an onLoad callback.
                    || bun_paths::is_absolute(specifier))
                {
                    return;
                }
            }
            // Imports in CSS can resolve to relative files without './'
            // Imports in HTML can resolve to project-relative paths by
            // prefixing with '/', but that is done in HTMLScanner.
            Loader::Css | Loader::LocalCss | Loader::GlobalCss | Loader::Html => {}
            // Multiple parts of DevServer rely on the fact that these
            // loaders do not depend on importing other files.
            _ => debug_assert!(false),
        }

        let joined = Path::resolve(&[dirname_or_root(import_source), specifier]);
        let dir = bun_paths::without_trailing_sep(dirname_or_root(&joined));

        let _g = self.graph_safety_lock.guard();
        let source_file = self.file_with_failed_import(import_source, renderer);
        let specifier = if specifier.starts_with(b".") || bun_paths::is_absolute(specifier) {
            Box::from(specifier)
        } else {
            [b"./", specifier].concat().into_boxed_slice()
        };

        // Like an import statement, but it takes a path.
        let kind = ImportKind::EntryPointBuild;
        self.insert_directory_watch(dir, source_file, specifier, resolved_in, kind);
    }

    /// Installing the package changes package.json or a lockfile beside it, and the `node_modules` there.
    /// If the tsconfig.json has `paths` for it, a new file can be what is missing.
    fn track_missing_package(
        &mut self,
        import_source: &[u8],
        specifier: &[u8],
        kind: ImportKind,
        resolved_in: Graph,
        renderer: Graph,
    ) {
        let source_dir = dirname_or_root(import_source);
        let resolver = match (resolved_in, &mut self.ssr_transpiler) {
            (Graph::Client, _) => &mut self.client_transpiler.resolver,
            (Graph::Ssr, Some(ssr)) => &mut ssr.resolver,
            _ => &mut self.server_transpiler.resolver,
        };
        let targets = resolver.tsconfig_targets(source_dir, specifier, kind);

        let _g = self.graph_safety_lock.guard();
        let source_file = self.file_with_failed_import(import_source, renderer);
        for target in &targets {
            let dir = dirname_or_root(target);
            self.insert_directory_watch(dir, source_file, specifier.into(), resolved_in, kind);
        }
        for folder in bun_paths::ancestors(source_dir) {
            let folder = bun_paths::without_trailing_sep(folder);
            let modules = Path::resolve(&[folder, b"node_modules"]);
            let has_modules = sys::exists(&modules);
            if has_modules || sys::exists(&Path::resolve(&[folder, b"package.json"])) {
                self.insert_directory_watch(
                    folder,
                    source_file,
                    specifier.into(),
                    resolved_in,
                    kind,
                );
            }
            if has_modules {
                self.insert_directory_watch(
                    &modules,
                    source_file,
                    specifier.into(),
                    resolved_in,
                    kind,
                );
                return;
            }
        }
    }

    fn file_with_failed_import(&mut self, path: &[u8], renderer: Graph) -> AnyFileIndex {
        match renderer {
            Graph::Client => {
                AnyFileIndex::Client((self.graphs.client).insert_empty(path, FileKind::Unknown))
            }
            Graph::Server | Graph::Ssr => {
                AnyFileIndex::Server((self.graphs.server).insert_empty(path, FileKind::Unknown))
            }
        }
    }

    fn insert_directory_watch(
        &mut self,
        dir_name_to_watch: &[u8],
        source_file: AnyFileIndex,
        specifier: Box<[u8]>,
        resolved_in: Graph,
        kind: ImportKind,
    ) {
        debug_assert!(!specifier.is_empty());
        // TODO: watch the parent dir too.
        let store = &mut self.directory_watchers;

        bun_core::scoped_log!(
            DevServer,
            "DirectoryWatchStore.insert({}, {}, {})",
            bun_core::fmt::quote(dir_name_to_watch),
            bun_core::fmt::quote(self.graphs.abs_path(source_file)),
            bun_core::fmt::quote(&specifier),
        );

        if store.dependencies_free_list.is_empty() {
            store.dependencies.reserve(1);
        }

        // Note: reshaped for borrowck — capture gop scalars before
        // calling methods that need &mut store.
        let gop = store.watches.get_or_put(dir_name_to_watch);
        let gop_index = gop.index;
        let found_existing = gop.found_existing;

        if found_existing {
            let prev_first = Some(store.watches.values()[gop_index].first_dep);
            // Every rebuild of a file reports its failed imports again.
            let mut it = prev_first;
            while let Some(index) = it {
                let dep = &store.dependencies[index as usize];
                if dep.source_file == source_file
                    && dep.specifier == specifier
                    && dep.resolved_in == resolved_in
                    && dep.kind == kind
                {
                    return;
                }
                it = dep.next;
            }
            let dep = store.append_dep_assume_capacity(Dep {
                next: prev_first,
                source_file,
                specifier,
                resolved_in,
                kind,
            });
            store.watches.values_mut()[gop_index].first_dep = dep;
            return;
        }

        let Ok(watch_index) = self
            .bun_watcher
            .add_directory(dir_name_to_watch, Watcher::get_hash(dir_name_to_watch))
        else {
            // TODO: watch the parent of a directory that does not exist yet (BUN-10968).
            let _ = store.watches.swap_remove_at(gop_index);
            return; // ignoring watch errors.
        };

        let dep = store.append_dep_assume_capacity(Dep {
            next: None,
            source_file,
            specifier,
            resolved_in,
            kind,
        });
        store.watches.values_mut()[gop_index] = Entry {
            first_dep: dep,
            watch_index,
        };
    }
}

impl DirectoryWatchStore {
    /// Appends a dependency into the first free slot, returning its index.
    /// Capacity for one element must already be ensured.
    fn append_dep_assume_capacity(&mut self, dep: Dep) -> u32 {
        if let Some(index) = self.dependencies_free_list.pop() {
            self.dependencies[index as usize] = dep;
            index
        } else {
            let index = u32::try_from(self.dependencies.len()).expect("int cast");
            self.dependencies.push(dep);
            index
        }
    }
}

impl DevServer {
    pub(crate) fn remove_dependencies_for_file(
        &mut self,
        file: incremental_graph::ClientFileIndex,
    ) {
        if self.directory_watchers.watches.count() == 0 {
            return;
        }
        let file = AnyFileIndex::Client(file);

        bun_core::scoped_log!(
            DevServer,
            "DirectoryWatchStore.removeDependenciesForFile({:?})",
            bstr::BStr::new(self.graphs.abs_path(file)),
        );

        // Iterate in reverse since `free_directory_watch` uses `swap_remove_at`.
        let mut watch_index = self.directory_watchers.watches.count();
        while watch_index > 0 {
            watch_index -= 1;
            let store = &mut self.directory_watchers;
            // Note: reshaped for borrowck — cannot hold &mut entry across
            // store.free_dependency_index(); walk by index and re-borrow.
            let mut new_chain: Option<u32> = None;
            let mut it: Option<u32> = Some(store.watches.values()[watch_index].first_dep);
            while let Some(index) = it {
                it = store.dependencies[index as usize].next;
                if store.dependencies[index as usize].source_file == file {
                    store.free_dependency_index(index);
                } else {
                    store.dependencies[index as usize].next = new_chain;
                    new_chain = Some(index);
                }
            }
            if let Some(new_first_dep) = new_chain {
                store.watches.values_mut()[watch_index].first_dep = new_first_dep;
            } else {
                self.free_directory_watch(watch_index);
            }
        }
    }
}
