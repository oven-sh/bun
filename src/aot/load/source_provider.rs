#[cfg(test)]
#[path = "source_provider/tests.rs"]
mod tests;

use crate::compile::{EntryPointPaths, FolderPaths};
use crate::diagnostic_codes::Code;
use crate::diagnostics::log_diagnostic;
use crate::load::data_modules::parse_json;
use crate::load::loaders::loader_name;
use bstr::BStr;
use bun_ast::runtime::ReactCompilerMode;
use bun_ast::{ASTMemoryAllocator, ImportKind, Loader, Loc, Log, Msg, Source};
use bun_js_parser::{Define, ExpandedImportMetaGlob, ImportMetaGlobMode, Parser, ParserOptions};
use bun_options_types::jsx;
use bun_options_types::tsconfig::TSConfig;
use bun_react_compiler::{Observer, observe};
use bun_sema::atom::Interner;
use bun_sema::fold::FoldOptions;
use bun_sema::hir_from_data::{DataModule, DataValue};
use bun_sema::resolve::{
    FileSearch, FoundCode, Host, JsxRuntime, JsxSettings, TranspileSettings, find_file_plainly,
};
use bun_sema::session::Arena;
use std::borrow::Cow;

#[derive(Debug)]
pub struct Failed;

#[derive(Debug)]
pub enum DataFailure {
    InvalidText,
    Build,
}

impl From<Failed> for DataFailure {
    fn from(_: Failed) -> DataFailure {
        DataFailure::Build
    }
}

/// Of the modules that are files on disk.
pub const FILE_NAMESPACE: &[u8] = b"file";

#[derive(Copy, Clone)]
pub struct ModuleName<'a> {
    pub namespace: &'a [u8],
    pub path: &'a [u8],
}

pub struct ResolveRequest<'a> {
    pub specifier: &'a [u8],
    pub importer: ModuleName<'a>,
    /// Whether an onLoad plugin gave the contents of the importer.
    pub is_importer_from_plugin: bool,
    /// The `resolveDir` that an onLoad plugin gave the importer.
    pub resolve_dir: Option<&'a [u8]>,
    pub kind: ImportKind,
    pub attributes: &'a [(Vec<u8>, Vec<u8>)],
}

pub enum Resolution {
    NotHandled,
    Module { namespace: Vec<u8>, path: Vec<u8> },
    External { specifier: Vec<u8> },
}

pub struct LoadRequest<'a> {
    pub module: ModuleName<'a>,
    pub default_loader: Loader,
    pub read_file: &'a dyn Fn() -> Option<Cow<'static, [u8]>>,
    pub attributes: &'a [(Vec<u8>, Vec<u8>)],
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum SourceOrigin {
    File,
    Plugin,
}

pub enum Loaded {
    Source {
        contents: Cow<'static, [u8]>,
        loader: Loader,
        origin: SourceOrigin,
        /// Where its imports resolve from, if an onLoad plugin named a directory.
        resolve_dir: Option<Box<[u8]>>,
    },
    Deferred,
    NotFound,
}

impl Loaded {
    pub fn from_file(file: Option<Cow<'static, [u8]>>, default_loader: Loader) -> Loaded {
        match file {
            Some(contents) => Loaded::Source {
                contents,
                loader: default_loader,
                origin: SourceOrigin::File,
                resolve_dir: None,
            },
            None => Loaded::NotFound,
        }
    }
}

pub struct DeferredLoad {
    pub namespace: Vec<u8>,
    pub path: Vec<u8>,
    pub answer: Result<Loaded, Failed>,
}

pub struct SourceFile<'a> {
    pub namespace: &'a [u8],
    pub path: &'a [u8],
    pub contents: &'a [u8],
    pub loader: Loader,
}

pub struct ComponentFile<'a> {
    pub module: ModuleName<'a>,
    /// For `import.meta.glob`.
    pub resolve_dir: Option<&'a [u8]>,
    pub contents: &'a [u8],
    pub loader: Loader,
    pub mode: ReactCompilerMode,
    pub settings: &'a TranspileSettings,
    pub is_entry_point: bool,
}

pub struct PathsOfProgram<'a> {
    pub entry_points: &'a [EntryPointPaths],
    pub folders: &'a [FolderPaths],
    pub program_files: &'a [EntryPointPaths],
}

