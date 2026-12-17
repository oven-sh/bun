use crate::diagnostics::LoadMessages;
use crate::load::source_provider::{
    Failed, LoadRequest, Loaded, ModuleName, Resolution, ResolveRequest, SourceOrigin,
    SourceProvider,
};
use crate::load::{HOST_ROOT, is_host_path, read_file_bytes};
use crate::module_keys::{DATABASE_NAMESPACE, name_of_database};
use crate::options::EntryText;
use bun_ast::{ImportKind, Kind, Loader, Log};
use bun_core::fmt::{hex_byte_lower, hex_digit_value};
use bun_core::strings::BOM;
use bun_sema::resolve::{
    CodeImportForm, CodeImportKind, CodeRequest, Host, parent_directory, to_path,
};
use bun_sema::util::SharedSort;
use bun_sema::util::{FxHashMap, FxHashSet, ShardedMap};
use bun_sema_driver::host::{Disk, from_argument, from_native, to_native};
use bun_threading::Guarded;
use std::borrow::Cow;
use std::cmp::Ordering;
use std::sync::OnceLock;
use std::sync::atomic::{self, AtomicBool};

const FILE_NAMESPACE: &[u8] = b"file";
pub(super) const ENTRY_TEXT_NAMESPACE: &[u8] = b"entrytext";
pub(crate) const FOLDER_OF_DATABASE_NAMESPACE: &[u8] = b"folder-of-database";
const VIRTUAL_DIRECTORY: &[u8] = b"plugin/";
const ENCODED_EMPTY_SEGMENT: &[u8] = b"%2f";

#[derive(Clone, Debug)]
pub(crate) enum PluginResolution {
    NotHandled,
    Path(Vec<u8>),
    External { specifier: Vec<u8> },
}

pub(crate) enum ModuleText {
    Text(Cow<'static, [u8]>),
    Deferred,
    Missing,
    Failed,
}

#[derive(Default)]
pub(crate) struct DeferredReads {
    pub texts: Vec<(Vec<u8>, Cow<'static, [u8]>)>,
    pub missing: Vec<Vec<u8>>,
    pub still_deferred: Vec<Vec<u8>>,
}

enum ModuleLoad {
    Loaded(StoredModule),
    Deferred(OnceLock<Option<StoredModule>>),
    Missing,
    Failed,
}

pub(crate) enum StoredText {
    OnDisk,
    OfPlugin(Cow<'static, [u8]>),
    OfBuild(Cow<'static, [u8]>),
}

pub(crate) struct StoredModule {
    pub loader: Loader,
    /// Where its imports resolve from, if an onLoad plugin named a directory.
    resolve_dir: Option<Box<[u8]>>,
    pub text: StoredText,
}

impl StoredModule {
    #[allow(clippy::ptr_arg)]
    fn new(
        contents: &Cow<'static, [u8]>,
        loader: Loader,
        origin: SourceOrigin,
        resolve_dir: Option<Box<[u8]>>,
    ) -> StoredModule {
        StoredModule {
            loader,
            resolve_dir,
            text: match origin {
                SourceOrigin::File => StoredText::OnDisk,
                SourceOrigin::Plugin => StoredText::OfPlugin(contents.clone()),
            },
        }
    }
}

struct DeferredModule {
    host_path: Vec<u8>,
    namespace: Vec<u8>,
    path: Vec<u8>,
    is_still_deferred: bool,
}

impl DeferredModule {
    fn compare_name(&self, namespace: &[u8], path: &[u8]) -> Ordering {
        (self.namespace.as_slice(), self.path.as_slice()).cmp(&(namespace, path))
    }
}

type Attributes = Vec<(Vec<u8>, Vec<u8>)>;
type StartsAtResolveDir = bool;
type ResolutionKey = (
    Vec<u8>,
    Vec<u8>,
    CodeImportKind,
    CodeImportForm,
    Attributes,
    StartsAtResolveDir,
);

pub(crate) struct PluginModules<'a> {
    provider: &'a dyn SourceProvider,
    disk: &'a Disk,
    messages: &'a LoadMessages,
    in_memory_files: FxHashMap<Vec<u8>, &'a [u8]>,
    resolutions: ShardedMap<ResolutionKey, OnceLock<PluginResolution>>,
    modules: ShardedMap<Vec<u8>, OnceLock<ModuleLoad>>,
    virtual_modules: ShardedMap<Vec<u8>, (Vec<u8>, Vec<u8>)>,
    paths_asked_for_load_plugin: ShardedMap<Vec<u8>, bool>,
    /// The plugins load a path once, with the first attributes that it was imported with.
    pub(crate) import_attributes: ShardedMap<Vec<u8>, Attributes>,
    deferred: Guarded<Vec<DeferredModule>>,
    holds_failures: AtomicBool,
    failed_loads: Guarded<Vec<(Vec<u8>, Log)>>,
    /// The TypeScript for what has the loader `Proto`, or the error until `say_why_schema_failed` takes it.
    schemas: ShardedMap<Vec<u8>, OnceLock<Result<Vec<u8>, Guarded<Option<Log>>>>>,
}

impl<'a> PluginModules<'a> {
    pub(crate) fn into_leftovers(self) -> Box<dyn Send> {
        Box::new((
            self.resolutions,
            self.modules,
            self.virtual_modules,
            self.paths_asked_for_load_plugin,
            self.schemas,
        ))
    }

