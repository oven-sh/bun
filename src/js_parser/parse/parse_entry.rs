use bun_alloc::ArenaVecExt as _;
use bun_collections::VecExt;
use bun_sort::{SharedSort, SortByNumber};

use crate::Error;
use crate::Macro::MacroRemap;
use bun_alloc::Arena; // bumpalo::Bump re-export
use bun_core;
use bun_core::strings;
use bun_wyhash::Wyhash;

use crate::parser::options;
use bun_ast::import_record::{Flags as ImportRecordFlags, ImportRecord};

use crate::defines::Define;
use crate::lexer as js_lexer;
use crate::lower::hoist_test_mocks::MockHoistOrder;
use crate::lower::import_meta_glob::ImportMetaGlobMode;
use crate::p::P;
use crate::parser::{
    Jest, ParseStatementOptions, RuntimeFeatures, RuntimeImports, ScanPassResult, StatementScope,
    WrapMode,
};
use bun_ast as js_ast;
use bun_ast::DeclaredSymbol;
use bun_ast::runtime::{ReplaceableExportMap, TestRunRole};
use bun_ast::{B, E, Expr, G, S, Stmt};

// Named instantiations of `P<'_, TS>`.
pub type JavaScriptParser<'a, 'log> = P<'a, 'log, false>;
pub type TSXParser<'a, 'log> = P<'a, 'log, true>;

// In AST crates, ListManaged(T) backed by the arena → bumpalo Vec.
type BumpVec<'bump, T> = bun_alloc::ArenaVec<'bump, T>;

/// What `Parser::parse_only` parsed.
pub struct ParsedOnly<'p, 'a, 'log> {
    pub stmts: &'p [js_ast::Stmt],
    p: &'p P<'a, 'log, false>,
}

impl<'a> ParsedOnly<'_, 'a, '_> {
    /// An unvisited identifier is its spelling.
    #[inline]
    pub fn name_of(&self, r#ref: js_ast::Ref) -> &'a [u8] {
        self.p.load_name_from_ref(r#ref)
    }
    /// Where the parameters of the async arrow at `at` start.
    pub fn async_arrow_parameters(&self, at: js_ast::Loc) -> Option<i32> {
        self.starts()?
            .async_arrow_parameters
            .get(&at.start)
            .copied()
    }
    /// Where the expression after the `=>` at `at` starts.
    pub fn arrow_expression_body(&self, at: js_ast::Loc) -> Option<i32> {
        self.starts()?
            .arrow_expression_bodies
            .get(&at.start)
            .copied()
    }
    /// Where the class element whose name or static block is at `at` starts.
    pub fn class_element(&self, at: js_ast::Loc) -> Option<i32> {
        self.starts()?.class_elements.get(&at.start).copied()
    }
    fn starts(&self) -> Option<&crate::p::StartsForParseOnly> {
        self.p.starts_for_parse_only.as_ref()
    }
    pub fn import_path(&self, import_record_index: u32) -> &[u8] {
        self.p
            .import_records
            .items()
            .get(import_record_index as usize)
            .map_or(&[], |record| record.path.text)
    }
    pub fn module_syntax(&self) -> ModuleSyntax {
        ModuleSyntax {
            import_meta: self.p.has_import_meta,
            top_level_await: self.p.top_level_await_keyword.len > 0,
        }
    }
}

/// Module record flags found while parsing.
#[derive(Clone, Copy, Default)]
pub struct ModuleSyntax {
    pub import_meta: bool,
    pub top_level_await: bool,
}

/// Runs `Parser::parse_only` on JavaScript text that isn't one of the build's files. Returns `None`
/// on a parse error.
pub fn parse_only_text<R>(
    text: &[u8],
    top_level_await: bool,
    jsc_builtin_syntax: bool,
    f: impl FnOnce(&ParsedOnly<'_, '_, '_>) -> R,
) -> Option<R> {
    let source = bun_ast::Source::init_path_string(&b"chunk.js"[..], text);
    let (mut f, mut result) = (Some(f), None);
    let mut parse = |parser: Parser<'_, '_>| {
        result = f.take().and_then(|f| parser.parse_only(f).ok());
    };
    let (loader, top_level_await) = (bun_ast::Loader::Js, top_level_await);
    parse_apart(
        &source,
        loader,
        top_level_await,
        jsc_builtin_syntax,
        &mut parse,
    );
    result
}

/// Calls `parse` with a parser of `source` that reports nothing, unless the first token is an error.
/// What it parses is in memory of its own, which is freed when `parse` returns.
#[inline(never)]
fn parse_apart(
    source: &bun_ast::Source<'_>,
    loader: bun_ast::Loader,
    top_level_await: bool,
    jsc_builtin_syntax: bool,
    parse: &mut dyn FnMut(Parser<'_, '_>),
) {
    let arena = bun_alloc::Arena::new();
    let mut ast_memory_allocator = bun_ast::ASTMemoryAllocator::borrowing(&arena);
    let _ast_scope = ast_memory_allocator.enter();
    let mut options = Options::init(Default::default(), loader);
    options.features.no_macros = true;
    options.features.top_level_await = top_level_await;
    options.jsc_builtin_syntax = jsc_builtin_syntax;
    let define = Define::default();
    let log = bun_ast::Log::init();
    if let Ok(parser) = Parser::init(options, &log, source, &define, &arena) {
        parse(parser);
    }
}

/// The names that a TypeScript file declares, imports or exports at module scope and that leave no
/// value in its output: types, `declare`d values, and the exports of either.
#[derive(Default)]
pub struct ErasedNames {
    names: bun_collections::StringSet,
    /// The file may have names that are not in `names`: it does not parse, it has `export type * from`
    /// or `export =`, or some statement that it erases did not say which names it has.
    is_open: bool,
    /// `names` and `is_open` for what the file's `declare module "path" { .. }` blocks hold. A file
    /// at such a path gets these names.
    names_for_others: bun_collections::StringSet,
    is_open_for_others: bool,
    /// The statement that is being parsed has said which names it erases.
    stmt_has_names: bool,
    block: ErasedBlock,
}

/// The block of declarations that `Parser::erased_names` is in.
#[derive(Default, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ErasedBlock {
    #[default]
    None,
    /// `declare global { .. }`: the names are no exports of any file.
    Global,
    /// `declare module "path" { .. }`
    OtherModule,
}

impl ErasedNames {
    /// Parses `source` again, and visits nothing.
    #[cold]
    pub fn of(source: &bun_ast::Source, loader: bun_ast::Loader) -> ErasedNames {
        debug_assert!(loader.is_typescript());
        let mut erased = ErasedNames {
            is_open: true,
            is_open_for_others: true,
            ..Default::default()
        };
        parse_apart(source, loader, true, false, &mut |parser| {
            if let Ok(parsed) = parser.erased_names() {
                erased = parsed;
            }
        });
        erased
    }

    pub fn may_have(&self, name: &[u8]) -> bool {
        self.is_open || Self::has(&self.names, name)
    }

    /// Whether a `declare module "path" { .. }` block of the file may give `name` to the file at that path.
    pub fn may_add_to_others(&self, name: &[u8]) -> bool {
        self.is_open_for_others || Self::has(&self.names_for_others, name)
    }

    #[inline(never)]
    fn has(names: &bun_collections::StringSet, name: &[u8]) -> bool {
        names.contains(name)
    }

    /// A name that an import or export clause erases. The statement of the clause can stay.
    #[cold]
    #[inline(never)]
    pub(crate) fn insert(&mut self, name: &[u8]) {
        match self.block {
            ErasedBlock::None => self.names.insert(name),
            ErasedBlock::OtherModule => self.names_for_others.insert(name),
            ErasedBlock::Global => {}
        }
    }

    /// `import type { .. }` or `export type { .. }`, with the names that the file gets from it.
    #[cold]
    #[inline(never)]
    pub(crate) fn insert_clause(&mut self, items: &[js_ast::ClauseItem], is_export: bool) {
        self.stmt_has_names = true;
        for item in items {
            self.insert(match is_export {
                true => item.alias.slice(),
                false => item.original_name.slice(),
            });
        }
    }

    /// `insert` for a statement that is erased, with all that it names.
    #[cold]
    #[inline(never)]
    pub(crate) fn insert_of_stmt(&mut self, name: &[u8]) {
        self.insert(name);
        self.stmt_has_names = true;
    }

    /// `insert_of_stmt` for a declaration. The members of a namespace are no names of the file, and
    /// those in `declare module "path" { .. }` are all taken for names of that module.
    #[cold]
    #[inline(never)]
    pub(crate) fn insert_of_stmt_in(&mut self, is_at_module_scope: bool, name: &[u8]) {
        if is_at_module_scope || self.block == ErasedBlock::OtherModule {
            self.insert_of_stmt(name);
        }
    }

    /// The statement that got names with `insert_of_stmt` is not erased after all, or the build may
    /// erase it where this parse does not.
    #[cold]
    #[inline(never)]
    pub(crate) fn stmt_is_kept(&mut self) {
        self.stmt_has_names = false;
    }

    /// What the statements of a `declare module "path" { .. }` block export beside their declarations.
    #[cold]
    #[inline(never)]
    pub(crate) fn insert_exports_of_block(&mut self, stmts: &[js_ast::Stmt]) {
        if self.block != ErasedBlock::OtherModule {
            return;
        }
        for stmt in stmts {
            let items = match stmt.data {
                js_ast::StmtData::SExportClause(clause) => clause.items,
                js_ast::StmtData::SExportFrom(from) => from.items,
                js_ast::StmtData::SExportDefault(_) => {
                    self.insert(b"default");
                    continue;
                }
                js_ast::StmtData::SExportStar(star) => {
                    match &star.alias {
                        Some(alias) => self.insert(alias.original_name.slice()),
                        None => self.open(),
                    }
                    continue;
                }
                _ => continue,
            };
            for item in items.iter() {
                self.insert(item.alias.slice());
            }
        }
    }

    /// The statement that is being parsed is erased, and adds no name to the module or has given each.
    #[cold]
    #[inline(never)]
    pub(crate) fn stmt_is_known(&mut self) {
        self.stmt_has_names = true;
    }

    /// A statement was erased. See `insert_of_stmt_in`.
    #[cold]
    #[inline(never)]
    pub(crate) fn end_erased_stmt(&mut self, is_at_module_scope: bool) {
        if (is_at_module_scope || self.block == ErasedBlock::OtherModule)
            && !core::mem::take(&mut self.stmt_has_names)
        {
            self.open();
        }
    }

    #[cold]
    #[inline(never)]
    pub(crate) fn open(&mut self) {
        match self.block {
            ErasedBlock::None => self.is_open = true,
            ErasedBlock::OtherModule => self.is_open_for_others = true,
            ErasedBlock::Global => {}
        }
    }

    /// Returns the block to `leave` to.
    #[cold]
    #[inline(never)]
    pub(crate) fn enter(&mut self, block: ErasedBlock) -> ErasedBlock {
        core::mem::replace(&mut self.block, block)
    }

    #[cold]
    #[inline(never)]
    pub(crate) fn leave(&mut self, to: ErasedBlock) {
        self.block = to;
    }
}

pub struct Parser<'a, 'log> {
    pub(crate) options: Options<'a, 'log>,
    pub(crate) lexer: js_lexer::Lexer<'a, 'log>,
    pub(crate) source: &'a bun_ast::Source<'a>,
    pub(crate) define: &'a Define,
    pub(crate) bump: &'a Arena,
    /// `log.errors` before the priming `lexer.next()` in `init`.
    pub(crate) orig_error_count: u32,
}

/// The AST borrows `'a` and may outlive `'log`.
pub struct Options<'a, 'log> {
    pub jsx: options::JSX::Pragma,
    pub ts: bool,
    pub ignore_dce_annotations: bool,
    /// Keeps every directive in its original position and with its original text, and keeps
    /// `"use asm"`. The string that starts a block is kept the same way. Otherwise a directive
    /// has its string value, an escaped spelling of `"use strict"` is dropped, and the prologue
    /// of the file moves to `Ast.directives`.
    pub keep_directives: bool,
    pub trivia: bun_ast::trivia::TriviaOptions,
    pub use_define_for_class_fields: bool,
    pub suppress_warnings_about_weird_code: bool,
    pub features: RuntimeFeatures,
    /// `None` instead of an empty map.
    pub replace_exports: Option<&'log ReplaceableExportMap>,

    pub tree_shaking: bool,
    pub bundle: bool,
    pub code_splitting: bool,
    pub package_version: &'a [u8],

    pub macro_remap: Option<&'a MacroRemap>,

    pub warn_about_unbundled_modules: bool,

    pub allow_unresolved: &'log options::AllowUnresolved,

    pub module_type: options::ModuleType,
    /// The source is one of JavaScriptCore's builtins: `@name` is a name.
    pub jsc_builtin_syntax: bool,
    pub output_format: options::Format,

    pub transform_only: bool,

    pub import_meta_glob: ImportMetaGlobMode<'log>,
    /// Where the imports of the module resolve from, if a plugin names a directory. Its globs start there.
    pub resolve_dir: Option<&'a [u8]>,

    /// Used for inlining the state of import.meta.main during visiting
    pub import_meta_main_value: Option<bool>,
    pub lower_import_meta_main_for_node_js: bool,

    /// When using react fast refresh or server components, the framework is
    /// able to customize what import sources are used.
    pub framework: Option<&'a options::Framework>, // TYPE_ONLY: was bun_runtime::bake::Framework

    /// REPL mode: transforms code for interactive evaluation
    /// - Wraps lone object literals `{...}` in parentheses
    /// - Hoists variable declarations for REPL persistence
    /// - Wraps last expression in { value: expr } for result capture
    /// - Wraps code with await in async IIFE
    pub repl_mode: bool,

    /// Lower `toml_datetime`-tagged strings in a lazy-export AST to `Temporal.*.from` calls.
    pub lower_toml_datetimes: bool,

    /// A bundle entry point: its own output is needed, so a `module.exports = require(...)`-only file stays a real
    /// module rather than becoming a redirect to what it re-exports.
    pub is_entry_point: bool,

