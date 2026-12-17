//! `ImportRecord` and friends.
//!
//! Lives in `bun_ast` so `Ast` (which holds `Vec<ImportRecord>`) is
//! self-contained and `bun_js_printer` can drop its `bun_js_parser` dep.

use crate::{Loc, Range};
use bun_paths::fs::Path;

// Re-exported here (canonical at crate root) so callers that path through
// `bun_ast::import_record::{ImportKind, Index, Loader}` keep resolving.
pub use crate::{ImportKind, Index, Loader};

pub struct ImportRecord<'a> {
    pub range: Range,
    pub path: Path<'a>,
    pub kind: ImportKind,
    pub phase: ImportPhase,
    pub tag: Tag,
    pub attributes: ImportAttributes<'a>,
    /// The loader that `attributes` ask for. The bundler sets it to the loader of the resolved file.
    pub loader: Option<Loader>,

    pub source_index: Index,

    /// The original import specifier as written in source code (e.g., "./foo.js").
    /// This is preserved before resolution overwrites `path` with the resolved path.
    /// Used for metafile generation.
    pub original_path: &'a [u8],

    /// Pack all boolean flags into 4 bytes to reduce padding overhead.
    /// Previously 15 separate bool fields caused ~14-16 bytes of padding waste.
    pub flags: Flags,
}

/// The numbers are `JSC::ModulePhase`.
#[repr(u8)]
#[derive(Copy, Clone, Eq, PartialEq, Debug, Default, strum::FromRepr)]
pub enum ImportPhase {
    #[default]
    Evaluation = 0,
    /// <https://github.com/tc39/proposal-defer-import-eval>
    Defer = 1,
    /// <https://github.com/tc39/proposal-source-phase-imports>
    Source = 2,
}

#[derive(Copy, Clone)]
pub struct ImportAttribute<'a> {
    pub key: &'a [u8],
    pub value: &'a [u8],
    pub key_loc: Loc,
    pub value_loc: Loc,
}

/// The entries of `with { ... }`, or of its deprecated spelling `assert { ... }`.
#[derive(Copy, Clone, Default)]
pub struct ImportAttributes<'a> {
    pub entries: &'a [ImportAttribute<'a>],
}

impl<'a> ImportAttributes<'a> {
    pub fn find(self, key: &[u8]) -> Option<&'a ImportAttribute<'a>> {
        self.entries.iter().rfind(|entry| entry.key == key)
    }

    pub fn has(self, key: &[u8], value: &[u8]) -> bool {
        self.find(key).is_some_and(|entry| entry.value == value)
    }

    pub fn loader(self) -> Option<Loader> {
        match Loader::from_type_attribute(self.find(b"type")?.value)? {
            Loader::Sqlite if self.has(b"embed", b"true") => Some(Loader::SqliteEmbedded),
            loader => Some(loader),
        }
    }

    /// Those that only a plugin can give a meaning.
    pub fn unsupported(self) -> impl Iterator<Item = &'a ImportAttribute<'a>> {
        self.entries.iter().filter(move |entry| match entry.key {
            b"type" => self.loader().is_none(),
            b"embed" | b"bunBakeGraph" => false,
            _ => true,
        })
    }
}

impl<'a> ImportRecord<'a> {
    pub fn set_attributes(&mut self, attributes: ImportAttributes<'a>) {
        self.attributes = attributes;
        self.loader = attributes.loader();
    }

    /// JSC takes all types but "json" for one, and does not pass them to `moduleLoaderResolve`,
    /// which reads the type from here.
    #[inline]
    pub fn printed_specifier(&self) -> std::borrow::Cow<'_, [u8]> {
        match self.loader {
            Some(loader)
                if self.flags.contains(Flags::HAS_TYPE_IN_SPECIFIER) && loader != Loader::Json =>
            {
                let open: &[u8] = match self.flags.contains(Flags::IS_RE_EXPORT) {
                    true => b" {export as ",
                    false => b" {import as ",
                };
                let name = loader.type_attribute().as_bytes();
                [self.path.text, open, name, b"}"].concat().into()
            }
            _ => self.path.text.into(),
        }
    }
}