#[derive(Copy, Clone)]
pub enum DataRefusal<'a> {
    BlankJson,
    NotParsed {
        display_path: &'a [u8],
        loader: Loader,
    },
}

impl DataRefusal<'_> {
    pub fn is_syntax_error(self) -> bool {
        match self {
            DataRefusal::BlankJson => true,
            DataRefusal::NotParsed { loader, .. } => loader == Loader::Json,
        }
    }

    pub fn message(self) -> Vec<u8> {
        match self {
            DataRefusal::BlankJson => b"JSON Parse error: Unexpected EOF".to_vec(),
            DataRefusal::NotParsed {
                display_path,
                loader,
            } => {
                let kind = loader.type_attribute().as_bytes();
                [b"\"", display_path, b"\" could not be parsed as ", kind].concat()
            }
        }
    }
}

pub struct RefusedText<'a> {
    pub path: &'a [u8],
    pub because: DataRefusal<'a>,
    pub line: i32,
    pub column: i32,
    pub offset: usize,
    pub length: usize,
}

pub trait SourceProvider: Sync {
    fn work_beside_engine(&self, _paths: &PathsOfProgram<'_>) {}

    fn fold_options<'s>(
        &self,
        arena: &'s Arena,
        atoms: &Interner<'s>,
        log: &mut Log,
    ) -> FoldOptions<'s>;

    fn define(&self) -> Option<&Define> {
        None
    }

    fn outfile(&self) -> Option<&[u8]> {
        None
    }

