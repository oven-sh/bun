use super::computed::{is_inside, split_after_last_slash};
use super::search::{is_in_node_modules, join_unrooted};
use super::*;
use crate::atom::{Atom, Interner};
use crate::config::extends_config_path;
use crate::hir::{JsxPragmas, JsxRuntimePragma};
use crate::resolve::{MemoKind, basename, parent_directory};
use bun_core::identifier::is_identifier;
use bun_paths::portable::from_portable_specifier;
use std::sync::OnceLock;

const MAX_EXTENDED_CONFIGS: usize = 64;
const CONFIG_FILE_NAMES: [&[u8]; 2] = [b"tsconfig.json", b"jsconfig.json"];

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub enum JsxRuntime {
    Automatic,
    Classic,
}

#[derive(Clone, PartialEq, Eq, Hash, Debug)]
pub struct JsxSettings {
    pub runtime: JsxRuntime,
    pub is_development: bool,
    pub factory: Vec<Vec<u8>>,
    pub fragment: Vec<Vec<u8>>,
    pub import_source: Vec<u8>,
}

impl Default for JsxSettings {
    fn default() -> JsxSettings {
        JsxSettings {
            runtime: JsxRuntime::Automatic,
            is_development: true,
            factory: vec![b"React".to_vec(), b"createElement".to_vec()],
            fragment: vec![b"React".to_vec(), b"Fragment".to_vec()],
            import_source: b"react".to_vec(),
        }
    }
}

impl JsxSettings {
    pub fn runtime_specifier(&self) -> Vec<u8> {
        let subpath: &[u8] = match self.is_development {
            true => b"/jsx-dev-runtime",
            false => b"/jsx-runtime",
        };
        [self.import_source.as_slice(), subpath].concat()
    }

    pub fn with_pragmas(&self, pragmas: &JsxPragmas, atoms: &Interner<'_>) -> Option<JsxSettings> {
        if *pragmas == JsxPragmas::default() {
            return None;
        }
        let text = |atom: Atom| atom.is_some().then(|| atoms.bytes(atom));
        let (runtime, is_development) = match pragmas.runtime {
            None => (None, None),
            Some(JsxRuntimePragma::Classic) => (Some(JsxRuntime::Classic), None),
            Some(JsxRuntimePragma::Automatic { is_development }) => {
                (Some(JsxRuntime::Automatic), is_development)
            }
        };
        let fields = JsxFields {
            runtime,
            is_development,
            factory: text(pragmas.factory).and_then(split_members),
            fragment: text(pragmas.fragment_factory).and_then(split_members),
            import_source: text(pragmas.import_source).map(<[u8]>::to_vec),
        };
        Some(fields.apply_to(self))
    }
}

/// The JSX options, other than `development`, that the program's own sources state: the project's tsconfig.json does not decide them.
#[derive(Clone, Copy, Default, PartialEq, Eq, Debug)]
pub struct JsxStated {
    pub runtime: bool,
    pub factory: bool,
    pub fragment: bool,
    pub import_source: bool,
}

impl JsxStated {
    /// Reads `written` as if it did not state these options.
    fn leave_out_of(self, written: &mut JsxFields) {
        if self.runtime {
            written.runtime = None;
        }
        if self.factory {
            written.factory = None;
        }
        if self.fragment {
            written.fragment = None;
        }
        if self.import_source {
            written.import_source = None;
        }
    }
}

#[derive(Clone, PartialEq, Eq, Hash, Debug)]
pub struct TranspileSettings {
    pub jsx: JsxSettings,
    pub experimental_decorators: bool,
    pub emits_decorator_metadata: bool,
    pub use_define_for_class_fields: Option<bool>,
    pub bun_run_assigns_class_fields: bool,
}

