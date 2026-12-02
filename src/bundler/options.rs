//! `TransformOptions` (CLI/bunfig input, mostly optional fields) normalized
//! into the concrete `BundleOptions` the bundler and runtime consume.

use bun_analytics as analytics;
use bun_ast::ImportRecordFlags;
use bun_collections::{StringArrayHashMap, StringHashMap};
use bun_core::strings;
use bun_core::{Global, Output};
use bun_dotenv as DotEnv;
use bun_js_parser::parser::Runtime;
use bun_options_types::schema::api;
use bun_resolver::fs as Fs;
use bun_resolver::fs::PathResolverExt as _;
use bun_resolver::package_json::{MacroMap as MacroRemap, PackageJSON};
use enum_map::EnumMap;
use std::borrow::Cow;

pub use crate::defines;
pub use defines::Define;
// B-3: `Define::init` / `DefineData::{from_input,parse}` are extension-trait
// methods (the canonical types live in `bun_js_parser::defines`); bring the
// traits into scope so the associated-fn call syntax below resolves.
use crate::defines::{DefineDataExt as _, DefineExt as _};
pub use bun_options_types::global_cache::GlobalCache;
pub use bun_options_types::offline_mode::OfflineMode;

// Canonical alias lives in the resolver.
pub use bun_resolver::package_json::ConditionsMap;
/// Owning directory handle (closes the fd on `Drop`).
pub type Dir = bun_sys::Dir;
/// Unified with the canonical
/// `bun_ast::LoaderHashTable` so the resolver and
/// bundler share one nominal map type (PORTING.md crate-tier rule).
pub(crate) use bun_ast::LoaderHashTable;

/// `bun.http.MimeType` lives in `bun_http_types` (lower tier), not `bun_http`.
mod bun_http {
    pub(super) use bun_http_types::MimeType::MimeType;
}
/// `bun.StringSet` (re-exported for `BundleOptions.bundler_feature_flags`).
pub use bun_collections::StringSet;

/// The root of a build that names none. Outputs are named from it, so another answer moves them.
pub fn default_root_dir(entry_points: &[Box<[u8]>]) -> &[u8] {
    let root = match entry_points {
        [] if cfg!(windows) => None,
        [] => return b"",
        [only] => bun_paths::dirname(only),
        [first, rest @ ..] => shared_root_dir(first, rest),
    };
    match root {
        None => b".",
        // No drive, so nothing to open. `/a.js` is what a plugin's entry point looks like.
        Some([b'/' | b'\\']) if cfg!(windows) => b".",
        Some(root) => root,
    }
}

/// Compares the entry points as they are written, so it is not always a directory that holds them all.
fn shared_root_dir<'a>(first: &'a [u8], rest: &'a [Box<[u8]>]) -> Option<&'a [u8]> {
    let all = || core::iter::once(first).chain(rest.iter().map(|it| &it[..]));
    let shortest = all().map(<[u8]>::len).min()?;
    let shared_len = |other: &[u8]| {
        (first[..shortest].iter().zip(other))
            .take_while(|(a, b)| a == b)
            .count()
    };
    let shared = all().map(shared_len).min()?;
    let is_many = rest.len() >= 8;
    if shortest == 0 || (is_many && shortest == 1 && shared == 1) {
        return Some(bun_paths::SEP_STR.as_bytes());
    }
    // Nine or more nearly always get the working directory, and builds depend on that.
    if is_many {
        let start = &first[..shortest];
        let is_dir = shared_len(&rest[0]) == shortest && bun_paths::has_trailing_sep(start);
        return is_dir.then_some(start);
    }
    let sep = first[..shared]
        .iter()
        .rposition(|&c| bun_paths::is_sep(c))?;
    match all().find(|it| bun_paths::has_leading_sep(&it[shared..])) {
        Some(it) => Some(&it[..=shared]),
        None => Some(&first[..=sep]),
    }
}

// `AllowUnresolved` is defined canonically in
// `bun_js_parser::options` (lower tier) because the parser is the consumer
// (`P::should_allow_unresolved_dynamic_specifier`). Re-export here so
// `BundleOptions.allow_unresolved` and `Parser.Options.allow_unresolved` are
// the SAME nominal type and `ParseTask::run_with_source_code` can hand
// `&transpiler.options.allow_unresolved` straight through.
pub use bun_js_parser::options::AllowUnresolved;

// Canonical defs live in `bun_resolver::options` (lower tier; resolver is the
// runtime consumer of `.patterns`/`.abs_paths`/`.node_modules`). Re-export so
// `BundleOptions.external` and `Resolver.opts.external` are the SAME nominal
// type and the projection in `transpiler::resolver_bundle_options_subset` is a
// plain `.clone()`.
pub use bun_resolver::options::{ExternalModules, WildcardPattern};

/// Free fn (not an inherent
/// method) because `ExternalModules` is now a foreign type and Rust forbids
/// inherent impls across crates (E0116).
pub(crate) fn is_node_builtin(str: &[u8]) -> bool {
    bun_resolve_builtins::Alias::has(str, bun_ast::Target::Node, Default::default())
}

/// Whether `--external` names `specifier`, which `init_external_modules` adds the modules of Node.js to.
pub fn is_marked_external(external: &ExternalModules, specifier: &[u8]) -> bool {
    let package = external.package_of(specifier);
    external.matches_pattern(specifier) || package.is_some_and(|it| !is_node_builtin(it))
}

/// What follows the last `node_modules` in `path`. The project can be in `node_modules` itself.
pub fn path_in_node_modules(path: &[u8]) -> Option<&[u8]> {
    let cwd = bun_resolver::fs::FileSystem::get().top_level_dir();
    let inside = bun_paths::strip_prefix(path, cwd).map_or(path.len(), |it| it.len() + 1);
    let path = &path[path.len().saturating_sub(inside)..];
    let needle = bun_paths::NODE_MODULES_NEEDLE;
    Some(&path[strings::last_index_of(path, needle)? + needle.len()..])
}

pub(crate) const DEFAULT_WILDCARD_PATTERNS: &[(&[u8], &[u8])] = &[
    (b"/bun:", b""),
    // (b"/src:", b""),
    // (b"/blob:", b""),
];

fn default_wildcard_patterns() -> Vec<WildcardPattern> {
    DEFAULT_WILDCARD_PATTERNS
        .iter()
        .map(|(p, s)| WildcardPattern {
            prefix: Box::from(*p),
            suffix: Box::from(*s),
        })
        .collect()
}

/// Free fn for the same orphan-rule
/// reason as [`is_node_builtin`]; stays at bundler tier because it needs
/// `logger`/`NODE_BUILTIN_PATTERNS`.
pub(crate) fn init_external_modules(
    cwd: &[u8],
    externals: &[&[u8]],
    log: &mut bun_ast::Log,
    target: Target,
) -> ExternalModules {
    let mut result = ExternalModules {
        node_modules: StringSet::default(),
        abs_paths: StringSet::default(),
        patterns: default_wildcard_patterns(),
    };

    match target {
        Target::Node => {
            // TODO: fix this stupid copy
            let _ = result
                .node_modules
                .map
                .ensure_total_capacity(NODE_BUILTIN_PATTERNS.len());
            for pattern in NODE_BUILTIN_PATTERNS {
                result.node_modules.insert(pattern).expect("unreachable");
            }
        }
        Target::Bun => {}
        _ => {}
    }

    if externals.is_empty() {
        return result;
    }

    let mut patterns: Vec<WildcardPattern> = Vec::with_capacity(DEFAULT_WILDCARD_PATTERNS.len());
    patterns.extend(default_wildcard_patterns());

    for external in externals {
        let path = *external;
        if let Some(i) = strings::index_of_char(path, b'*') {
            let i = i as usize;
            if strings::index_of_char(&path[i + 1..], b'*').is_some() {
                log.add_error_fmt(
                    None,
                    bun_ast::Loc::EMPTY,
                    format_args!(
                        "External path \"{}\" cannot have more than one \"*\" wildcard",
                        bstr::BStr::new(external)
                    ),
                );
                return result;
            }

            patterns.push(WildcardPattern {
                prefix: Box::from(&external[0..i]),
                suffix: Box::from(&external[i + 1..]),
            });
        } else if bun_paths::is_package_path(external) {
            result.node_modules.insert(external).expect("unreachable");
        } else {
            // On POSIX `import` reads `\` as `/`, and `require()` does not.
            let mut imported = path.to_vec();
            let below_cwd = bun_paths::strip_prefix(path, cwd).unwrap_or(path);
            let start = path.len() - below_cwd.len();
            strings::replace_char_in_place(&mut imported[start..], b'\\', bun_paths::SEP);
            for spelling in [path, &imported] {
                let normalized = bun_resolver::resolve_keeping_sep(&[cwd, spelling]);
                result.abs_paths.insert(&normalized).expect("unreachable");
            }
        }
    }

    result.patterns = patterns;

    result
}

pub use bun_resolve_builtins::node_builtins::{
    BUN_NODE_BUILTIN_PATTERNS_COMPAT, NODE_BUILTIN_PATTERNS, NODE_BUILTIN_PATTERNS_RAW,
};
// NODE_BUILTINS_MAP removed: dead — `is_node_builtin` (line 142) already delegates to
// `bun_resolve_builtins::Alias::has`; no other reader. See node_builtins.rs header.

pub use bun_options_types::BundlePackage;

// Re-export of `bun_options_types::bundle_enums::ModuleType`.
// Re-exported so `crate::options_impl::ModuleType` and `js_ast::parser::options::ModuleType`
// (which also re-exports the BundleEnums def) are the *same* nominal type — kills the
// `to_parser_module_type` shim in transpiler.rs.
pub use bun_options_types::bundle_enums::ModuleType;

// Re-export of `bun_ast::Target`.
// There is exactly ONE `Target`; re-export the canonical enum so
// `BundleOptions.target`, `js_printer::Options.target`, the resolver, and css
// targets all share one nominal type (kills the `to_bundle_enums_target` shim).
pub(crate) use bun_ast::Target;

// Re-export of the canonical map declared next to `Target`; kept as a
// module-level name for callers that pre-date it.
pub use bun_ast::target::TARGET_MAP;

pub(crate) const TARGET_MAIN_FIELD_NAMES: [&[u8]; 4] = [
    b"browser",
    b"module",
    b"main",
    // https://github.com/jsforum/jsforum/issues/5
    // Older packages might use jsnext:main in place of module
    b"jsnext:main",
];

// Note that this means if a package specifies "module" and "main", the ES6
// module will not be selected. This means tree shaking will not work when
// targeting node environments.
//
// Some packages incorrectly treat the "module" field as "code for the browser". It
// actually means "code for ES6 environments" which includes both node and the browser.
//
// For example, the package "@firebase/app" prints a warning on startup about
// the bundler incorrectly using code meant for the browser if the bundler
// selects the "module" field instead of the "main" field.
//
// This is unfortunate but it's a problem on the side of those packages.
// They won't work correctly with other popular bundlers (with node as a target) anyway.
const DEFAULT_MAIN_FIELDS_NODE: &[&[u8]] =
    &[TARGET_MAIN_FIELD_NAMES[2], TARGET_MAIN_FIELD_NAMES[1]];

// Note that this means if a package specifies "main", "module", and
// "browser" then "browser" will win out over "module". This is the
// same behavior as webpack: https://github.com/webpack/webpack/issues/4674.
//
// This is deliberate because the presence of the "browser" field is a
// good signal that this should be preferred. Some older packages might only use CJS in their "browser"
// but in such a case they probably don't have any ESM files anyway.
const DEFAULT_MAIN_FIELDS_BROWSER: &[&[u8]] = &[
    TARGET_MAIN_FIELD_NAMES[0],
    TARGET_MAIN_FIELD_NAMES[1],
    TARGET_MAIN_FIELD_NAMES[3],
    TARGET_MAIN_FIELD_NAMES[2],
];
const DEFAULT_MAIN_FIELDS_BUN: &[&[u8]] = &[
    TARGET_MAIN_FIELD_NAMES[1],
    TARGET_MAIN_FIELD_NAMES[2],
    TARGET_MAIN_FIELD_NAMES[3],
];

/// Bundler-only `Target` methods. Extension trait per PORTING.md crate-tier
/// rule — the canonical `Target` lives in `bun_options_types` (lower tier) and
/// cannot depend on `bake_types` / `StringHashMap`. Re-exported through
/// `bun_bundler::options` so `use bun_bundler::options::TargetExt;` makes
/// `.bake_graph()` etc. available on the single canonical type.
pub trait TargetExt: Copy {
    fn bake_graph(self) -> crate::bake_types::Graph;
    fn out_extensions(self) -> StringHashMap<&'static [u8]>;

    // Original comment:
    // The neutral target is for people that don't want esbuild to try to
    // pick good defaults for their platform. In that case, the list of main
    // fields is empty by default. You must explicitly configure it yourself.
    // array.set(Target.neutral, &listc);
    fn default_main_fields_map() -> EnumMap<Target, &'static [&'static [u8]]> {
        EnumMap::from_fn(|k| match k {
            Target::Node => DEFAULT_MAIN_FIELDS_NODE,
            Target::Browser => DEFAULT_MAIN_FIELDS_BROWSER,
            Target::Bun => DEFAULT_MAIN_FIELDS_BUN,
            Target::BunMacro => DEFAULT_MAIN_FIELDS_BUN,
            Target::ServerComponentsSsr => DEFAULT_MAIN_FIELDS_BUN,
        })
    }

    fn default_conditions_map() -> EnumMap<Target, &'static [&'static [u8]]> {
        EnumMap::from_fn(|k| match k {
            Target::Node => &[b"node" as &[u8]][..],
            Target::Browser => &[b"browser" as &[u8], b"module"][..],
            Target::Bun => &[b"bun" as &[u8], b"node"][..],
            Target::ServerComponentsSsr => &[b"bun" as &[u8], b"node"][..],
            Target::BunMacro => &[b"macro" as &[u8], b"bun", b"node"][..],
        })
    }
}

impl TargetExt for Target {
    fn bake_graph(self) -> crate::bake_types::Graph {
        match self {
            Target::Browser => crate::bake_types::Graph::Client,
            Target::ServerComponentsSsr => crate::bake_types::Graph::Ssr,
            Target::BunMacro | Target::Bun | Target::Node => crate::bake_types::Graph::Server,
        }
    }

    fn out_extensions(self) -> StringHashMap<&'static [u8]> {
        let mut exts = StringHashMap::<&'static [u8]>::default();

        const OUT_EXTENSIONS_LIST: &[&[u8]] = &[
            b".js", b".cjs", b".mts", b".cts", b".ts", b".tsx", b".jsx", b".json",
        ];

