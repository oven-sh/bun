//! Resolves an import specifier to the file that has its types: TypeScript's `moduleResolution:
//! "bundler"`, `"node16"` and `"nodenext"`.

use crate::hir::ResolutionMode;
use crate::json::Json;
use crate::module_format::ModuleFormat;
use crate::session::{Arena, Session};
use crate::util::SharedSort;
use crate::util::{AppendVec, FxHashMap, FxHashSet, ShardedMap};
use bstr::ByteSlice;
use bun_core::strings;
use bun_paths::fs::Path;
use bun_paths::path_buffer_pool;
use smallvec::{SmallVec, smallvec};
use std::borrow::Cow;
use std::cell::{Cell, RefCell};
use std::cmp::Ordering;

mod code;
mod code_host;
mod project_resolvers;

pub use self::code::*;
pub use self::code_host::*;
pub use self::project_resolvers::ProjectResolvers;

/// Runs `step` on the calling thread until it returns false, while helper threads each run `work` once.
///
/// Polls `Host::helpers_now` before every step. When it allows more helpers than are running, the extra ones start and
/// the calling thread keeps stepping. In a build with project references, this lets the threads of finished projects
/// join the remaining ones. `helpers` is the number of helpers that are already running.
pub fn run_with_current_helpers(
    host: &dyn Host,
    mut helpers: usize,
    step: &mut (dyn FnMut() -> bool + Send),
    work: &(dyn Fn() + Sync),
) {
    loop {
        let allowed = host.helpers_now().unwrap_or(0);
        if allowed <= helpers {
            if !step() {
                return;
            }
            continue;
        }
        let extra = allowed - helpers;
        let caller = std::thread::current().id();
        let pending = bun_threading::Guarded::new(Some(&mut *step));
        host.with_helpers(extra, extra + 1, &|_| {
            let is_caller = std::thread::current().id() == caller;
            let step = pending.lock().take_if(|_| is_caller);
            match step {
                Some(step) => run_with_current_helpers(host, allowed, step, work),
                None => work(),
            }
        });
        // Helpers that find nothing to do can claim every index before the calling thread gets one. Its steps aren't
        // finished then.
        if pending.lock().is_none() {
            return;
        }
        helpers = allowed;
    }
}

/// An opaque value that only its creator can read.
pub type CachedConfig = std::sync::Arc<dyn std::any::Any + Send + Sync>;
/// `Options::paths`
pub type Paths = Vec<(Vec<u8>, Vec<Vec<u8>>)>;

/// Changes whenever the contents of a file may have changed.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct FileStamp {
    pub device: u64,
    pub inode: u64,
    pub size: u64,
    pub modified: (i64, i64),
    pub changed: (i64, i64),
}

impl FileStamp {
    /// For a text that can't change while the host exists.
    pub const IMMUTABLE: FileStamp = FileStamp {
        device: 0,
        inode: 0,
        size: 0,
        modified: (0, 0),
        changed: (0, 0),
    };
}

/// How the file system compares file names.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum CaseSensitivity {
    #[default]
    Insensitive,
    Sensitive,
}

/// The file system and the parser. The bundler has its own implementation of both.
pub trait Host: Sync {
    /// Returns the file's contents. As in `bun_ast::Source`, a host that already holds them (the
    /// bundler does, for every file it has loaded) lends them without reading or copying anything.
    fn read(&self, path: &[u8]) -> Option<Cow<'static, [u8]>>;
    /// Reads a source file of the program. A file that can't be read is loaded as an empty file and
    /// returned by `take_unreadable`.
    fn read_source(&self, path: &[u8]) -> Cow<'static, [u8]> {
        self.read(path).unwrap_or_default()
    }
    /// True if a file that does not name the file at `path` sees only a part of it. A build reads the rest once a file that it reads names the file.
    fn is_seen_in_part(&self, _path: &[u8]) -> bool {
        false
    }
    /// The text of such a file with everything left blank but that part and what makes the text ask for the same files as the whole.
    fn read_part_seen_by_every_file(&self, path: &[u8]) -> Cow<'static, [u8]> {
        self.read_source(path)
    }
    /// Whether `position` in that text lies in the part.
    fn is_seen_by_every_file(&self, _path: &[u8], _position: u32) -> bool {
        true
    }
    /// When the hosts of one request read different texts at `path`, returns a number that
    /// identifies the text this host reads.
    fn origin(&self, _path: &[u8]) -> usize {
        0
    }
    /// The paths for which `read_source` has failed since the last call.
    fn take_unreadable(&self) -> Vec<Vec<u8>> {
        Vec::new()
    }
    /// `None`: the host can't tell whether `read_source` would return the same text later.
    fn file_stamp(&self, _path: &[u8]) -> Option<FileStamp> {
        None
    }
    fn is_file(&self, path: &[u8]) -> bool;
    fn is_dir(&self, path: &[u8]) -> bool;
    /// Resolves symbolic links.
    fn realpath(&self, path: &[u8]) -> Vec<u8>;
    fn list_dir(&self, path: &[u8]) -> Vec<Vec<u8>>;
    /// `GetAccessibleEntries`: the names of the files and of the directories in `path`, each sorted.
    fn entries(&self, path: &[u8]) -> (Vec<Vec<u8>>, Vec<Vec<u8>>) {
        let (mut directories, mut files): (Vec<Vec<u8>>, Vec<Vec<u8>>) = self
            .list_dir(path)
            .into_iter()
            .partition(|name| self.is_dir(&inside(path, name)));
        files.shared_sort();
        directories.shared_sort();
        (files, directories)
    }
    /// `UseCaseSensitiveFileNames`
    fn case_sensitivity(&self) -> CaseSensitivity {
        CaseSensitivity::Sensitive
    }
    /// The language of a file whose name doesn't determine it. Such a file is a source file
    /// whatever it's called. typescript-go's language server gets an open file's language from the
    /// editor (`LanguageKindToScriptKind`) and loads the file under `allowNonTsExtensions`. `None`:
    /// use `GetScriptKindFromFileName`.
    fn script_kind(&self, path: &[u8]) -> Option<ScriptKind>;
    /// `extraFileExtensions`: the extensions, each with its `.`, whose language the host knows,
    /// besides TypeScript's own. `include` matches files that have them.
    fn extra_file_extensions(&self) -> &[(Vec<u8>, ScriptKind)];
    /// The local scripts of the HTML file at `page`, which Bun serves or bundles with it. A file
    /// that imports the page refers to them.
    fn scripts_of_page(&self, page: &[u8]) -> Vec<Vec<u8>>;
    /// The result's lists are allocated in `arena`, which belongs to the calling thread.
    fn parse<'s>(
        &self,
        arena: &'s crate::session::Arena,
        path: &[u8],
        text: &[u8],
        atoms: &crate::atom::Interner<'s>,
        options: ParseOptions,
    ) -> crate::hir::File<'s>;
    /// `parse` up to the last statement that can name another file or declare something global.
    fn parse_head<'s>(
        &self,
        _arena: &'s crate::session::Arena,
        _path: &[u8],
        _text: &[u8],
        _atoms: &crate::atom::Interner<'s>,
        _options: ParseOptions,
    ) -> Option<crate::hir::File<'s>> {
        None
    }
    /// `parse` for a caller that reads the top level of the file alone: a function may have an empty body in the place of its own.
    fn parse_top_level<'s>(
        &self,
        _arena: &'s crate::session::Arena,
        _path: &[u8],
        _text: &[u8],
        _atoms: &crate::atom::Interner<'s>,
        _options: ParseOptions,
    ) -> Option<crate::hir::File<'s>> {
        None
    }
    /// `packagejson.Parse`: returns an object with exactly the fields of `Fields` that `text` has. Returns `None` on an
    /// error, after which typescript-go continues as if the file had no fields.
    /// How an `Expected[T]` is encoded: if it's `Valid`, as its `Value`. Otherwise as a value of
    /// its `ActualJSONType` that isn't a `T`. For a `map[string]string` whose JSON is an object,
    /// that's `Value` with a name repeated at the end. If it's `Null`, the field is repeated with a
    /// `null` after its other value. If it's a `map[string]string` that's neither `Valid` nor an
    /// object, the field is repeated last with its `Value`.
    /// Whatever the parser leaves in `arena`, which belongs to the calling thread, is garbage.
    fn parse_package_json(&self, arena: &crate::session::Arena, text: &[u8]) -> Option<Json>;
    /// `json.Unmarshal` into an `any`. Returns `None` unless `text` is a valid JSON object or array. If an object repeats
    /// a name, the last value counts. Whatever the parser allocates in `arena`, which belongs to the calling thread, is
    /// garbage.
    fn parse_json(&self, _arena: &crate::session::Arena, _text: &[u8]) -> Option<Json> {
        None
    }
    /// `--runExternalCode`: the processes of the content mappers. `None`: no program may run one, whatever its
    /// configuration file says. Only the command line of the person who runs the check can turn this on.
    fn content_mapper_processes(&self) -> Option<&crate::content_mapper::Processes> {
        None
    }
    /// True if the extensions of `contentMappers` are registered, as they always are in `tsc`. Without
    /// `content_mapper_processes` a mapped file is then loaded as an empty file. False for a caller that can't be
    /// given `--runExternalCode`, like `bun lint`: a `.vue` file keeps the types of `declare module "*.vue"`.
    fn registers_content_mappers(&self) -> bool {
        false
    }
    /// `ExtendedConfigCache`, for a host that reads many configuration files. Returns what
    /// `cache_extended_config` stored for the file at `path`.
    fn extended_config(&self, _path: &[u8]) -> Option<CachedConfig> {
        None
    }
    /// Only calls `parsed` if the host caches the result.
    fn cache_extended_config(&self, _path: &[u8], _parsed: &dyn Fn() -> CachedConfig) {}
    /// For a host that reads many configuration files: returns a shared list equal to `paths`, so
    /// the projects of a build that get their `paths` from the same file share one copy.
    fn shared_paths(&self, paths: std::sync::Arc<Paths>) -> std::sync::Arc<Paths> {
        paths
    }
    /// Calls `work` with every index below `count`, on any number of threads.
    fn parallel(&self, count: usize, work: &(dyn Fn(usize) + Sync));
    /// Runs `parallel`, plus `meanwhile` on the calling thread. `meanwhile` runs concurrently if
    /// `parallel` would leave the calling thread just waiting, otherwise after `work` is done. So
    /// `meanwhile` may wait for something `work` does, but `work` must not wait for `meanwhile`.
    /// Returns when both are done.
    fn parallel_while(
        &self,
        count: usize,
        work: &(dyn Fn(usize) + Sync),
        meanwhile: &mut dyn FnMut(),
    ) {
        self.parallel(count, work);
        meanwhile();
    }
    /// Runs `work`.
    fn run_regions_inline(&self, work: &mut dyn FnMut()) {
        work();
    }
    /// True if `parallel` would currently run only on the calling thread, however many threads are requested.
    fn is_single_threaded(&self) -> bool {
        false
    }
    /// Returns true if the process exits right after this host's program is checked and reported: no other program of the
    /// request is running or will run. `has_a_run` is true if the program shares a `Run` with other programs.
    fn ends_the_process(&self, _has_a_run: bool) -> bool {
        false
    }
    /// Takes ownership of a checked program's session if `ends_the_process`. Nothing refers to it anymore.
    fn drop_before_the_process_ends(&self, _session: Session) {}
    /// Returns how many other threads a `parallel` call would use if it started now. `None` unless `parallel` also runs on
    /// the calling thread and the host's share of the threads changes over time.
    fn helpers_now(&self) -> Option<usize> {
        None
    }
    /// `parallel`, on the calling thread and on at most `helpers` others.
    fn with_helpers(&self, _helpers: usize, count: usize, work: &(dyn Fn(usize) + Sync)) {
        for index in 0..count {
            work(index);
        }
    }
    /// Called once a program is loaded. Only the check of a large program calls `parse` again, so whatever the threads
    /// retain for the next file can be freed. Called outside `parallel`.
    fn loaded(&self) {}
    /// The number of threads `parallel` uses.
    fn threads(&self) -> usize {
        1
    }
    /// For a host that logs how long the steps of a build take. What it returns is called with the name of each step of
    /// a load when the step ends, on the thread that asked for it. `None`: nothing is logged.
    fn log_steps_of_load(&self) -> Option<Box<dyn FnMut(&str) + '_>> {
        None
    }
    /// The threads that only read files: `bun_threading::io_thread_pool`. `None`: `parallel`'s
    /// threads read the files they process.
    fn io_pool(&self) -> Option<&bun_threading::ThreadPool> {
        None
    }
}

/// `ModuleResolutionKind`: the values that `GetModuleResolutionKind` returns.
#[derive(Default, Copy, Clone, PartialEq, Eq, Debug)]
pub enum ModuleResolutionKind {
    /// It doesn't support `#/` in the `imports` of a `package.json` (`NodeResolutionFeaturesImportsPatternRoot`).
    Node16,
    NodeNext,
    #[default]
    Bundler,
}

impl ModuleResolutionKind {
    /// `ModuleResolutionKind.String`
    pub(crate) fn name(self) -> &'static [u8] {
        match self {
            ModuleResolutionKind::Node16 => b"Node16",
            ModuleResolutionKind::NodeNext => b"NodeNext",
            ModuleResolutionKind::Bundler => b"Bundler",
        }
    }
}

/// The values of `moduleResolution` that TypeScript 7 removed.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum RemovedModuleResolution {
    Classic,
    /// `bundler` without `exports`, `imports` and `NodeResolutionFeatures.SelfName`.
    Node10,
}

#[derive(Default, Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum ModuleKind {
    CommonJs,
    Amd,
    Umd,
    System,
    Es2015,
    Es2020,
    #[default]
    Es2022,
    EsNext,
    Node16,
    Node18,
    Node20,
    NodeNext,
    Preserve,
}

impl ModuleKind {
    /// True if each file's module format (CommonJS or ECMAScript module) is determined by its
    /// extension and its `package.json`.
    pub fn is_node(self) -> bool {
        (ModuleKind::Node16..=ModuleKind::NodeNext).contains(&self)
    }

    /// `SupportsDeferredImports`
    pub fn supports_deferred_imports(self) -> bool {
        matches!(self, ModuleKind::EsNext | ModuleKind::Preserve)
    }

    /// `SupportsSourcePhaseImports`
    pub fn supports_source_phase_imports(self) -> bool {
        use ModuleKind::*;
        matches!(self, EsNext | NodeNext | Preserve)
    }

    /// `ModuleKind.String`
    pub fn name(self) -> &'static [u8] {
        match self {
            ModuleKind::CommonJs => b"CommonJS",
            ModuleKind::Amd => b"AMD",
            ModuleKind::Umd => b"UMD",
            ModuleKind::System => b"System",
            ModuleKind::Es2015 => b"ES2015",
            ModuleKind::Es2020 => b"ES2020",
            ModuleKind::Es2022 => b"ES2022",
            ModuleKind::EsNext => b"ESNext",
            ModuleKind::Node16 => b"Node16",
            ModuleKind::Node18 => b"Node18",
            ModuleKind::Node20 => b"Node20",
            ModuleKind::NodeNext => b"NodeNext",
            ModuleKind::Preserve => b"Preserve",
        }
    }
}

bun_core::comptime_string_map! {
    /// `moduleOptionMap`, plus its former entries.
    static MODULE_KINDS: ModuleKind = {
        b"commonjs" => ModuleKind::CommonJs,
        b"amd" => ModuleKind::Amd,
        b"umd" => ModuleKind::Umd,
        b"system" => ModuleKind::System,
        b"es6" => ModuleKind::Es2015,
        b"es2015" => ModuleKind::Es2015,
        b"es2020" => ModuleKind::Es2020,
        b"es2022" => ModuleKind::Es2022,
        b"esnext" => ModuleKind::EsNext,
        b"node16" => ModuleKind::Node16,
        b"node18" => ModuleKind::Node18,
        b"node20" => ModuleKind::Node20,
        b"nodenext" => ModuleKind::NodeNext,
        b"preserve" => ModuleKind::Preserve,
    };
}

/// `core.ScriptTarget`. Ordered: a later target includes everything an earlier one has.
#[derive(Default, Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum ScriptTarget {
    /// `target` isn't specified.
    #[default]
    None,
    ES5,
    ES2015,
    ES2016,
    ES2017,
    ES2018,
    ES2019,
    ES2020,
    ES2021,
    ES2022,
    ES2023,
    ES2024,
    ES2025,
    ES2026,
    ESNext,
}

bun_core::comptime_string_map! {
    /// `targetOptionMap`, plus its former entries.
    static SCRIPT_TARGETS: ScriptTarget = {
        b"es3" => ScriptTarget::ES5,
        b"es5" => ScriptTarget::ES5,
        b"es6" => ScriptTarget::ES2015,
        b"es2015" => ScriptTarget::ES2015,
        b"es2016" => ScriptTarget::ES2016,
        b"es2017" => ScriptTarget::ES2017,
        b"es2018" => ScriptTarget::ES2018,
        b"es2019" => ScriptTarget::ES2019,
        b"es2020" => ScriptTarget::ES2020,
        b"es2021" => ScriptTarget::ES2021,
        b"es2022" => ScriptTarget::ES2022,
        b"es2023" => ScriptTarget::ES2023,
        b"es2024" => ScriptTarget::ES2024,
        b"es2025" => ScriptTarget::ES2025,
        b"es2026" => ScriptTarget::ES2026,
        b"esnext" => ScriptTarget::ESNext,
    };
}

#[derive(Default, Copy, Clone, PartialEq, Eq, Debug)]
pub enum JsxEmit {
    #[default]
    None,
    Preserve,
    ReactNative,
    React,
    ReactJsx,
    ReactJsxDev,
}

bun_core::comptime_string_map! {
    /// `jsxOptionMap`
    static JSX_EMITS: JsxEmit = {
        b"preserve" => JsxEmit::Preserve,
        b"react-native" => JsxEmit::ReactNative,
        b"react" => JsxEmit::React,
        b"react-jsx" => JsxEmit::ReactJsx,
        b"react-jsxdev" => JsxEmit::ReactJsxDev,
    };
}

/// `core.ModuleDetectionKind`: what makes a file that isn't a declaration file a module.
#[derive(Default, Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub enum ModuleDetection {
    /// An `import`, an `export` or `import.meta`; a JSX tag that imports its factory; the format
    /// implied by its file name or its package.
    #[default]
    Auto,
    /// An `import`, an `export` or `import.meta`.
    Legacy,
    /// No indicator is required.
    Force,
}

impl Options {
    /// `getParseFileRedirect`: if the file at `path` is a source of a referenced project, returns
    /// the `OutputDts` that's read instead.
    pub fn parse_file_redirect(&self, path: &[u8]) -> Option<&[u8]> {
        let output = self.referenced_source(path)?.output_dts.as_slice();
        Some(output).filter(|output| !output.is_empty())
    }

    /// `GetProjectReferenceFromSource(path) != nil`
    pub fn is_source_of_referenced_project(&self, path: &[u8]) -> bool {
        self.referenced_source(path).is_some()
    }

    /// `getContentMapperConfigForSource`: the options of the referenced project that has the file at `path` as a source,
    /// or else these.
    pub(crate) fn config_for_source(&self, path: &[u8]) -> &Options {
        self.referenced_source(path).map_or(self, |file| {
            &self.referenced_options[self.referenced_projects[&file.project] as usize]
        })
    }

    /// `isMappedProjectReferenceSource`: true if a content mapper of any referenced project that has the file called
    /// `name` as a source reads it.
    fn is_mapped_source_of_referenced_project(&self, name: &[u8]) -> bool {
        let files = self.project_files.as_ref();
        let per_project = files.and_then(|it| self.with_path(name, |path| it.sources.get(path)));
        per_project.into_iter().flatten().any(|file| {
            let project = self.referenced_projects.get(&file.project);
            project.is_some_and(|&at| {
                self.referenced_options[at as usize].is_content_mapped(&file.source)
            })
        })
    }

    /// `GetProjectReferenceFromOutputDts(path).Resolved.CompilerOptions()`
    pub fn project_reference_from_output_dts(&self, path: &[u8]) -> Option<&Options> {
        let project = self.referenced_projects[&self.referenced_output_dts(path)?.project];
        Some(&self.referenced_options[project as usize])
    }

    /// `sourceToProjectReference`, for the file with this name.
    fn referenced_source(&self, name: &[u8]) -> Option<&ProjectFile> {
        let files = self.project_files.as_ref()?;
        self.with_path(name, |path| self.last_referenced(files.sources.get(path)?))
    }

    /// `outputDtsToProjectReference`, for the file with this name.
    pub(crate) fn referenced_output_dts(&self, name: &[u8]) -> Option<&ProjectFile> {
        let files = self.project_files.as_ref()?;
        self.with_path(name, |path| {
            let sources = files.outputs.get(path)?.iter();
            // `outputDtsToProjectReference` stores the same `SourceOutputAndProjectReference` values as
            // `sourceToProjectReference`, so the entry is looked up through its source.
            let sources = sources.filter_map(|source| {
                let file = self.last_referenced(files.sources.get(source)?)?;
                (to_path(&file.output_dts, self.case_sensitivity) == path).then_some(file)
            });
            sources.max_by_key(|file| self.referenced_projects[&file.project])
        })
    }

    /// `maps.Copy`: when several referenced projects have the file, the last one's entry wins.
    fn last_referenced<'a>(&self, candidates: &'a [ProjectFile]) -> Option<&'a ProjectFile> {
        let referenced = candidates.iter().filter_map(|file| {
            let project = self.referenced_projects.get(&file.project)?;
            Some((project, file))
        });
        referenced.max_by_key(|it| it.0).map(|it| it.1)
    }

    /// Calls `find` with the `tspath.Path` of the file called `name`.
    fn with_path<T>(&self, name: &[u8], find: impl FnOnce(&[u8]) -> Option<T>) -> Option<T> {
        if self.case_sensitivity == CaseSensitivity::Sensitive {
            return find(name);
        }
        find(&to_path_in(
            name,
            CaseSensitivity::Insensitive,
            &mut path_buffer_pool::get()[..],
        ))
    }
}

/// A file of one project in a build.
#[derive(Debug)]
pub struct ProjectFile {
    /// The project's index in the build order.
    pub project: u32,
    /// `Source`
    pub source: Vec<u8>,
    /// `OutputDts`. Empty if no declaration file is emitted for the file.
    pub output_dts: Vec<u8>,
}

/// The files of every project in a build that another project references. All programs share it,
/// because building a separate list of referenced files for each program would repeat the work.
#[derive(Default, Debug)]
pub struct ProjectFiles {
    /// By `tspath.Path`.
    pub sources: FxHashMap<Vec<u8>, Vec<ProjectFile>>,
    /// By the `tspath.Path` of `OutputDts`: the keys of `sources`.
    pub outputs: FxHashMap<Vec<u8>, Vec<Vec<u8>>>,
}

impl ProjectFiles {
    /// What `ParseInputOutputNames` does for each file.
    pub fn add(&mut self, file: ProjectFile, case_sensitivity: CaseSensitivity) {
        let path = to_path(&file.source, case_sensitivity).into_owned();
        if !file.output_dts.is_empty() {
            let output_path = to_path(&file.output_dts, case_sensitivity).into_owned();
            let sources = self.outputs.entry(output_path).or_default();
            sources.push(path.clone());
        }
        self.sources.entry(path).or_default().push(file);
    }
}

/// `core.ScriptKind`, of source code.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum ScriptKind {
    Js,
    Jsx,
    Ts,
    Tsx,
}

impl ScriptKind {
    pub fn is_javascript(self) -> bool {
        matches!(self, ScriptKind::Js | ScriptKind::Jsx)
    }

    /// `GetScriptKindFromFileName`
    pub fn from_file_name(path: &[u8]) -> Option<ScriptKind> {
        let lower = u8::to_ascii_lowercase;
        match path {
            [.., b'.', a, b] => match [lower(a), lower(b)] {
                [b'j', b's'] => Some(ScriptKind::Js),
                [b't', b's'] => Some(ScriptKind::Ts),
                _ => None,
            },
            [.., b'.', a, b, c] => match [lower(a), lower(b), lower(c)] {
                [b'c' | b'm', b'j', b's'] => Some(ScriptKind::Js),
                [b'j', b's', b'x'] => Some(ScriptKind::Jsx),
                [b'c' | b'm', b't', b's'] => Some(ScriptKind::Ts),
                [b't', b's', b'x'] => Some(ScriptKind::Tsx),
                _ => None,
            },
            _ => None,
        }
    }

    /// True if this isn't the language that the name `path` implies. JavaScript can contain JSX
    /// whatever the file is called (`GetLanguageVariant`).
    pub fn differs_from_name(self, path: &[u8]) -> bool {
        ScriptKind::from_file_name(path).is_none_or(|by_name| {
            by_name != self && !(by_name.is_javascript() && self.is_javascript())
        })
    }
}

/// The per-file parser settings of `bun_sema_parser::summarize_as`.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub struct SummaryOptions {
    pub dialect: Dialect,
    /// The language, if it differs from what the file name implies.
    pub script_kind: Option<ScriptKind>,
    pub experimental_decorators: bool,
    pub every_file_is_a_module: bool,
}

/// What the parser does with JSDoc comments.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub enum JsDocComments {
    Read,
    #[default]
    Ignored,
}

/// The parser that a [`Dialect`] follows in JavaScript and in TypeScript.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub enum ParserFamily {
    #[default]
    Tsc,
    /// ESLint's parsers and `flow-parser`.
    Estree,
    /// Accepts what only Babel accepts, with the plugins that Prettier enables.
    Babel,
    /// Accepts what oxc accepts and ESLint's parsers don't:
    /// `import source x from "a"`, `import.source("a")`, a `\u` escape in a JSX name, and (in
    /// TypeScript too) something between the `<` and the `/` of a closing tag. A file that fails to
    /// parse as a module is parsed as a script if nothing in it makes it a module. There `await` is
    /// a name, and `<!--` and `-->` start comments, even in TypeScript. An expression in a type,
    /// like a computed key, is in the await and yield context of the code around the type.
    Oxc {
        /// The parser reports whether a name may be declared twice in a scope (`rare::MAY_REDECLARE`). For a
        /// caller that would otherwise build the file's scopes just for that.
        tracks_names: bool,
    },
}

/// Which parser's behavior to follow where parsers disagree about the syntax. The default is
/// `tsc`'s, for a file of a program.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub struct Dialect {
    pub family: ParserFamily,
    /// Parses JavaScript per ECMAScript, with Annex B and JSX, the way acorn and Babel do, where TypeScript's parser
    /// rejects valid code or parses it differently. Doesn't affect TypeScript files.
    pub ecmascript: bool,
    /// The file is a script. With `ecmascript`, a JavaScript file is one no matter what's in it.
    /// Otherwise a file is one unless it has module syntax, whatever its extension.
    pub script: bool,
    /// JavaScript can have Flow's types and declarations, parsed the way `flow-parser` does.
    pub flow: bool,
    /// Nothing outside the file says whether it's a module or a script, so its syntax decides. It's read as a module. If that
    /// fails or the text has a `<!--`, and the file has no `import`, `export` or `import.meta`, it's read again as a script,
    /// where `await` is a name and `<!--` starts a comment. Not with `script` or for oxc.
    pub module_or_script: bool,
}

impl Dialect {
    /// Follows TypeScript 5's parser, which typescript-estree runs on, where the native one differs.
    /// The syntax that TypeScript 7.1 added is still accepted in a TypeScript file.
    #[inline(always)]
    pub fn is_typescript_5(self) -> bool {
        !matches!(self.family, ParserFamily::Tsc)
    }

    #[inline(always)]
    pub fn is_babel(self) -> bool {
        matches!(self.family, ParserFamily::Babel)
    }

    #[inline(always)]
    pub fn is_oxc(self) -> bool {
        matches!(self.family, ParserFamily::Oxc { .. })
    }

    /// `@typescript-eslint/parser`, and Prettier's `typescript`.
    pub const fn typescript_estree(script: bool) -> Dialect {
        Dialect {
            family: ParserFamily::Estree,
            ecmascript: false,
            script,
            flow: false,
            module_or_script: false,
        }
    }

    /// ESLint's default parser. A TypeScript file is parsed as by `typescript_estree`.
    pub const fn espree(script: bool) -> Dialect {
        Dialect {
            ecmascript: true,
            ..Dialect::typescript_estree(script)
        }
    }

    /// Prettier's `babel` and `babel-ts`.
    pub const fn babel(script: bool) -> Dialect {
        Dialect {
            family: ParserFamily::Babel,
            ..Dialect::espree(script)
        }
    }

    /// Prettier's `babel-flow`.
    pub const fn flow(script: bool) -> Dialect {
        Dialect {
            flow: true,
            ..Dialect::babel(script)
        }
    }

    /// Prettier's `flow`: `flow-parser` itself.
    pub const fn flow_parser(script: bool) -> Dialect {
        Dialect {
            family: ParserFamily::Estree,
            ..Dialect::flow(script)
        }
    }
}

/// `resolveImportsAndModuleAugmentations`: true if a file with this name imports the JSX runtime, which is
/// `isJavaScriptFile || file.ScriptKind == core.ScriptKindTSX`.
pub fn imports_jsx_runtime(path: &[u8]) -> bool {
    matches!(
        ScriptKind::from_file_name(path),
        Some(ScriptKind::Tsx | ScriptKind::Jsx | ScriptKind::Js)
    )
}

/// True if the file's LANGUAGE is JavaScript: `is_javascript`, unless the host overrides what the
/// name implies. Code that goes by the file's NAME calls `is_javascript` instead: which files
/// `include` matches, and which files are tried for `./a.js`.
pub fn is_javascript_file(host: &dyn Host, path: &[u8]) -> bool {
    let by_name = || is_javascript(path);
    (host.script_kind(path)).map_or_else(by_name, ScriptKind::is_javascript)
}

/// Everything that parsing and binding a file read from the program's options. Two programs with
/// equal `ParseOptions` get the same HIR and the same side tables for a file. It's only built in
/// [`Options::for_parsing`], and the parser and the binder never see the options themselves.
#[derive(Default, Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub struct ParseOptions {
    pub experimental_decorators: bool,
    pub module_detection: ModuleDetection,
    /// What the project says.
    pub written_module_detection: ModuleDetection,
    /// `jsx` is `react-jsx` or `react-jsxdev`: a JSX tag imports its factory.
    pub jsx_imports_its_factory: bool,
    /// The source text of TypeScript's own libraries is only needed when they're checked. With
    /// `libReplacement` a library can be any file.
    pub keeps_library_text: bool,
    /// `Options::keeps_comments`
    pub keeps_comments: bool,
    /// Text that is not UTF-8 is read as `bun run` reads it, not as TypeScript does. A build sets it for a file that it reads for
    /// its types alone, so that this file and a compiled one agree on what a string literal says.
    pub reads_as_bun_run: bool,
    pub bind: crate::bind::BindOptions,
}

/// The files that the check of a program visits. TypeScript's tests with `@checkOrder` have another baseline for each.
#[cfg(feature = "baselines")]
#[derive(Default, Clone, Debug)]
pub enum Visits {
    /// Every file, in the order of the program.
    #[default]
    EveryFile,
    /// `reverse`: every file, the last one of the program first.
    LastFileFirst,
    /// `isolated`: only the file with this name.
    Only(Vec<u8>),
    /// `typesfirst`, `editorfirst`: every file, after the questions that this function asks. It's a pointer so that only a
    /// build with the runner links them.
    AfterQuestions(fn(&mut crate::check::Checker<'_, '_>)),
    /// `isolated`, for the types and the symbols: no file is checked. Those with these names are visited first, in this order.
    WithoutCheck(Vec<Vec<u8>>),
}

