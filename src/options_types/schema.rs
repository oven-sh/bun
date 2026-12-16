//! Option/config structs shared by the CLI, bunfig, bundler and runtime
//! (`TransformOptions`, `BunInstall`, …).

pub mod api {
    /// Canonical definition lives in bun_dotenv (lower tier).
    pub use bun_dotenv::DotEnvBehavior;

    #[repr(u32)]
    #[derive(Copy, Clone, Eq, PartialEq, Debug, Default)]
    pub enum MessageLevel {
        #[default]
        _none = 0,
        Err = 1,
        Warn = 2,
        Note = 3,
        Info = 4,
        Debug = 5,
    }

    #[repr(u8)]
    #[derive(Copy, Clone, Eq, PartialEq, Debug, Default)]
    pub enum UnhandledRejections {
        Strict = 0,
        Throw = 1,
        Warn = 2,
        None = 3,
        WarnWithErrorCode = 4,
        #[default]
        Bun = 5,
    }

    bun_core::comptime_string_map! {
        #[doc(hidden)]
        pub static UNHANDLED_REJECTIONS_MAP: UnhandledRejections = {
            b"strict" => UnhandledRejections::Strict,
            b"throw" => UnhandledRejections::Throw,
            b"warn" => UnhandledRejections::Warn,
            b"none" => UnhandledRejections::None,
            b"warn-with-error-code" => UnhandledRejections::WarnWithErrorCode,
        };
    }

    impl UnhandledRejections {
        /// `UnhandledRejections.map` — `bun.ComptimeStringMap`.
        /// Note: deliberately omits `"bun"` (it's the implicit default).
        pub const MAP: __ComptimeStringMap_UNHANDLED_REJECTIONS_MAP =
            __ComptimeStringMap_UNHANDLED_REJECTIONS_MAP(());
    }

    /// The CLI/bunfig-populated option bag that `BundleOptions::from_api`
    /// projects into bundler options.
    ///
    /// `Default` is all-zero: every Option `None`, every slice empty, every
    /// scalar `0`/`false`.
    ///
    /// LIFECYCLE: `BundleOptions::from_api` parks this in an `Arc` whose final ref
    /// lives on the process-lifetime `Transpiler` (LSan-rooted in build_command.rs).
    #[derive(Clone, Debug, Default)]
    pub struct TransformOptions {
        /// What bunfig.toml, or the `jsx` option of `Bun.build()`, states about JSX.
        pub jsx: Option<Jsx>,
        /// What the `--jsx-*` flags state. They go before `jsx`.
        pub jsx_flags: Option<Jsx>,
        /// `--jsx-side-effects`, which must not set `jsx`: that takes the place of the root tsconfig.json.
        pub jsx_side_effects: bool,
        /// tsconfig_override
        pub tsconfig_override: Option<Box<[u8]>>,
        /// The text of a tsconfig.json, in place of `tsconfig_override`.
        pub tsconfig_raw: Option<Box<[u8]>>,
        /// origin
        pub origin: Option<Box<[u8]>>,
        /// absolute_working_dir
        pub absolute_working_dir: Option<Box<[u8]>>,
        /// define
        pub define: Option<StringMap>,
        /// drop
        pub drop: Vec<Box<[u8]>>,
        /// feature_flags — DCE via `import { feature } from "bun:bundle"`
        pub feature_flags: Vec<Box<[u8]>>,
        /// preserve_symlinks
        pub preserve_symlinks: Option<bool>,
        /// entry_points
        pub entry_points: Vec<Box<[u8]>>,
        /// output_dir
        pub output_dir: Option<Box<[u8]>>,
        /// external
        pub external: Vec<Box<[u8]>>,
        /// loaders
        pub loaders: Option<LoaderMap>,
        /// main_fields
        pub main_fields: Vec<Box<[u8]>>,
        /// target
        pub target: Option<Target>,
        /// env_files
        pub env_files: Vec<Box<[u8]>>,
        /// disable_default_env_files
        pub disable_default_env_files: bool,
        /// extension_order
        pub extension_order: Vec<Box<[u8]>>,
        /// port
        pub port: Option<u16>,
        /// logLevel
        pub log_level: Option<MessageLevel>,
        /// source_map
        pub source_map: Option<SourceMapMode>,
        /// conditions
        pub conditions: Vec<Box<[u8]>>,
        /// packages
        pub packages: Option<PackagesMode>,
        /// ignore_dce_annotations
        pub ignore_dce_annotations: bool,