        if self == Target::Node {
            exts.ensure_total_capacity(OUT_EXTENSIONS_LIST.len() * 2)
                .expect("OOM");
            for &ext in OUT_EXTENSIONS_LIST {
                exts.put_static_key(ext, b".mjs").expect("OOM");
            }
        } else {
            exts.ensure_total_capacity(OUT_EXTENSIONS_LIST.len() + 1)
                .expect("OOM");
            exts.put_static_key(b".mjs", b".js").expect("OOM");
        }

        for &ext in OUT_EXTENSIONS_LIST {
            exts.put_static_key(ext, b".js").expect("OOM");
        }

        exts
    }
}

pub use bun_options_types::Format;
pub use bun_options_types::WindowsOptions;

// Re-export of `bun_ast::Loader`.
// There is exactly ONE `Loader`; re-export so the bundler's
// `BundleOptions.loaders` and the resolver's `Path::loader()` operate on the
// same nominal type.
pub(crate) use bun_ast::Loader;

pub use bun_options_types::LOADER_API_NAMES;

/// Bundler-only `Loader` methods. Extension trait per PORTING.md crate-tier
/// rule — the canonical `Loader` lives in `bun_options_types` (lower tier) and
/// cannot depend on `bun_http_types::MimeType`. Re-exported through
/// `bun_bundler::options` so `use bun_bundler::options::LoaderExt;` makes
/// `.to_mime_type()` etc. available on the single canonical type.
pub trait LoaderExt: Copy {
    fn to_mime_type(self, paths: &[&[u8]]) -> bun_http_types::MimeType::MimeType;
    fn from_mime_type(mime_type: bun_http::MimeType) -> Loader;

    // `fromJS` lives in `bun_bundler_jsc::options_jsc::loader_from_js`
    // (PORTING.md "*_jsc alias" rule).

    // `is_type_script` / `is_java_script_like*` spelling-aliases
    // moved to inherent `impl Loader` in `bun_options_types::bundle_enums` so
    // cross-crate callers (bun_jsc / bun_runtime) resolve them without a trait
    // import.
}

impl LoaderExt for Loader {
    fn to_mime_type(self, paths: &[&[u8]]) -> bun_http_types::MimeType::MimeType {
        use bun_http_types::MimeType;
        match self {
            Loader::Jsx | Loader::Js | Loader::Ts | Loader::Tsx => MimeType::JAVASCRIPT,
            Loader::Css => MimeType::CSS,
            Loader::Toml
            | Loader::Yaml
            | Loader::Json
            | Loader::Jsonc
            | Loader::Json5
            | Loader::Xml => MimeType::JSON,
            Loader::Wasm => MimeType::WASM,
            Loader::Html | Loader::Md => MimeType::HTML,
            _ => {
                for path in paths {
                    let mut extname = bun_paths::extension(path);
                    if strings::starts_with_char(extname, b'.') {
                        extname = &extname[1..];
                    }
                    if !extname.is_empty() {
                        if let Some(mime) = MimeType::by_extension_no_default(extname) {
                            return mime;
                        }
                    }
                }

                MimeType::OTHER
            }
        }
    }

    fn from_mime_type(mime_type: bun_http::MimeType) -> Loader {
        if mime_type.value.starts_with(b"application/javascript-jsx") {
            Loader::Jsx
        } else if mime_type.value.starts_with(b"application/typescript-jsx") {
            Loader::Tsx
        } else if mime_type.value.starts_with(b"application/javascript") {
            Loader::Js
        } else if mime_type.value.starts_with(b"application/typescript") {
            Loader::Ts
        } else if mime_type.value.starts_with(b"application/json5") {
            Loader::Json5
        } else if mime_type.value.starts_with(b"application/jsonc") {
            Loader::Jsonc
        } else if mime_type.value.starts_with(b"application/json") {
            Loader::Json
        } else if mime_type.category == bun_http_types::MimeType::Category::Text {
            Loader::Text
        } else {
            // Be maximally permissive.
            Loader::Tsx
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// CYCLEBREAK: jsc::VirtualMachine / jsc::WebCore::Blob are T6 GENUINE deps.
// `normalize_specifier` and `get_loader_and_virtual_source` reach into VM
// internals (origin, module_loader, ObjectURLRegistry) and are only called
// from the runtime side. They take an opaque vtable now; runtime supplies the
// static VmLoaderVTable instance (move-in pass).
// ──────────────────────────────────────────────────────────────────────────

/// Opaque erased blob handle. SAFETY: erased jsc::WebCore::Blob; bundler only
/// stores/drops via vtable, never dereferences.
pub type OpaqueBlob = *mut ();

pub use crate::{VmLoaderCtx, VmLoaderCtxKind};

pub(crate) fn normalize_specifier<'a>(
    jsc_vm: &VmLoaderCtx,
    slice_: &'a [u8],
) -> (&'a [u8], &'a [u8], &'a [u8]) {
    let mut slice = slice_;
    if slice.is_empty() {
        return (slice, slice, b"");
    }

    let host = jsc_vm.origin_host();
    let opath = jsc_vm.origin_path();
    if slice.starts_with(host) {
        slice = &slice[host.len()..];
    }

    if opath.len() > 1 {
        if slice.starts_with(opath) {
            slice = &slice[opath.len()..];
        }
    }

    let specifier = slice;
    let mut query: &[u8] = b"";

    if let Some(i) = strings::index_of_char(slice, b'?') {
        let i = i as usize;
        query = &slice[i..];
        slice = &slice[..i];
    }

    (slice, specifier, query)
}

#[derive(Debug, thiserror::Error, strum::IntoStaticStr)]
pub enum GetLoaderAndVirtualSourceErr {
    #[error("BlobNotFound")]
    BlobNotFound,
}

pub struct LoaderResult<'a> {
    pub loader: Option<Loader>,
    pub virtual_source: Option<&'a bun_ast::Source<'a>>,
    pub path: Fs::Path<'a>,
    pub is_main: bool,
    pub specifier: &'a [u8],
    /// NOTE: This is always `null` for non-js-like loaders since it's not
    /// needed for them.
    pub package_json: Option<&'a PackageJSON>,
}

/// Vite's import path suffixes, as in `./icon.svg?raw`.
#[derive(Clone, Copy)]
pub enum ImportSuffix {
    Raw,
    Url,
    Inline,
    Init,
    Worker(&'static str),
}

impl ImportSuffix {
    /// Parameter precedence matches Vite.
    pub fn find(query: &[u8], by_extension: Option<Loader>) -> Option<Self> {
        let (mut raw, mut url, mut inline, mut init, mut worker) =
            (false, false, false, false, None);
        for parameter in strings::split(query.strip_prefix(b"?")?, b"&") {
            match parameter {
                b"raw" => raw = true,
                b"url" => url = true,
                // On WebAssembly, whichever of `init` and `inline` comes first wins.
                b"init" => init = !inline,
                b"worker" => worker = worker.or(Some("Worker")),
                b"sharedworker" => worker = worker.or(Some("SharedWorker")),
                // Vite matches `/[?&]inline\b/`.
                _ => {
                    inline |= parameter.strip_prefix(b"inline").is_some_and(|rest| {
                        !matches!(
                            rest.first(),
                            Some(b'0'..=b'9' | b'A'..=b'Z' | b'a'..=b'z' | b'_')
                        )
                    });
                }
            }
        }
        let init = init && by_extension == Some(Loader::Wasm);
        let is_asset = matches!(
            by_extension,
            None | Some(Loader::File | Loader::Wasm | Loader::Text)
        );
        match worker {
            Some(_) if url => Some(Self::Url),
            Some(constructor) => Some(Self::Worker(constructor)),
            None if raw => Some(Self::Raw),
            None if inline && is_asset && !init => Some(Self::Inline),
            None if url => Some(Self::Url),
            None if inline && by_extension == Some(Loader::Css) => Some(Self::Raw),
            None if init => Some(Self::Init),
            None => None,
        }
    }

    pub fn loader(self) -> Loader {
        match self {
            Self::Raw => Loader::Text,
            Self::Url => Loader::File,
            Self::Inline | Self::Init | Self::Worker(_) => Loader::Js,
        }
    }

    /// Loaded instead of `file`. Named `specifier` so an error in it isn't shown with `file`'s source.
    pub fn module<'a>(self, file: &[u8], specifier: &'a [u8]) -> Option<bun_ast::Source<'a>> {
        let quoted = bun_core::fmt::format_json_string_utf8(file, Default::default());
        let contents = match self {
            Self::Raw | Self::Url => return None,
            Self::Inline => match bun_sys::File::read_from(bun_sys::Fd::cwd(), file) {
                Ok(bytes) => {
                    use bun_resolver::data_url::DataURL;
                    let extension = Fs::PathName::init(file).ext_without_leading_dot();
                    let mime_type = bun_http_types::MimeType::by_extension(extension).value;
                    let mime_type =
                        strings::split_once_char(&mime_type, b';').map_or(&*mime_type, |it| it.0);
                    let url = match mime_type {
                        b"image/svg+xml" => DataURL::encode_svg_as_data_url(&bytes),
                        _ => DataURL::encode_as_base64_data_url(mime_type, &bytes),
                    };
                    let url = bun_core::fmt::format_json_string_utf8(&url, Default::default());
                    format!("export default {url};\n")
                }
                Err(err) => {
                    let message = err.to_string();
                    let message = bun_core::fmt::format_json_string_utf8(
                        message.as_bytes(),
                        Default::default(),
                    );
                    format!("throw new Error({message});\n")
                }
            },
            Self::Init => format!(
                "export default async function init(imports) {{\n  return (await WebAssembly.instantiate(await Bun.file({quoted}).arrayBuffer(), imports)).instance;\n}}\n"
            ),
            Self::Worker(constructor) => format!(
                "export default function WorkerWrapper(options) {{\n  return new {constructor}({quoted}, {{ type: \"module\", name: options?.name }});\n}}\n"
            ),
        };
        Some(bun_ast::Source::init_path_string_owned(
            specifier,
            contents.into_bytes(),
        ))
    }
}

pub fn get_loader_and_virtual_source<'a>(
    specifier_str: &'a [u8],
    jsc_vm: &'a VmLoaderCtx,
    virtual_source_to_use: &'a mut Option<bun_ast::Source<'a>>,
    blob_to_deinit: &mut Option<OpaqueBlob>,
    type_attribute_str: Option<&[u8]>,
) -> Result<LoaderResult<'a>, GetLoaderAndVirtualSourceErr> {
    let (normalized_file_path_from_specifier, specifier, query) =
        normalize_specifier(jsc_vm, specifier_str);
    let mut path = Fs::Path::init(normalized_file_path_from_specifier);

    // SAFETY: loaders() returns a borrow tied to jsc_vm.owner
    let mut loader: Option<Loader> = path.loader(unsafe { &*jsc_vm.loaders() });
    let mut virtual_source: Option<&'a bun_ast::Source<'a>> = None;
    let attribute_loader = type_attribute_str.and_then(Loader::from_string);
    let suffix = match attribute_loader {
        Some(_) => None,
        None => ImportSuffix::find(query, loader),
    };

    if let Some(eval_source) = jsc_vm.eval_source() {
        // SAFETY: eval_source outlives jsc_vm
        let eval_source: &'a bun_ast::Source<'a> = unsafe { &*eval_source };
        const EVAL_SUFFIX: &[u8] = bun_paths::path_literal!("/[eval]").as_bytes();
        const STDIN_SUFFIX: &[u8] = bun_paths::path_literal!("/[stdin]").as_bytes();
        if strings::ends_with(specifier, EVAL_SUFFIX) {
            virtual_source = Some(eval_source);
            loader = Some(Loader::Tsx);
        }
        if strings::ends_with(specifier, STDIN_SUFFIX) {
            virtual_source = Some(eval_source);
            loader = Some(Loader::Tsx);
        }
    }

    if jsc_vm.is_blob_url(specifier) {
        if let Some(blob) = jsc_vm.resolve_blob(&specifier[b"blob:".len()..]) {
            *blob_to_deinit = Some(blob);
            loader = jsc_vm.blob_loader(blob);

            // "file:" loader makes no sense for blobs
            // so let's default to tsx.
            if let Some(filename) = jsc_vm.blob_store_path(blob) {
                let current_path = Fs::Path::init(filename);

                // Only treat it as a file if is a Bun.file()
                if jsc_vm.blob_needs_read_file(blob) {
                    path = current_path;
                }
            }

            if !jsc_vm.blob_needs_read_file(blob) {
                virtual_source = Some(virtual_source_to_use.insert(
                    bun_ast::Source::init_path_string(path.text, jsc_vm.blob_shared_view(blob)),
                ));
            }
        } else {
            return Err(GetLoaderAndVirtualSourceErr::BlobNotFound);
        }
    } else if let Some(module) = suffix.and_then(|suffix| suffix.module(path.text, specifier)) {
        *virtual_source_to_use = Some(module);
        virtual_source = virtual_source_to_use.as_ref();
        path = Fs::Path::init(specifier);
    }

    loader = attribute_loader
        .or_else(|| suffix.map(ImportSuffix::loader))
        .or(loader);

    let is_main = jsc_vm
        .main()
        .is_some_and(|main| strings::eql_long(specifier, main));

    let dir = path.name().dir;
    // NOTE: we cannot trust `path.isFile()` since it's not always correct
    // NOTE: assume we may need a package.json when no loader is specified
    let is_js_like = loader.map(|l| l.is_js_like()).unwrap_or(true);
    let package_json: Option<&PackageJSON> = if is_js_like && bun_paths::is_absolute(dir) {
        jsc_vm.read_dir_info_package_json(dir)
    } else {
        None
    };

    Ok(LoaderResult {
        loader,
        virtual_source,
        path,
        is_main,
        specifier,
        package_json,
    })
}

#[cfg(test)]
const DEFAULT_LOADERS_POSIX: &[(&[u8], Loader)] = &[
    (b".jsx", Loader::Jsx),
    (b".json", Loader::Json),
    (b".js", Loader::Jsx),
    (b".mjs", Loader::Js),
    (b".cjs", Loader::Js),
    (b".css", Loader::Css),
    (b".ts", Loader::Ts),
    (b".tsx", Loader::Tsx),
    (b".mts", Loader::Ts),
    (b".cts", Loader::Ts),
    (b".toml", Loader::Toml),
    (b".yaml", Loader::Yaml),
    (b".yml", Loader::Yaml),
    (b".wasm", Loader::Wasm),
    (b".node", Loader::Napi),
    (b".txt", Loader::Text),
    (b".text", Loader::Text),
    (b".html", Loader::Html),
    (b".jsonc", Loader::Jsonc),
    (b".json5", Loader::Json5),
    (b".xml", Loader::Xml),
    (b".md", Loader::Md),
    (b".markdown", Loader::Md),
];