pub(in crate::resolve) struct CodeConfig<'h> {
    pub base_url: Option<&'h [u8]>,
    paths: &'h [(&'h [u8], &'h [&'h [u8]])],
    paths_directory: &'h [u8],
    pub settings: &'h TranspileSettings,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(in crate::resolve) enum ConfiguredName<'h> {
    Whole(&'h [u8]),
    Below {
        written: &'h [u8],
        directory: &'h [u8],
    },
}

impl<'h> CodeConfig<'h> {
    pub(in crate::resolve) fn can_match_prefix(&self, prefix: &[u8]) -> bool {
        self.paths.iter().any(|&(key, _)| can_match(key, prefix))
    }

    pub(in crate::resolve) fn find_names_that_begin_with(
        &self,
        prefix: &[u8],
    ) -> Option<Vec<ConfiguredName<'h>>> {
        let below = |written: &'h [u8], directory: &'h [u8], start: &[u8]| {
            let remaining = prefix.strip_prefix(written).unwrap_or_default();
            let root = join_unrooted(directory, split_after_last_slash(remaining).0);
            let names_folder = !is_inside(start, strings::without_trailing_slash(&root));
            names_folder.then_some(ConfiguredName::Below { written, directory })
        };
        let mut names = Vec::new();
        for &(key, substitutions) in self.paths.iter().filter(|it| can_match(it.0, prefix)) {
            let Some(written) = key.strip_suffix(b"*") else {
                if strings::contains_char(key, b'*') {
                    return None;
                }
                names.push(ConfiguredName::Whole(key));
                continue;
            };
            for &substitution in substitutions {
                let directory = substitution.strip_suffix(b"/*")?;
                names.push(below(written, directory, self.paths_directory)?);
            }
        }
        if let Some(base_url) = self.base_url {
            names.push(below(b"", base_url, base_url)?);
        }
        Some(names)
    }
}

fn can_match(key: &[u8], prefix: &[u8]) -> bool {
    let Some(star) = strings::index_of_char_usize(key, b'*') else {
        return key.starts_with(prefix);
    };
    let key_prefix = &key[..star];
    key_prefix.starts_with(prefix) || prefix.starts_with(key_prefix)
}

pub(in crate::resolve) struct ConfigCaches<'h> {
    by_directory: Memo<&'h [u8], Option<&'h CodeConfig<'h>>>,
    override_config: OnceLock<Option<&'h CodeConfig<'h>>>,
    in_working_directory: OnceLock<Option<&'h CodeConfig<'h>>>,
    default_settings: OnceLock<&'h TranspileSettings>,
    aot_package_settings: Memo<&'h [u8], &'h TranspileSettings>,
    is_development: OnceLock<bool>,
    bun_run_assigns_class_fields: OnceLock<bool>,
    project_config_files: OnceLock<Vec<Vec<u8>>>,
}

impl<'h> ConfigCaches<'h> {
    pub(in crate::resolve) fn new(memo_kind: MemoKind) -> ConfigCaches<'h> {
        ConfigCaches {
            by_directory: Memo::new(memo_kind),
            override_config: OnceLock::new(),
            in_working_directory: OnceLock::new(),
            default_settings: OnceLock::new(),
            aot_package_settings: Memo::new(memo_kind),
            is_development: OnceLock::new(),
            bun_run_assigns_class_fields: OnceLock::new(),
            project_config_files: OnceLock::new(),
        }
    }
}

#[derive(Default)]
struct JsxFields {
    runtime: Option<JsxRuntime>,
    is_development: Option<bool>,
    factory: Option<Vec<Vec<u8>>>,
    fragment: Option<Vec<Vec<u8>>>,
    import_source: Option<Vec<u8>>,
}

impl JsxFields {
    fn parse(options: &Json) -> JsxFields {
        let identifiers = |key: &[u8]| {
            let members = split_members(string_entry(options, key)?)?;
            let are_identifiers = members.iter().all(|it| is_identifier(it));
            are_identifiers.then_some(members)
        };
        let emit = string_entry(options, b"jsx").and_then(parse_jsx_emit);
        JsxFields {
            runtime: emit.map(|emit| emit.0),
            is_development: emit.and_then(|emit| emit.1),
            factory: identifiers(b"jsxFactory"),
            fragment: identifiers(b"jsxFragmentFactory"),
            import_source: string_entry(options, b"jsxImportSource")
                .map(|text| from_portable_specifier(text).into_owned()),
        }
    }