        /// e.g. `[serve.static] plugins = ["tailwindcss"]`
        pub serve_plugins: Option<Vec<Box<[u8]>>>,
        pub serve_minify_syntax: Option<bool>,
        pub serve_minify_whitespace: Option<bool>,
        pub serve_minify_identifiers: Option<bool>,
        pub serve_env_behavior: DotEnvBehavior,
        pub serve_env_prefix: Option<Box<[u8]>>,
        pub serve_splitting: bool,
        pub serve_public_path: Option<Box<[u8]>>,
        pub serve_hmr: Option<bool>,
        pub serve_define: Option<StringMap>,
        pub serve_sourcemap: Option<SourceMapMode>,

        /// from `--no-addons`. `None` == `true`.
        pub allow_addons: Option<bool>,
        /// from `--no-ffi-cc`. `None` == `true`.
        pub allow_ffi_cc: Option<bool>,
        /// from `--unhandled-rejections`; default is `Bun`.
        pub unhandled_rejections: Option<UnhandledRejections>,
        /// from `--console-depth` or `console.depth` in bunfig.toml.
        pub console_depth: Option<u16>,
        /// from `--silent` or `run.silent` in bunfig.toml.
        pub silent: bool,

        pub bunfig_path: Box<[u8]>,
    }

    // ─── BunInstall + supporting types ───────────────────────────────────────

    /// `Default` is empty slices.
    #[derive(Clone, Debug, Default)]
    pub struct NpmRegistry {
        /// url
        pub url: Box<[u8]>,
        /// username
        pub username: Box<[u8]>,
        /// password
        pub password: Box<[u8]>,
        /// token
        pub token: Box<[u8]>,
        /// `.npmrc`'s `_auth`, sent verbatim as npm sends it. `bunfig.toml` has no key for it.
        pub auth: Box<[u8]>,
        /// By a `registry=` line: a credential inside that URL yields to any `.npmrc` line for it.
        pub declared_in_npmrc: bool,
    }

    impl NpmRegistry {
        /// Credentials in a URL are percent-encoded (RFC 3986 section 3.2.1); config keys are not.
        pub fn from_url(str: &[u8]) -> NpmRegistry {
            use bun_url::PercentEncoding;

            let url = bun_url::URL::parse(str);
            let mut registry = NpmRegistry::default();

            if !url.username.is_empty() && !url.password.is_empty() {
                registry.username = PercentEncoding::decode_lenient_alloc(url.username);
                registry.password = PercentEncoding::decode_lenient_alloc(url.password);
            } else if !url.username.is_empty() {
                let username = PercentEncoding::decode_lenient_alloc(url.username);
                if bun_core::strings::contains_any(&username, b"\r\n\0") {
                    // What `Scope::from_api` refuses, left where it looks.
                    registry.username = username;
                } else {
                    // `http://user@host/` is `user` with an empty password, as in npm; a `username` key on its own sends nothing.
                    let user = [&*username, b":"].concat();
                    let mut auth = vec![0u8; bun_core::base64::encode_len(&user)];
                    let len = bun_core::base64::encode(&mut auth, &user);
                    auth.truncate(len);
                    registry.auth = auth.into_boxed_slice();
                }
            } else if !url.password.is_empty() {
                // `http://:token@host/`
                registry.token = PercentEncoding::decode_lenient_alloc(url.password);
            } else {
                // Do not include a trailing slash. There might be parameters at the end.
                registry.url = Box::from(url.href);
                return registry;
            }

            registry.url = Self::href_without_auth(&url);
            registry
        }