#[cfg(all(windows, test))]
const DEFAULT_LOADERS_WIN32_EXTRA: &[(&[u8], Loader)] = &[(b".sh", Loader::Bunsh)];

/// File-extension → default [`Loader`] map.
///
/// PERF: deliberately not a hashed map (the old `phf::Map` SipHash-ed the full
/// key, probed a displacement table, and finished with a memcmp on every
/// lookup). With only 23 keys bucketing into 5 distinct lengths
/// (3/4/5/6/9, all `.`-prefixed), a length-gated `match` is cheaper: one
/// `usize` compare rejects every wrong-length probe, and within each bucket
/// rustc lowers the fixed-width byte-slice arms to single u32/u64 compares (no
/// memcmp loop). This sits on the resolver hot path (`loaderFromPath` per
/// import) and on CLI startup (`arguments::parse`, `run_command`). Same
/// pattern as `clap::find_param` (12577e958d71). Hand-written rather than
/// `comptime_string_map!` because the macro cannot express the per-key
/// `#[cfg(windows)]` `.sh` entry. Unit struct keeps the
/// `DEFAULT_LOADERS.get(ext)` / `.contains_key(ext)` call-site shape so
/// callers in `run_command.rs` / `NodeModuleModule.rs` / `arguments.rs` /
/// `init_command.rs` / `multi_run.rs` are untouched.
pub struct DefaultLoaders;

pub static DEFAULT_LOADERS: DefaultLoaders = DefaultLoaders;

impl DefaultLoaders {
    #[inline]
    pub fn get(&self, ext: &[u8]) -> Option<&'static Loader> {
        // Length-gate first: almost every miss falls out on the single `usize`
        // compare. Within each arm, keys are fixed-width so `==` is a single
        // word compare (no memcmp loop).
        match ext.len() {
            3 => match ext {
                b".js" => Some(&Loader::Jsx),
                b".ts" => Some(&Loader::Ts),
                b".md" => Some(&Loader::Md),
                #[cfg(windows)]
                b".sh" => Some(&Loader::Bunsh),
                _ => None,
            },
            4 => match ext {
                b".jsx" => Some(&Loader::Jsx),
                b".tsx" => Some(&Loader::Tsx),
                b".mjs" => Some(&Loader::Js),
                b".cjs" => Some(&Loader::Js),
                b".mts" => Some(&Loader::Ts),
                b".cts" => Some(&Loader::Ts),
                b".css" => Some(&Loader::Css),
                b".yml" => Some(&Loader::Yaml),
                b".xml" => Some(&Loader::Xml),
                b".txt" => Some(&Loader::Text),
                _ => None,
            },
            5 => match ext {
                b".json" => Some(&Loader::Json),
                b".toml" => Some(&Loader::Toml),
                b".yaml" => Some(&Loader::Yaml),
                b".wasm" => Some(&Loader::Wasm),
                b".node" => Some(&Loader::Napi),
                b".text" => Some(&Loader::Text),
                b".html" => Some(&Loader::Html),
                _ => None,
            },
            6 => match ext {
                b".jsonc" => Some(&Loader::Jsonc),
                b".json5" => Some(&Loader::Json5),
                _ => None,
            },
            9 if ext == b".markdown" => Some(&Loader::Md),
            _ => None,
        }
    }

    #[inline]
    pub fn contains_key(&self, ext: &[u8]) -> bool {
        self.get(ext).is_some()
    }
}

#[cfg(test)]
#[test]
fn default_loaders_match_table() {
    // Guard against drift between the length-gated match and the canonical
    // tuple list above.
    for (ext, loader) in DEFAULT_LOADERS_POSIX {
        assert_eq!(DEFAULT_LOADERS.get(ext), Some(loader), "ext {:?}", ext);
    }
    #[cfg(windows)]
    for (ext, loader) in DEFAULT_LOADERS_WIN32_EXTRA {
        assert_eq!(DEFAULT_LOADERS.get(ext), Some(loader), "ext {:?}", ext);
    }
    // Spot-check misses across each length bucket.
    for ext in [
        b"".as_slice(),
        b".",
        b".rs",
        b".zig",
        b".json6",
        b".markdow",
        b".markdownn",
    ] {
        assert_eq!(DEFAULT_LOADERS.get(ext), None, "ext {:?}", ext);
    }
    #[cfg(not(windows))]
    assert_eq!(DEFAULT_LOADERS.get(b".sh"), None);
}

// https://webpack.js.org/guides/package-exports/#reference-syntax
pub struct ESMConditions {
    pub(crate) default: ConditionsMap,
    pub(crate) import: ConditionsMap,
    pub(crate) require: ConditionsMap,
    pub(crate) style: ConditionsMap,
}

impl ESMConditions {
    pub fn init(
        defaults: &[&[u8]],
        allow_addons: bool,
        conditions: &[&[u8]],
    ) -> Result<ESMConditions, bun_alloc::AllocError> {
        let mut default_condition_amp = ConditionsMap::default();

        let mut import_condition_map = ConditionsMap::default();
        let mut require_condition_map = ConditionsMap::default();
        let mut style_condition_map = ConditionsMap::default();

        let addon_extra = if allow_addons { 1 } else { 0 };
        default_condition_amp.reserve(defaults.len() + 2 + addon_extra + conditions.len());
        import_condition_map.reserve(defaults.len() + 2 + addon_extra + conditions.len());
        require_condition_map.reserve(defaults.len() + 2 + addon_extra + conditions.len());
        style_condition_map.reserve(defaults.len() + 2 + conditions.len());

        import_condition_map.insert(b"import".as_slice(), ());
        require_condition_map.insert(b"require".as_slice(), ());
        style_condition_map.insert(b"style".as_slice(), ());

        for condition in conditions {
            import_condition_map.insert(*condition, ());
            require_condition_map.insert(*condition, ());
            default_condition_amp.insert(*condition, ());
        }

        for default in defaults {
            default_condition_amp.insert(*default, ());
            import_condition_map.insert(*default, ());
            require_condition_map.insert(*default, ());
            style_condition_map.insert(*default, ());
        }

        if allow_addons {
            default_condition_amp.insert(b"node-addons".as_slice(), ());
            import_condition_map.insert(b"node-addons".as_slice(), ());
            require_condition_map.insert(b"node-addons".as_slice(), ());

            // style is not here because you don't import N-API addons inside css files.
        }

        default_condition_amp.insert(b"default".as_slice(), ());
        import_condition_map.insert(b"default".as_slice(), ());
        require_condition_map.insert(b"default".as_slice(), ());
        style_condition_map.insert(b"default".as_slice(), ());

        Ok(ESMConditions {
            default: default_condition_amp,
            import: import_condition_map,
            require: require_condition_map,
            style: style_condition_map,
        })
    }

    pub fn append_slice(&mut self, conditions: &[&[u8]]) -> Result<(), bun_alloc::AllocError> {
        self.default.reserve(conditions.len());
        self.import.reserve(conditions.len());
        self.require.reserve(conditions.len());
        self.style.reserve(conditions.len());

        for condition in conditions {
            self.default.insert(*condition, ());
            self.import.insert(*condition, ());
            self.require.insert(*condition, ());
            self.style.insert(*condition, ());
        }
        Ok(())
    }
}

// D042: canonical `jsx::{Runtime, ImportSource, Pragma, RuntimeDevelopmentPair,
// RUNTIME_MAP, defaults, Defaults, pragma}` lives in `bun_options_types::jsx`.
// Re-exported so existing `crate::options::jsx::*` / `options_impl::jsx::*`
// paths resolve unchanged. The three field-wise `From<>` bridges to the
// resolver-/parser-side nominal copies are gone — all three crates now share
// the single `bun_options_types::jsx::Pragma` type.
pub use bun_options_types::jsx;
pub use jsx as JSX;

pub(crate) mod default_user_defines {
    // This must be globally scoped so it doesn't disappear
    pub(crate) mod node_env {
        pub(crate) const KEY: &[u8] = b"process.env.NODE_ENV";
    }
    pub(crate) mod process_browser_define {
        pub(crate) const KEY: &[u8] = b"process.browser";
    }
}

pub(crate) fn defines_from_transform_options(
    log: &mut bun_ast::Log,
    // PERF: borrowed, not owned — the caller (`load_defines`) holds
    // `transform_options` behind an `Arc`, so taking the `StringMap` by value
    // forced a full deep clone of the `--define` map *every* VM init even though
    // each value gets cloned again below on insert. Reading it through `&` keeps
    // the per-value clone (the owned `RawDefines` map needs `Box<[u8]>`s) but
    // drops the redundant outer `keys.clone() + values.clone()`.
    maybe_input_define: Option<&api::StringMap>,
    target: Target,
    env_loader: Option<&mut DotEnv::Loader>,
    framework_env: Option<&Env>,
    node_env: Option<&[u8]>,
    drop: &[&[u8]],
    omit_unused_global_calls: bool,
    bump: &bun_alloc::Arena,
) -> Result<Box<defines::Define>, crate::Error> {
    let (input_keys, input_values): (&[Box<[u8]>], &[Box<[u8]>]) = match maybe_input_define {
        Some(m) => (&m.keys, &m.values),
        None => (&[], &[]),
    };

    let mut user_defines: defines::RawDefines = defines::RawDefines::default();
    user_defines.reserve(input_keys.len() + 4);
    for (i, key) in input_keys.iter().enumerate() {
        user_defines.insert(key.as_ref(), input_values[i].clone());
    }

    let mut environment_defines = defines::UserDefinesArray::default();

    let mut behavior = api::DotEnvBehavior::disable;

    'load_env: {
        let Some(env) = env_loader else {
            break 'load_env;
        };
        let Some(framework) = framework_env else {
            break 'load_env;
        };

        debug_assert!(framework.behavior != api::DotEnvBehavior::None);

        behavior = framework.behavior;
        if behavior == api::DotEnvBehavior::LoadAllWithoutInlining
            || behavior == api::DotEnvBehavior::disable
        {
            break 'load_env;
        }

        defines::copy_env_for_define(
            env,
            &mut environment_defines,
            behavior,
            &framework.prefix,
            bump,
        )?;
    }

    if behavior != api::DotEnvBehavior::LoadAllWithoutInlining {
        let quoted_node_env: Box<[u8]> = 'brk: {
            if let Some(node_env) = node_env {
                if !node_env.is_empty() {
                    if (strings::starts_with_char(node_env, b'"')
                        && strings::ends_with_char(node_env, b'"'))
                        || (strings::starts_with_char(node_env, b'\'')
                            && strings::ends_with_char(node_env, b'\''))
                    {
                        break 'brk Box::from(node_env);
                    }

                    // avoid allocating if we can
                    if node_env == b"production" {
                        break 'brk Box::from(b"\"production\"".as_slice());
                    } else if node_env == b"development" {
                        break 'brk Box::from(b"\"development\"".as_slice());
                    } else if node_env == b"test" {
                        break 'brk Box::from(b"\"test\"".as_slice());
                    } else {
                        let mut v = Vec::with_capacity(node_env.len() + 2);
                        v.push(b'"');
                        v.extend_from_slice(node_env);
                        v.push(b'"');
                        break 'brk v.into_boxed_slice();
                    }
                }
            }
            Box::from(b"\"development\"".as_slice())
        };

        user_defines.get_or_put_value(b"process.env.NODE_ENV", quoted_node_env.clone())?;
        user_defines.get_or_put_value(b"process.env.BUN_ENV", quoted_node_env)?;

        // Automatically set `process.browser` to `true` for browsers and false for node+js
        // This enables some extra dead code elimination
        if let Some(value) = target.process_browser_define_value() {
            user_defines.get_or_put_value(
                default_user_defines::process_browser_define::KEY,
                Box::from(value.as_bytes()),
            )?;
        }
    }

    if target.is_bun() {
        if !user_defines.contains(b"window") {
            environment_defines.get_or_put_value(
                b"window",
                defines::DefineData::init(defines::DefineDataInit {
                    valueless: true,
                    original_name: Some(b"window".as_slice()),
                    value: defines::DefineValue::EUndefined(Default::default()),
                    ..Default::default()
                }),
            )?;
        }
    }

    let resolved_defines = defines::DefineData::from_input(&user_defines, drop, log, bump)?;

    let drop_debugger = drop.iter().any(|item| *item == b"debugger");

    let user_hash = defines::Define::hash_user_inputs(
        user_defines
            .keys()
            .iter()
            .zip(user_defines.values().iter())
            .map(|(k, v)| (k.as_ref(), v.as_ref())),
        environment_defines
            .keys()
            .iter()
            .zip(environment_defines.values().iter())
            .filter_map(|(k, v)| match &v.value {
                defines::DefineValue::EString(s) if s.is_utf8() => Some((k.as_ref(), s.slice8())),
                _ => None,
            }),
        drop.iter().copied(),
    );

    let mut define = defines::Define::init(
        Some(resolved_defines),
        Some(environment_defines),
        drop_debugger,
        omit_unused_global_calls,
    )?;
    define.user_hash = user_hash;
    Ok(define)
}

const DEFAULT_LOADER_EXT_BUN: &[&[u8]] = &[b".node", b".html"];
const DEFAULT_LOADER_EXT: &[&[u8]] = &[
    b".jsx", b".json", b".js", b".mjs", b".cjs", b".css",
    // https://devblogs.microsoft.com/typescript/announcing-typescript-4-5-beta/#new-file-extensions
    b".ts", b".tsx", b".mts", b".cts", b".toml", b".yaml", b".yml", b".wasm", b".txt", b".text",
    b".jsonc", b".json5",
];

// Only set it for browsers by default.
const DEFAULT_LOADER_EXT_BROWSER: &[&[u8]] = &[b".html"];

#[derive(Debug, Clone)]
pub struct ResolveFileExtensions {
    pub(crate) node_modules: ResolveFileExtensionsGroup,
    pub(crate) default: ResolveFileExtensionsGroup,
}

impl ResolveFileExtensions {
    /// For `./a`, so that the file which is bundled is the one that has been type checked.
    pub fn try_those_of_typescript_first(&mut self) {
        let tried: [&[u8]; 4] = [b".ts", b".tsx", b".js", b".jsx"];
        for order in [&mut self.default.esm, &mut self.default.default] {
            order.sort_by_key(|it| (tried.iter().position(|first| **first == **it)).unwrap_or(4));
        }
    }
}

impl Default for ResolveFileExtensions {
    fn default() -> Self {
        ResolveFileExtensions {
            node_modules: ResolveFileExtensionsGroup {
                esm: owned_string_list(
                    bundle_options_defaults::node_modules::MODULE_EXTENSION_ORDER,
                ),
                default: owned_string_list(bundle_options_defaults::node_modules::EXTENSION_ORDER),
            },
            default: ResolveFileExtensionsGroup::default(),
        }
    }
}