    /// A first pass found that "var require = require || fn" is `fn`.
    pub is_without_commonjs_wrapper: bool,
}

impl Options<'_, '_> {
    /// Field-by-field clone for the bundler's empty-file fallback
    /// (`getEmptyAST(..., opts, ...)` after `caches.js.parse(..., opts, ...)`
    /// returned null). `parse()` consumes `opts`.
    ///
    /// Co-located with the struct so adding a field is a hard error here —
    /// the struct-literal below has no `..Default::default()` tail. Callers
    /// take this snapshot *before* moving `opts` into `parse()`.
    ///
    /// Intentionally NOT carried over (lazy-export / `lazy_export_ast` does
    /// not consult them):
    /// - `macro_remap` — macro evaluation runs only on the full parse path.
    /// - `replace_exports`, `import_meta_glob` — the lazy stub has no user statements to rewrite.
    /// - `features.bundler_feature_flags` — `import { feature } from
    ///   "bun:bundle"` cannot appear in a synthetic single-expr AST.
    pub fn clone_for_lazy_export(&self) -> Self {
        let f = &self.features;
        Options {
            jsx: self.jsx.clone(),
            ts: self.ts,
            ignore_dce_annotations: self.ignore_dce_annotations,
            keep_directives: self.keep_directives,
            trivia: self.trivia,
            use_define_for_class_fields: self.use_define_for_class_fields,
            suppress_warnings_about_weird_code: self.suppress_warnings_about_weird_code,
            features: RuntimeFeatures {
                react_fast_refresh: f.react_fast_refresh,
                react_compiler: f.react_compiler,
                react_compiler_parse_test_pragmas: f.react_compiler_parse_test_pragmas,
                hot_module_reloading: f.hot_module_reloading,
                server_components: f.server_components,
                is_macro_runtime: f.is_macro_runtime,
                top_level_await: f.top_level_await,
                auto_import_jsx: f.auto_import_jsx,
                allow_runtime: f.allow_runtime,
                inlining: f.inlining,
                remove_unused_parts: f.remove_unused_parts,
                test_role: f.test_role,
                vitest_globals: f.vitest_globals,
                own_test_globals: f.own_test_globals,
                no_macros: f.no_macros,
                commonjs_named_exports: f.commonjs_named_exports,
                minify_syntax: f.minify_syntax,
                minify_restructure: f.minify_restructure,
                is_library: f.is_library,
                minify_identifiers: f.minify_identifiers,
                minify_keep_names: f.minify_keep_names,
                minify_whitespace: f.minify_whitespace,
                dead_code_elimination: f.dead_code_elimination,
                set_breakpoint_on_first_line: f.set_breakpoint_on_first_line,
                trim_unused_imports: f.trim_unused_imports,
                auto_polyfill_require: f.auto_polyfill_require,
                dont_bundle_twice: f.dont_bundle_twice,
                code_coverage: f.code_coverage,
                lists_loads: f.lists_loads,
                defers_requires: f.defers_requires,
                unwrap_commonjs_packages: f.unwrap_commonjs_packages,
                commonjs_at_runtime: f.commonjs_at_runtime,
                unwrap_commonjs_to_esm: f.unwrap_commonjs_to_esm,
                emit_decorator_metadata: f.emit_decorator_metadata,
                standard_decorators: f.standard_decorators,
                remove_cjs_module_wrapper: f.remove_cjs_module_wrapper,
                lower_using: f.lower_using,
                lower_import_source: f.lower_import_source,
                ascii_only: f.ascii_only,
                inline_script: f.inline_script,
                bundler_feature_flags: None,
                define_hash: f.define_hash,
                repl_mode: f.repl_mode,
            },
            replace_exports: None,
            tree_shaking: self.tree_shaking,
            bundle: self.bundle,
            code_splitting: self.code_splitting,
            package_version: self.package_version,
            macro_remap: None,
            warn_about_unbundled_modules: self.warn_about_unbundled_modules,
            allow_unresolved: self.allow_unresolved,
            module_type: self.module_type,
            jsc_builtin_syntax: self.jsc_builtin_syntax,
            output_format: self.output_format,
            transform_only: self.transform_only,
            import_meta_glob: ImportMetaGlobMode::LeaveAsWritten,
            resolve_dir: None,
            import_meta_main_value: self.import_meta_main_value,
            lower_import_meta_main_for_node_js: self.lower_import_meta_main_for_node_js,
            framework: self.framework,
            repl_mode: self.repl_mode,
            lower_toml_datetimes: self.lower_toml_datetimes,
            is_entry_point: self.is_entry_point,
            is_without_commonjs_wrapper: self.is_without_commonjs_wrapper,
        }
    }

    pub fn hash_for_runtime_transpiler(&self, hasher: &mut Wyhash, did_use_jsx: bool) {
        debug_assert!(!self.bundle);

        if did_use_jsx {
            if self.jsx.parse {
                self.jsx.hash_for_runtime_transpiler(hasher);
                // this holds the values for the jsx optimizaiton flags, which have both been removed
                // as the optimizations break newer versions of react, see https://github.com/oven-sh/bun/issues/11025
                let jsx_optimizations: [bool; 2] = [false, false];
                hasher.update(bun_core::slice_as_bytes(&jsx_optimizations));
            } else {
                hasher.update(b"NO_JSX");
            }
        }

        if self.ts {
            hasher.update(b"TS");
        } else {
            hasher.update(b"NO_TS");
        }

        if self.ignore_dce_annotations {
            hasher.update(b"no_dce");
        }

        if !self.use_define_for_class_fields {
            hasher.update(b"udfcf=0");
        }

        self.features.hash_for_runtime_transpiler(hasher);
    }

    pub fn apply_ts_config(&mut self, config: bun_options_types::tsconfig::TSConfig) {
        self.use_define_for_class_fields = config.use_define_for_class_fields != Some(false);
        self.features.emit_decorator_metadata = config.emit_decorator_metadata == Some(true);
        // "emitDecoratorMetadata" is only for experimental decorators, so it implies them.
        self.features.standard_decorators = !self.ts
            || !(config.experimental_decorators == Some(true)
                || self.features.emit_decorator_metadata);
    }

    pub fn runs_react_compiler(&self) -> bool {
        self.features.react_compiler.is_enabled()
    }

    pub fn hash_test_features_for_runtime_transpiler(&self, hasher: &mut Wyhash) {
        self.features
            .hash_test_features_for_runtime_transpiler(hasher);
    }

    pub fn init(jsx: options::JSX::Pragma, loader: options::Loader) -> Options<'static, 'static> {
        let mut opts = Options {
            ts: loader.is_typescript(),
            jsx,
            ignore_dce_annotations: false,
            keep_directives: false,
            trivia: Default::default(),
            use_define_for_class_fields: true,
            suppress_warnings_about_weird_code: true,
            features: RuntimeFeatures::default(),
            replace_exports: None,
            tree_shaking: false,
            bundle: false,
            code_splitting: false,
            package_version: b"",
            macro_remap: None,
            warn_about_unbundled_modules: true,
            allow_unresolved: &options::AllowUnresolved::DEFAULT,
            module_type: options::ModuleType::Unknown,
            jsc_builtin_syntax: false,
            output_format: options::Format::Esm,
            transform_only: false,
            import_meta_glob: ImportMetaGlobMode::LeaveAsWritten,
            resolve_dir: None,
            import_meta_main_value: None,
            lower_import_meta_main_for_node_js: false,
            framework: None,
            repl_mode: false,
            lower_toml_datetimes: loader == options::Loader::Toml,
            is_entry_point: false,
            is_without_commonjs_wrapper: false,
        };
        opts.jsx.parse = loader.is_jsx();
        opts
    }
}

/// Implemented by `bun_bundler::transpiler::ParserHost`, which this crate cannot name.
pub trait Host {
    /// The strings of the result are in `arena`.
    fn call_macro(
        &mut self,
        arena: &Arena,
        import_record_path: &[u8],
        source_dir: &[u8],
        log: &bun_ast::Log,
        source: &bun_ast::Source,
        import_range: bun_ast::Range,
        caller: Expr,
        function_name: &[u8],
    ) -> Result<Expr, Error>;

    /// (absolute directory, glob relative to it)
    fn resolve_glob_alias(
        &mut self,
        importer_dir: &[u8],
        glob: &[u8],
    ) -> Option<(Vec<u8>, Vec<u8>)>;
}

/// The runtime's on-disk cache of transpiled files.
pub trait TranspilerCache {
    fn get(
        &mut self,
        source: &bun_ast::Source<'_>,
        options: &Options<'_, '_>,
        used_jsx: bool,
    ) -> CacheLookup<'_>;
}

pub enum CacheLookup<'a> {
    Hit,
    /// The parser stores `None` if the output must not be saved.
    Miss(&'a mut Option<ParsedForCache>),
    /// The cache is off, or the source is too small or not a file.
    Skipped,
}

pub struct ParsedForCache {
    pub exports_kind: js_ast::ExportsKind,
    pub uses_test_api: bool,
    pub imports_vitest: bool,
}

// ── live `Parser::init` ───────────────────────────────────────────────────
impl<'a, 'log> Parser<'a, 'log> {
    pub fn init(
        options: Options<'a, 'log>,
        log: &'log bun_ast::Log,
        source: &'a bun_ast::Source<'a>,
        define: &'a Define,
        bump: &'a Arena,
    ) -> Result<Parser<'a, 'log>, Error> {
        source.check_parseable_len(log, "File")?;
        let orig_error_count = log.errors.get();
        let mut lexer = js_lexer::Lexer::init_without_reading(log, source, bump);
        // Must be set before the priming `next()` so leading comments are seen.
        lexer.track_comments =
            options.features.minify_identifiers || options.trivia.collects_anything();
        lexer.legal_comments = options.trivia.legal_comments;
        lexer.track_react_suppressions = options.features.react_compiler.is_enabled();
        lexer.jsc_builtin_syntax = options.jsc_builtin_syntax;
        lexer.step();
        lexer.next()?;
        Ok(Parser {
            options,
            bump,
            lexer,
            define,
            source,
            orig_error_count,
        })
    }
}

// ── live `Parser::parse` / `Parser::scan_imports` symbols ────────────────
// `parse()` is the real const-generic dispatcher. `_parse` carries the correct `<const TS, JX>`
// shape but its body is blocked on `P::{init, prepare_for_visit_pass,
// append_part, to_ast, …}` (gated in P.rs); the full ported body is preserved
// per-method-gated in the impl block below and replaces this stub once that
// surface lands.
impl<'a, 'log> Parser<'a, 'log> {
    pub fn parse(self) -> Result<crate::Result<'a>, Error> {
        self.parse_with(None, None)
    }

    /// Without a `host`, macros are disabled and globs have no aliases.
    #[cfg_attr(not(target_arch = "wasm32"), allow(unused_mut))]
    pub fn parse_with(
        mut self,
        host: Option<&'log mut dyn Host>,
        cache: Option<&mut dyn TranspilerCache>,
    ) -> Result<crate::Result<'a>, Error> {
        #[cfg(target_arch = "wasm32")]
        {
            self.options.ts = true;
            self.options.jsx.parse = true;
            return self._parse::<true>(host, cache);
        }

