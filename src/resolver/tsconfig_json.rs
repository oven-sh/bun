use bun_collections::ArrayHashMap;
use bun_core::strings;
use bun_js_parser::lexer as js_lexer;
use bun_options_types::tsconfig::TSConfig;
use bun_parsers::json_parser;
use bun_paths::portable::{self, from_portable_rooted};
use bun_sys::converted_spelling;
use enumset::{EnumSet, EnumSetType};

// D042: `options::jsx::{Pragma, Runtime, ImportSource, RUNTIME_MAP, ...}` is
// the canonical `bun_options_types::jsx` module. `merge_jsx` uses
// `JsxFieldSet` (not emptiness) to track was-set.
pub mod options {
    pub use bun_options_types::jsx;
}

/// Selects strict JSON vs JSONC (comments + trailing commas) parsing in
/// `JsonCache::parse_json`.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum JsonMode {
    Json,
    Jsonc,
}

/// JSON parse cache. Lives below `bun_bundler::cache` so the resolver names it
/// directly — `bun_parsers::json_parser` is lower-tier than the resolver, so no
/// cycle exists.
///
/// The arena is lazy-initialized on first `parse()`. `Resolver::for_worker`
/// creates one `CacheSet` (and thus one `JsonCache`) per bundler worker thread,
/// but those workers share the global `DirInfo` cache and almost never call
/// `parse_*` themselves — eagerly constructing `Arena::new()` here costs one
/// `mi_heap_new` per worker (≈11 empty heaps on a typical build/elysia run).
pub struct JsonCache {
    bump: Option<bun_alloc::Arena>,
}

impl JsonCache {
    pub(crate) fn init() -> JsonCache {
        JsonCache { bump: None }
    }

    #[inline]
    fn parse(
        &mut self,
        log: &bun_ast::Log,
        source: &bun_ast::Source,
        func: fn(
            &bun_ast::Source,
            &bun_ast::Log,
            &bun_alloc::Arena,
        ) -> Result<bun_ast::Expr, bun_parsers::Error>,
    ) -> Option<bun_ast::Expr> {
        let temp_log = bun_ast::Log::init();
        let bump = self.bump.get_or_insert_with(bun_alloc::Arena::new);
        let result = func(source, &temp_log, bump).ok();
        temp_log.append_to(log);
        result
    }

    #[inline]
    fn parse_rows(
        &mut self,
        log: &bun_ast::Log,
        source: &bun_ast::Source,
        func: fn(
            &bun_ast::Source,
            &bun_ast::Log,
        ) -> Result<json_parser::ParsedJson, bun_parsers::Error>,
    ) -> Option<json_parser::ParsedJson> {
        let temp_log = bun_ast::Log::init();
        let result = func(source, &temp_log).ok();
        temp_log.append_to(log);
        result
    }

    /// Parses tsconfig.json/jsconfig.json source as JSONC into the immutable row AST.
    #[inline]
    pub(crate) fn parse_tsconfig(
        &mut self,
        log: &bun_ast::Log,
        source: &bun_ast::Source,
    ) -> Option<json_parser::ParsedJson> {
        self.parse_rows(log, source, json_parser::ParsedJson::parse_jsonc)
    }

    /// Parses package.json source into the immutable row AST.
    #[inline]
    pub(crate) fn parse_package_json(
        &mut self,
        log: &bun_ast::Log,
        source: &bun_ast::Source,
    ) -> Option<json_parser::ParsedJson> {
        self.parse_rows(log, source, json_parser::ParsedJson::parse_package_json)
    }

    /// Parses JSON source into the cache arena using `mode` to pick strict
    /// JSON vs JSONC.
    #[inline]
    pub fn parse_json(
        &mut self,
        log: &bun_ast::Log,
        source: &bun_ast::Source,
        mode: JsonMode,
    ) -> Option<bun_ast::Expr> {
        // tsconfig.* and jsconfig.* files are JSON files, but they are not valid JSON files.
        // They are JSON files with comments and trailing commas.
        // Sometimes tooling expects this to work.
        self.parse(
            log,
            source,
            match mode {
                JsonMode::Jsonc => json_parser::parse_ts_config,
                JsonMode::Json => json_parser::parse_utf8,
            },
        )
    }
}

// Heuristic: you probably don't have 100 of these
// Probably like 5-10
// Array iteration is faster and deterministically ordered in that case.
// Both keys and values are owned (`Box`/`Vec`) and freed when the map drops.
pub(crate) type PathsMap = ArrayHashMap<Box<[u8]>, Vec<Box<[u8]>>>;

// Hand-listed Pragma fields actually used below.
#[derive(EnumSetType, Debug)]
pub(crate) enum JsxField {
    Factory,
    Fragment,
    ImportSource,
    Runtime,
    Development,
}

pub(crate) type JsxFieldSet = EnumSet<JsxField>;

/// The JSX options that bunfig.toml, a `--jsx-*` flag or `Bun.build({ jsx })` states. The files of the project's
/// tsconfig.json do not decide them.
#[derive(Clone, Copy, Default)]
pub struct StatedJsx {
    pub(crate) fields: JsxFieldSet,
    /// The tsconfig.json nearest to the working directory. `None` under `--tsconfig-override`.
    pub(crate) project: Option<&'static TSConfigJSON>,
}

