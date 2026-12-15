use super::computed::{is_inside, split_after_last_slash};
use super::search::{is_in_node_modules, join_unrooted};
use super::*;
use crate::atom::{Atom, Interner};
use crate::hir::{JsxPragmas, JsxRuntimePragma};
use crate::resolve::{MemoKind, basename, parent_directory, resolve_config};
use bun_core::identifier::is_identifier;
use bun_paths::portable::from_portable_specifier;
use std::sync::OnceLock;

const MAX_BASE_CONFIGS: usize = 256;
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
            emit: Some((runtime, is_development)),
            factory: text(pragmas.factory).and_then(split_members),
            fragment: text(pragmas.fragment_factory).and_then(split_members),
            import_source: text(pragmas.import_source).map(<[u8]>::to_vec),
        };
        Some(fields.apply_to(self))
    }
}

#[derive(Clone, PartialEq, Eq, Hash, Debug)]
pub struct TranspileSettings {
    pub jsx: JsxSettings,
    pub experimental_decorators: bool,
    pub emits_decorator_metadata: bool,
    pub use_define_for_class_fields: Option<bool>,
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
        }
    }
}

#[derive(Default)]
struct JsxFields {
    /// The runtime, and whether it is the one for development.
    emit: Option<(Option<JsxRuntime>, Option<bool>)>,
    factory: Option<Vec<Vec<u8>>>,
    fragment: Option<Vec<Vec<u8>>>,
    import_source: Option<Vec<u8>>,
}

impl JsxFields {
    fn parse(&mut self, options: &Json, loader: &mut ConfigLoader<'_>) {
        let identifiers = |value: &Json| {
            let members = split_members(value.as_str()?)?;
            let are_identifiers = members.iter().all(|it| is_identifier(it));
            are_identifiers.then_some(members)
        };
        parse_option(options, b"jsxFactory", &mut self.factory, identifiers);
        parse_option(options, b"jsx", &mut self.emit, |value| {
            let name = value.as_str()?.to_ascii_lowercase();
            if matches!(&name[..], b"preserve" | b"react-native") {
                return Some(loader.jsx_of_project);
            }
            let emit = parse_jsx_emit(&name).map(|emit| (Some(emit.0), emit.1))?;
            if loader.is_plain_chain {
                loader.jsx_of_project = emit;
            }
            Some(emit)
        });
        parse_option(
            options,
            b"jsxFragmentFactory",
            &mut self.fragment,
            identifiers,
        );
        parse_option(
            options,
            b"jsxImportSource",
            &mut self.import_source,
            |value| Some(from_portable_specifier(value.as_str()?).into_owned()),
        );
    }

    fn apply_extended_config(&mut self, base: JsxFields) {
        overwrite(&mut self.emit, base.emit);
        overwrite(&mut self.factory, base.factory);
        overwrite(&mut self.fragment, base.fragment);
        overwrite(&mut self.import_source, base.import_source);
    }

    /// Follows `TSConfigJSX::needs_classic_runtime`.
    fn needs_classic_runtime(&self) -> bool {
        self.import_source.is_none()
            && (self.factory.as_ref()).is_some_and(|it| *it != JsxSettings::default().factory)
    }

    fn is_development(&self) -> Option<bool> {
        self.emit?.1
    }

    fn apply_to(&self, base: &JsxSettings) -> JsxSettings {
        let factory = self.factory.as_ref().unwrap_or(&base.factory);
        let fragment = self.fragment.as_ref().unwrap_or(&base.fragment);
        let import_source = self.import_source.as_ref().unwrap_or(&base.import_source);
        JsxSettings {
            runtime: self.emit.and_then(|emit| emit.0).unwrap_or(base.runtime),
            is_development: self.is_development().unwrap_or(base.is_development),
            factory: factory.clone(),
            fragment: fragment.clone(),
            import_source: import_source.clone(),
        }
    }
}

/// What `TSConfigJSON` of `bun_resolver` makes of the same files.
#[derive(Default)]
struct ParsedConfig {
    base_url: Option<Vec<u8>>,
    /// With the directory of the file that has them.
    paths: Option<(Paths, Vec<u8>)>,
    jsx: JsxFields,
    emits_decorator_metadata: Option<bool>,
    experimental_decorators: Option<bool>,
    use_define_for_class_fields: Option<bool>,
    has_compiler_options: bool,
}