/// Convert a static `&[&[u8]]` default into an owned `Box<[Box<[u8]>]>`.
/// We own them so
/// user-provided lists (e.g. `transform.extension_order`) can be stored without
/// `Box::leak` (PORTING.md §Forbidden patterns).
#[inline]
fn owned_string_list(s: &[&[u8]]) -> Box<[Box<[u8]>]> {
    s.iter().map(|b| Box::<[u8]>::from(*b)).collect()
}

#[derive(Debug, Clone)]
pub struct ResolveFileExtensionsGroup {
    pub(crate) esm: Box<[Box<[u8]>]>,
    pub(crate) default: Box<[Box<[u8]>]>,
}

impl Default for ResolveFileExtensionsGroup {
    fn default() -> Self {
        ResolveFileExtensionsGroup {
            esm: owned_string_list(bundle_options_defaults::MODULE_EXTENSION_ORDER),
            default: owned_string_list(bundle_options_defaults::EXTENSION_ORDER),
        }
    }
}

pub fn loaders_from_transform_options(
    loaders: Option<&api::LoaderMap>,
    target: Target,
) -> Result<StringArrayHashMap<Loader>, bun_alloc::AllocError> {
    // Borrow the caller's `LoaderMap` (a `Vec<u8>` + `Vec<Box<[u8]>>`); this fn
    // only reads from it, so there's no need to clone it on every call.
    let empty = api::LoaderMap::default();
    let input_loaders = loaders.unwrap_or(&empty);
    let mut loader_values: Vec<Loader> = Vec::with_capacity(input_loaders.loaders.len());

    for input in &input_loaders.loaders {
        loader_values.push(<Loader as bun_options_types::LoaderExt>::from_api(*input));
    }

    let total_capacity = input_loaders.extensions.len()
        + if target.is_bun() {
            DEFAULT_LOADER_EXT_BUN.len()
        } else {
            0
        }
        + if target == Target::Browser {
            DEFAULT_LOADER_EXT_BROWSER.len()
        } else {
            0
        }
        + DEFAULT_LOADER_EXT.len();

    let mut loaders = StringArrayHashMap::<Loader>::default();
    loaders.reserve(u32::try_from(total_capacity).expect("int cast") as usize);
    for (i, ext) in input_loaders.extensions.iter().enumerate() {
        loaders.insert(ext, loader_values[i]);
    }

    // contains+insert (only when absent); `Loader` is not `Default`
    // so the `V: Default`-gated `StringArrayHashMap::get_or_put_value` does not
    // apply.
    for ext in DEFAULT_LOADER_EXT {
        if !loaders.contains(*ext) {
            loaders.insert(*ext, *DEFAULT_LOADERS.get(*ext).unwrap());
        }
    }

    if target.is_bun() {
        for ext in DEFAULT_LOADER_EXT_BUN {
            if !loaders.contains(*ext) {
                loaders.insert(*ext, *DEFAULT_LOADERS.get(*ext).unwrap());
            }
        }
    }

    if target == Target::Browser {
        for ext in DEFAULT_LOADER_EXT_BROWSER {
            if !loaders.contains(*ext) {
                loaders.insert(*ext, *DEFAULT_LOADERS.get(*ext).unwrap());
            }
        }
    }

    Ok(loaders)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum SourceMapOption {
    #[default]
    None,
    Inline,
    External,
    Linked,
}

impl SourceMapOption {
    pub fn from_api(source_map: Option<api::SourceMapMode>) -> SourceMapOption {
        match source_map.unwrap_or(api::SourceMapMode::None) {
            api::SourceMapMode::External => SourceMapOption::External,
            api::SourceMapMode::Inline => SourceMapOption::Inline,
            api::SourceMapMode::Linked => SourceMapOption::Linked,
            _ => SourceMapOption::None,
        }
    }

    pub fn to_api(source_map: Option<SourceMapOption>) -> api::SourceMapMode {
        match source_map.unwrap_or(SourceMapOption::None) {
            SourceMapOption::External => api::SourceMapMode::External,
            SourceMapOption::Inline => api::SourceMapMode::Inline,
            SourceMapOption::Linked => api::SourceMapMode::Linked,
            SourceMapOption::None => api::SourceMapMode::None,
        }
    }

    pub(crate) fn has_external_files(self) -> bool {
        matches!(self, SourceMapOption::Linked | SourceMapOption::External)
    }
}

// hoisted from `impl SourceMapOption` — Rust forbids `static` in inherent impls.
bun_core::comptime_string_map! {
    pub static SOURCE_MAP_OPTION_MAP: SourceMapOption = {
        b"none" => SourceMapOption::None,
        b"inline" => SourceMapOption::Inline,
        b"external" => SourceMapOption::External,
        b"linked" => SourceMapOption::Linked,
    };
}

/// `--compile --bytecode`: the executable whose internal JS modules (node:fs, ...) get ahead-of-time bytecode. Their
/// sources differ per platform, so for another platform they are read out of that bun executable's builtins section
/// (`bun_exe_format::builtins`); `None` is a target executable without one (an older bun), which then gets no builtin
/// bytecode.
#[derive(Clone, Default)]
pub enum CompileTargetBuiltins {
    #[default]
    Host,
    Target(std::sync::Arc<[u8]>),
    None,
}

/// What `--compile` resolved to for this bundle.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum CompileMode {
    #[default]
    None,
    Executable,
    StandaloneHtml,
}

impl CompileMode {
    #[inline]
    pub const fn is_executable(self) -> bool {
        matches!(self, CompileMode::Executable)
    }
    #[inline]
    pub const fn is_standalone_html(self) -> bool {
        matches!(self, CompileMode::StandaloneHtml)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PackagesOption {
    Bundle,
    External,
}

impl PackagesOption {
    pub(crate) fn from_api(packages: Option<api::PackagesMode>) -> PackagesOption {
        match packages.unwrap_or(api::PackagesMode::Bundle) {
            api::PackagesMode::External => PackagesOption::External,
            api::PackagesMode::Bundle => PackagesOption::Bundle,
        }
    }

    pub fn to_api(packages: Option<PackagesOption>) -> api::PackagesMode {
        match packages.unwrap_or(PackagesOption::Bundle) {
            PackagesOption::External => api::PackagesMode::External,
            PackagesOption::Bundle => api::PackagesMode::Bundle,
        }
    }
}

// hoisted from `impl PackagesOption` — Rust forbids `static` in inherent impls.
bun_core::comptime_string_map! {
    pub static PACKAGES_OPTION_MAP: PackagesOption = {
        b"external" => PackagesOption::External,
        b"bundle" => PackagesOption::Bundle,
    };
}

/// What `BundleOptions::type_check` checks.
pub struct TypeChecked<'a, 'i> {
    pub cwd: &'a [u8],
    /// `tsconfig_override`, which the resolver reads in place of every other.
    pub tsconfig: Option<&'a [u8]>,
    /// `custom_conditions`
    pub conditions: &'a [Box<[u8]>],
    /// `loaders`. A file that only has types is not in the bundle, so not among `sources`.
    pub loaders: &'a LoaderHashTable,
    /// The path of each JavaScript or TypeScript file that an entry point resolved to, or that a
    /// page imports.
    pub entry_points: &'i mut dyn Iterator<Item = &'a [u8]>,
    /// The path, the text and the loader of each JavaScript, TypeScript and JSON file of the
    /// bundle, which the type checker takes instead of reading the file again.
    pub sources: &'i mut dyn Iterator<Item = (&'a [u8], &'a [u8], Loader)>,
    /// With `is_library`, the entry points that aren't code, and a declaration file for each.
    pub data_entry_points: &'i [(&'a [u8], Vec<u8>)],
    /// The entry points that nobody named: with `is_library`, `transform_only` makes one of each module.
    pub only_imported: &'i [&'a [u8]],
    /// With `is_library`, the entry points whose `module` is that of the output, and whether they are CommonJS.
    pub assigning: &'i [(&'a [u8], bool)],
    /// `output_dir`
    pub outdir: &'a [u8],
    /// `output_format`. `None`: each file keeps its syntax.
    pub format: Option<Format>,
    /// All that the bundler matches in `imports` and `exports`, but for `import` and `require`.
    pub matched_conditions: &'i [Box<[u8]>],
    /// The specifiers that lead to a package in the bundle.
    pub bundled_packages: &'i [&'a [u8]],
    pub writes_package: bool,
    pub own_package: &'a OwnPackage,
    pub bundled_exports: &'i [BundledExports<'i>],
    pub commonjs_imports: &'i [CommonJsImport<'i>],
    /// Whether a module specifier stays an import. `None`: only types are imported, and no option names it.
    pub is_external: &'i (dyn Fn(&[u8]) -> Option<bool> + Sync),
    /// For the check to fill, if it emits declaration files.
    pub declared_exports: &'i mut Vec<DeclaredExports>,
    pub imported_types: &'i mut Vec<ImportedType>,
    /// The indices in `commonjs_imports` where it's `exports.default` to the types, and whether that has a `default`.
    pub imports_of_default_member: &'i mut Vec<(usize, bool)>,
}

/// With `is_library`, an import whose `default` is all of `module.exports` in Node.js, unless the bundle sees to it.
pub struct CommonJsImport<'a> {
    pub importer: &'a [u8],
    pub specifier: &'a [u8],
    pub is_dynamic: bool,
    /// To Node.js, and the target loads CommonJS too.
    pub is_in_es_module: bool,
}

/// `import { name } from "specifier"` or `export { name } from "specifier"`, where only the types show that it's a type.
pub struct ImportedType {
    pub importer: Box<[u8]>,
    pub specifier: Box<[u8]>,
    pub name: Box<[u8]>,
}

/// What the name of the package that `--library` writes leads to, once that's installed.
#[derive(Clone, Default)]
pub struct OwnPackage {
    pub name: Box<[u8]>,
    /// If the project has no `exports`, so that what follows the name can be a path in it.
    pub directory: Option<Box<[u8]>>,
    pub exports: Vec<OwnExport>,
    /// Another major version of them can be installed, which has other files.
    pub flexible_peers: Vec<Box<[u8]>>,
    /// The packages that are external because they are installed with it.
    pub dependencies: Vec<Box<[u8]>>,
}

#[derive(Clone)]
pub struct OwnExport {
    pub specifier: Box<[u8]>,
    pub entry_point: Box<[u8]>,
    /// They lead to other entry points too.
    pub has_conditions: bool,
}

impl OwnPackage {
    fn export(&self, specifier: &[u8]) -> Option<&OwnExport> {
        (self.exports.iter()).find(|it| *it.specifier == *specifier)
    }

    pub(crate) fn dependency_named_by(&self, specifier: &[u8]) -> Option<&[u8]> {
        let is_named =
            |name: &&[u8]| matches!(specifier.strip_prefix(*name), Some([] | [b'/', ..]));
        self.dependencies.iter().map(|it| &**it).find(is_named)
    }

    /// True if `specifier` names a dependency, and another version of it is installed for the package that has `importer`.
    pub fn finds_other_version(&self, importer: &[u8], specifier: &[u8]) -> bool {
        let cwd = bun_resolver::fs::FileSystem::get().top_level_dir();
        let Some(name) = self.dependency_named_by(specifier) else {
            return false;
        };
        if path_in_node_modules(importer).is_none()
            && bun_paths::strip_prefix(importer, cwd).is_some()
        {
            return false;
        }
        let installed_for = |path: &[u8]| {
            bun_paths::ancestors::<u8>(path).find_map(|it| {
                let parts = [it, b"node_modules", name, b"package.json"];
                let path = bun_paths::Path::from_parts(&parts);
                bun_sys::File::read_from(bun_core::Fd::cwd(), &path).ok()
            })
        };
        matches!((installed_for(cwd), installed_for(importer)), (Some(a), Some(b)) if a != b)
    }

    /// The path that `specifier` stands for, and how a record of it is linked.
    pub(crate) fn find(&self, specifier: &[u8]) -> Option<(Vec<u8>, ImportRecordFlags)> {
        if let Some(export) = self.export(specifier) {
            let mut flags = ImportRecordFlags::NAMES_ENTRY_POINT;
            flags.set(ImportRecordFlags::NAMES_OWN_PACKAGE, export.has_conditions);
            return Some((export.entry_point.to_vec(), flags));
        }
        let subpath = specifier.strip_prefix(&*self.name)?;
        let directory =
            (self.directory.as_deref()).filter(|_| matches!(subpath, [] | [b'/', ..]))?;
        Some(([directory, subpath].concat(), ImportRecordFlags::empty()))
    }
}

/// All that the JavaScript exports which `export * from` or `import * as` names, if its syntax shows that.
pub struct BundledExports<'a> {
    pub importer: &'a [u8],
    pub specifier: &'a [u8],
    pub names: Vec<&'a [u8]>,
}