impl StatedJsx {
    pub(crate) fn fields_of(user: &bun_options_types::schema::api::Jsx) -> JsxFieldSet {
        use bun_options_types::schema::api::{JsxOrigin, JsxRuntime};
        [
            (JsxField::Factory, !user.factory.is_empty()),
            (JsxField::Fragment, !user.fragment.is_empty()),
            (JsxField::ImportSource, !user.import_source.is_empty()),
            (JsxField::Runtime, user.runtime != JsxRuntime::_none),
            (
                JsxField::Development,
                user.development_origin == JsxOrigin::Stated,
            ),
        ]
        .into_iter()
        .filter_map(|(field, is_stated)| is_stated.then_some(field))
        .collect()
    }
}

pub struct TSConfigJSON {
    pub(crate) abs_path: Box<[u8]>,

    /// The absolute path of "compilerOptions.baseUrl"
    pub(crate) base_url: Box<[u8]>,

    /// This is used if "Paths" is non-nil. It's equal to "BaseURL" except if
    /// "BaseURL" is missing, in which case it is as if "BaseURL" was ".". This
    /// is to implement the "paths without baseUrl" feature from TypeScript 4.1.
    /// More info: https://github.com/microsoft/TypeScript/issues/31869
    pub(crate) base_url_for_paths: Box<[u8]>,

    /// The verbatim values of "compilerOptions.paths". The keys are patterns to
    /// match and the values are arrays of fallback paths to search. Each key and
    /// each fallback path can optionally have a single "*" wildcard character.
    /// If both the key and the value have a wildcard, the substring matched by
    /// the wildcard is substituted into the fallback path. The keys represent
    /// module-style path names and the fallback paths are relative to the
    /// "baseUrl" value in the "tsconfig.json" file.
    pub(crate) paths: PathsMap,

    pub jsx: options::jsx::Pragma,
    pub(crate) jsx_flags: JsxFieldSet,
    /// Those of `jsx_flags` that come from a file that is `TSConfigFile::is_shared`.
    pub(crate) shared_jsx_flags: JsxFieldSet,
    /// This file and those it extends, each with the fields of `jsx_flags` that come from it.
    pub(crate) jsx_files: Vec<(Box<[u8]>, JsxFieldSet)>,

    pub(crate) preserve_imports_not_used_as_values: Option<bool>,

    pub emit_decorator_metadata: Option<bool>,
    pub experimental_decorators: Option<bool>,
    /// `None` = unset ([[Define]] class-field semantics, unless a build has an old "target").
    pub use_define_for_class_fields: Option<bool>,
    pub(crate) is_target_before_es2022: Option<bool>,
    pub(crate) has_compiler_options: bool,
}

/// One file of an "extends" chain. Its "paths" can rely on the "baseUrl" of another.
pub struct TSConfigFile {
    pub(crate) config: Box<TSConfigJSON>,
    pub(crate) extends: Vec<Box<[u8]>>,
    pub(crate) extends_array: bool,
    /// Reached through a package, an array or a path without ".json". Bun 1.5 ignores such a file.
    pub(crate) is_shared: bool,
    /// The options that are `null`, which are not inherited.
    cleared_options: Vec<Box<[u8]>>,
    pub(crate) states_base_url: bool,
    warnings_without_base_url: bun_ast::Log,
}

impl TSConfigFile {
    /// Takes out of a shared base what would break a `project` that runs without it.
    pub(crate) fn give_way_to(&mut self, project: &[TSConfigFile]) {
        let base = &mut *self.config;
        // A catch-all hides packages: `"baseUrl": "."` leads "react" to the "react.json" beside the base.
        base.base_url = Box::default();
        base.paths.retain(|key, _| **key != *b"*");
        // It would turn imports of types into real ones.
        if project
            .iter()
            .any(|it| it.config.experimental_decorators.is_some())
        {
            base.emit_decorator_metadata = None;
        }
        // It would need an import of the factory in every file, also in dependencies.
        if base.jsx.runtime == options::jsx::Runtime::Classic {
            base.jsx_flags -= JsxField::Runtime;
            base.jsx.runtime = options::jsx::Runtime::Automatic;
        }
    }

    /// For the "baseUrl" of a shared base. It does not move the project's relative "paths", which work without it.
    pub(crate) fn start_paths_at(&mut self, base_url: &[u8]) {
        for path in self.config.paths.values_mut().iter_mut().flatten() {
            if self.is_shared || !TSConfigJSON::is_relative_or_rooted(path) {
                *path = crate::resolve_keeping_sep(&[base_url, path])
                    .as_bytes()
                    .into();
            }
        }
    }

    /// For a file that is not merged with any other.
    pub fn alone(self, log: &bun_ast::Log) -> Box<TSConfigJSON> {
        let has_base_url = self.states_base_url;
        self.into_config(log, has_base_url)
    }

    pub(crate) fn into_config(
        mut self,
        log: &bun_ast::Log,
        chain_has_base_url: bool,
    ) -> Box<TSConfigJSON> {
        if !chain_has_base_url {
            if !self.is_shared {
                self.warnings_without_base_url.append_to(log);
            }
            self.config.paths.retain(|_, substitutions| {
                substitutions.retain(|it| TSConfigJSON::is_relative_or_rooted(it));
                !substitutions.is_empty()
            });
        }
        self.config
    }
}