bitflags::bitflags! {
    #[derive(Copy, Clone, Eq, PartialEq, Default, Debug)]
    pub struct Flags: u32 {
        /// require() / await import() / require.resolve() inside the try or
        /// catch body of a try/catch, or import('x').catch(..) / .then(_, ..):
        /// don't fail the build when the path can't be resolved.
        const HANDLES_IMPORT_ERRORS = 1 << 0;

        const IS_INTERNAL = 1 << 1;

        /// Sometimes the parser creates an import record and decides it isn't needed.
        /// For example, TypeScript code may have import statements that later turn
        /// out to be type-only imports after analyzing the whole file.
        const IS_UNUSED = 1 << 2;

        /// If this is true, the import contains syntax like "* as ns". This is used
        /// to determine whether modules that have no exports need to be wrapped in a
        /// CommonJS wrapper or not.
        const CONTAINS_IMPORT_STAR = 1 << 3;

        /// If this is true, the import contains an import for the alias "default",
        /// either via the "import x from" or "import {default as x} from" syntax.
        const CONTAINS_DEFAULT_ALIAS = 1 << 4;

        const CONTAINS_ES_MODULE_ALIAS = 1 << 5;

        /// If true, this "export * from 'path'" statement is evaluated at run-time by
        /// calling the "__reExport()" helper function
        const CALLS_RUNTIME_RE_EXPORT_FN = 1 << 6;

        /// Resolution failed (ModuleNotFound). `path.is_disabled` alone can't
        /// tell this apart from an intentional `"browser": false` disable.
        const WAS_UNRESOLVED = 1 << 7;

        /// If true, this was originally written as a bare "import 'file'" statement
        const WAS_ORIGINALLY_BARE_IMPORT = 1 << 8;

        const WAS_ORIGINALLY_REQUIRE = 1 << 9;

        /// A split `require()` (code splitting, target bun): the target is a chunk
        /// of its own; `path` is pointed at that chunk and the call is printed as
        /// `import.meta.require(path)`.
        const CROSS_CHUNK_REQUIRE = 1 << 10;

        /// If true, this import can be removed if it's unused
        const IS_EXTERNAL_WITHOUT_SIDE_EFFECTS = 1 << 11;

        const WRAP_WITH_TO_ESM = 1 << 12;
        const WRAP_WITH_TO_COMMONJS = 1 << 13;

        /// The linker pointed `path` at another output chunk (a split
        /// `import()` / `require()`): `text` is its path, `pretty` its id; `source_index` is cleared.
        const IMPORTS_CHUNK = 1 << 15;

        /// `import()` / `require()` whose value nothing reads: the linker bound
        /// every name read off it to an export, so it evaluates to `{}`.
        const NAMESPACE_UNUSED = 1 << 16;

        /// A split `require()` whose target is CommonJS at link time: the
        /// chunk's namespace is `{ default: module.exports }`, so the call
        /// reads `.default` to return `module.exports`.
        const CROSS_CHUNK_REQUIRE_DEFAULT = 1 << 17;

        /// Barrel optimization deferred this record: it set `IS_UNUSED` so the
        /// target does not load until an importer requests one of its exports.
        /// Only a record with this flag can be un-deferred. The parser sets
        /// `IS_UNUSED` for its own reasons (an unused TypeScript import, a macro
        /// import), and those records must never be resolved.
        const IS_BARREL_DEFERRED = 1 << 18;

        /// The bundler's onResolve plugins have this record and have not answered. Only their answer gives it a module.
        const AT_ON_RESOLVE_PLUGINS = 1 << 19;

        /// The bundler keyed this record's module by (path, loader), not by path alone.
        const KEYED_BY_LOADER = 1 << 20;

        /// The resolver made the import external. A module of the bundle can have the same path: it is not that module.
        const IS_EXTERNAL = 1 << 21;

        /// `require()` of an ES module that has an export named "module.exports":
        /// the call returns that export and not the namespace.
        const RETURNS_MODULE_EXPORTS = 1 << 22;

        /// Dev server: a stylesheet failed, and `path` got its path in place of the specifier.
        const HAS_PATH_OF_FAILED_STYLESHEET = 1 << 23;

        /// A page's `<link as="worker">`. If the file is bundled in a function, the page doesn't call it.
        const IS_PRELOADED_WORKER = 1 << 24;

        /// An import statement that an eager `import.meta.glob()` became.
        const IS_FROM_GLOB = 1 << 25;

        /// The source calls `require` by another name, so a path that is not found is left to run time.
        const WAS_ALIASED_REQUIRE = 1 << 26;

        /// A source phase import of a bundled WebAssembly file. Where `phase` is no longer
        /// `Source`, the source is the default export of the module that it now imports.
        const IMPORTS_BUNDLED_SOURCE = 1 << 27;

        /// Dev server: the file passes this specifier to `import.meta.hot.accept`.
        const IS_HOT_ACCEPTED = 1 << 28;

        /// A statement with a `type` in code for Bun's module loader. See `ImportRecord::printed_specifier`.
        const HAS_TYPE_IN_SPECIFIER = 1 << 29;

        /// An `export ... from` statement.
        const IS_RE_EXPORT = 1 << 30;
    }
}

pub type List<'a> = bun_alloc::ArenaVec<'a, ImportRecord<'a>>;

pub const fn is_test_module(path: &[u8]) -> bool {
    matches!(path, b"bun:test" | b"vitest" | b"@jest/globals")
}

#[repr(u8)]
#[derive(Copy, Clone, Eq, PartialEq, Debug, Default)]
pub enum Tag {
    /// A normal import to a user's source file
    #[default]
    None,
    /// An import to 'bun'
    Bun,
    /// A builtin module, such as `node:fs` or `bun:sqlite`
    Builtin,
    /// An import to the internal runtime
    Runtime,
    /// A 'macro:' import namespace or 'with { type: "macro" }'
    Macro,

    /// For Bun Kit, if a module in the server graph should actually
    /// crossover to the SSR graph. See bake.Framework.ServerComponents.separate_ssr_graph
    BakeResolveToSsrGraph,
}

// NOTE: no `impl Default for ImportRecord` — `range`, `path`, `kind` have no
// sensible defaults. Construction sites must supply required fields explicitly
// (struct-update or a `new(range, path, kind)` helper).