        /// Without the `http://` that `URL::href_without_auth` invents: cleartext credentials.
        pub fn href_without_auth(url: &bun_url::URL) -> Box<[u8]> {
            let href = url.href_without_auth();
            if !url.protocol.is_empty() {
                return href;
            }
            href[url.display_protocol().len() + b"://".len()..].into()
        }

        pub fn has_credentials(&self) -> bool {
            !self.token.is_empty()
                || !self.auth.is_empty()
                || !self.username.is_empty()
                || !self.password.is_empty()
        }
    }

    /// Per-scope npm registry overrides, keyed by scope name.
    #[derive(Default)]
    pub struct NpmRegistryMap {
        pub scopes: bun_collections::StringArrayHashMap<NpmRegistry>,
    }

    /// The credential of one `.npmrc` key, to match against URLs learned after config loading.
    #[derive(Clone, Debug, Default)]
    pub struct NpmUrlAuth {
        /// npm's config key as written between `//` and `:<opt>=`, e.g. `host/path/`.
        pub key: Box<[u8]>,
        /// Only `token`, `auth`, `username` and `password` are set; `url` stays empty.
        pub credentials: NpmRegistry,
    }

    /// Value of `BunInstall.ca`; hoisted to a named type so callers can
    /// construct it.
    #[derive(Clone, Debug)]
    pub enum Ca {
        Str(Box<[u8]>),
        List(Box<[Box<[u8]>]>),
    }

    /// `NodeLinker` / `PnpmMatcher` are canonical in `bun_install_types`
    /// (lower crate). Re-export so `BunInstall.node_linker` /
    /// `BunInstall.hoist_pattern` and `bun_ini`'s callers all name the
    /// same type.
    pub use bun_install_types::NodeLinker::{NodeLinker, PnpmMatcher};

    /// Full field set.
    /// `Default` is every field `None`/empty.
    ///
    /// No `Debug`/`Clone` derive: `NpmRegistryMap` wraps `StringArrayHashMap`
    /// which currently provides neither.
    #[derive(Default)]
    pub struct BunInstall {
        /// default_registry
        pub default_registry: Option<NpmRegistry>,
        /// scoped
        pub scoped: Option<NpmRegistryMap>,
        /// One entry per `.npmrc` key that carries a complete credential, after every file was collapsed into one map.
        pub url_auth: Vec<NpmUrlAuth>,
        /// lockfile_path
        pub lockfile_path: Option<Box<[u8]>>,
        /// save_lockfile_path
        pub save_lockfile_path: Option<Box<[u8]>>,
        /// cache_directory
        pub cache_directory: Option<Box<[u8]>>,
        /// dry_run
        pub dry_run: Option<bool>,
        /// save_dev
        pub save_dev: Option<bool>,
        /// save_optional
        pub save_optional: Option<bool>,
        /// save_peer
        pub save_peer: Option<bool>,
        /// save_lockfile
        pub save_lockfile: Option<bool>,
        /// production
        pub production: Option<bool>,
        /// save_yarn_lockfile
        pub save_yarn_lockfile: Option<bool>,
        /// disable_cache
        pub disable_cache: Option<bool>,
        /// disable_manifest_cache
        pub disable_manifest_cache: Option<bool>,
        /// global_dir
        pub global_dir: Option<Box<[u8]>>,
        /// global_bin_dir
        pub global_bin_dir: Option<Box<[u8]>>,
        /// frozen_lockfile
        pub frozen_lockfile: Option<bool>,
        /// exact
        pub exact: Option<bool>,
        /// concurrent_scripts
        pub concurrent_scripts: Option<u32>,