        // JSX is no longer part of the parser's monomorphization (it only
        // affects a few expr arms — see `parser.rs`); `P::init` reads the
        // transform mode off `options.jsx.parse` at runtime, so the only
        // remaining compile-time split is TypeScript.
        #[cfg(not(target_arch = "wasm32"))]
        {
            if self.options.ts {
                self._parse::<true>(host, cache)
            } else {
                self._parse::<false>(host, cache)
            }
        }
    }

    /// Parses, and visits nothing: `f` gets the statements as they were written (nothing folded, dropped or bound).
    /// `Err`: the source does not parse.
    #[cold]
    pub fn parse_only<R>(self, f: impl FnOnce(&ParsedOnly<'_, 'a, '_>) -> R) -> Result<R, Error> {
        let p = &mut JavaScriptParser::init(
            self.bump,
            self.source,
            self.define,
            self.lexer,
            self.options,
        );
        p.starts_for_parse_only = Some(Default::default());
        if p.lexer.token == js_lexer::T::THashbang {
            p.lexer.next()?;
        }
        if p.log().errors.get() > self.orig_error_count {
            return Err(crate::Error::SyntaxError);
        }
        let mut opts = ParseStatementOptions {
            scope: StatementScope::Module,
            allow_directive_prologue: true,
            ..Default::default()
        };
        let stmts = p.parse_stmts_up_to(js_lexer::T::TEndOfFile, &mut opts)?;
        // What the parser only logs is still an error: the statements are its best guess.
        if p.log().errors.get() > self.orig_error_count {
            return Err(crate::Error::SyntaxError);
        }
        Ok(f(&ParsedOnly {
            stmts: stmts.as_slice(),
            p,
        }))
    }

    #[cold]
    fn erased_names(self) -> Result<ErasedNames, Error> {
        let p = &mut TSXParser::init(
            self.bump,
            self.source,
            self.define,
            self.lexer,
            self.options,
        );
        p.erased_names = Some(ErasedNames::default());
        if p.lexer.token == js_lexer::T::THashbang {
            p.lexer.next()?;
        }
        let mut opts = ParseStatementOptions {
            scope: StatementScope::Module,
            allow_directive_prologue: true,
            ..Default::default()
        };
        let stmts = p.parse_stmts_up_to(js_lexer::T::TEndOfFile, &mut opts)?;
        if p.log().errors.get() > self.orig_error_count {
            return Err(crate::Error::SyntaxError);
        }

        let mut erased = p.erased_names.take().unwrap_or_default();
        // The visit pass strips the export of a name that the module scope does not have: a type of
        // this file or a global one. The declaration can come after the export.
        let is_stripped = |name: &[u8]| !p.current_scope.members.contains_key(name);
        for stmt in stmts.iter() {
            match stmt.data {
                js_ast::StmtData::SExportClause(clause) => {
                    for item in clause.items.iter() {
                        if is_stripped(item.original_name.slice()) {
                            erased.insert(item.alias.slice());
                        }
                    }
                }
                js_ast::StmtData::SExportDefault(default) => {
                    if let js_ast::StmtOrExpr::Expr(value) = default.value
                        && let js_ast::ExprData::EIdentifier(name) = value.data
                        && is_stripped(p.load_name_from_ref(name.ref_))
                    {
                        erased.insert(b"default");
                    }
                }
                _ => {}
            }
        }
        Ok(erased)
    }

    /// Parses, and visits nothing. Returns each string, template piece, regular expression, JSX text and comment, in order.
    /// `Err`: the source does not parse.
    #[cold]
    pub fn literals_and_comments(mut self) -> Result<Vec<bun_ast::Range>, Error> {
        // `init` has read the first token already.
        self.lexer.restart_with_literals()?;
        match self.options.ts {
            true => self.literals_and_comments_in::<true>(),
            false => self.literals_and_comments_in::<false>(),
        }
    }

    #[cold]
    fn literals_and_comments_in<const TS: bool>(self) -> Result<Vec<bun_ast::Range>, Error> {
        let p = &mut P::<TS>::init(
            self.bump,
            self.source,
            self.define,
            self.lexer,
            self.options,
        );
        // `P::init` has set it as `options` ask.
        p.lexer.track_comments = true;
        if p.lexer.token == js_lexer::T::THashbang {
            p.lexer.next()?;
        }
        let mut opts = ParseStatementOptions {
            scope: StatementScope::Module,
            allow_directive_prologue: true,
            ..Default::default()
        };
        p.parse_stmts_up_to(js_lexer::T::TEndOfFile, &mut opts)?;
        if p.log().errors.get() > self.orig_error_count {
            return Err(crate::Error::SyntaxError);
        }
        Ok(core::mem::take(&mut p.lexer.all_comments))
    }

    /// Bundler-only scan pass (see `bundler/cache.rs`). Never reached from
    /// `bun run`, so keep the `_scan_imports` monomorphizations out of the hot
    /// `.text` between the lexer and the live `_parse` bodies.
    #[cold]
    pub fn scan_imports(self, scan_pass: &mut ScanPassResult<'a>) -> Result<(), Error> {
        if self.options.ts {
            self._scan_imports::<true>(scan_pass)
        } else {
            self._scan_imports::<false>(scan_pass)
        }
    }

    #[cold]
    fn _scan_imports<const TS: bool>(
        self,
        scan_pass: &mut ScanPassResult<'a>,
    ) -> Result<(), Error> {
        let p = &mut P::<TS>::init(
            self.bump,
            self.source,
            self.define,
            self.lexer,
            self.options,
        );
        p.scan_only = true;
        p.fn_or_arrow_data_parse.allow_await = crate::AwaitOrYield::AllowExpr;
        p.fn_or_arrow_data_parse.is_top_level = true;

        // `p` holds the result's containers while it scans.
        p.import_records =
            crate::p::ImportRecordList::Scan(core::mem::take(&mut scan_pass.import_records));
        p.named_imports = core::mem::take(&mut scan_pass.named_imports);
        if TS {
            p.parse_pass_symbol_uses = Some(core::mem::take(&mut scan_pass.used_symbols));
        }
        let result = Self::scan_imports_with(p);
        scan_pass.import_records = p.import_records.take_scan(p.arena);
        scan_pass.named_imports = core::mem::take(&mut p.named_imports);
        if let Some(used_symbols) = p.parse_pass_symbol_uses.take() {
            scan_pass.used_symbols = used_symbols;
        }
        result
    }

    #[cold]
    fn scan_imports_with<const TS: bool>(p: &mut P<'a, '_, TS>) -> Result<(), Error> {
        // The problem with our scan pass approach is type-only imports.
        // We don't have accurate symbol counts.
        // So we don't have a good way to distinguish between a type-only import and not.
        if TS {
            // Pre-size the name-keyed usage map so the scan pass doesn't
            // re-hash it one identifier reference at a time (≈ one tracked
            // symbol per 16 source bytes). `ensure_total_capacity` is a no-op
            // when the map already retains enough capacity from a prior file.
            p.parse_pass_symbol_uses
                .as_mut()
                .expect("set by the caller for TS")
                .ensure_total_capacity(p.source.contents.len() / 16);
        }

        // Parse the file in the first pass, but do not bind symbols
        let mut opts = ParseStatementOptions {
            scope: StatementScope::Module,
            allow_directive_prologue: true,
            ..Default::default()
        };

        // Parsing seems to take around 2x as much time as visiting.
        // Which makes sense.
        // June 4: "Parsing took: 18028000"
        // June 4: "Rest of this took: 8003000"
        match p.parse_stmts_up_to(js_lexer::T::TEndOfFile, &mut opts) {
            Ok(_) => {}
            Err(e) => {
                if e == crate::Error::StackOverflow {
                    // The lexer location won't be totally accurate, but it's kind of helpful.
                    p.log().add_error(
                        Some(p.source),
                        p.lexer.loc(),
                        b"Maximum call stack size exceeded",
                    );
                    return Ok(());
                }
                return Err(e);
            }
        }

        //
        if TS {
            for import_record in p.import_records.items_mut() {
                // Mark everything as unused
                // Except:
                // - export * as ns from 'foo';
                // - export * from 'foo';
                // - import 'foo';
                // - import("foo")
                // - require("foo")
                let new_unused = import_record.flags.contains(ImportRecordFlags::IS_UNUSED)
                    || (import_record.kind == bun_ast::ImportKind::Stmt
                        && !import_record
                            .flags
                            .contains(ImportRecordFlags::WAS_ORIGINALLY_BARE_IMPORT)
                        && !import_record
                            .flags
                            .contains(ImportRecordFlags::CALLS_RUNTIME_RE_EXPORT_FN));
                import_record
                    .flags
                    .set(ImportRecordFlags::IS_UNUSED, new_unused);
            }

            let import_records = p.import_records.items_mut();
            let mut iter = p
                .parse_pass_symbol_uses
                .as_mut()
                .expect("set above for TS")
                .iterator();
            while let Some(entry) = iter.next() {
                let val = entry.value_ptr;
                if val.used {
                    import_records[val.import_record_index as usize]
                        .flags
                        .remove(ImportRecordFlags::IS_UNUSED);
                }
            }
        }

        // Symbol use counts are unavailable
        // So we say "did we parse any JSX?"
        // if yes, just automatically add the import so that .bun knows to include the file.
        if p.options.jsx.parse && p.needs_jsx_import {
            // `add_import_record` requires `&'a [u8]`, but borrowing
            // `p.options` would conflict with `&mut p`, so copy into the arena.
            let arena = p.arena;
            let import_source: &'a [u8] = arena.alloc_slice_copy(p.options.jsx.import_source());
            let classic_import_source: &'a [u8] =
                arena.alloc_slice_copy(&p.options.jsx.classic_import_source);
            let _ = p.add_import_record(
                bun_ast::ImportKind::Require,
                bun_ast::Loc { start: 0 },
                import_source,
            );
            // Ensure we have both classic and automatic
            // This is to handle cases where they use fragments in the automatic runtime
            let _ = p.add_import_record(
                bun_ast::ImportKind::Require,
                bun_ast::Loc { start: 0 },
                classic_import_source,
            );
        }

        Ok(())
    }
}

impl<'a> JavaScriptParser<'a, '_> {
    pub(crate) fn lazy_export_ast(
        &mut self,
        expr: Expr,
        helper_call: &'static [u8],
        symbols: js_ast::symbol::List<'a>,
    ) -> Result<Box<js_ast::Ast<'a>>, Error> {
        let p = self;

        // Instead of doing "should_fold_typescript_constant_expressions or features.minify_syntax"
        // Let's enable this flag file-wide
        if p.options.features.minify_syntax || p.options.features.inlining {
            p.should_fold_typescript_constant_expressions = true;
        }

        // If we added to `p.symbols` it's going to fuck up all the indices
        // in the `symbols` array.
        debug_assert!(p.symbols.len() == 0);
        // The buffer is already arena-backed, so this is a plain move.
        p.symbols = symbols;

        p.prepare_for_visit_pass(&[]);

        let mut final_expr = expr;

        // TOML date/time literals become `Temporal.*.from("...")` calls over
        // a real unbound symbol, so the chunk renamer reserves the name
        // instead of letting a user `Temporal` binding capture it.
        if p.options.lower_toml_datetimes {
            let mut temporal_ref: Option<js_ast::Ref> = None;
            lower_date_time_literals(p, &mut final_expr, &mut temporal_ref);
        }

        // Optionally call "Global.method" or a runtime API function to transform the expression
        if let Some((global, method)) = strings::split_once_char(helper_call, b'.') {
            let global = p.find_symbol(expr.loc, global).r#ref;
            let target = p.new_expr(E::Identifier::init(global), expr.loc);
            let target = p.new_expr(
                E::Dot {
                    target,
                    name: method.into(),
                    name_loc: expr.loc,
                    ..Default::default()
                },
                expr.loc,
            );
            final_expr = p.new_expr(
                E::Call {
                    target,
                    args: js_ast::ExprNodeList::from_arena_slice(&[expr]),
                    ..Default::default()
                },
                expr.loc,
            );
        } else if !helper_call.is_empty() {
            let args_slice: &mut [Expr] = p.arena.alloc_slice_fill_with(1, |_| expr);
            let args = Vec::from_arena_slice(args_slice);
            final_expr = p.call_runtime(expr.loc, helper_call, args);
        }

        let ns_export_part = js_ast::Part {
            can_be_removed_if_unused: true,
            ..Default::default()
        };

        let lazy_data = js_ast::StoreRef::from_bump(p.arena.alloc(final_expr.data));
        let stmts: &mut [Stmt] = p.arena.alloc_slice_fill_with(1, |_| Stmt {
            data: js_ast::StmtData::SLazyExport(lazy_data),
            loc: expr.loc,
        });
        let part = js_ast::Part {
            stmts: stmts.into(),
            symbol_uses: p.take_symbol_uses(),
            ..Default::default()
        };
        let mut parts = BumpVec::with_capacity_in(2, p.arena);
        parts.push(ns_export_part);
        parts.push(part);

        let exports_kind: js_ast::ExportsKind = 'brk: {
            if matches!(expr.data, js_ast::ExprData::EUndefined(_)) {
                let ext = p.source.path.name().ext;
                if ext == b".cjs" {
                    break 'brk js_ast::ExportsKind::Cjs;
                }
                if ext == b".mjs" {
                    break 'brk js_ast::ExportsKind::Esm;
                }
            }
            js_ast::ExportsKind::None
        };
        p.to_ast(&mut parts, exports_kind, WrapMode::None, b"", &[])
    }
}

/// Takes the directive prologue off the front of a module's statements. The prologue is data on
/// the AST (`Ast.directives`), and what prints it prints it ahead of the statements it adds.
/// A legal comment inside the prologue stays with the statements.
fn split_directive_prologue<'a>(
    arena: &'a Arena,
    stmts: &'a mut [Stmt],
) -> (&'a [Stmt], &'a mut [Stmt]) {
    let mut prologue_len = 0;
    let mut directive_count = 0;
    for (i, stmt) in stmts.iter().enumerate() {
        match stmt.data {
            js_ast::StmtData::SDirective(_) => {
                directive_count += 1;
                prologue_len = i + 1;
            }
            js_ast::StmtData::SComment(_) => {}
            _ => break,
        }
    }
    if prologue_len == directive_count {
        let (directives, stmts) = stmts.split_at_mut(prologue_len);
        return (directives, stmts);
    }

    let mut directives = BumpVec::<Stmt>::with_capacity_in(directive_count, arena);
    let mut kept_from = prologue_len;
    for i in (0..prologue_len).rev() {
        if matches!(stmts[i].data, js_ast::StmtData::SComment(_)) {
            kept_from -= 1;
            stmts[kept_from] = stmts[i];
        } else {
            directives.push(stmts[i]);
        }
    }
    directives.reverse();
    (directives.into_bump_slice(), &mut stmts[kept_from..])
}

/// A container queued by `lower_date_time_literals`' worklist.
enum DateTimeLowerContainer {
    Object(js_ast::StoreRef<E::Object>),
    Array(js_ast::StoreRef<E::Array>),
}

/// Rewrites every `toml_datetime`-tagged `E::String` in `expr` (in place)
/// into a `Temporal.<Class>.from("<text>")` call, declaring the unbound
/// `Temporal` symbol on first use. The calls are pure-annotated so tree
/// shaking may drop unused exports. Iterative: deep dotted TOML headers nest
/// objects far beyond safe recursion depth.
fn lower_date_time_literals<'a>(
    p: &mut JavaScriptParser<'a, '_>,
    expr: &mut Expr,
    temporal_ref: &mut Option<js_ast::Ref>,
) {
    let mut work: Vec<DateTimeLowerContainer> = Vec::new();
    lower_one_date_time_literal(p, expr, temporal_ref, &mut work);
    while let Some(container) = work.pop() {
        match container {
            DateTimeLowerContainer::Object(mut obj) => {
                for property in obj.properties.slice_mut() {
                    if let Some(value) = &mut property.value {
                        lower_one_date_time_literal(p, value, temporal_ref, &mut work);
                    }
                }
            }
            DateTimeLowerContainer::Array(mut arr) => {
                for item in arr.items.slice_mut() {
                    lower_one_date_time_literal(p, item, temporal_ref, &mut work);
                }
            }
        }
    }
}

fn lower_one_date_time_literal<'a>(
    p: &mut JavaScriptParser<'a, '_>,
    expr: &mut Expr,
    temporal_ref: &mut Option<js_ast::Ref>,
    work: &mut Vec<DateTimeLowerContainer>,
) {
    match expr.data {
        js_ast::ExprData::EString(str) if let Some(kind) = str.toml_datetime() => {
            let ref_ = match *temporal_ref {
                Some(ref_) => ref_,
                None => {
                    let ref_ =
                        p.declare_common_js_symbol(js_ast::symbol::Kind::Unbound, b"Temporal");
                    *temporal_ref = Some(ref_);
                    ref_
                }
            };
            let (class, text) = {
                let str = str.get();
                (kind.temporal_class(), str.slice8())
            };
            let loc = expr.loc;
            p.record_usage(ref_);
            let namespace = p.new_expr(E::Identifier::init(ref_), loc);
            let class_dot = p.new_expr(
                E::Dot {
                    target: namespace,
                    name: E::Str::new(class),
                    name_loc: loc,
                    can_be_removed_if_unused: true,
                    ..Default::default()
                },
                loc,
            );
            let from_dot = p.new_expr(
                E::Dot {
                    target: class_dot,
                    name: E::Str::new(b"from"),
                    name_loc: loc,
                    can_be_removed_if_unused: true,
                    ..Default::default()
                },
                loc,
            );
            let arg = p.new_expr(E::String::init(text), loc);
            let args_slice: &mut [Expr] = p.arena.alloc_slice_fill_with(1, |_| arg);
            *expr = p.new_expr(
                E::Call {
                    target: from_dot,
                    args: Vec::from_arena_slice(args_slice),
                    can_be_unwrapped_if_unused: E::CallUnwrap::IfUnused,
                    ..Default::default()
                },
                loc,
            );
        }
        js_ast::ExprData::EArray(arr) => work.push(DateTimeLowerContainer::Array(arr)),
        js_ast::ExprData::EObject(obj) => work.push(DateTimeLowerContainer::Object(obj)),
        _ => {}
    }
}

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    /// Whether one of the file's own `import` statements stays. TypeScript drops one whose names are all types.
    fn keeps_import_statement(&self, parts: &[js_ast::Part]) -> bool {
        let mut stmts = parts.iter().flat_map(|part| part.stmts.iter());
        stmts.any(|stmt| {
            let js_ast::StmtData::SImport(import) = stmt.data else {
                return false;
            };
            let record = &self.import_records.items()[import.import_record_index as usize];
            let is_generated_or_dropped = record
                .flags
                .intersects(ImportRecordFlags::IS_INTERNAL | ImportRecordFlags::IS_UNUSED)
                || record.range.is_empty()
                || record.path.namespace == crate::Macro::NAMESPACE;
            if is_generated_or_dropped {
                return false;
            }
            if !self.options.features.trim_unused_imports {
                return true;
            }
            let is_used = |r#ref: js_ast::Ref| {
                let index = r#ref.inner_index() as usize;
                match TYPESCRIPT {
                    true => self.ts_use_counts[index] != 0,
                    false => self.symbols[index].use_count_estimate != 0,
                }
            };
            let default = import.default_name.map(|name| name.ref_);
            let star = (!import.star_name_loc.is_empty()).then_some(import.namespace_ref);
            let items = import.items.iter().map(|item| item.name.ref_);
            let mut names = default.into_iter().chain(star).chain(items).peekable();
            names.peek().is_none() || names.any(is_used)
        })
    }

    /// Whether a statement of the file itself assigns to `module.exports` or `exports`, which an ES module doesn't have.
    fn assigns_commonjs_exports(&self, parts: &[js_ast::Part]) -> bool {
        let stmts = parts.iter().flat_map(|part| part.stmts.iter());
        let mut pending: Vec<Expr> = stmts
            .filter_map(|stmt| match stmt.data {
                js_ast::StmtData::SExpr(statement) => Some(statement.value),
                _ => None,
            })
            .collect();
        while let Some(expr) = pending.pop() {
            let js_ast::ExprData::EBinary(binary) = expr.data else {
                continue;
            };
            if binary.op == js_ast::OpCode::BinComma {
                pending.push(binary.left);
            } else if binary.op.binary_assign_target() == js_ast::AssignTarget::None {
                continue;
            } else if self.is_in_commonjs_exports(binary.left) {
                return true;
            }
            pending.push(binary.right);
        }
        false
    }

    fn is_in_commonjs_exports(&self, mut target: Expr) -> bool {
        loop {
            target = match target.data {
                js_ast::ExprData::EDot(dot) => dot.target,
                js_ast::ExprData::EIndex(index) => index.target,
                js_ast::ExprData::EIdentifier(name) => {
                    return name.ref_.eql(self.module_ref) || name.ref_.eql(self.exports_ref);
                }
                _ => return false,
            };
        }
    }
}

