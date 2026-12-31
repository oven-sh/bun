//! A module is resolved and transpiled the same way on whichever thread loads it.

use core::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;

use bun_ast::Loader;
use bun_bundler::options::BundleOptions;
use bun_removable_features::{removable_body, removable_body_behind_value};
use bun_resolver::tsconfig_json::TSConfigJSON;
use bun_threading::Guarded;

use super::{SharedCell, SharedStateLock};
use crate::Strong;
use crate::node_module_module::{self, CustomLoader};
use crate::virtual_machine::VirtualMachine;

pub(crate) struct SharedLoaderSettings {
    /// `None` in an executable without a resolver.
    options: Option<Guarded<Options>>,
    /// A thread has version 0 until it loads something.
    /// Changed under `extensions_lock`, which a reader takes if it differs. That lock orders the rest.
    version: AtomicU32,
    /// `require.extensions`
    extensions: Guarded<Arc<[Extension]>>,
    extensions_lock: SharedStateLock,
}

struct Options {
    transpiler: BundleOptions<'static>,
    preserve_symlinks: bool,
    load_tsconfig_json: bool,
    load_package_json: bool,
    tsconfig_override_json: Option<Option<Arc<TSConfigJSON>>>,
    watcher: Option<Arc<bun_watcher::Watcher>>,
}

// SAFETY: it holds nothing of a VM. `transpiler` has two raw pointers: `install` is only read and
// lives as long as the process, and `dev_server` is null in the transpiler of a VM.
unsafe impl Send for Options {}

struct Extension {
    name: Box<[u8]>,
    handler: Handler,
}

enum Handler {
    Loader(Loader),
    Function(SharedCell),
}

impl SharedLoaderSettings {
    pub(super) fn of(root: &VirtualMachine) -> Self {
        root.loader_settings_version.set(1);
        Self {
            options: removable_body!(FileResolution, ReturnDefault, {
                Some(Guarded::new(Options::of(root)))
            }),
            version: AtomicU32::new(1),
            extensions: Guarded::new(extensions_of(root)),
            extensions_lock: SharedStateLock::new(),
        }
    }

    #[cold]
    fn copy_to(&self, vm: &VirtualMachine) {
        if vm.loader_settings_version.get() == 0 {
            if let Some(options) = &self.options {
                removable_body_behind_value!(FileResolution, { options.lock().copy_to(vm) });
            }
            vm.has_loaded.set(true);
            // A thread fetches one module at a time.
            vm.transpiler_store.enabled.set(false);
        }
        let _locker = self.extensions_lock.lock();
        let extensions = Arc::clone(&self.extensions.lock());
        let loaders = extensions.iter().map(|extension| {
            let loader = match &extension.handler {
                Handler::Loader(loader) => CustomLoader::Loader(*loader),
                Handler::Function(it) => {
                    CustomLoader::Custom(Strong::create(it.get(vm), vm.global()))
                }
            };
            (&*extension.name, loader)
        });
        node_module_module::replace_extensions(vm, loaders);
        (vm.loader_settings_version).set(self.version.load(Ordering::Relaxed));
    }

    /// The caller holds `extensions_lock`.
    #[inline(never)]
    fn publish_extensions_of(&self, vm: &VirtualMachine) {
        let extensions = extensions_of(vm);
        // Dropped outside the mutex: releasing a cell takes a lock of the heap.
        let _previous = core::mem::replace(&mut *self.extensions.lock(), extensions);
        let version = vm.loader_settings_version.get().wrapping_add(1).max(1);
        self.version.store(version, Ordering::Release);
        vm.loader_settings_version.set(version);
    }
}

impl Options {
    /// Makes the root's transpiler, which no other thread can do once it needs the options.
    fn of(root: &VirtualMachine) -> Self {
        let transpiler = root.transpiler.get();
        let resolver = &transpiler.resolver;
        Self {
            transpiler: transpiler.options.for_worker(),
            preserve_symlinks: resolver.opts.preserve_symlinks,
            load_tsconfig_json: resolver.opts.load_tsconfig_json,
            load_package_json: resolver.opts.load_package_json,
            tsconfig_override_json: resolver.opts.tsconfig_override_json.clone(),
            watcher: resolver.watcher.clone(),
        }
    }

    fn copy_to(&self, vm: &VirtualMachine) {
        vm.transpiler.with_mut(|transpiler| {
            // The package manager belongs to the main thread.
            let global_cache = transpiler.options.global_cache;
            transpiler.options = self.transpiler.for_worker();
            transpiler.options.global_cache = global_cache;
            transpiler.sync_resolver_opts();
            let resolver = &mut transpiler.resolver;
            resolver.opts.preserve_symlinks = self.preserve_symlinks;
            resolver.opts.load_tsconfig_json = self.load_tsconfig_json;
            resolver.opts.load_package_json = self.load_package_json;
            (resolver.opts.tsconfig_override_json).clone_from(&self.tsconfig_override_json);
            resolver.watcher.clone_from(&self.watcher);
        });
    }
}

fn extensions_of(vm: &VirtualMachine) -> Arc<[Extension]> {
    let table = vm.commonjs_custom_extensions.get();
    (table.keys().iter().zip(table.values()))
        .map(|(name, loader)| Extension {
            name: name.clone(),
            handler: match loader {
                CustomLoader::Loader(loader) => Handler::Loader(*loader),
                CustomLoader::Custom(it) => Handler::Function(SharedCell::new(vm, it.get())),
            },
        })
        .collect()
}

impl VirtualMachine {
    /// Before resolving or transpiling.
    #[inline]
    pub fn take_loader_settings(&self) {
        let Some(group) = self.js_thread_group() else {
            return;
        };
        // Auto-install and macros use the proxy variables.
        self.take_realm_settings();
        if group.loader.version.load(Ordering::Acquire) != self.loader_settings_version.get() {
            group.loader.copy_to(self);
        }
    }

    pub(crate) fn change_require_extensions<R>(&self, change: impl FnOnce() -> R) -> R {
        let Some(shared) = self.js_thread_group().map(|group| &group.loader) else {
            return change();
        };
        let _locker = shared.extensions_lock.lock();
        self.take_loader_settings();
        let result = change();
        shared.publish_extensions_of(self);
        result
    }
}