pub(crate) struct PathsWildcardMatch<'a> {
    pub(crate) prefix: &'a [u8],
    pub(crate) suffix: &'a [u8],
    pub(crate) original_paths: &'a [Box<[u8]>],
}

impl Default for TSConfigJSON {
    fn default() -> Self {
        Self {
            abs_path: Box::default(),
            base_url: Box::default(),
            base_url_for_paths: Box::default(),
            paths: PathsMap::default(),
            jsx: options::jsx::Pragma::default(),
            jsx_flags: JsxFieldSet::empty(),
            shared_jsx_flags: JsxFieldSet::empty(),
            jsx_files: Vec::new(),
            preserve_imports_not_used_as_values: Some(false),
            emit_decorator_metadata: None,
            experimental_decorators: None,
            use_define_for_class_fields: None,
            is_target_before_es2022: None,
            has_compiler_options: false,
        }
    }
}

impl PartialEq for TSConfigJSON {
    fn eq(&self, other: &Self) -> bool {
        let Self {
            abs_path,
            base_url,
            base_url_for_paths,
            paths,
            jsx,
            jsx_flags,
            shared_jsx_flags,
            jsx_files,
            preserve_imports_not_used_as_values,
            emit_decorator_metadata,
            experimental_decorators,
            use_define_for_class_fields,
            is_target_before_es2022,
            has_compiler_options,
        } = self;
        *abs_path == other.abs_path
            && *base_url == other.base_url
            && *base_url_for_paths == other.base_url_for_paths
            && paths.keys() == other.paths.keys()
            && paths.values() == other.paths.values()
            && *jsx == other.jsx
            && *jsx_flags == other.jsx_flags
            && *shared_jsx_flags == other.shared_jsx_flags
            && *jsx_files == other.jsx_files
            && *preserve_imports_not_used_as_values == other.preserve_imports_not_used_as_values
            && *emit_decorator_metadata == other.emit_decorator_metadata
            && *experimental_decorators == other.experimental_decorators
            && *use_define_for_class_fields == other.use_define_for_class_fields
            && *is_target_before_es2022 == other.is_target_before_es2022
            && *has_compiler_options == other.has_compiler_options
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum ImportsNotUsedAsValue {
    Preserve,
    Err,
    Remove,
    Invalid,
}

bun_core::comptime_string_map! {
    pub(crate) static IMPORTS_NOT_USED_AS_VALUE_LIST: ImportsNotUsedAsValue = {
        b"preserve" => ImportsNotUsedAsValue::Preserve,
        b"error" => ImportsNotUsedAsValue::Err,
        b"remove" => ImportsNotUsedAsValue::Remove,
    };
}

const TARGETS_BEFORE_ES2022: [&[u8]; 10] = [
    b"es3", b"es5", b"es6", b"es2015", b"es2016", b"es2017", b"es2018", b"es2019", b"es2020",
    b"es2021",
];

// Hidden by default, enabled via `BUN_DEBUG_alloc=1`. Tests count `new(TSConfigJSON)` /
// `destroy(TSConfigJSON)` lines to assert the extends-chain merge frees intermediates.
bun_core::declare_scope!(alloc, hidden);

impl TSConfigJSON {
    #[inline]
    pub(crate) fn new(v: Self) -> Box<Self> {
        let boxed = Box::new(v);
        if cfg!(debug_assertions) {
            bun_core::scoped_log!(alloc, "new(TSConfigJSON) = {:p}", boxed.as_ref());
        }
        boxed
    }

    // Logs under `.alloc` then frees.
    #[inline]
    pub(crate) fn destroy(boxed: Box<Self>) {
        if cfg!(debug_assertions) {
            bun_core::scoped_log!(alloc, "destroy(TSConfigJSON) = {:p}", boxed.as_ref());
        }
        drop(boxed);
    }

    /// One name for a file, through whichever link its directory was reached.
    pub(crate) fn name_jsx_files_by_real_path(&mut self) {
        let mut buffer = bun_paths::path_buffer_pool::get();
        for (file, _) in &mut self.jsx_files {
            if let Ok(real) = bun_sys::realpath(&bun_paths::Path::from(&**file), &mut buffer) {
                *file = real.into();
            }
        }
    }

    pub(crate) fn has_base_url(&self) -> bool {
        !self.base_url.is_empty()
    }

    pub(crate) fn abs_base_url_for_paths(&self) -> &[u8] {
        // The explicit base URL should take precedence over the implicit base URL
        // if present. This matters when a tsconfig.json file overrides "baseUrl"
        // from another extended tsconfig.json file but doesn't override "paths".
        if self.has_base_url() {
            &self.base_url
        } else {
            &self.base_url_for_paths
        }
    }

    pub(crate) fn match_paths_wildcard(&self, path: &[u8]) -> Option<PathsWildcardMatch<'_>> {
        let mut longest_match: Option<PathsWildcardMatch> = None;

        for (key, original_paths) in self.paths.keys().iter().zip(self.paths.values().iter()) {
            if let Some(star) = strings::index_of_char_usize(key, b'*') {
                let prefix = &key[..star];
                let suffix = &key[star + 1..];

                // Find the match with the longest prefix. If two matches have the same
                // prefix length, pick the one with the longest suffix. This second edge
                // case isn't handled by the TypeScript compiler, but we handle it
                // because we want the output to always be deterministic
                if path.len() >= prefix.len() + suffix.len()
                    && path.starts_with(prefix)
                    && path.ends_with(suffix)
                    && longest_match.as_ref().is_none_or(|longest| {
                        (prefix.len(), suffix.len()) > (longest.prefix.len(), longest.suffix.len())
                    })
                {
                    longest_match = Some(PathsWildcardMatch {
                        prefix,
                        suffix,
                        original_paths,
                    });
                }
            }
        }

        longest_match
    }

    /// A key other than "*", which is "baseUrl" by another name.
    pub(crate) fn has_paths_key_for(&self, path: &[u8]) -> bool {
        self.paths.keys().iter().any(|key| **key == *path)
            || (self.match_paths_wildcard(path))
                .is_some_and(|it| !it.prefix.is_empty() || !it.suffix.is_empty())
    }

    pub(crate) fn is_inside_node_modules(&self) -> bool {
        crate::fs::Path::init(&self.abs_path).is_node_module()
    }

    /// An installed package is not written for the project's "target".
    pub fn is_target_before_es2022_for(&self, path: &crate::fs::Path<'_>) -> Option<bool> {
        self.is_target_before_es2022
            .filter(|_| !path.is_node_module())
    }

    pub fn settings(&self) -> TSConfig {
        TSConfig {
            is_target_before_es2022: None,
            emit_decorator_metadata: Some(self.emit_decorator_metadata == Some(true)),
            experimental_decorators: self.experimental_decorators,
            use_define_for_class_fields: self.use_define_for_class_fields,
        }
    }

    pub fn merge_jsx(&self, current: options::jsx::Pragma) -> options::jsx::Pragma {
        self.merge_jsx_fields(current, self.jsx_flags)
    }

    /// `merge_jsx`, where what a file of the project or a shared base states gives way to `user`.
    pub fn merge_jsx_under(
        &self,
        user: &StatedJsx,
        current: options::jsx::Pragma,
    ) -> options::jsx::Pragma {
        let mut fields = self.jsx_flags - (self.shared_jsx_flags & user.fields);
        if let Some(project) = user.project
            && !fields.is_disjoint(user.fields)
        {
            for (file, of_file) in &self.jsx_files {
                if project.jsx_files.iter().any(|(path, _)| path == file) {
                    fields -= *of_file & user.fields;
                }
            }
        }
        self.merge_jsx_fields(current, fields)
    }

    fn merge_jsx_fields(
        &self,
        current: options::jsx::Pragma,
        fields: JsxFieldSet,
    ) -> options::jsx::Pragma {
        let mut out = current;

        if fields.contains(JsxField::Factory) {
            out.factory = self.jsx.factory.clone();
        }

        if fields.contains(JsxField::Fragment) {
            out.fragment = self.jsx.fragment.clone();
        }

        if fields.contains(JsxField::ImportSource) {
            out.import_source = self.jsx.import_source.clone();
            out.package_name.clone_from(&self.jsx.package_name);
        }

        if fields.contains(JsxField::Runtime) {
            out.runtime = self.jsx.runtime;
        }

        if fields.contains(JsxField::Development) {
            out.development = self.jsx.development;
        }

        out
    }

    /// Support ${configDir}, but avoid allocating when possible.
    ///
    /// https://github.com/microsoft/TypeScript/issues/57485
    ///
    /// https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-5.html#the-configdir-template-variable-for-configuration-files
    ///
    /// https://github.com/oven-sh/bun/issues/11752
    ///
    // Note that the way tsc does this is slightly different. They replace
    // "${configDir}" with "./" and then convert it to an absolute path sometimes.
    // We convert it to an absolute path during module resolution, so we shouldn't need to do that here.
    // https://github.com/microsoft/TypeScript/blob/ef802b1e4ddaf8d6e61d6005614dd796520448f8/src/compiler/commandLineParser.ts#L3243-L3245
    fn str_replacing_templates(input: Box<[u8]>, config_dir: &[u8]) -> Box<[u8]> {
        const TEMPLATE: &[u8] = b"${configDir}";
        let mut remaining: &[u8] = &input;
        let mut string_builder = bun_core::StringBuilder {
            len: 0,
            cap: 0,
            ptr: None,
        };

        // There's only one template variable we support, so we can keep this simple for now.
        while let Some(index) = strings::index_of(remaining, TEMPLATE) {
            string_builder.count(&remaining[..index]);
            string_builder.count(config_dir);
            remaining = &remaining[index + TEMPLATE.len()..];
        }

        // If we didn't find any template variables, return the original string without allocating.
        if remaining.len() == input.len() {
            return input;
        }

        string_builder.count_z(remaining);
        string_builder.allocate();

        remaining = &input;
        while let Some(index) = strings::index_of(remaining, TEMPLATE) {
            let _ = string_builder.append(&remaining[..index]);
            let _ = string_builder.append(config_dir);
            remaining = &remaining[index + TEMPLATE.len()..];
        }

        // The extra null-byte here is unnecessary. But it's kind of nice in the debugger sometimes.
        let _ = string_builder.append_z(remaining);

        let len = string_builder.len - 1;
        let written = string_builder.allocated_slice();
        Box::from(&written[..len])
    }

    /// `overriding`: the files that go before this one in an "extends" chain, from the one that starts it.
    #[inline(never)]
    pub fn parse(
        log: &bun_ast::Log,
        source: &bun_ast::Source,
        overriding: &[TSConfigFile],
        json_cache: &mut JsonCache,
    ) -> Option<TSConfigFile> {
        bun_removable_features::removable_definition!(PackageFiles, Self::parse);
        // Unfortunately "tsconfig.json" isn't actually JSON. It's some other
        // format that appears to be defined by the implementation details of the
        // TypeScript compiler.
        //
        // Attempt to parse it anyway by modifying the JSON parser, but just for
        // these particular files. This is likely not a completely accurate
        // emulation of what the TypeScript compiler does (e.g. string escape
        // behavior may also be different).

        let parsed = json_cache.parse_tsconfig(log, source)?;
        let json: bun_ast::Expr = parsed.root;
        let config_dir = match overriding.first() {
            Some(root) => crate::fs::Path::init(&root.config.abs_path).source_dir(),
            None => source.path.source_dir(),
        };

        bun_analytics::features::tsconfig.fetch_add(1, core::sync::atomic::Ordering::Relaxed);

        let mut result = TSConfigJSON {
            abs_path: Box::from(source.path.text),
            paths: PathsMap::default(),
            ..Default::default()
        };
        // PERF: avoid re-scanning each JSON object's
        // property vector once per field — `expr.asProperty(...)` is an O(n)
        // linear scan, and there are ~11 of them on `compilerOptions` plus 2 on
        // the top-level object, so a typical tsconfig walks `compilerOptions`
        // ~11×. Instead, do a single pass over each object's property list,
        // recording the *first* occurrence of each key we care about (matching
        // `asProperty`'s "first match wins" semantics via the `Option::is_none`
        // guards), then handle them below in the original fixed order so any
        // inter-field ordering (`baseUrl` before `paths`, `jsx` before
        // `jsxImportSource`) is preserved.
        let mut extends_value: Option<&bun_ast::E::JsonValue> = None;
        let mut compiler_opts: Option<&bun_ast::E::JsonValue> = None;
        if let bun_ast::ExprData::EObjectJSON(obj) = &json.data {
            for property in obj.get().properties() {
                match property.key.slice() {
                    b"extends" if extends_value.is_none() => extends_value = Some(&property.value),
                    b"compilerOptions" if compiler_opts.is_none() => {
                        compiler_opts = Some(&property.value)
                    }
                    _ => {}
                }
            }
        }

        let mut extends = Vec::new();
        if let Some(extends_value) = extends_value {
            let items = match extends_value.as_array() {
                Some(array) => array.items(),
                None => core::slice::from_ref(extends_value),
            };
            extends.extend(
                (items.iter().filter_map(|it| it.as_str()))
                    .filter(|it| !it.is_empty())
                    .map(|it| converted_spelling(it, from_portable_rooted).into()),
            );
        }
        let mut cleared_options = Vec::new();
        let mut has_base_url = false;
        let warnings_without_base_url = bun_ast::Log::init();
        warnings_without_base_url.level.set(log.level.get());

        // Parse "compilerOptions"
        if let Some(compiler_opts) = compiler_opts {
            result.has_compiler_options = true;
            // Single pass over `compilerOptions`' properties; first occurrence
            // of each key wins (matching `asProperty`).
            let mut base_url_v: Option<&bun_ast::E::JsonValue> = None;
            let mut emit_decorator_metadata_v: Option<&bun_ast::E::JsonValue> = None;
            let mut experimental_decorators_v: Option<&bun_ast::E::JsonValue> = None;
            let mut use_define_for_class_fields_v: Option<&bun_ast::E::JsonValue> = None;
            let mut target_v: Option<&bun_ast::E::JsonValue> = None;
            let mut jsx_factory_v: Option<(&bun_ast::E::JsonValue, bun_ast::Loc)> = None;
            let mut jsx_fragment_factory_v: Option<(&bun_ast::E::JsonValue, bun_ast::Loc)> = None;
            let mut jsx_v: Option<&bun_ast::E::JsonValue> = None;
            let mut jsx_import_source_v: Option<&bun_ast::E::JsonValue> = None;
            let mut imports_not_used_v: Option<(&bun_ast::E::JsonValue, bun_ast::Loc)> = None;
            let mut module_suffixes_v: Option<(&bun_ast::E::JsonValue, bun_ast::Loc)> = None;
            let mut paths_v: Option<&bun_ast::E::JsonValue> = None;

            if let Some(obj) = compiler_opts.as_object() {
                for property in obj.properties() {
                    let value = &property.value;
                    let loc = property.key_loc;
                    match property.key.slice() {
                        key if (overriding.iter().flat_map(|it| &it.cleared_options))
                            .any(|it| **it == *key) => {}
                        key if matches!(value, bun_ast::E::JsonValue::Null) => {
                            cleared_options.push(Box::from(key))
                        }
                        b"baseUrl" if base_url_v.is_none() => base_url_v = Some(value),
                        b"emitDecoratorMetadata" if emit_decorator_metadata_v.is_none() => {
                            emit_decorator_metadata_v = Some(value)
                        }
                        b"experimentalDecorators" if experimental_decorators_v.is_none() => {
                            experimental_decorators_v = Some(value)
                        }
                        b"useDefineForClassFields" if use_define_for_class_fields_v.is_none() => {
                            use_define_for_class_fields_v = Some(value)
                        }
                        b"target" if target_v.is_none() => target_v = Some(value),
                        b"jsxFactory" if jsx_factory_v.is_none() => {
                            jsx_factory_v = Some((value, loc))
                        }
                        b"jsxFragmentFactory" if jsx_fragment_factory_v.is_none() => {
                            jsx_fragment_factory_v = Some((value, loc))
                        }
                        b"jsx" if jsx_v.is_none() => jsx_v = Some(value),
                        b"jsxImportSource" if jsx_import_source_v.is_none() => {
                            jsx_import_source_v = Some(value)
                        }
                        b"importsNotUsedAsValues" if imports_not_used_v.is_none() => {
                            imports_not_used_v = Some((value, loc))
                        }
                        b"moduleSuffixes" if module_suffixes_v.is_none() => {
                            module_suffixes_v = Some((value, loc))
                        }
                        b"paths" if paths_v.is_none() => paths_v = Some(value),
                        _ => {}
                    }
                }
            }

            // Parse "baseUrl"
            if let Some(base_url_prop) = base_url_v {
                if let Some(base_url) = base_url_prop.as_str() {
                    let base_url = converted_spelling(base_url, from_portable_rooted);
                    result.base_url =
                        Self::str_replacing_templates(Box::from(base_url), config_dir);
                    has_base_url = true;
                }
            }

            // Parse "emitDecoratorMetadata"
            if let Some(&bun_ast::E::JsonValue::Boolean(val)) = emit_decorator_metadata_v {
                result.emit_decorator_metadata = Some(val);
            }

            // Parse "experimentalDecorators"
            if let Some(&bun_ast::E::JsonValue::Boolean(val)) = experimental_decorators_v {
                result.experimental_decorators = Some(val);
            }

            // Parse "useDefineForClassFields"
            if let Some(&bun_ast::E::JsonValue::Boolean(val)) = use_define_for_class_fields_v {
                result.use_define_for_class_fields = Some(val);
            }

            // Parse "target"
            if let Some(target) = target_v.and_then(|it| it.as_str()) {
                result.is_target_before_es2022 = Some(
                    TARGETS_BEFORE_ES2022
                        .iter()
                        .any(|it| it.eq_ignore_ascii_case(target)),
                );
            }

            // Parse "jsxFactory"
            if let Some((jsx_prop, loc)) = jsx_factory_v {
                if let Some(factory) = jsx_prop
                    .as_str()
                    .and_then(|str| Self::parse_member_expression_for_jsx(log, source, loc, str))
                {
                    result.jsx.factory = factory.into();
                    result.jsx_flags.insert(JsxField::Factory);
                }
            }

            // Parse "jsxFragmentFactory"
            if let Some((jsx_prop, loc)) = jsx_fragment_factory_v {
                if let Some(fragment) = jsx_prop
                    .as_str()
                    .and_then(|str| Self::parse_member_expression_for_jsx(log, source, loc, str))
                {
                    result.jsx.fragment = fragment.into();
                    result.jsx_flags.insert(JsxField::Fragment);
                }
            }

            // https://www.typescriptlang.org/docs/handbook/jsx.html#basic-usages
            if let Some(jsx_prop) = jsx_v {
                if let Some(str) = jsx_prop.as_str() {
                    // PERF: lowercase into a fixed stack buffer instead of
                    // allocating before the map lookup. `RUNTIME_MAP`'s keys
                    // are all lowercase ASCII and the longest
                    // (`b"react-jsxdev"`) is 12 bytes, so a longer value can't
                    // match (`ascii_lowercase_buf` returns `None` when it
                    // can't fit).
                    if let Some((str_lower, len)) = strings::ascii_lowercase_buf::<12>(str) {
                        // - We don't support "preserve" yet
                        if let Some(runtime) = options::jsx::RUNTIME_MAP.get(&str_lower[..len]) {
                            result.jsx.runtime = runtime.runtime;
                            result.jsx_flags.insert(JsxField::Runtime);

                            if let Some(dev) = runtime.development {
                                result.jsx.development = dev;
                                result.jsx_flags.insert(JsxField::Development);
                            }
                        }
                    }
                }
            }

            // Parse "jsxImportSource"
            if let Some(jsx_prop) = jsx_import_source_v {
                if let Some(str) = jsx_prop.as_str() {
                    result.jsx.package_name =
                        portable::from_portable_specifier(str).into_owned().into();
                    result.jsx.set_import_source();
                    result.jsx_flags.insert(JsxField::ImportSource);
                }
            }

            // Parse "importsNotUsedAsValues"
            if let Some((jsx_prop, loc)) = imports_not_used_v {
                // This should never allocate since it will be utf8
                if let Some(str) = jsx_prop.as_str() {
                    match IMPORTS_NOT_USED_AS_VALUE_LIST
                        .get(str)
                        .copied()
                        .unwrap_or(ImportsNotUsedAsValue::Invalid)
                    {
                        ImportsNotUsedAsValue::Preserve | ImportsNotUsedAsValue::Err => {
                            result.preserve_imports_not_used_as_values = Some(true);
                        }
                        ImportsNotUsedAsValue::Remove => {}
                        _ => {
                            let _ = log.add_range_warning_fmt(
                                Some(source),
                                source.range_of_string(loc),
                                format_args!(
                                    "Invalid value \"{}\" for \"importsNotUsedAsValues\"",
                                    bstr::BStr::new(str)
                                ),
                            );
                        }
                    }
                }
            }

            if let Some((prefixes, loc)) = module_suffixes_v {
                if !source.path.is_node_module() {
                    'handle_module_prefixes: {
                        let Some(array) = prefixes.as_array() else {
                            break 'handle_module_prefixes;
                        };
                        for element in array.items() {
                            if let Some(str) = element.as_str() {
                                if !str.is_empty() {
                                    // Only warn when there is actually content
                                    // Sometimes, people do "moduleSuffixes": [""]
                                    let _ = log.add_warning(
                                        Some(source),
                                        loc,
                                        b"moduleSuffixes is not supported yet",
                                    );
                                    break 'handle_module_prefixes;
                                }
                            }
                        }
                    }
                }
            }

            // Parse "paths"
            if let Some(paths_prop) = paths_v {
                if let Some(paths) = paths_prop.as_object() {
                    bun_analytics::features::tsconfig_paths
                        .fetch_add(1, core::sync::atomic::Ordering::Relaxed);

                    result.base_url_for_paths = if !result.base_url.is_empty() {
                        result.base_url.clone()
                    } else {
                        Box::from(b".".as_slice())
                    };
                    result.paths = PathsMap::default();
                    for property in paths.properties() {
                        let key = property.key.slice();
                        let key_loc = property.key_loc;

                        if !Self::is_valid_tsconfig_path_pattern(key, log, source, key_loc) {
                            continue;
                        }

                        // The "paths" field is an object which maps a pattern to an
                        // array of remapping patterns to try, in priority order. See
                        // the documentation for examples of how this is used:
                        // https://www.typescriptlang.org/docs/handbook/module-resolution.html#path-mapping.
                        //
                        // One particular example:
                        //
                        //   {
                        //     "compilerOptions": {
                        //       "baseUrl": "projectRoot",
                        //       "paths": {
                        //         "*": [
                        //           "*",
                        //           "generated/*"
                        //         ]
                        //       }
                        //     }
                        //   }
                        //
                        // Matching "folder1/file2" should first check "projectRoot/folder1/file2"
                        // and then, if that didn't work, also check "projectRoot/generated/folder1/file2".
                        match &property.value {
                            bun_ast::E::JsonValue::Array(e_array) => {
                                let array = e_array.get().items();

                                if !array.is_empty() {
                                    let mut values: Vec<Box<[u8]>> =
                                        Vec::with_capacity(array.len());
                                    let array_loc =
                                        json_parser::property_value_loc(&source.contents, key_loc)
                                            .unwrap_or(key_loc);
                                    let mut item_cursor =
                                        json_parser::array_item_loc(&source.contents, array_loc, 0);
                                    // errdefer allocator.free(values) — handled by Drop.
                                    for item in array.iter() {
                                        let this_item_loc = item_cursor.unwrap_or(key_loc);
                                        item_cursor = item_cursor.and_then(|cur| {
                                            json_parser::array_next_item_loc(&source.contents, cur)
                                        });
                                        if let Some(str_) = item.as_str() {
                                            let item_loc = this_item_loc;
                                            let str_ =
                                                converted_spelling(str_, from_portable_rooted);
                                            let str = Self::str_replacing_templates(
                                                Box::from(str_),
                                                config_dir,
                                            );
                                            // errdefer allocator.free(str) — handled by Drop.
                                            if Self::is_valid_tsconfig_path_pattern(
                                                &str, log, source, item_loc,
                                            ) {
                                                if !has_base_url {
                                                    Self::warn_if_path_needs_base_url(
                                                        &str,
                                                        &warnings_without_base_url,
                                                        source,
                                                        item_loc,
                                                    );
                                                }
                                                values.push(str);
                                            }
                                        }
                                    }
                                    if !values.is_empty() {
                                        // Invalid patterns are filtered out above, so count <= array.len.
                                        // Shrink the allocation so the slice stored in the map is exactly
                                        // what was allocated — callers that later free these values
                                        // (the extends-merge in the resolver) pass the stored slice
                                        // to the allocator, which requires the original length.
                                        values.shrink_to_fit();
                                        result.paths.put(Box::from(key), values);
                                    }
                                    // else: Every entry was invalid; nothing to store. `values` drops here.
                                }
                            }
                            _ => {
                                let _ = log.add_range_warning_fmt(
                                    Some(source),
                                    source.range_of_string(key_loc),
                                    format_args!(
                                        "Substitutions for pattern \"{}\" should be an array",
                                        bstr::BStr::new(key)
                                    ),
                                );
                            }
                        }
                    }
                }
            }
        }

        if cfg!(debug_assertions) && has_base_url {
            debug_assert!(!result.base_url.is_empty());
        }

        Some(TSConfigFile {
            config: TSConfigJSON::new(result),
            extends,
            extends_array: extends_value.is_some_and(|it| it.as_array().is_some()),
            is_shared: false,
            cleared_options,
            states_base_url: has_base_url,
            warnings_without_base_url,
        })
    }

