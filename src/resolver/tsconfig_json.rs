use crate::resolve_keeping_sep;
use crate::tsconfig_loader::{FollowedExtends, TSConfigLoader};
use bun_ast::E::{JsonValue, ObjectJSON, PropertyJSON};
use bun_collections::ArrayHashMap;
use bun_core::strings;
use bun_js_parser::lexer as js_lexer;
use bun_options_types::tsconfig::{ConfigOrigin, TSConfig, TSConfigJSX, TSJSX};
use bun_parsers::json_parser;
use bun_paths::portable::{self, from_portable_rooted};
use bun_sys::converted_spelling;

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

#[derive(Default)]
pub struct TSConfigJSON {
    pub(crate) abs_path: Box<[u8]>,

    /// The absolute path of "compilerOptions.baseUrl"
    pub(crate) base_url: Box<[u8]>,
    pub(crate) base_url_origin: ConfigOrigin,

    /// The directory of the file that has "paths", and empty if none has. This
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
    pub(crate) paths_origin: ConfigOrigin,

    jsx_settings: TSConfigJSX,
    /// Without what shared bases say.
    jsx_of_project: TSConfigJSX,
    pub settings: TSConfig,
    pub(crate) has_compiler_options: bool,
}

pub(crate) struct PathsWildcardMatch<'a> {
    pub(crate) prefix: &'a [u8],
    pub(crate) suffix: &'a [u8],
    pub(crate) original_paths: &'a [Box<[u8]>],
}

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

    pub(crate) fn has_base_url(&self) -> bool {
        !self.base_url.is_empty()
    }

    pub(crate) fn is_inside_node_modules(&self) -> bool {
        crate::fs::Path::init(&self.abs_path).is_node_module()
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

    pub fn apply_jsx_to(&self, options: &mut options::jsx::Pragma) {
        match options.is_explicit {
            true => self.jsx_of_project.apply_to(options),
            false => self.jsx_settings.apply_to(options),
        }
    }

    pub fn merge_jsx(&self, mut current: options::jsx::Pragma) -> options::jsx::Pragma {
        self.apply_jsx_to(&mut current);
        current
    }

    fn apply_extended_config(&mut self, mut base: Box<Self>) {
        use core::mem::take;
        if base.has_base_url() {
            self.base_url = take(&mut base.base_url);
            self.base_url_origin = base.base_url_origin;
        }
        if !base.base_url_for_paths.is_empty() {
            self.paths = take(&mut base.paths);
            self.paths_origin = base.paths_origin;
            self.base_url_for_paths = take(&mut base.base_url_for_paths);
        }
        (self.jsx_settings).apply_extended_config(take(&mut base.jsx_settings));
        (self.jsx_of_project).apply_extended_config(take(&mut base.jsx_of_project));
        self.settings.apply_extended_config(base.settings);
        Self::destroy(base);
    }

    #[inline(never)]
    pub(crate) fn parse(
        loader: &mut TSConfigLoader<'_>,
        source: &bun_ast::Source,
    ) -> Option<Box<TSConfigJSON>> {
        bun_removable_features::removable_definition!(PackageFiles, Self::parse);
        // Unfortunately "tsconfig.json" isn't actually JSON. It's some other
        // format that appears to be defined by the implementation details of the
        // TypeScript compiler.
        //
        // Attempt to parse it anyway by modifying the JSON parser, but just for
        // these particular files. This is likely not a completely accurate
        // emulation of what the TypeScript compiler does (e.g. string escape
        // behavior may also be different).

        let ignored = bun_ast::Log::init();
        let log = match loader.origin {
            ConfigOrigin::Project => &loader.log,
            ConfigOrigin::SharedBase => &ignored,
        };
        let parsed = loader.json_cache.parse_tsconfig(log, source)?;

        bun_analytics::features::tsconfig.fetch_add(1, core::sync::atomic::Ordering::Relaxed);

        let mut result = TSConfigJSON::new(TSConfigJSON {
            abs_path: Box::from(source.path.text),
            ..Default::default()
        });
        let bun_ast::ExprData::EObjectJSON(json) = &parsed.root.data else {
            return Some(result);
        };

        if loader.follows != FollowedExtends::None
            && let Some(extends) = get_property(json, b"extends")
        {
            let is_array = extends.value.as_str().is_none();
            for (extends, loc) in get_strings(source, extends) {
                if let Some(base) = loader.extends(source, extends, loc, is_array) {
                    result.apply_extended_config(base);
                }
            }
        }

        if let Some(compiler_options) = get_property(json, b"compilerOptions") {
            result.has_compiler_options = true;
            if let Some(compiler_options) = compiler_options.value.as_object() {
                result.parse_compiler_options(loader, source, compiler_options);
            }
        }

        if loader.origin == ConfigOrigin::Project {
            let stated = get_property(json, b"compilerOptions")
                .and_then(|it| it.value.as_object()?.get(b"experimentalDecorators"));
            (loader.innermost_has_decorators)
                .get_or_insert(matches!(stated, Some(JsonValue::Boolean(true))));
        }

        Some(result)
    }

    fn parse_compiler_options(
        &mut self,
        loader: &mut TSConfigLoader<'_>,
        source: &bun_ast::Source,
        json: &ObjectJSON,
    ) {
        let ignored = bun_ast::Log::init();
        let log = if loader.warns_about_options_in(source) {
            &loader.log
        } else {
            &ignored
        };
        let file_dir = source.path.source_dir();

        if let Some(base_url @ (JsonValue::String(_) | JsonValue::Null)) = json.get(b"baseUrl") {
            // It can be longer than a path buffer. Joins against it are checked, so a long one never matches.
            self.base_url = (base_url.as_str())
                .map(|it| absolute_path(file_dir, &substitute_config_dir(it, loader.config_dir)))
                .unwrap_or_default();
            self.base_url_origin = loader.origin;
        }

        // Projects rely on "preserve" keeping their own "jsx" and no other.
        let preserved = self.jsx_of_project.jsx.unwrap_or(TSJSX::Preserve);
        let parse_jsx = |jsx: &mut TSConfigJSX, log: &bun_ast::Log| {
            let get_members = |it: &PropertyJSON| {
                Self::parse_member_expression_for_jsx(log, source, it.key_loc, it.value.as_str()?)
                    .map(Into::into)
            };
            parse_option(json, b"jsxFactory", &mut jsx.factory, get_members);
            parse_option(
                json,
                b"jsxFragmentFactory",
                &mut jsx.fragment_factory,
                get_members,
            );
            // https://www.typescriptlang.org/docs/handbook/jsx.html#basic-usages
            parse_option(json, b"jsx", &mut jsx.jsx, |it| {
                let name = it.value.as_str()?.to_ascii_lowercase();
                if matches!(&name[..], b"preserve" | b"react-native") {
                    return Some(preserved);
                }
                let runtime = *options::jsx::RUNTIME_MAP.get(&name[..])?;
                Some(TSJSX::Transform(runtime, loader.origin))
            });
            parse_option(json, b"jsxImportSource", &mut jsx.import_source, |it| {
                Some(portable::from_portable_specifier(it.value.as_str()?).into())
            });
        };
        parse_jsx(&mut self.jsx_settings, log);
        if loader.origin == ConfigOrigin::Project {
            parse_jsx(&mut self.jsx_of_project, &ignored);
        }

        let settings = &mut self.settings;
        let get_bool = |it: &PropertyJSON| match it.value {
            JsonValue::Boolean(value) => Some(value),
            _ => None,
        };
        let option = &mut loader.asks_for_metadata;
        parse_option(json, b"emitDecoratorMetadata", option, get_bool);
        // It turns imports of types into real ones, which breaks projects that run without it.
        if loader.origin == ConfigOrigin::Project {
            let option = &mut settings.emit_decorator_metadata;
            parse_option(json, b"emitDecoratorMetadata", option, get_bool);
        }
        for (name, option) in [
            (
                "experimentalDecorators",
                &mut settings.experimental_decorators,
            ),
            ("preserveValueImports", &mut settings.preserve_value_imports),
            (
                "useDefineForClassFields",
                &mut settings.use_define_for_class_fields,
            ),
        ] {
            parse_option(json, name.as_bytes(), option, get_bool);
        }

        let option = &mut settings.preserve_imports_not_used_as_values;
        parse_option(json, b"importsNotUsedAsValues", option, |it| {
            match it.value.as_str()? {
                b"remove" => Some(false),
                b"preserve" | b"error" => Some(true),
                value => {
                    log.add_range_warning_fmt(
                        Some(source),
                        source.range_of_string(it.key_loc),
                        format_args!(
                            "Invalid value \"{}\" for \"importsNotUsedAsValues\"",
                            bstr::BStr::new(value)
                        ),
                    );
                    None
                }
            }
        });

        // Sometimes, people do "moduleSuffixes": [""]
        if let Some(it) = get_property(json, b"moduleSuffixes")
            && get_strings(source, it).any(|(suffix, _)| !suffix.is_empty())
        {
            log.add_warning(
                Some(source),
                it.key_loc,
                b"moduleSuffixes is not supported yet",
            );
        }

        if let Some(paths @ (JsonValue::Object(_) | JsonValue::Null)) = json.get(b"paths") {
            self.base_url_for_paths = absolute_path(file_dir, b"");
            self.paths = PathsMap::default();
            self.paths_origin = loader.origin;
            loader.warnings_without_base_url.reset();
            if let Some(paths) = paths.as_object() {
                self.parse_paths(loader, log, source, paths);
            }
        }
    }

    /// "paths" maps a pattern to the patterns to try in its place, in order:
    /// https://www.typescriptlang.org/docs/handbook/module-resolution.html#path-mapping
    fn parse_paths(
        &mut self,
        loader: &TSConfigLoader<'_>,
        log: &bun_ast::Log,
        source: &bun_ast::Source,
        paths: &ObjectJSON,
    ) {
        bun_analytics::features::tsconfig_paths.fetch_add(1, core::sync::atomic::Ordering::Relaxed);
        let warns_without_base_url = !self.has_base_url() && loader.warns_about_options_in(source);

        for property in paths.properties() {
            let key = property.key.slice();
            if !Self::is_valid_tsconfig_path_pattern(key, log, source, property.key_loc) {
                continue;
            }
            if property.value.as_array().is_none() {
                log.add_range_warning_fmt(
                    Some(source),
                    source.range_of_string(property.key_loc),
                    format_args!(
                        "Substitutions for pattern \"{}\" should be an array",
                        bstr::BStr::new(key)
                    ),
                );
                continue;
            }

            let mut values: Vec<Box<[u8]>> = Vec::new();
            for (text, loc) in get_strings(source, property) {
                let value = substitute_config_dir(text, loader.config_dir);
                if !Self::is_valid_tsconfig_path_pattern(&value, log, source, loc) {
                    continue;
                }
                if warns_without_base_url && !is_valid_tsconfig_path_no_base_url_pattern(&value)
                    // Nothing is said about the shortest ones, such as "*".
                    && value.len() > 2
                {
                    loader.warnings_without_base_url.add_range_warning_fmt(
                        Some(source),
                        source.range_of_string(loc),
                        format_args!(
                            "Non-relative path \"{}\" is not allowed when \"baseUrl\" is not set (did you forget a leading \"./\"?)",
                            bstr::BStr::new(text)
                        ),
                    );
                }
                values.push(value);
            }
            if !values.is_empty() {
                self.paths.put(Box::from(key), values);
            }
        }
    }

    pub(crate) fn remove_paths_that_need_base_url(&mut self) {
        self.paths.retain(|_, values| {
            values.retain(|value| is_valid_tsconfig_path_no_base_url_pattern(value));
            !values.is_empty()
        });
    }

    /// If "./src/*" finds nothing from "baseUrl", it is tried from the file that has it.
    #[optimize(size)]
    pub(crate) fn add_paths_without_base_url(&mut self) {
        for values in self.paths.values_mut() {
            for value in values.clone() {
                if value.starts_with(b".") {
                    values.push(absolute_path(&self.base_url_for_paths, &value));
                }
            }
        }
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
}

fn is_valid_tsconfig_path_no_base_url_pattern(text: &[u8]) -> bool {
    match *text {
        [b'.'] | [b'.', b'.'] => true,
        [b'.', b'.', next, ..] | [b'.', next, ..] => portable::is_sep(next),
        [b'a'..=b'z' | b'A'..=b'Z', b':', next, ..] | [next, ..] => portable::is_sep(next),
        [] => false,
    }
}

fn get_property<'a>(json: &'a ObjectJSON, name: &[u8]) -> Option<&'a PropertyJSON> {
    json.properties().iter().find(|it| it.key.slice() == name)
}

