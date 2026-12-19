use super::assets::EmbeddedFiles;
use super::options::real_file_path;
use super::plugins::PluginRequests;
use super::{assets, components, data_loaders, defines, native_plugins, page_bundles};
use crate::options_impl::BundleOptions;
use crate::resolve_import::split_file_url;
use crate::{BundleV2, OutputFile, Transpiler, Worker};
use bun_alloc::Arena;
use bun_aot::load::source_provider::{
    ComponentFile, DataFailure, DeferredLoad, Failed, LibraryOfAddon, LoadRequest, Loaded,
    ModuleName, PathsOfProgram, RefusedText, Resolution, ResolveRequest, SourceFile,
};
use bun_aot::module_list::ModuleInput;
use bun_aot::{SourceProvider, WithoutServices};
use bun_ast::{ASTMemoryAllocator, Loader, Log, Msg, SideEffects};
use bun_core::scoped::SetForScope;
use bun_core::{Environment, ZBox, strings};
use bun_exe_format::needed_libraries::{
    is_library_of_system, is_named_without_path, list_places_of_library, read_needed_libraries,
};
use bun_js_parser::{Define, ExpandedImportMetaGlob};
use bun_paths::{Path, to_native_in_place};
use bun_react_compiler::Observer;
use bun_resolver::compiled_program::{
    LoadKind, RefusedData, encode_refused_data, is_shared_library_name,
};
use bun_resolver::options::{ExternalModules, Packages};
use bun_resolver::package_json::Status;
use bun_resolver::package_names::{
    BuildPaths, FurtherPackageName, PackageName, PathAlias, RefusedName,
};
use bun_resolver::{DataURL, GlobalCache, Resolver, ResultUnion};
use bun_sema::atom::Interner;
use bun_sema::fold::FoldOptions;
use bun_sema::hir_from_data::DataModule;
use bun_sema::resolve::{AOT_CONDITION, CodeFailure, CodeImportKind, FileSearch, FoundCode, Host};
use bun_sema::util::{FxHashMap, FxHashSet};
use bun_sema_driver::host::{from_native, is_below_backslash, is_regular_file, to_native};
use bun_sort::SharedSort;
use bun_threading::Guarded;
use core::ptr::NonNull;
use std::collections::VecDeque;
use std::rc::Rc;
use std::sync::OnceLock;

pub(crate) struct BuildContext {
    bundle: NonNull<BundleV2<'static>>,
    pub module_prefix: Box<[u8]>,
}

// SAFETY: immutable after its phase. `build` finishes setting up the carrier before `compile`
// starts, and the fields read through this pointer do not change until `compile` returns.
// `plugins.rs` alone makes a `&mut BundleV2` from it, under its lock.
// Only `work_beside_engine` accesses the transpiler's log.
unsafe impl Sync for BuildContext {}

impl BuildContext {
    pub(crate) fn bundle(&self) -> &BundleV2<'static> {
        // SAFETY: `build` keeps the carrier alive until `BundlerServices::shut_down` has returned,
        // and every `BuildContext` is gone by then.
        unsafe { self.bundle.as_ref() }
    }

    pub(crate) fn bundle_pointer(&self) -> NonNull<BundleV2<'static>> {
        self.bundle
    }

    pub(crate) fn options(&self) -> &BundleOptions<'static> {
        &self.bundle().transpiler().options
    }

    pub(crate) fn with_worker<R>(&self, work: impl FnOnce(&mut Transpiler<'static>) -> R) -> R {
        let mut worker = Worker::get(self.bundle());
        with_ast_scope(|_| work(&mut worker.transpiler))
    }
}

pub(crate) fn with_ast_scope<R>(work: impl FnOnce(&Arena) -> R) -> R {
    let arena = Arena::new();
    let mut store = ASTMemoryAllocator::borrowing(&arena);
    let _scope = store.enter();
    work(&arena)
}

