//! `Loader` + `SideEffects`.
//!
//! Data-only enum + pure predicates. `to_api()` / `from_api()` / `API_NAMES`
//! live in `bun_options_types::LoaderExt` (would back-edge into the schema
//! crate). `to_mime_type` / `from_mime_type` live in `bun_http_types` (would
//! back-edge into `bun_http::MimeType`).

use enum_map::Enum;

/// The max integer value in this enum can only be appended to.
/// It has dependencies in several places:
/// - bun-native-bundler-plugin-api/bundler_plugin.h
/// - src/jsc/bindings/headers-handwritten.h
#[repr(u8)]
#[derive(
    Copy,
    Clone,
    Default,
    Eq,
    PartialEq,
    Debug,
    Hash,
    Enum,
    strum::IntoStaticStr,
    strum::VariantNames,
)]
// The lower_snake names are exposed to JS (HTMLImportManifest
// `"loader":`, BuildArtifact.loader) so the strum serialization must match exactly.
#[strum(serialize_all = "snake_case")]
pub enum Loader {
    Jsx = 0,
    Js = 1,
    Ts = 2,
    Tsx = 3,
    Css = 4,
    #[default]
    File = 5,
    Json = 6,
    Jsonc = 7,
    Toml = 8,
    Wasm = 9,
    Napi = 10,
    Base64 = 11,
    Dataurl = 12,
    Text = 13,
    Bunsh = 14,
    Sqlite = 15,
    SqliteEmbedded = 16,
    Html = 17,
    Yaml = 18,
    Json5 = 19,
    Md = 20,
    Xml = 21,
    Binary = 22,
    Empty = 23,
    Copy = 24,
    #[strum(serialize = "local-css")]
    LocalCss = 25,
    #[strum(serialize = "global-css")]
    GlobalCss = 26,
}

// Crosses FFI as `uint8_t default_loader` / `uint8_t loader` in
// `OnBeforeParseArguments` / `OnBeforeParseResult` (`bundler_plugin.h`); lock
// the discriminant width and the values native plugins observe. NB: the C
// header's `BUN_LOADER_TOML = 7` etc. predate `Jsonc`'s insertion at 7 and are
// known-stale — this enum is the source of truth.
bun_core::assert_ffi_discr!(
    Loader, u8;
    Jsx = 0, Js = 1, Ts = 2, Tsx = 3, Css = 4, File = 5, Json = 6,
    Jsonc = 7, Toml = 8, Wasm = 9, Napi = 10, Base64 = 11, Dataurl = 12,
    Text = 13, Bunsh = 14, Sqlite = 15, SqliteEmbedded = 16, Html = 17,
    Yaml = 18, Json5 = 19, Md = 20, Xml = 21, Binary = 22, Empty = 23, Copy = 24,
    LocalCss = 25, GlobalCss = 26,
);

/// The length of the longest of `extensions`.
pub fn longest_length<E: AsRef<[u8]>>(extensions: &[E]) -> usize {
    (extensions.iter().map(|it| it.as_ref().len()).max()).unwrap_or(0)
}

// E0658: inherent assoc types are nightly-only; lifted to module scope.
pub type LoaderHashTable = bun_collections::StringArrayHashMap<Loader>;

bun_core::comptime_string_map! {
    pub static LOADER_NAMES: Loader = {
        b"js" => Loader::Js,
        b"mjs" => Loader::Js,
        b"cjs" => Loader::Js,
        b"cts" => Loader::Ts,
        b"mts" => Loader::Ts,
        b"jsx" => Loader::Jsx,
        b"ts" => Loader::Ts,
        b"tsx" => Loader::Tsx,
        b"css" => Loader::Css,
        b"local-css" => Loader::LocalCss,
        b"global-css" => Loader::GlobalCss,
        b"file" => Loader::File,
        b"json" => Loader::Json,
        b"jsonc" => Loader::Jsonc,
        b"toml" => Loader::Toml,
        b"yaml" => Loader::Yaml,
        b"json5" => Loader::Json5,
        b"xml" => Loader::Xml,
        b"wasm" => Loader::Wasm,
        b"napi" => Loader::Napi,
        b"node" => Loader::Napi,
        b"dataurl" => Loader::Dataurl,
        b"base64" => Loader::Base64,
        b"txt" => Loader::Text,
        b"text" => Loader::Text,
        b"sh" => Loader::Bunsh,
        b"sqlite" => Loader::Sqlite,
        b"sqlite_embedded" => Loader::SqliteEmbedded,
        b"html" => Loader::Html,
        b"md" => Loader::Md,
        b"markdown" => Loader::Md,
    };
}