    pub(crate) fn new(
        provider: &'a dyn SourceProvider,
        disk: &'a Disk,
        messages: &'a LoadMessages,
        in_memory_files: &'a [(Vec<u8>, Vec<u8>)],
    ) -> PluginModules<'a> {
        let case_sensitivity = disk.case_sensitivity();
        let in_memory_files = in_memory_files.iter().map(|(path, contents)| {
            let path = to_path(&from_native(path), case_sensitivity).into_owned();
            (path, contents.as_slice())
        });
        PluginModules {
            provider,
            disk,
            messages,
            in_memory_files: in_memory_files.collect(),
            resolutions: ShardedMap::default(),
            modules: ShardedMap::default(),
            virtual_modules: ShardedMap::default(),
            paths_asked_for_load_plugin: ShardedMap::default(),
            import_attributes: ShardedMap::default(),
            deferred: Guarded::new(Vec::new()),
            holds_failures: AtomicBool::new(false),
            failed_loads: Guarded::new(Vec::new()),
            schemas: ShardedMap::default(),
        }
    }

    /// From here on what a plugin says of a load that fails waits until it is known who loads the file.
    pub(crate) fn hold_failures(&self) {
        self.holds_failures.store(true, atomic::Ordering::Relaxed);
    }

    pub(crate) fn take_failed_loads(&self) -> Vec<(Vec<u8>, Log)> {
        let mut failed = std::mem::take(&mut *self.failed_loads.lock());
        failed.shared_sort_by(|a, b| a.0.cmp(&b.0));
        failed
    }

    /// `importer_file`: the file behind the importer, if that has a query.
    pub(crate) fn resolve(
        &self,
        request: &CodeRequest<'_>,
        importer_file: &[u8],
    ) -> PluginResolution {
        if !self.provider.has_resolve_plugins() {
            return PluginResolution::NotHandled;
        }
        let resolve = || {
            let mut log = Log::init();
            let resolved =
                (self.provider).resolve(&self.create_request(request, importer_file), &mut log);
            self.read_answer(request, resolved, log)
        };
        self.resolution_of(request, importer_file)
            .get_or_init(resolve)
            .clone()
    }