/// Bun's resolver, asked which file runs for an import.
pub struct FileFinder(Resolver<'static>);

// SAFETY: one thread at a time holds it. What it points to belongs to the transpiler it was made from, which is not
// written while it lives, or to every resolver of the process, which share it under their own locks.
// Only `find` and `is_named_by_tsconfig` use the resolver, after replacing `log`, which borrows the transpiler's log.
unsafe impl Send for FileFinder {}

impl FileFinder {
    /// `conditions`: those of "exports" and "imports" that hold beside the ones of `transpiler`.
    ///
    /// # Safety
    /// `transpiler` outlives what is returned and is not written in the meantime.
    pub unsafe fn new(transpiler: &Transpiler<'static>, conditions: &[Vec<u8>]) -> FileFinder {
        let mut options = crate::transpiler::resolver_bundle_options_subset(&transpiler.options);
        // Whoever asks has taken out what is external and the modules of Bun's own that it has.
        options.mark_builtins_as_external = false;
        options.packages = Packages::Bundle;
        options.external = ExternalModules::default();
        options.preserve_symlinks = transpiler.resolver.opts.preserve_symlinks;
        // `bun build --development` adds "development" by itself. A compiled program runs the files that `bun run` runs.
        let mut asked_for = transpiler.options.custom_conditions.iter();
        if !asked_for.any(|condition| **condition == *b"development") {
            options.conditions.import.swap_remove(b"development");
            options.conditions.require.swap_remove(b"development");
        }
        for condition in conditions {
            options.conditions.import.insert(condition, ());
            options.conditions.require.insert(condition, ());
        }
        let resolver = &transpiler.resolver;
        FileFinder(Resolver::for_worker(resolver, resolver.log, options))
    }

    pub fn find(&mut self, search: &FileSearch<'_>) -> FoundCode {
        with_ast_scope(|_| self.find_in_ast_scope(search))
    }

    pub fn is_named_by_tsconfig(&mut self, search: &FileSearch<'_>) -> bool {
        with_ast_scope(|_| {
            let unread_log = Log::init();
            // SAFETY: the guard restores the previous `log` field before `unread_log` is dropped.
            let log = unsafe { bun_ptr::detach_lifetime_ref(&unread_log) };
            let mut resolver = SetForScope::new(&mut self.0, |it| &mut it.log, log);
            let directory = bun_paths::to_native(to_native(search.directory));
            resolver.is_named_by_tsconfig(&directory, search.specifier, import_kind(search.kind))
        })
    }

    // The resolver reads `package.json` and `tsconfig.json` into the thread's store of trees.
    fn find_in_ast_scope(&mut self, search: &FileSearch<'_>) -> FoundCode {
        let unread_log = Log::init();
        // SAFETY: the guard restores the previous `log` field before `unread_log` is dropped.
        let log = unsafe { bun_ptr::detach_lifetime_ref(&unread_log) };
        let mut resolver = SetForScope::new(&mut self.0, |it| &mut it.log, log);
        let kind = import_kind(search.kind);
        resolver.prefer_module_field = search.prefers_module_field;
        resolver.care_about_path_attributes = true;
        resolver.esm_failure = None;
        let mut directory =
            bun_paths::Path::from(&bun_paths::to_native(to_native(search.directory)));
        directory.push_trailing_sep();
        let of_url = split_file_url(search.specifier);
        let result = resolver.resolve_and_auto_install(
            &directory,
            (of_url.as_ref()).map_or(search.specifier, |(path, _)| &path[..]),
            kind,
            GlobalCache::disable,
        );
        let failure = resolver.esm_failure.take().map(|it| it.status());
        let result = match result {
            ResultUnion::Success(result) => result,
            ResultUnion::Failure(_) | ResultUnion::NotFound => {
                return failure.map_or_else(FoundCode::not_found, describe_failure);
            }
        };
        match result.path_const() {
            None => FoundCode::not_found(),
            Some(path) if result.flags.is_external() || path.is_data_url() => {
                FoundCode::External(path.text.to_vec())
            }
            Some(path) if is_below_backslash(path.text) => FoundCode::not_found(),
            Some(path) => FoundCode::File {
                path: from_native(path.text),
                required: (result.path_pair.secondary.as_ref()).map(|it| from_native(it.text)),
                links_followed: true,
                has_side_effects: matches!(
                    result.primary_side_effects_data,
                    SideEffects::HasSideEffects
                ),
            },
        }
    }
}

fn import_kind(kind: CodeImportKind) -> bun_ast::ImportKind {
    match kind {
        CodeImportKind::EntryPoint => bun_ast::ImportKind::EntryPointBuild,
        CodeImportKind::Import => bun_ast::ImportKind::Stmt,
        CodeImportKind::Require => bun_ast::ImportKind::Require,
    }
}

fn describe_failure(status: Status) -> FoundCode {
    let failure = match status {
        Status::InvalidModuleSpecifier => CodeFailure::InvalidModuleSpecifier,
        Status::InvalidPackageConfiguration => CodeFailure::InvalidPackageConfiguration,
        Status::InvalidPackageTarget => CodeFailure::InvalidPackageTarget,
        Status::UnsupportedDirectoryImport => CodeFailure::UnsupportedDirectoryImport,
        Status::PackageImportNotDefined => CodeFailure::PackageImportNotDefined,
        Status::Exact
        | Status::ExactEndsWithStar
        | Status::Inexact
        | Status::PackageResolve
        | Status::ModuleNotFound => CodeFailure::ModuleNotFound,
        Status::Undefined
        | Status::UndefinedNoConditionsMatch
        | Status::Null
        | Status::PackagePathNotExported
        | Status::PackagePathDisabled => CodeFailure::PackagePathNotExported,
    };
    FoundCode::NotFound(failure)
}

#[cfg(test)]
pub(crate) fn with_test_context<R>(
    configure: impl FnOnce(&mut BundleOptions<'_>),
    then: impl FnOnce(&BuildContext) -> R,
) -> R {
    static OUTPUT: std::sync::Once = std::sync::Once::new();
    OUTPUT.call_once(bun_core::output::stdio::init);
    let log = Log::init();
    let event_loop = bun_event_loop::AnyEventLoop::default();
    let arena = Arena::new();
    let transform_options = crate::options::TransformOptions {
        absolute_working_dir: Some(Box::from(&b"/project"[..])),
        target: Some(bun_options_types::schema::api::Target::Bun),
        ..Default::default()
    };
    let transpiler = arena.alloc(
        Transpiler::init(&arena, &log, transform_options, None).expect("default options are valid"),
    );
    configure(&mut transpiler.options);
    let mut bundle = BundleV2::init(transpiler, None, &arena, &event_loop, None, &arena);
    let context = BuildContext {
        bundle: NonNull::from(&mut *bundle).cast(),
        module_prefix: Box::from(&b"/$bunfs/root/"[..]),
    };
    then(&context)
}

pub(crate) struct BundlerServices {
    context: BuildContext,
    user_defined_names: Box<[Box<[u8]>]>,
    plugins: Option<PluginRequests>,
    embedded: EmbeddedFiles,
    /// Those that no thread holds.
    file_finders: Guarded<Vec<FileFinder>>,
    refused_names: Guarded<Vec<RefusedName>>,
    /// `CompiledProgram::refused_data`
    refused_data: Guarded<Vec<u8>>,
    files_for_file_system: Guarded<FilesForFileSystem>,
    /// What `--asset` names, by absolute paths.
    assets: Box<[Vec<u8>]>,
    /// An asset below this folder is embedded under its path from the root, where the code beside it looks for it. Any other is embedded under its name alone.
    assets_root: Vec<u8>,
    project_directory: OnceLock<Option<Vec<u8>>>,
    names_wanted: NamesWanted,
    names_of_packages: Guarded<NamesOfPackages>,
    /// The answers of `is_for_other_libc`, which has to read the whole file.
    files_for_other_libc: Guarded<FxHashMap<Vec<u8>, bool>>,
}

pub(super) fn is_at_or_below(path: &[u8], ancestor: &[u8]) -> bool {
    let rest = path.strip_prefix(ancestor);
    rest.is_some_and(|rest| rest.first().is_none_or(|&byte| bun_paths::is_sep(byte)))
}

fn is_package_json(path: &[u8]) -> bool {
    bun_paths::basename(path) == b"package.json"
}

/// `folder` keeps its spelling: paths are compared by their bytes here.
fn in_folder(folder: &[u8], name: &[u8]) -> Path {
    let mut path = Path::from(folder);
    path.push(name);
    path
}

fn count_levels_above(root: &[u8], asset: &[u8]) -> usize {
    let Some(written_folder) = bun_paths::dirname(asset) else {
        return 0;
    };
    let mut buffer = bun_paths::path_buffer_pool::get();
    let real_folder = bun_sys::realpath(&ZBox::from_bytes(written_folder), &mut buffer).ok();
    let folders = [real_folder, Some(written_folder)];
    if folders.iter().flatten().any(|it| is_at_or_below(it, root)) {
        return 0;
    }
    let relative = bun_paths::Path::relative(root, real_folder.unwrap_or(written_folder));
    let steps = bun_paths::components(&relative);
    steps.take_while(|&step| step == b"..").count()
}

const LOCK_FILES: [&[u8]; 6] = [
    b"bun.lock",
    b"bun.lockb",
    b"npm-shrinkwrap.json",
    b"package-lock.json",
    b"pnpm-lock.yaml",
    b"yarn.lock",
];

/// The project around `directory`: the nearest folder with a lock file, which lies at the root of a workspace, or else with a `package.json`.
fn find_project_directory(directory: &[u8]) -> Option<Vec<u8>> {
    let directory = bun_paths::without_trailing_sep(directory);
    let find_folder_with = |names: &[&[u8]]| {
        let holds = |folder: &[u8], name: &&[u8]| {
            let file = in_folder(folder, name);
            bun_sys::exists_at_type(bun_sys::Fd::cwd(), &file).is_ok()
        };
        bun_paths::ancestors(directory).find(|folder| names.iter().any(|it| holds(folder, it)))
    };
    let found = find_folder_with(&LOCK_FILES).or_else(|| find_folder_with(&[&b"package.json"[..]]));
    found.map(<[u8]>::to_vec)
}

/// `path` is below a folder that is directly below `node_modules`, or below a scope there, and holds a `package.json`. Hidden files, files in hidden folders and lock files don't count.
fn is_installed_package_file(path: &[u8]) -> bool {
    let segments: Vec<&[u8]> = path.split(|&byte| bun_paths::is_sep(byte)).collect();
    let is_store = |&segment: &&[u8]| segment == b"node_modules";
    let Some(innermost) = segments.iter().rposition(is_store) else {
        return false;
    };
    let below = &segments[innermost + 1..];
    let is_scoped = below.first().is_some_and(|it| it.first() == Some(&b'@'));
    let package_depth = if is_scoped { 2 } else { 1 };
    if below.len() <= package_depth
        || below.iter().any(|it| it.first() == Some(&b'.'))
        || below.last().is_some_and(|it| LOCK_FILES.contains(it))
    {
        return false;
    }
    let package = segments[..=innermost + package_depth].iter();
    let length: usize = package.map(|it| it.len() + 1).sum();
    let manifest = ZBox::from_bytes([&path[..length], b"package.json"].concat());
    let kind = bun_sys::exists_at_type(bun_sys::Fd::cwd(), &manifest);
    matches!(kind, Ok(bun_sys::ExistsAtType::File))
}

/// Without the packages below it.
fn list_files_below(folder: &[u8]) -> Vec<Vec<u8>> {
    let mut pending = vec![folder.to_vec()];
    let mut below = Vec::new();
    while let Some(folder) = pending.pop() {
        if let Some((files, folders)) = list_folder(&folder) {
            let is_store = |path: &Vec<u8>| bun_paths::basename(path) == b"node_modules";
            below.extend(files);
            pending.extend(folders.into_iter().filter(|it| !is_store(it)));
        }
    }
    below.shared_sort();
    below
}

/// The paths of the files and the folders in `folder` itself.
fn list_folder(folder: &[u8]) -> Option<(Vec<Vec<u8>>, Vec<Vec<u8>>)> {
    let directory = bun_sys::open_dir_for_iteration(bun_sys::Fd::cwd(), folder)
        .map(bun_sys::File::from_fd)
        .ok()?;
    let mut entries = bun_sys::dir_iterator::iterate(directory.fd());
    let (mut files, mut folders) = (Vec::new(), Vec::new());
    let mut path = Path::from(folder);
    while let Some(entry) = entries.next().ok()? {
        let list = match entry.kind() {
            bun_sys::EntryKind::File => &mut files,
            bun_sys::EntryKind::Directory => &mut folders,
            _ => continue,
        };
        list.push(path.push_scoped(entry.name.slice_u8()).to_vec());
    }
    Some((files, folders))
}

/// A program or a library of machine code. A process is started from it, or it is loaded.
fn is_native_program(path: &[u8]) -> bool {
    const ELF: &[u8] = b"\x7fELF";
    const MACH_O: [&[u8]; 5] = [
        b"\xfe\xed\xfa\xce",
        b"\xfe\xed\xfa\xcf",
        b"\xce\xfa\xed\xfe",
        b"\xcf\xfa\xed\xfe",
        b"\xca\xfe\xba\xbe",
    ];
    if !is_regular_file(path) {
        return false;
    }
    let Ok(file) = bun_sys::File::openat(bun_sys::Fd::cwd(), path, bun_sys::O::RDONLY, 0) else {
        return false;
    };
    let mut start = [0; 4];
    let read = file.read_all(&mut start).unwrap_or(0);
    let start = &start[..read];
    start == ELF || start.starts_with(b"MZ") || MACH_O.contains(&start)
}

/// Machine code for the processor and the operating system that the build runs on.
fn is_machine_code_of_host(path: &[u8]) -> bool {
    if !is_regular_file(path) {
        return false;
    }
    let Ok(file) = bun_sys::File::openat(bun_sys::Fd::cwd(), path, bun_sys::O::RDONLY, 0) else {
        return false;
    };
    let mut start = [0; 20];
    if file.read_all(&mut start).unwrap_or(0) < start.len() {
        return false;
    }
    if cfg!(target_os = "macos") {
        let processor: [u8; 4] = match cfg!(target_arch = "aarch64") {
            true => [0x0c, 0, 0, 1],
            false => [0x07, 0, 0, 1],
        };
        let is_universal = start.starts_with(b"\xca\xfe\xba\xbe");
        is_universal || start.starts_with(b"\xcf\xfa\xed\xfe") && start[4..8] == processor
    } else if cfg!(windows) {
        start.starts_with(b"MZ")
    } else {
        let processor: [u8; 2] = match cfg!(target_arch = "aarch64") {
            true => [0xb7, 0],
            false => [0x3e, 0],
        };
        start.starts_with(b"\x7fELF") && start[18..20] == processor
    }
}

fn is_readable(path: &[u8]) -> bool {
    bun_sys::File::openat(bun_sys::Fd::cwd(), path, bun_sys::O::RDONLY, 0).is_ok()
}

/// The folder that holds the outermost `node_modules` of `path`.
fn find_node_modules_parent(path: &[u8]) -> Option<&[u8]> {
    let mut start = 0;
    for segment in path.split(|&byte| bun_paths::is_sep(byte)) {
        if segment == b"node_modules" {
            return Some(&path[..start.max(1) - 1]);
        }
        start += segment.len() + 1;
    }
    None
}

/// The folder of the innermost installed package that `path` lies in.
fn find_package_root(path: &[u8]) -> Option<&[u8]> {
    let (mut segments, mut start) = (Vec::new(), 0);
    for segment in path.split(|&byte| bun_paths::is_sep(byte)) {
        start += segment.len() + 1;
        segments.push((segment, start - 1));
    }
    let store = segments.iter().rposition(|it| it.0 == b"node_modules")?;
    let is_scoped = segments.get(store + 1)?.0.first() == Some(&b'@');
    let end = segments.get(store + if is_scoped { 2 } else { 1 })?.1;
    Some(&path[..end])
}

/// `path` is an existing file.
fn is_nearest_package_json(entry_path: &[u8], path: &[u8]) -> bool {
    let holder = bun_paths::dirname(path).filter(|_| bun_paths::basename(path) == b"package.json");
    let mut folder = bun_paths::dirname(entry_path);
    while let (Some(holder), Some(current)) = (holder, folder) {
        let nearer = in_folder(current, b"package.json");
        if current == holder || bun_sys::exists_at_type(bun_sys::Fd::cwd(), &nearer).is_ok() {
            return current == holder;
        }
        folder = bun_paths::dirname(current).filter(|above| above.len() < current.len());
    }
    false
}

/// Embedding an asset's folder does not follow symlinks below it, so their targets are not embedded. `asset` itself may be a symlink.
fn is_reached_through_symlink(asset: &[u8], path: &[u8]) -> bool {
    let (mut first, mut second) = (
        bun_paths::path_buffer_pool::get(),
        bun_paths::path_buffer_pool::get(),
    );
    let real_asset = bun_sys::realpath(&ZBox::from_bytes(asset), &mut first).ok();
    let real_path = bun_sys::realpath(&ZBox::from_bytes(path), &mut second).ok();
    let matches_written_path = |(real_asset, real_path): (&[u8], &[u8])| {
        real_path.strip_prefix(real_asset) == path.strip_prefix(asset)
    };
    !real_asset.zip(real_path).is_some_and(matches_written_path)
}

/// Purely lexical, because the executable does not follow symlinks.
fn count_lexical_levels_above(root: &[u8], written: &[u8]) -> usize {
    let folder = bun_paths::dirname(written).unwrap_or(written);
    let relative = bun_paths::Path::relative(root, folder);
    let steps = bun_paths::components(&relative);
    steps.take_while(|&step| step == b"..").count()
}

pub(crate) struct NamesWanted {
    pub(crate) runs_in_place: bool,
    pub(crate) loads_code_from_disk: bool,
    pub(crate) root_directory: Box<[u8]>,
}

#[derive(Default)]
pub(crate) struct NamesOfPackages {
    pub(crate) of_entry_points_and_folders: Vec<PackageName>,
    pub(crate) path_aliases: Vec<PathAlias>,
    pub(crate) nearer: Vec<PackageName>,
    pub(crate) that_lead_outside: Vec<PackageName>,
    pub(crate) further: Vec<FurtherPackageName>,
}

impl BundlerServices {
    pub(crate) fn new(
        bundle: NonNull<BundleV2<'static>>,
        module_prefix: &[u8],
        user_defined_names: &[Box<[u8]>],
        names_wanted: NamesWanted,
    ) -> BundlerServices {
        let context = BuildContext {
            bundle,
            module_prefix: Box::from(module_prefix),
        };
        let plugins = context
            .bundle()
            .plugins
            .is_some()
            .then(|| PluginRequests::new(bundle));
        BundlerServices {
            context,
            user_defined_names: Box::from(user_defined_names),
            plugins,
            embedded: EmbeddedFiles::default(),
            file_finders: Guarded::new(Vec::new()),
            refused_names: Guarded::new(Vec::new()),
            refused_data: Guarded::new(Vec::new()),
            files_for_file_system: Guarded::new(FilesForFileSystem::default()),
            assets: Box::default(),
            assets_root: Vec::new(),
            project_directory: OnceLock::new(),
            names_wanted,
            names_of_packages: Guarded::new(NamesOfPackages::default()),
            files_for_other_libc: Guarded::new(FxHashMap::default()),
        }
    }

    pub(crate) fn with_assets(
        mut self,
        assets: Box<[Vec<u8>]>,
        assets_root: Vec<u8>,
    ) -> BundlerServices {
        self.assets = assets;
        self.assets_root = assets_root;
        self
    }

    pub(crate) fn take_names_of_packages(&self) -> NamesOfPackages {
        core::mem::take(&mut *self.names_of_packages.lock())
    }

    pub(crate) fn take_refused_names(&self) -> Vec<RefusedName> {
        core::mem::take(&mut *self.refused_names.lock())
    }

    pub(crate) fn take_refused_data(&self) -> Vec<u8> {
        core::mem::take(&mut *self.refused_data.lock())
    }

    /// `SourceProvider::embed_file_implicitly()` for a file of a kind that may be embedded.
    fn embed_eligible_file(&self, module_path: &[u8], source_path: &[u8]) -> bool {
        let written_path = source_path;
        let module_path = &*bun_paths::to_native(module_path);
        let source_path = &*bun_paths::to_native(source_path);
        if self.names_wanted.runs_in_place {
            return false;
        }
        let is_around = |asset: &Vec<u8>| is_at_or_below(source_path, asset);
        if self.assets.iter().any(is_around) || self.is_found_by_pattern(written_path) {
            return false;
        }
        // A file is embedded at its real path, where a read through a symlink does not find it, and a symlink may lead to a file of the application.
        let unlinked =
            find_node_modules_parent(source_path).or_else(|| bun_paths::dirname(source_path));
        if unlinked.is_none_or(|folder| is_reached_through_symlink(folder, source_path)) {
            return false;
        }
        // The levels above the root are already settled. They reach as far up as code does, and one level always exists.
        let root = bun_paths::without_trailing_sep(&self.names_wanted.root_directory);
        let highest = count_lexical_levels_above(root, module_path).max(1);
        let is_embedded = count_lexical_levels_above(root, source_path) <= highest
            && is_regular_file(source_path)
            && is_readable(source_path);
        if is_embedded {
            (self.files_for_file_system.lock()).embed(source_path);
        }
        is_embedded
    }

    fn is_found_by_pattern(&self, source_path: &[u8]) -> bool {
        let files = self.files_for_file_system.lock();
        let mut found = files.data_found_by_patterns.iter();
        found.any(|found| &found[..] == source_path)
    }

    /// The executable's folders reach as far above the root as code does.
    fn is_near_code(&self, module_path: &[u8], source_path: &[u8]) -> bool {
        let root = bun_paths::without_trailing_sep(&self.names_wanted.root_directory);
        let is_beside_code = || {
            let levels = count_lexical_levels_above(root, source_path);
            levels > 0 && levels <= count_lexical_levels_above(root, module_path)
        };
        is_at_or_below(source_path, &self.assets_root) || is_beside_code()
    }

    /// Whether a path built from `import.meta` in `module_path` can't lead to `source_path`: it goes up at most one folder above the root.
    fn is_out_of_reach(&self, module_path: &[u8], source_path: &[u8]) -> bool {
        let root = bun_paths::without_trailing_sep(&self.names_wanted.root_directory);
        // Almost every file is below the root.
        !self.names_wanted.runs_in_place
            && !is_at_or_below(source_path, root)
            && count_lexical_levels_above(root, source_path) >= 2
            && count_levels_above(root, module_path) == 0
    }

    /// Whether `source_path` lies in the project around the working directory, which can reach above the root.
    fn is_in_project(&self, source_path: &[u8]) -> bool {
        let project = self.project_directory.get_or_init(|| {
            let working_directory = crate::bun_fs::FileSystem::get().top_level_dir();
            find_project_directory(working_directory)
        });
        (project.as_ref()).is_some_and(|project| is_at_or_below(source_path, project))
    }

    /// What else the project reads may be private or meant to change, and needs `--asset`. WebAssembly is code.
    fn is_web_assembly_of_project(&self, module_path: &[u8], source_path: &[u8]) -> bool {
        let module = &*bun_paths::to_native(module_path);
        let source = &*bun_paths::to_native(source_path);
        source.ends_with(b".wasm")
            && !bun_paths::basename(source).starts_with(b".")
            && find_node_modules_parent(source).is_none()
            && self.is_near_code(module, source)
            && self.read_web_assembly(source_path).is_some()
    }

    fn is_embeddable_as_asset(&self, module_path: &[u8], source_path: &[u8]) -> bool {
        let module_path = &*bun_paths::to_native(module_path);
        let source_path = &*bun_paths::to_native(source_path);
        let kind = || bun_sys::exists_at_type(bun_sys::Fd::cwd(), &ZBox::from_bytes(source_path));
        let is_around = |asset: &&Vec<u8>| is_at_or_below(source_path, asset);
        let mut around = self.assets.iter().filter(is_around).peekable();
        let is_left_out = match around.peek() {
            None => self.is_near_code(module_path, source_path) || self.is_in_project(source_path),
            Some(_) => around.all(|asset| is_reached_through_symlink(asset, source_path)),
        };
        is_left_out && matches!(kind(), Ok(bun_sys::ExistsAtType::File))
    }

    pub(crate) fn take_files_for_file_system(&self) -> FilesForFileSystem {
        let mut files = core::mem::take(&mut *self.files_for_file_system.lock());
        let (found, seen) = (&mut files.data_found_by_patterns, &mut files.code_seen);
        for paths in [found, seen, &mut files.implicitly_embedded] {
            paths.shared_sort();
            paths.dedup();
        }
        let key = |kept: &(Box<[u8]>, Msg)| {
            let place = kept.1.data.location.as_ref();
            let place = place.map(|it| (it.file.clone(), it.line, it.column));
            (place, kept.1.data.text.clone())
        };
        files
            .warnings_if_not_embedded
            .shared_sort_by_cached_key(key);
        files
            .warnings_if_not_embedded
            .dedup_by_key(|kept| key(kept));
        files
    }

    pub(crate) fn take_inputs_of_pages(&self) -> Vec<ModuleInput> {
        self.embedded.take_inputs_of_pages()
    }

    pub(crate) fn shut_down(self) -> Vec<OutputFile> {
        if let Some(plugins) = self.plugins {
            plugins.shut_down();
        }
        self.embedded.into_output_files()
    }
}

/// Where they lie on the disk of the build, ascending.
#[derive(Default)]
pub struct FilesForFileSystem {
    /// The data files that a path made at run time may name.
    pub data_found_by_patterns: Vec<Box<[u8]>>,
    /// The compiled files that `node:fs` finds in the executable. Empty where there is no such data file.
    pub code_seen: Vec<Box<[u8]>>,
    /// `SourceProvider::embed_file_implicitly`.
    pub implicitly_embedded: Vec<Box<[u8]>>,
    /// What that list holds, and each `package.json` of it.
    embedded_index: FxHashSet<Box<[u8]>>,
    embedded_manifests: Vec<Box<[u8]>>,
    /// The path of a data file or of a folder, and the warning if `node:fs` can't find it. Sorted, without duplicates.
    pub warnings_if_not_embedded: Vec<(Box<[u8]>, Msg)>,
}

impl FilesForFileSystem {
    fn embed(&mut self, path: &[u8]) {
        if self.embedded_index.insert(path.into()) {
            self.implicitly_embedded.push(path.into());
            if is_package_json(path) {
                self.embedded_manifests.push(path.into());
            }
        }
    }
}

impl BundlerServices {
    fn with_file_finder<R>(&self, ask: impl FnOnce(&mut FileFinder) -> R) -> R {
        let idle = self.file_finders.lock().pop();
        let create = || {
            let conditions = [AOT_CONDITION.to_vec()];
            // SAFETY: `build` keeps the carrier and its transpiler as they are until `shut_down` has returned.
            unsafe { FileFinder::new(self.context.bundle().transpiler(), &conditions) }
        };
        let mut finder = idle.unwrap_or_else(create);
        let answer = ask(&mut finder);
        self.file_finders.lock().push(finder);
        answer
    }
}

impl SourceProvider for BundlerServices {
    fn work_beside_engine(&self, paths: &PathsOfProgram<'_>) {
        let wanted = &self.names_wanted;
        let pair = |source_path, public_path| BuildPaths {
            source_path,
            public_path,
        };
        let entry_points = paths.entry_points.iter();
        let entry_points: Vec<BuildPaths<'_>> = entry_points
            .map(|it| pair(&it.source_path, &it.public_path))
            .collect();
        let folders = paths.folders.iter();
        let folders: Vec<BuildPaths<'_>> = folders
            .map(|it| pair(&it.source_path, &it.public_path))
            .collect();
        let files = paths.program_files.iter();
        let files: Vec<BuildPaths<'_>> = files
            .map(|it| pair(&it.source_path, &it.public_path))
            .collect();
        // SAFETY: the front end has ended, so no thread resolves or loads; `build`, which owns the carrier, waits in `bun_aot::compile`.
        // The compiler has its own log, so no other thread uses `resolver.log`.
        let resolver = unsafe {
            &mut (*self.context.bundle_pointer().as_ptr())
                .transpiler
                .resolver
        };
        let mut names = NamesOfPackages::default();
        with_ast_scope(|_| {
            // A program that runs in place asks the disk, and one entry point is loaded by nobody.
            if !wanted.runs_in_place && entry_points.len() > 1 {
                names.of_entry_points_and_folders =
                    resolver.find_package_names(&entry_points, &folders);
                names.path_aliases = resolver.find_path_aliases(&folders);
            }
            if !wanted.runs_in_place {
                names.nearer = resolver.find_nearer_packages(&folders);
                names.that_lead_outside =
                    resolver.find_names_that_lead_outside(&files, &entry_points);
            }
            if wanted.loads_code_from_disk && !files.is_empty() {
                let root = pair(&wanted.root_directory, &self.context.module_prefix);
                names.further = resolver.find_further_package_names(&files, root);
            }
            if !wanted.runs_in_place {
                let folders = resolver.find_main_files_of_folders(&files);
                names.further.extend(folders);
            }
        });
        *self.names_of_packages.lock() = names;
    }

    fn fold_options<'s>(
        &self,
        arena: &'s Arena,
        atoms: &Interner<'s>,
        log: &mut Log,
    ) -> FoldOptions<'s> {
        let options = self.context.options();
        defines::fold_options(options, &self.user_defined_names, arena, atoms, log)
    }

    fn define(&self) -> Option<&Define> {
        Some(&*self.context.options().define)
    }

    fn outfile(&self) -> Option<&[u8]> {
        let resolver = &self.context.bundle().transpiler().resolver;
        resolver.outfile_of_build()
    }

    fn resolve(&self, request: &ResolveRequest<'_>, log: &mut Log) -> Result<Resolution, Failed> {
        match &self.plugins {
            Some(plugins) => plugins.resolve(request, log),
            None => Ok(Resolution::NotHandled),
        }
    }

    fn resolve_all(
        &self,
        requests: &[ResolveRequest<'_>],
    ) -> Vec<(Result<Resolution, Failed>, Log)> {
        match &self.plugins {
            Some(plugins) => plugins.resolve_all(requests),
            None => WithoutServices.resolve_all(requests),
        }
    }

    fn has_resolve_plugins(&self) -> bool {
        self.plugins.is_some()
    }

    fn is_named_by_tsconfig(&self, search: &FileSearch<'_>) -> bool {
        self.with_file_finder(|finder| finder.is_named_by_tsconfig(search))
    }

    fn find_file(&self, _host: &dyn Host, search: &FileSearch<'_>) -> FoundCode {
        let found = self.with_file_finder(|finder| finder.find(search));
        if let FoundCode::NotFound(failure) = found
            && failure.is_refusal_of_package_json()
            && search.kind != CodeImportKind::EntryPoint
        {
            let mut directory = to_native(search.directory).to_vec();
            to_native_in_place(&mut directory);
            self.refused_names.lock().push(RefusedName {
                directory,
                specifier: search.specifier.to_vec(),
                load_kind: if search.kind == CodeImportKind::Require {
                    LoadKind::Require
                } else {
                    LoadKind::Import
                },
            });
        }
        found
    }

    fn load(&self, request: &LoadRequest<'_>, log: &mut Log) -> Result<Loaded, Failed> {
        let loaded = match &self.plugins {
            Some(plugins) => plugins.load(request, log)?,
            None => WithoutServices.load(request, log)?,
        };
        native_plugins::run_before_parse(&self.context, request.module, loaded, log)
    }

    fn has_load_plugin(&self, module: ModuleName<'_>) -> bool {
        self.plugins
            .as_ref()
            .is_some_and(|plugins| plugins.has_load_plugin(module))
            || native_plugins::has_before_parse_plugins(&self.context)
    }

    fn finish_deferred_loads(&self, log: &mut Log) -> Vec<DeferredLoad> {
        let Some(plugins) = &self.plugins else {
            return Vec::new();
        };
        plugins
            .finish_deferred_loads(log)
            .into_iter()
            .map(|(namespace, path, answer)| {
                let module = ModuleName {
                    namespace: &namespace,
                    path: &path,
                };
                let answer = answer.and_then(|loaded| {
                    native_plugins::run_before_parse(&self.context, module, loaded, log)
                });
                DeferredLoad {
                    namespace,
                    path,
                    answer,
                }
            })
            .collect()
    }

    fn data_url_loader(&self, url: &[u8]) -> Option<Loader> {
        use bun_http_types::MimeType::Category;
        let url = DataURL::parse(url).ok().flatten()?;
        match url.decode_mime_type().category {
            Category::Javascript => Some(Loader::Tsx),
            Category::Json => Some(Loader::Json),
            _ => None,
        }
    }

    fn decode_data_url(&self, url: &[u8]) -> Option<Vec<u8>> {
        let url = DataURL::parse(url).ok().flatten()?;
        url.decode_data().ok()
    }

    fn loader_of_blob(&self, r#type: Option<&[u8]>) -> Option<Loader> {
        use crate::options::LoaderExt as _;
        use bun_http_types::MimeType;
        // The constructor takes no type that is empty or holds more than printable ASCII. It keeps what goes with a name that it knows, and any other in lower case.
        let is_taken = |written: &&[u8]| {
            !written.is_empty() && written.iter().all(|&byte| matches!(byte, 0x20..=0x7E))
        };
        let Some(written) = r#type.filter(is_taken) else {
            return Some(Loader::from_mime_type(MimeType::NONE));
        };
        let kept = match MimeType::by_name_static(written) {
            Some(known) => known.value.into_owned(),
            None => written.to_ascii_lowercase(),
        };
        let kept = MimeType::MimeType::init(&kept);
        Some(Loader::from_mime_type(kept))
    }

    fn write_url(&self, text: &[u8], base: Option<&[u8]>) -> Option<Vec<u8>> {
        let text = bun_core::StringView::borrow_utf8(text);
        let href = match base {
            None => bun_url::href_from_string(&text),
            Some(base) => bun_url::join(&bun_core::StringView::borrow_utf8(base), &text),
        };
        (!href.is_dead()).then(|| href.to_owned_slice())
    }

    fn asset_paths_ignore_contents(&self) -> bool {
        assets::asset_paths_ignore_contents(&self.context)
    }

    fn set_embedded_contents(&self, file: &SourceFile<'_>, log: &mut Log) -> Result<(), Failed> {
        self.embedded.set_contents(&self.context, file, log)
    }

    fn keep_where_text_is_refused(&self, refused: &RefusedText<'_>) {
        let record = RefusedData {
            is_syntax_error: refused.is_syntax_error,
            message: refused.message,
            line: refused.line,
            column: refused.column,
            offset: refused.offset as u32,
            length: refused.length as u32,
        };
        let record = encode_refused_data(refused.path, &record);
        self.refused_data.lock().extend_from_slice(&record);
    }

    fn keep_bytes_of_data_file(&self, source_path: &[u8]) {
        let mut files = self.files_for_file_system.lock();
        files.data_found_by_patterns.push(source_path.into());
    }

    fn keep_path_of_code_that_file_system_sees(&self, source_path: &[u8]) {
        self.files_for_file_system
            .lock()
            .code_seen
            .push(source_path.into());
    }

    fn embeds_assets(&self) -> bool {
        !self.assets.is_empty() && !self.names_wanted.runs_in_place
    }

    fn highest_asset_level(&self) -> usize {
        if self.names_wanted.runs_in_place {
            return 0;
        }
        let root = bun_paths::without_trailing_sep(&self.names_wanted.root_directory);
        let levels = self.assets.iter().map(|it| count_levels_above(root, it));
        levels.max().unwrap_or(0)
    }

    fn is_embeddable_only_by_asset(&self, module_path: &[u8], source_path: &[u8]) -> bool {
        !self.is_found_by_pattern(source_path)
            && self.is_embeddable_as_asset(module_path, source_path)
    }

    fn is_in_asset(&self, source_path: &[u8]) -> bool {
        let source_path = &*bun_paths::to_native(source_path);
        let mut assets = self.assets.iter();
        assets.any(|asset| is_at_or_below(source_path, asset))
    }

    fn find_package_folder(&self, module_path: &[u8]) -> Option<Vec<u8>> {
        find_package_root(&bun_paths::to_native(module_path)).map(<[u8]>::to_vec)
    }

    fn search_misses_manifest(&self, module_path: &[u8], folder: &[u8]) -> bool {
        let module_path = &*bun_paths::to_native(module_path);
        let folder = &*bun_paths::to_native(folder);
        let kind_of =
            |path: &[u8]| bun_sys::exists_at_type(bun_sys::Fd::cwd(), &ZBox::from_bytes(path));
        let is_folder = || matches!(kind_of(folder), Ok(bun_sys::ExistsAtType::Directory));
        let Some(root) = find_package_root(module_path) else {
            return false;
        };
        if self.names_wanted.runs_in_place || !is_folder() {
            return false;
        }
        let files = self.files_for_file_system.lock();
        let is_above = |manifest: &[u8]| {
            bun_paths::dirname(manifest).is_some_and(|above| is_at_or_below(folder, above))
        };
        let nearest = (files.embedded_manifests.iter())
            .filter(|it| is_above(it))
            .max_by_key(|it| it.len());
        let nearest = nearest.and_then(|it| bun_paths::dirname(it));
        if nearest.is_none() && is_at_or_below(folder, root) {
            return false;
        }
        let mut current = Some(folder);
        while let Some(above) = current {
            if nearest == Some(above) {
                return false;
            }
            let manifest = in_folder(above, b"package.json");
            if kind_of(&manifest).is_ok() {
                return true;
            }
            current = bun_paths::dirname(above);
        }
        false
    }

    fn is_own_module_of_project(&self, module_path: &[u8]) -> bool {
        !self.names_wanted.runs_in_place
            && find_node_modules_parent(&bun_paths::to_native(module_path)).is_none()
    }

    fn is_on_disk(&self, module_path: &[u8], source_path: &[u8]) -> bool {
        let module_path = &*bun_paths::to_native(module_path);
        let source_path = &*bun_paths::to_native(source_path);
        let kind = || bun_sys::exists_at_type(bun_sys::Fd::cwd(), &ZBox::from_bytes(source_path));
        !self.names_wanted.runs_in_place
            && self.is_near_code(module_path, source_path)
            && kind().is_ok()
    }

    fn is_embedding_undecided(&self, module_path: &[u8], source_path: &[u8]) -> bool {
        self.is_found_by_pattern(source_path)
            && self.is_embeddable_as_asset(module_path, source_path)
    }

    fn holds_undecided_files(&self, folder: &[u8]) -> bool {
        let files = self.files_for_file_system.lock();
        let mut found = files.data_found_by_patterns.iter();
        found.any(|path| path.len() > folder.len() && is_at_or_below(path, folder))
    }

    fn is_asset_unreachable(&self, module_path: &[u8], source_path: &[u8]) -> bool {
        let module_path = &*bun_paths::to_native(module_path);
        let source_path = &*bun_paths::to_native(source_path);
        let kind = || bun_sys::exists_at_type(bun_sys::Fd::cwd(), &ZBox::from_bytes(source_path));
        let mut assets = self.assets.iter();
        self.is_out_of_reach(module_path, source_path)
            && assets.any(|asset| is_at_or_below(source_path, asset))
            && kind().is_ok()
    }

    fn find_root_that_reaches(&self, module_path: &[u8], source_path: &[u8]) -> Option<Vec<u8>> {
        let module_path = &*bun_paths::to_native(module_path);
        let source_path = &*bun_paths::to_native(source_path);
        if !self.is_out_of_reach(module_path, source_path) {
            return None;
        }
        let root = bun_paths::without_trailing_sep(&self.names_wanted.root_directory);
        let folders = [Some(root), bun_paths::dirname(source_path)];
        bun_paths::common_ancestor(folders.into_iter().flatten()).map(<[u8]>::to_vec)
    }

    fn is_embedded_implicitly(&self, source_path: &[u8]) -> bool {
        let source_path = &*bun_paths::to_native(source_path);
        let files = self.files_for_file_system.lock();
        files.embedded_index.contains(source_path)
    }

    fn embed_file_implicitly(
        &self,
        entry_path: &[u8],
        module_path: &[u8],
        source_path: &[u8],
    ) -> bool {
        let entry = &*bun_paths::to_native(entry_path);
        let source = &*bun_paths::to_native(source_path);
        (is_installed_package_file(source)
            || is_nearest_package_json(entry, source)
            || self.is_web_assembly_of_project(module_path, source_path))
            && self.embed_eligible_file(module_path, source_path)
    }

    fn read_web_assembly(&self, source_path: &[u8]) -> Option<Vec<u8>> {
        let source = &*bun_paths::to_native(source_path);
        if !is_regular_file(source) {
            return None;
        }
        let bytes = bun_sys::File::read_from(bun_sys::Fd::cwd(), source).ok()?;
        bytes.starts_with(b"\0asm\x01\0\0\0").then_some(bytes)
    }

    fn embed_named_file(&self, module_path: &[u8], source_path: &[u8]) -> bool {
        let source = &*bun_paths::to_native(source_path);
        let is_of_package = is_installed_package_file(source)
            && !is_package_json(source)
            && !is_native_program(source);
        (is_of_package || self.is_web_assembly_of_project(module_path, source_path))
            && self.embed_eligible_file(module_path, source_path)
    }

    fn list_files_to_embed(&self, folder: &[u8], reaches_below: bool) -> Vec<Vec<u8>> {
        let folder = &*bun_paths::to_native(folder);
        let folder = bun_paths::without_trailing_sep(folder);
        match reaches_below {
            true if is_installed_package_file(folder) => list_files_below(folder),
            false if find_node_modules_parent(folder).is_some() => {
                list_folder(folder).map_or_else(Vec::new, |it| it.0)
            }
            _ => Vec::new(),
        }
    }

    fn list_addons_of_package(&self, folder: &[u8]) -> Vec<Vec<u8>> {
        if self.names_wanted.runs_in_place {
            return Vec::new();
        }
        let mut addons = list_files_below(&bun_paths::to_native(folder));
        addons.retain(|path| {
            path.ends_with(b".node")
                && is_installed_package_file(path)
                && is_machine_code_of_host(path)
        });
        // The tool that builds an addon leaves a copy of it in a folder of its own.
        addons.shared_sort_by_key(Vec::len);
        let mut seen: Vec<Vec<u8>> = Vec::new();
        addons.retain(|path| {
            let Ok(contents) = bun_sys::File::read_from(bun_sys::Fd::cwd(), path) else {
                return false;
            };
            let is_copy =
                seen.contains(&contents) && strings::index_of(path, b"obj.target").is_some();
            let needed = read_needed_libraries(&contents);
            let is_loadable = !needed.is_some_and(|it| it.is_for_other_libc());
            seen.push(contents);
            !is_copy && is_loadable
        });
        addons
    }

    fn is_for_other_libc(&self, path: &[u8]) -> bool {
        let path = &*bun_paths::to_native(path);
        if self.names_wanted.runs_in_place
            || !(path.ends_with(b".node") || is_shared_library_name(path))
            || !is_installed_package_file(path)
        {
            return false;
        }
        if let Some(&known) = self.files_for_other_libc.lock().get(path) {
            return known;
        }
        let contents = bun_sys::File::read_from(bun_sys::Fd::cwd(), path);
        let needed = contents.ok().and_then(|it| read_needed_libraries(&it));
        let is_for_other_libc = needed.is_some_and(|it| it.is_for_other_libc());
        let mut known = self.files_for_other_libc.lock();
        known.insert(path.to_vec(), is_for_other_libc);
        is_for_other_libc
    }

    fn list_libraries_beside_addon(&self, addon: &[u8]) -> Vec<Vec<u8>> {
        let addon = &*bun_paths::to_native(addon);
        let folder = bun_paths::dirname(addon).filter(|_| is_installed_package_file(addon));
        let mut libraries = folder
            .and_then(list_folder)
            .map_or_else(Vec::new, |it| it.0);
        libraries.retain(|path| is_shared_library_name(path) && is_machine_code_of_host(path));
        libraries
    }

    fn find_libraries_of_addon(&self, addon: &[u8]) -> Vec<LibraryOfAddon> {
        // Far more than any addon needs. Only images made to keep the build busy come near them.
        const MOST_LIBRARIES: usize = 256;
        let mut places_left = 10_000usize;

        let addon = bun_paths::to_native(addon).to_vec();
        let mut found = vec![addon.clone()];
        let mut libraries: Vec<LibraryOfAddon> = Vec::new();
        let mut names_found: Vec<Vec<u8>> = Vec::new();
        let mut absolute_search_paths: Vec<Vec<u8>> = Vec::new();
        let mut pending: VecDeque<(Vec<u8>, Rc<[Vec<u8>]>)> = VecDeque::new();
        pending.push_back((addon, Rc::default()));
        while let Some((image, inherited)) = pending.pop_front() {
            let Some(folder) = bun_paths::dirname(&image) else {
                continue;
            };
            let Ok(contents) = bun_sys::File::read_from(bun_sys::Fd::cwd(), &image) else {
                continue;
            };
            let Some(needed) = read_needed_libraries(&contents) else {
                continue;
            };
            drop(contents);
            let absolute = needed.search_paths.iter().filter(|it| it.starts_with(b"/"));
            absolute_search_paths.extend(absolute.cloned());
            let search_paths: Rc<[Vec<u8>]> = needed.search_paths_from(folder, &inherited).into();
            for name in &needed.names {
                // A loader doesn't look for a library again that it has loaded by the same name.
                if names_found.contains(name) {
                    continue;
                }
                let places = list_places_of_library(name, folder, &search_paths);
                if places.len() > places_left || found.len() > MOST_LIBRARIES {
                    break;
                }
                places_left -= places.len();
                let is_link = |library: &[u8]| {
                    let around =
                        find_node_modules_parent(library).or_else(|| bun_paths::dirname(library));
                    around.is_some_and(|it| is_reached_through_symlink(it, library))
                };
                // The run time loads the libraries first, and then an addon finds them by their names. musl only knows the
                // name of a library that it has searched for, so there the executable needs it where the addon looks.
                let is_in_executable = |place: &[u8], library: &[u8]| {
                    let is_below = |folder: &Vec<u8>| {
                        let name = place.strip_prefix(&folder[..]);
                        name.is_some_and(|it| it.starts_with(b"/"))
                    };
                    !Environment::IS_MUSL
                        || !(bun_paths::is_absolute(name)
                            || absolute_search_paths.iter().any(is_below)
                            || is_link(library))
                };
                let mut library = None;
                for place in &places {
                    let path = Path::resolve(&[folder, place]).to_vec();
                    // A loader goes on when it finds a library for another processor.
                    if !is_machine_code_of_host(&path) {
                        continue;
                    }
                    let can_be_embedded = is_in_executable(place, &path);
                    if can_be_embedded || library.is_none() {
                        library = Some((path, can_be_embedded));
                    }
                    if can_be_embedded {
                        break;
                    }
                }
                let Some((library, can_be_embedded)) = library else {
                    continue;
                };
                if is_named_without_path(name) {
                    names_found.push(name.clone());
                }
                // A link isn't embedded.
                let library = match is_link(&library) {
                    true => real_file_path(&library).unwrap_or(library),
                    false => library,
                };
                if is_library_of_system(&library) || found.contains(&library) {
                    continue;
                }
                found.push(library.clone());
                libraries.push(LibraryOfAddon {
                    path: library.clone(),
                    can_be_embedded,
                });
                pending.push_back((library, Rc::clone(&search_paths)));
            }
        }
        libraries
    }

    fn list_excluded_folder(&self, folder: &[u8]) -> Option<Vec<Vec<u8>>> {
        let folder = &*bun_paths::to_native(folder);
        let folder = bun_paths::without_trailing_sep(folder);
        let is_around = |asset: &Vec<u8>| is_at_or_below(folder, asset);
        let is_mountable = is_at_or_below(folder, &self.assets_root) || self.is_in_project(folder);
        if self.assets.iter().any(is_around) || !is_mountable {
            return None;
        }
        list_folder(folder).map(|(files, _)| files)
    }

    fn find_symlink_in_asset(&self, source_path: &[u8]) -> Option<Vec<u8>> {
        let source_path = &*bun_paths::to_native(source_path);
        let is_around = |asset: &&Vec<u8>| is_at_or_below(source_path, asset);
        let around = self.assets.iter().filter(is_around);
        let asset = around.max_by_key(|it| it.len())?;
        let is_end = |&at: &usize| bun_paths::is_sep(source_path[at]);
        let ends = (asset.len() + 1..source_path.len()).filter(is_end);
        let ends = ends.chain([source_path.len()]);
        let mut names = ends.map(|end| &source_path[..end]);
        let link = names.find(|name| is_reached_through_symlink(asset, name))?;
        Some(link.to_vec())
    }

    fn warn_if_not_embedded(&self, source_path: &[u8], warning: Msg) {
        let mut files = self.files_for_file_system.lock();
        files
            .warnings_if_not_embedded
            .push((source_path.into(), warning));
    }

    fn parse_data<'s>(
        &self,
        file: &SourceFile<'_>,
        arena: &'s Arena,
        atoms: &Interner<'s>,
        log: &mut Log,
    ) -> Result<DataModule<'s>, DataFailure> {
        self.parse_data_noting_files(file, arena, atoms, log, &|_, _| {})
    }

    fn parse_data_noting_files<'s>(
        &self,
        file: &SourceFile<'_>,
        arena: &'s Arena,
        atoms: &Interner<'s>,
        log: &mut Log,
        note_file_read: &dyn Fn(&[u8], usize),
    ) -> Result<DataModule<'s>, DataFailure> {
        data_loaders::parse_data(
            &self.context,
            &self.embedded,
            file,
            arena,
            atoms,
            log,
            note_file_read,
        )
    }

    fn bundle_pages(&self, pages: &[&[u8]], log: &mut Log) -> Result<Vec<Vec<u8>>, Failed> {
        page_bundles::bundle_pages(&self.context, &self.embedded, pages, log)
    }

    fn compile_components(&self, file: &ComponentFile<'_>, observer: &mut dyn Observer) -> bool {
        components::compile_components(&self.context, file, observer, &mut Log::init())
    }

    fn expand_globs(&self, file: &ComponentFile<'_>) -> Vec<ExpandedImportMetaGlob> {
        components::expand_globs(&self.context, file, &mut Log::init())
    }

    fn check_embedded_files(&self, log: &mut Log) -> Result<(), Failed> {
        self.embedded.check_names(log)
    }
}