#[derive(Default, Clone, Debug)]
pub struct Options {
    /// `bun test --aot` and `bun check`, which go by what `bun test` allows and not by what `bun build` refuses.
    pub allows_es_module_mark: bool,
    /// `CodeOptions::builds_executable`
    pub builds_executable: bool,
    /// The directory of `tsconfig.json`. Absolute, no trailing slash.
    pub base_dir: Vec<u8>,
    /// `compilerOptions.paths`: a pattern with at most one `*`, and the substitutions to try for
    /// it. There can be thousands, and a build copies the options of each project.
    pub paths: std::sync::Arc<Paths>,
    /// `PathsBasePath`: the directory of the configuration file that specifies `paths`, which they
    /// are relative to.
    pub paths_base_dir: Vec<u8>,
    /// `skipLibCheck`: declaration files aren't checked. `skipDefaultLibCheck`: TypeScript's own aren't.
    pub skip_lib_check: bool,
    pub skip_default_lib_check: bool,
    /// `noCheck`: only syntax errors are reported.
    pub no_check: bool,
    /// The project writes `noCheck`. A build reads types, so `no_check` stays off for it, and it looks for no type errors.
    pub keeps_type_errors_to_itself: bool,
    /// Keeps `hir::FileIn::comments`, which the checker doesn't read. Not a TypeScript option. For
    /// a caller that reads the program's files afterwards.
    pub keeps_comments: bool,
    /// `GetSuggestionDiagnostics` are reported as well. Not a TypeScript option: its tests use
    /// `@captureSuggestions`.
    pub captures_suggestions: bool,
    /// `Emit` comes before the check: every file is transformed, the last one first, and then they are
    /// checked. Not a TypeScript option: its tests read types and symbols from such a program.
    pub emits_first: bool,
    /// Not a TypeScript option: its tests check the files of a program in several orders.
    #[cfg(feature = "baselines")]
    pub visits: Visits,
    /// `GetCurrentDirectory`
    pub current_directory: Vec<u8>,
    /// The directory that holds `lib.*.d.ts`.
    pub lib_dir: Vec<u8>,
    /// The `N` of each `lib.N.d.ts` to start from: the entries of `compilerOptions.lib`, or the
    /// default for the target.
    pub libs: Vec<Vec<u8>>,
    /// `noLib`: no libraries are loaded, and `/// <reference lib>` is ignored.
    pub no_lib: bool,
    /// `libReplacement`: `lib.dom.d.ts` is replaced by the package `@typescript/lib-dom`, if it
    /// exists.
    pub lib_replacement: bool,
    /// `traceResolution`
    pub trace_resolution: bool,
    /// `compilerOptions.types`.
    pub types: Option<Vec<Vec<u8>>>,
    /// `typeRoots`, as absolute paths.
    pub type_roots: Option<Vec<Vec<u8>>>,
    /// `noResolve`: `/// <reference path>` and `/// <reference types>` are ignored, and imports add
    /// no files to the program.
    pub no_resolve: bool,
    /// The imports of a file that isn't a declaration file only add packages' declaration files to
    /// the program. For a caller that only wants the program's globals.
    pub imports_of_sources_add_no_file: bool,
    /// `customConditions`: conditions that match in the `exports` and `imports` of a
    /// `package.json`, in addition to the default ones.
    pub custom_conditions: Vec<Vec<u8>>,
    /// `GetResolvePackageJsonExports`. The resolver uses `has_exports_feature`.
    pub resolve_package_json_exports: bool,
    /// `GetResolvePackageJsonImports`. The resolver uses `has_imports_feature`.
    pub resolve_package_json_imports: bool,
    /// `rootDirs`, as absolute paths: directories that are treated as one directory when a relative
    /// specifier is resolved.
    pub root_dirs: Vec<Vec<u8>>,
    /// `moduleSuffixes`: suffixes inserted before the extension of a candidate file name, in the
    /// order they are tried.
    pub module_suffixes: Vec<Vec<u8>>,
    /// `preserveSymlinks`: a file of a package keeps the path it was found at instead of its real
    /// path.
    pub preserve_symlinks: bool,
    pub no_unchecked_indexed_access: bool,
    pub no_property_access_from_index_signature: bool,
    /// Built-in iterators of arrays, maps and the like have the return type `undefined`, not `any`.
    pub strict_builtin_iterator_return: bool,
    pub exact_optional_property_types: bool,
    /// Selects the decorator syntax the parser expects. `accessor` fields belong to the standard
    /// decorators.
    pub experimental_decorators: bool,
    /// The `strict` family: each option has its own value if specified, otherwise the value of
    /// `strict`, which defaults to true.
    pub strict_null_checks: bool,
    pub no_implicit_any: bool,
    /// `NoImplicitAny.DefaultIfUnknown(Strict).IsTrue()`: doesn't apply `strict`'s default.
    pub specifies_no_implicit_any: bool,
    pub strict_function_types: bool,
    pub strict_bind_call_apply: bool,
    pub use_unknown_in_catch_variables: bool,
    pub strict_property_initialization: bool,
    pub no_implicit_this: bool,
    pub allow_unreachable_code: Option<bool>,
    pub allow_unused_labels: Option<bool>,
    pub no_implicit_returns: bool,
    pub no_implicit_override: bool,
    pub no_fallthrough_cases_in_switch: bool,
    pub no_unused_locals: bool,
    pub no_unused_parameters: bool,
    pub resolve_json_module: bool,
    pub no_unchecked_side_effect_imports: bool,
    /// `deduplicatePackages: false`: two installed copies of a package are distinct packages.
    pub retains_duplicate_packages: bool,
    /// `forceConsistentCasingInFileNames`
    pub force_consistent_casing_in_file_names: Option<bool>,
    /// `lib` is specified, so `libs` are its entries.
    pub specifies_lib: bool,
    pub allow_js: bool,
    /// `maxNodeModuleJsDepth`: with `allowJs`, JavaScript is loaded up to this many imports deep into packages.
    pub max_node_module_js_depth: u32,
    /// `checkJs`. Unspecified is a third state: see `Checker::is_plain_js`.
    pub check_js: Option<bool>,
    /// The error codes of the configuration diagnostics, in order, deduplicated.
    pub errors: Vec<u32>,
    /// The same diagnostics with their full details.
    pub problems: Vec<crate::verify::Problem>,
    /// `ConfigFilePath != ""`
    pub has_config_file: bool,
    /// `suppressOutputPathCheck`: skips the check that an output file would overwrite an input
    /// file. Only tests set it.
    pub suppress_output_path_check: bool,
    /// `outDir`, `rootDir`, `declarationDir`, as absolute paths. Empty if unspecified.
    pub out_dir: Vec<u8>,
    pub root_dir: Vec<u8>,
    pub declaration_dir: Vec<u8>,
    /// For each referenced project that emits into a separate directory: its declaration output
    /// directory and its `rootDir`.
    pub referenced_outputs: Vec<(Vec<u8>, Vec<u8>)>,
    /// `tsc -b` reads the declaration file of a referenced project in place of the source (`getParseFileRedirect`).
    pub project_files: Option<std::sync::Arc<ProjectFiles>>,
    /// Maps the `ProjectFile::project` of each directly or indirectly referenced project to its
    /// index in `referenced_options`.
    pub referenced_projects: FxHashMap<u32, u32>,
    /// `UseCaseSensitiveFileNames` of the host that the project was read from.
    pub case_sensitivity: CaseSensitivity,
    /// The options of the referenced projects.
    pub referenced_options: Vec<Options>,
    /// A later project of a `tsc -b` run reads this one's declaration files, so they're returned in
    /// `Report::declaration_files`.
    pub writes_declaration_files: bool,
    /// `ConfigFilePath`. Empty if there is none.
    pub config_path: Vec<u8>,
    /// How many of the root files, counted from the first, belong to the project. The rest were added by name. Those,
    /// and the files only they bring in, aren't the project's sources: nothing is emitted for them, so `rootDir` and
    /// `composite` don't apply to them. `None`: all of them belong to it.
    pub own_roots: Option<usize>,
    /// Whoever checks a leaf calls `Files::parse_leaf` first, if it `awaits_parse`.
    pub parses_leaves_when_checked: bool,
    /// A root file, a script, whose global declarations and ambient modules count only where no other file declares the name.
    pub declarations_of_last_resort: Vec<u8>,
    /// See `Files::is_earlier_output`.
    pub build_files: crate::program::BuildFiles,
    /// Where `/// <reference types>` and an entry of `types` are looked up that are found nowhere else. It is none of `typeRoots`.
    pub type_root_of_last_resort: Option<Vec<u8>>,
    /// The project has Bun's types installed and its `types` don't name them, so `tsc` doesn't read them. A build does.
    pub names_bun_types_by_itself: bool,
    /// The file that "aot" names counts only where the package has no TypeScript or declaration file without it.
    pub takes_aot_sources_last: bool,
    /// The declarations of one symbol in several files are considered in the order in which the directories list the files, whichever file refers to which.
    pub orders_files_as_listed: bool,
    /// `validatedFilesSpecBeforeSubstitution`, each paired with the corresponding entry of
    /// `validatedFilesSpec` as an absolute path.
    pub file_specs: Vec<(Vec<u8>, Vec<u8>)>,
    /// `validatedIncludeSpecsBeforeSubstitution`, each paired with the corresponding entry of
    /// `validatedIncludeSpecs`.
    pub include_specs: Vec<(Vec<u8>, Vec<u8>)>,
    /// `isDefaultIncludeSpec`
    pub is_default_include_spec: bool,
    /// `noEmit`, `emitDeclarationOnly`, `composite`
    pub no_emit: bool,
    pub emit_declaration_only: bool,
    pub composite: bool,
    /// `sourceMap` without `inlineSourceMap`, and `GetAreDeclarationMapsEnabled`.
    pub writes_source_maps: bool,
    pub writes_declaration_maps: bool,
    /// `sourceRoot` or `mapRoot` is specified.
    pub specifies_source_or_map_root: bool,
    /// The specified `target`. `None` if unspecified.
    pub target: ScriptTarget,
    /// The effective `module`, specified or defaulted.
    pub module: ModuleKind,
    /// The effective `moduleResolution`, specified or defaulted.
    pub module_resolution: ModuleResolutionKind,
    /// What an `import` names is found as `bun run` finds it, which adds an extension and takes the index file of a directory under every `moduleResolution`.
    pub imports_need_no_extension: bool,
    /// `ModuleResolution` is `GetModuleResolutionKind()`: it is specified, and still supported.
    pub specifies_module_resolution: bool,
    /// `baseUrl`, only with `INSTALLED_VERSION` below 7. A non-relative name is looked up there
    /// first, and `paths` are relative to it. Empty if unspecified.
    pub base_url: Vec<u8>,
    /// Only with `INSTALLED_VERSION` below 7.
    pub removed_module_resolution: Option<RemovedModuleResolution>,
    /// `allowSyntheticDefaultImports` is off, only with `INSTALLED_VERSION` below 7.
    pub forbids_synthetic_default_imports: bool,
    /// `GetEmitModuleDetectionKind`: the effective `moduleDetection`, specified or defaulted.
    pub module_detection: ModuleDetection,
    /// `FileNames`: the root files.
    pub files: Vec<Vec<u8>>,
    pub jsx_import_source: Vec<u8>,
    /// The module that every source file imports implicitly: `react/jsx-runtime`. Empty if there is
    /// none.
    pub jsx_runtime: Vec<u8>,
    pub jsx: JsxEmit,
    /// `useDefineForClassFields`, as specified or as implied by the target.
    pub use_define_for_class_fields: bool,
    /// Class fields are emitted as in the source: the target supports them and no option overrides
    /// that.
    pub emit_standard_class_fields: bool,
    /// The two options above as `tsc` has them. A build leaves class fields where they are written whatever the target, so it
    /// turns both on. What `tsc` only reports of a field that is defined goes by these.
    pub reports_define_for_class_fields: bool,
    pub reports_standard_class_fields: bool,
    /// `GetIsolatedModules`: `isolatedModules`, or `verbatimModuleSyntax`.
    pub isolated_modules: bool,
    /// `isolatedModules` itself.
    pub isolated_modules_reported: bool,
    /// `preserveConstEnums` itself. `ShouldPreserveConstEnums` is this or `isolated_modules`.
    pub preserve_const_enums: bool,
    /// `verbatimModuleSyntax`
    pub verbatim_module_syntax: bool,
    /// `GetAllowImportingTsExtensions`: `allowImportingTsExtensions`, or `rewriteRelativeImportExtensions`.
    pub allow_importing_ts_extensions: bool,
    /// `rewriteRelativeImportExtensions`
    pub rewrite_relative_import_extensions: bool,
    /// `disableDynamicImportExtensionRewriting`: a specifier that's computed when the program runs isn't rewritten.
    pub disable_dynamic_import_extension_rewriting: bool,
    /// `allowUmdGlobalAccess`
    pub allow_umd_global_access: bool,
    /// `erasableSyntaxOnly`
    pub erasable_syntax_only: bool,
    /// `isolatedDeclarations`, only when declaration files are emitted (`GetEmitDeclarations`): its
    /// errors are reported by declaration emit.
    pub isolated_declarations: bool,
    /// `GetEmitDeclarations`: `declaration`, or `composite`.
    pub emits_declarations: bool,
    /// `noEmitOnError`
    pub no_emit_on_error: bool,
    /// `removeComments`
    pub remove_comments: bool,
    /// `IsIncremental`: `incremental`, or `composite`.
    pub is_incremental: bool,
    /// `Build`: the program belongs to a `tsc -b` run. Set for a project with `references` and for every project it references.
    pub is_build: bool,
    /// Set for a referenced project that's checked but not built. Errors about emitting it aren't reported, as under
    /// `noEmit`. Unlike under `noEmit`, other projects read its declaration files.
    pub is_only_checked: bool,
    /// `GetBuildInfoFileName`, set together with `is_build`. Any other program has `noEmit`, so nothing reads it.
    pub build_info_file_name: Vec<u8>,
    /// `noErrorTruncation`
    pub no_error_truncation: bool,
    /// `singleThreaded` or `checkers: 1`. tsc loses some errors then that it reports if another checker has their file.
    pub has_one_checker: bool,
    /// `emitDecoratorMetadata`
    pub emit_decorator_metadata: bool,
    /// `stripInternal`
    pub strips_internal_declarations: bool,
    /// `importHelpers`
    pub import_helpers: bool,
    /// `allowArbitraryExtensions`
    pub allow_arbitrary_extensions: bool,
    /// `jsxFactory`, `jsxFragmentFactory`, `reactNamespace`, as specified. Empty if unspecified.
    pub jsx_factory: Vec<u8>,
    pub jsx_fragment_factory: Vec<u8>,
    pub react_namespace: Vec<u8>,
    /// `ParsedOptions.ContentMappers`: the entries of `contentMappers` that are in use. Empty unless
    /// `Host::registers_content_mappers`.
    pub content_mappers: Vec<crate::content_mapper::Mapper>,
    /// `ContentMapperExtensionRewrites`
    pub content_mapper_extension_rewrites: Vec<crate::content_mapper::ExtensionRewrite>,
    /// `ContentMapperFileMatcher`: which of `content_mappers` reads a file.
    pub content_mapper_file_matcher: crate::content_mapper::FileMatcher,
    /// The compiler options as content mappers get them. `None` without content mappers.
    pub compiler_options_for_content_mappers: Option<Json>,
}

impl Options {
    pub fn for_parsing(&self) -> ParseOptions {
        // `GetEmitScriptTarget`: an unspecified target means the latest.
        let is_before =
            |target: ScriptTarget| self.target != ScriptTarget::None && self.target < target;
        ParseOptions {
            experimental_decorators: self.experimental_decorators,
            module_detection: self.module_detection,
            written_module_detection: self.module_detection,
            jsx_imports_its_factory: matches!(self.jsx, JsxEmit::ReactJsx | JsxEmit::ReactJsxDev),
            keeps_library_text: self.lib_replacement
                || !(self.skip_lib_check || self.skip_default_lib_check),
            keeps_comments: self.keeps_comments,
            reads_as_bun_run: false,
            bind: crate::bind::BindOptions {
                emit_standard_class_fields: self.emit_standard_class_fields,
                before_es2020: is_before(ScriptTarget::ES2020),
                before_es2017: is_before(ScriptTarget::ES2017),
                runtime: None,
            },
        }
    }

    /// True if `compilerOptions.lib` includes `dom`.
    pub fn has_dom_lib(&self) -> bool {
        self.libs.iter().any(|l| l == b"dom")
    }

    /// `GetEffectiveTypeRoots`: `typeRoots`, or else the `node_modules/@types` of the project
    /// directory and of each of its ancestor directories.
    pub fn effective_type_roots(&self) -> Vec<Vec<u8>> {
        if let Some(roots) = &self.type_roots {
            return roots.clone();
        }
        ancestors(&self.base_dir)
            .map(|dir| join(dir, b"node_modules/@types"))
            .collect()
    }

    /// The effective `moduleResolution` is `node16` or `nodenext`.
    #[inline]
    pub fn resolves_like_node(&self) -> bool {
        self.module_resolution != ModuleResolutionKind::Bundler
    }

    /// `NodeResolutionFeaturesExports` in `newResolutionState`: the `exports` of a `package.json`
    /// are honored. Only bundler resolution consults the option (`getNodeResolutionFeatures`).
    fn has_exports_feature(&self) -> bool {
        self.resolves_like_node() || self.resolve_package_json_exports
    }

    /// `NodeResolutionFeaturesImports`, likewise.
    fn has_imports_feature(&self) -> bool {
        self.resolves_like_node() || self.resolve_package_json_imports
    }

    /// `importSyntaxAffectsModuleResolution`
    pub fn import_syntax_affects_module_resolution(&self) -> bool {
        self.resolves_like_node()
            || self.resolve_package_json_exports
            || self.resolve_package_json_imports
    }

    /// `getModeForUsageLocation` for a plain `import` in a file whose emit format is
    /// `implied_format`.
    pub fn default_mode(&self, implied_format: ResolutionMode) -> ResolutionMode {
        if self.import_syntax_affects_module_resolution() {
            self.emit_syntax_for_import(implied_format)
        } else {
            ResolutionMode::None
        }
    }

    /// `getModeForUsageLocation` for the argument of `import()`, in a file whose plain `import`s
    /// have `default_mode`.
    pub fn import_call_mode(&self, default_mode: ResolutionMode) -> ResolutionMode {
        if self.import_syntax_affects_module_resolution() {
            self.emit_syntax_for_import_call(default_mode)
        } else {
            ResolutionMode::None
        }
    }

    /// `getEmitSyntaxForUsageLocationWorker` for a plain `import` in a file whose emit format is
    /// `implied_format`: if the file name and its package don't determine the format, `module`
    /// does.
    pub fn emit_syntax_for_import(&self, implied_format: ResolutionMode) -> ResolutionMode {
        match implied_format {
            ResolutionMode::None => match self.module {
                ModuleKind::CommonJs => ResolutionMode::Require,
                ModuleKind::Es2015
                | ModuleKind::Es2020
                | ModuleKind::Es2022
                | ModuleKind::EsNext
                | ModuleKind::Preserve => ResolutionMode::Import,
                _ => ResolutionMode::None,
            },
            known => known,
        }
    }

    /// `emit_syntax_for_import` for the argument of `import()`, in a file whose plain `import`s are
    /// emitted as `import_syntax`. `ShouldTransformImportCall`: the call is preserved unless the file
    /// is emitted in a module format older than ECMAScript modules.
    pub fn emit_syntax_for_import_call(&self, import_syntax: ResolutionMode) -> ResolutionMode {
        if self.module.is_node()
            || self.module == ModuleKind::Preserve
            || import_syntax == ResolutionMode::Import
        {
            ResolutionMode::Import
        } else {
            ResolutionMode::Require
        }
    }
}

/// A key in `compilerOptions` that no configuration file can contain. Its value is the version of the TypeScript
/// installed for the project, as the number `major.minor`. Below 6, unspecified options get TypeScript 5's defaults.
/// Below 7, what 7 removed still works: `baseUrl`, `node10` and `classic`, `amd` and the like, and turning interop off.
/// Below 7.1, the default `target` is es2025. For a tool that replaces one that runs on the project's own compiler.
pub const INSTALLED_VERSION: &[u8] = b"(the version of the TypeScript that is installed)";

impl Options {
    /// Builds the options from `compiler`, the `compilerOptions` of a configuration file in
    /// `base_dir`.
    pub fn from_compiler_options(base_dir: &[u8], compiler: &Json) -> Options {
        let mut options = Options {
            base_dir: base_dir.to_vec(),
            ..Default::default()
        };
        let specified = |name: &[u8]| compiler.get(name).and_then(Json::as_bool);
        let flag = |name: &[u8]| specified(name).unwrap_or(false);
        let word = |name: &[u8]| compiler.get(name).and_then(Json::as_str);
        let lower = |name: &[u8]| word(name).map(<[u8]>::to_ascii_lowercase);
        let text = |name: &[u8]| word(name).unwrap_or_default().to_vec();
        let list = |name: &[u8]| -> Option<Vec<&[u8]>> {
            let items = compiler.get(name)?.as_array()?;
            Some(items.iter().filter_map(Json::as_str).collect())
        };
        let words = |name: &[u8]| Some(list(name)?.into_iter().map(<[u8]>::to_vec).collect());
        let directories =
            |name: &[u8]| Some(list(name)?.into_iter().map(|d| join(base_dir, d)).collect());
        let directory = |name: &[u8]| match word(name) {
            None | Some(b"") => Vec::new(),
            Some(specified) => join(base_dir, specified),
        };
        let installed = match compiler.get(INSTALLED_VERSION) {
            Some(Json::Number(version)) => *version,
            _ => f64::INFINITY,
        };
        let (before_6, before_7) = (installed < 6.0, installed < 7.0);
        // `getEmitScriptTarget` of that TypeScript
        let target = lower(b"target").or_else(|| {
            (installed < 7.1).then(|| match lower(b"module").as_deref() {
                _ if !before_6 => b"es2025".to_vec(),
                Some(b"node16" | b"node18") => b"es2022".to_vec(),
                Some(b"node20") => b"es2023".to_vec(),
                Some(b"nodenext") => b"esnext".to_vec(),
                _ => b"es5".to_vec(),
            })
        });
        if before_7 {
            options.base_url = directory(b"baseUrl");
        }
        // `getPathsBasePath`
        options.paths_base_dir = match options.base_url.is_empty() {
            true => word(b"pathsBasePath").unwrap_or(base_dir).to_vec(),
            false => options.base_url.clone(),
        };
        if let Some(paths) = compiler.get(b"paths").and_then(Json::as_object) {
            let paths = paths.iter().map(|(pattern, targets)| {
                let targets = targets.as_array().unwrap_or(&[]).iter();
                let targets = targets.filter_map(|t| t.as_str().map(<[u8]>::to_vec));
                (pattern.clone(), targets.collect())
            });
            options.paths = std::sync::Arc::new(paths.collect());
        }
        options.no_lib = flag(b"noLib");
        options.specifies_lib = list(b"lib").is_some();
        options.libs = match (list(b"lib"), target.as_deref()) {
            _ if options.no_lib => Vec::new(),
            (Some(libs), _) => libs.into_iter().map(lib_name).collect(),
            // `GetDefaultLibFileName`. The empty name is `lib.d.ts`, for a target that
            // `targetToLibMap` doesn't have.
            (None, Some(b"es6" | b"es2015")) => vec![b"es6".to_vec()],
            (None, Some(b"es3" | b"es5")) => vec![Vec::new()],
            (None, target) => vec![[target.unwrap_or(b"es2026"), b".full"].concat()],
        };
        options.types = words(b"types").or_else(|| before_6.then(|| vec![b"*".to_vec()]));
        options.type_roots = directories(b"typeRoots");
        options.custom_conditions = words(b"customConditions").unwrap_or_default();
        options.root_dirs = directories(b"rootDirs").unwrap_or_default();
        options.module_suffixes = words(b"moduleSuffixes").unwrap_or_default();
        options.no_resolve = flag(b"noResolve");
        options.preserve_symlinks = flag(b"preserveSymlinks");
        options.lib_replacement = specified(b"libReplacement").unwrap_or(before_6);
        options.trace_resolution = flag(b"traceResolution");
        options.no_unchecked_indexed_access = flag(b"noUncheckedIndexedAccess");
        options.no_property_access_from_index_signature =
            flag(b"noPropertyAccessFromIndexSignature");
        options.exact_optional_property_types = flag(b"exactOptionalPropertyTypes");
        options.allow_unreachable_code = specified(b"allowUnreachableCode");
        options.allow_unused_labels = specified(b"allowUnusedLabels");
        options.allow_umd_global_access = flag(b"allowUmdGlobalAccess");
        options.erasable_syntax_only = flag(b"erasableSyntaxOnly");
        options.composite = flag(b"composite");
        options.emits_declarations = flag(b"declaration") || options.composite;
        options.no_emit_on_error = flag(b"noEmitOnError");
        options.remove_comments = flag(b"removeComments");
        options.is_incremental = flag(b"incremental") || options.composite;
        options.isolated_declarations = flag(b"isolatedDeclarations") && options.emits_declarations;
        options.no_error_truncation = flag(b"noErrorTruncation");
        options.has_one_checker =
            flag(b"singleThreaded") || matches!(compiler.get(b"checkers"), Some(Json::Number(1.0)));
        options.emit_decorator_metadata = flag(b"emitDecoratorMetadata");
        options.import_helpers = flag(b"importHelpers");
        options.no_emit = flag(b"noEmit");
        options.allow_arbitrary_extensions = flag(b"allowArbitraryExtensions");
        options.no_implicit_returns = flag(b"noImplicitReturns");
        options.no_implicit_override = flag(b"noImplicitOverride");
        options.no_fallthrough_cases_in_switch = flag(b"noFallthroughCasesInSwitch");
        options.no_unused_locals = flag(b"noUnusedLocals");
        options.no_unused_parameters = flag(b"noUnusedParameters");
        options.experimental_decorators = flag(b"experimentalDecorators");
        // Since TypeScript 6.0 `strict` defaults to true.
        let strict = specified(b"strict").unwrap_or(!before_6);
        let strict_flag = |name: &[u8]| specified(name).unwrap_or(strict);
        options.strict_builtin_iterator_return = strict_flag(b"strictBuiltinIteratorReturn");
        options.strict_null_checks = strict_flag(b"strictNullChecks");
        options.no_implicit_any = strict_flag(b"noImplicitAny");
        options.specifies_no_implicit_any =
            specified(b"noImplicitAny").or_else(|| specified(b"strict")) == Some(true);
        options.strict_function_types = strict_flag(b"strictFunctionTypes");
        options.strict_bind_call_apply = strict_flag(b"strictBindCallApply");
        options.use_unknown_in_catch_variables = strict_flag(b"useUnknownInCatchVariables");
        options.strict_property_initialization = strict_flag(b"strictPropertyInitialization");
        options.no_implicit_this = strict_flag(b"noImplicitThis");
        options.no_unchecked_side_effect_imports =
            specified(b"noUncheckedSideEffectImports").unwrap_or(!before_6);
        options.retains_duplicate_packages = specified(b"deduplicatePackages") == Some(false);
        options.force_consistent_casing_in_file_names =
            specified(b"forceConsistentCasingInFileNames");
        options.check_js = specified(b"checkJs");
        options.allow_js = specified(b"allowJs").unwrap_or_else(|| options.check_js == Some(true));
        if let Some(Json::Number(depth)) = compiler.get(b"maxNodeModuleJsDepth") {
            options.max_node_module_js_depth = *depth as u32;
        }
        let one_of = |name: &[u8]| word(name).unwrap_or_default();
        options.target = *SCRIPT_TARGETS
            .get_ascii_case_insensitive(target.as_deref().unwrap_or_default())
            .unwrap_or(&ScriptTarget::None);
        // `GetEmitModuleKind`
        options.module = match MODULE_KINDS.get_ascii_case_insensitive(one_of(b"module")) {
            Some(&specified) => specified,
            None if before_6 && options.target >= ScriptTarget::ES2015 => ModuleKind::Es2015,
            None if before_6 => ModuleKind::CommonJs,
            None => match options.target {
                ScriptTarget::ESNext => ModuleKind::EsNext,
                ScriptTarget::ES5 => ModuleKind::CommonJs,
                ScriptTarget::ES2020 | ScriptTarget::ES2021 => ModuleKind::Es2020,
                // An unspecified target means the latest.
                ScriptTarget::None => ModuleKind::Es2022,
                target if target < ScriptTarget::ES2020 => ModuleKind::Es2015,
                _ => ModuleKind::Es2022,
            },
        };
        // `GetEmitModuleDetectionKind`: if unspecified, the Node module kinds treat every file as a
        // module.
        options.module_detection = match lower(b"moduleDetection").as_deref() {
            Some(b"force") => ModuleDetection::Force,
            Some(b"legacy") => ModuleDetection::Legacy,
            Some(_) => ModuleDetection::Auto,
            None if options.module.is_node() => ModuleDetection::Force,
            None => ModuleDetection::Auto,
        };
        // `GetModuleResolutionKind`: an unspecified value, or a value that is no longer supported,
        // is derived from `module`.
        let resolution = lower(b"moduleresolution").or_else(|| lower(b"moduleResolution"));
        options.module_resolution = match resolution.as_deref() {
            Some(b"node16") => ModuleResolutionKind::Node16,
            Some(b"nodenext") => ModuleResolutionKind::NodeNext,
            Some(b"bundler") => ModuleResolutionKind::Bundler,
            _ if options.module == ModuleKind::NodeNext => ModuleResolutionKind::NodeNext,
            _ if options.module.is_node() => ModuleResolutionKind::Node16,
            _ => ModuleResolutionKind::Bundler,
        };
        options.specifies_module_resolution = matches!(
            resolution.as_deref(),
            Some(b"node16" | b"nodenext" | b"bundler")
        );
        let like_node = options.resolves_like_node();
        // `getEmitModuleResolutionKind` of TypeScript 5 and 6.
        let old = match resolution.as_deref() {
            _ if !before_7 => None,
            Some(b"node16" | b"nodenext" | b"bundler") => None,
            Some(b"node" | b"node10") => Some(RemovedModuleResolution::Node10),
            Some(b"classic") => Some(RemovedModuleResolution::Classic),
            _ if matches!(
                options.module,
                ModuleKind::Amd | ModuleKind::Umd | ModuleKind::System
            ) =>
            {
                Some(RemovedModuleResolution::Classic)
            }
            _ if !before_6 => None,
            _ if options.module == ModuleKind::CommonJs => Some(RemovedModuleResolution::Node10),
            _ if like_node || options.module == ModuleKind::Preserve => None,
            _ => Some(RemovedModuleResolution::Classic),
        };
        options.removed_module_resolution = old;
        // `IsTrueOrUnknown`
        let is_not_off = |name: &[u8]| specified(name) != Some(false) && old.is_none();
        options.resolve_package_json_exports = is_not_off(b"resolvePackageJsonExports");
        options.resolve_package_json_imports = is_not_off(b"resolvePackageJsonImports");
        let is_bundler = !like_node && old.is_none();
        // `GetResolveJsonModule`
        options.resolve_json_module = specified(b"resolveJsonModule").unwrap_or(
            matches!(options.module, ModuleKind::Node20 | ModuleKind::NodeNext) || is_bundler,
        );
        let interop = specified(b"esModuleInterop").unwrap_or_else(|| {
            !before_6 || options.module.is_node() || options.module == ModuleKind::Preserve
        });
        options.forbids_synthetic_default_imports = before_7
            && !specified(b"allowSyntheticDefaultImports")
                .unwrap_or(interop || options.module == ModuleKind::System || is_bundler);
        options.jsx_factory = text(b"jsxFactory");
        options.jsx_fragment_factory = text(b"jsxFragmentFactory");
        options.react_namespace = text(b"reactNamespace");
        let has_class_fields =
            options.target == ScriptTarget::None || options.target >= ScriptTarget::ES2022;
        let use_define = specified(b"useDefineForClassFields");
        options.use_define_for_class_fields = use_define.unwrap_or(has_class_fields);
        options.emit_standard_class_fields = use_define != Some(false) && has_class_fields;
        options.reports_define_for_class_fields = options.use_define_for_class_fields;
        options.reports_standard_class_fields = options.emit_standard_class_fields;
        options.isolated_modules_reported = flag(b"isolatedModules");
        options.verbatim_module_syntax = flag(b"verbatimModuleSyntax");
        options.isolated_modules =
            options.isolated_modules_reported || options.verbatim_module_syntax;
        options.preserve_const_enums = flag(b"preserveConstEnums");
        options.rewrite_relative_import_extensions = flag(b"rewriteRelativeImportExtensions");
        options.disable_dynamic_import_extension_rewriting =
            flag(b"disableDynamicImportExtensionRewriting");
        options.allow_importing_ts_extensions =
            flag(b"allowImportingTsExtensions") || options.rewrite_relative_import_extensions;
        options.jsx = *JSX_EMITS
            .get_ascii_case_insensitive(one_of(b"jsx"))
            .unwrap_or(&JsxEmit::None);
        // `GetJSXImplicitImportBase`, for a file without pragmas.
        let import_source = word(b"jsxImportSource").filter(|source| !source.is_empty());
        options.jsx_import_source =
            bun_paths::portable::from_portable_specifier(import_source.unwrap_or(b"react")).into();
        let runtime: &[u8] = match options.jsx {
            JsxEmit::ReactJsxDev => b"/jsx-dev-runtime",
            JsxEmit::ReactJsx => b"/jsx-runtime",
            _ if import_source.is_some() => b"/jsx-runtime",
            _ => b"",
        };
        if !runtime.is_empty() {
            options.jsx_runtime = [&options.jsx_import_source, runtime].concat();
        }
        options.skip_lib_check = flag(b"skipLibCheck");
        options.strips_internal_declarations = flag(b"stripInternal");
        options.skip_default_lib_check = flag(b"skipDefaultLibCheck");
        options.no_check = flag(b"noCheck");
        options.suppress_output_path_check = flag(b"suppressOutputPathCheck");
        options.out_dir = directory(b"outDir");
        options.root_dir = directory(b"rootDir");
        options.declaration_dir = directory(b"declarationDir");
        options.emit_declaration_only = flag(b"emitDeclarationOnly");
        options.writes_source_maps = flag(b"sourceMap") && !flag(b"inlineSourceMap");
        options.writes_declaration_maps = flag(b"declarationMap") && options.emits_declarations;
        options.specifies_source_or_map_root =
            !text(b"sourceRoot").is_empty() || !text(b"mapRoot").is_empty();
        options.verify(compiler, b"");
        options
    }