impl Loader {
    #[inline]
    pub fn is_css(self) -> bool {
        matches!(self, Loader::Css | Loader::LocalCss | Loader::GlobalCss)
    }

    #[inline]
    pub fn is_js_like(self) -> bool {
        matches!(self, Loader::Jsx | Loader::Js | Loader::Ts | Loader::Tsx)
    }

    pub fn should_copy_for_bundling(self) -> bool {
        matches!(
            self,
            Loader::File
                | Loader::Copy
                | Loader::Napi
                | Loader::Sqlite
                | Loader::SqliteEmbedded
                // TODO: loader for reading bytes and creating module or instance
                | Loader::Wasm
        )
    }

    pub fn handles_empty_file(self) -> bool {
        matches!(
            self,
            Loader::Wasm
                | Loader::File
                | Loader::Text
                | Loader::Base64
                | Loader::Dataurl
                | Loader::Binary
                | Loader::Empty
                | Loader::Copy
        )
    }

    /// A byte order mark is part of the contents.
    pub fn reads_raw_bytes(self) -> bool {
        self.should_copy_for_bundling()
            || matches!(self, Loader::Base64 | Loader::Dataurl | Loader::Binary)
    }

    // `to_mime_type` / `from_mime_type` stay in bun_http_types as extension
    // methods (would back-edge into bun_http::MimeType).

    pub fn can_have_source_map(self) -> bool {
        matches!(self, Loader::Jsx | Loader::Js | Loader::Ts | Loader::Tsx)
    }

    pub fn can_be_run_by_bun(self) -> bool {
        matches!(
            self,
            Loader::Jsx | Loader::Js | Loader::Ts | Loader::Tsx | Loader::Wasm | Loader::Bunsh
        )
    }