    fn inherit(&mut self, parent: JsxFields) {
        self.runtime = self.runtime.or(parent.runtime);
        self.is_development = self.is_development.or(parent.is_development);
        self.factory = self.factory.take().or(parent.factory);
        self.fragment = self.fragment.take().or(parent.fragment);
        self.import_source = self.import_source.take().or(parent.import_source);
    }

    fn apply_to(&self, base: &JsxSettings) -> JsxSettings {
        let factory = self.factory.as_ref().unwrap_or(&base.factory);
        let fragment = self.fragment.as_ref().unwrap_or(&base.fragment);
        let import_source = self.import_source.as_ref().unwrap_or(&base.import_source);
        JsxSettings {
            runtime: self.runtime.unwrap_or(base.runtime),
            is_development: self.is_development.unwrap_or(base.is_development),
            factory: factory.clone(),
            fragment: fragment.clone(),
            import_source: import_source.clone(),
        }
    }
}

struct ConfigFile {
    path: Vec<u8>,
    config: ParsedConfig,
    /// See `TSConfigFile::is_shared` of `bun_resolver`.
    is_shared: bool,
}

impl ConfigFile {
    /// Follows `TSConfigFile::start_paths_at` of `bun_resolver`.
    fn start_paths_at(&mut self, base_url: &[u8]) {
        for path in self
            .config
            .paths
            .iter_mut()
            .flatten()
            .flat_map(|it| &mut it.1)
        {
            if self.is_shared || !is_relative_or_rooted(path) {
                *path = join(base_url, path);
            }
        }
    }
}

#[derive(Default)]
struct ParsedConfig {
    extends: Option<Json>,
    base_url: Option<Vec<u8>>,
    states_base_url: bool,
    paths: Option<Paths>,
    paths_directory: Vec<u8>,
    jsx: JsxFields,
    emits_decorator_metadata: Option<bool>,
    experimental_decorators: Option<bool>,
    use_define_for_class_fields: Option<bool>,
    cleared_options: Vec<Vec<u8>>,
    has_compiler_options: bool,
}

impl ParsedConfig {
    /// `overriding`: the files that go before this one in an "extends" chain, from the one that starts it.
    fn parse(path: &[u8], json: &Json, overriding: &[ConfigFile]) -> ParsedConfig {
        let config_dir = parent_directory(overriding.first().map_or(path, |root| &root.path));
        let file_dir = parent_directory(path);
        let extends = get_first(json, b"extends").cloned();
        let Some(options) = get_first(json, b"compilerOptions") else {
            return ParsedConfig {
                extends,
                ..ParsedConfig::default()
            };
        };
        let is_cleared = |key: &Vec<u8>| {
            overriding
                .iter()
                .any(|it| it.config.cleared_options.contains(key))
        };
        let entries = options.as_object().unwrap_or_default().iter();
        let (cleared, stated): (Vec<_>, Vec<_>) =
            (entries.filter(|it| !is_cleared(&it.0)).cloned())
                .partition(|it| matches!(it.1, Json::Null));
        let options = &Json::Object(stated);
        let written_base_url = string_entry(options, b"baseUrl");
        let base_url = written_base_url
            .map(|text| replace_config_dir(text, config_dir))
            .filter(|text| !text.is_empty())
            .map(|text| join(file_dir, &text));
        let paths = get_first(options, b"paths").and_then(Json::as_object);
        ParsedConfig {
            extends,
            paths: paths.map(|entries| parse_paths(entries, config_dir)),
            paths_directory: file_dir.to_vec(),
            base_url,
            states_base_url: written_base_url.is_some(),
            jsx: JsxFields::parse(options),
            emits_decorator_metadata: bool_entry(options, b"emitDecoratorMetadata"),
            experimental_decorators: bool_entry(options, b"experimentalDecorators"),
            use_define_for_class_fields: bool_entry(options, b"useDefineForClassFields"),
            cleared_options: cleared.into_iter().map(|it| it.0).collect(),
            has_compiler_options: true,
        }
    }