    /// Validates the options, which were built from `compiler`, in the configuration file at
    /// `config_path`, if there is one.
    pub fn verify(&mut self, compiler: &Json, config_path: &[u8]) {
        self.has_config_file = !config_path.is_empty();
        self.config_path = config_path.to_vec();
        self.problems = crate::verify::verify_compiler_options(compiler, self, config_path);
        self.errors = self.problems.iter().map(|problem| problem.code).collect();
        self.errors.shared_sort_unstable();
        self.errors.dedup();
    }
}

/// The library that a name in `lib` refers to. `LIB_FALLBACKS` maps a library that has moved to its new file.
pub fn lib_name(name: &[u8]) -> Vec<u8> {
    match name.to_ascii_lowercase().as_slice() {
        b"es6" => b"es2015".to_vec(),
        b"es7" => b"es2016".to_vec(),
        other => other.to_vec(),
    }
}

/// `LibMap.Get`: the `N` of the `lib.N.d.ts` that is the value of `key`.
pub(crate) fn lib_map_get(key: &[u8]) -> Option<&[u8]> {
    let value: &[u8] = match key {
        b"es6" => b"es2015",
        b"es7" => b"es2016",
        _ => LIB_FALLBACKS.get(key).map_or(key, |it| *it),
    };
    LIBS.contains(key).then_some(value)
}

/// `GetLibFileName`: the `N` of the `lib.N.d.ts` that a name in `/// <reference lib>` refers to. Returns `None` if it's
/// neither a key of `LibMap` nor one of its values, which are the file names.
pub fn get_lib_file_name(name: &[u8]) -> Option<Vec<u8>> {
    let name = to_file_name_lower_case(name);
    // `LibFilesSet`
    let file = (name.strip_prefix(b"lib.")).and_then(|it| it.strip_suffix(b".d.ts"));
    file.filter(|&lib| lib_map_get(lib) == Some(lib))
        .or_else(|| lib_map_get(&name))
        .map(<[u8]>::to_vec)
}

bun_core::comptime_string_map! {
    /// `LibMap`, "Fallback for backward compatibility": the library that the declarations of a library moved to.
    pub static LIB_FALLBACKS: &'static [u8] = {
        b"esnext.asynciterable" => b"es2018.asynciterable",
        b"esnext.symbol" => b"es2019.symbol",
        b"esnext.bigint" => b"es2020.bigint",
        b"esnext.weakref" => b"es2021.weakref",
        b"esnext.object" => b"es2024.object",
        b"esnext.regexp" => b"es2024.regexp",
        b"esnext.string" => b"es2024.string",
        b"esnext.float16" => b"es2025.float16",
        b"esnext.array" => b"es2026.array",
        b"esnext.collection" => b"es2026.collection",
        b"esnext.error" => b"es2026.error",
        b"esnext.typedarrays" => b"es2026.typedarrays",
    };
}

bun_core::comptime_string_set! {
    /// `tsoptions.Libs`: the keys of `LibMap`.
    pub static LIBS = {
        b"es5", b"es6", b"es2015", b"es7", b"es2016", b"es2017", b"es2018", b"es2019", b"es2020", b"es2021", b"es2022",
        b"es2023", b"es2024", b"es2025", b"es2026", b"esnext", b"dom", b"dom.iterable", b"dom.asynciterable", b"webworker",
        b"webworker.importscripts", b"webworker.iterable", b"webworker.asynciterable", b"scripthost", b"es2015.core",
        b"es2015.collection", b"es2015.generator", b"es2015.iterable", b"es2015.promise", b"es2015.proxy", b"es2015.reflect",
        b"es2015.symbol", b"es2015.symbol.wellknown", b"es2016.array.include", b"es2016.intl", b"es2017.arraybuffer",
        b"es2017.date", b"es2017.object", b"es2017.sharedmemory", b"es2017.string", b"es2017.intl", b"es2017.typedarrays",
        b"es2018.asyncgenerator", b"es2018.asynciterable", b"es2018.intl", b"es2018.promise", b"es2018.regexp", b"es2019.array",
        b"es2019.object", b"es2019.string", b"es2019.symbol", b"es2019.intl", b"es2020.bigint", b"es2020.date",
        b"es2020.promise", b"es2020.sharedmemory", b"es2020.string", b"es2020.symbol.wellknown", b"es2020.intl",
        b"es2020.number", b"es2021.promise", b"es2021.string", b"es2021.weakref", b"es2021.intl", b"es2022.array",
        b"es2022.error", b"es2022.intl", b"es2022.object", b"es2022.string", b"es2022.regexp", b"es2023.array",
        b"es2023.collection", b"es2023.intl", b"es2024.arraybuffer", b"es2024.collection", b"es2024.object", b"es2024.promise",
        b"es2024.regexp", b"es2024.sharedmemory", b"es2024.string", b"es2025.collection", b"es2025.float16", b"es2025.intl",
        b"es2025.iterator", b"es2025.promise", b"es2025.regexp", b"es2026.array", b"es2026.collection", b"es2026.error",
        b"es2026.iterator", b"es2026.json", b"es2026.math", b"es2026.typedarrays", b"esnext.asynciterable", b"esnext.symbol",
        b"esnext.bigint", b"esnext.weakref", b"esnext.object", b"esnext.regexp", b"esnext.string", b"esnext.float16",
        b"esnext.array", b"esnext.collection", b"esnext.error", b"esnext.typedarrays", b"esnext.iterator", b"esnext.promise",
        b"esnext.date", b"esnext.decorators", b"esnext.disposable", b"esnext.intl", b"esnext.modulesource",
        b"esnext.sharedmemory", b"esnext.temporal", b"decorators", b"decorators.legacy",
    };
}

/// `IsExternalModuleNameRelative`: `spec` is a file path. It isn't searched for in `node_modules`,
/// and no `declare module` matches it.
pub fn is_relative(spec: &[u8]) -> bool {
    path_is_relative(spec) || is_rooted_disk_path(spec)
}

/// `IsRootedDiskPath`
pub(crate) fn is_rooted_disk_path(path: &[u8]) -> bool {
    match path {
        // A POSIX, UNC or untitled (`^/`) root
        [b'/' | b'\\', ..] | [b'^', b'/', ..] => true,
        // A DOS volume: `c:`, `c:/` or `c:\`, but not `c:d`
        [volume, b':'] | [volume, b':', b'/' | b'\\', ..] => volume.is_ascii_alphabetic(),
        _ => false,
    }
}

/// `PathIsRelative`
pub(crate) fn path_is_relative(path: &[u8]) -> bool {
    matches!(
        path,
        [b'.'] | [b'.', b'.'] | [b'.', b'/' | b'\\', ..] | [b'.', b'.', b'/' | b'\\', ..]
    )
}

/// `tspath.ToPath` of an absolute, normalized file name (`GetCanonicalFileName`). It identifies the
/// file however its name is spelled.
pub fn to_path(file_name: &[u8], case_sensitivity: CaseSensitivity) -> Cow<'_, [u8]> {
    match case_sensitivity {
        CaseSensitivity::Sensitive => Cow::Borrowed(file_name),
        CaseSensitivity::Insensitive => Cow::Owned(to_file_name_lower_case(file_name)),
    }
}

/// `to_path`, written to `buffer` if it fits.
pub fn to_path_in<'a>(
    file_name: &'a [u8],
    case_sensitivity: CaseSensitivity,
    buffer: &'a mut [u8],
) -> Cow<'a, [u8]> {
    if case_sensitivity == CaseSensitivity::Sensitive {
        Cow::Borrowed(file_name)
    } else if file_name.is_ascii() && file_name.len() <= buffer.len() {
        Cow::Borrowed(strings::copy_lowercase_if_needed(file_name, buffer))
    } else {
        Cow::Owned(to_file_name_lower_case(file_name))
    }
}

/// The `Path` of the file called `file_name`. `text` is its `tspath.Path`, which identifies it and
/// is the key in file tables. `pretty` is `FileName()`, the name as it's spelled.
pub fn file_path<'s>(
    file_name: &'s [u8],
    case_sensitivity: CaseSensitivity,
    arena: &'s Arena,
) -> Path<'s> {
    if case_sensitivity == CaseSensitivity::Sensitive {
        return Path::init(file_name);
    }
    let mut buffer = path_buffer_pool::get();
    let text = to_path_in(file_name, CaseSensitivity::Insensitive, &mut buffer[..]);
    match std::ptr::eq(text.as_ptr(), file_name.as_ptr()) {
        true => Path::init(file_name),
        false => Path::init_with_pretty(arena.alloc_slice_copy(&text), file_name),
    }
}

/// True if two file names have the same `tspath.Path`.
#[inline(never)]
pub fn is_same_path(a: &[u8], b: &[u8], case_sensitivity: CaseSensitivity) -> bool {
    a == b
        || case_sensitivity == CaseSensitivity::Insensitive
            && match a.is_ascii() && b.is_ascii() {
                true => strings::eql_case_insensitive_ascii_check_length(a, b),
                false => to_file_name_lower_case(a) == to_file_name_lower_case(b),
            }
}

/// A hash that's equal for two file names that [`is_same_path`] treats as one when case is ignored.
pub fn case_insensitive_hash(file_name: &[u8]) -> u64 {
    match file_name.is_ascii() {
        true => bun_wyhash::hash_ascii_lowercase(0, file_name),
        false => bun_wyhash::hash(&to_file_name_lower_case(file_name)),
    }
}

/// `ToFileNameLowerCase`
pub fn to_file_name_lower_case(file_name: &[u8]) -> Vec<u8> {
    if file_name.is_ascii() {
        return file_name.to_ascii_lowercase();
    }
    let mut out = Vec::with_capacity(file_name.len());
    for c in file_name.chars() {
        let lower = c.to_lowercase().filter(|_| c != '\u{130}');
        for c in lower.chain((c == '\u{130}').then_some(c)) {
            out.extend_from_slice(c.encode_utf8(&mut [0; 4]).as_bytes());
        }
    }
    out
}

/// unrs-resolver's `resolve_tsconfig_compiler_options`: nothing in a `tsconfig.json` applies to a file in a package.
fn applies_config_as_unrs(from_dir: &[u8]) -> bool {
    !strings::contains(from_dir, b"/node_modules/") && !from_dir.ends_with(b"/node_modules")
}

/// `EnsurePathIsNonModuleName`
pub(crate) fn ensure_path_is_non_module_name(path: Vec<u8>) -> Vec<u8> {
    if get_root_length(&path) != 0 || path_is_relative(&path) {
        path
    } else {
        [&b"./"[..], &path[..]].concat()
    }
}

/// How [`Resolver::resolve_as_require`] resolves.
pub struct AsRequire<'a> {
    /// The extensions to try appending to a name.
    pub extensions: &'a [&'a [u8]],
    pub like: LinterResolver<'a>,
}

/// The resolver that [`Resolver::resolve_as_require`] follows.
#[derive(Copy, Clone)]
pub enum LinterResolver<'a> {
    /// eslint-import-resolver-node, with two of its options.
    EslintNode {
        /// `moduleDirectory`: the directory names to look for in each ancestor directory. `node_modules` unless
        /// configured.
        module_directories: &'a [&'a [u8]],
        /// Absolute directories to search for a package after those.
        paths: &'a [&'a [u8]],
    },
    /// With no config of ESLint or oxlint, for what TypeScript resolves to nothing: as `EslintNode`, but
    /// `compilerOptions.paths` are tried before any directory, and a package's `exports` are honored.
    BesideTypeScript,
    /// unrs-resolver 1.13 with the options of eslint-import-resolver-typescript 4. It is a fork of oxc-resolver, so
    /// what [`LinterResolver::Oxc`] says holds here too, with other tables: a package's entry is the first of `types`,
    /// `typings`, `fesm2020`, `fesm2015`, `esm2020`, `es2020`, `module`, `jsnext:main` and `main` that resolves to a
    /// file. A condition matches if it is `types`, `import`, `esm2020`, `es2020`, `es2015`, `require`, `node`,
    /// `node-addons`, `browser` or `default`, and a target that names no file ends the search. `a.js` finds `a.ts`,
    /// `a.tsx` and `a.d.ts` before `a.js`. `compilerOptions.paths`, `baseUrl` and `rootDirs` don't apply to a file in
    /// a `node_modules`, and no other option of the `tsconfig.json` applies at all.
    EslintTypeScript {
        /// `baseUrl`, absolute: where it looks after `paths`, before any package.
        base_url: Option<&'a [u8]>,
        own_paths: OwnPaths,
    },
    /// oxc-resolver under oxlint: `compilerOptions.paths` are tried before any directory. The condition `import`
    /// matches and `types` doesn't, `a.js` also finds `a.ts`, `a/` is a directory, and a package's entry is its
    /// `module` or its `main`, or its `index` if those resolve to nothing. If a package has `exports`, nothing else is
    /// tried, in that package or in one further up. `imports` and the name of the file's own package are honored.
    Oxc {
        /// `baseUrl`, absolute: where it looks after `paths`, before any package.
        base_url: Option<&'a [u8]>,
    },
}

/// Whether the `paths` of a project apply to a specifier in one of its files.
#[derive(Copy, Clone, PartialEq, Eq)]
pub enum OwnPaths {
    Applied,
    /// A project that it references has a pattern for the specifier: see
    /// [`Resolver::resolve_through_paths_of_reference`].
    Replaced,
}

/// `ForEachAncestorDirectory`: `dir`, then each of its ancestor directories up to the root.
pub fn ancestors(dir: &[u8]) -> impl Iterator<Item = &[u8]> {
    let root = root_length(dir);
    std::iter::successors(Some(dir), move |&dir| {
        (root < dir.len()).then(|| parent_directory(dir))
    })
}

/// The directory that `path` is in. `/` is its own.
#[inline(never)]
pub fn parent_directory(mut path: &[u8]) -> &[u8] {
    loop {
        match strings::last_index_of_char(path, b'/') {
            None => return b"",
            Some(0) => return b"/",
            Some(separator) if separator == path.len() - 1 => path = &path[..separator],
            Some(separator) => return &path[..separator],
        }
    }
}

/// The last name in `path`. Empty for `/`.
#[inline]
pub fn basename(path: &[u8]) -> &[u8] {
    let path = strings::trim_right(path, b"/");
    &path[strings::last_index_of_char(path, b'/').map_or(0, |at| at + 1)..]
}

/// `NormalizeSlashes`
#[inline]
pub fn normalize_slashes(path: &[u8]) -> Cow<'_, [u8]> {
    strings::replace_char(path, b'\\', b'/')
}

#[inline]
fn ends_with(path: &[u8], suffix: &[u8]) -> bool {
    let Some(start) = path.len().checked_sub(suffix.len()) else {
        return false;
    };
    for at in (0..suffix.len()).rev() {
        if path[start + at] != suffix[at] {
            return false;
        }
    }
    true
}

/// The path of `name` in `dir`: `CombinePaths` for a `name` without a root.
pub fn inside(dir: &[u8], name: &[u8]) -> Vec<u8> {
    let separator: &[u8] = if dir.last() == Some(&b'/') { b"" } else { b"/" };
    [dir, separator, name].concat()
}

/// `GetEncodedRootLength`
fn get_encoded_root_length(path: &[u8]) -> isize {
    let is_volume = |c: &u8| c.is_ascii_alphabetic();
    match path {
        [] => return 0,
        // UNC: `//server` or `//server/`
        [ch0 @ (b'/' | b'\\'), ch1, rest @ ..] if ch0 == ch1 => {
            let server = strings::index_of_char_usize(rest, *ch0);
            return server.map_or(path.len(), |end| end + 3) as isize;
        }
        // POSIX
        [b'/' | b'\\', ..] => return 1,
        // DOS: `c:`, `c:/` or `c:\`, but not `c:d`
        [volume, b':'] if is_volume(volume) => return 2,
        [volume, b':', b'/' | b'\\', ..] if is_volume(volume) => return 3,
        // Untitled
        [b'^', b'/', ..] => return 2,
        _ => {}
    }
    // URL
    if !strings::contains_char(path, b':') {
        return 0;
    }
    let Some(scheme_end) = strings::index_of(path, b"://") else {
        return 0;
    };
    let authority_start = scheme_end + b"://".len();
    let Some(authority_length) = strings::index_of_char_usize(&path[authority_start..], b'/')
    else {
        return !(path.len() as isize);
    };
    let authority_end = authority_start + authority_length;
    // A local `file` URL includes the DOS volume: `file:///c:/`, `file://localhost/c%3a/`.
    if &path[..scheme_end] == b"file"
        && matches!(&path[authority_start..authority_end], b"" | b"localhost")
        && path.get(authority_end + 1).is_some_and(is_volume)
    {
        // `getFileUrlVolumeSeparatorEnd`
        let volume_separator_end = match &path[authority_end + 2..] {
            [b':', ..] => Some(authority_end + 3),
            [b'%', b'3', b'a' | b'A', ..] => Some(authority_end + 5),
            _ => None,
        };
        match volume_separator_end.map(|end| (end, path.get(end))) {
            Some((end, None)) => return !(end as isize),
            Some((end, Some(b'/'))) => return !(end as isize + 1),
            _ => {}
        }
    }
    !(authority_end as isize + 1)
}

/// `GetRootLength`
pub fn get_root_length(path: &[u8]) -> usize {
    let encoded = get_encoded_root_length(path);
    (if encoded < 0 { !encoded } else { encoded }) as usize
}

/// `GetRootLength` of a path in the checker's format, which puts a `/` before a root that doesn't
/// begin with one: `/c:/a` is `c:/a`, `/^/a` is `^/a` and `/http://host/a` is `http://host/a`. The
/// separator at the end of the root isn't counted, unless it's the whole root.
/// A real directory in `/` can have such a name. Paths inside it get a zero byte as the root, which
/// no file name contains: `/\0/c:/a` is `/c:/a`.
pub fn root_length(path: &[u8]) -> usize {
    match path {
        [b'/', 0] | [b'/', 0, b'/', ..] => 2,
        [b'/', volume, b':'] | [b'/', volume, b':', b'/', ..] if volume.is_ascii_alphabetic() => 3,
        [b'/', b'^'] | [b'/', b'^', b'/', ..] => 2,
        [b'/', b'/', ..] => unc_root_length(path),
        // Without an early exit the loop is vectorized.
        [b'/', rest @ ..] if !rest.iter().fold(false, |found, &it| found | (it == b':')) => 1,
        [b'/', rest @ ..] => match get_encoded_root_length(rest) {
            url if url < 0 => 1 + url_root_without_separator(&rest[..!url as usize]).len(),
            _ => 1,
        },
        _ => 0,
    }
}

/// A URL's root without its trailing separator. The last `/` of `://` isn't one.
fn url_root_without_separator(root: &[u8]) -> &[u8] {
    match root.ends_with(b"://") {
        true => root,
        false => root.strip_suffix(b"/").unwrap_or(root),
    }
}

/// Converts `path` from the checker's format to TypeScript's. A bare root comes out without its trailing separator.
pub fn typescript_path(path: &[u8]) -> &[u8] {
    match root_length(path) {
        0 | 1 => path,
        _ if path.starts_with(b"//") => path,
        _ if path[1] == 0 => &path[2..],
        _ => &path[1..],
    }
}

/// `typescript_path`, finished for display: how `path` appears in a message, a printed type or a line of output. A bare
/// root gets its separator, and Windows' `/\\server/share/a` becomes `//server/share/a`.
pub fn displayed_path(path: &[u8]) -> Cow<'_, [u8]> {
    if cfg!(windows)
        && let [b'/', b'\\', b'\\', rest @ ..] = path
    {
        return Cow::Owned([b"//", rest].concat());
    }
    match path.len() > 1 && path.len() == root_length(path) {
        true => Cow::Owned([typescript_path(path), b"/"].concat()),
        false => Cow::Borrowed(typescript_path(path)),
    }
}

/// `GetPathComponents(path, "")`, after `normalize_slashes`: the root, then the names.
pub(crate) fn get_path_components(path: &[u8]) -> SmallVec<[&[u8]; 8]> {
    let (root, rest) = path.split_at(get_root_length(path));
    let mut components: SmallVec<[&[u8]; 8]> = smallvec![root];
    components.extend(strings::split(rest, b"/"));
    if components.len() > 1 && components.last().is_some_and(|last| last.is_empty()) {
        components.pop();
    }
    components
}

/// `nativepath.IsNetworkPath`, for a path in TypeScript's format.
fn is_network_path(path: &[u8]) -> bool {
    let is_separator = |c: &u8| matches!(c, b'/' | b'\\');
    match path {
        [first, second, ..] if is_separator(first) && is_separator(second) => true,
        [first, b'?', b'?'] => is_separator(first),
        [first, b'?', b'?', fourth, ..] => is_separator(first) && is_separator(fourth),
        _ => false,
    }
}

/// True if something in `base` may not name `path`, because that's a network path. TypeScript refuses them all, so it
/// can't check a project on a share. Here the server that `base` is on is allowed, since it's in use anyway. Both paths
/// are absolute, normalized and in TypeScript's format.
pub fn is_refused_network_path(path: &[u8], base: &[u8]) -> bool {
    let is_on_server_of_base = || match (unc_server(path), unc_server(base)) {
        (Some(server), Some(server_of_base)) => server.eq_ignore_ascii_case(server_of_base),
        _ => false,
    };
    is_network_path(path) && !is_on_server_of_base()
}

/// The `server` of `//server/share`. `//?/` and `//./` begin a device path, which can lead to any server.
fn unc_server(path: &[u8]) -> Option<&[u8]> {
    match &path[..unc_root_length(path)] {
        [_, _, server @ ..] if !matches!(server, b"" | b"?" | b".") => Some(server),
        _ => None,
    }
}

/// The path that the file system resolves `path` to. It follows `.`, `..` and empty names, which never appear in a
/// directory listing. Returns `None` if `path` is already absolute and normalized.
fn normalized_for_lookup(path: &[u8]) -> Option<Vec<u8>> {
    if is_plainly_normalized(path) {
        return None;
    }
    let names = &path[get_root_length(path)..];
    let mut split = strings::split(names, b"/");
    let is_normalized = path.first() == Some(&b'/')
        && (names.is_empty()
            || !split.any(|it| matches!(it, b"" | b"." | b".."))
            // In the checker's format a URL's root has a `/` before it.
            || get_encoded_root_length(&path[1..]) < 0);
    (!is_normalized).then(|| join(b"/", path))
}

/// True for a path whose only root is the `/` that it begins with, if none of its names is empty, begins with a dot or
/// contains a backslash.
#[inline]
pub fn is_plainly_normalized(path: &[u8]) -> bool {
    let [b'/', names @ ..] = path else {
        return false;
    };
    // Without an early exit the loop is vectorized.
    let may_be_special = path.iter().zip(names).fold(false, |found, (&byte, &next)| {
        found | ((byte == b'/') & ((next == b'/') | (next == b'.'))) | (next == b'\\')
    });
    !may_be_special && names.last().is_some_and(|&last| last != b'/')
}

/// The length of the `//server` that `path` begins with, or 0 if it has no such root.
fn unc_root_length(path: &[u8]) -> usize {
    match path {
        [b'/' | b'\\', b'/' | b'\\', after @ ..] => {
            2 + strings::index_of_any(after, b"/\\").unwrap_or(after.len())
        }
        _ => 0,
    }
}

/// The names of the relative path `rest`, if each of them stays as it's written.
fn find_plain_names(rest: &[u8]) -> Option<&[u8]> {
    let names = rest.strip_prefix(b"./").unwrap_or(rest);
    let (&[first, ..], &[.., last]) = (names, names) else {
        return None;
    };
    // Without an early exit the loop is vectorized.
    let is_special = |byte: u8| (byte == b'\\') | (byte == b':') | (byte == b'^');
    let pairs = names.iter().zip(&names[1..]);
    let has_special = pairs.fold(false, |found, (&byte, &next)| {
        let is_odd_name = (byte == b'/') & ((next == b'/') | (next == b'.'));
        found | is_odd_name | is_special(byte)
    });
    let is_odd_end = last == b'/' || is_special(last);
    (!has_special && !is_odd_end && first != b'.' && first != b'/').then_some(names)
}

/// `GetNormalizedAbsolutePath`. `dir` is already normalized and absolute, so it's copied as is.
/// That leaves one pass over `rest` and one allocation.
pub fn join(dir: &[u8], rest: &[u8]) -> Vec<u8> {
    if let Some(names) = find_plain_names(rest) {
        let dir = if dir == b"/" { b"" } else { dir };
        return [dir, b"/", names].concat();
    }
    // `GetEncodedRootLength`: `C:\a` and `^/a` are absolute paths too, on every system. They are
    // represented as `/C:/a` and `/^/a` here.
    let has_drive = matches!(rest, [drive, b':'] | [drive, b':', b'/' | b'\\', ..] if drive.is_ascii_alphabetic());
    let is_rooted = is_rooted_disk_path(rest);
    if !is_rooted
        && strings::contains_char(rest, b':')
        && let Some(url) = normalized_url(rest)
    {
        return url;
    }
    let dir = if is_rooted || dir == b"/" { b"" } else { dir };
    let mut out = Vec::with_capacity(dir.len() + rest.len() + 1);
    out.extend_from_slice(dir);
    // `\\server\share\a` is represented as `/\\server/share/a`. `..` can't leave the share.
    let (mut root, mut rest) = (0, rest);
    if cfg!(windows) && !has_drive {
        let native = match rest {
            [b'/', b'\\', b'\\', ..] => &rest[1..],
            _ => rest,
        };
        let (share, after) = native.split_at(bun_paths::volume(native).len());
        if !share.is_empty() {
            let names = strings::split_any(share, b"/\\").filter(|name| !name.is_empty());
            for (i, name) in names.enumerate() {
                out.extend_from_slice(if i == 0 { &br"/\\"[..] } else { b"/" });
                out.extend_from_slice(name);
            }
            (root, rest) = (out.len(), after);
        }
    } else if !cfg!(windows) {
        // On other systems `//server/a` stays as typescript-go has it: `//server/` is a root there on every system.
        let server = unc_root_length(rest);
        if server > 0 {
            out.extend_from_slice(b"//");
            out.extend_from_slice(&rest[2..server]);
            rest = &rest[server..];
        }
    }
    append_names(&mut out, root, rest);
    if out.is_empty() {
        out.push(b'/');
    }
    out
}

/// Appends the names in `names` to the normalized path `out`, which is empty for `/`. `..` can't go
/// above `out`'s root or its first `share` bytes.
#[inline]
fn append_names(out: &mut Vec<u8>, share: usize, names: &[u8]) {
    let (mut run, mut start) = (0..0usize, 0usize);
    loop {
        let rest = &names[start..];
        let is_separator = |&byte: &u8| matches!(byte, b'/' | b'\\');
        let end = start + rest.iter().position(is_separator).unwrap_or(rest.len());
        match &names[start..end] {
            b"" | b"." => append_run(out, &names[std::mem::take(&mut run)]),
            b".." => {
                append_run(out, &names[std::mem::take(&mut run)]);
                let parent = strings::last_index_of_char(out, b'/').unwrap_or(0);
                // Only a root's last separator is at the start or right after another separator.
                let root = match parent == 0 || out[parent - 1] == b'/' {
                    true => root_length(out),
                    false => 0,
                };
                out.truncate(parent.max(share).max(if root > 1 { root } else { 0 }));
            }
            _ if !run.is_empty() && names[start - 1] == b'/' => run.end = end,
            _ => {
                append_run(out, &names[run]);
                run = start..end;
            }
        }
        if end == names.len() {
            break;
        }
        start = end + 1;
    }
    append_run(out, &names[run]);
}

#[inline]
fn append_run(out: &mut Vec<u8>, run: &[u8]) {
    if !run.is_empty() {
        out.push(b'/');
        out.extend_from_slice(run);
    }
}

/// `join` for a `rest` that begins with a URL's root, which replaces the directory like any other
/// root. Returns `None` if it has no such root.
#[cold]
fn normalized_url(rest: &[u8]) -> Option<Vec<u8>> {
    let rest = normalize_slashes(rest);
    let encoded = get_encoded_root_length(&rest);
    if encoded >= 0 {
        return None;
    }
    let (root, names) = rest.split_at(!encoded as usize);
    let mut out = [b"/", url_root_without_separator(root)].concat();
    append_names(&mut out, 0, names);
    Some(out)
}

/// `HasTrailingDirectorySeparator`
pub(crate) fn has_trailing_directory_separator(path: &[u8]) -> bool {
    matches!(path.last(), Some(b'/' | b'\\'))
}

/// `CombinePaths`
pub(crate) fn combine_paths(first_path: &[u8], trailing_path: &[u8]) -> Vec<u8> {
    let trailing_path = normalize_slashes(trailing_path);
    if first_path.is_empty() || get_root_length(&trailing_path) != 0 {
        return trailing_path.into_owned();
    }
    let mut result = normalize_slashes(first_path).into_owned();
    if !trailing_path.is_empty() {
        if !result.ends_with(b"/") {
            result.push(b'/');
        }
        result.extend_from_slice(&trailing_path);
    }
    result
}

/// `ResolvePath`, which is `NormalizePath(CombinePaths(dir, rest))`: `join`, but a separator at the
/// end of `rest` is kept.
fn resolve_path(dir: &[u8], rest: &[u8]) -> Vec<u8> {
    let mut path = join(dir, rest);
    if has_trailing_directory_separator(rest) && !path.ends_with(b"/") {
        path.push(b'/');
    }
    path
}

/// `normalizePathForCJSResolution`: a name that ends in dots can only be a directory.
fn normalize_path_for_cjs_resolution(containing_directory: &[u8], module_name: &[u8]) -> Vec<u8> {
    let mut candidate = resolve_path(containing_directory, module_name);
    let last_part = strings::last_index_of_any(module_name, b"/\\").map_or(0, |at| at + 1);
    if matches!(&module_name[last_part..], b"." | b"..") && !candidate.ends_with(b"/") {
        candidate.push(b'/');
    }
    candidate
}

struct Package<'h> {
    /// Shared, because a program keeps its packages' JSON after the resolver is gone.
    json: std::sync::Arc<Json>,
    /// `Name` and `Version`, if both are strings. Without them `getPackageId` returns no id.
    name_and_version: Option<(&'h [u8], &'h [u8])>,
    /// `readPackageJsonPeerDependencies`
    peer_dependencies: std::sync::OnceLock<&'h [u8]>,
}

/// The `package.json` that applies to a directory.
#[derive(Copy, Clone)]
enum PackageOf<'a, 'h> {
    Directory(&'a Package<'h>),
    /// Only its `typesVersions` apply.
    Enclosing(&'a Package<'h>),
}

/// `InferredTypesContainingFile`: the name of the file that the entries of `compilerOptions.types`
/// are resolved from, in the directory of the project.
pub const INFERRED_TYPES_CONTAINING_FILE: &[u8] = b"__inferred type names__.ts";

/// `DiagAndArgs`
pub struct DiagAndArgs {
    pub code: u32,
    pub args: Vec<Vec<u8>>,
}

/// `tracer`: what `traceResolution` logs during one resolution.
#[derive(Default)]
pub struct Tracer {
    traces: RefCell<Vec<DiagAndArgs>>,
}