#[cfg(test)]
mod tests {
    use super::{BundlerServices, NamesWanted, with_ast_scope, with_test_context};
    use bun_aot::SourceProvider;
    use bun_aot::load::source_provider::ModuleName;
    use bun_ast::{E, Expr, ExprData, Loc};

    fn allocate_array() -> Expr {
        Expr::init(E::Array::default(), Loc::EMPTY)
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn build_without_plugins_has_no_load_plugin() {
        with_test_context(
            |_| {},
            |context| {
                let services = BundlerServices::new(
                    context.bundle_pointer(),
                    &context.module_prefix,
                    &[],
                    NamesWanted {
                        runs_in_place: true,
                        loads_code_from_disk: false,
                        root_directory: Box::default(),
                    },
                );
                for namespace in [&b"file"[..], b"virtual"] {
                    assert!(!services.has_load_plugin(ModuleName {
                        namespace,
                        path: b"/project/a.ts",
                    }));
                }
                assert!(services.shut_down().is_empty());
            },
        );
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn nested_ast_scopes_restore_outer_store() {
        with_ast_scope(|_| {
            let before = allocate_array();
            with_ast_scope(|_| {
                with_ast_scope(|_| {
                    assert!(matches!(allocate_array().data, ExprData::EArray(_)));
                });
                assert!(matches!(allocate_array().data, ExprData::EArray(_)));
            });
            let after = allocate_array();
            assert!(matches!(before.data, ExprData::EArray(_)));
            assert!(matches!(after.data, ExprData::EArray(_)));
        });
    }
}