    fn inherit(&mut self, parent: ParsedConfig) {
        self.base_url = self.base_url.take().or(parent.base_url);
        self.states_base_url |= parent.states_base_url;
        if self.paths.is_none() {
            self.paths = parent.paths;
            self.paths_directory = parent.paths_directory;
        }
        self.jsx.inherit(parent.jsx);
        self.emits_decorator_metadata = self
            .emits_decorator_metadata
            .or(parent.emits_decorator_metadata);
        self.experimental_decorators = self
            .experimental_decorators
            .or(parent.experimental_decorators);
        let use_define = parent.use_define_for_class_fields;
        self.use_define_for_class_fields = self.use_define_for_class_fields.or(use_define);
    }

    /// Follows `TSConfigFile::give_way_to` of `bun_resolver`.
    fn give_way_to(&mut self, project: &ParsedConfig) {
        self.base_url = None;
        if let Some(paths) = &mut self.paths {
            paths.retain(|it| it.0 != b"*");
        }
        if project.experimental_decorators.is_some() {
            self.emits_decorator_metadata = None;
        }
        self.jsx.runtime.take_if(|it| *it == JsxRuntime::Classic);
    }

    fn apply_base_url_to_paths(&mut self) {
        if let Some(base_url) = &self.base_url {
            self.paths_directory.clone_from(base_url);
        }
        if let (Some(paths), false) = (&mut self.paths, self.states_base_url) {
            paths.retain_mut(|(_, substitutions)| {
                substitutions.retain(|text| is_relative_or_rooted(text));
                !substitutions.is_empty()
            });
        }
    }
}

impl<'h> Resolver<'h> {
    pub(in crate::resolve) fn enclosing_code_config(
        &self,
        directory: &[u8],
    ) -> Option<&'h CodeConfig<'h>> {
        if !self.is_under_tsconfig_override(directory) {
            return self.nearest_code_config(directory);
        }
        let load = || self.load_config(&self.override_path()?);
        *self.config_caches().override_config.get_or_init(load)
    }

    pub(crate) fn is_under_tsconfig_override(&self, _directory: &[u8]) -> bool {
        self.code_options().tsconfig_override.is_some()
    }

    pub(crate) fn transpiles_by_working_directory(&self) -> bool {
        self.code_options().transpiles_by_working_directory
    }