/// `args ...any` of `tracer.write`.
#[derive(Copy, Clone)]
enum Arg<'a> {
    Bytes(&'a [u8]),
    /// A path in the checker's format, which is logged as `displayed_path`.
    Path(&'a [u8]),
}

impl Tracer {
    fn write(&self, code: u32, args: &[Arg<'_>]) {
        let args = args.iter().map(|arg| match *arg {
            Arg::Bytes(bytes) => bytes.to_vec(),
            Arg::Path(path) => displayed_path(path).into_owned(),
        });
        let args = args.collect();
        self.traces.borrow_mut().push(DiagAndArgs { code, args });
    }

    /// Logs that `file` declares the ambient module `name`, so that its imports of `name` aren't resolved.
    pub fn locally_declared_ambient_module(&self, name: &[u8], file: &[u8]) {
        self.write(6144, &[Arg::Bytes(name), Arg::Path(file)]);
    }

    /// `getTraces`
    pub fn into_traces(self) -> Vec<DiagAndArgs> {
        self.traces.into_inner()
    }
}

/// A lookup's results besides the path: the fields of `resolutionState` and of `resolved` that are
/// written during the search.
#[derive(Default)]
struct Outcome<'a> {
    /// `resolved.resolvedUsingTsExtension`. Starts as false and is set where a file is found. The
    /// search returns the first file it finds, so the cell is set at most once.
    using_ts_extension: Cell<bool>,
    /// `resolved.extension` is `.d.css.ts`, `.d.json.ts` or similar, for which
    /// `GetResolutionDiagnostic` requires `allowArbitraryExtensions`.
    /// Set like `using_ts_extension`.
    arbitrary_extension: Cell<bool>,
    /// `resolved.resolvedUsingExtraExtensions`. Set like `using_ts_extension`.
    using_extra_extension: Cell<bool>,
    /// `resolvedPackageDirectory`: the `package.json` of a package with the requested name has been
    /// found.
    found_package: Cell<bool>,
    /// `IsExternalLibraryImport`
    is_external: Cell<bool>,
    /// For [`Resolver::resolve_as_require`]: a package's `main` resolves to nothing. `resolve` throws in that
    /// case, so the search ends.
    is_blocked: Cell<bool>,
    /// For [`Resolver::resolve_as_require`]: the extensions to try appending to a name.
    require_extensions: &'a [&'a [u8]],
    /// `resolved.packageId`, stored as `getPackageId`'s inputs: the `packageInfo`'s
    /// `PackageDirectory` and `resolved.path`, both before symlinks are resolved. `None`: it's
    /// empty, as in every `resolved` whose file `tryFile` found.
    package_id: RefCell<Option<(Vec<u8>, Vec<u8>)>>,
    /// `resolved.originalPath != ""`
    has_original_path: Cell<bool>,
    /// Targets of `imports` refer to each other deeper than the stack allows. typescript-go crashes
    /// on that. Here the search ends without a result.
    is_out_of_stack: Cell<bool>,
    /// `unclaimedCandidate`: the first file that the search skipped because it has a content mapper's extension and no
    /// mapper reads it, under the name it would be loaded with.
    unclaimed_candidate: RefCell<Option<Vec<u8>>>,
}

/// The first of the conditions that `GetConditions` returns.
#[derive(Copy, Clone)]
enum ModeCondition {
    Import,
    Require,
}

impl ModeCondition {
    fn name(self) -> &'static [u8] {
        match self {
            ModeCondition::Import => b"import",
            ModeCondition::Require => b"require",
        }
    }
}

/// Whose rules a lookup follows.
#[derive(Copy, Clone, PartialEq, Eq)]
enum Rules {
    TypeScript,
    /// The `resolve` 2.0 package under eslint-import-resolver-node: see [`Resolver::resolve_as_require`].
    Resolve,
    /// [`LinterResolver::Oxc`]
    Oxc,
    /// [`LinterResolver::EslintTypeScript`]
    Unrs,
}

impl Rules {
    /// oxc-resolver or its fork unrs-resolver. What is asked of [`Rules::Unrs`] alone is recorded from unrs-resolver
    /// and not from oxlint.
    fn is_oxc_like(self) -> bool {
        matches!(self, Rules::Oxc | Rules::Unrs)
    }

    /// `extensionAlias`: the extensions tried in place of the one a name ends with, in order.
    fn extension_aliases(self) -> &'static [(&'static [u8], &'static [&'static [u8]])] {
        match self {
            Rules::TypeScript | Rules::Resolve => &[],
            Rules::Oxc => &[
                (b".js", &[b".js", b".ts"]),
                (b".mjs", &[b".mjs", b".mts"]),
                (b".cjs", &[b".cjs", b".cts"]),
            ],
            Rules::Unrs => &[
                (b".js", &[b".ts", b".tsx", b".d.ts", b".js"]),
                (b".ts", &[b".ts", b".d.ts", b".js"]),
                (b".jsx", &[b".tsx", b".d.ts", b".jsx"]),
                (b".tsx", &[b".tsx", b".d.ts", b".jsx", b".js"]),
                (b".cjs", &[b".cts", b".d.cts", b".cjs"]),
                (b".cts", &[b".cts", b".d.cts", b".cjs"]),
                (b".mjs", &[b".mts", b".d.mts", b".mjs"]),
                (b".mts", &[b".mts", b".d.mts", b".mjs"]),
            ],
        }
    }

    /// `mainFields`: the fields of a `package.json` that name the package's entry, in order.
    fn main_fields(self) -> &'static [&'static [u8]] {
        match self {
            Rules::TypeScript | Rules::Resolve => &[],
            Rules::Oxc => &[b"module", b"main"],
            Rules::Unrs => &[
                b"types",
                b"typings",
                b"fesm2020",
                b"fesm2015",
                b"esm2020",
                b"es2020",
                b"module",
                b"jsnext:main",
                b"main",
            ],
        }
    }
}

/// The fields of a `package.json` that only [`Resolver::resolve_as_require`] reads: those of [`Rules::main_fields`]
/// that TypeScript doesn't know. [`Host::parse_package_json`] keeps them too.
pub const ENTRY_FIELDS_OF_LINTERS: [&[u8]; 6] = [
    b"fesm2020",
    b"fesm2015",
    b"esm2020",
    b"es2020",
    b"module",
    b"jsnext:main",
];

/// `conditionNames` of eslint-import-resolver-typescript. `default` always matches.
const UNRS_CONDITIONS: [&[u8]; 10] = [
    b"types",
    b"import",
    b"esm2020",
    b"es2020",
    b"es2015",
    b"require",
    b"node",
    b"node-addons",
    b"browser",
    b"default",
];

/// `resolutionState`: the parameters of a lookup.
#[derive(Copy, Clone)]
struct Look<'a> {
    tracer: Option<&'a Tracer>,
    /// `esmMode`. `Esm`: Node's rules for `import`. No extension is added, and a directory doesn't
    /// resolve.
    mode: ModuleFormat,
    condition: ModeCondition,
    /// `extensionsTypeScript`: `.ts`, `.tsx`, `.mts` and `.cts` files that aren't declaration files.
    typescript: bool,
    /// `extensionsDeclaration`: `.d.ts`, `.d.mts`, `.d.cts` and `.d.*.ts` files.
    declarations: bool,
    /// `extensionsJavaScript`
    js: bool,
    /// `extensionsJson`
    json: bool,
    /// `resolutionState.extensions` has `extensionsTypeScript`, whichever kinds of file this part of the search asks
    /// for. False for the name in a `/// <reference types>` and for a configuration file.
    resolves_typescript: bool,
    /// `isConfigLookup`
    is_config_lookup: bool,
    /// `candidateEndingIsFromConfig`: the candidate's extension comes from `paths`, `typesVersions`
    /// or a `package.json` field, not from the specifier.
    ending_from_config: bool,
    outcome: &'a Outcome<'a>,
    /// Not `NodeResolutionFeaturesExports`: the `exports` of a package in `node_modules` are
    /// ignored.
    ignores_exports: bool,
    /// `NodeResolutionFeatures.AllFeatures` under `node10`, which otherwise has none of them: the reference itself
    /// specifies how to resolve it (`resolution-mode`). `GetConditions` then includes `node`.
    all_features: bool,
    /// `resolvePackageDirectoryOnly`
    resolve_package_directory_only: bool,
    /// `shouldResolveSymlink`, as far as the name that's being resolved decides it: symlinks are followed, and the name
    /// isn't a path. A file that such a name resolves to in a `node_modules` is loaded under its real path.
    resolves_symlinks: bool,
    rules: Rules,
}

impl Look<'_> {
    /// `tracer.write`
    #[inline]
    fn trace(self, code: u32, args: &[Arg<'_>]) {
        if let Some(tracer) = self.tracer {
            tracer.write(code, args);
        }
    }

    /// `extensions.String`
    fn extensions(self) -> Vec<u8> {
        let kinds: [(bool, &[u8]); 4] = [
            (self.typescript, b"TypeScript"),
            (self.js, b"JavaScript"),
            (self.declarations, b"Declaration"),
            (self.json, b"JSON"),
        ];
        let names: Vec<&[u8]> = (kinds.iter().filter(|kind| kind.0).map(|kind| kind.1)).collect();
        names.join(&b", "[..])
    }

    /// `resolutionState.mangleScopedPackageName`
    fn mangle_scoped_package_name(self, name: &[u8]) -> Vec<u8> {
        let mangled = mangle_scoped(name);
        if mangled != name {
            self.trace(6182, &[Arg::Bytes(&mangled)]);
        }
        mangled
    }

    /// `priorityExtensions`
    fn for_types(self) -> Self {
        Look {
            js: false,
            json: false,
            ..self
        }
    }

    /// `secondaryExtensions`
    fn for_the_rest(self) -> Self {
        Look {
            typescript: false,
            declarations: false,
            ..self
        }
    }

    /// Only `extensionsDeclaration`.
    fn for_declarations(self) -> Self {
        Look {
            typescript: false,
            declarations: true,
            js: false,
            json: false,
            ..self
        }
    }
}

/// The result of searching one location.
/// What a walk over the targets of an export does with those below "aot".
#[derive(Copy, Clone, PartialEq, Eq)]
enum AotTargets {
    Included,
    /// Only they are found, and "types" is skipped.
    Only,
    Skipped,
}

enum Found {
    File(Vec<u8>),
    /// `unresolved()`: explicitly resolved to nothing, which ends the search.
    Blocked,
    /// `continueSearching()`
    No,
}

impl Found {
    fn of(file: Option<Vec<u8>>) -> Found {
        file.map_or(Found::No, Found::File)
    }

    fn file(self) -> Option<Vec<u8>> {
        match self {
            Found::File(file) => Some(file),
            Found::Blocked | Found::No => None,
        }
    }
}

/// `considerPackageJson`
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
enum ConsiderPackageJson {
    No,
    Yes,
}

/// `isPattern`: the key of a target in `exports` or `imports` has a `*`.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
enum IsPattern {
    No,
    Yes,
}

/// What kind of name is resolved.
#[derive(Copy, Clone, PartialEq, Eq)]
enum RequestedName {
    /// The name in a `/// <reference types>`, which only resolves to declaration files.
    TypeReference,
    ModuleSpecifier,
}

/// `isImports`: a target is from the `imports` of a `package.json`, not from its `exports`.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
enum IsImports {
    No,
    Yes,
}

impl IsImports {
    /// The field of package.json.
    fn field(self) -> &'static [u8] {
        match self {
            IsImports::Yes => b"imports",
            IsImports::No => b"exports",
        }
    }
}

/// `module.PackageId`, with a `Name`. The texts live as long as the resolver.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub struct PackageId<'h> {
    pub name: &'h [u8],
    pub sub_module_name: &'h [u8],
    pub version: &'h [u8],
    pub peer_dependencies: &'h [u8],
}

impl PackageId<'_> {
    /// `PackageId.String`
    pub fn to_bytes(self) -> Vec<u8> {
        let (version, peers) = (self.version, self.peer_dependencies);
        match self.sub_module_name {
            b"" => [self.name, b"@", version, peers].concat(),
            sub_module_name => [self.name, b"/", sub_module_name, b"@", version, peers].concat(),
        }
    }
}

/// `module.ResolvedModule`. The paths live as long as the resolver.
#[derive(Copy, Clone, Debug)]
pub struct ResolvedModule<'h> {
    /// `ResolvedFileName`. For a declaration file of a referenced project, the source it is emitted from.
    pub file_name: &'h [u8],
    pub using_ts_extension: bool,
    /// `ResolvedUsingExtraExtensions`: the specifier ends with a content mapper's extension, and resolves to that file.
    pub using_extra_extension: bool,
    /// `Extension` is one that requires `allowArbitraryExtensions` (`GetResolutionDiagnostic`).
    pub has_arbitrary_extension: bool,
    /// It was found in a `node_modules`, judged by the path before symlinks are resolved.
    pub is_external_library_import: bool,
    /// The file with the types of a package whose `exports` only resolve to JavaScript, found by
    /// ignoring the `exports`.
    pub alternate_result: Option<&'h [u8]>,
    /// `file_name` replaces a declaration file, and `Extension` is that of the declaration file.
    pub is_project_reference_redirect: bool,
    pub package_id: Option<PackageId<'h>>,
}

/// A memo table of a resolver. Two threads may compute the same entry; they compute the same value.
enum Memo<K, V> {
    Sharded(ShardedMap<K, V>),
    /// For a resolver that only does a lookup or two, where 256 empty shards would cost more than the lookups.
    Small(Box<SmallMemo<K, V>>),
}

struct SmallMemo<K, V> {
    index_by_key: bun_threading::Guarded<FxHashMap<K, u32>>,
    values: AppendVec<V>,
}

/// Which `Memo` to make.
#[derive(Clone, Copy, PartialEq, Eq)]
enum MemoKind {
    Sharded,
    Small,
}

impl<K: std::hash::Hash + Eq, V> Memo<K, V> {
    fn new(kind: MemoKind) -> Memo<K, V> {
        match kind {
            MemoKind::Small => Memo::Small(Box::new(SmallMemo {
                index_by_key: Default::default(),
                values: AppendVec::new(),
            })),
            MemoKind::Sharded => Memo::Sharded(ShardedMap::default()),
        }
    }

    #[inline]
    fn get_ref<Q>(&self, key: &Q) -> Option<&V>
    where
        K: std::borrow::Borrow<Q>,
        Q: std::hash::Hash + Eq + ?Sized,
    {
        match self {
            Memo::Sharded(map) => map.get_ref(key),
            Memo::Small(map) => {
                let at = *map.index_by_key.lock().get(key)?;
                Some(map.values.get(at))
            }
        }
    }

    /// Does not overwrite an existing value. Returns the stored value.
    fn insert_ref(&self, key: K, value: V) -> &V {
        match self {
            Memo::Sharded(map) => map.insert_ref(key, value),
            Memo::Small(map) => {
                let mut index_by_key = map.index_by_key.lock();
                let at = *index_by_key
                    .entry(key)
                    .or_insert_with(|| map.values.push(value));
                map.values.get(at)
            }
        }
    }
}

#[derive(Copy, Clone)]
enum CachedResolution<'h> {
    Found(ResolvedModule<'h>),
    NotFound {
        /// See `Resolver::unclaimed_content_mapper_file_of`.
        unclaimed: Option<&'h [u8]>,
    },
}

impl<'h> CachedResolution<'h> {
    fn module(&self) -> Option<ResolvedModule<'h>> {
        match *self {
            CachedResolution::Found(module) => Some(module),
            CachedResolution::NotFound { .. } => None,
        }
    }
}

/// A resolver's memo tables.
struct Caches<'h> {
    packages: Memo<&'h [u8], Option<Package<'h>>>,
    dirs: Memo<&'h [u8], bool>,
    files: Memo<&'h [u8], bool>,
    /// The results of `resolve_module_name`. The key is `Resolver::redirect`, the directory, `//`, the mode as a digit, and
    /// the specifier. No directory contains `//`. For a non-relative specifier it's `first_directory_to_search`.
    resolved: Memo<&'h [u8], CachedResolution<'h>>,
    /// The length of each directory's `first_directory_to_search`.
    first_to_search: Memo<&'h [u8], usize>,
    /// `knownSymlinks.Directories`: the symlink target of a package directory in `node_modules`.
    /// `None`: it isn't a symlink.
    linked_packages: Memo<&'h [u8], Option<&'h [u8]>>,
    /// `Some` in a compile build: the text of each `package.json`, which both questions read. See `code.rs`.
    manifest_texts: Option<Memo<&'h [u8], Option<&'h [u8]>>>,
}

impl Caches<'_> {
    fn new(memo_kind: MemoKind) -> Self {
        Caches {
            packages: Memo::new(memo_kind),
            dirs: Memo::new(memo_kind),
            files: Memo::new(memo_kind),
            resolved: Memo::new(memo_kind),
            first_to_search: Memo::new(memo_kind),
            linked_packages: Memo::new(memo_kind),
            manifest_texts: None,
        }
    }
}

pub struct Resolver<'h> {
    /// Owns every path in the caches. It isn't the check's session, because the caches are useless
    /// once the program is loaded, and the caller frees them then.
    session: &'h Session,
    host: &'h dyn Host,
    options: &'h Options,
    /// Shared with its `redirected` resolvers if they see the same files on disk. The empty maps
    /// are five times 256 shards, and a project in a monorepo references hundreds of projects.
    caches: std::sync::Arc<Caches<'h>>,
    /// `resolutionState.diagnostics` of all lookups, each with the entry and the `package.json`.
    ambiguous_roots: bun_threading::Guarded<Vec<(IsImports, &'h [u8], &'h [u8]), &'h Session>>,
    /// `OriginalPath` and `ResolvedFileName` of each file found through a symlink. Only recorded
    /// when declaration files are emitted.
    links: bun_threading::Guarded<Vec<(&'h [u8], &'h [u8]), &'h Session>>,
    /// `GetCompilerOptionsWithRedirect`: one resolver per entry of `options.referenced_options`,
    /// created the first time something is resolved from a file of that project.
    redirected: Vec<std::sync::OnceLock<Resolver<'h>>>,
    /// `redirectedReference != nil`: its 1-based index in another resolver's `redirected`, or 0 if
    /// it isn't one of those.
    redirect: u32,
    /// `Some` in a compile build: what the code question needs. See `code.rs`.
    code: Option<Box<CodeState<'h>>>,
    /// The same in a resolver and its `redirected` resolvers.
    content_mappers: ContentMapperResolution<'h>,
}

/// `module.ContentMapperResolution`
#[derive(Clone)]
struct ContentMapperResolution<'h> {
    /// The options of the program, which have its `ProjectReferenceSources`.
    program: &'h Options,
    /// `allContentMapperExtensions`
    all_extensions: Vec<&'h [u8]>,
}

impl<'h> ContentMapperResolution<'h> {
    fn new(program: &'h Options) -> Self {
        let mut all_extensions = Vec::new();
        for extension in program.all_content_mapper_extensions() {
            if !all_extensions.contains(&extension) {
                all_extensions.push(extension);
            }
        }
        ContentMapperResolution {
            program,
            all_extensions,
        }
    }

    /// The longest of `all_extensions` that `path` ends with. Empty if there's none.
    fn longest_extension<'p>(&self, path: &'p [u8]) -> &'p [u8] {
        let extensions = self.all_extensions.iter().copied();
        crate::content_mapper::longest_extension(path, extensions, CaseSensitivity::Sensitive)
    }
}

/// `guessDirectorySymlinkFromFilePaths`: the real path of the symlinked directory and the path of the symlink,
/// inferred from a file at `real` that was found at `link`.
fn guess_directory_link(
    real: &[u8],
    link: &[u8],
    case_sensitivity: CaseSensitivity,
) -> Option<(Vec<u8>, Vec<u8>)> {
    let mut a: Vec<&[u8]> = strings::split(real, b"/").collect();
    let mut b: Vec<&[u8]> = strings::split(link, b"/").collect();
    // `isNodeModulesOrScopedPackageDirectory`: the symlink is an entry of such a directory, not the
    // directory itself.
    let is_node_modules_or_scope = |name: &[u8]| {
        is_same_path(name, b"node_modules", case_sensitivity) || name.starts_with(b"@")
    };
    let mut is_directory = false;
    while a.len() >= 2
        && b.len() >= 2
        && !is_node_modules_or_scope(a[a.len() - 2])
        && !is_node_modules_or_scope(b[b.len() - 2])
        && is_same_path(a[a.len() - 1], b[b.len() - 1], case_sensitivity)
    {
        a.pop();
        b.pop();
        is_directory = true;
    }
    is_directory.then(|| (a.join(&b"/"[..]), b.join(&b"/"[..])))
}

/// `symlinks.KnownSymlinks`
struct KnownSymlinks {
    /// The keys of `directories`, without the trailing separator.
    directories: FxHashSet<Vec<u8>>,
    /// `directoriesByRealpath`: `Real` of each directory, with a symlink to it.
    directories_by_realpath: Vec<(Vec<u8>, Vec<u8>)>,
    case_sensitivity: CaseSensitivity,
}

impl KnownSymlinks {
    /// `HasDirectory`
    fn has_directory(&self, symlink: &[u8]) -> bool {
        self.directories
            .contains(&*to_path(symlink, self.case_sensitivity))
    }

    /// `ProcessResolution`, `SetDirectory`. Both paths are absolute and normalized.
    fn process_resolution(&mut self, original_path: &[u8], resolved_file_name: &[u8]) {
        let case_sensitivity = self.case_sensitivity;
        let Some(pair) = guess_directory_link(resolved_file_name, original_path, case_sensitivity)
        else {
            return;
        };
        let symlink_path = to_path(&pair.1, case_sensitivity).into_owned();
        // `ContainsIgnoredPath`
        let is_ignored = [b"/node_modules/.".as_slice(), b"/.git", b".#"]
            .iter()
            .any(|ignored| strings::contains(&symlink_path, ignored));
        if !is_ignored && self.directories.insert(symlink_path) {
            self.directories_by_realpath.push(pair);
        }
    }
}

/// `GetRelativePathFromDirectory` for two absolute, normalized paths. The result is for display: a
/// `to` with a different root is returned as its `displayed_path`.
pub fn get_relative_path_from_directory(
    from_directory: &[u8],
    to: &[u8],
    case_sensitivity: CaseSensitivity,
) -> Vec<u8> {
    let (from_directory, to) = (displayed_path(from_directory), displayed_path(to));
    // `GetPathComponentsRelativeTo`
    let from_components = get_path_components(&from_directory);
    let to_components = get_path_components(&to);
    let start = (from_components.iter().zip(&to_components).enumerate())
        .take_while(|&(at, (from, to))| {
            from == to
                || (at == 0 || case_sensitivity == CaseSensitivity::Insensitive)
                    && equate_string_case_insensitive(from, to)
        })
        .count();
    if start == 0 {
        return to.to_vec();
    }
    let up = std::iter::repeat_n(&b".."[..], from_components.len() - start);
    let names: Vec<&[u8]> = up.chain(to_components[start..].iter().copied()).collect();
    names.join(&b"/"[..])
}

/// `GetOutputDeclarationFileNameWorker` for a file that a declaration file is emitted for. `output`: `declarationDir`
/// or `outDir`, then `CommonSourceDirectory` (which doesn't have to contain the file), then
/// `UseCaseSensitiveFileNames`. `None`: the file is emitted next to the source.
pub fn output_declaration_file_name(
    source: &[u8],
    output: Option<(&[u8], &[u8], CaseSensitivity)>,
) -> Option<Vec<u8>> {
    if is_declaration_file_name(source) {
        return None;
    }
    // `GetDeclarationEmitExtensionForPath`
    let extension: &[u8] = match known_extension(source) {
        b".ts" | b".tsx" | b".js" | b".jsx" => b".d.ts",
        b".mts" | b".mjs" => b".d.mts",
        b".cts" | b".cjs" => b".d.cts",
        _ => return None,
    };
    let stem = remove_file_extension(source);
    match output {
        None => Some([stem, extension].concat()),
        // `getOutputPathWithoutChangingExtension`
        Some((output_dir, common_source_directory, case_sensitivity)) => {
            let relative =
                get_relative_path_from_directory(common_source_directory, stem, case_sensitivity);
            let mut path = join(output_dir, &relative);
            path.extend_from_slice(extension);
            Some(path)
        }
    }
}

/// `GetDeclarationEmitExtensionForPath`
pub(crate) fn get_declaration_emit_extension_for_path(path: &[u8]) -> Vec<u8> {
    match known_extension(path) {
        b".mjs" | b".mts" | b".d.mts" => b".d.mts".to_vec(),
        b".cjs" | b".cts" | b".d.cts" => b".d.cts".to_vec(),
        b".ts" | b".d.ts" | b".tsx" | b".js" | b".jsx" => b".d.ts".to_vec(),
        _ => {
            let base = get_base_file_name(path);
            match strings::last_index_of_char(base, b'.') {
                Some(at) => [&b".d"[..], &base[at..], b".ts"].concat(),
                None => b".d.ts".to_vec(),
            }
        }
    }
}

const TYPED_EXTENSIONS: [(&[u8], &[u8]); 3] = [
    (b".js", b".aot.ts"),
    (b".mjs", b".aot.mts"),
    (b".cjs", b".aot.cts"),
];

pub fn typed_path_beside(javascript: &[u8]) -> Option<Vec<u8>> {
    TYPED_EXTENSIONS
        .iter()
        .find_map(|(from, to)| Some([javascript.strip_suffix(*from)?, *to].concat()))
}

pub fn javascript_path_beside(typed: &[u8]) -> Option<Vec<u8>> {
    TYPED_EXTENSIONS
        .iter()
        .find_map(|(to, from)| Some([typed.strip_suffix(*from)?, *to].concat()))
}

/// `SupportedDeclarationExtensions`, `SupportedTSImplementationExtensions`, `SupportedJSExtensionsFlat`
const SUPPORTED_DECLARATION_EXTENSIONS: [&[u8]; 3] = [b".d.ts", b".d.cts", b".d.mts"];
const SUPPORTED_TS_IMPLEMENTATION_EXTENSIONS: [&[u8]; 4] = [b".ts", b".tsx", b".mts", b".cts"];
const SUPPORTED_JS_EXTENSIONS_FLAT: [&[u8]; 4] = [b".js", b".jsx", b".mjs", b".cjs"];

/// `GetSupportedExtensions`: `SupportedTSExtensions` or `AllSupportedExtensions`. In each group the
/// first extension has priority.
pub(crate) fn supported_extensions(options: &Options) -> &'static [&'static [&'static [u8]]] {
    if options.allow_js {
        &[
            &[b".ts", b".tsx", b".d.ts", b".js", b".jsx"],
            &[b".cts", b".d.cts", b".cjs"],
            &[b".mts", b".d.mts", b".mjs"],
        ]
    } else {
        &[
            &[b".ts", b".tsx", b".d.ts"],
            &[b".cts", b".d.cts"],
            &[b".mts", b".d.mts"],
        ]
    }
}

/// The extensions `GetSupportedExtensions` adds for `extraFileExtensions`. TypeScript source plays
/// the role here that `ScriptKindDeferred` plays there: a language only the host can determine.
pub(crate) fn extra_supported_extensions<'h>(
    host: &'h dyn Host,
    options: &'h Options,
) -> impl Iterator<Item = &'h [u8]> {
    let builtins = supported_extensions(options);
    let allow_js = options.allow_js;
    (host.extra_file_extensions().iter())
        .filter(move |it| allow_js || !it.1.is_javascript())
        .map(|it| &it.0[..])
        .filter(move |it| !builtins.iter().any(|group| group.contains(it)))
        .chain(crate::content_mapper::extensions_of(
            &options.content_mappers,
        ))
}

/// `FileExtensionIs`: a path that's nothing but the extension doesn't count.
#[inline]
pub(crate) fn file_extension_is(path: &[u8], extension: &[u8]) -> bool {
    path.len() > extension.len() && ends_with(path, extension)
}

/// `FileExtensionIsOneOf`
pub(crate) fn file_extension_is_one_of(path: &[u8], extensions: &[&[u8]]) -> bool {
    (extensions.iter()).any(|e| file_extension_is(path, e))
}

/// True if the file name has a TypeScript extension, including the declaration file extensions.
pub(crate) fn has_ts_implementation_extension(path: &[u8]) -> bool {
    file_extension_is_one_of(path, &SUPPORTED_TS_IMPLEMENTATION_EXTENSIONS)
}

/// `TryExtractTSExtension`
pub(crate) fn try_extract_ts_extension(path: &[u8]) -> Option<&'static [u8]> {
    (SUPPORTED_DECLARATION_EXTENSIONS.into_iter())
        .chain(SUPPORTED_TS_IMPLEMENTATION_EXTENSIONS)
        .find(|&e| file_extension_is(path, e))
}

/// `GetImpliedNodeFormatForFile`, as far as the extension alone determines it.
pub(crate) fn format_by_extension(path: &[u8]) -> ResolutionMode {
    if file_extension_is_one_of(path, &[b".mts", b".mjs"]) {
        ResolutionMode::Import
    } else if file_extension_is_one_of(path, &[b".cts", b".cjs"]) {
        ResolutionMode::Require
    } else {
        ResolutionMode::None
    }
}

/// `extensionsToRemove`: the recognized extensions, in the order they are matched against the end
/// of a name.
const KNOWN_EXTENSIONS: [&[u8]; 12] = [
    b".d.ts", b".d.mts", b".d.cts", b".mjs", b".mts", b".cjs", b".cts", b".ts", b".js", b".tsx",
    b".jsx", b".json",
];

/// `TryGetExtensionFromPath`: the extension of `path`, if it is a recognized one. Empty otherwise.
pub(crate) fn known_extension(path: &[u8]) -> &'static [u8] {
    KNOWN_EXTENSIONS
        .into_iter()
        .find(|e| file_extension_is(path, e))
        .unwrap_or(b"")
}

/// `RemoveFileExtension`
pub fn remove_file_extension(path: &[u8]) -> &[u8] {
    &path[..path.len() - known_extension(path).len()]
}

/// `GetBaseFileName`
pub(crate) fn get_base_file_name(path: &[u8]) -> &[u8] {
    let normalized = normalize_slashes(path);
    if get_root_length(&normalized) == normalized.len() {
        return b"";
    }
    let without_separator = normalized.strip_suffix(b"/").unwrap_or(&normalized);
    let start = strings::last_index_of_char(without_separator, b'/').map_or(0, |at| at + 1);
    &path[start.max(get_root_length(without_separator))..without_separator.len()]
}

/// `IsDeclarationFileName`: the name ends in `.d.ts`, `.d.mts`, `.d.cts` or `.d.*.ts`.
pub fn is_declaration_file_name(path: &[u8]) -> bool {
    let is_separator = |byte: &u8| matches!(byte, b'/' | b'\\');
    let root_is_one_slash = path.first() == Some(&b'/') && !path.get(1).is_some_and(is_separator);
    if !root_is_one_slash || path.last().is_some_and(is_separator) {
        return !get_declaration_file_extension(path).is_empty();
    }
    if !ends_with(path, b"ts") {
        return false;
    }
    // The base name is the end of such a path, from its last separator on.
    let base = || &path[path.iter().rposition(is_separator).map_or(0, |at| at + 1)..];
    SUPPORTED_DECLARATION_EXTENSIONS
        .into_iter()
        .any(|extension| ends_with(path, extension))
        || (ends_with(path, b".ts") && strings::contains(base(), b".d."))
}

/// `GetDeclarationFileExtension`: for `a.d.b.d.json.ts` it's `.d.b.d.json.ts`, from the first `.d.`
/// on. Empty if `path` isn't a declaration file name.
pub fn get_declaration_file_extension(path: &[u8]) -> &[u8] {
    let base = get_base_file_name(path);
    if let Some(extension) =
        (SUPPORTED_DECLARATION_EXTENSIONS.into_iter()).find(|extension| base.ends_with(extension))
    {
        return extension;
    }
    match strings::index_of(base, b".d.") {
        Some(index) if base.ends_with(b".ts") => &base[index..],
        _ => b"",
    }
}

/// Whether `importer` may load the file at `path` by a `name` that it makes when it runs. Code of an installed package may load only files of its own package by their paths.
pub fn may_load_computed(importer: &[u8], name: &[u8], path: &[u8]) -> bool {
    let is_path = is_relative(name) || root_length(name) != 0 || name.starts_with(b"file:");
    let find_end_of_package = |path: &[u8]| node_module_path_parts(path).map(|parts| parts.2);
    match find_end_of_package(importer) {
        Some(end) if is_path => {
            find_end_of_package(path) == Some(end) && path[..end] == importer[..end]
        }
        Some(_) | None => true,
    }
}

/// `GetNodeModulePathParts`: the start of the first `/node_modules` in `path`, the index of the `/`
/// after it, and the end of the innermost package directory. Returns `None` if `path` isn't in a
/// package in a `node_modules`.
pub fn node_module_path_parts(path: &[u8]) -> Option<(usize, usize, usize)> {
    #[derive(Copy, Clone)]
    enum State {
        BeforeNodeModules,
        NodeModules,
        Scope,
        PackageContent,
    }
    let (mut top_level_node_modules, mut top_level_package_name, mut package_root) = (0, 0, 0);
    let mut state = State::BeforeNodeModules;
    let mut part_end = Some(0);
    while let Some(part_start) = part_end {
        part_end = path
            .get(part_start + 1..)
            .and_then(|rest| strings::index_of_char_usize(rest, b'/'))
            .map(|at| part_start + 1 + at);
        let is_node_modules = path.get(part_start + 1) == Some(&b'n')
            && path[part_start..].starts_with(b"/node_modules/");
        state = match state {
            State::BeforeNodeModules if is_node_modules => {
                top_level_node_modules = part_start;
                top_level_package_name = part_end.unwrap_or(path.len());
                State::NodeModules
            }
            State::BeforeNodeModules => State::BeforeNodeModules,
            State::NodeModules if path.get(part_start + 1) == Some(&b'@') => State::Scope,
            State::NodeModules | State::Scope => {
                package_root = part_end.unwrap_or(path.len());
                State::PackageContent
            }
            State::PackageContent if is_node_modules => State::NodeModules,
            State::PackageContent => State::PackageContent,
        };
    }
    matches!(state, State::Scope | State::PackageContent).then_some((
        top_level_node_modules,
        top_level_package_name,
        package_root,
    ))
}