        pub cafile: Option<Box<[u8]>>,
        pub save_text_lockfile: Option<bool>,
        pub ca: Option<Ca>,
        pub ignore_scripts: Option<bool>,
        pub provenance: Option<bool>,
        pub link_workspace_packages: Option<bool>,
        pub node_linker: Option<NodeLinker>,
        pub global_store: Option<bool>,
        pub security_scanner: Option<Box<[u8]>>,
        pub minimum_release_age_ms: Option<f64>,
        pub minimum_release_age_excludes: Option<Vec<Box<[u8]>>>,
        pub public_hoist_pattern: Option<PnpmMatcher>,
        pub hoist_pattern: Option<PnpmMatcher>,
        pub hoist: Option<bool>,
        /// `offline = true`: `bun install` never touches the network.
        pub offline: Option<bool>,
    }

    impl BunInstall {
        /// Resolves `path` against `dir`, the directory of the config file that sets it or the
        /// directory it was typed in. As in npm, `~` and `~/<rest>` expand to the home directory.
        pub fn resolve_path(dir: &[u8], path: &[u8]) -> Box<[u8]> {
            use bun_paths::portable;

            let home = bun_core::env_var::HOME.get_not_empty();
            if let ([b'~', rest @ ..], Some(home)) = (path, home)
                && rest.first().is_none_or(|&c| portable::is_sep(c))
            {
                return [home, &portable::from_portable_rooted(rest)]
                    .concat()
                    .into();
            }
            // An empty path means the option is unset, so it must stay empty.
            if path.is_empty() || bun_paths::is_absolute(path) || !bun_paths::is_absolute(dir) {
                return path.into();
            }
            let mut resolved = bun_paths::Path::resolve(&[dir, path]);
            // As an import, `./scanner/` is the directory and `./scanner` can be `scanner.ts`.
            resolved.copy_trailing_sep_from(path);
            // A path that is too long could not be opened anyway, so keep `path`.
            if resolved.len() > bun_paths::MAX_PATH_BYTES {
                return path.into();
            }
            resolved.as_bytes().into()
        }
    }

    #[repr(u8)]
    #[derive(Copy, Clone, Eq, PartialEq, Debug, Default)]
    pub enum SourceMapMode {
        #[default]
        None,
        Inline,
        External,
        Linked,
    }

    #[repr(u8)]
    #[derive(Copy, Clone, Eq, PartialEq, Debug, Default)]
    pub enum Target {
        #[default]
        _none = 0,
        browser = 1,
        node = 2,
        bun = 3,
        bun_macro = 4,
    }

    impl Target {
        // PascalCase aliases — `runtime/cli/Arguments.rs` writes
        // `api::Target::Bun` while the enum body keeps the snake_case tags
        // that `bundle_enums.rs` matches on.
        pub const Browser: Self = Self::browser;
        pub const Node: Self = Self::node;
        pub const Bun: Self = Self::bun;
        pub const BunMacro: Self = Self::bun_macro;
    }

    #[repr(u8)]
    #[derive(Copy, Clone, Eq, PartialEq, Debug, Default)]
    pub enum Loader {
        #[default]
        _none = 254,
        jsx = 1,
        js = 2,
        ts = 3,
        tsx = 4,
        css = 5,
        file = 6,
        json = 7,
        jsonc = 8,
        toml = 9,
        wasm = 10,
        napi = 11,
        base64 = 12,
        dataurl = 13,
        text = 14,
        bunsh = 15,
        sqlite = 16,
        sqlite_embedded = 17,
        html = 18,
        yaml = 19,
        json5 = 20,
        md = 21,
        xml = 22,
        binary = 23,
        empty = 24,
        copy = 25,
        local_css = 26,
        global_css = 27,
    }