    /// Asks plugins all of `requests` of one importer at once, for `resolve()` to find the answers.
    pub(crate) fn resolve_all(&self, requests: &[CodeRequest<'_>], importer_file: &[u8]) {
        if requests.len() < 2 {
            return;
        }
        let mut cells = FxHashSet::default();
        let mut asked = Vec::with_capacity(requests.len());
        for request in requests {
            let cell = self.resolution_of(request, importer_file);
            if cell.get().is_none() && cells.insert(std::ptr::from_ref(cell)) {
                asked.push((request, cell));
            }
        }
        let provider_requests: Vec<ResolveRequest<'_>> = (asked.iter())
            .map(|&(request, _)| self.create_request(request, importer_file))
            .collect();
        let resolved = self.provider.resolve_all(&provider_requests);
        for ((request, cell), (resolved, log)) in asked.into_iter().zip(resolved) {
            cell.get_or_init(|| self.read_answer(request, resolved, log));
        }
    }

    fn starts_at_resolve_dir(&self, request: &CodeRequest<'_>, importer_file: &[u8]) -> bool {
        (self.resolve_dir(importer_file)).is_some_and(|it| it == request.directory)
    }

    fn resolution_of(
        &self,
        request: &CodeRequest<'_>,
        importer_file: &[u8],
    ) -> &OnceLock<PluginResolution> {
        let key = (
            request.specifier.to_vec(),
            request.importer.to_vec(),
            request.kind,
            request.form,
            request.attributes.to_vec(),
            self.starts_at_resolve_dir(request, importer_file),
        );
        match self.resolutions.get_ref(&key) {
            Some(cell) => cell,
            None => self.resolutions.insert_ref(key, OnceLock::new()),
        }
    }

    fn create_request<'q>(
        &'q self,
        request: &CodeRequest<'q>,
        importer_file: &[u8],
    ) -> ResolveRequest<'q> {
        let importer = self.loaded(importer_file);
        ResolveRequest {
            specifier: request.specifier,
            importer: self.module_name(request.importer),
            is_importer_from_plugin: importer
                .is_some_and(|importer| matches!(importer.text, StoredText::OfPlugin(_))),
            resolve_dir: importer
                .filter(|_| self.starts_at_resolve_dir(request, importer_file))
                .and_then(|importer| importer.resolve_dir.as_deref()),
            kind: import_kind(request.kind, request.form),
            attributes: request.attributes,
        }
    }

    fn read_answer(
        &self,
        request: &CodeRequest<'_>,
        resolved: Result<Resolution, Failed>,
        mut log: Log,
    ) -> PluginResolution {
        let is_guess = request.form == CodeImportForm::Guess;
        if is_guess {
            warn_instead_of_errors(&mut log);
        }
        self.messages.say(&log);
        match resolved {
            Err(Failed) if is_guess => PluginResolution::External {
                specifier: request.specifier.to_vec(),
            },
            Ok(Resolution::NotHandled) | Err(Failed) => PluginResolution::NotHandled,
            Ok(Resolution::External { specifier }) => PluginResolution::External { specifier },
            Ok(Resolution::Module { namespace, path })
                if namespace.is_empty() || namespace == FILE_NAMESPACE =>
            {
                PluginResolution::Path(from_native(&path))
            }
            Ok(Resolution::Module { namespace, path }) => {
                let virtual_path = create_virtual_path(&namespace, &path);
                (self.virtual_modules).insert_ref(virtual_path.clone(), (namespace, path));
                PluginResolution::Path(virtual_path)
            }
        }
    }

    pub(crate) fn add_database(&self, specifier: &[u8]) -> Vec<u8> {
        let name = to_native(&name_of_database(specifier)).to_vec();
        let virtual_path = create_virtual_path(DATABASE_NAMESPACE, &name);
        let module = StoredModule {
            loader: Loader::Sqlite,
            resolve_dir: None,
            text: StoredText::OfBuild(Cow::Borrowed(b"")),
        };
        let load = OnceLock::from(ModuleLoad::Loaded(module));
        self.modules.insert_ref(virtual_path.clone(), load);
        let name = (DATABASE_NAMESPACE.to_vec(), name);
        self.virtual_modules.insert_ref(virtual_path.clone(), name);
        virtual_path
    }

    pub(crate) fn add_folder_of_database(&self, importer: &[u8], name: &[u8]) -> Option<Vec<u8>> {
        let (namespace, database) = self.virtual_module(importer)?;
        if namespace != DATABASE_NAMESPACE || database != name {
            return None;
        }
        let virtual_path = create_virtual_path(FOLDER_OF_DATABASE_NAMESPACE, name);
        let module = StoredModule {
            loader: Loader::Js,
            resolve_dir: None,
            text: StoredText::OfPlugin(Cow::Borrowed(b"module.exports = process.cwd();\n")),
        };
        let load = OnceLock::from(ModuleLoad::Loaded(module));
        self.modules.insert_ref(virtual_path.clone(), load);
        let name = (FOLDER_OF_DATABASE_NAMESPACE.to_vec(), name.to_vec());
        self.virtual_modules.insert_ref(virtual_path.clone(), name);
        Some(virtual_path)
    }