/// True if the file at `path` is JavaScript, based on its name.
pub fn is_javascript(path: &[u8]) -> bool {
    file_extension_is_one_of(path, &SUPPORTED_JS_EXTENSIONS_FLAT)
}

impl<'h> Resolver<'h> {
    pub fn new(session: &'h Session, host: &'h dyn Host, options: &'h Options) -> Self {
        Self::with_tables(session, host, options, MemoKind::Sharded)
    }

    fn with_tables(
        session: &'h Session,
        host: &'h dyn Host,
        options: &'h Options,
        memo_kind: MemoKind,
    ) -> Self {
        let redirected = options
            .referenced_options
            .iter()
            .map(|_| Default::default());
        Resolver {
            session,
            host,
            options,
            caches: std::sync::Arc::new(Caches::new(memo_kind)),
            ambiguous_roots: bun_threading::Guarded::new(Vec::new_in(session)),
            links: bun_threading::Guarded::new(Vec::new_in(session)),
            // Not in an arena, so a resolver that stores nothing never creates one.
            redirected: redirected.collect(),
            redirect: 0,
            code: None,
            content_mappers: ContentMapperResolution::new(options),
        }
    }

    /// Copies `bytes` into the calling thread's arena, where it lives as long as the resolver.
    /// Meant for what's stored after a cache miss, which costs system calls anyway.
    #[inline(never)]
    pub fn keep(&self, bytes: &[u8]) -> &'h [u8] {
        if bytes.is_empty() {
            return &[];
        }
        let session: &'h Session = self.session;
        session.arena().alloc_slice_copy(bytes)
    }

    pub fn options(&self) -> &'h Options {
        self.options
    }

    /// `getRedirectForResolution`. Returns the resolver for the specifiers in the file at `path`, which has the options
    /// of the project the file belongs to, and the file to resolve them from. A declaration file that's read in place
    /// of a source resolves its specifiers the way the source does.
    pub fn redirect_for_resolution<'a>(&'a self, path: &'a [u8]) -> (&'a Resolver<'h>, &'a [u8]) {
        let options = self.options;
        // `getSourceToDtsIfSymlink`
        let if_symlink = || {
            if !options.preserve_symlinks
                || (options.project_files.as_ref()).is_none_or(|files| files.outputs.is_empty())
                || !strings::contains(path, b"/node_modules/")
            {
                return None;
            }
            options.referenced_output_dts(&self.host.realpath(path))
        };
        let file = (options.referenced_source(path))
            .or_else(|| options.referenced_output_dts(path))
            .or_else(if_symlink);
        let Some(file) = file else {
            return (self, path);
        };
        let source = &file.source;
        let project = options.referenced_projects[&file.project] as usize;
        let redirected = self.redirected[project].get_or_init(|| Resolver {
            session: self.session,
            host: self.host,
            options: &self.options.referenced_options[project],
            // See `is_dir`.
            caches: match self.options.referenced_outputs.is_empty() {
                true => std::sync::Arc::clone(&self.caches),
                false => std::sync::Arc::new(Caches::new(MemoKind::Sharded)),
            },
            ambiguous_roots: bun_threading::Guarded::new(Vec::new_in(self.session)),
            links: bun_threading::Guarded::new(Vec::new_in(self.session)),
            redirected: Vec::new(),
            redirect: 1 + project as u32,
            code: None,
            content_mappers: self.content_mappers.clone(),
        });
        (redirected, source)
    }

    /// `realPath`
    fn real_path(&self, path: &[u8], look: Look) -> Vec<u8> {
        let real = self.host.realpath(path);
        look.trace(6130, &[Arg::Path(path), Arg::Path(&real)]);
        real
    }

    /// `getOriginalAndResolvedFileName`. Returns `resolvedFileName`, or `None` if `originalPath` is empty.
    fn get_original_and_resolved_file_name(&self, file_name: &[u8], look: Look) -> Option<Vec<u8>> {
        let real = self.real_path(file_name, look);
        // `ComparePaths`. A real path that differs only in case doesn't count: the name stays as
        // written, which the program reports.
        let is_real = is_same_path(&real, file_name, self.host.case_sensitivity());
        (!is_real).then_some(real)
    }

    /// Returns the real path of `found`. `found` itself becomes `resolved.originalPath`.
    fn follow_symlink(&self, found: &[u8], look: Look) -> Vec<u8> {
        let Some(real) = self.get_original_and_resolved_file_name(found, look) else {
            return found.to_vec();
        };
        look.outcome.has_original_path.set(true);
        let link = (self.keep(found), self.keep(&real));
        self.links.lock().push(link);
        real
    }

    /// `ResolvePackageDirectory`. Returns `OriginalPath` (`None` if it's empty) and `ResolvedFileName`.
    fn resolve_package_directory(
        &self,
        module_name: &[u8],
        containing_directory: &[u8],
    ) -> Option<(Option<Vec<u8>>, Vec<u8>)> {
        let outcome = Outcome::default();
        let look = Look {
            resolve_package_directory_only: true,
            ..self.look(
                ResolutionMode::Require,
                RequestedName::ModuleSpecifier,
                &outcome,
            )
        };
        // A name that is a path names the directory itself, which is never searched for in `node_modules`.
        if is_relative(module_name) {
            let package_directory = join(containing_directory, module_name);
            if !self.is_dir(&package_directory) {
                return None;
            }
            let real = self.get_original_and_resolved_file_name(&package_directory, look);
            return Some(match real {
                Some(real) => (Some(package_directory), real),
                None => (None, package_directory),
            });
        }
        let path = (self.node_modules(module_name, containing_directory, look)).file()?;
        // `createResolvedModuleHandlingSymlink`
        let follows_links = !self.options.preserve_symlinks
            && strings::contains(&path, b"/node_modules/")
            && !is_relative(module_name);
        let real = follows_links
            .then(|| self.get_original_and_resolved_file_name(&path, look))
            .flatten();
        Some(match real {
            Some(real) => (Some(path), real),
            None => (None, path),
        })
    }

    /// `GetSymlinkCache`, `DirectoriesByRealpath`: each directory known to be a symlink target,
    /// with a symlink to it, in order. They are collected from the resolutions, and from the
    /// dependencies of the packages of the files at `emitted`.
    pub fn linked_directories<'a>(
        &self,
        emitted: impl Iterator<Item = &'a [u8]>,
    ) -> Vec<(Vec<u8>, Vec<u8>)> {
        let mut known_symlinks = KnownSymlinks {
            directories: FxHashSet::default(),
            directories_by_realpath: Vec::new(),
            case_sensitivity: self.host.case_sensitivity(),
        };
        // The imports of a file of a referenced project are resolved by the resolver of that project.
        let mut links: Vec<(&[u8], &[u8])> = self.links.lock().to_vec();
        for redirected in self.redirected.iter().filter_map(|it| it.get()) {
            links.extend(redirected.links.lock().iter().copied());
        }
        links.shared_sort();
        links.dedup();
        for (link, real) in &links {
            known_symlinks.process_resolution(&join(b"/", link), real);
        }
        let mut not_linked: Vec<Vec<u8>> = Vec::new();
        let mut seen: Vec<&[u8]> = Vec::new();
        // The directories handled so far. Thousands of files share hundreds of directories.
        let mut visited_directories: FxHashSet<&[u8]> = FxHashSet::default();
        for path in emitted {
            let file_directory = parent_directory(path);
            if !visited_directories.insert(file_directory) {
                continue;
            }
            let Some((directory, package)) = self.package_scope(file_directory) else {
                continue;
            };
            if seen.contains(&directory) {
                continue;
            }
            seen.push(directory);
            let node_modules = inside(directory, b"node_modules");
            // `GetRuntimeDependencyNames`
            for field in [
                b"dependencies".as_slice(),
                b"peerDependencies",
                b"optionalDependencies",
            ] {
                for (name, _) in get_map_value(&package.json, field) {
                    // A link to the package or to its types, next to the `package.json`.
                    let types_package_name = [b"@types/", &mangle_scoped(name)[..]].concat();
                    if known_symlinks.has_directory(&join(&node_modules, name))
                        || !name.starts_with(b"@types")
                            && known_symlinks
                                .has_directory(&join(&node_modules, &types_package_name))
                    {
                        continue;
                    }
                    match self.resolve_package_directory(name, directory) {
                        Some((Some(original_path), resolved_file_name)) => {
                            known_symlinks.process_resolution(
                                &inside(&original_path, b"package.json"),
                                &inside(&resolved_file_name, b"package.json"),
                            );
                        }
                        Some((None, resolved_file_name)) => {
                            if !not_linked.contains(&resolved_file_name) {
                                not_linked.push(resolved_file_name);
                            }
                        }
                        None => {}
                    }
                }
            }
        }
        // Without an `OriginalPath`, `CombinePaths(packageResolution.OriginalPath, "package.json")`
        // is a file in the current directory, so that directory becomes a link to the first
        // dependency that isn't linked. With several of those, Go's map order decides which is
        // first, and each one is more likely not to be, so none is recorded.
        if let [resolved_file_name] = &not_linked[..] {
            known_symlinks.process_resolution(
                &inside(&self.options.current_directory, b"package.json"),
                &inside(resolved_file_name, b"package.json"),
            );
        }
        let mut found = known_symlinks.directories_by_realpath;
        found.shared_sort();
        found
    }

    fn is_dir(&self, path: &[u8]) -> bool {
        if let Some(&known) = self.caches.dirs.get_ref(path) {
            return known;
        }
        if let Some(normalized) = normalized_for_lookup(path) {
            return self.is_dir(&normalized);
        }
        // `projectReferenceDtsFakingVfs.DirectoryExists`
        let result = self.host.is_dir(path)
            || (!self.options.referenced_outputs.is_empty()
                && (self.directory_exists_if_project_reference_decl_dir(path)
                    || self.path_through_linked_package(path).is_some_and(|real| {
                        self.directory_exists_if_project_reference_decl_dir(&real)
                    })));
        *self.caches.dirs.insert_ref(self.keep(path), result)
    }

    fn is_file(&self, path: &[u8]) -> bool {
        if let Some(&known) = self.caches.files.get_ref(path) {
            return known;
        }
        if let Some(normalized) = normalized_for_lookup(path) {
            return self.is_file(&normalized);
        }
        // Most misses are in directories that don't exist.
        let result = self.is_dir(parent_directory(path)) && self.host.is_file(path);
        *self.caches.files.insert_ref(self.keep(path), result)
    }

    fn package(&self, dir: &[u8]) -> Option<&Package<'h>> {
        let dir = strings::without_trailing_slash(dir);
        if let Some(known) = self.caches.packages.get_ref(dir) {
            return known.as_ref();
        }
        if let Some(normalized) = normalized_for_lookup(dir) {
            return self.package(&normalized);
        }
        let path = inside(dir, b"package.json");
        // `getPackageJsonInfo`: a file that can't be read or parsed is a package without fields.
        let package = self.is_file(&path).then(|| {
            let text = self.read_manifest_text(&path);
            let json =
                text.and_then(|text| (self.host).parse_package_json(self.session.arena(), &text));
            let json = json.unwrap_or(Json::Null);
            let stored_field = |name: &[u8]| Some(self.keep(json.get(name)?.as_str()?));
            Package {
                name_and_version: stored_field(b"name").zip(stored_field(b"version")),
                json: std::sync::Arc::new(json),
                peer_dependencies: Default::default(),
            }
        });
        self.caches
            .packages
            .insert_ref(self.keep(dir), package)
            .as_ref()
    }

    /// `getPackageJsonInfo`: `package`, with tracing. A directory that doesn't exist isn't logged.
    /// Every lookup is logged as a `packageJsonInfoCache` hit, because which lookup came first is
    /// only known once the log is put in order.
    fn get_package_json_info(&self, dir: &[u8], look: Look) -> Option<&Package<'h>> {
        let dir = strings::without_trailing_slash(dir);
        let package = self.package(dir);
        if look.tracer.is_some() {
            let path = inside(dir, b"package.json");
            if package.is_some() {
                look.trace(6239, &[Arg::Path(&path)]);
            } else if self.is_dir(dir) {
                look.trace(6240, &[Arg::Path(&path)]);
            }
        }
        package
    }

    /// The `package.json` in `dir`, if one exists.
    pub fn package_json(&self, dir: &[u8]) -> Option<std::sync::Arc<Json>> {
        self.package(dir)
            .map(|package| std::sync::Arc::clone(&package.json))
    }

    /// `Resolver.GetPackageScopeForPath`: the nearest `package.json` in `dir` or an ancestor
    /// directory, and its directory.
    fn package_scope<'d>(&self, dir: &'d [u8]) -> Option<(&'d [u8], &Package<'h>)> {
        ancestors(dir).find_map(|dir| Some((dir, self.package(dir)?)))
    }

    /// `resolutionState.getPackageScopeForPath`: `package_scope`, with tracing.
    fn get_package_scope_for_path<'d>(
        &self,
        dir: &'d [u8],
        look: Look,
    ) -> Option<(&'d [u8], &Package<'h>)> {
        ancestors(dir).find_map(|dir| Some((dir, self.get_package_json_info(dir, look)?)))
    }

    /// `ResolveModuleName`
    pub fn resolve_module_name(
        &self,
        spec: &[u8],
        from: &[u8],
        mode: ResolutionMode,
    ) -> Option<ResolvedModule<'h>> {
        let key = self.resolution_key(spec, from, mode);
        if let Some(&known) = self.caches.resolved.get_ref(key.as_slice()) {
            return known.module();
        }
        let outcome = Outcome::default();
        let found = match self.find_module(spec, from, mode, None, &outcome) {
            Some(module) => CachedResolution::Found(module),
            None => CachedResolution::NotFound {
                unclaimed: (outcome.unclaimed_candidate.take()).map(|path| self.keep(&path)),
            },
        };
        let known = self.caches.resolved.insert_ref(self.keep(&key), found);
        known.module()
    }

    /// The key of `Caches::resolved`. Only the directory of `from` is used.
    fn resolution_key(
        &self,
        spec: &[u8],
        from: &[u8],
        mode: ResolutionMode,
    ) -> smallvec::SmallVec<[u8; 256]> {
        let mut dir = parent_directory(from);
        if !is_relative(spec)
            && self.options.removed_module_resolution != Some(RemovedModuleResolution::Classic)
        {
            dir = self.first_directory_to_search(dir);
        }
        let mode = match mode {
            ResolutionMode::None => b"//0",
            ResolutionMode::Import => b"//1",
            ResolutionMode::Require => b"//2",
        };
        let mut key = smallvec::SmallVec::new();
        for part in [&self.redirect.to_le_bytes()[..], dir, mode, spec] {
            key.extend_from_slice(part);
        }
        key
    }

    /// The nearest of `dir` and its ancestors that has a `package.json` or a `node_modules`, or is directly in a
    /// `node_modules`. The search for a non-relative name sees nothing below it, so it has the same result from both.
    fn first_directory_to_search<'d>(&self, dir: &'d [u8]) -> &'d [u8] {
        let memo = &self.caches.first_to_search;
        if let Some(&len) = memo.get_ref(dir) {
            return &dir[..len];
        }
        let first = ancestors(dir).find_map(|it| {
            if let Some(&len) = memo.get_ref(it) {
                return Some(len);
            }
            let is_first = parent_directory(it).ends_with(b"/node_modules")
                || self.is_file(&inside(it, b"package.json"))
                || self.is_dir(&inside(it, b"node_modules"));
            is_first.then_some(it.len())
        });
        &dir[..*memo.insert_ref(self.keep(dir), first.unwrap_or(dir.len()))]
    }

    /// Records in `tracer` every step of `resolve_module_name`, also of a name whose result is cached.
    pub fn trace_module_name_resolution(
        &self,
        spec: &[u8],
        from: &[u8],
        mode: ResolutionMode,
        tracer: &Tracer,
    ) {
        self.find_module(spec, from, mode, Some(tracer), &Outcome::default());
    }

    fn find_module(
        &self,
        spec: &[u8],
        from: &[u8],
        mode: ResolutionMode,
        tracer: Option<&Tracer>,
        outcome: &Outcome,
    ) -> Option<ResolvedModule<'h>> {
        let look = self.look(mode, RequestedName::ModuleSpecifier, outcome);
        let look = Look { tracer, ..look };
        look.trace(6086, &[Arg::Bytes(spec), Arg::Path(from)]);
        self.trace_resolution_using_project_reference(look);
        let options = self.options;
        let kind = options.module_resolution.name();
        let is_specified = options.specifies_module_resolution;
        look.trace(if is_specified { 6087 } else { 6088 }, &[Arg::Bytes(kind)]);
        let found = self.resolve_node_like(spec, from, look);
        let found = found.map(|(path, alternate_result)| {
            let package_id = self.package_id_of(look);
            if tracer.is_some() {
                let (name, path) = (Arg::Bytes(spec), Arg::Path(&path));
                match package_id {
                    Some(id) => look.trace(6218, &[name, path, Arg::Bytes(&id.to_bytes())]),
                    None => look.trace(6089, &[name, path]),
                }
            }
            // `getSourceOfProjectReferenceRedirect`. Also applies when the output exists: a build
            // would first bring it up to date with the source.
            let source = self.source_of_project_reference_redirect(&path);
            let is_project_reference_redirect = source.is_some();
            ResolvedModule {
                is_project_reference_redirect,
                file_name: self.keep(&source.unwrap_or(path)),
                using_ts_extension: outcome.using_ts_extension.get(),
                using_extra_extension: outcome.using_extra_extension.get(),
                has_arbitrary_extension: outcome.arbitrary_extension.get(),
                is_external_library_import: outcome.is_external.get(),
                alternate_result: alternate_result.map(|types| self.keep(&types)),
                package_id,
            }
        });
        if found.is_none() {
            look.trace(6090, &[Arg::Bytes(spec)]);
        }
        found
    }

    /// `ResolvedModule.UnclaimedContentMapperFile` of a name that `resolve_module_name` has found to resolve to
    /// nothing: the first file that the search skipped because it has a content mapper's extension and no mapper reads
    /// it.
    pub fn unclaimed_content_mapper_file_of(
        &self,
        spec: &[u8],
        from: &[u8],
        mode: ResolutionMode,
    ) -> Option<&'h [u8]> {
        if self.options.content_mappers.is_empty() {
            return None;
        }
        let key = self.resolution_key(spec, from, mode);
        match *self.caches.resolved.get_ref(key.as_slice())? {
            CachedResolution::Found(_) => None,
            CachedResolution::NotFound { unclaimed } => unclaimed,
        }
    }

    /// `resolve_module_name`, plus `PackageId.String()`, which is `None` if `PackageId.Name` is empty.
    pub fn resolve_module_name_with_package_id(
        &self,
        spec: &[u8],
        from: &[u8],
        mode: ResolutionMode,
    ) -> Option<(ResolvedModule<'h>, Option<Vec<u8>>)> {
        let resolved = self.resolve_module_name(spec, from, mode)?;
        Some((resolved, resolved.package_id.map(PackageId::to_bytes)))
    }

    /// `traceResolutionUsingProjectReference`
    fn trace_resolution_using_project_reference(&self, look: Look) {
        if self.redirect != 0 {
            look.trace(6215, &[Arg::Path(&self.options.config_path)]);
        }
    }

    /// `resolved.packageId` of the file that `look` found, or `None` if `PackageId.Name` is empty.
    fn package_id_of(&self, look: Look) -> Option<PackageId<'h>> {
        let package_id_inputs = look.outcome.package_id.borrow();
        let (directory, found) = package_id_inputs.as_ref()?;
        let package = self.package(directory)?;
        let (name, version) = package.name_and_version.filter(|it| !it.0.is_empty())?;
        let peer_dependencies = *package.peer_dependencies.get_or_init(|| {
            let look = Look {
                tracer: None,
                ..look
            };
            self.keep(&self.read_package_json_peer_dependencies(directory, &package.json, look))
        });
        Some(PackageId {
            name,
            sub_module_name: self.keep(
                (found.strip_prefix(&directory[..]))
                    .and_then(|rest| rest.strip_prefix(b"/"))
                    .unwrap_or_default(),
            ),
            version,
            peer_dependencies,
        })
    }

    /// `resolveNodeLike`. Returns `ResolvedFileName` and `AlternateResult`.
    fn resolve_node_like(
        &self,
        spec: &[u8],
        from: &[u8],
        look: Look,
    ) -> Option<(Vec<u8>, Option<Vec<u8>>)> {
        if look.tracer.is_some() {
            // `GetConditions`
            let mut conditions: Vec<&[u8]> = vec![look.condition.name(), b"types"];
            if self.options.resolves_like_node() || look.all_features {
                conditions.push(b"node");
            }
            conditions.extend(self.options.custom_conditions.iter().map(Vec::as_slice));
            let quoted = conditions.iter().map(|it| [b"'", *it, b"'"].concat());
            let quoted: Vec<Vec<u8>> = quoted.collect();
            let mode: &[u8] = match look.mode {
                ModuleFormat::Esm => b"ESM",
                ModuleFormat::CommonJs => b"CJS",
            };
            let conditions = quoted.join(&b", "[..]);
            look.trace(6402, &[Arg::Bytes(mode), Arg::Bytes(&conditions)]);
        }
        let path = self.resolve_with(spec, from, look)?;
        // Check whether types would be found if the package's `exports` were ignored. The answer is only used for
        // JavaScript. For other files without types the search only matters for the trace.
        let is_untyped = || match look.tracer {
            Some(_) => {
                !has_ts_implementation_extension(&path) || look.outcome.arbitrary_extension.get()
            }
            None => is_javascript_file(self.host, &path),
        };
        if !(look.outcome.found_package.get()
            && !look.is_config_lookup
            && (look.all_features || self.options.has_exports_feature())
            && !look.ignores_exports
            && (look.typescript || look.declarations)
            && !is_relative(spec)
            && look.outcome.is_external.get()
            && self.condition_matches(b"import", look)
            && is_untyped())
        {
            return Some((path, None));
        }
        look.trace(6277, &[]);
        let outcome = Outcome::default();
        let without_exports = Look {
            ignores_exports: true,
            outcome: &outcome,
            ..look.for_types()
        };
        let types = self.resolve_with(spec, from, without_exports);
        // `features` has permanently lost `NodeResolutionFeaturesExports`. So if the name is a
        // target of `imports`, the specifier's `resolveNodeLike` doesn't search again.
        look.outcome.found_package.set(false);
        Some((path, types.filter(|_| outcome.is_external.get())))
    }

    /// `newResolutionState`
    fn look<'a>(
        &self,
        mode: ResolutionMode,
        requested: RequestedName,
        outcome: &'a Outcome<'a>,
    ) -> Look<'a> {
        let like_node = self.options.resolves_like_node();
        Look {
            tracer: None,
            mode: match mode {
                ResolutionMode::Import if like_node && !self.options.imports_need_no_extension => {
                    ModuleFormat::Esm
                }
                ResolutionMode::Import | ResolutionMode::Require | ResolutionMode::None => {
                    ModuleFormat::CommonJs
                }
            },
            // `GetConditions`: under bundler resolution, a mode that isn't explicitly `require` is
            // `import`.
            condition: match mode {
                ResolutionMode::None if !like_node => ModeCondition::Import,
                ResolutionMode::Import => ModeCondition::Import,
                ResolutionMode::None | ResolutionMode::Require => ModeCondition::Require,
            },
            typescript: requested == RequestedName::ModuleSpecifier,
            declarations: true,
            js: requested == RequestedName::ModuleSpecifier,
            json: requested == RequestedName::ModuleSpecifier && self.options.resolve_json_module,
            resolves_typescript: requested == RequestedName::ModuleSpecifier,
            is_config_lookup: false,
            ending_from_config: false,
            outcome,
            ignores_exports: false,
            all_features: self.options.removed_module_resolution
                == Some(RemovedModuleResolution::Node10)
                && mode != ResolutionMode::None,
            resolve_package_directory_only: false,
            resolves_symlinks: false,
            rules: Rules::TypeScript,
        }
    }

    /// The parameters of a lookup by [`Resolver::resolve_as_require`].
    fn look_as_require<'a>(&self, how: &AsRequire, outcome: &'a Outcome<'a>) -> Look<'a> {
        let (rules, condition) = match how.like {
            LinterResolver::EslintNode { .. } | LinterResolver::BesideTypeScript => {
                (Rules::Resolve, ModeCondition::Require)
            }
            // Its conditions are a set: see `condition_matches`.
            LinterResolver::EslintTypeScript { .. } => (Rules::Unrs, ModeCondition::Import),
            LinterResolver::Oxc { .. } => (Rules::Oxc, ModeCondition::Import),
        };
        Look {
            mode: ModuleFormat::CommonJs,
            condition,
            // This also skips the lookup in `@types`.
            typescript: false,
            declarations: false,
            ignores_exports: matches!(how.like, LinterResolver::EslintNode { .. }),
            all_features: false,
            rules,
            ..self.look(
                ResolutionMode::Require,
                RequestedName::ModuleSpecifier,
                outcome,
            )
        }
    }

    /// Resolves `require(spec)` in the file `from` the way eslint-import-resolver-node does, which
    /// is what eslint-plugin-import's rules use by default. It tries the path as written, then with
    /// each of `extensions`, then as a directory's entry. A package is searched for in the
    /// `node_modules` of each ancestor directory. Its entry is the first of `module`, `jsnext:main`
    /// and `main` that resolves to a file, or else its `index`. `exports`, `imports`,
    /// `typesVersions` and `paths` are ignored, and symlinks aren't resolved. A directory that an
    /// entry points to isn't treated as a package itself.
    ///
    /// Also returns the index in the `paths` of [`LinterResolver::EslintNode`] where the file was found, if it was found
    /// there.
    pub fn resolve_as_require(
        &self,
        spec: &[u8],
        from: &[u8],
        how: &AsRequire,
    ) -> Option<(Vec<u8>, Option<usize>)> {
        let outcome = Outcome {
            require_extensions: how.extensions,
            ..Outcome::default()
        };
        let look = self.look_as_require(how, &outcome);
        let from_dir = parent_directory(from);
        let (module_directories, paths): (&[&[u8]], &[&[u8]]) = match how.like {
            LinterResolver::EslintTypeScript {
                base_url,
                own_paths,
            } => {
                let found = self.require_as_unrs(spec, from_dir, base_url, own_paths, look)?;
                return Some((found, None));
            }
            LinterResolver::EslintNode {
                module_directories,
                paths,
            } => (module_directories, paths),
            LinterResolver::BesideTypeScript | LinterResolver::Oxc { .. } => {
                (&[b"node_modules"], &[])
            }
        };
        let through_paths = !matches!(how.like, LinterResolver::EslintNode { .. });
        match is_relative(spec) {
            true => {
                // `resolve`: only `.`, `..` and a specifier that ends in `/` have to be a
                // directory. `./..` can also be `../b.js`.
                let mut candidate = resolve_path(from_dir, spec);
                if matches!(spec, b"." | b"..") && !candidate.ends_with(b"/") {
                    candidate.push(b'/');
                }
                Some((self.file_or_directory(&candidate, look)?, None))
            }
            // `node:fs`
            false if strings::contains_char(spec, b':') => None,
            false => {
                if through_paths && let Some(found) = self.through_paths(spec, look) {
                    return Some((found, None));
                }
                if let LinterResolver::Oxc { base_url } = how.like {
                    if let Some(base_url) = base_url
                        && let Some(found) = self.file_or_directory(&join(base_url, spec), look)
                    {
                        return Some((found, None));
                    }
                    let own = match spec.starts_with(b"#") {
                        true => self.package_imports(spec, from_dir, look),
                        false => Found::No,
                    };
                    let own = match own {
                        Found::No => self.self_name(spec, from_dir, look),
                        found => found,
                    };
                    if !matches!(own, Found::No) {
                        return Some((own.file()?, None));
                    }
                }
                // `nodeModulesPaths` of `resolve`
                let names = module_directories.iter();
                let upwards = ancestors(from_dir)
                    .flat_map(|dir| names.clone().map(move |it| (join(dir, it), None)));
                let after = (paths.iter().enumerate()).map(|(at, it)| (it.to_vec(), Some(at)));
                let (found, at) = upwards.chain(after).find_map(|(it, at)| {
                    let found = self.is_dir(&it).then(|| self.in_modules(&it, spec, look))?;
                    (!matches!(found, Found::No)).then_some((found, at))
                })?;
                Some((found.file()?, at))
            }
        }
    }

    /// For [`LinterResolver::EslintTypeScript`]: `spec` through the `paths` of this project, which the project of the
    /// file `from` references. unrs-resolver asks each such project before the file's own one. The outer `None` means
    /// that this project has no pattern for `spec`. If it has one, the `paths` of the file's own project don't apply,
    /// whether a file is found here or not.
    pub fn resolve_through_paths_of_reference(
        &self,
        spec: &[u8],
        from: &[u8],
        how: &AsRequire,
    ) -> Option<Option<Vec<u8>>> {
        let has_pattern = || {
            let pattern = best_pattern(self.options.paths.iter(), spec);
            pattern.is_some_and(|(_, targets, _)| !targets.is_empty())
        };
        if !applies_config_as_unrs(parent_directory(from))
            || spec.starts_with(b".")
            || !has_pattern()
        {
            return None;
        }
        let outcome = Outcome {
            require_extensions: how.extensions,
            ..Outcome::default()
        };
        Some(self.through_paths(spec, self.look_as_require(how, &outcome)))
    }

    /// unrs-resolver's `require_without_parse` for [`LinterResolver::EslintTypeScript`].
    fn require_as_unrs(
        &self,
        spec: &[u8],
        from_dir: &[u8],
        base_url: Option<&[u8]>,
        own_paths: OwnPaths,
        look: Look,
    ) -> Option<Vec<u8>> {
        if applies_config_as_unrs(from_dir) {
            let through_config = match spec.starts_with(b".") {
                true => self.through_root_dirs(spec, from_dir, look),
                false => {
                    let through_paths = match own_paths {
                        OwnPaths::Applied => self.through_paths(spec, look),
                        OwnPaths::Replaced => None,
                    };
                    through_paths.or_else(|| {
                        let base_url = base_url.filter(|_| !is_rooted_disk_path(spec))?;
                        self.file_or_directory(&join(base_url, spec), look)
                    })
                }
            };
            if through_config.is_some() {
                return through_config;
            }
        }
        if is_relative(spec) {
            // Only `.` and a specifier that ends in `/` have to be a directory. `..` can also be `../b.js`.
            let mut candidate = resolve_path(from_dir, spec);
            if spec == b"." && !candidate.ends_with(b"/") {
                candidate.push(b'/');
            }
            return self.file_or_directory(&candidate, look);
        }
        if spec.starts_with(b"#") {
            return self.package_imports(spec, from_dir, look).file();
        }
        match self.self_name(spec, from_dir, look) {
            Found::No => {}
            found => return found.file(),
        }
        // `look` asks for no declarations, so this is one walk, the nearest `node_modules` first.
        self.node_modules_once(spec, from_dir, look).file()
    }

    /// `resolveNodeLikeWorker`
    fn resolve_with(&self, spec: &[u8], from: &[u8], look: Look) -> Option<Vec<u8>> {
        let from_dir = parent_directory(from);
        // `createResolvedModuleHandlingSymlink`: a file that a non-relative name resolves to in a
        // package is replaced by its real path.
        let follows_links = !self.options.preserve_symlinks && !is_relative(spec);
        let look = Look {
            resolves_symlinks: follows_links,
            ..look
        };
        let real = |found: Vec<u8>| {
            let is_in_package = strings::contains(&found, b"/node_modules/");
            look.outcome.is_external.set(is_in_package);
            // It already has one if a target of `imports` names a module and resolving that went through a symlink.
            if follows_links && is_in_package && !look.outcome.has_original_path.get() {
                self.follow_symlink(&found, look)
            } else {
                found
            }
        };
        // `tryLoadModuleUsingPathsIfEligible`: also for `/a`.
        if !path_is_relative(spec)
            && let Some(found) = self.through_paths(spec, look)
        {
            return Some(real(found));
        }
        // `tryLoadModuleUsingBaseUrl`
        if !self.options.base_url.is_empty() && !is_relative(spec) {
            let candidate = resolve_path(&self.options.base_url, spec);
            let found = match self.options.removed_module_resolution {
                Some(RemovedModuleResolution::Classic) => self.file(&candidate, look),
                Some(RemovedModuleResolution::Node10) | None => {
                    self.file_or_directory(&candidate, look)
                }
            };
            if let Some(found) = found {
                return Some(real(found));
            }
        }
        if self.options.removed_module_resolution == Some(RemovedModuleResolution::Classic) {
            return self.classic(spec, from_dir, look).map(real);
        }
        if is_relative(spec) {
            return self
                .through_root_dirs(spec, from_dir, look)
                .or_else(|| self.relative(spec, from_dir, look))
                .map(real);
        }
        // Tries each location in turn until one produces a result.
        let mut found = Found::No;
        if (look.all_features || self.options.has_imports_feature()) && spec.starts_with(b"#") {
            found = self.package_imports(spec, from_dir, look);
        }
        if let Found::No = found
            && (look.all_features
                || self.options.removed_module_resolution != Some(RemovedModuleResolution::Node10))
        {
            found = self.self_name(spec, from_dir, look);
        }
        if let Found::No = found {
            // A specifier that looks like a URI isn't in a package.
            let is_uri = strings::contains_char(spec, b':');
            if look.tracer.is_some() {
                let code = if is_uri { 6164 } else { 6098 };
                look.trace(code, &[Arg::Bytes(spec), Arg::Bytes(&look.extensions())]);
            }
            if is_uri {
                return None;
            }
            found = self.node_modules(spec, from_dir, look);
        }
        // `resolveFromTypeRoot`
        if let Found::No = found
            && look.declarations
            && let Some(roots) = &self.options.type_roots
        {
            found = Found::of(self.in_type_roots(roots, true, spec, look.for_declarations()));
        }
        found.file().map(real)
    }

    /// TypeScript 5's `classicNameResolver`, after `paths`. It looks for a file in the directory or in an ancestor. A
    /// directory is never a module, and the only part of `node_modules` it searches is `@types`.
    fn classic(&self, spec: &[u8], from_dir: &[u8], look: Look) -> Option<Vec<u8>> {
        if is_relative(spec) {
            let candidate = normalize_path_for_cjs_resolution(from_dir, spec);
            let through_root_dirs = self.through_root_dirs(spec, from_dir, look);
            return through_root_dirs.or_else(|| self.file(&candidate, look));
        }
        if let Some(found) = ancestors(from_dir).find_map(|dir| self.file(&join(dir, spec), look)) {
            return Some(found);
        }
        if !look.declarations {
            return None;
        }
        let (mangled, look) = (
            look.mangle_scoped_package_name(spec),
            look.for_declarations(),
        );
        let in_types = ancestors(from_dir).find_map(|dir| {
            let types = inside(dir, b"node_modules/@types");
            (self.is_dir(&types)).then(|| self.in_modules(&types, &mangled, look).file())?
        });
        let roots = self.options.type_roots.as_ref();
        in_types.or_else(|| self.in_type_roots(roots?, true, spec, look))
    }

    /// `loadModuleFromSelfNameReference`: a package can import what it exports, by its own name.
    fn self_name(&self, spec: &[u8], from_dir: &[u8], look: Look) -> Found {
        let Some((dir, package)) = self.get_package_scope_for_path(from_dir, look) else {
            return Found::No;
        };
        let is_unrs = look.rules == Rules::Unrs;
        let exports = package.json.get(b"exports");
        let Some(exports) = exports.filter(|e| is_unrs || !is_falsy(e)) else {
            return Found::No;
        };
        let Some(name) = package.json.get(b"name").and_then(Json::as_str) else {
            return Found::No;
        };
        let (spec, name) = (normalize_slashes(spec), normalize_slashes(name));
        let (parts, name_parts) = (get_path_components(&spec), get_path_components(&name));
        let Some(trailing_parts) = parts.strip_prefix(&name_parts[..]) else {
            return Found::No;
        };
        // `CombinePaths(".", trailingParts...)`
        let key = (trailing_parts.iter())
            .fold(b".".to_vec(), |subpath, part| combine_paths(&subpath, part));
        // What the package doesn't export under its own name isn't searched for in a `node_modules`.
        if is_unrs {
            return match self.exports(dir, exports, &key, look) {
                Found::No => Found::Blocked,
                found => found,
            };
        }
        // With `allowJs`, a project's exports may be its own JavaScript sources, which then take
        // priority over the declarations emitted from them.
        if self.options.allow_js && !strings::contains(from_dir, b"/node_modules/") {
            return self.exports(dir, exports, &key, look);
        }
        // Otherwise as in `node_modules`: a full pass for types first, then a pass for the other
        // kinds of file.
        match self.exports(dir, exports, &key, look.for_types()) {
            Found::No => self.exports(dir, exports, &key, look.for_the_rest()),
            found => found,
        }
    }

    /// The format that the `package.json` nearest to `path` declares for its `.js` files: `Import`
    /// for `"type": "module"`, `Require` for `"type": "commonjs"`.
    pub(crate) fn package_type(&self, path: &[u8]) -> ResolutionMode {
        match self.package_scope(parent_directory(path)) {
            Some((_, package)) => match package.json.get(b"type").and_then(Json::as_str) {
                Some(b"module") => ResolutionMode::Import,
                Some(b"commonjs") => ResolutionMode::Require,
                _ => ResolutionMode::None,
            },
            None => ResolutionMode::None,
        }
    }

    /// `loadSourceFileMetaData`, `PackageJsonDirectory`: the directory of the `package.json`
    /// nearest to the file at `path`.
    pub fn package_json_directory<'d>(&self, path: &'d [u8]) -> Option<&'d [u8]> {
        Some(self.package_scope(parent_directory(path))?.0)
    }

    /// `loadSourceFileMetaData`: the `package.json` nearest to the file at `path`
    /// (`PackageJsonDirectory`), if it exists and yields no `PackageJsonType`.
    pub fn package_json_without_type(&self, path: &[u8]) -> Option<Vec<u8>> {
        let (dir, package) = self.package_scope(parent_directory(path))?;
        let is_requested = self.options.resolves_like_node()
            && format_by_extension(path) == ResolutionMode::None
            || strings::contains(path, b"/node_modules/");
        let has_type_field = is_requested
            && package
                .json
                .get(b"type")
                .and_then(Json::as_str)
                .is_some_and(|specified| !specified.is_empty());
        (!has_type_field).then(|| inside(dir, b"package.json"))
    }

    /// Under `module: node16` and later: true if the file at `path` is an ECMAScript module,
    /// judging by its extension or else by the `package.json` nearest to it.
    pub fn is_ecmascript_module(&self, path: &[u8]) -> bool {
        let format = match format_by_extension(path) {
            ResolutionMode::None => self.package_type(path),
            specified => specified,
        };
        format == ResolutionMode::Import
    }

    /// `resolved.packageId = getPackageId(resolved.path, packageInfo)` for the file at `found`.
    /// `package` is `packageInfo`, the `package.json` in `directory`. `package_id_of` builds the id
    /// once the search is over, but what building it logs is logged here.
    fn get_package_id(
        &self,
        found: &[u8],
        directory: &[u8],
        package: Option<&Package<'h>>,
        look: Look,
    ) {
        let package = package.filter(|package| package.name_and_version.is_some());
        let package_id_inputs = package.map(|_| (directory.to_vec(), found.to_vec()));
        look.outcome.package_id.replace(package_id_inputs);
        if look.tracer.is_some()
            && let Some(package) = package
        {
            self.read_package_json_peer_dependencies(directory, &package.json, look);
        }
    }

    /// `readPackageJsonPeerDependencies`: `+name@version` for each peer of the package in
    /// `directory` that's installed next to it.
    fn read_package_json_peer_dependencies(
        &self,
        directory: &[u8],
        json: &Json,
        look: Look,
    ) -> Vec<u8> {
        let peers = validate_package_json_field(
            json,
            b"peerDependencies",
            b"object",
            // `IsValid`, as `Host::parse_package_json` encodes it: see there.
            |field| {
                let peers = field.as_object()?;
                let is_valid = peers.iter().enumerate().all(|(i, (name, version))| {
                    matches!(version, Json::String(_) | Json::Null)
                        && !peers[..i].iter().any(|earlier| earlier.0 == *name)
                });
                is_valid.then_some(peers)
            },
            look,
        );
        let Some(peers) = peers.filter(|peers| !peers.is_empty()) else {
            return Vec::new();
        };
        look.trace(6281, &[]);
        let real = self.real_path(directory, look);
        let mut containing = ancestors(&real);
        let Some(node_modules) = containing.find(|it| get_base_file_name(it) == b"node_modules")
        else {
            return Vec::new();
        };
        let mut names: Vec<&[u8]> = peers.iter().map(|peer| peer.0.as_slice()).collect();
        names.shared_sort_unstable();
        let mut found = Vec::new();
        for name in names {
            let Some(peer) = self.get_package_json_info(&join(node_modules, name), look) else {
                look.trace(6283, &[Arg::Bytes(name)]);
                continue;
            };
            let version = peer.json.get(b"version").and_then(Json::as_str);
            let version = version.unwrap_or_default();
            found.extend_from_slice(&[b"+", name, b"@", version].concat());
            look.trace(6282, &[Arg::Bytes(name), Arg::Bytes(version)]);
        }
        found
    }

    /// `ResolveTypeReferenceDirective`: `/// <reference types="name" />` in the file at `from`,
    /// resolved in `mode`. For an entry of `compilerOptions.types`, `from` is a file named
    /// `INFERRED_TYPES_CONTAINING_FILE`. Returns `ResolvedFileName`, `IsExternalLibraryImport` and `PackageId`, which is
    /// `None` if `PackageId.Name` is empty.
    pub fn resolve_type_reference_and_id(
        &self,
        name: &[u8],
        from: &[u8],
        mode: ResolutionMode,
        tracer: Option<&Tracer>,
    ) -> Option<(Vec<u8>, bool, Option<PackageId<'h>>)> {
        let from_dir = parent_directory(from);
        // `ResolvedTypeReferenceDirective` has no `ResolvedUsingTsExtension`.
        let outcome = Outcome::default();
        let look = self.look(mode, RequestedName::TypeReference, &outcome);
        let look = Look {
            tracer,
            resolves_symlinks: !self.options.preserve_symlinks && !is_relative(name),
            ..look
        };
        // `GetEffectiveTypeRoots`
        let from_config = self.options.type_roots.is_some();
        let roots = match &self.options.type_roots {
            Some(roots) => Cow::Borrowed(roots.as_slice()),
            None => Cow::Owned(self.options.effective_type_roots()),
        };
        if tracer.is_some() {
            let displayed_roots: Vec<Cow<'_, [u8]>> =
                roots.iter().map(|it| displayed_path(it)).collect();
            let joined = displayed_roots.join(&b","[..]);
            look.trace(
                6116,
                &[Arg::Bytes(name), Arg::Path(from), Arg::Bytes(&joined)],
            );
            self.trace_resolution_using_project_reference(look);
            match roots.is_empty() {
                true => look.trace(6122, &[]),
                false => look.trace(6121, &[Arg::Bytes(&displayed_roots.join(&b", "[..]))]),
            }
        }
        // First in the type roots, regardless of the location of the reference.
        let primary = self.in_type_roots(&roots, from_config, name, look);
        let is_primary = primary.is_some();
        let found = primary.or_else(|| {
            // Then like a module, from the location of the reference. An entry of `types` is only
            // looked up in `typeRoots`.
            if from_config && get_base_file_name(from) == INFERRED_TYPES_CONTAINING_FILE {
                look.trace(6265, &[]);
                return None;
            }
            look.trace(6125, &[Arg::Path(from_dir)]);
            if is_relative(name) {
                self.relative(name, from_dir, look)
            } else {
                self.node_modules(name, from_dir, look).file()
            }
        });
        let found = found.or_else(|| {
            let root = self.options.type_root_of_last_resort.as_ref()?;
            self.in_type_roots(std::slice::from_ref(root), false, name, look)
        });
        // `createResolvedTypeReferenceDirective`: `typesVersions` can name any file, but only a
        // TypeScript file is accepted.
        let Some(found) = found.filter(|found| has_ts_implementation_extension(found)) else {
            look.trace(6120, &[Arg::Bytes(name)]);
            return None;
        };
        let is_external = strings::contains(&found, b"/node_modules/");
        let source = self.source_of_project_reference_redirect(&found);
        // If the file's source replaces it, its real path only matters for the trace.
        let found = if self.options.preserve_symlinks || source.is_some() && tracer.is_none() {
            found
        } else {
            self.follow_symlink(&found, look)
        };
        let package_id = self.package_id_of(look);
        // `traceTypeReferenceDirectiveResult`
        if tracer.is_some() {
            let primary = Arg::Bytes(if is_primary { b"true" } else { b"false" });
            let (name, found) = (Arg::Bytes(name), Arg::Path(&found));
            match package_id {
                Some(id) => look.trace(6219, &[name, found, Arg::Bytes(&id.to_bytes()), primary]),
                None => look.trace(6119, &[name, found, primary]),
            }
        }
        Some((source.unwrap_or(found), is_external, package_id))
    }

    /// The type-root search of `resolveTypeReferenceDirective` and `resolveFromTypeRoot`. Finds a
    /// directory in one of `roots`, or with `from_config` a file.
    fn in_type_roots(
        &self,
        roots: &[Vec<u8>],
        from_config: bool,
        name: &[u8],
        look: Look,
    ) -> Option<Vec<u8>> {
        for root in roots {
            // `getCandidateFromTypeRoot`
            let candidate = if root.ends_with(b"/node_modules/@types") {
                resolve_path(root, &look.mangle_scoped_package_name(name))
            } else {
                resolve_path(root, name)
            };
            if !self.is_dir(root) {
                look.trace(6148, &[Arg::Path(root)]);
                continue;
            }
            // A name with a separator at its end can only be a directory.
            if from_config
                && !candidate.ends_with(b"/")
                && let Some(found) = self.file(&candidate, look)
            {
                if let Some(directory) = parse_node_module_from_path(&found) {
                    let package = self.get_package_json_info(directory, look);
                    self.get_package_id(&found, directory, package, look);
                }
                return Some(found);
            }
            // In a directory that doesn't exist, `loadNodeModuleFromDirectory` finds nothing and logs nothing.
            let directory = strings::without_trailing_slash(&candidate);
            if self.is_dir(directory)
                && let Some(found) = self.package_entry(directory, look)
            {
                return Some(found);
            }
        }
        None
    }

    /// `tryLoadModuleUsingPathsIfEligible`: `tryLoadModuleUsingPaths` with `compilerOptions.paths`.
    fn through_paths(&self, spec: &[u8], look: Look) -> Option<Vec<u8>> {
        if self.options.paths.is_empty() {
            return None;
        }
        look.trace(6091, &[Arg::Bytes(spec)]);
        let (pattern, targets, matched) = best_pattern(self.options.paths.iter(), spec)?;
        look.trace(6092, &[Arg::Bytes(spec), Arg::Bytes(pattern)]);
        targets.iter().find_map(|target| {
            let base = if self.options.paths_base_dir.is_empty() {
                &self.options.base_dir
            } else {
                &self.options.paths_base_dir
            };
            // unrs-resolver normalizes a target when it reads the config, which drops a separator at its end.
            let target = match look.rules {
                Rules::Unrs => strings::without_trailing_slash(target),
                Rules::TypeScript | Rules::Resolve | Rules::Oxc => target,
            };
            let filled = target.replacen(b"*", matched, 1);
            look.trace(6093, &[Arg::Bytes(target), Arg::Bytes(&filled)]);
            let candidate = resolve_path(base, &filled);
            let look = Look {
                ending_from_config: look.ending_from_config || !known_extension(target).is_empty(),
                ..look
            };
            // unrs-resolver reads the extension of a target as it reads that of a specifier.
            let exact = match look.rules {
                Rules::Unrs => None,
                Rules::TypeScript | Rules::Resolve | Rules::Oxc => {
                    self.exact_file(target, &candidate, look)
                }
            };
            exact.or_else(|| self.file_or_directory(&candidate, look))
        })
    }

    /// In `tryLoadModuleUsingPaths`: a `substitution` with an extension may name the file at `path`
    /// exactly. That file is then the result, regardless of the requested kinds of file,
    /// before the extension is interpreted.
    fn exact_file(&self, substitution: &[u8], path: &[u8], look: Look) -> Option<Vec<u8>> {
        let extension_from_substitution = known_extension(substitution);
        if extension_from_substitution.is_empty() {
            return None;
        }
        self.try_file(path, extension_from_substitution, look)
    }

    /// `tryLoadModuleUsingRootDirs`: a candidate inside one of `rootDirs` is tried there, and then
    /// at the same relative path in each of the others.
    fn through_root_dirs(&self, spec: &[u8], from_dir: &[u8], look: Look) -> Option<Vec<u8>> {
        let roots = &self.options.root_dirs;
        if roots.is_empty() {
            return None;
        }
        look.trace(6107, &[Arg::Bytes(spec)]);
        let candidate = match look.rules {
            // unrs-resolver drops a separator at the end here, so `./a/` can be `a.ts`.
            Rules::Unrs => join(from_dir, spec),
            Rules::TypeScript | Rules::Resolve | Rules::Oxc => resolve_path(from_dir, spec),
        };
        // The longest root that contains the candidate. Ties go to the first.
        let mut matched: Option<&[u8]> = None;
        for root in roots {
            let is_longest = candidate
                .strip_prefix(root.as_slice())
                .is_some_and(|rest| root == b"/" || rest.starts_with(b"/"))
                && matched.is_none_or(|m| m.len() < root.len());
            if look.tracer.is_some() {
                let answer = Arg::Bytes(if is_longest { b"true" } else { b"false" });
                let prefix = inside(root, b"");
                look.trace(6104, &[Arg::Path(&prefix), Arg::Path(&candidate), answer]);
            }
            if is_longest {
                matched = Some(root.as_slice());
            }
        }
        let matched = matched?;
        // `matchedNormalizedPrefix` ends in a slash.
        let prefix = if matched == b"/" {
            1
        } else {
            matched.len() + 1
        };
        let (prefix, suffix) = candidate.split_at(prefix);
        look.trace(6108, &[Arg::Path(&candidate), Arg::Path(prefix)]);
        look.trace(
            6109,
            &[Arg::Bytes(suffix), Arg::Path(prefix), Arg::Path(&candidate)],
        );
        if let Some(found) = self.file_or_directory(&candidate, look) {
            return Some(found);
        }
        look.trace(6110, &[]);
        for root in roots.iter().filter(|root| root.as_slice() != matched) {
            let candidate = inside(root, suffix);
            look.trace(
                6109,
                &[Arg::Bytes(suffix), Arg::Path(root), Arg::Path(&candidate)],
            );
            if let Some(found) = self.file_or_directory(&candidate, look) {
                return Some(found);
            }
        }
        look.trace(6111, &[]);
        None
    }

    /// `tryLoadModuleUsingPaths` with what `get_version_paths` returns for a `package.json`: maps
    /// `name`, a path in `dir`, and loads the result with `load`. The second argument of `load` is
    /// whether the substitution has an extension (`candidateEndingIsFromConfig`).
    fn through_types_versions(
        &self,
        (version, mapping): (&[u8], &Json),
        dir: &[u8],
        name: &[u8],
        load: &dyn Fn(&[u8], bool) -> Option<Vec<u8>>,
        look: Look,
    ) -> Option<Vec<u8>> {
        look.trace(
            6208,
            &[Arg::Bytes(version), Arg::Bytes(VERSION), Arg::Bytes(name)],
        );
        // `GetPaths`: an entry that isn't an array is skipped, and an element that isn't a string
        // counts as the empty substitution.
        let paths = (mapping.as_object()?.iter()).filter(|path| path.1.as_array().is_some());
        let (pattern, targets, matched) = best_pattern(paths, name)?;
        look.trace(6092, &[Arg::Bytes(name), Arg::Bytes(pattern)]);
        targets
            .as_array()?
            .iter()
            .map(|target| target.as_str().unwrap_or_default())
            .find_map(|target| {
                let filled = target.replacen(b"*", matched, 1);
                look.trace(6093, &[Arg::Bytes(target), Arg::Bytes(&filled)]);
                let candidate = resolve_path(dir, &filled);
                self.exact_file(target, &candidate, look)
                    .or_else(|| load(&candidate, !known_extension(target).is_empty()))
            })
    }

    /// Resolves the relative specifier `spec` from `from_dir`.
    fn relative(&self, spec: &[u8], from_dir: &[u8], look: Look) -> Option<Vec<u8>> {
        self.file_or_directory(&normalize_path_for_cjs_resolution(from_dir, spec), look)
    }

    /// `nodeLoadModuleByRelativeName` with `considerPackageJson`.
    fn file_or_directory(&self, candidate: &[u8], look: Look) -> Option<Vec<u8>> {
        self.node_load_module_by_relative_name(candidate, ConsiderPackageJson::Yes, look)
    }

    /// `nodeLoadModuleByRelativeName`. A `candidate` that ends in a slash can only be a directory.
    fn node_load_module_by_relative_name(
        &self,
        candidate: &[u8],
        consider_package_json: ConsiderPackageJson,
        look: Look,
    ) -> Option<Vec<u8>> {
        let consider_package_json = consider_package_json == ConsiderPackageJson::Yes;
        let is_traced = look.tracer.is_some();
        if is_traced {
            look.trace(
                6095,
                &[Arg::Path(candidate), Arg::Bytes(&look.extensions())],
            );
        }
        let path = strings::without_trailing_slash(candidate);
        if !has_trailing_directory_separator(candidate) {
            // Without a tracer, `is_file` finds nothing in a directory that doesn't exist.
            if is_traced {
                let parent = parent_directory(path);
                if !self.is_dir(parent) {
                    look.trace(6148, &[Arg::Path(parent)]);
                    return None;
                }
            }
            // According to the host, the file with exactly this name is a source file. For a name that TypeScript
            // knows, `a.ts` and `a.d.ts` come before `a.js`, whatever language that is.
            let is_source_file = ScriptKind::from_file_name(path).is_none()
                && self.host.script_kind(path).is_some()
                && self.is_file(path);
            let resolved_from_file = match is_source_file {
                true => Some(path.to_vec()),
                false => self.file(path, look),
            };
            if let Some(found) = resolved_from_file {
                if consider_package_json
                    && let Some(directory) = parse_node_module_from_path(&found)
                {
                    let package = self.get_package_json_info(directory, look);
                    self.get_package_id(&found, directory, package, look);
                }
                return Some(found);
            }
        }
        // Under Node's rules for `import` a directory doesn't resolve, whether it exists or not.
        if (is_traced || look.mode == ModuleFormat::CommonJs) && !self.is_dir(path) {
            look.trace(6148, &[Arg::Path(candidate)]);
            return None;
        }
        if look.mode == ModuleFormat::Esm {
            return None;
        }
        if !consider_package_json {
            return self.directory_entry(path, None, look);
        }
        self.package_entry(path, look)
    }

    /// `tryFile`: `path`, if it is a file. With `moduleSuffixes`, the first existing file among
    /// `path` with each suffix inserted before its extension. That is `extension`, which `path` ends with, if a content
    /// mapper registers it, and else the extension of `path` that TypeScript knows.
    fn try_file(&self, path: &[u8], extension: &[u8], look: Look) -> Option<Vec<u8>> {
        if path.ends_with(b"/") {
            return None;
        }
        // `tryFileLookup`. A file that no content mapper reads is skipped, and the search goes on.
        let lookup = |path: &[u8]| {
            let exists =
                self.is_file(path) || self.source_of_project_reference_redirect(path).is_some();
            if exists && let Some(unclaimed) = self.unclaimed_content_mapper_file(path, look) {
                // Otherwise only another project registers the extension.
                if (self.options.content_mapper_file_matcher).has_registered_extension(&unclaimed) {
                    look.trace(18140, &[Arg::Path(&unclaimed)]);
                    let mut first = look.outcome.unclaimed_candidate.borrow_mut();
                    first.get_or_insert(unclaimed);
                }
                return false;
            }
            look.trace(if exists { 6097 } else { 6096 }, &[Arg::Path(path)]);
            exists
        };
        let found = if self.options.module_suffixes.is_empty() {
            lookup(path).then(|| path.to_vec())
        } else {
            let extension = match self.content_mappers.all_extensions.contains(&extension) {
                true => extension,
                false => known_extension(path),
            };
            let stem = &path[..path.len() - extension.len()];
            self.options
                .module_suffixes
                .iter()
                .map(|suffix| [stem, &suffix[..], extension].concat())
                .find(|c| lookup(c))
        }?;
        // This file starts a new `resolved`.
        look.outcome.package_id.replace(None);
        look.outcome.has_original_path.set(false);
        Some(found)
    }

    /// `unclaimedContentMapperFile`: returns the name that the existing file at `path` would be loaded with, if it has
    /// a content mapper's extension and no mapper of the importing project or of a referenced project reads it.
    fn unclaimed_content_mapper_file(&self, path: &[u8], look: Look) -> Option<Vec<u8>> {
        if self.content_mappers.longest_extension(path).is_empty() {
            return None;
        }
        let loaded = self.loaded_path(path, look);
        let is_claimed = self.options.is_content_mapped(&loaded)
            || (self.content_mappers.program).is_mapped_source_of_referenced_project(&loaded);
        (!is_claimed).then_some(loaded)
    }

    /// `loadedPath`: the name that the file at `path` is loaded with, which is the real path of a file that a package
    /// name resolves to. A mapper's `include` and the sources of referenced projects match that name.
    fn loaded_path(&self, path: &[u8], look: Look) -> Vec<u8> {
        match look.resolves_symlinks && strings::contains(path, b"/node_modules/") {
            true => self.real_path(path, look),
            false => path.to_vec(),
        }
    }

    /// `tryMappedProjectReferenceSource`, if only a referenced project registers the extension of `path`. Only its mapped
    /// sources resolve with that extension. Other files resolve as if it weren't registered.
    fn try_mapped_project_reference_source(&self, path: &[u8], look: Look) -> Option<Vec<u8>> {
        let extension = self.content_mappers.longest_extension(path);
        let mut own = crate::content_mapper::extensions_of(&self.options.content_mappers);
        if extension.is_empty() || !look.resolves_typescript || own.any(|it| it == extension) {
            return None;
        }
        let stem = &path[..path.len() - extension.len()];
        let suffixes = match self.options.module_suffixes.as_slice() {
            [] => &[Vec::new()],
            suffixes => suffixes,
        };
        let mut candidates = suffixes.iter().map(|it| [stem, it, extension].concat());
        let found = candidates.find(|path| {
            if !self.is_file(path) {
                look.trace(6096, &[Arg::Path(path)]);
                return false;
            }
            let loaded = self.loaded_path(path, look);
            (self.content_mappers.program).is_mapped_source_of_referenced_project(&loaded)
        })?;
        look.trace(6097, &[Arg::Path(&found)]);
        // As in `try_file`.
        look.outcome.package_id.replace(None);
        look.outcome.has_original_path.set(false);
        look.outcome.using_extra_extension.set(true);
        Some(found)
    }

    /// `projectReferenceDtsFakingVfs.FileExists`: the source file from which a referenced project
    /// would emit the declaration file `path`. Lets a package whose `exports` point at build output
    /// be imported without building it.
    fn source_of_project_reference_redirect(&self, path: &[u8]) -> Option<Vec<u8>> {
        if self.options.referenced_outputs.is_empty()
            || !matches!(known_extension(path), b".d.ts" | b".d.mts" | b".d.cts")
        {
            return None;
        }
        self.file_exists_if_project_reference_dts(path).or_else(|| {
            // `fileOrDirectoryExistsUsingSource`
            let real = self.path_through_linked_package(path)?;
            self.file_exists_if_project_reference_dts(&real)
        })
    }

    /// `fileExistsIfProjectReferenceDts`
    fn file_exists_if_project_reference_dts(&self, path: &[u8]) -> Option<Vec<u8>> {
        // `getRedirectFromOutput(toPath(file))` compares by `tspath.Path`. A real path spells
        // drives and directories the way the system does, while `output_dir` spells them the way
        // the working directory and the configuration files do.
        let case_sensitivity = self.host.case_sensitivity();
        for (output_dir, root_dir) in &self.options.referenced_outputs {
            if !contains_path(output_dir, path, case_sensitivity) {
                continue;
            }
            let relative = get_relative_path_from_directory(output_dir, path, case_sensitivity);
            let extension = known_extension(&relative);
            let sources: &[&[u8]] = match extension {
                b".d.ts" => &[b".ts", b".tsx"],
                b".d.mts" => &[b".mts"],
                b".d.cts" => &[b".cts"],
                _ => continue,
            };
            let stem = join(root_dir, &relative[..relative.len() - extension.len()]);
            if let Some(source) = sources
                .iter()
                .map(|source| [stem.as_slice(), *source].concat())
                .find(|candidate| self.is_file(candidate))
            {
                return Some(source);
            }
        }
        None
    }

    /// `directoryExistsIfProjectReferenceDeclDir`: the output directory of a referenced project, an
    /// ancestor of it or a directory inside it.
    fn directory_exists_if_project_reference_decl_dir(&self, path: &[u8]) -> bool {
        let case_sensitivity = self.host.case_sensitivity();
        self.options
            .referenced_outputs
            .iter()
            .any(|(output_dir, _)| {
                contains_path(path, output_dir, case_sensitivity)
                    || contains_path(output_dir, path, case_sensitivity)
            })
    }

    /// `handleDirectoryCouldBeSymlink` of `ParseNodeModuleFromPath`: `path` with its package
    /// directory replaced by that directory's symlink target. `None` if it isn't in a package, or
    /// the package directory isn't a symlink.
    fn path_through_linked_package(&self, path: &[u8]) -> Option<Vec<u8>> {
        const NODE_MODULES: &[u8] = b"/node_modules/";
        let name = strings::last_index_of(path, NODE_MODULES)? + NODE_MODULES.len();
        let next_separator = |from: usize| {
            strings::index_of_char_usize(&path[from..], b'/').map_or(path.len(), |at| from + at)
        };
        let mut end = next_separator(name);
        if path[name..].starts_with(b"@") && end < path.len() {
            end = next_separator(end + 1);
        }
        let package_root = &path[..end];
        let known = self.caches.linked_packages.get_ref(package_root);
        let real = known.unwrap_or_else(|| {
            let real = Some(self.host.realpath(package_root)).filter(|real| real != package_root);
            let real = real.map(|real| self.keep(&real));
            self.caches
                .linked_packages
                .insert_ref(self.keep(package_root), real)
        });
        Some([(*real)?, &path[end..]].concat())
    }

    /// The first existing file among `stem` with each of `extensions` appended.
    fn first_file(&self, stem: &[u8], extensions: &[&[u8]], look: Look) -> Option<Vec<u8>> {
        extensions
            .iter()
            .find_map(|e| self.try_file(&[stem, *e].concat(), e, look))
    }

    /// `loadModuleFromFile`: the file that `candidate` maps to through its own extension, or else `candidate`
    /// with an extension added. A separator at its end only shows in the log.
    fn file(&self, candidate: &[u8], look: Look) -> Option<Vec<u8>> {
        let path = strings::without_trailing_slash(candidate);
        if look.rules != Rules::TypeScript {
            let named = |path: Vec<u8>| self.is_file(&path).then_some(path);
            let extensions = look.outcome.require_extensions.iter();
            let mut extended = extensions.map(|it| [path, *it].concat());
            let table = look.rules.extension_aliases();
            // `Path::extension`: a name that only starts with a `.` has none.
            let extension_len = || {
                let name = basename(path);
                let dot = strings::last_index_of_char(name, b'.').filter(|&at| at > 0);
                dot.map_or(0, |at| name.len() - at)
            };
            let (stem, extension) = match table {
                [] => (path, &b""[..]),
                _ => path.split_at(path.len() - extension_len()),
            };
            let mut aliases = table.iter();
            let aliases = aliases
                .find(|it| it.0 == extension)
                .map_or(&[][..], |it| it.1);
            let mut aliased = aliases.iter().map(|it| [stem, *it].concat());
            // The aliases of an extension come in place of the name itself, which is one of them.
            let exact = || match aliases {
                [] => named(path.to_vec()),
                _ => None,
            };
            return aliased
                .find_map(named)
                .or_else(exact)
                .or_else(|| extended.find_map(named));
        }
        if let Some(found) = self.load_module_from_file_no_implicit_extensions(candidate, look) {
            return Some(found);
        }
        // Under Node's rules for `import` no extension is added.
        if look.mode == ModuleFormat::Esm {
            return None;
        }
        self.with_extensions(path, b"", look)
    }

    /// `loadModuleFromFileNoImplicitExtensions`: the extension in the specifier is removed, and the
    /// extensions it maps to are tried in its place.
    fn load_module_from_file_no_implicit_extensions(
        &self,
        candidate: &[u8],
        look: Look,
    ) -> Option<Vec<u8>> {
        let path = strings::without_trailing_slash(candidate);
        let base = strings::last_index_of_char(path, b'/').map_or(0, |i| i + 1);
        let dot = base + strings::last_index_of_char(&path[base..], b'.')?;
        if let Some(found) = self.try_mapped_project_reference_source(path, look) {
            return Some(found);
        }
        // `SplitExtension`. `RemoveFileExtension` removes `.d.ts` as a whole.
        let extra_extension = || {
            let extra = crate::content_mapper::extensions_of(&self.options.content_mappers);
            let extra = extra.filter(|e| known_extension(path).is_empty() && path.ends_with(e));
            extra.max_by_key(|e| e.len())
        };
        let extension = SUPPORTED_DECLARATION_EXTENSIONS
            .into_iter()
            .find(|e| path.ends_with(e))
            .or_else(extra_extension)
            .unwrap_or_else(|| &path[dot..]);
        look.trace(6132, &[Arg::Path(candidate), Arg::Bytes(extension)]);
        self.with_extensions(&path[..path.len() - extension.len()], extension, look)
    }

    /// `tryAddingExtensions`: `stem` with each of the extensions that `original_extension` maps to, in
    /// a fixed order: TypeScript, declaration, JavaScript or JSON, each kind only if `look` allows it.
    /// The original extension isn't tried first.
    fn with_extensions(
        &self,
        stem: &[u8],
        original_extension: &[u8],
        look: Look,
    ) -> Option<Vec<u8>> {
        // No file is looked up in a directory that doesn't exist. Without a tracer, `is_file` takes care of that.
        if look.tracer.is_some() && !self.is_dir(parent_directory(stem)) {
            return None;
        }
        let (typescript, declaration, javascript): (&[&[u8]], &[u8], &[&[u8]]) =
            match original_extension {
                b".ts" | b".d.ts" | b".js" | b"" => {
                    (&[b".ts", b".tsx"], b".d.ts", &[b".js", b".jsx"])
                }
                b".tsx" | b".jsx" => (&[b".tsx", b".ts"], b".d.ts", &[b".jsx", b".js"]),
                b".mts" | b".d.mts" | b".mjs" => (&[b".mts"], b".d.mts", &[b".mjs"]),
                b".cts" | b".d.cts" | b".cjs" => (&[b".cts"], b".d.cts", &[b".cjs"]),
                b".json" => (&[], b".d.json.ts", &[]),
                // `./a.css` is declared by `a.d.css.ts`.
                _ => {
                    // A specifier with a content mapper's extension resolves to exactly that file. A type reference
                    // doesn't: it only resolves to a declaration file.
                    let mut extra =
                        crate::content_mapper::extensions_of(&self.options.content_mappers);
                    if look.resolves_typescript
                        && extra.any(|e| e == original_extension)
                        && let Some(found) = self.try_file(
                            &[stem, original_extension].concat(),
                            original_extension,
                            look,
                        )
                    {
                        look.outcome.using_extra_extension.set(true);
                        return Some(found);
                    }
                    let file_name = [stem, original_extension].concat();
                    if !look.declarations || is_declaration_file_name(&file_name) {
                        return None;
                    }
                    // Mappers with overlapping extensions name a declaration file by any of them: `b.part.toml` is
                    // declared by `b.d.part.toml.ts` or by `b.part.d.toml.ts`.
                    let mut extension = original_extension;
                    while !extension.is_empty() {
                        let stem = &file_name[..file_name.len() - extension.len()];
                        let declaration = [b".d", extension, b".ts"].concat();
                        let found =
                            self.try_file(&[stem, &declaration[..]].concat(), &declaration, look);
                        if found.is_some() {
                            look.outcome.arbitrary_extension.set(true);
                            return found;
                        }
                        let extra =
                            crate::content_mapper::extensions_of(&self.options.content_mappers);
                        extension = crate::content_mapper::longest_extension(
                            &extension[1..],
                            extra,
                            CaseSensitivity::Sensitive,
                        );
                    }
                    return None;
                }
            };
        let typed = if look.typescript {
            self.first_file(stem, typescript, look)
        } else {
            None
        };
        let typed = typed.or_else(|| {
            if look.declarations {
                self.try_file(&[stem, declaration].concat(), declaration, look)
            } else {
                None
            }
        });
        if let Some(found) = typed {
            // `tryExtension`
            let is_ts_extension = matches!(
                original_extension,
                b".ts" | b".d.ts" | b".tsx" | b".mts" | b".d.mts" | b".cts" | b".d.cts"
            );
            look.outcome
                .using_ts_extension
                .set(!look.ending_from_config && is_ts_extension);
            // `.d.json.ts`
            look.outcome
                .arbitrary_extension
                .set(original_extension == b".json");
            return Some(found);
        }
        if look.js
            && let Some(found) = self.first_file(stem, javascript, look)
        {
            return Some(found);
        }
        let is_json = match original_extension {
            b".json" => look.json,
            b".ts" | b".d.ts" | b".js" | b"" => look.is_config_lookup,
            _ => false,
        };
        is_json.then(|| self.try_file(&[stem, b".json"].concat(), b".json", look))?
    }

    /// `loadFileNameFromPackageJSONField`: the file at `path`, which a `package.json` names. A
    /// TypeScript or declaration file name resolves to exactly that file or to nothing, if `look`
    /// allows its kind. The extension of any other name is replaced as it is in a specifier, and
    /// none is added. `package_json_value` is the raw value in the `package.json`, before a `*` in
    /// it is substituted.
    fn named_file(&self, path: &[u8], package_json_value: &[u8], look: Look) -> Option<Vec<u8>> {
        if look.rules != Rules::TypeScript {
            return self.file_or_directory(path, look);
        }
        if path.ends_with(b"/") {
            return None;
        }
        let is_declaration = is_declaration_file_name(path);
        let is_implementation = !is_declaration && has_ts_implementation_extension(path);
        if look.typescript && is_implementation || look.declarations && is_declaration {
            let found = self.try_file(path, known_extension(path), look)?;
            let extension = try_extract_ts_extension(&found);
            // A trailing `*` matches a part of the specifier that includes the extension.
            look.outcome
                .using_ts_extension
                .set(package_json_value.ends_with(b"*") && extension.is_some());
            look.outcome.arbitrary_extension.set(extension.is_none());
            return Some(found);
        }
        if look.is_config_lookup
            && look.json
            && known_extension(path) == b".json"
            && let Some(found) = self.try_file(path, b".json", look)
        {
            return Some(found);
        }
        self.load_module_from_file_no_implicit_extensions(path, look)
    }

    /// `loadNodeModuleFromDirectory`: the file the directory `dir` resolves to, using its own
    /// `package.json`.
    fn package_entry(&self, dir: &[u8], look: Look) -> Option<Vec<u8>> {
        let package = self.get_package_json_info(dir, look);
        self.directory_entry(dir, package.map(PackageOf::Directory), look)
    }

    /// `loadNodeModuleFromDirectoryWorker`: the file the directory `candidate` resolves to, which
    /// is the file its `package.json` names or else its `index`.
    fn directory_entry(
        &self,
        candidate: &[u8],
        package: Option<PackageOf>,
        look: Look,
    ) -> Option<Vec<u8>> {
        if look.rules != Rules::TypeScript {
            let json = match package {
                Some(PackageOf::Directory(package)) => Some(&*package.json),
                Some(PackageOf::Enclosing(_)) | None => None,
            };
            let named = |field: &[u8]| {
                let entry = get_package_json_path_field(json?, field, candidate, look)?;
                let entry = strings::without_trailing_slash(&entry);
                self.node_load_module_by_relative_name(entry, ConsiderPackageJson::No, look)
            };
            let index = || self.file(&inside(candidate, b"index"), look);
            if look.rules.is_oxc_like() {
                // A `package.json` that can't be parsed ends the search.
                look.outcome.is_blocked.set(json == Some(&Json::Null));
                let mut fields = look.rules.main_fields().iter();
                return match look.outcome.is_blocked.get() {
                    true => None,
                    false => fields.find_map(|it| named(it)).or_else(index),
                };
            }
            // Only the type of a `main` that isn't a string is known (`Host::parse_package_json`), so a number
            // counts as truthy.
            let main = json
                .and_then(|it| it.get(b"main"))
                .filter(|it| matches!(it, Json::Number(_)) || !is_falsy(it));
            return (named(b"module").or_else(|| named(b"jsnext:main"))).or_else(|| {
                let found = match main {
                    Some(main) => main.as_str().and_then(|_| named(b"main").or_else(index)),
                    None => return index(),
                };
                look.outcome.is_blocked.set(found.is_none());
                found
            });
        }
        let index: &[u8] = if look.is_config_lookup {
            b"tsconfig"
        } else {
            b"index"
        };
        if let Some(of @ (PackageOf::Directory(package) | PackageOf::Enclosing(package))) = package
        {
            let version_paths = get_version_paths(&package.json, look.tracer);
            // `getPackageFile`: only the first of these fields that has a value.
            let fields: &[&[u8]] = match of {
                PackageOf::Enclosing(_) => &[],
                PackageOf::Directory(_) if look.is_config_lookup => &[b"tsconfig"],
                PackageOf::Directory(_) if look.declarations => &[b"typings", b"types", b"main"],
                PackageOf::Directory(_) => &[b"main"],
            };
            let entry = (fields.iter()).find_map(|field| {
                get_package_json_path_field(&package.json, field, candidate, look)
            });
            let package_file = entry.as_deref().unwrap_or(b"");
            let inner = Look {
                // An entry named by a package that is not `"type": "module"` may omit its
                // extension, for any importer.
                mode: match look.mode {
                    ModuleFormat::Esm
                        if package.json.get(b"type").and_then(Json::as_str) == Some(b"module") =>
                    {
                        ModuleFormat::Esm
                    }
                    ModuleFormat::Esm | ModuleFormat::CommonJs => ModuleFormat::CommonJs,
                },
                // `expandedExtensions`: `types` may name a `.ts` file even when only declaration
                // files are requested.
                typescript: look.typescript || look.declarations && !look.js,
                ending_from_config: true,
                ..look
            };
            let load = |path: &[u8], has_extension_from_config: bool| -> Option<Vec<u8>> {
                let as_named = Look {
                    ending_from_config: look.ending_from_config || has_extension_from_config,
                    ..look
                };
                self.named_file(path, package_file, as_named).or_else(|| {
                    self.node_load_module_by_relative_name(path, ConsiderPackageJson::No, inner)
                })
            };
            // `typesVersions` also apply to the entry, if it's inside the package, and to `index`
            // if there's no entry. The comparison uses the zero `ComparePathsOptions`, so it
            // ignores case on every file system.
            if let Some(paths) = version_paths
                && (entry.as_ref()).is_none_or(|entry| {
                    contains_path(candidate, entry, CaseSensitivity::Insensitive)
                })
            {
                // `GetRelativePathFromDirectory`
                let module_name = match &entry {
                    Some(entry) => get_path_components(entry)
                        .get(get_path_components(candidate).len()..)
                        .unwrap_or_default()
                        .join(&b"/"[..]),
                    None => index.to_vec(),
                };
                let found =
                    self.through_types_versions(paths, candidate, &module_name, &load, look);
                if found.is_some() {
                    return found;
                }
            }
            if let Some(entry) = &entry
                && let Some(found) = load(entry, false)
            {
                return Some(found);
            }
        }
        if look.mode == ModuleFormat::Esm {
            None
        } else {
            self.file(&inside(candidate, index), look)
        }
    }

    /// `loadModuleFromNearestNodeModulesDirectory`: types in a farther directory take priority over
    /// JavaScript in a nearer one. A specifier that the search for types finds explicitly
    /// unresolved isn't searched for again.
    fn node_modules(&self, spec: &[u8], from_dir: &[u8], look: Look) -> Found {
        if look.typescript || look.declarations {
            if look.tracer.is_some() {
                look.trace(6417, &[Arg::Bytes(&look.for_types().extensions())]);
            }
            match self.node_modules_once(spec, from_dir, look.for_types()) {
                Found::No => {}
                found => return found,
            }
        }
        if look.js || look.json {
            if look.tracer.is_some() {
                look.trace(6418, &[Arg::Bytes(&look.for_the_rest().extensions())]);
            }
            self.node_modules_once(spec, from_dir, look.for_the_rest())
        } else {
            Found::No
        }
    }

    /// `loadModuleFromNearestNodeModulesDirectoryWorker`: in each `node_modules` from `from_dir` up
    /// through its ancestors, the package and then, for types, its `@types`.
    fn node_modules_once(&self, spec: &[u8], from_dir: &[u8], look: Look) -> Found {
        for dir in ancestors(from_dir).filter(|dir| !dir.ends_with(b"/node_modules")) {
            let modules = inside(dir, b"node_modules");
            if !self.is_dir(&modules) {
                look.trace(6148, &[Arg::Path(&modules)]);
                continue;
            }
            match self.in_modules(&modules, spec, look) {
                Found::No => {}
                found => return found,
            }
            if !look.declarations {
                continue;
            }
            let types = [modules.as_slice(), b"/@types"].concat();
            if !self.is_dir(&types) {
                look.trace(6148, &[Arg::Path(&types)]);
                continue;
            }
            let mangled = look.mangle_scoped_package_name(spec);
            match self.in_modules(&types, &mangled, look.for_declarations()) {
                Found::No => {}
                found => return found,
            }
        }
        Found::No
    }

    /// `loadModuleFromSpecificNodeModulesDirectory`: `spec` in `modules`, which is a `node_modules`
    /// or the `@types` in one.
    fn in_modules(&self, modules: &[u8], spec: &[u8], look: Look) -> Found {
        let candidate = resolve_path(modules, spec);
        let candidate_directory = strings::without_trailing_slash(&candidate);
        let (name, rest) = split_package_name(spec);
        // Without `rest`, `packageInfo` is the `package.json` in `candidate`.
        let package_dir = if name.is_empty() || rest.is_empty() {
            candidate_directory.to_vec()
        } else {
            join(modules, name)
        };
        if look.resolve_package_directory_only {
            return match self.is_dir(&package_dir) {
                true => Found::File(package_dir),
                false => Found::No,
            };
        }
        let package = self.package(&package_dir);
        let is_directory = look.rules.is_oxc_like() && spec.ends_with(b"/");
        let has_exports_feature = look.all_features || self.options.has_exports_feature();
        // unrs-resolver reads `exports` whatever the `tsconfig.json` says.
        let respects_exports =
            look.rules == Rules::Unrs || has_exports_feature && !look.ignores_exports;
        let exports = package
            .and_then(|p| p.json.get(b"exports"))
            .filter(|_| respects_exports);
        // The trace shows the `getPackageJsonInfo` calls in their order: first for `candidate`,
        // even if the package's `exports` make the answer irrelevant, then for the package.
        let is_traced = look.tracer.is_some();
        let mut is_package_logged = !is_traced;
        if !rest.is_empty()
            && (exports.is_none() || is_traced)
            && let Some(nested) = self.get_package_json_info(candidate_directory, look)
        {
            if is_traced && respects_exports {
                is_package_logged = self.get_package_json_info(&package_dir, look).is_some();
            }
            // A directory inside a package that has its own `package.json` uses that one, unless
            // the package declares `exports`.
            if exports.is_none() {
                if !is_directory && let Some(found) = self.file(&candidate, look) {
                    return Found::File(found);
                }
                let own = Some(PackageOf::Directory(nested));
                if let Some(found) = self.directory_entry(candidate_directory, own, look) {
                    self.get_package_id(&found, candidate_directory, Some(nested), look);
                    return Found::File(found);
                }
                if look.rules == Rules::Unrs && look.outcome.is_blocked.get() {
                    return Found::Blocked;
                }
            }
        }
        if !is_package_logged {
            self.get_package_json_info(&package_dir, look);
        }
        if package.is_some() {
            look.outcome.found_package.set(true);
        }
        // The `exports` of a package are exhaustive: no file lookup, no directory lookup, no
        // `typesVersions`. `"exports": null` counts as absent.
        if let Some(exports) = exports
            && (look.rules.is_oxc_like() || !is_falsy(exports))
        {
            // For unrs-resolver no key of `exports` matches a directory.
            if look.rules == Rules::Unrs && is_directory {
                return Found::Blocked;
            }
            return match self.exports(&package_dir, exports, &combine_paths(b".", rest), look) {
                Found::No if look.rules.is_oxc_like() => Found::Blocked,
                found => found,
            };
        }
        let load = |candidate: &[u8], has_extension_from_config: bool| -> Option<Vec<u8>> {
            let look = Look {
                ending_from_config: look.ending_from_config || has_extension_from_config,
                ..look
            };
            let from_file =
                if (!rest.is_empty() || look.mode == ModuleFormat::CommonJs) && !is_directory {
                    self.file(candidate, look)
                } else {
                    None
                };
            // The `package.json` of the package also applies to the directories inside the package.
            let directory = strings::without_trailing_slash(candidate);
            let package_of = package.map(|it| match directory == package_dir {
                true => PackageOf::Directory(it),
                false => PackageOf::Enclosing(it),
            });
            let found = from_file
                .or_else(|| self.directory_entry(directory, package_of, look))
                .or_else(|| {
                    // Under Node's rules for `import`, a package with no entry and no `exports`
                    // still resolves to `index.js`.
                    let is_silent = rest.is_empty()
                        && package.is_some_and(|p| {
                            matches!(p.json.get(b"exports"), None | Some(Json::Null))
                        });
                    if look.mode == ModuleFormat::Esm && is_silent {
                        self.file(&inside(directory, b"index.js"), look)
                    } else {
                        None
                    }
                })?;
            self.get_package_id(&found, &package_dir, package, look);
            Some(found)
        };
        if !rest.is_empty()
            && look.rules == Rules::TypeScript
            && let Some(package) = package
            && let Some(paths) = get_version_paths(&package.json, look.tracer)
            && let Some(found) = self.through_types_versions(paths, &package_dir, rest, &load, look)
        {
            return Found::File(found);
        }
        match load(&candidate, false) {
            None if look.outcome.is_blocked.get() => Found::Blocked,
            found => Found::of(found),
        }
    }

    /// `loadModuleFromExports`: resolves `key`, which is `.` or `./sub/path`, through the `exports`
    /// of the package in `package_dir`.
    fn exports(&self, package_dir: &[u8], exports: &Json, key: &[u8], look: Look) -> Found {
        // unrs-resolver reads nothing from `exports` that has both subpaths and conditions as keys.
        if look.rules == Rules::Unrs
            && let Json::Object(entries) = exports
            && object_kind(entries) == ObjectKind::Invalid
        {
            return Found::Blocked;
        }
        if key == b"." {
            let main = match exports {
                Json::String(_) | Json::Array(_) => Some(exports),
                Json::Object(entries) if object_kind(entries) == ObjectKind::Conditions => {
                    Some(exports)
                }
                Json::Object(entries) => entries.iter().find(|e| e.0 == b".").map(|e| &e.1),
                _ => None,
            };
            if let Some(main) = main {
                return self.export_target(
                    package_dir,
                    key,
                    main,
                    b"",
                    IsPattern::No,
                    key,
                    IsImports::No,
                    look,
                );
            }
        } else if let Json::Object(entries) = exports
            && object_kind(entries) == ObjectKind::Subpaths
        {
            match self.lookup_table(package_dir, entries, key, IsImports::No, look) {
                Found::No => {}
                found => return found,
            }
        }
        look.trace(6276, &[Arg::Bytes(key), Arg::Path(package_dir)]);
        Found::No
    }

    /// `loadModuleFromExportsOrImports`: looks up `name` in `table`, the `exports` or the `imports`
    /// of the `package.json` in `package_dir`.
    fn lookup_table(
        &self,
        package_dir: &[u8],
        table: &[(Vec<u8>, Json)],
        name: &[u8],
        is_imports: IsImports,
        look: Look,
    ) -> Found {
        if !name.ends_with(b"/")
            && !strings::contains_char(name, b'*')
            && let Some((_, target)) = table.iter().find(|e| e.0 == name)
        {
            return self.export_target(
                package_dir,
                name,
                target,
                b"",
                IsPattern::No,
                name,
                is_imports,
                look,
            );
        }
        // The keys that match many names: those with one `*`, and those that end in a slash.
        let mut keys: Vec<&(Vec<u8>, Json)> = table
            .iter()
            .filter(|e| strings::count_char(&e.0, b'*') == 1 || e.0.ends_with(b"/"))
            .collect();
        keys.shared_sort_by_as_go(|a, b| compare_pattern_keys(&a.0, &b.0));
        // The first matching key is used, whatever its target resolves to.
        for (key, target) in keys {
            let (subpath, is_pattern) = if let Some(matched) = match_pattern(key, name) {
                (matched, IsPattern::Yes)
            } else if let Some(rest) = name.strip_prefix(key.as_slice()) {
                (rest, IsPattern::No)
            } else {
                continue;
            };
            return self.export_target(
                package_dir,
                name,
                target,
                subpath,
                is_pattern,
                key,
                is_imports,
                look,
            );
        }
        Found::No
    }

    /// Under `--aot` the file that "aot" names is the module for the checker too, wherever "types" stands.
    fn export_target(
        &self,
        package_dir: &[u8],
        module_name: &[u8],
        target: &Json,
        subpath: &[u8],
        is_pattern: IsPattern,
        key: &[u8],
        is_imports: IsImports,
        look: Look,
    ) -> Found {
        let walk = |aot_targets: AotTargets| {
            self.walk_export_target(
                package_dir,
                module_name,
                target,
                subpath,
                is_pattern,
                key,
                is_imports,
                look,
                aot_targets,
            )
        };
        let custom_conditions = &self.options.custom_conditions;
        let has_aot_target = custom_conditions.iter().any(|it| it == AOT_CONDITION)
            && names_condition(target, AOT_CONDITION);
        if !has_aot_target {
            return walk(AotTargets::Included);
        }
        if self.options.takes_aot_sources_last {
            return match walk(AotTargets::Skipped) {
                Found::No => walk(AotTargets::Only),
                found => found,
            };
        }
        match walk(AotTargets::Only) {
            Found::File(path) => Found::File(path),
            Found::Blocked | Found::No => walk(AotTargets::Included),
        }
    }

    /// `loadModuleFromTargetExportOrImport`. `subpath`: the text matched by the `*` of `key` if
    /// `is_pattern`, or else the text after `key`.
    fn walk_export_target<'j>(
        &self,
        package_dir: &[u8],
        module_name: &[u8],
        mut target: &'j Json,
        subpath: &[u8],
        is_pattern: IsPattern,
        key: &[u8],
        is_imports: IsImports,
        look: Look,
        aot_targets: AotTargets,
    ) -> Found {
        /// An object or an array whose targets are being searched.
        enum Entered<'a> {
            /// The condition whose target is being searched, and those after it.
            Conditions(&'a [u8], std::slice::Iter<'a, (Vec<u8>, Json)>),
            Targets(std::slice::Iter<'a, Json>),
        }
        let field = is_imports.field();
        let next_target = |entered: &mut Entered<'j>| -> Option<&'j Json> {
            match entered {
                Entered::Conditions(condition, rest) => {
                    for (next, target) in rest.by_ref() {
                        let is_skipped = match aot_targets {
                            AotTargets::Included => false,
                            AotTargets::Only => next == b"types" || next.starts_with(b"types@"),
                            AotTargets::Skipped => next == AOT_CONDITION,
                        };
                        if !is_skipped && self.condition_matches(next, look) {
                            look.trace(6403, &[Arg::Bytes(field), Arg::Bytes(next)]);
                            *condition = next.as_slice();
                            return Some(target);
                        }
                        look.trace(6405, &[Arg::Bytes(next)]);
                    }
                    look.trace(6416, &[]);
                    None
                }
                Entered::Targets(rest) => {
                    let next = rest.next();
                    if next.is_none() {
                        look.trace(6275, &[Arg::Path(package_dir), Arg::Bytes(module_name)]);
                    }
                    next
                }
            }
        };
        /// For unrs-resolver, a string that resolves to nothing.
        #[derive(Copy, Clone, PartialEq, Eq)]
        enum Failure {
            /// Not a path in the package, or for `imports` not a package either.
            InvalidTarget,
            /// A package that `imports` names.
            PackageNotFound,
        }
        let mut failure: Option<Failure> = None;
        // Outermost first. An explicit stack, because the decoder accepts 10000 levels, which Go
        // handles by growing its stack.
        let mut entered: SmallVec<[Entered<'j>; 4]> = SmallVec::new();
        loop {
            // Descend to a target that has no nested targets.
            let found = loop {
                let mut inner = match target {
                    Json::Object(conditions) => {
                        look.trace(6413, &[]);
                        Entered::Conditions(b"", conditions.iter())
                    }
                    Json::Array(targets) => {
                        if look.rules == Rules::Unrs && targets.is_empty() {
                            failure = Some(Failure::InvalidTarget);
                            break Found::No;
                        }
                        Entered::Targets(targets.iter())
                    }
                    _ => {
                        let found = self.plain_export_target(
                            package_dir,
                            module_name,
                            target,
                            subpath,
                            is_pattern,
                            key,
                            is_imports,
                            look,
                        );
                        if let (Rules::Unrs, Found::No, Json::String(name)) =
                            (look.rules, &found, target)
                        {
                            let is_package = is_imports == IsImports::Yes && !is_relative(name);
                            failure = Some(match is_package {
                                true => Failure::PackageNotFound,
                                false => Failure::InvalidTarget,
                            });
                        }
                        break found;
                    }
                };
                match next_target(&mut inner) {
                    Some(next) => target = next,
                    None => break Found::No,
                }
                entered.push(inner);
            };
            // Only an array goes on after a failure, with its next target. After its last target, the failure goes on
            // outwards, unless it is a package that isn't found, which counts as a target that selects nothing.
            if let Some(kind) = failure.take() {
                let next = loop {
                    match entered.last_mut() {
                        None => return Found::Blocked,
                        Some(Entered::Conditions(..)) => {}
                        Some(Entered::Targets(rest)) => match rest.next() {
                            Some(next) => break Some(next),
                            None if kind == Failure::PackageNotFound => break None,
                            None => {}
                        },
                    }
                    entered.pop();
                };
                if let Some(next) = next {
                    target = next;
                    continue;
                }
                entered.pop();
            }
            let is_below_aot = || {
                entered.iter().any(|it| {
                    matches!(it, Entered::Conditions(condition, _) if *condition == AOT_CONDITION)
                })
            };
            if aot_targets == AotTargets::Only && matches!(found, Found::File(_)) && !is_below_aot()
            {
                return Found::No;
            }
            // Back out to the innermost entry that has another target to try. A result ends the search.
            loop {
                let Some(innermost) = entered.last_mut() else {
                    return found;
                };
                if let Found::No = found {
                    if let Entered::Conditions(condition, _) = innermost {
                        look.trace(6415, &[Arg::Bytes(condition)]);
                    }
                    if let Some(next) = next_target(innermost) {
                        target = next;
                        break;
                    }
                } else if let Entered::Conditions(condition, _) = innermost {
                    if let Found::File(_) = found {
                        look.trace(6414, &[Arg::Bytes(condition)]);
                    }
                    look.trace(6416, &[]);
                }
                entered.pop();
            }
        }
    }

    /// `loadModuleFromTargetExportOrImport`, for a `target` that's neither an object nor an array.
    fn plain_export_target(
        &self,
        package_dir: &[u8],
        module_name: &[u8],
        target: &Json,
        subpath: &[u8],
        is_pattern: IsPattern,
        key: &[u8],
        is_imports: IsImports,
        look: Look,
    ) -> Found {
        let field = is_imports.field();
        match target {
            Json::String(target_string) => {
                let is_pattern = is_pattern == IsPattern::Yes;
                // A subpath can only be appended to a directory.
                if !is_pattern && !subpath.is_empty() && !target_string.ends_with(b"/") {
                    look.trace(6275, &[Arg::Path(package_dir), Arg::Bytes(module_name)]);
                    return Found::No;
                }
                let filled = if is_pattern {
                    strings::replace_owned(target_string, b"*", subpath)
                } else {
                    [&target_string[..], subpath].concat()
                };
                if !target_string.starts_with(b"./") {
                    // In `imports` the target may be a module name, which is resolved from the
                    // directory of the `package.json`.
                    if is_imports == IsImports::Yes
                        && !target_string.starts_with(b"../")
                        && !is_rooted_disk_path(target_string)
                    {
                        if !bun_core::StackCheck::init().is_safe_to_recurse() {
                            look.outcome.is_out_of_stack.set(true);
                            return Found::Blocked;
                        }
                        if look.tracer.is_some() {
                            let (name, from) = (Arg::Bytes(&filled), inside(package_dir, b""));
                            look.trace(6404, &[Arg::Bytes(field), Arg::Bytes(key), name]);
                            look.trace(6086, &[name, Arg::Path(&from)]);
                        }
                        // unrs-resolver's `package_resolve`: nothing in the `tsconfig.json` applies to the target.
                        if look.rules == Rules::Unrs {
                            return self.node_modules_once(&filled, package_dir, look);
                        }
                        let from = inside(package_dir, b"package.json");
                        return match self.resolve_node_like(&filled, &from, look) {
                            Some(found) => Found::File(found.0),
                            None if look.outcome.is_out_of_stack.get() => Found::Blocked,
                            None => Found::No,
                        };
                    }
                    look.trace(6275, &[Arg::Path(package_dir), Arg::Bytes(module_name)]);
                    return Found::No;
                }
                // The target must stay inside the package and outside the packages nested in it.
                let escapes_package = |path: &[u8], parts_before: usize| {
                    let path = normalize_slashes(path);
                    let parts = get_path_components(&path);
                    let mut parts = parts.iter().skip(parts_before);
                    parts.any(|part| matches!(*part, b".." | b"." | b"node_modules"))
                };
                // `partsAfterFirst`: those after the root, which is empty, and the `.`.
                if escapes_package(target_string, 2) || escapes_package(subpath, 0) {
                    look.trace(6275, &[Arg::Path(package_dir), Arg::Bytes(module_name)]);
                    return Found::No;
                }
                look.trace(
                    6404,
                    &[Arg::Bytes(field), Arg::Bytes(key), Arg::Bytes(&filled)],
                );
                let named = match look.rules {
                    // unrs-resolver drops a separator at the end, so the target can be a file or a directory.
                    Rules::Unrs => join(package_dir, &filled),
                    Rules::TypeScript | Rules::Resolve | Rules::Oxc => {
                        resolve_path(package_dir, &filled)
                    }
                };
                // A separator at the end: a directory, which is no file.
                if named.ends_with(b"/") {
                    return Found::No;
                }
                let input = self.input_file_for(&named, subpath, package_dir, is_imports, look);
                let found = match input {
                    // unrs-resolver takes the first target that a condition selects, whether the file exists or not.
                    Found::No => match self.named_file(&named, target_string, look) {
                        None if look.rules == Rules::Unrs => Found::Blocked,
                        found => Found::of(found),
                    },
                    found => found,
                };
                let path: Option<&[u8]> = match &found {
                    Found::File(file) => Some(file),
                    Found::Blocked => Some(b""),
                    Found::No => None,
                };
                if let Some(path) = path {
                    self.get_package_id(path, package_dir, self.package(package_dir), look);
                }
                found
            }
            // For unrs-resolver a `null` is a target that selects nothing, so the next condition is tried.
            Json::Null if look.rules == Rules::Unrs => Found::No,
            Json::Null => {
                look.trace(6274, &[Arg::Path(package_dir), Arg::Bytes(module_name)]);
                Found::Blocked
            }
            _ => {
                look.trace(6275, &[Arg::Path(package_dir), Arg::Bytes(module_name)]);
                Found::No
            }
        }
    }

    /// `tryLoadInputFileForPath`: `path`, which the `exports` or the `imports` of the
    /// `package.json` in `package_dir` resolve to, may be an output that the project itself emits
    /// to `outDir` or `declarationDir`. It is then mapped to the input file it is emitted from.
    /// `entry`: the text matched by the `*` of the key, or the text after the key.
    fn input_file_for(
        &self,
        path: &[u8],
        entry: &[u8],
        package_dir: &[u8],
        is_imports: IsImports,
        look: Look,
    ) -> Found {
        let options = self.options;
        let case_sensitivity = self.host.case_sensitivity();
        if look.rules.is_oxc_like()
            || options.out_dir.is_empty() && options.declaration_dir.is_empty()
            || strings::contains(path, b"/node_modules/")
            || options.has_config_file
                && !contains_path(package_dir, &options.base_dir, case_sensitivity)
        {
            return Found::No;
        }
        let root_dir = if !options.root_dir.is_empty() {
            options.root_dir.as_slice()
        } else if options.has_config_file {
            options.base_dir.as_slice()
        } else {
            let entry = if entry.is_empty() { b"." } else { entry };
            self.ambiguous_roots.lock().push((
                is_imports,
                self.keep(entry),
                self.keep(&inside(package_dir, b"package.json")),
            ));
            return Found::Blocked;
        };
        // `resolutionState.extensions`: all kinds of file, regardless of the kinds this pass of the
        // search requests.
        let look = Look {
            typescript: true,
            declarations: true,
            js: true,
            json: self.options.resolve_json_module,
            ..look
        };
        // `getOutputDirectoriesForBaseDirectory`
        let mut output_dirs = vec![options.declaration_dir.as_slice()];
        if options.out_dir != options.declaration_dir {
            output_dirs.push(options.out_dir.as_slice());
        }
        for dir in output_dirs {
            if dir.is_empty() || !contains_path(dir, path, case_sensitivity) {
                continue;
            }
            let input = join(root_dir, path.get(dir.len() + 1..).unwrap_or(b""));
            let output_extension = known_extension(&input);
            // `GetPossibleOriginalInputExtensionForExtension`
            let extensions: &[&[u8]] = match output_extension {
                b".mjs" | b".d.mts" => &[b".mts", b".mjs"],
                b".cjs" | b".d.cts" => &[b".cts", b".cjs"],
                b".js" | b".json" | b".d.ts" => &[b".tsx", b".ts", b".jsx", b".js"],
                _ => continue,
            };
            let stem = &input[..input.len() - output_extension.len()];
            for extension in extensions {
                let candidate = [stem, *extension].concat();
                if self.is_file(&candidate)
                    && let Some(found) = self.named_file(&candidate, b"", look)
                {
                    return Found::File(found);
                }
            }
        }
        Found::No
    }

    /// `ResolutionDiagnostics` of all lookups, deduplicated: 2209 2210.
    pub fn resolution_problems(&self) -> Vec<crate::verify::Problem> {
        let mut roots = self.ambiguous_roots.lock().to_vec();
        roots.shared_sort();
        roots.dedup();
        roots
            .iter()
            .map(|&(is_imports, entry, package_json)| {
                crate::verify::Problem::new(
                    match is_imports {
                        IsImports::Yes => 2210,
                        IsImports::No => 2209,
                    },
                    &[entry, &displayed_path(package_json)],
                    crate::verify::ConfigLocation::Nowhere,
                )
            })
            .collect()
    }

    /// `conditionMatches` against the conditions `GetConditions` returns, which include `types`.
    fn condition_matches(&self, condition: &[u8], look: Look) -> bool {
        if look.rules == Rules::Unrs {
            return UNRS_CONDITIONS.contains(&condition);
        }
        condition == b"default"
            || condition == look.condition.name()
            || condition == b"node" && (self.options.resolves_like_node() || look.all_features)
            || self
                .options
                .custom_conditions
                .iter()
                .any(|c| c == condition)
            || look.rules != Rules::Oxc
                && (condition == b"types" || is_applicable_versioned_types_key(condition))
    }

    /// `loadModuleFromImports`: `#name`, through the `imports` of the nearest `package.json`.
    fn package_imports(&self, spec: &[u8], from_dir: &[u8], look: Look) -> Found {
        if spec == b"#"
            || spec.starts_with(b"#/")
                && self.options.module_resolution == ModuleResolutionKind::Node16
        {
            look.trace(6272, &[Arg::Bytes(spec)]);
            return Found::No;
        }
        let Some((dir, package)) = self.get_package_scope_for_path(from_dir, look) else {
            look.trace(6270, &[Arg::Path(from_dir)]);
            return Found::No;
        };
        let Some(imports) = package.json.get(b"imports").and_then(Json::as_object) else {
            look.trace(6273, &[Arg::Path(dir)]);
            return Found::No;
        };
        let found = self.lookup_table(dir, imports, spec, IsImports::Yes, look);
        if let Found::No = found {
            look.trace(6271, &[Arg::Bytes(spec), Arg::Path(dir)]);
        }
        found
    }
}