impl<'a, 'log> Parser<'a, 'log> {
    fn _parse<const TS: bool>(
        self,
        host: Option<&'log mut dyn Host>,
        cache: Option<&mut dyn TranspilerCache>,
    ) -> Result<crate::Result<'a>, Error> {
        bun_crash_handler::scoped_action!(bun_crash_handler::Action::Parse(self.source.path.text));

        let Parser {
            options,
            lexer,
            source,
            define,
            bump,
            orig_error_count,
        } = self;

        let p = &mut P::<TS>::init(bump, source, define, lexer, options);
        p.host = host;
        let log_at_start = p.log_position();

        if p.options.features.hot_module_reloading {
            debug_assert!(!p.options.tree_shaking);
        }

        // Instead of doing "should_fold_typescript_constant_expressions or features.minify_syntax"
        // Let's enable this flag file-wide
        if p.options.features.minify_syntax || p.options.features.inlining {
            p.should_fold_typescript_constant_expressions = true;
        }

        // Pre-sized to typical worst-case binary-expression nesting depth.
        p.binary_expression_stack = BumpVec::with_capacity_in(41, p.arena);

        // Consume a leading hashbang comment
        let mut hashbang: &[u8] = b"";
        if p.lexer.token == js_lexer::T::THashbang {
            hashbang = p.lexer.identifier;
            p.lexer.next()?;
        }

        // The first token may already have logged an error; halt before the early returns below.
        if p.log().errors.get() > orig_error_count {
            return Err(crate::Error::SyntaxError);
        }

        // Detect a leading "// @bun" pragma
        if p.options.features.dont_bundle_twice {
            if let Some(pragma) = Self::has_bun_pragma(&source.contents, !hashbang.is_empty()) {
                return Ok(crate::Result::AlreadyBundled(pragma));
            }
        }

        let mut parsed_for_cache: Option<&mut Option<ParsedForCache>> = None;
        // We must check the cache only after we've consumed the hashbang and leading // @bun pragma
        // We don't want to ever put files with `// @bun` into this cache, as that would be wasteful.
        #[cfg(not(target_arch = "wasm32"))]
        if bun_core::feature_flags::RUNTIME_TRANSPILER_CACHE {
            if let Some(cache) = cache {
                // `Path::is_node_module`/`is_jsx_file` live on the resolver
                // `fs::Path` (not the logger stub) — their bodies are inlined here.
                let path = &p.source.path;
                #[cfg(windows)]
                const NM: &[u8] = b"\\node_modules\\";
                #[cfg(not(windows))]
                const NM: &[u8] = b"/node_modules/";
                let name = path.name();
                let is_node_module = strings::last_index_of(name.dir, NM).is_some();
                let is_jsx_file = strings::has_suffix_comptime(name.filename, b".jsx")
                    || strings::has_suffix_comptime(name.filename, b".tsx");
                match cache.get(
                    p.source,
                    &p.options,
                    p.options.jsx.parse && (!is_node_module || is_jsx_file),
                ) {
                    CacheLookup::Hit => return Ok(crate::Result::Cached),
                    CacheLookup::Miss(parsed) => parsed_for_cache = Some(parsed),
                    CacheLookup::Skipped => {}
                }
            }
        }

        // Parse the file in the first pass, but do not bind symbols
        let mut opts = ParseStatementOptions {
            scope: StatementScope::Module,
            allow_directive_prologue: true,
            ..Default::default()
        };
        let mut parse_tracer = bun_core::perf::trace("JSParser::parse");