    pub fn transpile_settings(&self, path: &[u8]) -> &'h TranspileSettings {
        self.transpile_settings_as(path, || is_javascript_file(self.host, path))
    }

    pub fn transpile_settings_as(
        &self,
        path: &[u8],
        is_javascript: impl FnOnce() -> bool,
    ) -> &'h TranspileSettings {
        match self.is_aot_source_of_dependency(path, is_javascript) {
            true => self.aot_package_settings(parent_directory(path)),
            false => self.configured_transpile_settings(path),
        }
    }

    fn configured_transpile_settings(&self, path: &[u8]) -> &'h TranspileSettings {
        let config = match self.transpiles_by_working_directory() {
            true => self.code_config_in_working_directory(),
            false
                if self.code_host().is_given_in_memory(path)
                    && !self.is_under_tsconfig_override(path) =>
            {
                None
            }
            false => self.enclosing_code_config(&self.code_host().directory_of(path)),
        };
        let create_default = || self.create_settings(&ParsedConfig::default());
        let default_settings = &self.config_caches().default_settings;
        match config {
            Some(config) => config.settings,
            None => *default_settings.get_or_init(create_default),
        }
    }

    fn code_config_in_working_directory(&self) -> Option<&'h CodeConfig<'h>> {
        let find = || {
            let directory = &self.code_options().working_directory;
            let lies_there = self.is_under_tsconfig_override(directory)
                || self.find_config_file(directory).is_some();
            lies_there.then(|| self.enclosing_code_config(directory))?
        };
        *self.config_caches().in_working_directory.get_or_init(find)
    }

    fn is_aot_source_of_dependency(
        &self,
        path: &[u8],
        is_javascript: impl FnOnce() -> bool,
    ) -> bool {
        let working_directory = &self.code_options().working_directory;
        !is_javascript()
            && (self.aot_package_directory(path)).is_some_and(|package| {
                !contains_path(package, working_directory, self.host.case_sensitivity())
            })
    }

    fn aot_package_settings(&self, directory: &[u8]) -> &'h TranspileSettings {
        let by_directory = &self.config_caches().aot_package_settings;
        if let Some(&known) = by_directory.get_ref(directory) {
            return known;
        }
        let stated = ancestors(directory)
            .take_while(|&ancestor| basename(ancestor) != b"node_modules")
            .map(|ancestor| inside(ancestor, b"package.json"))
            .filter(|path| self.is_file(path))
            .find_map(|path| {
                self.read_config(&path, &[])
                    .filter(|it| it.has_compiler_options)
            });
        let stated = stated.unwrap_or_default();
        let options = self.code_options();
        let is_development = (options.forced_jsx_development)
            .or(stated.jsx.is_development)
            .unwrap_or(options.jsx.is_development);
        let settings = self.session.keep(TranspileSettings {
            jsx: JsxSettings {
                is_development,
                ..stated.jsx.apply_to(&JsxSettings::default())
            },
            experimental_decorators: stated.experimental_decorators == Some(true),
            emits_decorator_metadata: stated.emits_decorator_metadata == Some(true),
            use_define_for_class_fields: stated.use_define_for_class_fields,
            bun_run_assigns_class_fields: self.bun_run_assigns_class_fields(),
        });
        *by_directory.insert_ref(self.keep(directory), settings)
    }

    fn nearest_code_config(&self, directory: &[u8]) -> Option<&'h CodeConfig<'h>> {
        let by_directory = &self.config_caches().by_directory;
        let mut config = None;
        let mut unknown_count = 0;
        for ancestor in ancestors(directory) {
            if let Some(&known) = by_directory.get_ref(ancestor) {
                config = known;
                break;
            }
            unknown_count += 1;
            if let Some(path) = self.find_config_file(ancestor) {
                config = self.load_config(&path);
                break;
            }
        }
        for ancestor in ancestors(directory).take(unknown_count) {
            by_directory.insert_ref(self.keep(ancestor), config);
        }
        config
    }

    fn find_config_file(&self, directory: &[u8]) -> Option<Vec<u8>> {
        if !directory.starts_with(b"/") {
            return None;
        }
        let mut paths = CONFIG_FILE_NAMES.iter().map(|it| inside(directory, it));
        paths.find(|path| self.is_file(path))
    }

    fn override_path(&self) -> Option<Vec<u8>> {
        let path = self.code_options().tsconfig_override.as_deref()?;
        Some(match self.host.is_dir(path) {
            true => inside(path, b"tsconfig.json"),
            false => path.to_vec(),
        })
    }

    fn load_config(&self, path: &[u8]) -> Option<&'h CodeConfig<'h>> {
        let merged = self.load_merged(path)?;
        let session: &'h Session = self.session;
        let arena = session.arena();
        let entries = merged.paths.as_deref().unwrap_or_default();
        let paths = entries.iter().map(|(key, substitutions)| {
            let absolute = substitutions
                .iter()
                .map(|it| self.keep(&join(&merged.paths_directory, it)));
            let absolute: &'h [&'h [u8]] = arena.alloc_slice_fill_iter(absolute);
            (self.keep(key), absolute)
        });
        let config: &'h CodeConfig<'h> = arena.alloc(CodeConfig {
            base_url: merged.base_url.as_deref().map(|it| self.keep(it)),
            paths: arena.alloc_slice_fill_iter(paths),
            paths_directory: self.keep(&merged.paths_directory),
            settings: self.create_settings(&merged),
        });
        Some(config)
    }

    /// The project's tsconfig.json and the files that it extends. Empty when they give way to nothing, and under `--tsconfig-override`.
    fn project_config_files(&self) -> &[Vec<u8>] {
        self.config_caches().project_config_files.get_or_init(|| {
            let options = self.code_options();
            if options.jsx_stated == JsxStated::default() || options.tsconfig_override.is_some() {
                return Vec::new();
            }
            let root =
                ancestors(&options.working_directory).find_map(|it| self.find_config_file(it));
            let files = root
                .and_then(|root| self.read_with_bases(&root))
                .unwrap_or_default();
            files.into_iter().map(|it| it.path).collect()
        })
    }

    fn load_merged(&self, path: &[u8]) -> Option<ParsedConfig> {
        let (mut merged, mut shared) = (ParsedConfig::default(), ParsedConfig::default());
        let files = self.read_with_bases(path)?;
        let shared_base_url = (files.iter().find(|it| it.config.base_url.is_some()))
            .filter(|it| it.is_shared)
            .and_then(|it| it.config.base_url.clone());
        for mut file in files {
            if let Some(base_url) = &shared_base_url {
                file.start_paths_at(base_url);
            }
            // These are read as if they did not state what the program states.
            if file.is_shared || self.project_config_files().contains(&file.path) {
                let stated = self.code_options().jsx_stated;
                stated.leave_out_of(&mut file.config.jsx);
            }
            if file.is_shared {
                file.config.give_way_to(&merged);
                shared.inherit(file.config);
            } else {
                merged.inherit(file.config);
            }
        }
        merged.inherit(shared);
        merged.apply_base_url_to_paths();
        Some(merged)
    }

    fn read_with_bases(&self, path: &[u8]) -> Option<Vec<ConfigFile>> {
        let mut config = self.read_config(path, &[])?;
        if is_in_node_modules(parent_directory(path)) {
            config.extends = None;
        }
        let root = ConfigFile {
            path: path.to_vec(),
            config,
            is_shared: false,
        };
        let mut files = Vec::new();
        self.push_with_bases(root, &mut files)?;
        Some(files)
    }

    /// Follows `push_tsconfig_with_bases` of `bun_resolver`.
    fn push_with_bases(&self, mut file: ConfigFile, files: &mut Vec<ConfigFile>) -> Option<()> {
        if files.len() == MAX_EXTENDED_CONFIGS {
            return None;
        }
        let extends = file.config.extends.take();
        let array = extends.as_ref().and_then(Json::as_array);
        let file_dir = parent_directory(&file.path).to_vec();
        let are_shared = file.is_shared || array.is_some() || is_in_node_modules(&file_dir);
        files.push(file);
        for name in (array.unwrap_or(extends.as_slice()).iter().rev()).filter_map(Json::as_str) {
            let exact = Some(join(&file_dir, name)).filter(|it| self.host.is_file(it));
            let is_shared = are_shared || exact.is_none();
            let find = || {
                extends_config_path(self.host, &Session::new(), name, &file_dir, &mut Vec::new())
            };
            if let Some(path) = exact.or_else(find)
                && !files.iter().any(|it| it.path == path)
                && let Some(config) = self.read_config(&path, files)
            {
                self.push_with_bases(
                    ConfigFile {
                        path,
                        config,
                        is_shared,
                    },
                    files,
                )?;
            }
        }
        Some(())
    }

    fn read_config(&self, path: &[u8], overriding: &[ConfigFile]) -> Option<ParsedConfig> {
        let text = self.host.read(path)?;
        let arena = self.session.arena();
        let json = self.code_host().parse_runtime_tsconfig(arena, &text)?;
        Some(ParsedConfig::parse(path, &json, overriding))
    }

    fn create_settings(&self, config: &ParsedConfig) -> &'h TranspileSettings {
        let session: &'h Session = self.session;
        session.keep(TranspileSettings {
            jsx: JsxSettings {
                is_development: self.is_jsx_development(),
                ..config.jsx.apply_to(&self.code_options().jsx)
            },
            experimental_decorators: config.experimental_decorators == Some(true),
            emits_decorator_metadata: config.emits_decorator_metadata == Some(true),
            use_define_for_class_fields: config.use_define_for_class_fields,
            bun_run_assigns_class_fields: self.bun_run_assigns_class_fields(),
        })
    }

    fn load_config_that_bun_run_takes(&self) -> Option<ParsedConfig> {
        let working_directory = &self.code_options().working_directory;
        let find_in_working_directory = || self.find_config_file(working_directory);
        let path = self.override_path().or_else(find_in_working_directory);
        path.and_then(|path| self.load_merged(&path))
    }

    fn bun_run_assigns_class_fields(&self) -> bool {
        let caches = self.config_caches();
        *caches.bun_run_assigns_class_fields.get_or_init(|| {
            let taken = self.load_config_that_bun_run_takes();
            taken.and_then(|taken| taken.use_define_for_class_fields) == Some(false)
        })
    }

    fn is_jsx_development(&self) -> bool {
        *self.config_caches().is_development.get_or_init(|| {
            let options = self.code_options();
            if let Some(forced) = options.forced_jsx_development {
                return forced;
            }
            let taken = self.load_config_that_bun_run_takes();
            let written = taken.and_then(|taken| taken.jsx.is_development);
            written.unwrap_or(options.jsx.is_development)
        })
    }
}