    pub(crate) fn add_entry_text(&self, text: &EntryText, levels: Option<usize>) -> Vec<u8> {
        let place = match levels {
            None => text.name.clone(),
            Some(levels) => [format!("levels-{levels}/").as_bytes(), &text.name].concat(),
        };
        let virtual_path = create_virtual_path(ENTRY_TEXT_NAMESPACE, &place);
        let module = StoredModule {
            loader: text.loader,
            resolve_dir: None,
            text: StoredText::OfBuild(Cow::Owned(text.contents.clone())),
        };
        let load = OnceLock::from(ModuleLoad::Loaded(module));
        self.modules.insert_ref(virtual_path.clone(), load);
        let name = (ENTRY_TEXT_NAMESPACE.to_vec(), text.name.clone());
        self.virtual_modules.insert_ref(virtual_path.clone(), name);
        virtual_path
    }

    pub(crate) fn name_of_entry_text(&self, path: &[u8]) -> Option<&[u8]> {
        let (namespace, name) = self.virtual_module(path)?;
        (namespace == ENTRY_TEXT_NAMESPACE).then_some(name)
    }

    pub(crate) fn loader_of_entry_text(&self, path: &[u8]) -> Option<Loader> {
        let (namespace, _) = self.virtual_module(path)?;
        match namespace == ENTRY_TEXT_NAMESPACE {
            true => Some(self.loaded(path)?.loader),
            false => None,
        }
    }

    pub(crate) fn read(&self, path: &[u8], default_loader: Loader) -> ModuleText {
        match self.read_from_disk_as(path, default_loader, default_loader) {
            ModuleText::Text(text) => ModuleText::Text(self.compile_if_schema(path, text)),
            other => other,
        }
    }