        // Parsing seems to take around 2x as much time as visiting.
        // Which makes sense.
        // June 4: "Parsing took: 18028000"
        // June 4: "Rest of this took: 8003000"
        let stmts: &'a mut [Stmt] = match p.parse_stmts_up_to(js_lexer::T::TEndOfFile, &mut opts) {
            Ok(s) => s.into_bump_slice_mut(),
            Err(e) => {
                parse_tracer.end();
                if e == crate::Error::StackOverflow {
                    // The lexer location won't be totally accurate, but it's kind of helpful.
                    p.log().add_error(
                        Some(p.source),
                        p.lexer.loc(),
                        b"Maximum call stack size exceeded",
                    );

                    // Return a SyntaxError so that we reuse existing code for handling errors.
                    return Err(crate::Error::SyntaxError);
                }

                return Err(e);
            }
        };

        parse_tracer.end();

        // Halt parsing right here if there were any errors
        // This fixes various conditions that would cause crashes due to the AST being in an invalid state while visiting
        // In a number of situations, we continue to parsing despite errors so that we can report more errors to the user
        //   Example where NOT halting causes a crash: A TS enum with a number literal as a member name
        //     https://discord.com/channels/876711213126520882/876711213126520885/1039325382488371280
        if p.log().errors.get() > orig_error_count {
            return Err(crate::Error::SyntaxError);
        }

        // `keep_directives` leaves each directive where it is written.
        let (directives, stmts): (&'a [Stmt], &'a mut [Stmt]) = if p.options.keep_directives {
            (&[], stmts)
        } else {
            split_directive_prologue(p.arena, stmts)
        };

        // A second guard dropped at end of `_parse` restores the previous action.
        bun_crash_handler::scoped_action!(bun_crash_handler::Action::Visit(source.path.text));

        let mut visit_tracer = bun_core::perf::trace("JSParser::visit");
        p.prepare_for_visit_pass(stmts);
        p.scan_for_hidden_module(stmts);
        for directive in directives {
            p.check_for_legacy_octal_escape(directive.loc);
        }
        if let Some(i) = stmts.iter().rposition(|it| it.data.s_expr().is_some()) {
            p.last_expr_stmt =
                stmts[i].loc.start..stmts.get(i + 1).map_or(i32::MAX, |next| next.loc.start);
        }
        if (p.options.is_entry_point || !p.options.bundle)
            && (p.should_mangle() || p.infers_pure_calls())
        {
            p.keep_last_calls(stmts);
            p.last_calls.sort_numbers();
        }

        if p.options.features.react_compiler.is_enabled() {
            let rc_options = bun_react_compiler::ReactCompilerOptions {
                enabled: true,
                is_dev: p.options.jsx.development,
                parse_test_pragmas: p.options.features.react_compiler_parse_test_pragmas,
                output_mode: p
                    .options
                    .features
                    .react_compiler
                    .is_ssr()
                    .then(|| "ssr".to_owned()),
                ..Default::default()
            };
            let opt_out = bun_react_compiler::has_module_scope_opt_out(directives);
            let import_bindings = bun_react_compiler::collect_import_bindings(
                stmts,
                p.import_records.items(),
                p.symbols.as_slice(),
            );
            p.react_compiler = Some(Box::new(bun_react_compiler::ReactCompilerState::new(
                rc_options,
                opt_out,
                import_bindings,
            )));
        }

        let mut before = BumpVec::<js_ast::Part>::new_in(p.arena);
        let mut after = BumpVec::<js_ast::Part>::new_in(p.arena);
        let mut parts = BumpVec::<js_ast::Part>::with_capacity_in(stmts.len() + 2, p.arena);
        let mut hoisted_mocks = BumpVec::<js_ast::Part>::new_in(p.arena);
        let mut imports_after_hoisted_mocks = BumpVec::<js_ast::Part>::new_in(p.arena);

        if p.options.bundle {
            // The bundler requires a part for generated module wrappers. This
            // part must be at the start as it is referred to by index.
            before.push(js_ast::Part::default());
        }

        // --inspect-brk
        if p.options.features.set_breakpoint_on_first_line {
            let debugger_stmts = p.arena.alloc_slice_fill_with(1, |_| Stmt {
                data: js_ast::StmtData::SDebugger(Default::default()),
                loc: bun_ast::Loc::EMPTY,
            });
            before.push(js_ast::Part {
                stmts: debugger_stmts.into(),
                ..Default::default()
            });
        }

        // When "using" declarations appear at the top level, we change all TDZ
        // variables in the top-level scope into "var" so that they aren't harmed
        // when they are moved into the try/catch statement that lowering will
        // generate.
        //
        // This is necessary because exported function declarations must be hoisted
        // outside of the try/catch statement because they can be evaluated before
        // this module is evaluated due to ESM cross-file function hoisting. And
        // these function bodies might reference anything else in this scope, which
        // must still work when those things are moved inside a try/catch statement.
        //
        // Before:
        //
        //   using foo = get()
        //   export function fn() {
        //     return [foo, new Bar]
        //   }
        //   class Bar {}
        //
        // After ("fn" is hoisted, "Bar" is converted to "var"):
        //
        //   export function fn() {
        //     return [foo, new Bar]
        //   }
        //   try {
        //     var foo = get();
        //     var Bar = class {};
        //   } catch (_) {
        //     ...
        //   } finally {
        //     ...
        //   }
        //
        // This is also necessary because other code might be appended to the code
        // that we're processing and expect to be able to access top-level variables.
        p.will_wrap_module_in_try_catch_for_using = p.should_lower_using_declarations(stmts);
        if p.will_wrap_module_in_try_catch_for_using {
            // `exports.x = ...` only becomes an ES export as a top-level statement.
            p.deoptimize_common_js_named_exports();
        }
        p.scan_for_rebound_exports(stmts);

        // Bind symbols in a second pass over the AST. I started off doing this in a
        // single pass, but it turns out it's pretty much impossible to do this
        // correctly while handling arrow functions because of the grammar
        // ambiguities.
        //
        // Note that top-level lowered "using" declarations disable tree-shaking
        // because we only do tree-shaking on top-level statements and lowering
        // a top-level "using" declaration moves all top-level statements into a
        // nested scope.
        let asks_uses_test_api = cfg!(debug_assertions) || parsed_for_cache.is_some();
        if !p.options.tree_shaking || p.will_wrap_module_in_try_catch_for_using {
            // When tree shaking is disabled, everything comes in a single part
            p.append_part(&mut parts, stmts)?;
        } else {
            let mock_hoist_order =
                if p.options.features.test_role.injects_globals() || asks_uses_test_api {
                    p.plan_mock_hoisting(stmts)
                } else {
                    None
                };

            // Preprocess TypeScript enums to improve code generation. Otherwise
            // uses of an enum before that enum has been declared won't be inlined:
            //
            //   console.log(Foo.FOO) // We want "FOO" to be inlined here
            //   const enum Foo { FOO = 0 }
            //
            // The TypeScript compiler itself contains code with this pattern, so
            // it's important to implement this optimization.

            let arena = p.arena;
            let mut preprocessed_enums: BumpVec<BumpVec<'a, js_ast::Part>> = BumpVec::new_in(arena);
            let mut preprocessed_enum_i: usize = 0;
            if p.has_enum_stmts {
                for stmt in stmts.iter_mut() {
                    if matches!(stmt.data, js_ast::StmtData::SEnum(_)) {
                        p.current_scope.next_child = p.index_of_enum_scope_at(stmt.loc);

                        let mut enum_parts = BumpVec::<js_ast::Part>::new_in(arena);
                        let sliced = arena.alloc_slice_copy(&[*stmt]);
                        p.append_part(&mut enum_parts, sliced)?;
                        preprocessed_enums.push(enum_parts);
                    }
                }
                p.current_scope.next_child = 0;
            }

            // When tree shaking is enabled, each top-level statement is potentially a separate part.
            for (i, stmt) in stmts.iter().enumerate() {
                let moved_parts = match mock_hoist_order.map(|order| order[i]) {
                    Some(MockHoistOrder::BeforeHoisted) => Some(&mut before),
                    Some(MockHoistOrder::Hoisted) => Some(&mut hoisted_mocks),
                    Some(MockHoistOrder::LoweredImport) => Some(&mut imports_after_hoisted_mocks),
                    Some(MockHoistOrder::InPlace) | None => None,
                };
                if let Some(moved_parts) = moved_parts {
                    let sliced = arena.alloc_slice_copy(&[*stmt]);
                    p.append_part(moved_parts, sliced)?;
                    continue;
                }

                match &stmt.data {
                    js_ast::StmtData::SLocal(local) => {
                        if (local.decls.len_u32() as usize) > 1 {
                            for decl in local.decls.slice() {
                                let _local = S::Local {
                                    kind: local.kind,
                                    is_export: local.is_export,
                                    origin: local.origin,
                                    decls: G::DeclList::init_one(*decl),
                                };
                                let new_stmt = p.s(_local, stmt.loc);
                                let sliced = arena.alloc_slice_copy(&[new_stmt]);
                                p.append_part(&mut parts, sliced)?;
                            }
                        } else {
                            let sliced = arena.alloc_slice_copy(&[*stmt]);
                            p.append_part(&mut parts, sliced)?;
                        }
                    }
                    js_ast::StmtData::SImport(_)
                    | js_ast::StmtData::SExportFrom(_)
                    | js_ast::StmtData::SExportStar(_) => {
                        let parts_list = if p.options.bundle {
                            // Move imports (and import-like exports) to the top of the file to
                            // ensure that if they are converted to a require() call, the effects
                            // will take place before any other statements are evaluated.
                            &mut before
                        } else {
                            // If we aren't doing any format conversion, just keep these statements
                            // inline where they were. Exports are sorted so order doesn't matter:
                            // https://262.ecma-international.org/6.0/#sec-module-namespace-exotic-objects.
                            // However, this is likely an aesthetic issue that some people will
                            // complain about. In addition, there are code transformation tools
                            // such as TypeScript and Babel with bugs where the order of exports
                            // in the file is incorrectly preserved instead of sorted, so preserving
                            // the order of exports ourselves here may be preferable.
                            &mut parts
                        };

                        let sliced = arena.alloc_slice_copy(&[*stmt]);
                        p.append_part(parts_list, sliced)?;
                    }

                    js_ast::StmtData::SClass(class) => {
                        // Move class export statements to the top of the file if we can
                        // This automatically resolves some cyclical import issues
                        // https://github.com/kysely-org/kysely/issues/412
                        let should_move = !p.options.bundle && class.class.can_be_moved();

                        let sliced = arena.alloc_slice_copy(&[*stmt]);
                        let appended = p.append_part(&mut parts, sliced)?;

                        if should_move && appended {
                            // `Part` isn't `Copy`; pop+push instead of last+truncate.
                            before.push(parts.pop().expect("infallible: part was appended"));
                        }
                    }
                    js_ast::StmtData::SExportDefault(value) => {
                        // We move export default statements when we can
                        // This automatically resolves some cyclical import issues in packages like luxon
                        // https://github.com/oven-sh/bun/issues/1961
                        let should_move = !p.options.bundle && value.can_be_moved();
                        let sliced = arena.alloc_slice_copy(&[*stmt]);
                        let appended = p.append_part(&mut parts, sliced)?;

                        if should_move && appended {
                            before.push(parts.pop().expect("infallible: part was appended"));
                        }
                    }
                    js_ast::StmtData::SFunction(function)
                        if function.func.name.is_some_and(|name| {
                            p.is_labeled_function_beside_variable(name.ref_)
                        }) =>
                    {
                        let sliced = arena.alloc_slice_copy(&[*stmt]);
                        if p.append_part(&mut parts, sliced)? {
                            before.push(parts.pop().expect("infallible: part was appended"));
                        }
                    }
                    js_ast::StmtData::SEnum(_) => {
                        // `Part` isn't `Clone`; move out the
                        // pre-visited parts instead of `appendSlice`.
                        let enum_parts = core::mem::replace(
                            &mut preprocessed_enums[preprocessed_enum_i],
                            BumpVec::new_in(arena),
                        );
                        for part in enum_parts {
                            parts.push(part);
                        }
                        preprocessed_enum_i += 1;

                        p.current_scope.next_child = p.index_of_enum_scope_at(stmt.loc) + 1;
                    }
                    _ => {
                        let sliced = arena.alloc_slice_copy(&[*stmt]);
                        p.append_part(&mut parts, sliced)?;
                    }
                }
            }
        }

        debug_assert!(p.has_visited_child_scopes());
        visit_tracer.end();

        // If there were errors while visiting, also halt here
        if p.log().errors.get() > orig_error_count {
            return Err(crate::Error::SyntaxError);
        }

        // `perf::Ctx` ends the span in its `Drop` impl — bind it for the rest of `_parse`.
        let _postvisit_tracer = bun_core::perf::trace("JSParser::postvisit");

        if p.import_meta_ref.is_valid() {
            p.warn_about_import_metas();
            let (ref_, loc) = (p.import_meta_ref, bun_ast::Loc::EMPTY);
            let decls = G::DeclList::init_one(G::Decl {
                binding: p.b(B::Identifier { r#ref: ref_ }, loc),
                value: None,
            });
            let local = S::Local {
                decls,
                ..Default::default()
            };
            let mut declared_symbols =
                bun_ast::DeclaredSymbolList::init_capacity(1).expect("unreachable");
            declared_symbols.append_assume_capacity(DeclaredSymbol {
                ref_,
                is_top_level: true,
            });
            before.push(js_ast::Part {
                stmts: p.arena.alloc_slice_copy(&[p.s(local, loc)]).into(),
                declared_symbols,
                can_be_removed_if_unused: true,
                ..Default::default()
            });
        }

        let is_commonjs_by_name =
            matches!(p.options.module_type, options::ModuleType::Cjs) && !p.has_es_module_syntax;
        if p.assigned_var_require.is_valid()
            && p.options.features.allow_runtime
            && (is_commonjs_by_name
                || [p.exports_ref, p.module_ref]
                    .iter()
                    .any(|it| p.symbols[it.inner_index() as usize].use_count_estimate > 0))
        {
            let (ref_, loc) = (p.assigned_var_require, bun_ast::Loc::EMPTY);
            p.record_usage_of_runtime_require();
            let local = S::Local {
                kind: js_ast::LocalKind::KVar,
                decls: G::DeclList::init_one(G::Decl {
                    binding: p.b(B::Identifier { r#ref: ref_ }, loc),
                    value: Some(p.value_for_require(loc)),
                }),
                ..Default::default()
            };
            let mut declared_symbols =
                bun_ast::DeclaredSymbolList::init_capacity(1).expect("unreachable");
            declared_symbols.append_assume_capacity(DeclaredSymbol {
                ref_,
                is_top_level: true,
            });
            before.push(js_ast::Part {
                stmts: p.arena.alloc_slice_copy(&[p.s(local, loc)]).into(),
                declared_symbols,
                symbol_uses: p.take_symbol_uses(),
                ..Default::default()
            });
        }

        let mut uses_dirname =
            p.symbols.as_slice()[p.dirname_ref.inner_index() as usize].use_count_estimate > 0;
        let mut uses_filename =
            p.symbols.as_slice()[p.filename_ref.inner_index() as usize].use_count_estimate > 0;

        // Handle dirname and filename at bundle-time
        // We always inject it at the top of the module
        //
        // This inlines
        //
        //    var __dirname = "foo/bar"
        //    var __filename = "foo/bar/baz.js"
        //
        if p.options.bundle || !p.options.features.commonjs_at_runtime {
            if uses_dirname || uses_filename {
                let count = (uses_dirname as usize) + (uses_filename as usize);
                let mut declared_symbols =
                    bun_ast::DeclaredSymbolList::init_capacity(count).expect("unreachable");
                let decls = p
                    .arena
                    .alloc_slice_fill_with::<G::Decl, _>(count, |_| G::Decl::default());
                if uses_dirname {
                    decls[0] = G::Decl {
                        binding: p.b(
                            B::Identifier {
                                r#ref: p.dirname_ref,
                            },
                            bun_ast::Loc::EMPTY,
                        ),
                        value: Some(p.new_expr(
                            E::String {
                                data: p.source.path.name().dir.into(),
                                ..Default::default()
                            },
                            bun_ast::Loc::EMPTY,
                        )),
                    };
                    declared_symbols.append_assume_capacity(DeclaredSymbol {
                        ref_: p.dirname_ref,
                        is_top_level: true,
                    });
                }
                if uses_filename {
                    decls[uses_dirname as usize] = G::Decl {
                        binding: p.b(
                            B::Identifier {
                                r#ref: p.filename_ref,
                            },
                            bun_ast::Loc::EMPTY,
                        ),
                        value: Some(p.new_expr(
                            E::String {
                                data: p.source.path.text.into(),
                                ..Default::default()
                            },
                            bun_ast::Loc::EMPTY,
                        )),
                    };
                    declared_symbols.append_assume_capacity(DeclaredSymbol {
                        ref_: p.filename_ref,
                        is_top_level: true,
                    });
                }

                let part_stmts = p.arena.alloc_slice_fill_with(1, |_| {
                    p.s(
                        S::Local {
                            kind: js_ast::LocalKind::KVar,
                            decls: {
                                let mut dl = G::DeclList::init_capacity(decls.len());
                                for d in decls.iter_mut() {
                                    dl.append_assume_capacity(core::mem::take(d));
                                }
                                dl
                            },
                            ..Default::default()
                        },
                        bun_ast::Loc::EMPTY,
                    )
                });
                before.push(js_ast::Part {
                    stmts: part_stmts.into(),
                    declared_symbols,
                    tag: bun_ast::PartTag::DirnameFilename,
                    ..Default::default()
                });
                uses_dirname = false;
                uses_filename = false;
            }
        }

        // Finalize referenced-export tracking for `import("str")` /
        // `require("str")`. Several namespace refs may exist for one import
        // record (the synthetic ref from `transpose_import` plus a
        // `const ns = …` / `.then(ns => …)` / `{...rest}` local). A record is
        // fully tracked only when *every* such ref had all its uses accounted
        // for (`use_count_estimate == 0`); the alias set is the union across
        // them. Untracked records get no entry and keep every export.
        if !p
            .imports_to_convert_from_dynamic_import
            .as_slice()
            .is_empty()
        {
            #[derive(Default)]
            struct PerRecord {
                escaped: bool,
                aliases: Vec<bun_ast::StoreStr>,
                items: Vec<bun_ast::ast_result::DynamicImportItem>,
                /// A name is read some other way (a `{...rest}` copy, a local
                /// that stays one), so the call's value must hold it.
                needs_value: bool,
            }
            let mut by_record: bun_collections::ArrayHashMap<u32, PerRecord> = Default::default();
            // A namespace ref is listed once per registration and once per
            // destructure of it; its alias map only needs one walk.
            let mut seen_namespace: bun_collections::HashMap<(bun_ast::Ref, u32), ()> =
                Default::default();
            let arena = p.arena;
            for i in 0..p.imports_to_convert_from_dynamic_import.len() {
                let (ns_ref, import_record_id, scope) = {
                    let d = &p.imports_to_convert_from_dynamic_import[i];
                    (d.namespace.ref_, d.import_record_id, d.scope)
                };
                let escaped = {
                    let symbol = &p.symbols[ns_ref.inner_index() as usize];
                    // `must_not_be_renamed` / `contains_direct_eval` cover
                    // direct `eval()` (or `with`) in scope, which can read the
                    // namespace by name without a tracked property access. A
                    // linked symbol was merged with another declaration (a
                    // hoisted `var`, a parameter), so its own use count says
                    // nothing.
                    let tracked = p.namespace_tracked_uses.get(&ns_ref).copied().unwrap_or(0);
                    // A source-visible local escapes when it has uses nobody
                    // accounted for; the synthetic per-`import()` ref (never
                    // referenced in source) escapes when its one consumer did not.
                    (if p.dynamic_import_namespace_locals.contains_key(&ns_ref) {
                        symbol.use_count_estimate > tracked || tracked == u32::MAX
                    } else {
                        tracked == 0
                    }) || symbol.must_not_be_renamed()
                        || symbol.has_link()
                        || scope.is_some_and(|s| {
                            p.scope_contains_direct_eval.get(s as usize) == Some(&true)
                        })
                        || p.dynamic_import_escaped_records
                            .contains_key(&import_record_id)
                };
                let entry = by_record.get_or_put(import_record_id);
                if !entry.found_existing {
                    *entry.value_ptr = PerRecord::default();
                }
                let rec = entry.value_ptr;
                rec.escaped |= escaped;
                if rec.escaped
                    || seen_namespace
                        .insert((ns_ref, import_record_id), ())
                        .is_some()
                {
                    continue;
                }
                let Some(map) = p.import_items_for_namespace.get(&ns_ref) else {
                    continue;
                };
                for (key, loc_ref) in map.keys().iter().zip(map.values().iter()) {
                    let local = loc_ref.ref_;
                    // A destructured local that is never read does not keep
                    // its export alive — unless it was merged with another
                    // declaration or a direct `eval` can read it by name.
                    if local.is_valid() {
                        let symbol = &p.symbols[local.inner_index() as usize];
                        if symbol.use_count_estimate == 0
                            && !symbol.has_link()
                            && !symbol.must_not_be_renamed()
                        {
                            continue;
                        }
                    }
                    let alias = bun_ast::StoreStr::new(arena.alloc_slice_copy(key));
                    rec.aliases.push(alias);
                    let is_require_marker = p
                        .import_records
                        .items()
                        .get(import_record_id as usize)
                        .is_some_and(|record| crate::p::is_require_marker(record, key));
                    // A read off `ns` (an item already), or a local a pattern
                    // binds. Assigning to either, or reaching the local through
                    // a hoisting merge or a direct `eval`, keeps the read as
                    // written.
                    let is_item = local.is_valid()
                        && !is_require_marker
                        && (p.is_import_item.contains(local)
                            || p.dynamic_import_destructured_locals.contains_key(&local))
                        && !p.symbols[ns_ref.inner_index() as usize].has_been_assigned_to()
                        && p.dynamic_import_namespace_locals
                            .get(&ns_ref)
                            .is_none_or(|records| records.len() == 1)
                        && {
                            let symbol = &p.symbols[local.inner_index() as usize];
                            !symbol.has_been_assigned_to()
                                && !symbol.has_link()
                                && !symbol.must_not_be_renamed()
                                && !p.named_imports.contains(&local)
                        };
                    if is_item {
                        rec.items.push(bun_ast::ast_result::DynamicImportItem {
                            local,
                            alias,
                            namespace_ref: ns_ref,
                        });
                    } else {
                        rec.needs_value = true;
                    }
                }
            }

            for i in 0..by_record.len() {
                let import_record_id = by_record.keys()[i];
                let rec = &mut by_record.values_mut()[i];
                if rec.escaped {
                    continue;
                }
                rec.aliases.shared_sort_by(|a, b| a.slice().cmp(b.slice()));
                rec.aliases.dedup_by(|a, b| a.slice() == b.slice());
                let aliases = arena.alloc_slice_copy(&rec.aliases);
                let items = arena.alloc_slice_copy(&rec.items);
                p.dynamic_import_aliases.put(
                    import_record_id,
                    bun_ast::ast_result::DynamicImportUse {
                        aliases: bun_ast::StoreSlice::new(aliases),
                        items: bun_ast::StoreSlice::new(items),
                        needs_namespace_object: rec.needs_value
                            || p.dynamic_import_needs_object
                                .contains_key(&import_record_id),
                    },
                );
            }
        }

        // This is a workaround for broken module environment checks in packages like lodash-es
        // https://github.com/lodash/lodash/issues/5660
        let mut force_esm = false;

        // Any other use of `module` may replace `module.exports`, which is then no longer `exports`.
        let module_escapes = p.symbols.as_slice()[p.module_ref.inner_index() as usize]
            .use_count_estimate
            > p.module_exports_rewrite_count;
        let may_replace_exports = module_escapes && p.why_es_module().is_none();

        if p.should_unwrap_commonjs_to_esm() {
            if !p.imports_to_convert_from_require.as_slice().is_empty() {
                let all_stmts = p.arena.alloc_slice_fill_with::<Stmt, _>(
                    p.imports_to_convert_from_require.len(),
                    |_| Stmt {
                        loc: bun_ast::Loc::EMPTY,
                        data: js_ast::StmtData::SEmpty(S::Empty {}),
                    },
                );
                before.reserve(p.imports_to_convert_from_require.len());

                let mut remaining_stmts: &mut [Stmt] = all_stmts;

                for i in 0..p.imports_to_convert_from_require.len() {
                    // borrowck — copy out the three Copy fields so the
                    // immutable borrow of `p.imports_to_convert_from_require`
                    // ends before `p.module_scope_mut()` takes `&mut self`.
                    let (ns_ref, ns_loc, import_record_id) = {
                        let deferred_import = &p.imports_to_convert_from_require[i];
                        (
                            deferred_import.namespace.ref_,
                            deferred_import.namespace.loc,
                            deferred_import.import_record_id,
                        )
                    };
                    let (import_part_stmts, rest) = remaining_stmts.split_at_mut(1);
                    remaining_stmts = rest;

                    VecExt::append(&mut p.module_scope_mut().generated, ns_ref);

                    import_part_stmts[0] = Stmt::alloc(
                        S::Import {
                            star_name_loc: ns_loc,
                            import_record_index: import_record_id,
                            namespace_ref: ns_ref,
                            default_name: None,
                            items: bun_ast::StoreSlice::EMPTY,
                            is_single_line: false,
                        },
                        ns_loc,
                    );
                    let mut declared_symbols =
                        bun_ast::DeclaredSymbolList::init_capacity(1).expect("unreachable");
                    declared_symbols.append_assume_capacity(DeclaredSymbol {
                        ref_: ns_ref,
                        is_top_level: true,
                    });
                    before.push(js_ast::Part {
                        stmts: import_part_stmts.into(),
                        declared_symbols,
                        tag: bun_ast::PartTag::ImportToConvertFromRequire,
                        // This part has a single symbol, so it may be removed if unused.
                        can_be_removed_if_unused: true,
                        ..Default::default()
                    });
                }
                debug_assert!(remaining_stmts.is_empty());
            }

            if p.commonjs_named_exports.count() > 0 {
                // borrowck — `deoptimize_commonjs_named_exports` mut-borrows
                // `self`, so the `values()`/`keys()` slices are read once into locals.
                let export_names_len = p.commonjs_named_exports.keys().len();
                let first_export_ref_loc = p.commonjs_named_exports.values()[0].loc_ref.loc;
                let export_refs_len = p.commonjs_named_exports.values().len();

                'break_optimize: {
                    if !p.commonjs_named_exports_deoptimized {
                        let mut needs_decl_count: usize = 0;
                        for export_ref in p.commonjs_named_exports.values().iter() {
                            needs_decl_count += export_ref.needs_decl as usize;
                        }
                        // This is a workaround for packages which have broken ESM checks
                        // If they never actually assign to exports.foo, only check for it
                        // and the package specifies type "module"
                        // and the package uses ESM syntax
                        // We should just say
                        // You're ESM and lying about it.
                        if p.options.module_type == options::ModuleType::Esm
                            || p.has_es_module_syntax
                        {
                            if needs_decl_count == export_names_len {
                                force_esm = true;
                                break 'break_optimize;
                            }
                        }

                        let uses_arguments = p
                            .module_scope()
                            .members
                            .get(b"arguments".as_slice())
                            .is_some();
                        if needs_decl_count > 0
                            || p.has_top_level_function_merged_with_var
                            // These need the wrapper
                            || p.has_top_level_return
                            || uses_arguments
                            || module_escapes
                        {
                            p.deoptimize_commonjs_named_exports();
                        }
                    }
                }

                if p.commonjs_named_exports_deoptimized {
                    // They are printed as `exports.name` again
                    p.symbols.as_mut_slice()[p.exports_ref.inner_index() as usize]
                        .use_count_estimate += export_refs_len as u32;
                } else if p.esm_export_keyword.len == 0 {
                    p.esm_export_keyword.loc = first_export_ref_loc;
                    p.esm_export_keyword.len = 5;
                }
            }
        }

        p.commonjs_module_exports_assigned_deoptimized |= may_replace_exports && !force_esm;

        if parts.len() < 4 && parts.len() > 0 && p.options.features.unwrap_commonjs_to_esm {
            // Specially handle modules shaped like this:
            //
            //   CommonJS:
            //
            //    if (process.env.NODE_ENV === 'production')
            //         module.exports = require('./foo.prod.js')
            //     else
            //         module.exports = require('./foo.dev.js')
            //
            // Find the part containing the actual module.exports = require() statement,
            // skipping over parts that only contain comments, directives, and empty statements.
            // This handles files like:
            //
            //    /*!
            //     * express
            //     * MIT Licensed
            //     */
            //    'use strict';
            //    module.exports = require('./lib/express');
            //
            // When tree-shaking is enabled, each statement becomes its own part, so we need
            // to look across all parts to find the single meaningful statement.
            struct StmtAndPart {
                stmt: Stmt,
                part_idx: usize,
            }
            let stmt_and_part: Option<StmtAndPart> = 'brk: {
                let mut found: Option<StmtAndPart> = None;
                for (part_idx, part) in parts.iter().enumerate() {
                    // `Part.stmts` is a `StoreSlice<Stmt>` (arena-owned). It is
                    // only ever populated from bump-allocated slices in this fn.
                    for s in part.stmts.iter() {
                        match s.data {
                            js_ast::StmtData::SComment(_)
                            | js_ast::StmtData::SDirective(_)
                            | js_ast::StmtData::SEmpty(_) => continue,
                            _ => {
                                // If we already found a non-trivial statement, there's more than one
                                if found.is_some() {
                                    break 'brk None;
                                }
                                found = Some(StmtAndPart { stmt: *s, part_idx });
                            }
                        }
                    }
                }
                found
            };
            if let Some(found) = stmt_and_part {
                let stmt = found.stmt;
                let part = &mut parts[found.part_idx];
                if p.symbols.as_slice()[p.module_ref.inner_index() as usize].use_count_estimate == 1
                {
                    if let js_ast::StmtData::SExpr(s_expr) = &stmt.data {
                        let value: Expr = s_expr.value;

                        if let js_ast::ExprData::EBinary(bin) = &value.data {
                            let left = bin.left;
                            let right = bin.right;
                            if bin.op == js_ast::op::Code::BinAssign
                                && matches!(&left.data, js_ast::ExprData::EDot(d)
                                    if d.name == b"exports"
                                        && matches!(&d.target.data, js_ast::ExprData::EIdentifier(id)
                                            if id.ref_.eql(p.module_ref)))
                            {
                                let redirect_import_record_index: Option<u32> = 'inner_brk: {
                                    // general case:
                                    //
                                    //      module.exports = require("foo");
                                    //
                                    if let js_ast::ExprData::ERequireString(req) = &right.data {
                                        break 'inner_brk Some(req.import_record_index);
                                    }

                                    // special case: a module for us to unwrap
                                    //
                                    //      module.exports = require("react/jsx-runtime")
                                    //                       ^ was converted into:
                                    //
                                    //      import * as Foo from 'bar';
                                    //      module.exports = Foo;
                                    //
                                    // This is what fixes #3537
                                    if let js_ast::ExprData::EIdentifier(id) = &right.data {
                                        if p.import_records.len() == 1
                                            && p.imports_to_convert_from_require.len() == 1
                                            && p.imports_to_convert_from_require.as_slice()[0]
                                                .namespace
                                                .ref_
                                                .eql(id.ref_)
                                        {
                                            // We know it's 0 because there is only one import in the whole file
                                            // so that one import must be the one we're looking for
                                            break 'inner_brk Some(0);
                                        }
                                    }

                                    None
                                };
                                // The importer would not throw for a path that isn't found.
                                let can_be_missing = |id: u32| {
                                    (p.import_records.items()[id as usize].flags)
                                        .contains(bun_ast::ImportRecordFlags::WAS_ALIASED_REQUIRE)
                                };
                                if let Some(id) = redirect_import_record_index
                                    && !p.options.is_entry_point
                                    && !can_be_missing(id)
                                {
                                    part.symbol_uses = Default::default();
                                    return Ok(crate::Result::Ast(Box::new(js_ast::Ast {
                                        import_records: p.import_records.move_to_baby_list(p.arena),
                                        redirect_import_record_index: Some(id),
                                        named_imports: core::mem::take(&mut p.named_imports),
                                        named_exports: core::mem::take(&mut p.named_exports),
                                        ..js_ast::Ast::empty_in(p.arena)
                                    })));
                                }
                            }
                        }
                    }
                }
            }
        }

        // `checkDCE(); module.exports = require('./cjs/...')` (react-dom/index.js in production).
        // The unwrapped require() is already an `import * as ns`, so `export * from` replaces
        // the assignment and the file needs no wrapper (`convert_stmts_for_chunk` undoes it).
        if p.options.features.unwrap_commonjs_to_esm
            && p.unwrap_all_requires
            && !p.is_module_initialized
            && !p.options.is_entry_point
            && !p.has_es_module_syntax
            && p.commonjs_named_exports.count() == 0
            && !p.has_top_level_return
            && !p.has_with_scope
            && !p.has_top_level_function_merged_with_var
            && p.symbols.as_slice()[p.module_ref.inner_index() as usize].use_count_estimate == 1
            && p.symbols.as_slice()[p.exports_ref.inner_index() as usize].use_count_estimate == 0
        {
            struct ModuleExportsOfNamespace {
                part_idx: usize,
                stmt_idx: usize,
                /// `checkDCE(), module.exports = ns` (the `if` block folded by
                /// minification): the operand before the assignment.
                leading: Option<Expr>,
                assign_loc: bun_ast::Loc,
                namespace_ref: js_ast::Ref,
                import_record_index: u32,
            }

            let found: Option<ModuleExportsOfNamespace> = 'search: {
                for (part_idx, part) in parts.iter().enumerate() {
                    for (stmt_idx, stmt) in part.stmts.iter().enumerate() {
                        let js_ast::StmtData::SExpr(s_expr) = &stmt.data else {
                            continue;
                        };
                        let value: Expr = s_expr.value;
                        let (leading, assign): (Option<Expr>, Expr) = match value.data {
                            js_ast::ExprData::EBinary(bin)
                                if bin.op == js_ast::op::Code::BinComma =>
                            {
                                (Some(bin.left), bin.right)
                            }
                            _ => (None, value),
                        };
                        let js_ast::ExprData::EBinary(bin) = assign.data else {
                            continue;
                        };
                        if bin.op != js_ast::op::Code::BinAssign
                            || !matches!(&bin.left.data, js_ast::ExprData::EDot(d)
                                if d.name == b"exports"
                                    && matches!(&d.target.data, js_ast::ExprData::EIdentifier(id)
                                        if id.ref_.eql(p.module_ref)))
                        {
                            continue;
                        }
                        let js_ast::ExprData::EIdentifier(id) = &bin.right.data else {
                            continue;
                        };
                        let Some(deferred) = p
                            .imports_to_convert_from_require
                            .iter()
                            .find(|deferred| deferred.namespace.ref_.eql(id.ref_))
                        else {
                            continue;
                        };
                        break 'search Some(ModuleExportsOfNamespace {
                            part_idx,
                            stmt_idx,
                            leading,
                            assign_loc: assign.loc,
                            namespace_ref: id.ref_,
                            import_record_index: deferred.import_record_id,
                        });
                    }
                }
                None
            };

            if let Some(found) = found {
                let part = &mut parts[found.part_idx];
                let stmt_loc = part.stmts.slice()[found.stmt_idx].loc;

                // Like `s_export_star`: the export star declares its own namespace symbol.
                let name = p.load_name_from_ref(found.namespace_ref);
                let export_star_ref = p.new_symbol(js_ast::symbol::Kind::Other, name);
                VecExt::append(&mut p.module_scope_mut().generated, export_star_ref);
                part.declared_symbols.append(DeclaredSymbol {
                    ref_: export_star_ref,
                    is_top_level: true,
                })?;

                part.stmts = {
                    let old_stmts: &[Stmt] = part.stmts.slice();
                    let mut new_stmts =
                        BumpVec::<Stmt>::with_capacity_in(old_stmts.len() + 1, p.arena);
                    new_stmts.extend_from_slice(&old_stmts[..found.stmt_idx]);
                    if let Some(leading) = found.leading {
                        new_stmts.push(Stmt::alloc(
                            S::SExpr {
                                value: leading,
                                does_not_affect_tree_shaking: false,
                            },
                            stmt_loc,
                        ));
                    }
                    new_stmts.push(Stmt::alloc(
                        S::ExportStar {
                            import_record_index: found.import_record_index,
                            namespace_ref: export_star_ref,
                            alias: None,
                        },
                        found.assign_loc,
                    ));
                    new_stmts.extend_from_slice(&old_stmts[found.stmt_idx + 1..]);
                    bun_ast::StoreSlice::from_bump(new_stmts)
                };

                // The assignment was the only use of `module` and one use of `ns`.
                let _ = part.symbol_uses.swap_remove(&p.module_ref);
                p.symbols.as_mut_slice()[p.module_ref.inner_index() as usize].use_count_estimate =
                    0;
                match part.symbol_uses.get_mut(&found.namespace_ref) {
                    Some(uses) if uses.count_estimate() > 1 => uses.subtract(1),
                    _ => {
                        let _ = part.symbol_uses.swap_remove(&found.namespace_ref);
                    }
                }
                let ns_symbol =
                    &mut p.symbols.as_mut_slice()[found.namespace_ref.inner_index() as usize];
                ns_symbol.use_count_estimate = ns_symbol.use_count_estimate.saturating_sub(1);
                let ns_is_unused = ns_symbol.use_count_estimate == 0
                    && !p
                        .import_items_for_namespace
                        .get(&found.namespace_ref)
                        .is_some_and(|items| items.count() > 0);
                if ns_is_unused {
                    // Drop the unused `import * as ns` part, keeping the other imports in order.
                    if let Some(i) = before.iter().position(|before_part| {
                        before_part.tag == bun_ast::PartTag::ImportToConvertFromRequire
                            && before_part
                                .declared_symbols
                                .refs()
                                .iter()
                                .any(|declared| declared.eql(found.namespace_ref))
                    }) {
                        let _ = before.remove(i);
                    }
                }

                if p.esm_export_keyword.len == 0 {
                    p.esm_export_keyword.loc = stmt_loc;
                    p.esm_export_keyword.len = 5;
                }
            }
        }

        // Analyze cross-part dependencies for tree shaking and code splitting.
        // The if/else-if/else-match below exhaustively assigns this on every path.
        let mut exports_kind: js_ast::ExportsKind;
        let exports_ref_usage_count =
            p.symbols.as_slice()[p.exports_ref.inner_index() as usize].use_count_estimate;
        let uses_exports_ref = exports_ref_usage_count > 0;

        if uses_exports_ref && p.commonjs_named_exports.count() > 0 && !force_esm {
            p.deoptimize_commonjs_named_exports();
        }

        let uses_module_ref =
            p.symbols.as_slice()[p.module_ref.inner_index() as usize].use_count_estimate > 0;

        let mut wrap_mode: WrapMode = WrapMode::None;
        // Checked after `to_ast`, which marks TypeScript type-only imports unused.
        let mut reject_import_statements = false;

        if p.is_deoptimized_commonjs() {
            exports_kind = js_ast::ExportsKind::Cjs;
        } else if p.esm_export_keyword.len > 0 || p.top_level_await_keyword.len > 0 {
            exports_kind = js_ast::ExportsKind::Esm;
        } else if (uses_exports_ref || uses_module_ref)
            && p.options.features.commonjs_at_runtime
            && !p.has_top_level_return
            && !p.has_with_scope
            && [&before, &parts, &imports_after_hoisted_mocks]
                .iter()
                .any(|parts| p.keeps_import_statement(parts))
            && !p.assigns_commonjs_exports(&parts)
        {
            // An `import` statement makes the file an ES module, where `module` and `exports` are ordinary names:
            // a file for several module systems asks for `typeof module` first.
            exports_kind = js_ast::ExportsKind::Esm;
        } else if uses_exports_ref || uses_module_ref || p.has_top_level_return || p.has_with_scope
        {
            exports_kind = js_ast::ExportsKind::Cjs;
            if p.options.features.commonjs_at_runtime {
                wrap_mode = WrapMode::BunCommonjs;
                reject_import_statements = true;
            }
        } else {
            match p.options.module_type {
                // ".cjs" or ".cts" or ("type: commonjs" and (".js" or ".jsx" or ".ts" or ".tsx"))
                options::ModuleType::Cjs => {
                    // There are no commonjs-only features used (require is allowed in ESM)
                    debug_assert!(
                        !uses_exports_ref
                            && !uses_module_ref
                            && !p.has_top_level_return
                            && !p.has_with_scope
                    );
                    // Use ESM if the file has ES module syntax (import)
                    exports_kind = if p.has_es_module_syntax {
                        js_ast::ExportsKind::Esm
                    } else {
                        js_ast::ExportsKind::Cjs
                    };
                }
                options::ModuleType::Esm => {
                    exports_kind = js_ast::ExportsKind::Esm;
                }
                options::ModuleType::Unknown => {
                    // Divergence from esbuild and Node.js: we default to ESM
                    // when there are no exports.
                    //
                    // However, this breaks certain packages.
                    // For example, the checkpoint-client used by
                    // Prisma does an eval("__dirname") but does not export
                    // anything.
                    //
                    // If they use an import statement, we say it's ESM because that's not allowed in CommonJS files.
                    let uses_any_import_statements = 'brk: {
                        for import_record in p.import_records.items() {
                            if import_record.flags.intersects(
                                ImportRecordFlags::IS_INTERNAL | ImportRecordFlags::IS_UNUSED,
                            ) {
                                continue;
                            }
                            if import_record.kind == bun_ast::ImportKind::Stmt {
                                break 'brk true;
                            }
                        }

                        false
                    };

                    if uses_any_import_statements {
                        exports_kind = js_ast::ExportsKind::Esm;
                    }
                    // Otherwise, if they use CommonJS features its CommonJS.
                    // If you add a 'use strict'; at the top, you probably meant CommonJS because "use strict"; does nothing in ESM.
                    else if p.symbols.as_slice()[p.require_ref.inner_index() as usize]
                        .use_count_estimate
                        > 0
                        || uses_dirname
                        || uses_filename
                        || (!p.options.bundle
                            && p.module_scope().strict_mode
                                == bun_ast::StrictModeKind::ExplicitStrictMode)
                    {
                        exports_kind = js_ast::ExportsKind::Cjs;
                    } else {
                        // If unknown, we default to ESM
                        exports_kind = js_ast::ExportsKind::Esm;
                    }
                }
            }

            if exports_kind == js_ast::ExportsKind::Cjs && p.options.features.commonjs_at_runtime {
                wrap_mode = WrapMode::BunCommonjs;
            }
        }

        // "var require = require || fn" was taken for the `require` of the CommonJS wrapper. Only now it is known
        // whether the file gets one for another reason. If not, start again with `fn`.
        if p.leaves_out_var_require
            && p.reassignments.has_var_require_with_fallback
            && p.options.module_type != options::ModuleType::Cjs
            && !(exports_kind == js_ast::ExportsKind::Cjs
                && (p.is_deoptimized_commonjs()
                    || uses_exports_ref
                    || uses_module_ref
                    || p.has_top_level_return
                    || p.has_with_scope))
        {
            p.restore_log(log_at_start);
            let mut options = core::mem::replace(
                &mut p.options,
                Options::init(Default::default(), options::Loader::Js),
            );
            options.is_without_commonjs_wrapper = true;
            return Parser::init(options, p.log(), source, define, bump)?
                ._parse::<TS>(p.host.take(), None);
        }

        if reject_import_statements {
            p.reject_eager_import_meta_globs();
        }
        // Glob imports go before the file's own imports, whether or not they're lowered.
        let mut lowered_glob_imports = BumpVec::<js_ast::Part>::new_in(p.arena);
        for stmt in core::mem::replace(&mut p.import_meta_glob_imports, BumpVec::new_in(p.arena)) {
            let is_lowered = !(hoisted_mocks.is_empty() && imports_after_hoisted_mocks.is_empty())
                && matches!(
                    stmt.data,
                    js_ast::StmtData::SImport(import)
                        if matches!(
                            p.plan_import(&import, &Default::default()),
                            MockHoistOrder::LoweredImport
                        )
                );
            let sliced = p.arena.alloc_slice_copy(&[stmt]);
            p.append_part(
                if is_lowered {
                    &mut lowered_glob_imports
                } else {
                    &mut before
                },
                sliced,
            )?;
        }
        lowered_glob_imports.append(&mut imports_after_hoisted_mocks);
        let mut imports_after_hoisted_mocks = lowered_glob_imports;
        if let Some(stmt) = p.import_meta_glob_definition() {
            before.insert(
                0,
                js_ast::Part {
                    stmts: p.arena.alloc_slice_copy(&[stmt]).into(),
                    ..Default::default()
                },
            );
        }

        // Handle dirname and filename at runtime.
        //
        // If we reach this point, it means:
        //
        // 1) we are building an ESM file that uses __dirname or __filename
        // 2) we are targeting bun's runtime.
        // 3) we are not bundling.
        //
        if exports_kind == js_ast::ExportsKind::Esm && (uses_dirname || uses_filename) {
            debug_assert!(!p.options.bundle);
            let count = (uses_dirname as usize) + (uses_filename as usize);
            let mut declared_symbols =
                bun_ast::DeclaredSymbolList::init_capacity(count).expect("unreachable");
            let decls = p
                .arena
                .alloc_slice_fill_with::<G::Decl, _>(count, |_| G::Decl::default());
            if uses_dirname {
                // var __dirname = import.meta
                let import_meta = p.new_expr(E::ImportMeta {}, bun_ast::Loc::EMPTY);
                decls[0] = G::Decl {
                    binding: p.b(
                        B::Identifier {
                            r#ref: p.dirname_ref,
                        },
                        bun_ast::Loc::EMPTY,
                    ),
                    value: Some(p.new_expr(
                        E::Dot {
                            name: b"dir".into(),
                            name_loc: bun_ast::Loc::EMPTY,
                            target: import_meta,
                            ..Default::default()
                        },
                        bun_ast::Loc::EMPTY,
                    )),
                };
                declared_symbols.append_assume_capacity(DeclaredSymbol {
                    ref_: p.dirname_ref,
                    is_top_level: true,
                });
            }
            if uses_filename {
                // var __filename = import.meta.path
                let import_meta = p.new_expr(E::ImportMeta {}, bun_ast::Loc::EMPTY);
                decls[uses_dirname as usize] = G::Decl {
                    binding: p.b(
                        B::Identifier {
                            r#ref: p.filename_ref,
                        },
                        bun_ast::Loc::EMPTY,
                    ),
                    value: Some(p.new_expr(
                        E::Dot {
                            name: b"path".into(),
                            name_loc: bun_ast::Loc::EMPTY,
                            target: import_meta,
                            ..Default::default()
                        },
                        bun_ast::Loc::EMPTY,
                    )),
                };
                declared_symbols.append_assume_capacity(DeclaredSymbol {
                    ref_: p.filename_ref,
                    is_top_level: true,
                });
            }

            let part_stmts = p.arena.alloc_slice_fill_with(1, |_| {
                p.s(
                    S::Local {
                        kind: js_ast::LocalKind::KVar,
                        decls: {
                            let mut dl = G::DeclList::init_capacity(decls.len());
                            for d in decls.iter_mut() {
                                dl.append_assume_capacity(core::mem::take(d));
                            }
                            dl
                        },
                        ..Default::default()
                    },
                    bun_ast::Loc::EMPTY,
                )
            });
            before.push(js_ast::Part {
                stmts: part_stmts.into(),
                declared_symbols,
                tag: bun_ast::PartTag::DirnameFilename,
                ..Default::default()
            });
        }

        if exports_kind == js_ast::ExportsKind::Esm
            && p.commonjs_named_exports.count() > 0
            && !p.unwrap_all_requires
            && !force_esm
        {
            exports_kind = js_ast::ExportsKind::EsmWithDynamicFallbackFromCjs;
        }

        // Must run before the globals' import record is added below, because only `bun test` adds it.
        let uses_test_api = asks_uses_test_api && p.uses_test_api();
        let imports_vitest = uses_test_api && p.imports_vitest();

        // Auto inject jest globals into the test file
        'outer: {
            if !p.options.features.test_role.injects_globals() {
                break 'outer;
            }

            // A file that imports a test module keeps any global that a script put on `globalThis` itself.
            let left_alone = if p
                .import_records
                .items()
                .iter()
                .any(|record| bun_ast::import_record::is_test_module(record.path.text))
            {
                p.options.features.own_test_globals
            } else {
                0
            };
            let mut used = bun_alloc::vec_from_iter_in(
                Jest::GLOBALS
                    .iter()
                    .copied()
                    .zip(p.jest.refs)
                    .enumerate()
                    .filter(|(index, (_, global))| {
                        left_alone & (1 << index) == 0
                            && global.is_valid()
                            && p.symbols.as_slice()[global.inner_index() as usize]
                                .use_count_estimate
                                > 0
                    })
                    .map(|(_, used)| used),
                p.arena,
            );

            let import_path: &'static [u8] = if p.has_globals_of_vitest() {
                used.retain(|(name, _)| !Jest::is_of_bun_only(name));
                b"vitest"
            } else {
                used.retain(|(name, _)| !Jest::is_of_vitest_only(name));
                b"bun:test"
            };
            if used.is_empty() {
                break 'outer;
            }
            p.did_apply_test_feature = true;

            let mut declared_symbols = bun_ast::DeclaredSymbolList::default();
            declared_symbols.ensure_total_capacity(used.len())?;

            // For CommonJS modules, use require instead of import
            if exports_kind == js_ast::ExportsKind::Cjs {
                let import_record_id = p.add_import_record(
                    bun_ast::ImportKind::Require,
                    bun_ast::Loc::EMPTY,
                    import_path,
                );

                // Create object binding pattern for destructuring
                let mut properties = BumpVec::<B::Property>::with_capacity_in(used.len(), p.arena);
                for &(symbol_name, r) in used.iter() {
                    let key = p.new_expr(
                        E::String {
                            data: symbol_name.as_bytes().into(),
                            ..Default::default()
                        },
                        bun_ast::Loc::EMPTY,
                    );
                    let value = p.b(B::Identifier { r#ref: r }, bun_ast::Loc::EMPTY);
                    properties.push(B::Property {
                        flags: bun_ast::flags::PROPERTY_NONE,
                        key,
                        value,
                        default_value: None,
                    });
                    declared_symbols.append_assume_capacity(DeclaredSymbol {
                        ref_: r,
                        is_top_level: true,
                    });
                }
                let properties = bun_ast::StoreSlice::from_bump(properties);

                // Create: const { test, expect, ... } = require("bun:test")
                let binding = p.b(
                    B::Object {
                        properties,
                        is_single_line: false,
                        close_brace_loc: bun_ast::Loc::EMPTY,
                    },
                    bun_ast::Loc::EMPTY,
                );
                let value = p.new_expr(
                    E::RequireString {
                        import_record_index: import_record_id,
                        ..Default::default()
                    },
                    bun_ast::Loc::EMPTY,
                );
                let mut decls = G::DeclList::init_capacity(1);
                decls.append_assume_capacity(G::Decl {
                    binding,
                    value: Some(value),
                });

                let local_stmt = p.s(
                    S::Local {
                        kind: js_ast::LocalKind::KConst,
                        decls,
                        ..Default::default()
                    },
                    bun_ast::Loc::EMPTY,
                );
                let part_stmts = p.arena.alloc_slice_fill_with(1, |_| local_stmt);

                before.push(js_ast::Part {
                    stmts: part_stmts.into(),
                    declared_symbols,
                    import_record_indices: js_ast::PartImportRecordIndices::init_one(
                        import_record_id,
                    ),
                    tag: bun_ast::PartTag::BunTest,
                    ..Default::default()
                });
            } else {
                let import_record_id = p.add_import_record(
                    bun_ast::ImportKind::Stmt,
                    bun_ast::Loc::EMPTY,
                    import_path,
                );

                // For ESM modules, use import statement
                let mut clauses =
                    BumpVec::<js_ast::ClauseItem>::with_capacity_in(used.len(), p.arena);
                for &(symbol_name, r) in used.iter() {
                    clauses.push(js_ast::ClauseItem {
                        name: js_ast::LocRef {
                            ref_: r,
                            loc: bun_ast::Loc::EMPTY,
                        },
                        alias: js_ast::StoreStr::new(symbol_name.as_bytes()),
                        alias_loc: bun_ast::Loc::EMPTY,
                        original_name: js_ast::StoreStr::new(b""),
                    });
                    declared_symbols.append_assume_capacity(DeclaredSymbol {
                        ref_: r,
                        is_top_level: true,
                    });
                }
                let clauses = bun_ast::StoreSlice::from_bump(clauses);

                let namespace_ref = p.declare_symbol(
                    js_ast::symbol::Kind::Unbound,
                    bun_ast::Loc::EMPTY,
                    b"bun_test_import_namespace_for_internal_use_only",
                );
                let import_stmt = p.s(
                    S::Import {
                        namespace_ref,
                        items: clauses,
                        import_record_index: import_record_id,
                        default_name: None,
                        star_name_loc: bun_ast::Loc::EMPTY,
                        is_single_line: false,
                    },
                    bun_ast::Loc::EMPTY,
                );

                let part_stmts = p.arena.alloc_slice_fill_with(1, |_| import_stmt);
                before.push(js_ast::Part {
                    stmts: part_stmts.into(),
                    declared_symbols,
                    import_record_indices: js_ast::PartImportRecordIndices::init_one(
                        import_record_id,
                    ),
                    tag: bun_ast::PartTag::BunTest,
                    ..Default::default()
                });
            }
        }

        // An import statement can't stand in the function that wraps a CommonJS module.
        // The dev server converts the one of the runtime by itself.
        let (runtime_import_kind, import_kind) = if wrap_mode == WrapMode::BunCommonjs {
            (bun_ast::ImportKind::Require, bun_ast::ImportKind::Require)
        } else if p.options.features.hot_module_reloading
            && exports_kind == js_ast::ExportsKind::Cjs
        {
            (bun_ast::ImportKind::Stmt, bun_ast::ImportKind::Require)
        } else {
            (bun_ast::ImportKind::Stmt, bun_ast::ImportKind::Stmt)
        };

        if p.has_called_runtime {
            let mut runtime_imports: [u8; RuntimeImports::ALL.len()] =
                [0; RuntimeImports::ALL.len()];
            let mut iter = p.runtime_imports.iter();
            let mut i: usize = 0;
            while let Some(entry) = iter.next() {
                runtime_imports[i] = u8::try_from(entry.key).expect("int cast");
                i += 1;
            }

            bun_collections::index_sort::sort_slice_unstable_by(
                &mut runtime_imports[0..i],
                |a, b| {
                    RuntimeImports::ALL_SORTED_INDEX[*a as usize]
                        .cmp(&RuntimeImports::ALL_SORTED_INDEX[*b as usize])
                },
            );

            if i > 0 {
                let imports: Vec<(&'static [u8], js_ast::Ref)> = runtime_imports[0..i]
                    .iter()
                    .map(|&key| {
                        let symbol = p.runtime_imports.get(key as usize).expect("unreachable");
                        (RuntimeImports::ALL[key as usize], symbol)
                    })
                    .collect();
                p.generate_import_stmt(
                    RuntimeImports::NAME,
                    &imports,
                    &mut before,
                    runtime_import_kind,
                    b"import_",
                    js_ast::PartTag::Runtime,
                )
                .expect("unreachable");
            }
        }

        // handle new way to do automatic JSX imports which fixes symbol collision issues
        if p.options.jsx.parse
            && p.options.features.auto_import_jsx
            && p.options.jsx.runtime == options::JSX::Runtime::Automatic
        {
            // `generate_import_stmt` takes `import_path: &'a [u8]`, so the Pragma-owned `Box<[u8]>`
            // paths are copied into the bump arena.
            let import_source: &'a [u8] = p.arena.alloc_slice_copy(p.options.jsx.import_source());
            let package_name: &'a [u8] = p.arena.alloc_slice_copy(&p.options.jsx.package_name);
            let with_symbols = |names: &[&'static [u8]]| -> Vec<(&'static [u8], js_ast::Ref)> {
                names
                    .iter()
                    .map(|&name| (name, p.jsx_imports.get(name).expect("unreachable")))
                    .collect()
            };

            let mut buf: [&'static [u8]; 3] = [b"", b"", b""];
            let runtime_imports = with_symbols(p.jsx_imports.runtime_import_names(&mut buf));
            let source_imports = with_symbols(p.jsx_imports.source_import_names());

            if !runtime_imports.is_empty() {
                p.generate_import_stmt(
                    import_source,
                    &runtime_imports,
                    &mut before,
                    import_kind,
                    b"",
                    js_ast::PartTag::JsxImport,
                )
                .expect("unreachable");
            }

            if !source_imports.is_empty() {
                p.generate_import_stmt(
                    package_name,
                    &source_imports,
                    &mut before,
                    import_kind,
                    b"",
                    js_ast::PartTag::JsxImport,
                )
                .expect("unreachable");
            }
        }

        if !p.chai_imports.0.is_empty() {
            let chai_imports = core::mem::take(&mut p.chai_imports);
            p.generate_import_stmt(
                b"chai",
                &chai_imports.0,
                &mut before,
                import_kind,
                b"import_",
                js_ast::PartTag::None,
            )
            .expect("unreachable");
        }

        if p.server_components_wrap_ref.is_valid() {
            let fw = p.options.framework.unwrap_or_else(|| {
                panic!("server components requires a framework configured, but none was set")
            });
            let sc = fw.server_components.as_ref().unwrap();
            p.generate_react_refresh_import(
                &mut before,
                &sc.server_runtime_import[..],
                &[crate::p::ReactRefreshImportClause {
                    name: &sc.server_register_client_reference[..],
                    r#ref: p.server_components_wrap_ref,
                    enabled: true,
                }],
            )?;
        }

        if let Some(rc_state) = p.react_compiler.take() {
            let mut rc_stmts: Vec<Stmt> = Vec::new();
            let result = bun_react_compiler::finish(
                *rc_state,
                &mut crate::react_compiler_host::ReactCompilerHost::new(p),
                &mut rc_stmts,
            );
            if let bun_react_compiler::CompileOutput::Error { error, .. } = result {
                p.log().add_range_error_fmt(
                    Some(p.source),
                    bun_ast::Range::NONE,
                    format_args!("React Compiler: {error}"),
                );
            }
            if !rc_stmts.is_empty() {
                let mut declared_symbols = bun_ast::DeclaredSymbolList::default();
                let mut import_record_indices: js_ast::PartImportRecordIndices =
                    bun_alloc::AstAlloc::vec();
                for stmt in &rc_stmts {
                    match &stmt.data {
                        js_ast::StmtData::SImport(import) => {
                            import_record_indices.push(import.import_record_index);
                            declared_symbols.append(DeclaredSymbol {
                                ref_: import.namespace_ref,
                                is_top_level: true,
                            })?;
                            for item in import.items.iter() {
                                declared_symbols.append(DeclaredSymbol {
                                    ref_: item.name.ref_,
                                    is_top_level: true,
                                })?;
                                p.is_import_item.insert(item.name.ref_);
                                p.named_imports.put(
                                    item.name.ref_,
                                    js_ast::NamedImport {
                                        alias: Some(item.alias),
                                        alias_loc: item.alias_loc,
                                        namespace_ref: import.namespace_ref,
                                        import_record_index: import.import_record_index,
                                        local_parts_with_uses: bun_alloc::AstAlloc::vec(),
                                        alias_is_star: false,
                                        is_exported: false,
                                    },
                                );
                            }
                        }
                        js_ast::StmtData::SFunction(func) => {
                            if let Some(ref_) = func.func.name.map(|n| n.ref_) {
                                declared_symbols.append(DeclaredSymbol {
                                    ref_,
                                    is_top_level: true,
                                })?;
                            }
                        }
                        _ => {}
                    }
                }
                before.push(js_ast::Part {
                    stmts: p.arena.alloc_slice_copy(&rc_stmts).into(),
                    tag: js_ast::PartTag::ReactCompiler,
                    declared_symbols,
                    import_record_indices,
                    can_be_removed_if_unused: true,
                    ..Default::default()
                });
            }
        }

        if p.react_refresh.register_used || p.react_refresh.signature_used {
            p.generate_react_refresh_import(
                &mut before,
                match p.options.framework {
                    Some(fw) => &fw.react_fast_refresh.as_ref().unwrap().import_source[..],
                    None => b"react-refresh/runtime",
                },
                &[
                    crate::p::ReactRefreshImportClause {
                        name: b"register",
                        enabled: p.react_refresh.register_used,
                        r#ref: p.react_refresh.register_ref,
                    },
                    crate::p::ReactRefreshImportClause {
                        name: b"createSignatureFunctionForTransform",
                        enabled: p.react_refresh.signature_used,
                        r#ref: p.react_refresh.create_signature_ref,
                    },
                ],
            )?;
        }

        p.append_hoisted_mocks(
            &mut before,
            &mut hoisted_mocks,
            &mut imports_after_hoisted_mocks,
            exports_kind,
        );

        if !before.is_empty() || !after.is_empty() {
            // Single up-front reserve; the inner
            // reserve() calls in prepend_from / append become no-ops.
            parts.reserve(before.len() + after.len());
            parts.prepend_from(&mut before);
            parts.append(&mut after);
        }

        // Pop the module scope to apply the "ContainsDirectEval" rules
        // p.popScope();

        #[cfg(not(target_arch = "wasm32"))]
        if bun_core::feature_flags::RUNTIME_TRANSPILER_CACHE {
            if let Some(parsed) = parsed_for_cache {
                *parsed = (!p.depends_on_more_than_source()).then_some(ParsedForCache {
                    exports_kind,
                    uses_test_api,
                    imports_vitest,
                });
            }
        }
        // A test entry point gets its own cache key.
        debug_assert!(
            uses_test_api
                || p.options.features.test_role == TestRunRole::EntryPoint
                || !p.did_apply_test_feature
        );

        let ast = p.to_ast(&mut parts, exports_kind, wrap_mode, hashbang, directives)?;

        if reject_import_statements {
            // An empty range marks a parser-generated record, like the JSX runtime import.
            let import_record: Option<&ImportRecord> =
                ast.import_records.as_slice().iter().find(|import_record| {
                    !import_record
                        .flags
                        .intersects(ImportRecordFlags::IS_INTERNAL | ImportRecordFlags::IS_UNUSED)
                        && import_record.kind == bun_ast::ImportKind::Stmt
                        && !import_record.range.is_empty()
                });

            if let Some(record) = import_record {
                let mut notes = BumpVec::<bun_ast::Data>::new_in(p.arena);

                // `require()` gives the value of the evaluation phase, which is also what a deferred namespace holds.
                let replacement = match record.phase {
                    bun_ast::ImportPhase::Evaluation | bun_ast::ImportPhase::Defer => "require",
                    bun_ast::ImportPhase::Source => "import.source",
                };
                notes.push(bun_ast::Data {
                    text: {
                        use std::io::Write;
                        let mut v = Vec::<u8>::new();
                        let _ = write!(
                            &mut v,
                            "Try {}({}) instead",
                            replacement,
                            bun_core::fmt::QuotedFormatter {
                                text: record.path.text
                            }
                        );
                        std::borrow::Cow::Owned(v)
                    },
                    ..Default::default()
                });

                if uses_module_ref {
                    notes.push(bun_ast::Data {
                        text: std::borrow::Cow::Borrowed(
                            b"This file is CommonJS because 'module' was used",
                        ),
                        ..Default::default()
                    });
                }

                if uses_exports_ref {
                    notes.push(bun_ast::Data {
                        text: std::borrow::Cow::Borrowed(
                            b"This file is CommonJS because 'exports' was used",
                        ),
                        ..Default::default()
                    });
                }

                if p.has_top_level_return {
                    notes.push(bun_ast::Data {
                        text: std::borrow::Cow::Borrowed(
                            b"This file is CommonJS because top-level return was used",
                        ),
                        ..Default::default()
                    });
                }

                if p.has_with_scope {
                    notes.push(bun_ast::Data {
                        text: std::borrow::Cow::Borrowed(
                            b"This file is CommonJS because a \"with\" statement is used",
                        ),
                        ..Default::default()
                    });
                }

                p.log().add_range_error_with_notes(
                    Some(p.source),
                    record.range,
                    b"Cannot use import statement with CommonJS-only features".as_slice(),
                    notes.into_iter().collect::<Vec<_>>().into_boxed_slice(),
                );
            }
        }

        // If there were errors during to_ast, also halt here
        if p.log().errors.get() > orig_error_count {
            return Err(crate::Error::SyntaxError);
        }

        Ok(crate::Result::Ast(ast))
    }

    // associated fn (was `&self` reading `self.lexer.source.contents`)
    // because `_parse` consumes `self` by value and destructures it before this
    // call site; the source contents are passed explicitly.
    // called from gated `_parse` body above
    fn has_bun_pragma(contents: &[u8], has_hashbang: bool) -> Option<crate::AlreadyBundled> {
        const BUN_PRAGMA: &[u8] = b"// @bun";
        let end = contents.len();

        // pragmas may appear after a hashbang comment
        //
        //   ```js
        //   #!/usr/bin/env bun
        //   // @bun
        //   const myCode = 1;
        //   ```
        let mut cursor: usize = 0;
        if has_hashbang {
            while contents[cursor] != b'\n' {
                cursor += 1;
                if cursor >= end {
                    return None;
                }
            }

            // eat the last newline
            // NOTE: in windows, \n comes after \r so no extra work needs to be done
            cursor += 1;
        }

        if !contents[cursor..].starts_with(BUN_PRAGMA) {
            return None;
        }
        cursor += BUN_PRAGMA.len();

        let mut state = PragmaState::default();

        while cursor < end {
            match contents[cursor] {
                b'\n' => break,
                b'@' => {
                    cursor += 1;
                    if cursor >= contents.len() {
                        break;
                    }
                    if contents[cursor] != b'b' {
                        cursor += 1;
                        continue;
                    }
                    let slice = &contents[cursor..];
                    if slice.starts_with(b"bun-cjs") {
                        state.seen_cjs = true;
                        cursor += b"bun-cjs".len();
                    } else if slice.starts_with(b"bytecode") {
                        state.seen_bytecode = true;
                        cursor += b"bytecode".len();
                    }
                }
                _ => {}
            }
            cursor += 1;
        }

        if state.seen_cjs {
            Some(if state.seen_bytecode {
                crate::AlreadyBundled::BytecodeCjs
            } else {
                crate::AlreadyBundled::BunCjs
            })
        } else {
            Some(if state.seen_bytecode {
                crate::AlreadyBundled::Bytecode
            } else {
                crate::AlreadyBundled::Bun
            })
        }
    }
}

#[derive(Default)]
struct PragmaState {
    seen_cjs: bool,
    seen_bytecode: bool,
}