    impl Loader {
        /// Converts a raw discriminant to the schema `Loader`.
        /// Unknown discriminants fall back to `_none`, matching how
        /// `BundleEnums::Loader::from_api` already guards the open tail.
        #[inline]
        pub const fn from_raw(n: u8) -> Loader {
            match n {
                1 => Loader::jsx,
                2 => Loader::js,
                3 => Loader::ts,
                4 => Loader::tsx,
                5 => Loader::css,
                6 => Loader::file,
                7 => Loader::json,
                8 => Loader::jsonc,
                9 => Loader::toml,
                10 => Loader::wasm,
                11 => Loader::napi,
                12 => Loader::base64,
                13 => Loader::dataurl,
                14 => Loader::text,
                15 => Loader::bunsh,
                16 => Loader::sqlite,
                17 => Loader::sqlite_embedded,
                18 => Loader::html,
                19 => Loader::yaml,
                20 => Loader::json5,
                21 => Loader::md,
                22 => Loader::xml,
                23 => Loader::binary,
                24 => Loader::empty,
                25 => Loader::copy,
                26 => Loader::local_css,
                27 => Loader::global_css,
                _ => Loader::_none,
            }
        }
    }

    #[repr(u8)]
    #[derive(Copy, Clone, Eq, PartialEq, Debug, Default)]
    pub enum JsxRuntime {
        #[default]
        _none = 0,
        Automatic = 1,
        Classic = 2,
    }

    /// What a source states about JSX: an empty name and `JsxRuntime::_none` are not stated.
    #[derive(Clone, Debug, Default)]
    pub struct Jsx {
        pub factory: Box<[u8]>,
        pub runtime: JsxRuntime,
        pub fragment: Box<[u8]>,
        /// `None`: whoever built this did not say development or production.
        pub development: Option<bool>,
        /// `development` is what a `--jsx-*` flag stands for, and nobody stated it.
        pub development_is_implied: bool,
        pub import_source: Box<[u8]>,
        pub side_effects: bool,
    }

    impl Jsx {
        fn lay_over(&self, mut below: Jsx) -> Jsx {
            for (name, below) in [
                (&self.factory, &mut below.factory),
                (&self.fragment, &mut below.fragment),
                (&self.import_source, &mut below.import_source),
            ] {
                if !name.is_empty() {
                    below.clone_from(name);
                }
            }
            if self.runtime != JsxRuntime::_none {
                below.runtime = self.runtime;
            }
            if self.development.is_some() {
                below.development_is_implied =
                    self.development_is_implied && below.development != self.development;
                below.development = self.development;
            }
            below.side_effects = self.side_effects;
            below
        }
    }

    impl TransformOptions {
        /// `jsx_flags` over `jsx`. `None`: nothing but tsconfig.json has a say.
        pub fn user_jsx(&self) -> Option<Jsx> {
            match &self.jsx_flags {
                Some(flags) => Some(flags.lay_over(self.jsx.clone().unwrap_or_default())),
                None => self.jsx.clone(),
            }
        }

        pub fn has_user_jsx(&self) -> bool {
            self.jsx.is_some() || self.jsx_flags.is_some()
        }

        /// `development` of `user_jsx`
        pub fn user_jsx_mode(&self) -> UserJsxMode {
            let of = |jsx: &Option<Jsx>| jsx.as_ref()?.development;
            match of(&self.jsx_flags).or_else(|| of(&self.jsx)) {
                None => UserJsxMode::Unstated,
                Some(true) => UserJsxMode::Development,
                Some(false) => UserJsxMode::Production,
            }
        }
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    pub enum UserJsxMode {
        Unstated,
        Development,
        Production,
    }

    /// Parallel-array string→string map as transmitted on the wire.
    #[derive(Clone, Debug, Default)]
    pub struct StringMap {
        pub keys: Vec<Box<[u8]>>,
        pub values: Vec<Box<[u8]>>,
    }

    impl StringMap {
        pub const EMPTY: StringMap = StringMap {
            keys: Vec::new(),
            values: Vec::new(),
        };
    }

    /// Parallel-array map from file extension to [`Loader`].
    #[derive(Clone, Debug, Default)]
    pub struct LoaderMap {
        pub extensions: Vec<Box<[u8]>>,
        pub loaders: Vec<Loader>,
    }

    #[repr(u8)]
    #[derive(Copy, Clone, Eq, PartialEq, Debug, Default)]
    pub enum PackagesMode {
        #[default]
        Bundle = 0,
        External = 1,
    }
}