    fn compile_if_schema(&self, path: &[u8], text: Cow<'static, [u8]>) -> Cow<'static, [u8]> {
        if !(self.loaded(path)).is_some_and(|module| module.loader == Loader::Proto) {
            return text;
        }
        let cell = match self.schemas.get_ref(path) {
            Some(cell) => cell,
            None => self.schemas.insert_ref(path.to_vec(), OnceLock::new()),
        };
        let compiled = cell.get_or_init(|| {
            let read = |path: &[u8]| {
                let host_path = from_native(path);
                let in_memory_path = to_path(&host_path, self.disk.case_sensitivity());
                match self.in_memory_files.get(&*in_memory_path) {
                    Some(contents) => Ok(Some(contents.to_vec())),
                    None => self.disk.read_imported_schema(path),
                }
            };
            let log = Log::init();
            let options = bun_protobuf::Options {
                target: bun_protobuf::Target::Bun,
                read: &read,
                is_schema_by_name: &|_| true,
            };
            bun_protobuf::compile_or_log(self.provider_path(path), &text, &options, &log)
                .ok_or_else(|| Guarded::new(Some(log)))
        });
        match compiled {
            Ok(module) => Cow::Owned(module.clone()),
            Err(_) => Cow::Borrowed(b"export {};"),
        }
    }

    /// For who loads `path` as a schema. Who loads it as text or as a file has no use for the error.
    pub(crate) fn say_why_schema_failed(&self, path: &[u8]) {
        if let Some(Err(log)) = self.schemas.get_ref(path).and_then(OnceLock::get)
            && let Some(log) = log.lock().take()
        {
            self.say_of_load(path, true, log);
        }
    }

    fn say_of_load(&self, path: &[u8], has_failed: bool, log: Log) {
        match has_failed && self.holds_failures.load(atomic::Ordering::Relaxed) {
            true => self.failed_loads.lock().push((path.to_vec(), log)),
            false => self.messages.say(&log),
        }
    }

    /// What a plugin answers for a file that is carried unparsed, else the file's own bytes. The plugin is told the loader
    /// of the file's name, as ever.
    pub(crate) fn read_bytes(&self, path: &[u8], default_loader: Loader) -> ModuleText {
        self.read_from_disk_as(path, default_loader, Loader::File)
    }

    fn read_from_disk_as(
        &self,
        path: &[u8],
        default_loader: Loader,
        disk_loader: Loader,
    ) -> ModuleText {
        let cell = match self.modules.get_ref(path) {
            Some(cell) => cell,
            None => self.modules.insert_ref(path.to_vec(), OnceLock::new()),
        };
        let mut first_text = None;
        let load = cell.get_or_init(|| {
            let module = self.module_name(path);
            let read_file = || self.read_file(path, disk_loader);
            let request = LoadRequest {
                module,
                default_loader,
                read_file: &read_file,
                attributes: self
                    .import_attributes
                    .get_ref(path)
                    .map_or(&[], Vec::as_slice),
            };
            let mut log = Log::init();
            let loaded = self.provider.load(&request, &mut log);
            self.say_of_load(path, loaded.is_err(), log);
            match loaded {
                Ok(Loaded::Source {
                    contents,
                    loader,
                    origin,
                    resolve_dir,
                }) => {
                    if origin == SourceOrigin::Plugin {
                        bun_sema_driver::did_read_source(contents.len());
                    }
                    let stored = StoredModule::new(&contents, loader, origin, resolve_dir);
                    first_text = Some(contents);
                    ModuleLoad::Loaded(stored)
                }
                Ok(Loaded::Deferred) => {
                    self.deferred.lock().push(DeferredModule {
                        host_path: path.to_vec(),
                        namespace: module.namespace.to_vec(),
                        path: module.path.to_vec(),
                        is_still_deferred: false,
                    });
                    ModuleLoad::Deferred(OnceLock::new())
                }
                Ok(Loaded::NotFound) => ModuleLoad::Missing,
                Err(Failed) => ModuleLoad::Failed,
            }
        });
        if let Some(text) = first_text {
            return ModuleText::Text(text);
        }
        match load {
            ModuleLoad::Loaded(module) => self.read_again(module, path, disk_loader),
            ModuleLoad::Deferred(answer) => match answer.get() {
                None => ModuleText::Deferred,
                Some(Some(module)) => self.read_again(module, path, disk_loader),
                Some(None) => ModuleText::Failed,
            },
            ModuleLoad::Missing => ModuleText::Missing,
            ModuleLoad::Failed => ModuleText::Failed,
        }
    }

    pub(crate) fn finish_deferred_reads(&self) -> DeferredReads {
        let mut pending = std::mem::take(&mut *self.deferred.lock());
        let mut reads = DeferredReads::default();
        if pending.is_empty() {
            return reads;
        }
        let answers = (self.messages).with_log(|log| self.provider.finish_deferred_loads(log));
        pending.shared_sort_unstable_by(|a, b| a.compare_name(&b.namespace, &b.path));
        for load in answers {
            let found =
                pending.binary_search_by(|entry| entry.compare_name(&load.namespace, &load.path));
            let Ok(index) = found else {
                continue;
            };
            let host_path = &pending[index].host_path;
            let Some(cell) = self.unanswered_read(host_path) else {
                continue;
            };
            match load.answer {
                Ok(Loaded::Source {
                    contents,
                    loader,
                    origin,
                    resolve_dir,
                }) => {
                    cell.get_or_init(|| {
                        Some(StoredModule::new(&contents, loader, origin, resolve_dir))
                    });
                    let contents = self.compile_if_schema(host_path, contents);
                    reads.texts.push((host_path.clone(), contents));
                }
                Ok(Loaded::NotFound) => {
                    cell.get_or_init(|| None);
                    reads.missing.push(host_path.clone());
                }
                Ok(Loaded::Deferred) => pending[index].is_still_deferred = true,
                Err(Failed) => {
                    cell.get_or_init(|| None);
                }
            }
        }
        for module in &pending {
            let Some(cell) = self.unanswered_read(&module.host_path) else {
                continue;
            };
            if module.is_still_deferred {
                reads.still_deferred.push(module.host_path.clone());
                continue;
            }
            let message = [
                &b"a deferred load was never answered: "[..],
                module.namespace.as_slice(),
                b":",
                module.path.as_slice(),
            ];
            self.messages.report_internal_error(message.concat());
            cell.get_or_init(|| None);
        }
        reads.texts.shared_sort_unstable_by(|a, b| a.0.cmp(&b.0));
        reads.missing.shared_sort_unstable();
        reads.still_deferred.shared_sort_unstable();
        reads
    }

    pub(crate) fn has_load_plugin(&self, path: &[u8]) -> bool {
        if let Some(&answer) = self.paths_asked_for_load_plugin.get_ref(path) {
            return answer;
        }
        let answer = self.provider.has_load_plugin(self.module_name(path));
        *(self.paths_asked_for_load_plugin).insert_ref(path.to_vec(), answer)
    }

    pub(crate) fn was_read(&self, path: &[u8]) -> bool {
        self.modules.get_ref(path).is_some()
    }

    pub(crate) fn loaded(&self, path: &[u8]) -> Option<&StoredModule> {
        match self.modules.get_ref(path)?.get()? {
            ModuleLoad::Loaded(module) => Some(module),
            ModuleLoad::Deferred(answer) => answer.get()?.as_ref(),
            ModuleLoad::Missing | ModuleLoad::Failed => None,
        }
    }

    pub(crate) fn virtual_module(&self, path: &[u8]) -> Option<(&[u8], &[u8])> {
        if !is_host_path(path) {
            return None;
        }
        let (namespace, plugin_path) = self.virtual_modules.get_ref(path)?;
        Some((namespace.as_slice(), plugin_path.as_slice()))
    }

    /// The directory that an onLoad plugin gave the module at `path` to resolve its imports from.
    pub(crate) fn resolve_dir(&self, path: &[u8]) -> Option<Vec<u8>> {
        let resolve_dir = self.loaded(path)?.resolve_dir.as_deref()?;
        Some(from_native(resolve_dir))
    }

    pub(crate) fn directory_of_virtual_module(
        &self,
        path: &[u8],
        working_directory: &[u8],
    ) -> Option<Vec<u8>> {
        let (namespace, plugin_path) = self.virtual_module(path)?;
        if namespace == ENTRY_TEXT_NAMESPACE {
            return Some(working_directory.to_vec());
        }
        let as_file = from_argument(working_directory, plugin_path);
        Some(parent_directory(&as_file).to_vec())
    }

    pub(crate) fn provider_path<'p>(&'p self, path: &'p [u8]) -> &'p [u8] {
        self.module_name(path).path
    }

    fn module_name<'p>(&'p self, path: &'p [u8]) -> ModuleName<'p> {
        match self.virtual_module(path) {
            Some((namespace, plugin_path)) => ModuleName {
                namespace,
                path: plugin_path,
            },
            None => ModuleName {
                namespace: FILE_NAMESPACE,
                path: to_native(path),
            },
        }
    }

    fn read_again(&self, module: &StoredModule, path: &[u8], default_loader: Loader) -> ModuleText {
        let text = match &module.text {
            StoredText::OfPlugin(contents) | StoredText::OfBuild(contents) => {
                Some(contents.clone())
            }
            StoredText::OnDisk => self.read_file(path, default_loader),
        };
        text.map_or(ModuleText::Missing, ModuleText::Text)
    }

    pub(crate) fn read_file(&self, path: &[u8], loader: Loader) -> Option<Cow<'static, [u8]>> {
        if self.virtual_module(path).is_some() {
            return None;
        }
        if loader.is_javascript_like() {
            return self.disk.read(path);
        }
        let in_memory_path = to_path(path, self.disk.case_sensitivity());
        let bytes = match self.in_memory_files.get(&*in_memory_path) {
            Some(contents) => contents.to_vec(),
            None => read_file_bytes(path)?,
        };
        Some(Cow::Owned(match BOM::detect(&bytes) {
            Some(mark) if !loader.reads_raw_bytes() => {
                mark.remove_and_convert_to_utf8_and_free(bytes)
            }
            _ => bytes,
        }))
    }