    #[inline]
    pub fn stdin_name(self) -> &'static str {
        match self {
            Loader::Jsx => "input.jsx",
            Loader::Js => "input.js",
            Loader::Ts => "input.ts",
            Loader::Tsx => "input.tsx",
            Loader::Css | Loader::LocalCss | Loader::GlobalCss => "input.css",
            Loader::File => "input",
            Loader::Json => "input.json",
            Loader::Toml => "input.toml",
            Loader::Yaml => "input.yaml",
            Loader::Json5 => "input.json5",
            Loader::Xml => "input.xml",
            Loader::Wasm => "input.wasm",
            Loader::Napi => "input.node",
            Loader::Text => "input.txt",
            Loader::Bunsh => "input.sh",
            Loader::Html => "input.html",
            Loader::Md => "input.md",
            _ => "",
        }
    }

    // `from_js` lives in bundler_jsc as an extension trait.

    pub(crate) const NAMES: &'static __ComptimeStringMap_LOADER_NAMES = &LOADER_NAMES;

    /// Also gives a file whose extension is the name of a loader that loader.
    pub fn from_string(slice_: &[u8]) -> Option<Loader> {
        let slice = match slice_ {
            [b'.', rest @ ..] => rest,
            _ => slice_,
        };
        Self::NAMES.get(slice).copied().or_else(|| {
            // Exact match missed; retry case-insensitively (keys are lowercase).
            Self::NAMES.get_ascii_case_insensitive(slice).copied()
        })
    }

    /// The loader of the longest extension that has one: for "a.module.css", ".module.css" and then ".css".
    pub fn from_file_name(file_name: &[u8], loaders: &LoaderHashTable) -> Option<Loader> {
        Self::from_file_extension(
            file_name,
            || longest_length(loaders.keys()),
            |extension| loaders.get(extension).copied(),
        )
    }

    /// [`Self::from_file_name`] for another kind of table. `longest_extension` is the length that none of its extensions exceeds.
    pub fn from_file_extension(
        file_name: &[u8],
        longest_extension: impl FnOnce() -> usize,
        extension_to_loader: impl Fn(&[u8]) -> Option<Loader>,
    ) -> Option<Loader> {
        let Some(first_dot) = bun_core::strings::index_of_char_usize(file_name, b'.') else {
            return extension_to_loader(b"");
        };
        if let Some(loader) = extension_to_loader(&file_name[first_dot..]) {
            return Some(loader);
        }
        let mut rest = &file_name[first_dot + 1..];
        if bun_core::strings::contains_char(rest, b'.') {
            rest = &rest[rest.len().saturating_sub(longest_extension())..];
        }
        while let Some(dot) = bun_core::strings::index_of_char_usize(rest, b'.') {
            if let Some(loader) = extension_to_loader(&rest[dot..]) {
                return Some(loader);
            }
            rest = &rest[dot + 1..];
        }
        None
    }

    /// The value of `--loader`, or of `[loader]` in bunfig.toml.
    pub fn from_option(name: &[u8]) -> Option<Loader> {
        match name {
            b"binary" => Some(Loader::Binary),
            b"empty" => Some(Loader::Empty),
            b"copy" => Some(Loader::Copy),
            _ => Self::from_string(name),
        }
    }

    pub fn from_type_attribute(value: &[u8]) -> Option<Loader> {
        match value {
            b"bytes" => Some(Loader::Binary),
            _ => Self::from_string(value),
        }
    }

    pub fn is_implied_by_extension(self, extension: &[u8]) -> bool {
        let default = match extension {
            b".yml" => Loader::Yaml,
            [b'.', name @ ..] if name.iter().all(u8::is_ascii_alphanumeric) => {
                Self::from_string(name).unwrap_or(Loader::File)
            }
            _ => return false,
        };
        self.is_implied_by(default)
    }

    /// Whether `bun run` reads a file whose loader is `own` this way anyway. All kinds of code count as one.
    pub fn is_implied_by(self, own: Loader) -> bool {
        use Loader::{Bunsh, File, Wasm};
        match (self, own) {
            (File, Bunsh | Wasm) => true,
            _ => self == own || (self.is_javascript_like() && own.is_javascript_like()),
        }
    }

    pub fn is_data(self) -> bool {
        use Loader::{Json, Json5, Jsonc, Toml, Xml, Yaml};
        matches!(self, Json | Json5 | Jsonc | Toml | Xml | Yaml)
    }

    /// The default loader of what `specifier` names. `None`: only the resolver can tell.
    #[optimize(size)]
    pub fn of_specifier(specifier: &[u8]) -> Option<Loader> {
        let name = bun_paths::basename(specifier);
        if name == b"bun.lock" || name.starts_with(b"tsconfig.") || name.starts_with(b"jsconfig.") {
            return Some(Loader::Jsonc);
        }
        match &name[bun_core::strings::last_index_of_char(name, b'.')? + 1..] {
            b"yml" => Some(Loader::Yaml),
            ext if !ext.iter().all(u8::is_ascii_alphanumeric) => None,
            ext => Some(Self::from_string(ext).unwrap_or(Loader::File)),
        }
    }

    /// `export ... from` leaves a file that is parsed anyway to its own loader, which may allow comments.
    pub fn is_ignored_by_re_export_of(self, specifier: &[u8]) -> bool {
        self == Loader::Json
            && Self::of_specifier(specifier).is_none_or(|it| match it {
                // The end of "pkg/conf.base" or "./a.jsonc?v=1.2" may be no extension.
                Loader::File => {
                    bun_paths::is_package_path(specifier)
                        || bun_core::strings::contains_char(specifier, b'?')
                }
                _ => it.is_data() || it.is_javascript_like(),
            })
    }

    /// The import of a copied file keeps its attributes, like an external one.
    pub fn overridden_by(self, attribute: Option<Loader>) -> Loader {
        attribute.filter(|_| self != Loader::Copy).unwrap_or(self)
    }

    /// The `type` import attribute that makes Bun's module loader use this loader.
    pub fn type_attribute(self) -> &'static str {
        match self {
            Loader::Binary => "bytes",
            Loader::Bunsh => "sh",
            Loader::SqliteEmbedded => "sqlite",
            _ => self.into(),
        }
    }

    #[inline]
    pub fn is_jsx(self) -> bool {
        self == Loader::Jsx || self == Loader::Tsx
    }

    #[inline]
    pub fn is_typescript(self) -> bool {
        self == Loader::Tsx || self == Loader::Ts
    }

    #[inline]
    pub fn is_javascript_like(self) -> bool {
        matches!(self, Loader::Jsx | Loader::Js | Loader::Ts | Loader::Tsx)
    }

    // Spelling-aliases for the canonical `is_typescript` /
    // `is_javascript_like*` (acronym-collapsing rule). Hoisted from
    // `bun_bundler::options::LoaderExt` so cross-crate callers (bun_jsc,
    // bun_runtime) resolve them as inherent methods without a trait import.
    #[inline]
    pub fn is_type_script(self) -> bool {
        self.is_typescript()
    }
    #[inline]
    pub fn is_java_script_like(self) -> bool {
        self.is_javascript_like()
    }

    pub fn is_javascript_like_or_json(self) -> bool {
        matches!(
            self,
            Loader::Jsx
                | Loader::Js
                | Loader::Ts
                | Loader::Tsx
                | Loader::Json
                | Loader::Jsonc
                // toml, yaml, json5, and xml are included because we can serialize to the same AST as JSON
                | Loader::Toml
                | Loader::Yaml
                | Loader::Json5
                | Loader::Xml
        )
    }

    // `for_file_name` is generic over `anytype` map; callers in bun_bundler
    // implement it locally with their concrete map type.

    pub fn side_effects(self) -> SideEffects {
        match self {
            Loader::Text
            | Loader::Json
            | Loader::Jsonc
            | Loader::Toml
            | Loader::Yaml
            | Loader::Json5
            | Loader::Xml
            | Loader::File
            | Loader::Base64
            | Loader::Dataurl
            | Loader::Binary
            | Loader::Md => SideEffects::NoSideEffectsPureData,
            _ => SideEffects::HasSideEffects,
        }
    }
}