/// `ResolveConfig`. Whatever the lookup caches stays in `session`.
pub fn resolve_config(
    host: &dyn Host,
    session: &Session,
    module_name: &[u8],
    containing_file: &[u8],
) -> Option<Vec<u8>> {
    let options = Options {
        module_resolution: ModuleResolutionKind::NodeNext,
        resolve_package_json_exports: true,
        resolve_package_json_imports: true,
        ..Default::default()
    };
    let resolver = Resolver::with_tables(session, host, &options, MemoKind::Small);
    let outcome = Outcome::default();
    let look = Look {
        typescript: false,
        declarations: false,
        js: false,
        json: true,
        resolves_typescript: false,
        is_config_lookup: true,
        ..resolver.look(
            ResolutionMode::Require,
            RequestedName::ModuleSpecifier,
            &outcome,
        )
    };
    resolver.resolve_with(module_name, containing_file, look)
}

/// `ResolvePackageDirectory` under `moduleResolution: bundler`: returns the real directory of the package `name`. A
/// `name` that is a path is relative to the directory of `containing_file`, and any other is found in a `node_modules`
/// above it. Whatever the lookup caches stays in `session`.
pub(crate) fn resolve_package_directory(
    host: &dyn Host,
    session: &Session,
    name: &[u8],
    containing_file: &[u8],
) -> Option<Vec<u8>> {
    let options = Options::default();
    let resolver = Resolver::with_tables(session, host, &options, MemoKind::Small);
    let found = resolver.resolve_package_directory(name, parent_directory(containing_file))?;
    Some(found.1)
}