    fn unanswered_read(&self, host_path: &[u8]) -> Option<&OnceLock<Option<StoredModule>>> {
        match self.modules.get_ref(host_path)?.get()? {
            ModuleLoad::Deferred(answer) => answer.get().is_none().then_some(answer),
            ModuleLoad::Loaded(_) | ModuleLoad::Missing | ModuleLoad::Failed => None,
        }
    }
}

pub(crate) fn first_error_of(log: &Log) -> Vec<u8> {
    log.msgs.with_taken(|msgs| {
        let first = msgs.iter().find(|it| it.kind == Kind::Err);
        first.map_or_else(Vec::new, |it| it.data.text.to_vec())
    })
}

pub(crate) fn warn_instead_of_errors(log: &mut Log) {
    for message in log
        .msgs
        .get_mut()
        .iter_mut()
        .filter(|it| it.kind == Kind::Err)
    {
        message.kind = Kind::Warn;
        log.errors.update(|n| n - 1);
        log.warnings.update(|n| n + 1);
    }
}

fn import_kind(kind: CodeImportKind, form: CodeImportForm) -> ImportKind {
    match (kind, form) {
        (CodeImportKind::EntryPoint, _) => ImportKind::EntryPointBuild,
        (_, CodeImportForm::ResolveOnly) => ImportKind::RequireResolve,
        (_, CodeImportForm::Dynamic) => ImportKind::Dynamic,
        (CodeImportKind::Import, _) => ImportKind::Stmt,
        (CodeImportKind::Require, _) => ImportKind::Require,
    }
}

/// Whether a plugin has given the module a namespace of its own.
pub(crate) fn is_module_of_plugin(path: &[u8]) -> bool {
    let below_root = path.strip_prefix(HOST_ROOT);
    let below_plugins = below_root.and_then(|path| path.strip_prefix(VIRTUAL_DIRECTORY));
    below_plugins.is_some_and(|path| {
        let namespace = bun_core::strings::split(path, b"/")
            .next()
            .unwrap_or_default();
        ![ENTRY_TEXT_NAMESPACE, DATABASE_NAMESPACE].contains(&namespace)
    })
}

fn create_virtual_path(namespace: &[u8], path: &[u8]) -> Vec<u8> {
    let mut virtual_path = [HOST_ROOT, VIRTUAL_DIRECTORY].concat();
    append_encoded_segment(&mut virtual_path, namespace);
    for segment in bun_core::strings::split(path, b"/") {
        virtual_path.push(b'/');
        append_encoded_segment(&mut virtual_path, segment);
    }
    virtual_path
}

/// The second argument of `create_virtual_path`.
pub(crate) fn path_given_by_plugin(virtual_path: &[u8]) -> Option<Vec<u8>> {
    let below_root = virtual_path.strip_prefix(HOST_ROOT)?;
    let below_plugins = below_root.strip_prefix(VIRTUAL_DIRECTORY)?;
    let mut path = Vec::with_capacity(below_plugins.len());
    for segment in bun_core::strings::split(below_plugins, b"/").skip(1) {
        let mut rest = match segment {
            ENCODED_EMPTY_SEGMENT => &[],
            segment => segment,
        };
        while let [byte, behind @ ..] = rest {
            rest = behind;
            path.push(match (byte, behind) {
                (b'%', &[high_digit, low_digit, ref behind @ ..]) => {
                    rest = behind;
                    hex_digit_value(high_digit)? << 4 | hex_digit_value(low_digit)?
                }
                _ => *byte,
            });
        }
        path.push(b'/');
    }
    path.pop();
    Some(path)
}

fn append_encoded_segment(target: &mut Vec<u8>, segment: &[u8]) {
    if segment.is_empty() {
        target.extend_from_slice(ENCODED_EMPTY_SEGMENT);
        return;
    }
    let is_dot_segment = matches!(segment, b"." | b"..");
    for &byte in segment {
        if matches!(byte, b'a'..=b'z' | b'0'..=b'9' | b'.' | b'_' | b'-') && !is_dot_segment {
            target.push(byte);
        } else {
            let [high_digit, low_digit] = hex_byte_lower(byte);
            target.extend_from_slice(&[b'%', high_digit, low_digit]);
        }
    }
}

#[cfg(test)]
mod tests;