/// The values that `import` gets from the declaration file of an entry point. The linker names them in its output
/// where the entry point's own exports are only known at run time.
pub struct DeclaredExports {
    /// One of `TypeChecked::entry_points`.
    pub entry_point: Box<[u8]>,
    /// Without `default`.
    pub names: Vec<(Box<[u8]>, DeclaredBy)>,
    pub default: DeclaredDefault,
    /// What it exports without a value.
    pub types: Vec<Box<[u8]>>,
    /// The names that `module.exports` can have from its prototype.
    pub maybe_inherited: Vec<Box<[u8]>>,
    /// Other packages can have what it assigns to `module.exports`.
    pub assigns_shared_value: bool,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum DeclaredBy {
    Bundle,
    /// An `export *` that stays an import.
    Import,
    /// No statement exports it: a `declare const enum`, whose uses are inlined, and `__esModule`.
    TypesOnly,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum DeclaredDefault {
    None,
    /// `export =`: all of `module.exports`.
    WholeModule,
    /// `export default`: `module.exports.default`.
    Member,
    /// `export default` for JavaScript that doesn't show which of the two it is.
    MemberOrWholeModule,
}

impl DeclaredDefault {
    pub(crate) fn can_be_member(self) -> bool {
        matches!(self, Self::Member | Self::MemberOrWholeModule)
    }
}

/// `BundleOptions::type_check`. Errors are added to `log`, or reported in another way. Returns
/// whether the build goes on.
pub type TypeCheck = fn(checked: TypeChecked<'_, '_>, log: &mut bun_ast::Log) -> bool;

pub struct PendingWrites<'a> {
    pub output_dir: &'a [u8],
    /// Relative to `output_dir`.
    pub outputs: Vec<&'a [u8]>,
    pub entry_points: Vec<&'a [u8]>,
    /// The `inputs` that aren't just copied.
    pub modules: Vec<&'a [u8]>,
    pub inputs: Vec<&'a [u8]>,
}

/// `BundleOptions::before_writing`. Errors are added to `log`. Returns whether the build goes on.
pub type BeforeWriting = fn(writes: &PendingWrites<'_>, log: &mut bun_ast::Log) -> bool;

/// BundleOptions is effectively webpack + babel
pub struct BundleOptions<'a> {
    pub footer: Cow<'static, [u8]>,
    pub banner: Cow<'static, [u8]>,
    pub define: Box<defines::Define>,
    pub drop: Box<[Box<[u8]>]>,
    /// Set of enabled feature flags for dead-code elimination via `import { feature } from "bun:bundle"`.
    /// Initialized once from the CLI --feature flags.
    ///
    /// `None` ≡ the static empty set; `Some` is the owned `Box` returned by
    /// `Runtime::Features::init_bundler_feature_flags` (freed on Drop).
    pub bundler_feature_flags: Option<Box<StringSet>>,
    pub loaders: LoaderHashTable,
    pub jsx: jsx::Pragma,
    pub emit_decorator_metadata: bool,
    pub experimental_decorators: bool,
    pub use_define_for_class_fields: bool,
    pub auto_import_jsx: bool,
    pub allow_runtime: bool,

    pub trim_unused_imports: Option<bool>,
    pub(crate) mark_builtins_as_external: bool,
    pub server_components: bool,
    pub hot_module_reloading: bool,
    pub react_fast_refresh: bool,
    pub react_compiler: bun_ast::runtime::ReactCompilerMode,
    pub react_compiler_parse_test_pragmas: bool,
    /// Set by `bun test`: returns whether to compile the file at this path. The bundler leaves it `None`.
    pub react_compiler_filter: Option<&'static (dyn Fn(&[u8]) -> bool + Sync)>,
    pub(crate) inject: Option<Box<[Box<[u8]>]>>,
    // `bun_url::URL<'a>` borrows its input string; the owned variant keeps the
    // struct self-contained.
    pub(crate) origin: bun_url::OwnedURL,
    pub(crate) output_dir_handle: Option<Dir>,

    pub output_dir: Box<[u8]>,
    pub root_dir: Box<[u8]>,

    pub(crate) write: bool,
    pub(crate) preserve_symlinks: bool,
    pub(crate) preserve_extensions: bool,
    pub production: bool,

    // only used by bundle_v2
    pub output_format: Format,

    pub(crate) tsconfig_override: Option<Box<[u8]>>,
    pub target: Target,
    pub(crate) main_fields: Box<[Box<[u8]>]>,
    /// TODO: remove this in favor accessing bundler.log
    /// raw `*mut` (not `&'a mut`) — the same `*Log` is aliased
    /// into `Transpiler.log` / `Resolver.log` / `Linker.log`. A stored
    /// `&'a mut` here would assert uniqueness for `'a` and make every access
    /// through those sibling raw pointers UB under stacked borrows.
    pub log: *mut bun_ast::Log,
    pub(crate) external: ExternalModules,
    pub allow_unresolved: AllowUnresolved,
    pub entry_points: Box<[Box<[u8]>]>,
    pub entry_naming: Box<[u8]>,
    pub asset_naming: Box<[u8]>,
    pub chunk_naming: Box<[u8]>,
    pub public_path: Box<[u8]>,
    pub extension_order: ResolveFileExtensions,
    pub(crate) main_field_extension_order: &'static [&'static [u8]],
    /// This list applies to all extension resolution cases. The runtime uses
    /// this for implementing `require.extensions`
    pub(crate) extra_cjs_extensions: Box<[Box<[u8]>]>,
    pub out_extensions: StringHashMap<&'static [u8]>,
    pub import_path_format: ImportPathFormat,
    pub(crate) defines_loaded: bool,
    pub env: Env,
    /// The raw `TransformOptions` as passed to `from_api`. Kept around because a
    /// handful of places (jsx auto-detect, resolver `main_fields_is_default`,
    /// `configure_defines`, runtime VM/server config) re-read the original
    /// user-supplied flags after projection. `Arc` so `for_worker` is a
    /// pointer-clone instead of a deep clone of the (large) struct —
    /// workers never mutate it.
    pub transform_options: std::sync::Arc<api::TransformOptions>,
    pub(crate) polyfill_node_globals: bool,
    pub transform_only: bool,
    pub load_tsconfig_json: bool,
    pub(crate) load_package_json: bool,

    pub rewrite_jest_for_tests: bool,
    /// `bun test --globals=vitest`
    pub vitest_globals: bool,
    /// Same effect as `vitest_globals`, for everything loaded by a test file that imports "vitest".
    pub test_file_imports_vitest: bool,
    /// See `RuntimeFeatures::own_test_globals`.
    pub own_test_globals: u32,

    pub macro_remap: MacroRemap,
    pub no_macros: bool,

    pub conditions: ESMConditions,
    pub tree_shaking: bool,
    pub tree_shaking_override: Option<bool>,
    pub code_splitting: bool,
    /// With `code_splitting`, target bun: `require()` of a bundled ESM file
    /// becomes a chunk of its own, loaded synchronously at the call. On by
    /// default; `--no-split-require` / `splitRequire: false` opts out.
    pub split_require: bool,
    pub source_map: SourceMapOption,
    pub packages: PackagesOption,

    pub disable_transpilation: bool,

    pub global_cache: GlobalCache,
    pub install_preference: OfflineMode,
    /// Stored as a raw
    /// `NonNull` (not `Option<&'a _>`) because every CLI caller borrows the
    /// process-lifetime `ctx.install: Box<BunInstall>` whose lifetime is
    /// unrelated to `'a`; a typed reference forced an `unsafe { &*(p as *const _) }`
    /// lifetime-extension cast at every call site (PORTING.md §Forbidden).
    /// The sole consumer (`PackageManager::init_with_runtime` via the resolver's
    /// `BundleOptions.install`) only reads through it.
    pub install: Option<core::ptr::NonNull<api::BunInstall>>,

    pub inlining: bool,
    pub inline_entrypoint_import_meta_main: bool,
    pub minify_whitespace: bool,
    pub minify_syntax: bool,
    /// See `Features::is_library` of the parser.
    pub is_library: bool,
    pub before_writing: Option<BeforeWriting>,
    /// `--library`: a `package.json` that the build writes says what each file is, and leads to it.
    pub writes_package: bool,
    pub own_package: OwnPackage,
    pub minify_identifiers: bool,
    pub keep_names: bool,
    pub dead_code_elimination: bool,
    /// REPL mode: transforms code for interactive evaluation with vm.runInContext.
    /// Hoists declarations as var for persistence, wraps code in IIFE, and
    /// captures the last expression in { value: expr } for result extraction.
    pub repl_mode: bool,
    pub css_chunking: bool,
    /// Code splitting: also fold side-effect-free chunks whose source is
    /// smaller than this many bytes into a chunk more entry points load.
    /// 0 disables that; chunks with identical load conditions always fold.
    /// `None` picks `default_min_chunk_size(target)`.
    pub min_chunk_size: Option<u64>,
    /// Code splitting: fold chunks together (`merge_small_chunks`). Only
    /// tests turn it off (`foldChunksForTesting: false`), to compare a bundle
    /// with and without folding.
    pub fold_chunks: bool,
    /// `<link rel=modulepreload>` for split browser chunks (HTML + `import()`).
    pub module_preload: bool,
    /// `--check`, `check: true`: type checks the program when every file is parsed, before
    /// anything is linked. `bun_runtime` provides it: the bundler does not depend on the type
    /// checker.
    pub type_check: Option<TypeCheck>,
    /// `--conditions`, `conditions`: those of `conditions` that are not there by default.
    pub custom_conditions: Vec<Box<[u8]>>,

    pub ignore_dce_annotations: bool,
    pub emit_dce_annotations: bool,
    /// Namespace objects (`import *`, `export * as`) get a setter per export so
    /// assigning to them is silently accepted instead of throwing. Deprecated;
    /// off makes them getter-only like real module namespace objects.
    pub deprecated_namespace_object_setters: bool,
    pub bytecode: bool,
    /// How many levels of nested functions get bytecode (`u32::MAX` = all; 0 = only each module's top level).
    pub bytecode_depth: u32,
    /// Run JSC's build-time bytecode optimization passes over the cached bytecode (`optimize.bytecode`).
    pub optimize_bytecode: bool,
    /// `--compile --bytecode`: payload order files to lay the bytecode out by (`bytecode_order`), most important first.
    pub bytecode_order: Vec<Box<[u8]>>,
    /// `--compile --bytecode`: whose internal modules get ahead-of-time bytecode embedded alongside the bundle's.
    pub compile_target_builtins: CompileTargetBuiltins,

    pub code_coverage: bool,
    /// For a linter's configuration and plugins. See `Features::lists_loads` and `Features::defers_requires`.
    pub defers_requires: bool,
    pub debugger: bool,

    pub compile_mode: CompileMode,
    /// `--compile`: the name of the entry point's chunk, `/$bunfs/root/<name>` in the executable.
    pub compile_entry_point_name: Box<[u8]>,
    pub metafile: bool,
    /// Path to write JSON metafile (for Bun.build API)
    pub metafile_json_path: Box<[u8]>,
    /// Path to write markdown metafile (for Bun.build API)
    pub metafile_markdown_path: Box<[u8]>,

    /// Set when bake.DevServer is bundling.
    // SAFETY: erased bun_runtime::bake::DevServer (T6). bundler never dereferences fields
    // directly — all access goes through crate::dispatch::DevServerVTable.
    pub dev_server: *const (),
    /// Set when Bake is bundling. Affects module resolution.
    pub framework: Option<std::sync::Arc<crate::bake_types::Framework>>,

    pub serve_plugins: Option<Box<[Box<[u8]>]>>,
    pub bunfig_path: Box<[u8]>,

    /// This is a list of packages which even when require() is used, we will
    /// instead convert to ESM import statements.
    ///
    /// This is not normally a safe transformation.
    ///
    /// So we have a list of packages which we know are safe to do this with.
    pub(crate) unwrap_commonjs_packages: &'static [&'static [u8]],

    pub supports_multiple_outputs: bool,

    /// This is set by the process environment, which is used to override the
    /// JSX configuration. When this is unspecified, the tsconfig.json is used
    /// to determine if a development jsx-runtime is used (by going between
    /// "react-jsx" or "react-jsx-dev-runtime")
    pub force_node_env: ForceNodeEnv,

    pub ignore_module_resolution_errors: bool,

    /// Package names whose barrel files should be optimized.
    /// When set, barrel files from these packages will only load submodules
    /// that are actually imported. Also, any file with sideEffects: false
    /// in its package.json is automatically a barrel candidate.
    pub optimize_imports: Option<&'a StringSet>,
}

// B-3 UNIFIED: was a local dup of `bun_options_types::bundle_enums::ForceNodeEnv`
// (resolver carried a second FORWARD_DECL copy). Canonical type now lives in
// bun_options_types; re-exported here so `options::ForceNodeEnv` call sites in
// bundle_v2.rs / transpiler.rs are unchanged.
pub use bun_options_types::ForceNodeEnv;

/// Manual deep clone for `MacroRemap` (= `StringArrayHashMap<StringArrayHashMap<Box<[u8]>>>`).
/// The inner map's `clone()` is an inherent fallible method (not `impl Clone`),
/// so the outer `StringArrayHashMap::<V: Clone>::clone()` bound is unmet —
/// rebuild entrywise instead.
fn clone_macro_remap(src: &MacroRemap) -> MacroRemap {
    let mut out = MacroRemap::default();
    for (k, v) in src.iter() {
        bun_core::handle_oom(out.put(k, bun_core::handle_oom(v.clone())));
    }
    out
}

impl<'a> BundleOptions<'a> {
    pub(crate) fn clear_output_dir(&mut self) {
        self.output_dir = Box::default();
        self.output_dir_handle = None;
    }

    pub(crate) fn is_test(&self) -> bool {
        self.rewrite_jest_for_tests
    }

    pub(crate) fn set_production(&mut self, value: bool) {
        if self.force_node_env == ForceNodeEnv::Unspecified {
            self.production = value;
            self.jsx.development = !value;
        }
    }

    pub(crate) fn forced_jsx_development(&self) -> bool {
        match self.force_node_env {
            ForceNodeEnv::Development => true,
            ForceNodeEnv::Production => false,
            ForceNodeEnv::Unspecified => self.jsx.development,
        }
    }