impl ParsedConfig {
    fn parse_compiler_options(
        &mut self,
        options: &Json,
        file_dir: &[u8],
        loader: &mut ConfigLoader<'_>,
    ) {
        let config_dir = loader.config_dir;
        self.has_compiler_options = true;
        parse_option(options, b"baseUrl", &mut self.base_url, |value| {
            Some(join(
                file_dir,
                &replace_config_dir(value.as_str()?, config_dir),
            ))
        });
        parse_option(options, b"paths", &mut self.paths, |value| {
            let entries = match value {
                Json::Null => &[],
                _ => value.as_object()?,
            };
            Some((parse_paths(entries, config_dir), file_dir.to_vec()))
        });
        self.jsx.parse(options, loader);
        let option = &mut loader.asks_for_metadata;
        parse_option(options, b"emitDecoratorMetadata", option, Json::as_bool);
        if loader.is_plain_chain {
            let option = &mut self.emits_decorator_metadata;
            parse_option(options, b"emitDecoratorMetadata", option, Json::as_bool);
        }
        for (key, option) in [
            ("experimentalDecorators", &mut self.experimental_decorators),
            (
                "useDefineForClassFields",
                &mut self.use_define_for_class_fields,
            ),
        ] {
            parse_option(options, key.as_bytes(), option, Json::as_bool);
        }
    }

    fn apply_extended_config(&mut self, base: ParsedConfig) {
        overwrite(&mut self.base_url, base.base_url);
        overwrite(&mut self.paths, base.paths);
        self.jsx.apply_extended_config(base.jsx);
        overwrite(
            &mut self.emits_decorator_metadata,
            base.emits_decorator_metadata,
        );
        overwrite(
            &mut self.experimental_decorators,
            base.experimental_decorators,
        );
        overwrite(
            &mut self.use_define_for_class_fields,
            base.use_define_for_class_fields,
        );
    }
}