/// The value of `property` if that is a string, or the strings in it if it is an array.
fn get_strings<'a>(
    source: &'a bun_ast::Source,
    property: &'a PropertyJSON,
) -> impl Iterator<Item = (&'a [u8], bun_ast::Loc)> {
    let contents: &[u8] = &source.contents;
    let mut next = json_parser::property_value_loc(contents, property.key_loc);
    let mut items = core::slice::from_ref(&property.value);
    if let Some(array) = property.value.as_array() {
        items = array.items();
        next = next.and_then(|loc| json_parser::array_item_loc(contents, loc, 0));
    }
    items.iter().filter_map(move |item| {
        let loc = next.unwrap_or(property.key_loc);
        next = next.and_then(|loc| json_parser::array_next_item_loc(contents, loc));
        Some((item.as_str()?, loc))
    })
}

/// As in tsc, `null` takes back what a base config says.
fn parse_option<T>(
    json: &ObjectJSON,
    name: &[u8],
    option: &mut Option<T>,
    parse: impl FnOnce(&PropertyJSON) -> Option<T>,
) {
    let Some(property) = get_property(json, name) else {
        return;
    };
    let value = parse(property);
    if value.is_some() || matches!(property.value, JsonValue::Null) {
        *option = value;
    }
}

/// https://github.com/microsoft/TypeScript/pull/58042
fn substitute_config_dir(text: &[u8], config_dir: &[u8]) -> Box<[u8]> {
    let path = converted_spelling(text, from_portable_rooted);
    let Some(rest) = path.strip_prefix(b"${configDir}") else {
        return path.into();
    };
    let mut path = bun_paths::Path::from(config_dir);
    path.push_trailing_sep();
    path.extend_from_slice(bun_paths::without_leading_sep(rest));
    path.as_bytes().into()
}

fn absolute_path(file_dir: &[u8], path: &[u8]) -> Box<[u8]> {
    if bun_paths::is_absolute(path) {
        return path.into();
    }
    resolve_keeping_sep(&[bun_core::top_level_dir(), file_dir, path])
        .as_bytes()
        .into()
}