    pub(crate) fn is_valid_tsconfig_path_pattern(
        text: &[u8],
        log: &bun_ast::Log,
        source: &bun_ast::Source,
        loc: bun_ast::Loc,
    ) -> bool {
        let mut found_asterisk = false;
        for &c in text {
            if c == b'*' {
                if found_asterisk {
                    let r = source.range_of_string(loc);
                    let _ = log.add_range_warning_fmt(
                        Some(source),
                        r,
                        format_args!(
                            "Invalid pattern \"{}\", must have at most one \"*\" character",
                            bstr::BStr::new(text)
                        ),
                    );
                    return false;
                }
                found_asterisk = true;
            }
        }

        true
    }

    /// `"React.createElement"` => `["React", "createElement"]`. `None` (after
    /// a warning, unless `text` is empty) when `text` is not a dotted chain
    /// of identifiers.
    pub(crate) fn parse_member_expression_for_jsx(
        log: &bun_ast::Log,
        source: &bun_ast::Source,
        loc: bun_ast::Loc,
        text: &[u8],
    ) -> Option<Box<[Box<[u8]>]>> {
        if text.is_empty() {
            return None;
        }

        let mut parts = strings::tokenize(text, b".").peekable();
        // Text made of dots only ("." or "..") has no parts; report the whole text.
        let invalid = if parts.peek().is_none() {
            Some(text)
        } else {
            parts.find(|part| !js_lexer::is_identifier(part))
        };

        if let Some(invalid) = invalid {
            let warn = source.range_of_string(loc);
            let _ = log.add_range_warning_fmt(
                Some(source),
                warn,
                format_args!(
                    "Invalid JSX member expression: \"{}\"",
                    bstr::BStr::new(invalid)
                ),
            );
            return None;
        }

        Some(strings::tokenize(text, b".").map(Box::from).collect())
    }