struct ConfigLoader<'a> {
    config_dir: &'a [u8],
    /// The files that are being parsed, each extending the next.
    visited: Vec<Vec<u8>>,
    /// See `ConfigOrigin::Project` of `bun_options_types`.
    is_plain_chain: bool,
    /// The latest "jsx" of a plain chain, which "preserve" keeps.
    jsx_of_project: (Option<JsxRuntime>, Option<bool>),
    /// See `TSConfigLoader` of `bun_resolver` for these two.
    asks_for_metadata: Option<bool>,
    innermost_has_decorators: Option<bool>,
    bases_left: usize,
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
                self.read_config(&path, 0)
                    .filter(|it| it.has_compiler_options)
            });
        let stated = stated.unwrap_or_default();
        let options = self.code_options();
        let is_development = (options.forced_jsx_development)
            .or_else(|| stated.jsx.is_development())
            .unwrap_or(options.jsx.is_development);
        let settings = self.session.keep(TranspileSettings {
            jsx: JsxSettings {
                is_development,
                ..stated.jsx.apply_to(&JsxSettings::default())
            },
            experimental_decorators: stated.experimental_decorators == Some(true),
            emits_decorator_metadata: stated.emits_decorator_metadata == Some(true),
            use_define_for_class_fields: stated.use_define_for_class_fields,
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
        let mut merged = self.load_merged(path)?;
        let session: &'h Session = self.session;
        let arena = session.arena();
        let (mut entries, file_dir) = merged.paths.take().unwrap_or_default();
        let paths_directory = merged.base_url.as_ref().unwrap_or(&file_dir);
        if merged.base_url.is_none() {
            entries.retain_mut(|(_, substitutions)| {
                substitutions.retain(|text| is_relative_or_rooted(text));
                !substitutions.is_empty()
            });
        }
        let paths = entries.iter().map(|(key, substitutions)| {
            let absolute = substitutions
                .iter()
                .map(|it| self.keep(&join(paths_directory, it)));
            let absolute: &'h [&'h [u8]] = arena.alloc_slice_fill_iter(absolute);
            (self.keep(key), absolute)
        });
        let config: &'h CodeConfig<'h> = arena.alloc(CodeConfig {
            base_url: merged.base_url.as_deref().map(|it| self.keep(it)),
            paths: arena.alloc_slice_fill_iter(paths),
            paths_directory: self.keep(paths_directory),
            settings: self.create_settings(&merged),
        });
        Some(config)
    }

    fn load_merged(&self, path: &[u8]) -> Option<ParsedConfig> {
        let directory = parent_directory(path);
        let is_of_dependency =
            is_in_node_modules(directory) && !self.is_under_tsconfig_override(directory);
        self.read_config(
            path,
            if is_of_dependency {
                0
            } else {
                MAX_BASE_CONFIGS
            },
        )
    }

    fn read_config(&self, path: &[u8], max_bases: usize) -> Option<ParsedConfig> {
        let mut loader = ConfigLoader {
            config_dir: parent_directory(path),
            visited: Vec::new(),
            is_plain_chain: true,
            jsx_of_project: (None, None),
            asks_for_metadata: None,
            innermost_has_decorators: None,
            bases_left: max_bases,
        };
        let mut config = self.parse_config(path, &mut loader)?;
        if loader.asks_for_metadata == Some(true)
            && config.emits_decorator_metadata.is_none()
            && loader.innermost_has_decorators == Some(false)
        {
            config.experimental_decorators = None;
        }
        if matches!(config.jsx.emit, Some((Some(JsxRuntime::Classic), _)))
            && !config.jsx.needs_classic_runtime()
        {
            config.jsx.emit = Some(loader.jsx_of_project);
        }
        Some(config)
    }

    #[optimize(size)]
    fn parse_config(&self, path: &[u8], loader: &mut ConfigLoader<'_>) -> Option<ParsedConfig> {
        let text = self.host.read(path)?;
        let arena = self.session.arena();
        let json = self.code_host().parse_runtime_tsconfig(arena, &text)?;
        let mut config = ParsedConfig::default();

        let extends = get_first(&json, b"extends")
            .map(|it| it.as_array().unwrap_or_else(|| std::slice::from_ref(it)));
        loader.visited.push(path.to_vec());
        let was_plain_chain = loader.is_plain_chain;
        let exact_path = (get_first(&json, b"extends").and_then(Json::as_str))
            .filter(|_| was_plain_chain && !is_in_node_modules(parent_directory(path)))
            .map(|name| join(parent_directory(path), name));
        for name in extends.into_iter().flatten().filter_map(Json::as_str) {
            if loader.bases_left == 0 || !bun_core::StackCheck::init().is_safe_to_recurse() {
                break;
            }
            loader.bases_left -= 1;
            let base = self.find_base_config(path, name);
            loader.is_plain_chain = exact_path.as_ref() == Some(&base);
            if !loader.visited.contains(&base)
                && let Some(mut base) = self.parse_config(&base, loader)
            {
                if !loader.is_plain_chain && self.code_options().is_jsx_explicit {
                    base.jsx = JsxFields::default();
                }
                config.apply_extended_config(base);
            }
        }
        loader.is_plain_chain = was_plain_chain;
        loader.visited.pop();

        if let Some(options) = get_first(&json, b"compilerOptions") {
            config.parse_compiler_options(options, parent_directory(path), loader);
        }
        if loader.is_plain_chain {
            let stated = get_first(&json, b"compilerOptions")
                .and_then(|it| get_first(it, b"experimentalDecorators")?.as_bool());
            (loader.innermost_has_decorators).get_or_insert_with(|| stated == Some(true));
        }
        Some(config)
    }

    fn find_base_config(&self, path: &[u8], name: &[u8]) -> Vec<u8> {
        let specifier = strings::replace_owned(name, b"\\", b"/");
        if !name.is_empty()
            && !is_relative_or_rooted(&specifier)
            && let Some(file) = resolve_config(self.host, self.session, &specifier, path)
        {
            return file;
        }
        let file = join(parent_directory(path), name);
        match *specifier {
            [b'.'] | [b'.', b'.'] => inside(&file, b"tsconfig.json"),
            [] | [.., b'/'] => inside(&file, b".json"),
            _ if file.ends_with(b".json") || self.is_file(&file) => file,
            _ => [&file[..], b".json"].concat(),
        }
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
        })
    }

    fn load_config_that_bun_run_takes(&self) -> Option<ParsedConfig> {
        let working_directory = &self.code_options().working_directory;
        let find_in_working_directory = || self.find_config_file(working_directory);
        let path = self.override_path().or_else(find_in_working_directory);
        path.and_then(|path| self.load_merged(&path))
    }

    fn is_jsx_development(&self) -> bool {
        *self.config_caches().is_development.get_or_init(|| {
            let options = self.code_options();
            if let Some(forced) = options.forced_jsx_development {
                return forced;
            }
            let taken = self.load_config_that_bun_run_takes();
            let written = taken.and_then(|taken| taken.jsx.is_development());
            written.unwrap_or(options.jsx.is_development)
        })
    }
}

fn overwrite<T>(option: &mut Option<T>, value: Option<T>) {
    if value.is_some() {
        *option = value;
    }
}

fn parse_option<T>(
    options: &Json,
    key: &[u8],
    option: &mut Option<T>,
    parse: impl FnOnce(&Json) -> Option<T>,
) {
    match get_first(options, key) {
        Some(null @ Json::Null) => *option = parse(null),
        written => overwrite(option, written.and_then(parse)),
    }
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
    match text.strip_prefix(b"${configDir}") {
        Some([b'/' | b'\\', rest @ ..] | rest) => inside(config_dir, rest),
        None => text.to_vec(),
    }
}

fn is_valid_pattern(text: &[u8]) -> bool {
    strings::count_char(text, b'*') <= 1
}

fn is_relative_or_rooted(text: &[u8]) -> bool {
    path_is_relative(text)
        || matches!(text, [b'/' | b'\\', ..])
        || matches!(text, [drive, b':', b'/' | b'\\', ..] if drive.is_ascii_alphabetic())
}

#[cfg(test)]
mod tests;