    /// Per-worker deep clone — replaces the prior bitwise
    /// `ptr::copy_nonoverlapping` of the parent `Transpiler` (which aliased
    /// every `Box`/`Vec` in here between parent and worker; reassigning any of
    /// them on the worker dropped the parent's allocation). Every owned field
    /// is `Clone`d; raw-pointer / `Copy` / `&'a` fields copy directly.
    ///
    /// These fields are owned as `Box`,
    /// so a per-worker clone allocates. Profile if it shows up on a hot path;
    /// the hot fields (`define`, `loaders`, `conditions`) are O(dozens) entries.
    pub(crate) fn for_worker(&self) -> BundleOptions<'a> {
        debug_assert!(
            self.defines_loaded,
            "BundleOptions::for_worker requires configure_defines() to have run on the parent",
        );
        BundleOptions {
            footer: self.footer.clone(),
            banner: self.banner.clone(),
            define: Box::new(defines::Define {
                identifiers: self.define.identifiers.clone(),
                dots: self.define.dots.clone(),
                dots_filter: self.define.dots_filter.clone(),
                drop_debugger: self.define.drop_debugger,
                user_hash: self.define.user_hash,
            }),
            drop: self.drop.clone(),
            bundler_feature_flags: self
                .bundler_feature_flags
                .as_deref()
                .map(|s| Box::new(bun_core::handle_oom(s.clone()))),
            loaders: bun_core::handle_oom(self.loaders.clone()),
            jsx: self.jsx.clone(),
            emit_decorator_metadata: self.emit_decorator_metadata,
            experimental_decorators: self.experimental_decorators,
            use_define_for_class_fields: self.use_define_for_class_fields,
            auto_import_jsx: self.auto_import_jsx,
            allow_runtime: self.allow_runtime,
            trim_unused_imports: self.trim_unused_imports,
            mark_builtins_as_external: self.mark_builtins_as_external,
            server_components: self.server_components,
            hot_module_reloading: self.hot_module_reloading,
            react_fast_refresh: self.react_fast_refresh,
            react_compiler: self.react_compiler,
            react_compiler_parse_test_pragmas: self.react_compiler_parse_test_pragmas,
            react_compiler_filter: self.react_compiler_filter,
            inject: self.inject.clone(),
            origin: self.origin.clone(),
            // The owning handle stays with the parent; copying it here would
            // close the parent's fd when the worker options drop.
            output_dir_handle: None,
            output_dir: self.output_dir.clone(),
            root_dir: self.root_dir.clone(),
            write: self.write,
            preserve_symlinks: self.preserve_symlinks,
            preserve_extensions: self.preserve_extensions,
            production: self.production,
            output_format: self.output_format,
            tsconfig_override: self.tsconfig_override.clone(),
            target: self.target,
            main_fields: self.main_fields.clone(),
            log: self.log,
            external: self.external.clone(),
            allow_unresolved: self.allow_unresolved.clone(),
            entry_points: self.entry_points.clone(),
            entry_naming: self.entry_naming.clone(),
            asset_naming: self.asset_naming.clone(),
            chunk_naming: self.chunk_naming.clone(),
            public_path: self.public_path.clone(),
            extension_order: self.extension_order.clone(),
            main_field_extension_order: self.main_field_extension_order,
            extra_cjs_extensions: self.extra_cjs_extensions.clone(),
            out_extensions: self.out_extensions.clone(),
            import_path_format: self.import_path_format,
            defines_loaded: self.defines_loaded,
            env: self.env.clone(),
            transform_options: std::sync::Arc::clone(&self.transform_options),
            polyfill_node_globals: self.polyfill_node_globals,
            transform_only: self.transform_only,
            load_tsconfig_json: self.load_tsconfig_json,
            load_package_json: self.load_package_json,
            rewrite_jest_for_tests: self.rewrite_jest_for_tests,
            vitest_globals: self.vitest_globals,
            test_file_imports_vitest: self.test_file_imports_vitest,
            own_test_globals: self.own_test_globals,
            macro_remap: clone_macro_remap(&self.macro_remap),
            no_macros: self.no_macros,
            conditions: ESMConditions {
                default: bun_core::handle_oom(self.conditions.default.clone()),
                import: bun_core::handle_oom(self.conditions.import.clone()),
                require: bun_core::handle_oom(self.conditions.require.clone()),
                style: bun_core::handle_oom(self.conditions.style.clone()),
            },
            tree_shaking: self.tree_shaking,
            tree_shaking_override: self.tree_shaking_override,
            code_splitting: self.code_splitting,
            split_require: self.split_require,
            source_map: self.source_map,
            packages: self.packages,
            disable_transpilation: self.disable_transpilation,
            global_cache: self.global_cache,
            install_preference: self.install_preference,
            install: self.install,
            inlining: self.inlining,
            inline_entrypoint_import_meta_main: self.inline_entrypoint_import_meta_main,
            minify_whitespace: self.minify_whitespace,
            minify_syntax: self.minify_syntax,
            is_library: self.is_library,
            before_writing: self.before_writing,
            writes_package: self.writes_package,
            own_package: self.own_package.clone(),
            minify_identifiers: self.minify_identifiers,
            keep_names: self.keep_names,
            dead_code_elimination: self.dead_code_elimination,
            repl_mode: self.repl_mode,
            css_chunking: self.css_chunking,
            min_chunk_size: self.min_chunk_size,
            fold_chunks: self.fold_chunks,
            module_preload: self.module_preload,
            type_check: self.type_check,
            custom_conditions: self.custom_conditions.clone(),
            ignore_dce_annotations: self.ignore_dce_annotations,
            emit_dce_annotations: self.emit_dce_annotations,
            deprecated_namespace_object_setters: self.deprecated_namespace_object_setters,
            bytecode: self.bytecode,
            bytecode_depth: self.bytecode_depth,
            optimize_bytecode: self.optimize_bytecode,
            bytecode_order: self.bytecode_order.clone(),
            compile_target_builtins: self.compile_target_builtins.clone(),
            code_coverage: self.code_coverage,
            defers_requires: self.defers_requires,
            debugger: self.debugger,
            compile_mode: self.compile_mode,
            compile_entry_point_name: self.compile_entry_point_name.clone(),
            metafile: self.metafile,
            metafile_json_path: self.metafile_json_path.clone(),
            metafile_markdown_path: self.metafile_markdown_path.clone(),
            dev_server: self.dev_server,
            framework: self.framework.clone(),
            serve_plugins: self.serve_plugins.clone(),
            bunfig_path: self.bunfig_path.clone(),
            unwrap_commonjs_packages: self.unwrap_commonjs_packages,
            supports_multiple_outputs: self.supports_multiple_outputs,
            force_node_env: self.force_node_env,
            ignore_module_resolution_errors: self.ignore_module_resolution_errors,
            optimize_imports: self.optimize_imports,
        }
    }

    /// Shared-borrow the per-Transpiler `Log`.
    ///
    /// SAFETY: `self.log` is non-null: `Transpiler::init` validates
    /// the pointer via `NonNull::new(log).expect(..)` before storing it and
    /// before calling `from_api`.
    /// The pointee is the caller-owned arena `Log` which outlives `self`. The
    /// same allocation is aliased into `Transpiler.log` / `Resolver.log` /
    /// `Linker.log` as raw `*mut`; a `&` here is sound so long as no caller
    /// holds a live `&mut Log` from one of those aliases concurrently.
    #[inline]
    pub(crate) fn log(&self) -> &bun_ast::Log {
        // SAFETY: `self.log` is non-null after `from_api` and the caller-owned
        // arena `Log` it points to outlives `self`; see method doc.
        unsafe { &*self.log }
    }

    /// Reborrow the per-Transpiler `Log` mutably. `&self` receiver (not
    /// `&mut self`) so call sites can pass other `self.*` fields alongside the
    /// result without a borrowck conflict — mirrors `Transpiler::log_mut`.
    ///
    /// SAFETY: see [`BundleOptions::log`]. Callers must not hold two results
    /// live at once, nor hold a result across a `Resolver` / `Linker` call
    /// that itself writes through the aliased `*mut Log`.
    #[inline]
    #[allow(clippy::mut_from_ref)]
    pub(crate) fn log_mut(&self) -> &mut bun_ast::Log {
        // SAFETY: `self.log` is non-null and outlives `self`; caller upholds
        // the no-alias contract documented on this method.
        unsafe { &mut *self.log }
    }

    /// Whether `bake.DevServer` is driving this bundle. The stored pointer is
    /// erased (`*const ()` — runtime type lives behind `dispatch::DevServerVTable`),
    /// so no `&T` accessor is possible; bundler code only ever tests presence.
    #[inline]
    pub(crate) fn has_dev_server(&self) -> bool {
        !self.dev_server.is_null()
    }

    pub(crate) const DEFAULT_UNWRAP_COMMONJS_PACKAGES: &'static [&'static [u8]] = &[
        b"react",
        b"react-is",
        b"react-dom",
        b"scheduler",
        b"react-client",
        b"react-server",
        b"react-refresh",
    ];

    pub(crate) fn load_defines(
        &mut self,
        arena: &bun_alloc::Arena,
        loader_: Option<&mut DotEnv::Loader>,
    ) -> Result<(), crate::Error> {
        // Forwarding the env as an `Option<&Env>` parameter forced the
        // caller into an aliased-`&mut` UB
        // raw-pointer dance under Stacked Borrows. Dropped the param and read
        // `&self.env` here instead — disjoint from the `self.define` /
        // `self.defines_loaded` writes below, so borrowck splits it cleanly.
        //
        // The `arena` param is kept (spec passes `this.arena`, i.e.
        // `bun.default_allocator`) because `DefineData::from_input` JSON-parses
        // each define value into `EString` nodes whose `.data` slices borrow
        // the arena — they must outlive `self.define`, not just this call.
        if self.defines_loaded {
            return Ok(());
        }
        // PERF: borrowed static literals for the three
        // constant cases; only the env-loader case needs an owned copy (it has
        // to outlive the `&mut loader_` we pass below, so it can't stay a borrow
        // into the loader). `Cow` keeps the literals zero-alloc — matters because
        // every VM with no `NODE_ENV` in its env hits the `"development"` arm.
        let node_env: Option<Cow<[u8]>> = 'node_env: {
            if let Some(e) = loader_.as_deref() {
                if let Some(env_) = e.get_node_env() {
                    break 'node_env Some(Cow::Owned(env_.to_vec()));
                }
            }

            if self.is_test() {
                break 'node_env Some(Cow::Borrowed(b"\"test\"".as_slice()));
            }

            if self.production {
                break 'node_env Some(Cow::Borrowed(b"\"production\"".as_slice()));
            }

            Some(Cow::Borrowed(b"\"development\"".as_slice()))
        };
        // reshaped for borrowck — node_env computed before passing self.log
        self.define = defines_from_transform_options(
            // No other `&mut Log` is live across this call (see `log_mut`
            // caller contract).
            self.log_mut(),
            self.transform_options.define.as_ref(),
            self.target,
            loader_,
            Some(&self.env),
            node_env.as_deref(),
            // `&self.drop` is `Box<[Box<[u8]>]>`; the callee wants `&[&[u8]]`,
            // so re-borrow per call (cold path: once per options build).
            &self.drop.iter().map(|s| s.as_ref()).collect::<Vec<_>>(),
            self.dead_code_elimination && self.minify_syntax,
            arena,
        )?;
        self.defines_loaded = true;
        Ok(())
    }

    pub fn loader(&self, ext: &[u8]) -> Loader {
        self.loaders.get(ext).copied().unwrap_or(Loader::File)
    }

    pub(crate) fn from_api(
        log: *mut bun_ast::Log,
        transform: api::TransformOptions,
    ) -> Result<BundleOptions<'a>, crate::Error> {
        use core::sync::atomic::Ordering;

        // Keep `transform` behind an `Arc` so stashing it in `transform_options`
        // is a refcount bump rather than a deep clone of ~30 heap fields, and so
        // dropping the local at the end of this fn is a refcount decrement rather
        // than recursive `drop_in_place` over every `Box<[u8]>`/`Vec`.
        let transform = std::sync::Arc::new(transform);

        let target = <Target as bun_options_types::TargetExt>::from_api(transform.target);
        let loaders = loaders_from_transform_options(transform.loaders.as_ref(), target)?;
        let bundler_feature_flags = Runtime::Features::init_bundler_feature_flags(
            &transform
                .feature_flags
                .iter()
                .map(|s| s.as_ref())
                .collect::<Vec<&[u8]>>(),
        );

        let mut opts = BundleOptions {
            footer: Cow::Borrowed(b""),
            banner: Cow::Borrowed(b""),
            log,
            // `define` is filled by `load_defines` later;
            // initialize empty so the struct is well-formed before `load_defines` runs.
            define: Box::new(defines::Define::default()),
            loaders,
            output_dir: Box::from(transform.output_dir.as_deref().unwrap_or(b"out")),
            target,
            write: transform.write.unwrap_or(false),
            external: ExternalModules::default(), // filled below
            entry_points: transform.entry_points.clone().into_boxed_slice(),
            out_extensions: StringHashMap::default(), // filled below
            env: Env::default(),
            transform_options: std::sync::Arc::clone(&transform),
            css_chunking: false,
            min_chunk_size: None,
            fold_chunks: true,
            module_preload: true,
            type_check: None,
            custom_conditions: transform.conditions.clone(),
            drop: transform.drop.clone().into_boxed_slice(),
            bundler_feature_flags,

            jsx: jsx::Pragma::default(),
            emit_decorator_metadata: false,
            experimental_decorators: false,
            use_define_for_class_fields: true,
            auto_import_jsx: true,
            allow_runtime: true,
            trim_unused_imports: None,
            mark_builtins_as_external: false,
            server_components: false,
            hot_module_reloading: false,
            react_fast_refresh: false,
            react_compiler: bun_ast::runtime::ReactCompilerMode::Disabled,
            react_compiler_parse_test_pragmas: false,
            react_compiler_filter: None,
            inject: None,
            origin: bun_url::OwnedURL::from_href(Box::default()),
            output_dir_handle: None,
            root_dir: Box::default(),
            preserve_symlinks: false,
            preserve_extensions: false,
            production: false,
            output_format: Format::Esm,
            tsconfig_override: None,
            main_fields: owned_string_list(Target::default_main_fields_map()[Target::Browser]),
            allow_unresolved: AllowUnresolved::All,
            entry_naming: Box::default(),
            asset_naming: Box::default(),
            chunk_naming: Box::default(),
            public_path: Box::default(),
            extension_order: ResolveFileExtensions::default(),
            main_field_extension_order: bundle_options_defaults::MAIN_FIELD_EXTENSION_ORDER,
            extra_cjs_extensions: Box::default(),
            import_path_format: ImportPathFormat::Relative,
            defines_loaded: false,
            polyfill_node_globals: false,
            transform_only: false,
            load_tsconfig_json: true,
            load_package_json: true,
            rewrite_jest_for_tests: false,
            vitest_globals: false,
            test_file_imports_vitest: false,
            own_test_globals: 0,
            macro_remap: MacroRemap::default(),
            no_macros: false,
            conditions: ESMConditions {
                default: Default::default(),
                import: Default::default(),
                require: Default::default(),
                style: Default::default(),
            }, // filled below
            tree_shaking: false,
            tree_shaking_override: None,
            code_splitting: false,
            split_require: true,
            source_map: SourceMapOption::None,
            packages: PackagesOption::Bundle,
            disable_transpilation: false,
            global_cache: GlobalCache::disable,
            install_preference: OfflineMode::Online,
            install: None,
            inlining: false,
            inline_entrypoint_import_meta_main: false,
            minify_whitespace: false,
            minify_syntax: false,
            is_library: false,
            before_writing: None,
            writes_package: false,
            own_package: OwnPackage::default(),
            minify_identifiers: false,
            keep_names: false,
            dead_code_elimination: true,
            repl_mode: false,
            ignore_dce_annotations: false,
            emit_dce_annotations: false,
            deprecated_namespace_object_setters: true,
            bytecode: false,
            bytecode_depth: u32::MAX,
            optimize_bytecode: true,
            bytecode_order: Vec::new(),
            compile_target_builtins: CompileTargetBuiltins::Host,
            code_coverage: false,
            defers_requires: false,
            debugger: false,
            compile_mode: CompileMode::None,
            compile_entry_point_name: Box::default(),
            metafile: false,
            metafile_json_path: Box::default(),
            metafile_markdown_path: Box::default(),
            dev_server: core::ptr::null(),
            framework: None,
            serve_plugins: None,
            bunfig_path: Box::default(),
            unwrap_commonjs_packages: Self::DEFAULT_UNWRAP_COMMONJS_PACKAGES,
            supports_multiple_outputs: true,
            force_node_env: ForceNodeEnv::Unspecified,
            ignore_module_resolution_errors: false,
            optimize_imports: None,
        };

        {
            analytics::features::define
                .fetch_add(usize::from(transform.define.is_some()), Ordering::Relaxed);
            analytics::features::loaders
                .fetch_add(usize::from(transform.loaders.is_some()), Ordering::Relaxed);
        }

        opts.serve_plugins = transform
            .serve_plugins
            .as_ref()
            .map(|v| v.clone().into_boxed_slice());
        opts.bunfig_path.clone_from(&transform.bunfig_path);

        if !transform.env_files.is_empty() {
            opts.env.files = transform.env_files.clone().into_boxed_slice();
        }

        opts.env.disable_default_env_files = transform.disable_default_env_files;

        if let Some(origin) = &transform.origin {
            // ownership — `URL<'_>` borrows its input; `OwnedURL` owns the href and
            // callers borrow via `.url()`.
            opts.origin = bun_url::OwnedURL::from_href(origin.clone());
        }

        if let Some(jsx_opts) = &transform.jsx {
            opts.jsx = jsx::Pragma::from_api(jsx_opts.clone());
        }

        if !transform.extension_order.is_empty() {
            opts.extension_order.default.default = transform
                .extension_order
                .iter()
                .map(|s| Box::<[u8]>::from(s.as_ref()))
                .collect();
        }

        if let Some(t) = transform.target {
            opts.target = <Target as bun_options_types::TargetExt>::from_api(Some(t));
            opts.main_fields = owned_string_list(Target::default_main_fields_map()[opts.target]);
        }

        {
            // conditions:
            // 1. defaults
            // 2. node-addons
            // 3. user conditions
            opts.conditions = ESMConditions::init(
                Target::default_conditions_map()[opts.target],
                transform.allow_addons.unwrap_or(true),
                &transform
                    .conditions
                    .iter()
                    .map(|s| &**s)
                    .collect::<Vec<&[u8]>>(),
            )?;
        }

        match opts.target {
            Target::Node => {
                opts.import_path_format = ImportPathFormat::Relative;
                opts.allow_runtime = false;
            }
            Target::Bun => {
                opts.import_path_format =
                    if opts.import_path_format == ImportPathFormat::AbsoluteUrl {
                        ImportPathFormat::AbsoluteUrl
                    } else {
                        ImportPathFormat::AbsolutePath
                    };

                opts.env.behavior = api::DotEnvBehavior::LoadAll;
                if transform.extension_order.is_empty() {
                    // we must also support require'ing .node files
                    static EXT_WITH_NODE: &[&[u8]] = &[
                        b".tsx", b".ts", b".jsx", b".cts", b".cjs", b".js", b".mjs", b".mts",
                        b".json", b".node",
                    ];
                    static NM_EXT_WITH_NODE: &[&[u8]] = &[
                        b".jsx", b".cjs", b".js", b".mjs", b".mts", b".tsx", b".ts", b".cts",
                        b".json", b".node",
                    ];
                    opts.extension_order.default.default = owned_string_list(EXT_WITH_NODE);
                    opts.extension_order.node_modules.default = owned_string_list(NM_EXT_WITH_NODE);
                }
            }
            _ => {}
        }

        if !transform.main_fields.is_empty() {
            opts.main_fields = transform
                .main_fields
                .iter()
                .map(|s| Box::<[u8]>::from(s.as_ref()))
                .collect();
        }

        // Reborrow the raw `*mut Log`
        // for the duration of this call only.
        opts.external = init_external_modules(
            Fs::FileSystem::get().top_level_dir(),
            &transform
                .external
                .iter()
                .map(|s| s.as_ref())
                .collect::<Vec<&[u8]>>(),
            // sole live `&mut` for this call (struct not yet returned).
            opts.log_mut(),
            opts.target,
        );
        opts.out_extensions = opts.target.out_extensions();

        opts.source_map = SourceMapOption::from_api(transform.source_map);

        opts.packages = PackagesOption::from_api(transform.packages);

        opts.tree_shaking = opts.target.is_bun() || opts.production;
        opts.inlining = opts.tree_shaking;
        if opts.inlining {
            opts.minify_syntax = true;
        }

        if opts.origin.url().is_absolute() {
            opts.import_path_format = ImportPathFormat::AbsoluteUrl;
        }

        if opts.write && !opts.output_dir.is_empty() {
            let handle = open_output_dir(&opts.output_dir)?;
            // The inline `bun_resolver::fs::FileSystem` does
            // not yet expose `get_fd_path`, so resolve via `bun_sys` and box.
            let mut buf = bun_paths::path_buffer_pool::get();
            let dir = bun_sys::get_fd_path(handle.fd(), &mut buf).map_err(crate::Error::from)?;
            opts.output_dir = Box::from(&dir[..]);
            opts.output_dir_handle = Some(handle);
        }

        opts.polyfill_node_globals = opts.target == Target::Browser;

        if let Some(tsconfig) = &transform.tsconfig_override {
            opts.tsconfig_override = Some(tsconfig.clone());
        }

        {
            analytics::features::macros.fetch_add(
                usize::from(opts.target == Target::BunMacro),
                Ordering::Relaxed,
            );
            analytics::features::external.fetch_add(
                usize::from(!transform.external.is_empty()),
                Ordering::Relaxed,
            );
        }
        Ok(opts)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImportPathFormat {
    Relative,
    AbsoluteUrl,
    // omit file extension
    AbsolutePath,
    PackagePath,
}