#[repr(u8)]
#[derive(Copy, Clone, Eq, PartialEq, Debug, Default)]
pub enum SideEffects {
    /// The default value conservatively considers all files to have side effects.
    #[default]
    HasSideEffects,

    /// This file was listed as not having side effects by a "package.json"
    /// file in one of our containing directories with `"sideEffects": false`.
    NoSideEffectsPackageJson,

    /// This file does not match any entry of a "sideEffects" array in a
    /// "package.json" file in one of our containing directories. Unused
    /// imports of this file can still be removed, but other files in the
    /// same package can be side-effectful, so the barrel optimization must
    /// not defer this file's re-exports without resolving them.
    NoSideEffectsPackageJsonArray,

    /// An `onResolve` plugin returned `sideEffects: false` for this one file.
    NoSideEffectsPlugin,

    /// This file is considered to have no side effects because the AST was empty
    /// after parsing finished. This should be the case for ".d.ts" files.
    NoSideEffectsEmptyAst,

    /// This file was loaded using a data-oriented loader (e.g. "text") that is
    /// known to not have side effects.
    NoSideEffectsPureData,
    // /// Same as above but it came from a plugin. We don't want to warn about
    // /// unused imports to these files since running the plugin is a side effect.
    // /// Removing the import would not call the plugin which is observable.
    // NoSideEffectsPureDataFromPlugin,
}

impl SideEffects {
    /// What holds for a file when two of its imports disagree, in whichever order they come.
    pub fn merged_with(self, other: SideEffects) -> SideEffects {
        use SideEffects::*;
        match (self, other) {
            (it @ (NoSideEffectsEmptyAst | NoSideEffectsPureData), _)
            | (_, it @ (NoSideEffectsEmptyAst | NoSideEffectsPureData))
            | (it @ HasSideEffects, _)
            | (_, it @ HasSideEffects)
            | (it @ NoSideEffectsPlugin, _)
            | (_, it @ NoSideEffectsPlugin)
            | (it @ NoSideEffectsPackageJsonArray, _)
            | (_, it @ NoSideEffectsPackageJsonArray)
            | (it @ NoSideEffectsPackageJson, NoSideEffectsPackageJson) => it,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use core::cell::Cell;

    fn loader_of(file_name: &[u8]) -> Option<Loader> {
        let mut loaders = LoaderHashTable::default();
        for (extension, loader) in [
            (&b".css"[..], Loader::Css),
            (b".module.css", Loader::LocalCss),
            (b".d.ts", Loader::Text),
            (b".ts", Loader::Ts),
        ] {
            loaders.put(extension, loader);
        }
        Loader::from_file_name(file_name, &loaders)
    }

    #[test]
    fn longest_extension_with_a_loader_counts() {
        assert_eq!(loader_of(b"a.css"), Some(Loader::Css));
        assert_eq!(loader_of(b"a.module.css"), Some(Loader::LocalCss));
        assert_eq!(loader_of(b".module.css"), Some(Loader::LocalCss));
        assert_eq!(loader_of(b"a.b.module.css"), Some(Loader::LocalCss));
        assert_eq!(loader_of(b"a.b.modulo.css"), Some(Loader::Css));
        assert_eq!(loader_of(b"a.b.c.d.ts"), Some(Loader::Text));
        assert_eq!(loader_of(b"a.b.c.e.ts"), Some(Loader::Ts));
        assert_eq!(loader_of(b"a.b.c.ts."), None);
        assert_eq!(loader_of(b"a"), None);
        assert_eq!(loader_of(b""), None);
    }

    #[test]
    fn extension_longer_than_all_is_not_looked_up() {
        let name = [&b"a.b".repeat(1000)[..], b".ts"].concat();
        let looked_up = Cell::new(0);
        let loader = Loader::from_file_extension(
            &name,
            || 4,
            |extension| {
                looked_up.set(looked_up.get() + 1);
                (extension == b".ts").then_some(Loader::Ts)
            },
        );
        assert_eq!(loader, Some(Loader::Ts));
        assert!(looked_up.get() <= 3);
    }
}