fn string_entry<'j>(json: &'j Json, key: &[u8]) -> Option<&'j [u8]> {
    get_first(json, key)?.as_str()
}

fn bool_entry(json: &Json, key: &[u8]) -> Option<bool> {
    get_first(json, key)?.as_bool()
}

fn parse_jsx_emit(name: &[u8]) -> Option<(JsxRuntime, Option<bool>)> {
    match name.to_ascii_lowercase().as_slice() {
        b"classic" | b"react" => Some((JsxRuntime::Classic, None)),
        b"automatic" => Some((JsxRuntime::Automatic, None)),
        b"react-jsx" => Some((JsxRuntime::Automatic, Some(false))),
        b"react-jsxdev" => Some((JsxRuntime::Automatic, Some(true))),
        _ => None,
    }
}

fn split_members(text: &[u8]) -> Option<Vec<Vec<u8>>> {
    let members: Vec<Vec<u8>> = strings::tokenize(text, b".").map(<[u8]>::to_vec).collect();
    (!members.is_empty()).then_some(members)
}

fn parse_paths(entries: &[(Vec<u8>, Json)], config_dir: &[u8]) -> Paths {
    let mut paths = Paths::new();
    for (key, value) in entries.iter().filter(|entry| is_valid_pattern(&entry.0)) {
        let Some(items) = value.as_array() else {
            continue;
        };
        let substitutions: Vec<Vec<u8>> = items
            .iter()
            .filter_map(Json::as_str)
            .map(|text| replace_config_dir(text, config_dir))
            .filter(|text| is_valid_pattern(text))
            .collect();
        if substitutions.is_empty() {
            continue;
        }
        match paths.iter_mut().find(|entry| entry.0 == *key) {
            Some(entry) => entry.1 = substitutions,
            None => paths.push((key.clone(), substitutions)),
        }
    }
    paths
}

fn replace_config_dir(text: &[u8], config_dir: &[u8]) -> Vec<u8> {
    let directory = inside(config_dir, b"");
    let text = strings::replace_owned(text, b"${configDir}/", &directory);
    strings::replace_owned(&text, b"${configDir}", &directory)
}

fn is_valid_pattern(text: &[u8]) -> bool {
    strings::count_char(text, b'*') <= 1
}

fn is_relative_or_rooted(text: &[u8]) -> bool {
    path_is_relative(text)
        || matches!(text, [b'/' | b'\\', _, _, ..])
        || matches!(text, [drive, b':', b'/' | b'\\', ..] if drive.is_ascii_alphabetic())
}

#[cfg(test)]
mod tests;