    fn resolve(&self, request: &ResolveRequest<'_>, log: &mut Log) -> Result<Resolution, Failed>;

    fn resolve_all(
        &self,
        requests: &[ResolveRequest<'_>],
    ) -> Vec<(Result<Resolution, Failed>, Log)> {
        let resolutions = requests.iter().map(|request| {
            let mut log = Log::init();
            (self.resolve(request, &mut log), log)
        });
        resolutions.collect()
    }

    fn find_file(&self, host: &dyn Host, search: &FileSearch<'_>) -> FoundCode {
        find_file_plainly(host, search)
    }

    /// The "paths" of the nearest `tsconfig.json` lead from the name to a file.
    fn is_named_by_tsconfig(&self, _search: &FileSearch<'_>) -> bool {
        false
    }

    fn has_resolve_plugins(&self) -> bool {
        true
    }

    fn load(&self, request: &LoadRequest<'_>, log: &mut Log) -> Result<Loaded, Failed>;

    fn has_load_plugin(&self, _module: ModuleName<'_>) -> bool {
        true
    }

    fn finish_deferred_loads(&self, log: &mut Log) -> Vec<DeferredLoad>;

    /// The loader of a `data:` URL that is written where it is loaded, or `None` if a bundle leaves it to the run time.
    fn data_url_loader(&self, _url: &[u8]) -> Option<Loader> {
        None
    }

    fn decode_data_url(&self, _url: &[u8]) -> Option<Vec<u8>> {
        None
    }

    fn loader_of_blob(&self, _type: Option<&[u8]>) -> Option<Loader> {
        None
    }

    fn write_url(&self, _text: &[u8], _base: Option<&[u8]>) -> Option<Vec<u8>> {
        None
    }

    fn asset_paths_ignore_contents(&self) -> bool {
        false
    }

    fn set_embedded_contents(&self, _file: &SourceFile<'_>, _log: &mut Log) -> Result<(), Failed> {
        Ok(())
    }

    fn keep_where_text_is_refused(&self, _refused: &RefusedText<'_>) {}

    /// `source_path`: where the file lies on the disk of the build.
    fn keep_bytes_of_data_file(&self, _source_path: &[u8]) {}

    /// A compiled file that `node:fs` finds in the executable. Told only of a program of which `keep_bytes_of_data_file` was told.
    fn keep_path_of_code_that_file_system_sees(&self, _source_path: &[u8]) {}

    /// Whether `--asset` puts files into the executable.
    fn embeds_assets(&self) -> bool {
        false
    }

    /// How many folders above the root directory the highest `--asset` lies. The executable mounts them as it mounts folders with code.
    fn highest_asset_level(&self) -> usize {
        0
    }

    /// Whether `source_path`, which `module_path` reads, is a file that `node:fs` won't find in the executable but `--asset` would embed: no `--asset` names it or a parent folder, and `keep_bytes_of_data_file` was not called for it.
    fn is_embeddable_only_by_asset(&self, _module_path: &[u8], _source_path: &[u8]) -> bool {
        false
    }

    /// Whether an `--asset` names `source_path` or a parent folder.
    fn is_in_asset(&self, _source_path: &[u8]) -> bool {
        false
    }

    /// Whether `module_path` is no file of an installed package, in an executable that its sources needn't lie beside.
    fn is_own_module_of_project(&self, _module_path: &[u8]) -> bool {
        false
    }

    /// Whether `source_path`, which `module_path` names, is a file or a folder of the program that lies on the disk of the build.
    fn is_on_disk(&self, _module_path: &[u8], _source_path: &[u8]) -> bool {
        false
    }

    /// Whether `keep_bytes_of_data_file` was called for `source_path` and `--asset` would embed it where `node:fs` finds it. Whether `node:fs` finds it without `--asset` is known only once the executable's file list is final.
    fn is_embedding_undecided(&self, _module_path: &[u8], _source_path: &[u8]) -> bool {
        false
    }

    /// Whether `keep_bytes_of_data_file` was called for a file below `folder`. As with `is_embedding_undecided`, whether `node:fs` finds the folder is known only later.
    fn holds_undecided_files(&self, _folder: &[u8]) -> bool {
        false
    }

    /// The root directory with which a path built from `import.meta` in `module_path` leads to `source_path`, if it doesn't with the one of this build.
    fn find_root_that_reaches(&self, _module_path: &[u8], _source_path: &[u8]) -> Option<Vec<u8>> {
        None
    }

    /// Whether `--asset` embeds the file or folder `source_path` and that path, as written, climbs two or more folders above the root directory while `module_path` lies at or below it. The folder of such a module is `/$bunfs/root` or lies below it, and that has one folder above it.
    fn is_asset_unreachable(&self, _module_path: &[u8], _source_path: &[u8]) -> bool {
        false
    }

    /// The first link between the innermost `--asset` around `source_path` and that file. The link itself can be an asset: that one is followed.
    fn find_symlink_in_asset(&self, _source_path: &[u8]) -> Option<Vec<u8>> {
        None
    }

    /// Returns true if `embed_file_implicitly()` has embedded `source_path`.
    fn is_embedded_implicitly(&self, _source_path: &[u8]) -> bool {
        false
    }

    /// The folder of the installed package that `module_path` is a file of.
    fn find_package_folder(&self, _module_path: &[u8]) -> Option<Vec<u8>> {
        None
    }

    /// Whether a file of an installed package hands `folder` to a search that finds a `package.json` on the disk, and another one or none in the executable.
    fn search_misses_manifest(&self, _module_path: &[u8], _folder: &[u8]) -> bool {
        false
    }

    /// Embeds `source_path`, which `module_path` reads through a path known at build time, and returns true. Only a file inside `node_modules`, the `package.json` nearest above `entry_path` and WebAssembly qualify. Everything else of the application needs `--asset`.
    fn embed_file_implicitly(
        &self,
        _entry_path: &[u8],
        _module_path: &[u8],
        _source_path: &[u8],
    ) -> bool {
        false
    }

    /// The bytes of the file at `source_path`, if it is there and holds WebAssembly.
    fn read_web_assembly(&self, _source_path: &[u8]) -> Option<Vec<u8>> {
        None
    }

    /// Embeds `source_path`, which `module_path` names, if it lies in an installed package or is WebAssembly, and may be read as a file. A `package.json` is embedded only if the build sees the read.
    fn embed_named_file(&self, _module_path: &[u8], _source_path: &[u8]) -> bool {
        false
    }

    /// The files in `folder` that `embed_file_implicitly` may embed, because it lies in an installed package. With `reaches_below` those below it too, but none for the folder of a whole package.
    fn list_files_to_embed(&self, _folder: &[u8], _reaches_below: bool) -> Vec<Vec<u8>> {
        Vec::new()
    }

    /// The native addons of the installed package in `folder` that this machine can load.
    fn list_addons_of_package(&self, _folder: &[u8]) -> Vec<Vec<u8>> {
        Vec::new()
    }

    /// The shared libraries in the folder of `addon`, a file of an installed package, that this machine can load.
    fn list_libraries_beside_addon(&self, _addon: &[u8]) -> Vec<Vec<u8>> {
        Vec::new()
    }

    /// The files in `folder` itself, if no `--asset` names it or a parent folder and one could.
    fn list_excluded_folder(&self, _folder: &[u8]) -> Option<Vec<Vec<u8>>> {
        None
    }

    /// Emits `warning` later if `node:fs` won't find `source_path` in the executable: a file, or a folder with all that it holds on the disk of the build.
    fn warn_if_not_embedded(&self, _source_path: &[u8], _warning: Msg) {}

    fn parse_data<'s>(
        &self,
        file: &SourceFile<'_>,
        arena: &'s Arena,
        atoms: &Interner<'s>,
        log: &mut Log,
    ) -> Result<DataModule<'s>, DataFailure>;

    /// `note_file_read` gets the path and the size of each other file that the value of `file` depends on.
    fn parse_data_noting_files<'s>(
        &self,
        file: &SourceFile<'_>,
        arena: &'s Arena,
        atoms: &Interner<'s>,
        log: &mut Log,
        _note_file_read: &dyn Fn(&[u8], usize),
    ) -> Result<DataModule<'s>, DataFailure> {
        self.parse_data(file, arena, atoms, log)
    }

    fn bundle_pages(&self, pages: &[&[u8]], log: &mut Log) -> Result<Vec<Vec<u8>>, Failed> {
        match pages.is_empty() {
            true => Ok(Vec::new()),
            false => Err(report_unsupported(
                log,
                b"an import of an HTML page without the bundler",
            )),
        }
    }

    fn compile_components(&self, file: &ComponentFile<'_>, observer: &mut dyn Observer) -> bool {
        compile_components_without_bundler(file, self.define(), observer)
    }

    fn expand_globs(&self, file: &ComponentFile<'_>) -> Vec<ExpandedImportMetaGlob> {
        expand_globs_without_bundler(file, self.define())
    }

    fn check_embedded_files(&self, log: &mut Log) -> Result<(), Failed>;
}

/// `bun run` makes an empty module of such a text and asks no parser (`Transpiler::parse` in bundler/transpiler.rs).
pub fn is_short_blank_text(text: &[u8]) -> bool {
    text.len() < 33 && text.iter().all(|byte| matches!(byte, b'\n' | b'\r' | b' '))
}

pub fn apply_jsx_settings(pragma: &mut jsx::Pragma, settings: &JsxSettings) {
    let members = |path: &[Vec<u8>]| -> Box<[Box<[u8]>]> {
        path.iter().map(|member| Box::from(&member[..])).collect()
    };
    pragma.runtime = match settings.runtime {
        JsxRuntime::Classic => jsx::Runtime::Classic,
        JsxRuntime::Automatic => jsx::Runtime::Automatic,
    };
    pragma.development = settings.is_development;
    if !settings.factory.is_empty() {
        pragma.factory = members(&settings.factory).into();
    }
    if !settings.fragment.is_empty() {
        pragma.fragment = members(&settings.fragment).into();
    }
    pragma.package_name = Cow::Owned(settings.import_source.clone());
    pragma.classic_import_source = pragma.package_name.clone();
    pragma.set_import_source();
}

pub fn ts_config_of(settings: &TranspileSettings) -> TSConfig {
    TSConfig {
        emit_decorator_metadata: Some(settings.emits_decorator_metadata),
        experimental_decorators: Some(settings.experimental_decorators),
        use_define_for_class_fields: settings.use_define_for_class_fields,
        ..Default::default()
    }
}

pub fn compile_components_without_bundler(
    file: &ComponentFile<'_>,
    define: Option<&Define>,
    observer: &mut dyn Observer,
) -> bool {
    observe(observer, || {
        parse_without_bundler(file, define, ImportMetaGlobMode::LeaveAsWritten)
    })
}

pub fn expand_globs_without_bundler(
    file: &ComponentFile<'_>,
    define: Option<&Define>,
) -> Vec<ExpandedImportMetaGlob> {
    let mut expanded = Vec::new();
    parse_without_bundler(
        file,
        define,
        ImportMetaGlobMode::ExpandAndRecord(&mut expanded),
    );
    expanded
}

pub fn create_parser_options(
    loader: Loader,
    settings: &TranspileSettings,
) -> ParserOptions<'static, 'static> {
    let mut pragma = jsx::Pragma::default();
    apply_jsx_settings(&mut pragma, &settings.jsx);
    let mut options = ParserOptions::init(pragma, loader);
    options.warn_about_unbundled_modules = false;
    options.tree_shaking = true;
    options.apply_ts_config(ts_config_of(settings));
    let features = &mut options.features;
    features.allow_runtime = true;
    features.trim_unused_imports = loader.is_typescript();
    features.no_macros = true;
    features.top_level_await = true;
    options
}

fn parse_without_bundler(
    file: &ComponentFile<'_>,
    define: Option<&Define>,
    import_meta_glob: ImportMetaGlobMode<'_>,
) -> bool {
    let arena = Arena::new();
    let mut store = ASTMemoryAllocator::borrowing(&arena);
    let _scope = store.enter();
    let source = Source::init_path_string(file.module.path, file.contents);
    let mut options = create_parser_options(file.loader, file.settings);
    options.bundle = true;
    options.is_entry_point = file.is_entry_point;
    options.import_meta_main_value = (!file.is_entry_point).then_some(false);
    options.import_meta_glob = import_meta_glob;
    options.resolve_dir = file.resolve_dir;
    let features = &mut options.features;
    features.react_compiler = file.mode;
    features.auto_import_jsx = true;
    features.dead_code_elimination = true;
    let default_define;
    let define = match define {
        Some(define) => define,
        None => {
            default_define = Define::with_pure_globals(/* omit_unused_global_calls */ true);
            &*default_define
        }
    };
    let log = Log::init();
    let parsed =
        Parser::init(options, &log, &source, define, &arena).and_then(|parser| parser.parse());
    parsed.is_ok() && !log.has_errors()
}

pub struct WithoutServices;

fn report_unsupported(log: &mut Log, feature: &[u8]) -> Failed {
    log_diagnostic(log, Code::UnsupportedOption, &[feature]);
    Failed
}

impl SourceProvider for WithoutServices {
    fn fold_options<'s>(
        &self,
        _arena: &'s Arena,
        _atoms: &Interner<'s>,
        _log: &mut Log,
    ) -> FoldOptions<'s> {
        FoldOptions::default()
    }

    fn resolve(&self, _request: &ResolveRequest<'_>, _log: &mut Log) -> Result<Resolution, Failed> {
        Ok(Resolution::NotHandled)
    }

    fn has_resolve_plugins(&self) -> bool {
        false
    }

    fn load(&self, request: &LoadRequest<'_>, _log: &mut Log) -> Result<Loaded, Failed> {
        let file = (request.read_file)();
        Ok(Loaded::from_file(file, request.default_loader))
    }

    fn has_load_plugin(&self, _module: ModuleName<'_>) -> bool {
        false
    }

    fn finish_deferred_loads(&self, _log: &mut Log) -> Vec<DeferredLoad> {
        Vec::new()
    }

    fn parse_data<'s>(
        &self,
        file: &SourceFile<'_>,
        arena: &'s Arena,
        atoms: &Interner<'s>,
        log: &mut Log,
    ) -> Result<DataModule<'s>, DataFailure> {
        match file.loader {
            Loader::Json | Loader::Jsonc if file.contents.iter().all(u8::is_ascii_whitespace) => {
                Ok(DataModule::Value {
                    default: &DataValue::Object(&[]),
                    exports_keys: true,
                })
            }
            Loader::Json | Loader::Jsonc => match parse_json(file.contents, arena, atoms) {
                Some(default) => Ok(DataModule::Value {
                    default,
                    exports_keys: true,
                }),
                None => {
                    let path = BStr::new(file.path);
                    log.add_error_fmt(
                        None,
                        Loc::EMPTY,
                        format_args!("\"{path}\" is not valid JSON"),
                    );
                    Err(DataFailure::InvalidText)
                }
            },
            Loader::Text => {
                #[allow(clippy::disallowed_methods)]
                let text = String::from_utf8_lossy(file.contents);
                Ok(DataModule::Value {
                    default: arena.alloc(DataValue::String(atoms.intern(text.as_bytes()))),
                    exports_keys: false,
                })
            }
            _ => {
                let name = loader_name(file.loader);
                let feature = format!("the \"{name}\" loader without the bundler");
                Err(report_unsupported(log, feature.as_bytes()).into())
            }
        }
    }

    fn check_embedded_files(&self, _log: &mut Log) -> Result<(), Failed> {
        Ok(())
    }
}