/// Maps every character that `unicode.SimpleFold` reaches from `c` (the ones that differ from it
/// only in case) to the same character.
fn simple_fold(c: char) -> char {
    /// A mapping to several characters isn't a simple one.
    fn simple(mut mapped: impl Iterator<Item = char>, unmapped: char) -> char {
        match (mapped.next(), mapped.next()) {
            (Some(only), None) => only,
            _ => unmapped,
        }
    }
    // `caseOrbit`: the dotted capital `I` and the dotless small `i` don't fold with anything.
    if matches!(c, '\u{130}' | '\u{131}') {
        return c;
    }
    let upper = simple(c.to_uppercase(), c);
    simple(upper.to_lowercase(), upper)
}

/// `EquateStringCaseInsensitive`, which is `strings.EqualFold`.
pub fn equate_string_case_insensitive(a: &[u8], b: &[u8]) -> bool {
    match a.is_ascii() && b.is_ascii() {
        true => strings::eql_case_insensitive_ascii_check_length(a, b),
        false => a.chars().map(simple_fold).eq(b.chars().map(simple_fold)),
    }
}

/// `CaseSensitivity.ContainsPath`: `child` equals `parent` or is inside it.
pub fn contains_path(parent: &[u8], child: &[u8], case_sensitivity: CaseSensitivity) -> bool {
    if case_sensitivity == CaseSensitivity::Insensitive && !(parent.is_ascii() && child.is_ascii())
    {
        let (parent, child) = (
            to_file_name_lower_case(parent),
            to_file_name_lower_case(child),
        );
        return contains_path(&parent, &child, CaseSensitivity::Sensitive);
    }
    let Some(start) = child.get(..parent.len()) else {
        return false;
    };
    let is_same = match case_sensitivity {
        CaseSensitivity::Sensitive => start == parent,
        CaseSensitivity::Insensitive => start.eq_ignore_ascii_case(parent),
    };
    is_same
        && (child.len() == parent.len() || parent.ends_with(b"/") || child[parent.len()] == b'/')
}