    fn is_relative_or_rooted(text: &[u8]) -> bool {
        let (c0, c1, c2) = match *text {
            [] => {
                return false;
            }
            // Relative "." or ".."
            [c0] => {
                return c0 == b'.';
            }
            // "..", ".\", "./"
            [c0, c1] => {
                return c0 == b'.' && (c1 == b'.' || c1 == b'\\' || c1 == b'/');
            }
            [c0, c1, c2, ..] => (c0, c1, c2),
        };

        // Relative "./" or "../" or ".\\" or "..\\"
        if c0 == b'.' && (portable::is_sep(c1) || (c1 == b'.' && portable::is_sep(c2))) {
            return true;
        }

        // Absolute DOS "c:/" or "c:\\"
        if c1 == b':' && portable::is_sep(c2) {
            match c0 {
                b'a'..=b'z' | b'A'..=b'Z' => {
                    return true;
                }
                _ => {}
            }
        }

        // Absolute unix "/"
        portable::is_sep(c0)
    }

    fn warn_if_path_needs_base_url(
        text: &[u8],
        log: &bun_ast::Log,
        source: &bun_ast::Source,
        loc: bun_ast::Loc,
    ) {
        // One as short as "*" is dropped silently.
        if text.len() <= 2 || Self::is_relative_or_rooted(text) {
            return;
        }

        let r = source.range_of_string(loc);
        let _ = log.add_range_warning_fmt(
            Some(source),
            r,
            format_args!(
                "Non-relative path \"{}\" is not allowed when \"baseUrl\" is not set (did you forget a leading \"./\"?)",
                bstr::BStr::new(text)
            ),
        );
    }