pub mod bundle_options_defaults {
    pub(crate) const EXTENSION_ORDER: &[&[u8]] = &[
        b".tsx", b".ts", b".jsx", b".cts", b".cjs", b".js", b".mjs", b".mts", b".json",
    ];

    pub(crate) const MAIN_FIELD_EXTENSION_ORDER: &[&[u8]] =
        &[b".js", b".cjs", b".cts", b".tsx", b".ts", b".jsx", b".json"];

    pub const MODULE_EXTENSION_ORDER: &[&[u8]] = &[
        b".tsx", b".jsx", b".mts", b".ts", b".mjs", b".js", b".cts", b".cjs", b".json",
    ];

    pub(crate) mod node_modules {
        pub(crate) const EXTENSION_ORDER: &[&[u8]] = &[
            b".jsx", b".cjs", b".js", b".mjs", b".mts", b".tsx", b".ts", b".cts", b".json",
        ];

        pub(crate) const MODULE_EXTENSION_ORDER: &[&[u8]] = &[
            b".mjs", b".jsx", b".mts", b".js", b".cjs", b".tsx", b".ts", b".cts", b".json",
        ];
    }
}

pub(crate) fn open_output_dir(output_dir: &[u8]) -> Result<Dir, crate::Error> {
    // Routed through `bun_sys` per CLAUDE.md (never `std::fs`).
    match bun_sys::open_dir_at(bun_sys::Fd::cwd(), output_dir) {
        Ok(d) => Ok(Dir::from_fd(d)),
        Err(_) => {
            // Single-level mkdir
            // (fails ENOENT if parent missing). Do NOT use `make_path` (the
            // recursive `mkdir -p` variant) here.
            let path = bun_paths::Path::from(output_dir);
            if let Err(err) = bun_sys::mkdirat(bun_sys::Fd::cwd(), &path, 0o755) {
                let err: crate::Error = err.into();
                Output::print_errorln(format_args!(
                    "error: Unable to mkdir \"{}\": \"{}\"",
                    bstr::BStr::new(output_dir),
                    err.name(),
                ));
                Global::crash();
            }

            match bun_sys::open_dir_at(bun_sys::Fd::cwd(), output_dir) {
                Ok(handle) => Ok(Dir::from_fd(handle)),
                Err(err2) => {
                    Output::print_errorln(format_args!(
                        "error: Unable to open \"{}\": \"{}\"",
                        bstr::BStr::new(output_dir),
                        bstr::BStr::new(err2.name()),
                    ));
                    Global::crash();
                }
            }
        }
    }
}

pub use crate::output_file::OutputFile;

#[derive(Default)]
pub struct TransformResult {
    pub errors: Box<[bun_ast::Msg]>,
    pub output_files: Box<[OutputFile]>,
    pub(crate) outbase: Box<[u8]>,
}

impl TransformResult {
    pub(crate) fn init(
        outbase: Box<[u8]>,
        output_files: Box<[OutputFile]>,
        log: &mut bun_ast::Log,
    ) -> Result<TransformResult, crate::Error> {
        let mut errors: Vec<bun_ast::Msg> = Vec::with_capacity(log.errors as usize);
        for msg in log.msgs.iter() {
            if msg.kind == bun_ast::Kind::Err {
                errors.push(msg.clone());
            }
        }

        Ok(TransformResult {
            outbase,
            output_files,
            errors: errors.into_boxed_slice(),
        })
    }
}

#[derive(Clone, Debug)]
pub struct Env {
    pub behavior: api::DotEnvBehavior,
    pub prefix: Box<[u8]>,
    /// List of explicit env files to load (e..g specified by --env-file args)
    pub(crate) files: Box<[Box<[u8]>]>,

    /// If true, disable loading of default .env files (from --no-env-file flag or bunfig)
    pub disable_default_env_files: bool,
}