/// `IsFalsy` for a value in a `package.json`.
fn is_falsy(json: &Json) -> bool {
    match json {
        Json::Null | Json::Bool(false) => true,
        Json::String(text) => text.is_empty(),
        Json::Number(number) => *number == 0.0,
        _ => false,
    }
}

/// `objectKind`
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(crate) enum ObjectKind {
    Subpaths,
    Conditions,
    Imports,
    Invalid,
}

/// `initObjectKind`: classifies the keys of an object in `exports` or `imports`.
pub(crate) fn object_kind(entries: &[(Vec<u8>, Json)]) -> ObjectKind {
    let (mut seen_dot, mut seen_hash, mut seen_other) = (false, false, false);
    for (key, _) in entries {
        match key.first() {
            None => continue,
            Some(b'.') => seen_dot = true,
            Some(b'#') => seen_hash = true,
            Some(_) => seen_other = true,
        }
        if seen_other && (seen_dot || seen_hash) {
            return ObjectKind::Invalid;
        }
    }
    if seen_dot {
        ObjectKind::Subpaths
    } else if seen_hash {
        ObjectKind::Imports
    } else {
        ObjectKind::Conditions
    }
}

/// `JSONValueType.String`
fn json_type(json: &Json) -> &'static [u8] {
    match json {
        Json::Null => b"null",
        Json::Bool(_) => b"boolean",
        Json::Number(_) => b"number",
        Json::String(_) => b"string",
        Json::Array(_) => b"array",
        Json::Object(_) => b"object",
    }
}

/// `Expected.Value` of the `map[string]string` field `name` of the `package.json` `json`, whether
/// or not it's `Valid`. If it isn't, the last name can appear twice.
fn get_map_value<'j>(json: &'j Json, name: &[u8]) -> &'j [(Vec<u8>, Json)] {
    let fields = json.as_object().unwrap_or_default().iter();
    (fields.filter(|field| field.0 == name))
        .find_map(|field| field.1.as_object())
        .unwrap_or_default()
}

/// `validatePackageJSONField`: the field `name` of the `package.json` `json`, if `read` accepts it
/// as a value of the type `expected`.
fn validate_package_json_field<'j, T>(
    json: &'j Json,
    name: &[u8],
    expected: &[u8],
    read: impl Fn(&'j Json) -> Option<T>,
    look: Look,
) -> Option<T> {
    let field = json.get(name);
    let valid = field.and_then(read);
    if valid.is_none() {
        trace_invalid_package_json_field(name, expected, field, look);
    }
    valid
}

/// Writes what `validatePackageJSONField` logs about the field `name` if it's missing, or if its
/// value `field` isn't of the type `expected`.
fn trace_invalid_package_json_field(
    name: &[u8],
    expected: &[u8],
    field: Option<&Json>,
    look: Look,
) {
    let name = Arg::Bytes(name);
    if let Some(field) = field {
        look.trace(
            6105,
            &[name, Arg::Bytes(expected), Arg::Bytes(json_type(field))],
        );
    }
    look.trace(6100, &[name]);
}

/// `getPackageJSONPathField`: the path that the field `name` of the `package.json` in `dir` names.
fn get_package_json_path_field(
    json: &Json,
    name: &[u8],
    dir: &[u8],
    look: Look,
) -> Option<Vec<u8>> {
    let value = validate_package_json_field(json, name, b"string", Json::as_str, look)?;
    if value.is_empty() {
        look.trace(6220, &[Arg::Bytes(name)]);
        return None;
    }
    let path = resolve_path(dir, value);
    look.trace(
        6101,
        &[Arg::Bytes(name), Arg::Bytes(value), Arg::Path(&path)],
    );
    Some(path)
}

/// `GetVersionPaths`: finds the first entry of `typesVersions` in the `package.json` `json` whose range contains the
/// compiler's version. Returns the range and the paths, which are an object. `None` means `Exists` is false. It's also
/// false for an entry whose range is the empty string, which ends the search.
fn get_version_paths<'j>(json: &'j Json, tracer: Option<&Tracer>) -> Option<(&'j [u8], &'j Json)> {
    let trace = |code: u32, args: &[Arg<'_>]| {
        if let Some(tracer) = tracer {
            tracer.write(code, args);
        }
    };
    let (types_versions, object) = (Arg::Bytes(b"typesVersions"), Arg::Bytes(b"object"));
    let Some(field) = json.get(b"typesVersions") else {
        trace(6100, &[types_versions]);
        return None;
    };
    let Some(versions) = field.as_object() else {
        trace(
            6105,
            &[types_versions, object, Arg::Bytes(json_type(field))],
        );
        return None;
    };
    trace(6206, &[types_versions]);
    for (key, value) in versions {
        let Some(key_range) = try_parse_version_range(key) else {
            trace(6209, &[Arg::Bytes(key)]);
            continue;
        };
        if !key_range.test(&TYPESCRIPT_VERSION) {
            continue;
        }
        if value.as_object().is_none() {
            if tracer.is_some() {
                let name = [b"typesVersions['", key.as_slice(), b"']"].concat();
                trace(
                    6105,
                    &[Arg::Bytes(&name), object, Arg::Bytes(json_type(value))],
                );
            }
            return None;
        }
        return (!key.is_empty()).then_some((key.as_slice(), value));
    }
    trace(6207, &[Arg::Bytes(VERSION_MAJOR_MINOR)]);
    None
}

/// `GetVersionPaths(nil).GetPaths()` of the `package.json` `json`. An entry that isn't an array is skipped, and an
/// element that isn't a string counts as the empty substitution.
pub(crate) fn paths_of_types_versions(json: &Json) -> Option<Paths> {
    let (_, mapping) = get_version_paths(json, None)?;
    let substitutions = |targets: &[Json]| -> Vec<Vec<u8>> {
        let texts = targets.iter().map(|it| it.as_str().unwrap_or_default());
        texts.map(<[u8]>::to_vec).collect()
    };
    let entries = mapping.as_object()?.iter();
    Some(
        entries
            .filter_map(|(key, value)| Some((key.clone(), substitutions(value.as_array()?))))
            .collect(),
    )
}

/// `MatchPatternOrExact`: finds the entry of `table` for `name`. That's an exact match, or else the
/// matching pattern with the longest prefix (the first one on a tie). Returns the pattern, the
/// value and the text matched by the `*`.
pub(crate) fn best_pattern<'t, 'n, T: 't>(
    table: impl Iterator<Item = &'t (Vec<u8>, T)> + Clone,
    name: &'n [u8],
) -> Option<(&'t [u8], &'t T, &'n [u8])> {
    if let Some((pattern, exact)) = table
        .clone()
        .find(|e| e.0 == name && !strings::contains_char(&e.0, b'*'))
    {
        return Some((pattern.as_slice(), exact, b""));
    }
    let mut best: Option<((&'t [u8], &'t T, &'n [u8]), usize)> = None;
    for (pattern, value) in table {
        // `TryParsePattern`: with more than one `*` it isn't a pattern.
        let Some(star) = strings::index_of_char_usize(pattern, b'*') else {
            continue;
        };
        if !strings::contains_char(&pattern[star + 1..], b'*')
            && best.is_none_or(|b| star > b.1)
            && let Some(matched) = match_pattern(pattern, name)
        {
            best = Some(((pattern.as_slice(), value, matched), star));
        }
    }
    best.map(|b| b.0)
}

/// `ComparePatternKeys`: the key with the longer part before the `*` sorts first, then a key with a
/// `*`, then the longer key.
fn compare_pattern_keys(a: &[u8], b: &[u8]) -> Ordering {
    let (star_a, star_b) = (
        strings::index_of_char_usize(a, b'*'),
        strings::index_of_char_usize(b, b'*'),
    );
    let (base_a, base_b) = (
        star_a.map_or(a.len(), |i| i + 1),
        star_b.map_or(b.len(), |i| i + 1),
    );
    base_b
        .cmp(&base_a)
        .then(star_a.is_none().cmp(&star_b.is_none()))
        .then(b.len().cmp(&a.len()))
}

pub fn match_pattern<'a>(pattern: &[u8], text: &'a [u8]) -> Option<&'a [u8]> {
    let star = strings::index_of_char_usize(pattern, b'*')?;
    let (prefix, suffix) = (&pattern[..star], &pattern[star + 1..]);
    if text.len() >= prefix.len() + suffix.len()
        && text.starts_with(prefix)
        && text.ends_with(suffix)
    {
        return Some(&text[prefix.len()..text.len() - suffix.len()]);
    }
    None
}

/// `NodeModulePackageRootForFile`: the directory of the package that the file at `path` is in. For a file directly in a
/// scope's directory, that's the scope's directory. For a file directly in `node_modules`, it's `node_modules`.
fn parse_node_module_from_path(path: &[u8]) -> Option<&[u8]> {
    let marker = b"/node_modules/";
    let at = strings::last_index_of(path, marker)? + marker.len();
    // `moveToNextDirectorySeparatorIfAvailable`
    let next = |from: usize| {
        let rest = path.get(from + 1..).unwrap_or_default();
        strings::index_of_char_usize(rest, b'/').map_or(from, |slash| from + 1 + slash)
    };
    let mut end = next(at);
    if path.get(at) == Some(&b'@') {
        end = next(end);
    }
    Some(strings::without_trailing_slash(&path[..end]))
}

/// `@scope/name/sub/path` is (`@scope/name`, `sub/path`).
pub fn split_package_name(spec: &[u8]) -> (&[u8], &[u8]) {
    let mut slash = strings::index_of_char_usize(spec, b'/');
    if spec.starts_with(b"@")
        && let Some(first) = slash
    {
        slash = strings::index_of_char_usize(&spec[first + 1..], b'/').map(|i| first + 1 + i);
    }
    match slash {
        Some(i) => (&spec[..i], &spec[i + 1..]),
        None => (spec, b""),
    }
}

/// `MangleScopedPackageName`: `@scope/name` has its types in `@types/scope__name`.
pub fn mangle_scoped(name: &[u8]) -> Vec<u8> {
    match name.strip_prefix(b"@") {
        Some(rest) if strings::contains_char(rest, b'/') => rest.replacen(b"/", b"__", 1),
        _ => name.to_vec(),
    }
}

/// `typeScriptVersion`: `semver.MustParse(core.Version())`
const TYPESCRIPT_VERSION: Version<'static> = Version {
    major: 7,
    minor: 1,
    patch: 2,
    prerelease: b"",
};
/// `core.Version`
pub const VERSION_C: &core::ffi::CStr = c"7.1.2";
const VERSION: &[u8] = VERSION_C.to_bytes();
/// `core.VersionMajorMinor`
const VERSION_MAJOR_MINOR: &[u8] = b"7.1";

/// `IsApplicableVersionedTypesKey`
fn names_condition(target: &Json, condition: &[u8]) -> bool {
    if !bun_core::StackCheck::init().is_safe_to_recurse() {
        return false;
    }
    match target {
        Json::Object(conditions) => conditions
            .iter()
            .any(|(key, value)| key == condition || names_condition(value, condition)),
        Json::Array(targets) => targets.iter().any(|it| names_condition(it, condition)),
        _ => false,
    }
}

pub(crate) fn is_applicable_versioned_types_key(key: &[u8]) -> bool {
    key.strip_prefix(b"types@")
        .and_then(try_parse_version_range)
        .is_some_and(|range| range.test(&TYPESCRIPT_VERSION))
}

/// `semver.Version`, without `build`. `prerelease` is its identifiers joined by `.`, or empty.
#[derive(Copy, Clone)]
struct Version<'a> {
    major: u32,
    minor: u32,
    patch: u32,
    prerelease: &'a [u8],
}

/// `versionZero`
const VERSION_ZERO: Version<'static> = Version {
    major: 0,
    minor: 0,
    patch: 0,
    prerelease: b"0",
};

impl Version<'_> {
    /// `incrementMajor`
    fn increment_major(self) -> Version<'static> {
        Version {
            major: self.major.wrapping_add(1),
            minor: 0,
            patch: 0,
            prerelease: b"",
        }
    }

    /// `incrementMinor`
    fn increment_minor(self) -> Version<'static> {
        Version {
            major: self.major,
            minor: self.minor.wrapping_add(1),
            patch: 0,
            prerelease: b"",
        }
    }

    /// `incrementPatch`
    fn increment_patch(self) -> Version<'static> {
        Version {
            major: self.major,
            minor: self.minor,
            patch: self.patch.wrapping_add(1),
            prerelease: b"",
        }
    }

    /// `Version.Compare`
    fn compare(&self, other: &Version) -> Ordering {
        (self.major.cmp(&other.major))
            .then(self.minor.cmp(&other.minor))
            .then(self.patch.cmp(&other.patch))
            .then_with(|| compare_pre_release_identifiers(self.prerelease, other.prerelease))
    }
}

/// `comparePreReleaseIdentifiers`
fn compare_pre_release_identifiers(left: &[u8], right: &[u8]) -> Ordering {
    // A version without a prerelease sorts after the same version with one.
    if left.is_empty() || right.is_empty() {
        return left.is_empty().cmp(&right.is_empty());
    }
    // `slices.CompareFunc`
    let (left, right) = (strings::split(left, b"."), strings::split(right, b"."));
    (left.clone().zip(right.clone()))
        .map(|(left, right)| compare_pre_release_identifier(left, right))
        .find(|order| order.is_ne())
        .unwrap_or_else(|| left.count().cmp(&right.count()))
}

/// `comparePreReleaseIdentifier`
fn compare_pre_release_identifier(left: &[u8], right: &[u8]) -> Ordering {
    let compare_result = left.cmp(right);
    if compare_result.is_eq() {
        return compare_result;
    }
    match (is_numeric_identifier(left), is_numeric_identifier(right)) {
        (false, false) => compare_result,
        (true, false) => Ordering::Less,
        (false, true) => Ordering::Greater,
        (true, true) => match (get_uint_component(left), get_uint_component(right)) {
            (Some(left), Some(right)) => left.cmp(&right),
            _ => left.len().cmp(&right.len()).then(compare_result),
        },
    }
}

/// `numericIdentifierRegExp`
fn is_numeric_identifier(text: &[u8]) -> bool {
    match text {
        b"0" => true,
        [b'1'..=b'9', rest @ ..] => rest.iter().all(u8::is_ascii_digit),
        _ => false,
    }
}

/// `getUintComponent`. Returns `None` on overflow.
fn get_uint_component(text: &[u8]) -> Option<u32> {
    bun_core::fmt::parse_unsigned(text, 10).ok()
}

/// `comparatorOperator`
#[derive(Copy, Clone)]
enum ComparatorOperator {
    LessThan,
    LessThanEqual,
    Equal,
    GreaterThanEqual,
    GreaterThan,
}

/// `versionComparator`
struct VersionComparator<'a> {
    operator: ComparatorOperator,
    operand: Version<'a>,
}

type VersionComparators<'a> = SmallVec<[VersionComparator<'a>; 2]>;

/// `semver.VersionRange`
struct VersionRange<'a> {
    alternatives: Vec<VersionComparators<'a>>,
}

impl VersionRange<'_> {
    /// `VersionRange.Test`. A range without alternatives is `*`.
    fn test(&self, version: &Version) -> bool {
        self.alternatives.is_empty()
            || (self.alternatives.iter())
                .any(|alternative| alternative.iter().all(|it| test_comparator(it, version)))
    }
}

/// `testComparator`
fn test_comparator(comparator: &VersionComparator, version: &Version) -> bool {
    let cmp = version.compare(&comparator.operand);
    match comparator.operator {
        ComparatorOperator::LessThan => cmp.is_lt(),
        ComparatorOperator::LessThanEqual => cmp.is_le(),
        ComparatorOperator::Equal => cmp.is_eq(),
        ComparatorOperator::GreaterThanEqual => cmp.is_ge(),
        ComparatorOperator::GreaterThan => cmp.is_gt(),
    }
}

/// `TryParseVersionRange`
fn try_parse_version_range(text: &[u8]) -> Option<VersionRange<'_>> {
    let alternatives = parse_alternatives(text)?;
    Some(VersionRange { alternatives })
}

/// `strings.TrimSpace`
fn trim_space(text: &[u8]) -> &[u8] {
    text.trim_with(char::is_whitespace)
}

/// `parseAlternatives`
fn parse_alternatives(text: &[u8]) -> Option<Vec<VersionComparators<'_>>> {
    let mut alternatives = Vec::new();
    for range in strings::split(trim_space(text), b"||") {
        let range = trim_space(range);
        if range.is_empty() {
            continue;
        }
        let mut comparators = VersionComparators::new();
        // `whitespaceRegExp`
        let simples: Vec<&[u8]> = strings::tokenize_any(range, b" \t\n\x0C\r").collect();
        // `hyphenRegExp`. Anything outside its character classes isn't a valid partial version either.
        if let [left, b"-", right] = simples[..] {
            comparators.extend(parse_hyphen(left, right)?);
        } else {
            for &simple in &simples {
                // `rangeRegExp`
                let simple = trim_space(simple);
                let operator = simple.iter().take_while(|c| b"~^<>=".contains(c)).count();
                let (operator, partial) = simple.split_at(operator);
                if !matches!(
                    operator,
                    b"" | b"~" | b"^" | b"<" | b">" | b"=" | b"<=" | b">="
                ) {
                    return None;
                }
                comparators.extend(parse_comparator(operator, partial)?);
            }
        }
        alternatives.push(comparators);
    }
    Some(alternatives)
}

/// `parseHyphen`
fn parse_hyphen<'a>(left: &'a [u8], right: &'a [u8]) -> Option<VersionComparators<'a>> {
    let left = parse_partial(left)?;
    let right = parse_partial(right)?;
    let mut comparators = VersionComparators::new();
    if !is_wildcard(left.major_str) {
        comparators.push(VersionComparator {
            operator: ComparatorOperator::GreaterThanEqual,
            operand: left.version,
        });
    }
    if !is_wildcard(right.major_str) {
        let (operator, operand) = if is_wildcard(right.minor_str) {
            (
                ComparatorOperator::LessThan,
                right.version.increment_major(),
            )
        } else if is_wildcard(right.patch_str) {
            (
                ComparatorOperator::LessThan,
                right.version.increment_minor(),
            )
        } else {
            (ComparatorOperator::LessThanEqual, right.version)
        };
        comparators.push(VersionComparator { operator, operand });
    }
    Some(comparators)
}

/// `partialVersion`
struct PartialVersion<'a> {
    version: Version<'a>,
    major_str: &'a [u8],
    minor_str: &'a [u8],
    patch_str: &'a [u8],
}

/// `parsePartial`
fn parse_partial(text: &[u8]) -> Option<PartialVersion<'_>> {
    // `partialRegExp`
    let is_xr = |part: &[u8]| is_wildcard(part) || is_numeric_identifier(part);
    // Under `(?i)`, `[a-z]` also matches what folds to a letter: U+017F to `s`, U+212A to `k`.
    let is_parts = |parts: &[u8]| {
        let is_part =
            |c: char| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '\u{17f}' | '\u{212a}');
        !parts.is_empty() && parts.chars().all(is_part)
    };
    let mut parts = text.splitn(3, |&c| c == b'.');
    let major_str = parts.next()?;
    let minor_str = parts.next().unwrap_or(b"*");
    let rest = parts.next().unwrap_or(b"*");
    let end = strings::index_of_any(rest, b"-+").unwrap_or(rest.len());
    let (patch_str, qualifier) = rest.split_at(end);
    let (pre, build) = match strings::split_once_char(qualifier, b'+') {
        Some((pre, build)) => (pre, Some(build)),
        None => (qualifier, None),
    };
    let prerelease = pre.get(1..).unwrap_or_default();
    if !(is_xr(major_str)
        && is_xr(minor_str)
        && is_xr(patch_str)
        && (pre.is_empty() || is_parts(prerelease))
        && build.is_none_or(is_parts))
    {
        return None;
    }
    let (mut major, mut minor, mut patch) = (0, 0, 0);
    if !is_wildcard(major_str) {
        major = get_uint_component(major_str)?;
        if !is_wildcard(minor_str) {
            minor = get_uint_component(minor_str)?;
            if !is_wildcard(patch_str) {
                patch = get_uint_component(patch_str)?;
            }
        }
    }
    Some(PartialVersion {
        version: Version {
            major,
            minor,
            patch,
            prerelease,
        },
        major_str,
        minor_str,
        patch_str,
    })
}

/// `parseComparator`. `operator` is the first group of `rangeRegExp`.
fn parse_comparator<'a>(operator: &[u8], text: &'a [u8]) -> Option<VersionComparators<'a>> {
    use ComparatorOperator::{Equal, GreaterThan, GreaterThanEqual, LessThan, LessThanEqual};
    let result = parse_partial(text)?;
    let version = result.version;
    let is_minor_wildcard = is_wildcard(result.minor_str);
    let is_partial = is_minor_wildcard || is_wildcard(result.patch_str);
    let comparator = |operator, operand| VersionComparator { operator, operand };
    let with_prerelease_zero = |version: Version<'a>| Version {
        prerelease: b"0",
        ..version
    };
    // A partial `version` covers the versions from `first` up to, but not including, `next`.
    let first = if is_partial {
        with_prerelease_zero(version)
    } else {
        version
    };
    let next = if is_minor_wildcard {
        version.increment_major()
    } else {
        version.increment_minor()
    };
    if is_wildcard(result.major_str) {
        return Some(match operator {
            b"<" | b">" => smallvec![comparator(LessThan, VERSION_ZERO)],
            _ => VersionComparators::new(),
        });
    }
    Some(match operator {
        b"~" => smallvec![
            comparator(GreaterThanEqual, version),
            comparator(LessThan, next),
        ],
        b"^" => {
            let second_version = if version.major > 0 || is_minor_wildcard {
                version.increment_major()
            } else if version.minor > 0 || is_partial {
                version.increment_minor()
            } else {
                version.increment_patch()
            };
            smallvec![
                comparator(GreaterThanEqual, version),
                comparator(LessThan, second_version),
            ]
        }
        b"<" => smallvec![comparator(LessThan, first)],
        b">=" => smallvec![comparator(GreaterThanEqual, first)],
        b"<=" if is_partial => smallvec![comparator(LessThan, with_prerelease_zero(next))],
        b">" if is_partial => smallvec![comparator(GreaterThanEqual, with_prerelease_zero(next))],
        b"<=" => smallvec![comparator(LessThanEqual, version)],
        b">" => smallvec![comparator(GreaterThan, version)],
        // `=`, or nothing.
        _ if is_partial => smallvec![
            comparator(GreaterThanEqual, first),
            comparator(LessThan, with_prerelease_zero(next)),
        ],
        _ => smallvec![comparator(Equal, version)],
    })
}

/// `isWildcard`
fn is_wildcard(text: &[u8]) -> bool {
    matches!(text, b"*" | b"x" | b"X")
}

bun_core::comptime_string_set! {
    /// `UnprefixedNodeCoreModules`: Node's built-in modules, with or without the `node:` prefix.
    static NODE_CORE_MODULES = {
        b"assert", b"assert/strict", b"async_hooks", b"buffer", b"child_process", b"cluster", b"console", b"constants",
        b"crypto", b"dgram", b"diagnostics_channel", b"dns", b"dns/promises", b"domain", b"events", b"fs", b"fs/promises",
        b"http", b"http2", b"https", b"inspector", b"inspector/promises", b"module", b"net", b"os", b"path", b"path/posix",
        b"path/win32", b"perf_hooks", b"process", b"punycode", b"querystring", b"readline", b"readline/promises", b"repl",
        b"stream", b"stream/consumers", b"stream/promises", b"stream/web", b"string_decoder", b"sys", b"timers",
        b"timers/promises", b"tls", b"trace_events", b"tty", b"url", b"util", b"util/types", b"v8", b"vm", b"wasi",
        b"worker_threads", b"zlib",
    };
}

bun_core::comptime_string_set! {
    /// `ExclusivelyPrefixedNodeCoreModules`
    static PREFIXED_NODE_CORE_MODULES = { b"node:quic", b"node:sea", b"node:sqlite", b"node:test", b"node:test/reporters" };
}

pub fn is_node_core_module(spec: &[u8]) -> bool {
    NODE_CORE_MODULES.contains(spec.strip_prefix(b"node:").unwrap_or(spec))
        || PREFIXED_NODE_CORE_MODULES.contains(spec)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn declaration_file_names_are_those_with_a_declaration_extension() {
        let paths: [&[u8]; 22] = [
            b"",
            b"/",
            b"//",
            b"/a.d.ts",
            b"/.d.ts",
            b"/d.ts",
            b"/a.ts",
            b"/a.d.mts",
            b"/a.d.cts",
            b"/a.d.json.ts",
            b"/a.d.json.mts",
            b"/a.d.x/b.ts",
            b"/a.d.x\\b.ts",
            b"/a/b.d.ts/",
            b"/a/b.d.ts\\",
            b"//a.d.ts",
            b"/\\a.d.ts",
            b"a.d.ts",
            b"c:/a.d.ts",
            b"c:.d.ts",
            b"file:///a.d.ts",
            b"/a.d.tsx",
        ];
        for path in paths {
            let has_extension = !get_declaration_file_extension(path).is_empty();
            assert_eq!(
                is_declaration_file_name(path),
                has_extension,
                "{}",
                bstr::BStr::new(path)
            );
        }
    }
}