    // `Box<TSConfigJSON>` drop handles cleanup: PathsMap has Drop, and Box
    // frees the allocation. No explicit Drop needed.
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_field_tells_two_configs_apart() {
        let changes: [fn(&mut TSConfigJSON); _] = [
            |it| it.abs_path = Box::from(*b"a"),
            |it| it.base_url = Box::from(*b"a"),
            |it| it.base_url_for_paths = Box::from(*b"a"),
            |it| it.paths.put(Box::from(*b"a"), Vec::new()),
            |it| it.jsx.factory = vec![Box::from(*b"h")].into_boxed_slice().into(),
            |it| it.jsx_flags = JsxField::Factory.into(),
            |it| it.shared_jsx_flags = JsxField::Factory.into(),
            |it| it.jsx_files.push(Default::default()),
            |it| it.preserve_imports_not_used_as_values = None,
            |it| it.emit_decorator_metadata = Some(true),
            |it| it.experimental_decorators = Some(true),
            |it| it.use_define_for_class_fields = Some(true),
            |it| it.is_target_before_es2022 = Some(true),
            |it| it.has_compiler_options = true,
        ];
        for change in changes {
            let (mut a, mut b) = (TSConfigJSON::default(), TSConfigJSON::default());
            change(&mut a);
            assert!(a != b);
            change(&mut b);
            assert!(a == b);
        }
    }
}