impl Default for Env {
    fn default() -> Self {
        Env {
            behavior: api::DotEnvBehavior::disable,
            prefix: Box::default(),
            files: Box::default(),
            disable_default_env_files: false,
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct PathTemplate {
    pub data: Box<[u8]>,
    pub(crate) placeholder: Placeholder,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, strum::IntoStaticStr)]
pub enum PlaceholderField {
    Dir,
    Name,
    Ext,
    Hash,
    Target,
}

impl Placeholder {
    /// For an output that is referenced by URL, where a `\` in the name of its source would be `/`.
    pub(crate) fn replace_backslashes(&mut self) {
        for text in [&mut self.dir, &mut self.name, &mut self.ext] {
            if cfg!(not(windows))
                && let Cow::Owned(replaced) = strings::replace_char(text, b'\\', b'_')
            {
                *text = replaced.into();
            }
        }
    }
}

// Shared body for PathTemplate::needs / PathTemplateConst::needs (D064).
#[inline]
pub(crate) fn path_template_needs(data: &[u8], field: PlaceholderField) -> bool {
    let needle: &[u8] = match field {
        PlaceholderField::Dir => b"[dir]",
        PlaceholderField::Name => b"[name]",
        PlaceholderField::Ext => b"[ext]",
        PlaceholderField::Hash => return path_template_hash_len(data).is_some(),
        PlaceholderField::Target => b"[target]",
    };
    strings::contains(data, needle)
}

/// `[hash]` or `[hashN]`: the field and how many characters it prints.
fn placeholder_field(name: &[u8]) -> Option<(PlaceholderField, usize)> {
    if let Some(field) = PLACEHOLDER_MAP.get(name).copied() {
        return Some((field, bun_core::fmt::ContentHash::DEFAULT_LEN));
    }
    let digits = name.strip_prefix(b"hash")?;
    if digits.is_empty() || digits.len() > 2 || !digits.iter().all(u8::is_ascii_digit) {
        return None;
    }
    let len = digits
        .iter()
        .fold(0usize, |n, &d| n * 10 + (d - b'0') as usize);
    if len == 0 {
        return None;
    }
    Some((PlaceholderField::Hash, len))
}

/// The width of the first `[hash]`/`[hashN]` placeholder in `data`, if any.
pub(crate) fn path_template_hash_len(data: &[u8]) -> Option<usize> {
    let mut remain = data;
    while let Some(open) = strings::index_of(remain, b"[hash") {
        remain = &remain[open + 1..];
        let Some(close) = strings::index_of_char(remain, b']') else {
            break;
        };
        if let Some((PlaceholderField::Hash, len)) = placeholder_field(&remain[..close as usize]) {
            return Some(bun_core::fmt::ContentHash::new(0, len).len());
        }
    }
    None
}

/// `Some((index_of_open_bracket, &template[index..]))` when a `[` has no matching `]`.
pub fn find_unterminated_placeholder(template: &[u8]) -> Option<(usize, &[u8])> {
    let mut remain = template;
    while let Some(j) = strings::index_of_char(remain, b'[') {
        let j = j as usize;
        let open_at = template.len() - remain.len() + j;
        remain = &remain[j + 1..];
        let mut count: isize = 1;
        let mut close: Option<usize> = None;
        for (idx, c) in remain.iter().enumerate() {
            count += match *c {
                b'[' => 1,
                b']' => -1,
                _ => 0,
            };
            if count == 0 {
                close = Some(idx);
                break;
            }
        }
        let Some(end) = close else {
            return Some((open_at, &template[open_at..]));
        };
        remain = &remain[end + 1..];
    }
    None
}

// Shared body for PathTemplate::print / PathTemplateConst::print (D064).
// Writes raw path bytes via a byte-writer free fn (not `core::fmt::Display`).
fn path_template_print<W: bun_io::Write>(
    writer: &mut W,
    data: &[u8],
    dir: &[u8],
    name: &[u8],
    ext: &[u8],
    hash: Option<bun_core::fmt::ContentHash>,
    target: &[u8],
    sanitize_parent_dirs: bool,
) -> bun_io::Result<()> {
    let mut remain: &[u8] = data;
    while let Some(j) = strings::index_of_char(remain, b'[') {
        let j = j as usize;
        PathTemplate::write_replacing_slashes_on_windows(writer, &remain[0..j])?;
        remain = &remain[j + 1..];

        let mut count: isize = 1;
        let mut end_len: usize = remain.len();
        for (idx, c) in remain.iter().enumerate() {
            count += match *c {
                b'[' => 1,
                b']' => -1,
                _ => 0,
            };

            if count == 0 {
                end_len = idx;
                debug_assert!(end_len < remain.len());
                break;
            }
        }

        if count != 0 {
            // No matching `]`: emit `[` and fall through to write `remain` literally.
            writer.write_all(b"[")?;
            break;
        }

        let placeholder = &remain[0..end_len];

        let Some((field, hash_len)) = placeholder_field(placeholder) else {
            // Unknown placeholder: keep `[placeholder]` verbatim in the output.
            writer.write_all(b"[")?;
            PathTemplate::write_replacing_slashes_on_windows(writer, placeholder)?;
            writer.write_all(b"]")?;
            remain = &remain[end_len + 1..];
            continue;
        };

        match field {
            PlaceholderField::Dir => {
                if dir.is_empty() {
                    writer.write_all(b".")?;
                } else if sanitize_parent_dirs {
                    // Rewrite `..` segments so `[dir]` can't escape outdir for an
                    // out-of-root source. `--compile` skips this: bunfs entries keep
                    // `..` so runtime references to them resolve.
                    write_sanitized_parent_dirs(writer, dir)?;
                } else {
                    PathTemplate::write_replacing_slashes_on_windows(writer, dir)?;
                }
            }
            PlaceholderField::Name => {
                PathTemplate::write_replacing_slashes_on_windows(writer, name)?
            }
            PlaceholderField::Ext => PathTemplate::write_replacing_slashes_on_windows(writer, ext)?,
            PlaceholderField::Hash => {
                if let Some(hash) = hash {
                    writer.write_fmt(format_args!(
                        "{}",
                        bun_core::fmt::ContentHash::new(hash.value, hash_len.max(hash.len()))
                    ))?;
                }
            }
            PlaceholderField::Target => {
                PathTemplate::write_replacing_slashes_on_windows(writer, target)?
            }
        }
        remain = &remain[end_len + 1..];
    }

    PathTemplate::write_replacing_slashes_on_windows(writer, remain)
}

/// Rewrite every `..` path segment to `_.._` so the path cannot traverse above
/// its base directory on disk. Separators become native on Windows, matching
/// the rest of the path template output.
pub fn write_sanitized_parent_dirs<W: bun_io::Write>(
    writer: &mut W,
    dir: &[u8],
) -> bun_io::Result<()> {
    // The path from one drive or share to another is absolute. `D:\a` becomes `D_\a`.
    let (volume, mut rest) = dir.split_at(bun_paths::volume(dir).len());
    for byte in volume {
        let is_name = !matches!(byte, b'\\' | b'/' | b':' | b'?');
        writer.write_all(&[if is_name { *byte } else { b'_' }])?;
    }
    if bun_paths::root(dir).len() == dir.len() {
        return Ok(());
    }
    loop {
        let sep = rest.iter().position(|&b| bun_paths::is_sep(b));
        let seg = sep.map_or(rest, |i| &rest[..i]);
        PathTemplate::write_replacing_slashes_on_windows(
            writer,
            if seg == b".." { b"_.._" } else { seg },
        )?;
        let Some(i) = sep else { return Ok(()) };
        PathTemplate::write_replacing_slashes_on_windows(writer, b"/")?;
        rest = &rest[i + 1..];
    }
}

/// `\u{e9}#.js` is `_e9_23.js`. Node.js reads a path in a package as a URL, some tools only read ASCII names from a
/// tarball, and Windows has no names with the rest.
pub fn make_output_path_portable(path: &mut Vec<u8>) {
    let is_portable = |it: char| {
        it.is_ascii() && !matches!(it, '#' | '?' | '%' | '*' | '<' | '>' | ':' | '"' | '|')
    };
    let characters = bstr::ByteSlice::chars(&path[..]).map(|it| match is_portable(it) {
        true => vec![it as u8],
        false => format!("_{:x}", it as u32).into_bytes(),
    });
    *path = characters.flatten().collect();
}

/// `a.module.css` is `a-module.css`: the bundler of an application would rename the classes again.
pub fn rename_css_module(path: &mut [u8]) {
    if crate::bun_css::css_modules::is_module_path(path) {
        path[path.len() - b".module.css".len()] = b'-';
    }
}

#[cfg(test)]
#[test]
fn write_sanitized_parent_dirs_rewrites_every_dotdot_segment() {
    fn run(dir: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        write_sanitized_parent_dirs(&mut out, dir).unwrap();
        out
    }
    // Leading `..` (the `[dir]` placeholder shape).
    assert_eq!(run(b".."), b"_.._");
    assert_eq!(run(b"../../worker.js"), b"_.._/_.._/worker.js");
    // Non-leading `..` from a custom `--entry-naming` prefix before `[dir]`.
    assert_eq!(run(b"out/../../worker.js"), b"out/_.._/_.._/worker.js");
    // No traversal passes through; `..foo` is a filename, not a parent segment.
    assert_eq!(run(b"a/b/c.js"), b"a/b/c.js");
    assert_eq!(run(b"..foo/x.js"), b"..foo/x.js");
    // POSIX: `\` is an ordinary filename byte, not a separator.
    #[cfg(not(windows))]
    assert_eq!(run(br"weird\dir/x.js"), br"weird\dir/x.js");
}

#[cfg(test)]
#[test]
fn path_template_print_tolerates_malformed_brackets() {
    fn run(template: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        let hash = Some(bun_core::fmt::ContentHash::short(0));
        path_template_print(&mut out, template, b"D", b"N", b"E", hash, b"T", false).unwrap();
        out
    }
    // Unterminated known placeholder: used to slice one past the end.
    assert_eq!(run(b"[name"), b"[name");
    assert_eq!(run(b"[dir"), b"[dir");
    assert_eq!(run(b"[hash"), b"[hash");
    assert_eq!(run(b"[ext"), b"[ext");
    assert_eq!(run(b"[target"), b"[target");
    // A closed placeholder before the unterminated one is still substituted.
    assert_eq!(run(b"[name]-[ext"), b"N-[ext");
    // Unknown placeholders and stray brackets pass through untouched.
    assert_eq!(run(b"[foo]-[name].[ext]"), b"[foo]-N.E");
    assert_eq!(run(b"a[b"), b"a[b");
    assert_eq!(run(b"foo["), b"foo[");
    assert_eq!(run(b"["), b"[");
    assert_eq!(run(b"]"), b"]");
    assert_eq!(run(b""), b"");
    // No change to well-formed templates.
    assert_eq!(run(b"[dir]/[name].[ext]"), b"D/N.E");

    // The up-front validator agrees with the printer on what is unterminated.
    assert_eq!(
        find_unterminated_placeholder(b"[name"),
        Some((0, b"[name".as_slice()))
    );
    assert_eq!(
        find_unterminated_placeholder(b"foo["),
        Some((3, b"[".as_slice()))
    );
    assert_eq!(
        find_unterminated_placeholder(b"[name]-[ext"),
        Some((7, b"[ext".as_slice()))
    );
    assert_eq!(
        find_unterminated_placeholder(b"a[b.js"),
        Some((1, b"[b.js".as_slice()))
    );
    assert_eq!(find_unterminated_placeholder(b""), None);
    assert_eq!(find_unterminated_placeholder(b"]"), None);
    assert_eq!(find_unterminated_placeholder(b"[dir]/[name].[ext]"), None);
    assert_eq!(find_unterminated_placeholder(b"[foo]-[name].[ext]"), None);
}

impl PathTemplate {
    pub(crate) fn needs(&self, field: PlaceholderField) -> bool {
        path_template_needs(&self.data, field)
    }

    /// Makes `[dir]` lead to a real path, as `root_dir` is. On Windows the working directory keeps junctions and `subst` drives.
    pub(crate) fn resolve_dir(&mut self, root_dir: &[u8]) {
        use bun_paths::Path;
        if !cfg!(windows) || !self.needs(PlaceholderField::Dir) {
            return;
        }
        let dir = Path::resolve(&[root_dir, &self.placeholder.dir]);
        if !matches!(bun_paths::volume(&dir), [_, b':']) {
            return;
        }
        let mut buf = bun_paths::path_buffer_pool::get();
        for ancestor in bun_paths::ancestors(&dir) {
            if let Ok(real) = bun_sys::realpath(&Path::from(ancestor), &mut buf) {
                let real = Path::join(&[real, &dir[ancestor.len()..]]);
                self.placeholder.dir = Path::relative(root_dir, &real).as_bytes().into();
                return;
            }
        }
    }

    /// The width this template's `[hash]`/`[hashN]` asks for.
    pub(crate) fn hash_len(&self) -> usize {
        path_template_hash_len(&self.data).unwrap_or(bun_core::fmt::ContentHash::DEFAULT_LEN)
    }

    /// `hash` at the width this template prints its own hash: what `[hashN]`
    /// asks for, or wider if the linker widened it to keep names distinct.
    pub(crate) fn content_hash(&self, hash: u64) -> bun_core::fmt::ContentHash {
        bun_core::fmt::ContentHash::new(
            hash,
            self.placeholder
                .hash
                .map_or_else(|| self.hash_len(), |h| h.len()),
        )
    }

    #[inline]
    fn write_replacing_slashes_on_windows<W: bun_io::Write>(
        w: &mut W,
        slice: &[u8],
    ) -> bun_io::Result<()> {
        w.write_all(&bun_paths::to_native(slice))
    }

    pub const CHUNK: PathTemplateConst = PathTemplateConst {
        data: b"./chunk-[hash].[ext]",
        placeholder: PlaceholderConst {
            name: b"chunk",
            ext: b"js",
            dir: b"",
            hash: None,
            target: b"",
        },
    };

    pub(crate) const CHUNK_WITH_TARGET: PathTemplateConst = PathTemplateConst {
        data: b"[dir]/[target]/chunk-[hash].[ext]",
        placeholder: PlaceholderConst {
            name: b"chunk",
            ext: b"js",
            dir: b"",
            hash: None,
            target: b"",
        },
    };

    pub const FILE: PathTemplateConst = PathTemplateConst {
        data: b"[dir]/[name].[ext]",
        placeholder: PlaceholderConst::DEFAULT,
    };

    pub(crate) const FILE_WITH_TARGET: PathTemplateConst = PathTemplateConst {
        data: b"[dir]/[target]/[name].[ext]",
        placeholder: PlaceholderConst::DEFAULT,
    };

    pub const ASSET: PathTemplateConst = PathTemplateConst {
        data: b"./[name]-[hash].[ext]",
        placeholder: PlaceholderConst::DEFAULT,
    };

    pub(crate) const ASSET_WITH_TARGET: PathTemplateConst = PathTemplateConst {
        data: b"[dir]/[target]/[name]-[hash].[ext]",
        placeholder: PlaceholderConst::DEFAULT,
    };

    pub(crate) fn print<W: bun_io::Write>(
        &self,
        writer: &mut W,
        sanitize_parent_dirs: bool,
    ) -> bun_io::Result<()> {
        path_template_print(
            writer,
            &self.data,
            &self.placeholder.dir,
            &self.placeholder.name,
            &self.placeholder.ext,
            self.placeholder.hash,
            &self.placeholder.target,
            sanitize_parent_dirs,
        )
    }

    /// Max output path length. A `PathBuffer` also needs room for a `.map` or `.jsc` suffix and the NUL.
    pub(crate) const MAX_OUTPUT_PATH_LEN: usize = bun_paths::MAX_PATH_BYTES - 1 - ".map".len();

    /// Logs an error and returns `false` when `output_path` exceeds `MAX_OUTPUT_PATH_LEN`.
    pub(crate) fn check_output_path(
        &self,
        log: &mut bun_ast::Log,
        input: &[u8],
        output_path: &[u8],
    ) -> bool {
        if output_path.len() <= Self::MAX_OUTPUT_PATH_LEN {
            return true;
        }
        log.add_range_error_fmt_with_note(
            None,
            bun_ast::Range::NONE,
            format_args!(
                "Output path for {} is too long ({} bytes, the limit on this platform is {})",
                bun_core::fmt::quote(input),
                output_path.len(),
                Self::MAX_OUTPUT_PATH_LEN,
            ),
            format_args!("naming template is {}", bun_core::fmt::quote(&self.data)),
            bun_ast::Range::NONE,
        );
        false
    }
}

#[derive(Debug, Clone, Default)]
pub struct Placeholder {
    pub(crate) dir: Box<[u8]>,
    pub(crate) name: Box<[u8]>,
    pub(crate) ext: Box<[u8]>,
    pub(crate) hash: Option<bun_core::fmt::ContentHash>,
    pub(crate) target: Box<[u8]>,
}

// hoisted from `impl Placeholder` — Rust forbids `static` in inherent impls.
bun_core::comptime_string_map! {
    pub static PLACEHOLDER_MAP: PlaceholderField = {
        b"dir" => PlaceholderField::Dir,
        b"name" => PlaceholderField::Name,
        b"ext" => PlaceholderField::Ext,
        b"hash" => PlaceholderField::Hash,
        b"target" => PlaceholderField::Target,
    };
}

// PathTemplateConst is a const-friendly mirror of PathTemplate; convert to PathTemplate at use sites.
#[derive(Debug, Clone, Copy)]
pub struct PathTemplateConst {
    pub(crate) data: &'static [u8],
    pub(crate) placeholder: PlaceholderConst,
}

#[derive(Debug, Clone, Copy)]
pub struct PlaceholderConst {
    pub(crate) dir: &'static [u8],
    pub(crate) name: &'static [u8],
    pub(crate) ext: &'static [u8],
    pub(crate) hash: Option<bun_core::fmt::ContentHash>,
    pub(crate) target: &'static [u8],
}

impl PlaceholderConst {
    pub(crate) const DEFAULT: PlaceholderConst = PlaceholderConst {
        dir: b"",
        name: b"",
        ext: b"",
        hash: None,
        target: b"",
    };
}

impl PathTemplateConst {
    /// Byte-writer form mirroring [`PathTemplate::print`].
    /// Kept as an inherent method so callers writing
    /// to `Vec<u8>` via `write!(.., "{}", template)` resolve through the
    /// blanket [`core::fmt::Display`] impl below.
    pub(crate) fn print<W: bun_io::Write>(
        &self,
        writer: &mut W,
        sanitize_parent_dirs: bool,
    ) -> bun_io::Result<()> {
        path_template_print(
            writer,
            self.data,
            self.placeholder.dir,
            self.placeholder.name,
            self.placeholder.ext,
            self.placeholder.hash,
            self.placeholder.target,
            sanitize_parent_dirs,
        )
    }
}

impl core::fmt::Display for PathTemplateConst {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        let mut buf = Vec::<u8>::new();
        self.print(&mut buf, true).map_err(|_| core::fmt::Error)?;
        write!(f, "{}", bstr::BStr::new(&buf))
    }
}

impl core::fmt::Display for PathTemplate {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        let mut buf = Vec::<u8>::new();
        self.print(&mut buf, true).map_err(|_| core::fmt::Error)?;
        write!(f, "{}", bstr::BStr::new(&buf))
    }
}

impl From<PathTemplateConst> for PathTemplate {
    fn from(c: PathTemplateConst) -> Self {
        PathTemplate {
            data: Box::from(c.data),
            placeholder: Placeholder {
                dir: Box::from(c.placeholder.dir),
                name: Box::from(c.placeholder.name),
                ext: Box::from(c.placeholder.ext),
                hash: c.placeholder.hash,
                target: Box::from(c.placeholder.target),
            },
        }
    }
}

/// `--min-chunk-size` when none was given: off for now. In a browser every
/// chunk is a request and what an entry point can gain is bounded (see
/// `merge_small_chunks`), so `Target::Browser` is meant to default to 16 KiB
/// once the pass has shipped opt-in for a release or two.
pub fn default_min_chunk_size(target: Target) -> u64 {
    let _ = target;
    0
}
