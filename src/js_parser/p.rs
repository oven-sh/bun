use bun_collections::VecExt;
use bun_sort::SortByNumber;
// This file defines the `P` parser struct (generic over typescript/jsx/scan_only
// const params) and its core methods.

use core::iter::{Chain, Once, Rev, once};
use core::slice::Iter;
use std::io::Write as _;

use bun_alloc::Arena as Bump;

use bun_alloc::ArenaVecExt as _;
use bun_ast::{ImportKind, ImportRecord};
use bun_collections::{HashMap, StringHashMap};
use bun_core::Output;
use bun_core::strings;
use bun_wyhash::Wyhash;

use crate::defines::Define;
use crate::lexer as js_lexer;
use crate::lower::hoist_test_mocks::{MockApi, is_test_module};
use crate::parse::parse_entry::Options as ParserOptions;
use crate::parser::{Enclosing, prefill};
use crate::renamer;
use crate::{
    Consumer, DeferredArrowArgErrors, DeferredErrors, DeferredImportNamespace,
    EXPORTS_STRING_NAME as exports_string_name, ExprBindingTuple, FnOnlyDataVisit,
    FnOrArrowDataParse, FnOrArrowDataVisit, FoundLabel, HookCalls, ImportItemForNamespaceMap,
    InvalidLoc, JSXImport, JSXTransformType, Jest, LOC_MODULE_SCOPE as loc_module_scope, LocList,
    MacroState, ParseStatementOptions, ParsedPath, PrependTempRefsOpts, ReactRefresh, Ref, RefMap,
    RefRefMap, RuntimeImports, StrictModeFeature, StringBoolMap, SymbolSet, ThenCatchChain,
    TransposeState, UsedAs, WrapMode, fs, is_eval_or_arguments, options,
    statement_cares_about_scope,
};
use bun_ast as js_ast;
use bun_ast::DeclaredSymbol;
use bun_ast::g::{Arg, Decl};
use bun_ast::part::{SymbolPropertyUseMap, SymbolUseMap};
use bun_ast::{
    B, Binding, BindingNodeIndex, E, Expr, ExprNodeIndex, ExprNodeList, Flags, G, LocRef, S, Scope,
    Stmt, StmtNodeList, Symbol,
};

// In this AST crate, lists are arena-backed.
type BumpVec<'a, T> = bun_alloc::ArenaVec<'a, T>;
type List<'a, T> = BumpVec<'a, T>;
type ListManaged<'a, T> = BumpVec<'a, T>;

// ─── Conditional field types ───
// Rust const generics cannot select a type, so we
// store both variants behind an enum and gate access in methods.
pub enum ImportRecordList<'a> {
    Owned(BumpVec<'a, ImportRecord<'a>>),
    /// The list of a [`crate::ScanPassResult`], which gets it back after the scan.
    Scan(Vec<ImportRecord<'a>>),
}
impl<'a> ImportRecordList<'a> {
    #[inline]
    pub(crate) fn items(&self) -> &[ImportRecord<'a>] {
        match self {
            Self::Owned(v) => v.as_slice(),
            Self::Scan(v) => v.as_slice(),
        }
    }
    #[inline]
    pub(crate) fn items_mut(&mut self) -> &mut [ImportRecord<'a>] {
        match self {
            Self::Owned(v) => v.as_mut_slice(),
            Self::Scan(v) => v.as_mut_slice(),
        }
    }
    #[inline]
    fn push(&mut self, record: ImportRecord<'a>) {
        match self {
            Self::Owned(v) => v.push(record),
            Self::Scan(v) => v.push(record),
        }
    }
    #[inline]
    pub(crate) fn len(&self) -> usize {
        match self {
            Self::Owned(v) => v.len(),
            Self::Scan(v) => v.len(),
        }
    }
    #[inline]
    fn truncate(&mut self, len: usize) {
        match self {
            Self::Owned(v) => v.truncate(len),
            Self::Scan(v) => v.truncate(len),
        }
    }

    /// Transfer the
    /// backing storage into a `Vec<ImportRecord>` and leave `self` empty
    /// (so the parser can be dropped without aliasing the records the linker /
    /// printer now own). Move-and-zero semantics: if `to_ast` merely borrowed
    /// the live BumpVec slice, the BumpVec's Drop would then run element
    /// destructors on records the returned `Ast` still points at.
    pub(crate) fn move_to_baby_list(&mut self, arena: &'a Bump) -> BumpVec<'a, ImportRecord<'a>> {
        match core::mem::replace(self, Self::Owned(BumpVec::new_in(arena))) {
            Self::Owned(v) => v,
            // A scan never reaches `to_ast`, so `Scan` never hits
            // this arm at runtime; the copy keeps the type checker happy.
            Self::Scan(v) => bun_alloc::vec_from_iter_in(v, arena),
        }
    }

    /// The list a scan was given, to hand back.
    pub(crate) fn take_scan(&mut self, arena: &'a Bump) -> Vec<ImportRecord<'a>> {
        match core::mem::replace(self, Self::Owned(BumpVec::new_in(arena))) {
            Self::Owned(v) => v.into_iter().collect(),
            Self::Scan(v) => v,
        }
    }
}

/// See `P::replaced_functions`.
#[derive(Clone, Copy)]
pub(crate) struct ReplacedFunction {
    replaced: js_ast::scope::Member,
    replacing: js_ast::scope::Member,
    is_in_module_scope: bool,
    scope_loc: bun_ast::Loc,
    class_keyword: bun_ast::Range,
}

/// See [`P::log_position`].
#[derive(Clone, Copy)]
pub(crate) struct LogPosition {
    msgs_len: usize,
    errors: u32,
    warnings: u32,
}

/// See [`P::parser_snapshot`].
pub(crate) struct ParserSnapshot<'a> {
    lexer: js_lexer::LexerSnapshot<'a>,
    comments_to_preserve_before: Vec<js_ast::G::Comment>,
    log: LogPosition,
    allow_in: bool,
    allow_private_identifiers: bool,
    has_non_local_export_declare_inside_namespace: bool,
    should_fold_typescript_constant_expressions: bool,
    fn_or_arrow_data_parse: FnOrArrowDataParse,
    latest_arrow_arg_loc: bun_ast::Loc,
    forbid_suffix_after_as_loc: bun_ast::Loc,
    after_arrow_body_loc: bun_ast::Loc,
    esm_import_keyword: bun_ast::Range,
    esm_export_keyword: bun_ast::Range,
    enclosing_class_keyword: bun_ast::Range,
    outer_scopes_len: usize,
    current_scope_children_len: usize,
    symbols_len: usize,
    replaced_functions_len: usize,
    unlabeled_functions_len: usize,
    allocated_names_len: usize,
    import_records_len: usize,
}

pub(crate) type NeedsJSXType = bool;
pub(crate) type ParsePassSymbolUsageType = Option<crate::ParsePassSymbolUsageMap>;
pub(crate) type MacroCallCountType = u32;

// ─── Re-exports of sibling-module impls ───
// These are inherent methods on `P` defined in sibling files via separate
// `impl<...> P<...>` blocks.
pub use crate::parse::*;
pub use crate::visit::*;
// Re-export the real visitor so `P::binary_expression_stack` is typed against
// the same struct `visitExpr.rs` pushes into it (cross-call buffer reuse).
pub use crate::visit::visit_binary::BinaryExpressionVisitor;

pub struct RecentlyVisitedTSNamespace {
    pub(crate) expr: js_ast::ExprData,
    // ARENA back-pointer — `StoreRef` for safe `Deref` at the read sites.
    pub(crate) map: Option<js_ast::StoreRef<js_ast::TSNamespaceMemberMap>>,
}

/// Keyed by where the node is: an async arrow's `async` -> its parameters; an arrow's `=>` -> its expression body; a
/// class element's name or static block -> the element (its `static`, its `[`).
#[derive(Default)]
pub struct StartsForParseOnly {
    pub(crate) async_arrow_parameters: bun_collections::HashMap<i32, i32>,
    pub(crate) arrow_expression_bodies: bun_collections::HashMap<i32, i32>,
    pub(crate) class_elements: bun_collections::HashMap<i32, i32>,
}

#[derive(Clone, Copy)]
pub struct ReactRefreshImportClause<'a> {
    pub(crate) name: &'a [u8],
    pub(crate) enabled: bool,
    pub(crate) r#ref: Ref,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum ReactRefreshExportKind {
    Named,
    Default,
}

// ─────────────────────────────────────────────────────────────────────────────
// P — the parser struct.
// `'a` covers borrowed init() params (define/source) AND the arena (`bump`).
// ─────────────────────────────────────────────────────────────────────────────
pub struct P<'a, 'log, const TYPESCRIPT: bool> {
    /// The file is only parsed, for its imports.
    pub(crate) scan_only: bool,
    /// Runtime JSX transform mode. Was the `<J: JsxT>` const-generic type
    /// parameter; demoted to a field because JSX only affects a handful of
    /// expression arms (see the `bun .` startup note in `parser.rs`) and the
    /// 4× monomorphization (TYPESCRIPT × JSX) faulted in four copies of every
    /// parser / visitor / lowerer body at startup.
    pub(crate) jsx_transform: JSXTransformType,
    pub(crate) macro_: MacroState<'a>,
    pub(crate) arena: &'a Bump,
    pub(crate) options: ParserOptions<'a, 'log>,
    pub(crate) host: Option<&'log mut dyn crate::Host>,
    pub(crate) define: &'a Define,
    pub(crate) source: &'a bun_ast::Source<'a>,
    pub lexer: js_lexer::Lexer<'a, 'log>,
    pub(crate) allow_in: bool,
    pub(crate) allow_private_identifiers: bool,

    pub(crate) has_top_level_return: bool,
    pub(crate) did_warn_about_commonjs_in_esm: bool,
    pub(crate) has_commonjs_check_in_esm: bool,
    pub(crate) latest_return_had_semicolon: bool,
    pub(crate) has_import_meta: bool,
    /// An import that TypeScript erases, such as `import type`.
    pub(crate) has_type_only_import: bool,
    /// The keyword that proves this file a module, and which of the three it is. Set before the visit pass.
    pub(crate) es_module_keyword: bun_ast::Range,
    pub(crate) es_module_kind: js_ast::StrictModeKind,
    pub(crate) trivia: crate::trivia::TriviaBuilder,
    pub(crate) has_es_module_syntax: bool,
    pub(crate) top_level_await_keyword: bun_ast::Range,
    /// The last top-level `await` that `keep_top_level_await` kept.
    pub(crate) live_top_level_await_keyword: bun_ast::Range,
    pub(crate) fn_or_arrow_data_parse: FnOrArrowDataParse,
    pub(crate) fn_or_arrow_data_visit: FnOrArrowDataVisit,
    /// Only with `Features::lists_loads`
    pub(crate) while_loading: crate::lower::defer_requires::WhileLoading,
    pub(crate) has_deferred_requires: bool,
    pub(crate) fn_only_data_visit: FnOnlyDataVisit,
    pub(crate) allocated_names: List<'a, &'a [u8]>,
    // allocated_names: ListManaged(string) = ListManaged(string).init(bun.default_allocator),
    // allocated_names_pool: ?*AllocatedNamesPool.Node = null,
    pub(crate) latest_arrow_arg_loc: bun_ast::Loc,
    /// The right operand of the last binary expression that was in parentheses.
    pub(crate) latest_parenthesized_right_loc: bun_ast::Loc,
    pub(crate) forbid_suffix_after_as_loc: bun_ast::Loc,
    /// The parse pass builds the tree of scopes, and the visit pass opens them again.
    pub(crate) current_scope: &'a mut js_ast::Scope<'a>,
    /// Ancestors of `current_scope`, outermost first.
    pub(crate) outer_scopes: List<'a, &'a mut js_ast::Scope<'a>>,
    pub(crate) symbols: ListManaged<'a, js_ast::Symbol<'a>>,
    pub(crate) ts_use_counts: List<'a, u32>,
    /// How many of the `ts_use_counts` of an import item come from `emitDecoratorMetadata`.
    pub(crate) metadata_use_counts: HashMap<Ref, u32>,
    pub(crate) exports_ref: Ref,
    pub(crate) require_ref: Ref,
    pub(crate) module_ref: Ref,
    pub(crate) filename_ref: Ref,
    pub(crate) dirname_ref: Ref,
    pub(crate) import_meta_ref: Ref,
    /// Those that the output format doesn't have, and the property that is read from each, which can be empty.
    pub(crate) import_metas: Vec<(bun_ast::Loc, &'a [u8])>,
    pub(crate) hmr_api_ref: Ref,

    /// Used to track the `feature` function from `import { feature } from "bun:bundle"`.
    /// When visiting e_call, if the target ref matches this, we replace the call with
    /// a boolean based on whether the feature flag is enabled.
    pub(crate) bundler_feature_flag_ref: Ref,
    /// Set to true when visiting an if/ternary condition. feature() calls are only valid in this context.
    pub(crate) in_branch_condition: bool,

    pub(crate) has_classic_runtime_warned: bool,
    pub(crate) macro_call_count: MacroCallCountType,

    pub(crate) hoisted_ref_for_sloppy_mode_block_fn: RefRefMap,

    /// Each function declaration that a later declaration in the same module scope or block replaced.
    pub(crate) replaced_functions: Vec<ReplacedFunction>,

    /// The `function` keyword of each declaration that was parsed without its label, in code not known to be strict yet.
    pub(crate) unlabeled_functions: Vec<bun_ast::Range>,

    /// See `Ast::sloppy_only_syntax`.
    pub(crate) sloppy_only_syntax: Vec<js_ast::SloppyOnlySyntax>,

    /// `export =` or `import x = require()`. TypeScript compiles such a file to CommonJS in strict mode.
    pub(crate) has_typescript_commonjs_syntax: bool,

    // Used for forcing CommonJS
    pub(crate) has_with_scope: bool,

    /// A module-scope `var` has the name of a top-level function, which module code rejects.
    pub(crate) has_top_level_function_merged_with_var: bool,

    pub(crate) is_file_considered_to_have_esm_exports: bool,

    pub(crate) has_called_runtime: bool,

    /// The current part's uses in first-use order. By symbol inner index,
    /// `part_use_slot[i]` says whether symbol `i` has a live entry in
    /// `part_uses` this part and where: one dense lookup per reference
    /// instead of a hash-map probe.
    pub(crate) part_uses: Vec<(Ref, js_ast::symbol::Use)>,
    /// `generation << 32 | index`.
    pub(crate) part_use_slot: Vec<u64>,
    pub(crate) part_generation: u32,
    pub(crate) declared_symbols: bun_ast::DeclaredSymbolList,
    pub(crate) runtime_imports: RuntimeImports,

    /// Used with unwrap_commonjs_packages
    pub(crate) imports_to_convert_from_require: List<'a, DeferredImportNamespace>,
    pub(crate) imports_to_convert_from_dynamic_import: List<'a, DeferredImportNamespace>,
    pub(crate) dynamic_import_aliases: bun_ast::ast_result::DynamicImportAliases,
    /// User-declared locals holding an `import()` / `require()` namespace
    /// (`const ns = await import(...)`, `.then(ns => ...)`, `{...rest}`):
    /// `ns.foo` records the alias and the access is left as written.
    /// Membership distinguishes these from unwrap_commonjs
    /// `const x = require()` locals in `maybe_rewrite_property_access`.
    pub(crate) dynamic_import_namespace_locals: HashMap<Ref, Vec<u32>>,
    /// Import records whose namespace is known to escape regardless of use
    /// counts (one local bound to two records).
    pub(crate) dynamic_import_escaped_records: HashMap<u32, ()>,
    /// Import records with a use the printer can't rewrite to a direct read
    /// of an export, so the linker must keep the namespace object.
    pub(crate) dynamic_import_needs_object: HashMap<u32, ()>,
    /// Namespace locals that hold a copy, not the namespace (`{...rest}`), or
    /// that no source reads by name (`require_namespace_ref`).
    pub(crate) dynamic_import_copied_locals: HashMap<Ref, ()>,
    /// Locals a tracked destructure binds (`const { z } = await import(...)`).
    /// `z.name` off one is recorded as an import property use so the linker
    /// can bind it, once `parse_entry` has made the local an import item.
    pub(crate) dynamic_import_destructured_locals: HashMap<Ref, ()>,
    /// Per namespace ref, how many of its `use_count_estimate` uses were an
    /// accounted-for read (`ns.a`, a destructure, a truthiness test). Kept
    /// beside the real count rather than decremented from it so the minifier's
    /// single-use substitution still sees every use.
    pub(crate) namespace_tracked_uses: HashMap<Ref, u32>,
    pub(crate) unwrap_all_requires: bool,

    pub(crate) commonjs_named_exports: bun_ast::ast_result::CommonJSNamedExports,
    pub(crate) commonjs_named_exports_deoptimized: bool,
    pub(crate) commonjs_module_exports_assigned_deoptimized: bool,
    /// Uses of `module` that became `module.exports` and stay in its use count.
    pub(crate) module_exports_rewrite_count: u32,
    pub(crate) commonjs_named_exports_needs_conversion: u32,
    pub(crate) had_commonjs_named_exports_this_visit: bool,
    pub(crate) commonjs_replacement_stmts: StmtNodeList,
    /// How many `this` expressions the visit pass has seen.
    pub(crate) this_expr_count: u32,

    pub(crate) parse_pass_symbol_uses: ParsePassSymbolUsageType,

    /// Used by commonjs_at_runtime
    pub(crate) has_commonjs_export_names: bool,

    pub(crate) stack_check: bun_core::StackCheck,
    /// `Parser::parse_only`: where what does not say so itself starts.
    pub(crate) starts_for_parse_only: Option<StartsForParseOnly>,

    pub(crate) reported_stack_overflow: core::cell::Cell<bool>,

    /// Attempts to skip the constraint of an `infer` type that already backtracked,
    /// keyed by the byte offset of the `extends` token shifted left by one, with the
    /// low bit set when conditional types were disallowed. The outcome of such an
    /// attempt is fully determined by that key, so a repeated attempt can return
    /// `false` immediately instead of re-parsing the constraint. Without this memo,
    /// every backtracked constraint gets re-parsed as the `extends` clause of a
    /// conditional type, which re-runs the attempts nested inside it — exponential
    /// for deeply nested `infer X extends` constraints inside template literal types
    /// (found by fuzzing). Kept sorted for binary search; stays empty (no allocation)
    /// until a constraint attempt actually backtracks, which is rare in real code.
    pub(crate) ts_infer_constraint_backtracks: Vec<usize>,

    /// Outcomes of `is_type_script_arrow_return_type_after_question_and_before_colon`,
    /// keyed by the byte offset of the `:` shifted left by one, with the low bit set
    /// when the attempt parsed an arrow function. The outcome depends only on the
    /// source from that offset on, so the real parse that follows a discarded
    /// attempt can reuse it. Without this memo every nested
    /// `a ? (b) : c => <body> : e` inside the body is parsed once by the attempt and
    /// once for real, which is exponential in the nesting depth. Kept sorted for
    /// binary search.
    pub(crate) ts_conditional_arrow_attempts: Vec<usize>,

    /// When this flag is enabled, we attempt to fold all expressions that
    /// TypeScript would consider to be "constant expressions". This flag is
    /// enabled inside each enum body block since TypeScript requires numeric
    /// constant folding in enum definitions.
    ///
    /// We also enable this flag in certain cases in JavaScript files such as when
    /// parsing "const" declarations at the top of a non-ESM file, but we still
    /// reuse TypeScript's notion of "constant expressions" for our own convenience.
    ///
    /// As of TypeScript 5.0, a "constant expression" is defined as follows:
    ///
    ///   An expression is considered a constant expression if it is
    ///
    ///   * a number or string literal,
    ///   * a unary +, -, or ~ applied to a numeric constant expression,
    ///   * a binary +, -, *, /, %, **, <<, >>, >>>, |, &, ^ applied to two numeric constant expressions,
    ///   * a binary + applied to two constant expressions whereof at least one is a string,
    ///   * a template expression where each substitution expression is a constant expression,
    ///   * a parenthesized constant expression,
    ///   * a dotted name (e.g. x.y.z) that references a const variable with a constant expression initializer and no type annotation,
    ///   * a dotted name that references an enum member with an enum literal type, or
    ///   * a dotted name indexed by a string literal (e.g. x.y["z"]) that references an enum member with an enum literal type.
    ///
    /// More detail: https://github.com/microsoft/TypeScript/pull/50528. Note that
    /// we don't implement certain items in this list. For example, we don't do all
    /// number-to-string conversions since ours might differ from how JavaScript
    /// would do it, which would be a correctness issue.
    ///
    /// This flag is also set globally when minify_syntax is enabled, in which this means
    /// we always fold constant expressions.
    pub(crate) should_fold_typescript_constant_expressions: bool,

    pub(crate) emitted_namespace_vars: RefMap,
    pub(crate) is_exported_inside_namespace: RefRefMap,
    pub(crate) local_type_names: StringBoolMap,

    // This is the reference to the generated function argument for the namespace,
    // which is different than the reference to the namespace itself:
    //
    //   namespace ns {
    //   }
    //
    // The code above is transformed into something like this:
    //
    //   var ns1;
    //   (function(ns2) {
    //   })(ns1 or (ns1 = {}));
    //
    // This variable is "ns2" not "ns1". It is only used during the second
    // "visit" pass.
    pub(crate) enclosing_namespace_arg_ref: Option<Ref>,

    pub(crate) jsx_imports: crate::JSXImportSymbols,

    /// only applicable when `.options.features.react_fast_refresh` is set.
    /// populated before visit pass starts.
    pub(crate) react_refresh: ReactRefresh,

    /// only applicable when `.options.features.react_compiler` is set.
    /// populated before visit pass starts; `take()`n at each post-visit
    /// hook site so a `ReactCompilerHost(&mut P)` can borrow alongside it.
    pub(crate) react_compiler: Option<Box<bun_react_compiler::ReactCompilerState>>,
    /// The name that the `S::Function` / `S::Local` / `S::ExportDefault` statement being visited gives to the function
    /// visited next. Consumed by `enter_react_compiler_candidate` one frame down.
    pub(crate) react_compiler_candidate_name: Option<js_ast::Ref>,
    /// The function visited next is the argument of a `memo(...)` / `forwardRef(...)` call.
    pub(crate) react_compiler_in_react_hoc: bool,
    /// See [`bun_react_compiler::PendingCompile`]. Set by `visit_func` /
    /// arrow-visit, consumed inside `visit_stmts` between visit and mangle.
    pub(crate) react_compiler_pending: Option<bun_react_compiler::PendingCompile>,
    /// Compiled args/flags written by the `visit_stmts` hook for `visit_func` /
    /// arrow-visit to apply to the original `G::Fn` / `E::Arrow`.
    pub(crate) react_compiler_result: Option<bun_react_compiler::CompileResult>,
    /// Visiting a function that is handed to the React Compiler, which re-declares its locals as new symbols.
    pub(crate) react_compiler_may_replace_body: bool,
    /// Functions the compiler outlined from a function that isn't at the top level. `visit_stmts` puts them after the
    /// statement it is visiting.
    pub(crate) react_compiler_outlined_from_nested: Vec<Stmt>,
    pub(crate) block_functions_of_repl: Vec<LocRef>,
    pub(crate) functions_kept_in_switch: Vec<LocRef>,

    /// only applicable when `.options.features.server_components` is
    /// configured to wrap exports. populated before visit pass starts.
    pub(crate) server_components_wrap_ref: Ref,

    pub(crate) jest: Jest,
    pub(crate) imported_mock_apis: HashMap<Ref, MockApi>,
    /// `assert` and `should` imported from "vitest", which re-exports them from chai. Bun imports them from the project's chai.
    pub(crate) chai_imports: crate::parser::ChaiImports,
    /// Only read by a debug assertion that `uses_test_api()` covers every test-only transform.
    pub(crate) did_apply_test_feature: bool,
    /// Also computed outside `bun test`, for `uses_test_api()`.
    pub(crate) has_hoisted_mock_stmt: bool,

    pub(crate) import_meta_glob_use: crate::lower::import_meta_glob::ImportMetaGlobUse,
    pub(crate) import_meta_glob_imports: List<'a, Stmt>,
    /// The `(() => ({ ... }))()` wrappers that `reject_eager_import_meta_globs` makes throw in a CommonJS module.
    pub(crate) import_meta_glob_eager_calls: List<'a, Expr>,

    // Imports (both ES6 and CommonJS) are tracked at the top level
    pub(crate) import_records: ImportRecordList<'a>,
    pub(crate) import_records_for_current_part: List<'a, u32>,
    pub(crate) export_star_import_records: List<'a, u32>,
    /// Also holds the calls of `exports.name` under `exports_ref`, until `to_ast`.
    pub(crate) import_symbol_property_uses: SymbolPropertyUseMap,
    pub(crate) symbol_call_uses: Vec<js_ast::SymbolCallUse>,
    /// Sorted by location.
    pub(crate) original_branches: Vec<crate::visit::substitute::OriginalBranch>,
    pub(crate) reassignments: crate::parse::reassignments::Reassignments<'a>,

    // These are for handling ES6 imports and exports
    pub(crate) esm_import_keyword: bun_ast::Range,
    pub(crate) esm_export_keyword: bun_ast::Range,
    /// The class that `parse_class` parses, and later the class that `visit_class` visits.
    pub(crate) enclosing_class_keyword: bun_ast::Range,
    pub(crate) import_items_for_namespace: HashMap<Ref, ImportItemForNamespaceMap>,
    pub(crate) is_import_item: SymbolSet,
    /// Has the keys of `const_values`, and those that were taken out again.
    pub(crate) may_have_const_value: SymbolSet,
    /// See `Ast::export_default_alias_of_import`.
    pub(crate) export_default_alias_of_import: Ref,
    pub(crate) named_imports: bun_ast::ast_result::NamedImports,
    pub(crate) named_exports: bun_ast::ast_result::NamedExports,

    // When we're only scanning the imports
    // If they're using the automatic JSX runtime
    // We won't know that we need to import JSX robustly because we don't track
    // symbol counts. Instead, we ask:
    // "Did we parse anything that looked like JSX"?
    // If yes, then automatically add the JSX import.
    pub(crate) needs_jsx_import: NeedsJSXType,

    // These properties are for the visit pass, which runs after the parse pass.
    // The visit pass binds identifiers to declared symbols, does constant
    // folding, substitutes compile-time variable definitions, and lowers certain
    // syntactic constructs as appropriate.
    pub(crate) stmt_expr_value: js_ast::ExprData,
    /// The offsets of the last top-level expression statement.
    pub(crate) last_expr_stmt: core::ops::Range<i32>,
    /// See `keep_last_calls`. Each is the closing parenthesis.
    pub(crate) last_calls: Vec<bun_ast::Loc>,
    pub(crate) derived_constructor: Option<bun_ast::Loc>,
    pub(crate) has_await_binding: bool,
    pub(crate) unused_expression_names: HashMap<usize, js_ast::LocRef>,
    pub(crate) loop_body: js_ast::StmtData,
    /// See `can_skip_evaluating`.
    classes_may_throw: bool,
    pub(crate) is_control_flow_dead: bool,
    /// In a "case" or "catch" that never runs, of a statement that does.
    pub(crate) is_in_dead_clause: bool,
    /// Uses of `module` are overcounted in a dead clause, and a file that is wrongly taken
    /// for CommonJS cannot import one with top-level `await`. So this one has no dead clauses.
    pub(crate) may_be_commonjs_with_imports: bool,
    /// Visiting an export that `replace_exports` deletes. Its uses are not counted (the code is
    /// dead), but recorded in `used_by_deleted_exports`.
    pub(crate) in_deleted_export: bool,
    /// The symbols (by inner index) that the deleted exports use. An import that only they use goes
    /// with them, also in JavaScript, where an unused import otherwise stays for its side effects.
    /// Few: the data functions of a page and what they use.
    pub(crate) used_by_deleted_exports: Vec<u32>,
    /// Fill `scope_uses` (bundling with the number renamer).
    pub(crate) track_scope_uses: bool,
    /// Next `Scope::visit_span` pre-order index. The module scope is 0.
    pub(crate) visit_scope_count: u32,
    /// Class body scopes (`visit_span[0]`) whose field initializer is being visited. Lowering
    /// may move the initializer into the constructor, so its uses count as
    /// uses anywhere in the class body.
    pub(crate) field_init_class_bodies: Vec<u32>,
    /// What `find_symbol` has returned, while class lowering visits an expression that it moves.
    pub(crate) found_symbols: Option<Vec<Ref>>,
    /// Becomes `Ast::scope_uses`.
    pub(crate) scope_uses: Vec<js_ast::ast_result::ScopeUse>,
    /// Becomes `Ast::scope_uses.spans` once `last` is filled in from `class_body_ends`.
    pub(crate) span_uses: Vec<js_ast::ast_result::ScopeUseSpan>,
    /// Indexed by `visit_span[0]`: `visit_span[1]` of a class body, else `u32::MAX` as in `ScopeUseSpan::whole_file`.
    pub(crate) class_body_ends: Vec<u32>,
    /// Indexed by `visit_span[0]`: `Scope::contains_direct_eval`. Filled only when bundling.
    pub(crate) scope_contains_direct_eval: Vec<bool>,

    /// True while `visit_single_stmt` is visiting a non-block body. `if`,
    /// `else`, `while`, and `do` reach it without pushing a scope, so inside
    /// their unbraced body `is_in_module_scope()` is still true at
    /// module level even though the statement is not a top-level module
    /// statement. `s_expr` consults this together with the scope check to
    /// gate the CJS→ESM `export {}` rewrite. (`for`/`with`/`label` callers
    /// push a scope first, and braced bodies take the `visit_single_stmt_block`
    /// path which also pushes a scope, so this flag is redundant for those.)
    pub(crate) is_inside_single_stmt_body: bool,

    // Inside a TypeScript namespace, an "export declare" statement can be used
    // to cause a namespace to be emitted even though it has no other observable
    // effect. This flag is used to implement this feature.
    //
    // Specifically, namespaces should be generated for all of the following
    // namespaces below except for "f", which should not be generated:
    //
    //   namespace a { export declare const a }
    //   namespace b { export declare let [[b]] }
    //   namespace c { export declare function c() }
    //   namespace d { export declare class d {} }
    //   namespace e { export declare enum e {} }
    //   namespace f { export declare namespace f {} }
    //
    // The TypeScript compiler compiles this into the following code (notice "f"
    // is missing):
    //
    //   var a; (function (a_1) {})(a or (a = {}));
    //   var b; (function (b_1) {})(b or (b = {}));
    //   var c; (function (c_1) {})(c or (c = {}));
    //   var d; (function (d_1) {})(d or (d = {}));
    //   var e; (function (e_1) {})(e or (e = {}));
    //
    // Note that this should not be implemented by declaring symbols for "export
    // declare" statements because the TypeScript compiler doesn't generate any
    // code for these statements, so these statements are actually references to
    // global variables. There is one exception, which is that local variables
    // *should* be declared as symbols because they are replaced with. This seems
    // like very arbitrary behavior but it's what the TypeScript compiler does,
    // so we try to match it.
    //
    // Specifically, in the following code below "a" and "b" should be declared
    // and should be substituted with "ns.a" and "ns.b" but the other symbols
    // shouldn't. References to the other symbols actually refer to global
    // variables instead of to symbols that are exported from the namespace.
    // This is the case as of TypeScript 4.3. I assume this is a TypeScript bug:
    //
    //   namespace ns {
    //     export declare const a
    //     export declare let [[b]]
    //     export declare function c()
    //     export declare class d { }
    //     export declare enum e { }
    //     console.log(a, b, c, d, e)
    //   }
    //
    // The TypeScript compiler compiles this into the following code:
    //
    //   var ns;
    //   (function (ns) {
    //       console.log(ns.a, ns.b, c, d, e);
    //   })(ns or (ns = {}));
    //
    // Relevant issue: https://github.com/evanw/esbuild/issues/1158
    pub(crate) has_non_local_export_declare_inside_namespace: bool,

    // This helps recognize the "await import()" pattern. When this is present,
    // warnings about non-string import paths will be omitted inside try blocks.
    pub(crate) await_target: Option<js_ast::ExprData>,

    // This helps recognize the "import().catch()" pattern. We also try to avoid
    // warning about this just like the "try { await import() }" pattern.
    pub(crate) then_catch_chain: ThenCatchChain,

    // Temporary variables used for lowering
    pub(crate) temp_ref_count: i32,

    /// `(inner_class_name_ref, class name)` of each enclosing class whose body
    /// reads the class through the former. A write to the name targets
    /// the class's own binding, which throws as the immutable binding does.
    pub(crate) decorated_class_names: List<'a, (Ref, Ref)>,
    pub(crate) super_ctor: Option<crate::lower::lower_class::SuperCtor>,

    // When bundling, hoisted top-level local variables declared with "var" in
    // nested scopes are moved up to be declared in the top-level scope instead.
    // The old "var" statements are turned into regular assignments instead. This
    // makes it easier to quickly scan the top-level statements for "var" locals
    // with the guarantee that all will be found.
    pub(crate) relocated_top_level_vars: List<'a, js_ast::LocRef>,

    // ArrowFunction is a special case in the grammar. Although it appears to be
    // a PrimaryExpression, it's actually an AssignmentExpression. This means if
    // a AssignmentExpression ends up producing an ArrowFunction then nothing can
    // come after it other than the comma operator, since the comma operator is
    // the only thing above AssignmentExpression under the Expression rule:
    //
    //   AssignmentExpression:
    //     ArrowFunction
    //     ConditionalExpression
    //     LeftHandSideExpression = AssignmentExpression
    //     LeftHandSideExpression AssignmentOperator AssignmentExpression
    //
    //   Expression:
    //     AssignmentExpression
    //     Expression , AssignmentExpression
    //
    pub(crate) after_arrow_body_loc: bun_ast::Loc,

    pub(crate) const_values: bun_ast::ast_result::ConstValuesMap,
    /// What `const_values` lacks because the variable is assigned above its declaration.
    pub(crate) assigned_macro_results: Vec<(Ref, Expr)>,

    // These are backed by stack fallback allocators in _parse, and are uninitialized until then.
    pub(crate) binary_expression_stack: ListManaged<'a, BinaryExpressionVisitor>,

    /// We build up enough information about the TypeScript namespace hierarchy to
    /// be able to resolve scope lookups and property accesses for TypeScript enum
    /// and namespace features. Each JavaScript scope object inside a namespace
    /// has a reference to a map of exported namespace members from sibling scopes.
    ///
    /// In addition, there is a map from each relevant symbol reference to the data
    /// associated with that namespace or namespace member: "ref_to_ts_namespace_member".
    /// This gives enough info to be able to resolve queries into the namespace.
    pub(crate) ref_to_ts_namespace_member: HashMap<Ref, js_ast::ts::Data>,
    /// When visiting expressions, namespace metadata is associated with the most
    /// recently visited node. If namespace metadata is present, "tsNamespaceTarget"
    /// will be set to the most recently visited node (as a way to mark that this
    /// node has metadata) and "tsNamespaceMemberData" will be set to the metadata.
    pub(crate) ts_namespace: RecentlyVisitedTSNamespace,
    pub(crate) top_level_enums: List<'a, Ref>,

    pub(crate) has_enum_stmts: bool,

    // If this is true, then all top-level statements are wrapped in a try/catch
    pub(crate) will_wrap_module_in_try_catch_for_using: bool,

    /// Statements that the innermost `visit_stmts` puts before the list it visits.
    pub(crate) nearest_stmt_list: Option<ListManaged<'a, Stmt>>,
    /// Name from assignment context for anonymous class expressions.
    /// Set by `propagate_name`, taken by `e_class`.
    pub(crate) name_to_keep: Option<&'a [u8]>,
}

// ═══════════════════════════════════════════════════════════════════════════
impl<'a, 'log, const TYPESCRIPT: bool> P<'a, 'log, TYPESCRIPT> {
    pub(crate) const IS_TYPESCRIPT_ENABLED: bool = TYPESCRIPT;

    /// Not under `bun run`, which would repeat the warning on every start, or in `Bun.Transpiler`, which throws it.
    pub(crate) fn warns_about_weird_code(&self) -> bool {
        // Each one costs the length of its line, which in generated code is the whole file
        !self.options.suppress_warnings_about_weird_code && self.log().warnings.get() < 100
    }

    /// Runtime replacement for the former `IS_JSX_ENABLED` associated const
    /// (JSX is no longer a const-generic type parameter — see `jsx_transform`).
    #[inline]
    pub(crate) fn is_jsx_enabled(&self) -> bool {
        self.jsx_transform.is_enabled()
    }

    #[inline]
    pub(crate) fn log(&self) -> &'log bun_ast::Log {
        self.lexer.log
    }

    pub(crate) fn export_replacement(
        &self,
        name: &[u8],
    ) -> Option<&'log crate::parser::Runtime::ReplaceableExport> {
        self.options.replace_exports?.get(name)
    }

    pub(crate) fn report_stack_overflow(&self, loc: bun_ast::Loc) {
        if self.reported_stack_overflow.get() {
            return;
        }
        self.reported_stack_overflow.set(true);
        self.log()
            .add_error(Some(self.source), loc, b"Maximum call stack size exceeded");
    }

    #[inline]
    pub(crate) fn is_in_module_scope(&self) -> bool {
        self.outer_scopes.is_empty()
    }

    #[inline]
    pub(crate) fn module_scope(&self) -> &js_ast::Scope<'a> {
        self.outer_scopes.first().unwrap_or(&self.current_scope)
    }

    #[inline]
    pub(crate) fn module_scope_mut(&mut self) -> &mut js_ast::Scope<'a> {
        self.outer_scopes
            .first_mut()
            .unwrap_or(&mut self.current_scope)
    }

    /// Innermost first. Not `impl Iterator`: callers borrow `self` mutably before they `break`.
    pub(crate) fn open_scopes(
        &self,
    ) -> Chain<Once<&&'a mut Scope<'a>>, Rev<Iter<'_, &'a mut Scope<'a>>>> {
        once(&self.current_scope).chain(self.outer_scopes.iter().rev())
    }

    pub(crate) fn open_scopes_mut(&mut self) -> impl Iterator<Item = &mut &'a mut Scope<'a>> {
        once(&mut self.current_scope).chain(self.outer_scopes.iter_mut().rev())
    }

    pub(crate) fn enter_scope(&mut self, scope: &'a mut Scope<'a>) {
        let parent = core::mem::replace(&mut self.current_scope, scope);
        self.outer_scopes.push(parent);
    }

    /// Returns the scope that was current.
    pub(crate) fn leave_scope(&mut self) -> Option<&'a mut Scope<'a>> {
        let parent = self.outer_scopes.pop()?;
        Some(core::mem::replace(&mut self.current_scope, parent))
    }

    #[inline]
    pub(crate) fn new_expr<T>(&mut self, t: T, loc: bun_ast::Loc) -> Expr
    where
        T: js_ast::expr::IntoExprData,
    {
        // The import-record side-effect is order-independent of `Expr.init`'s
        // Store allocation.
        let expr = Expr::init(t, loc);
        if let js_ast::ExprData::ECall(call) = expr.data
            && self.scan_only
        {
            self.scan_call(&call, loc);
        }
        expr
    }

    #[cold]
    fn scan_call(&mut self, call: &E::Call, loc: bun_ast::Loc) {
        if let js_ast::ExprData::EIdentifier(ident) = call.target.data {
            // is this a require("something")
            if self.load_name_from_ref(ident.ref_) == b"require" && call.args.len_u32() == 1 {
                if let js_ast::ExprData::EString(s) = call.args.at(0).data {
                    let _ = self.add_import_record(ImportKind::Require, loc, s.string(self.arena));
                }
            }
        }
    }

    #[inline]
    pub(crate) fn s<T>(&self, t: T, loc: bun_ast::Loc) -> Stmt
    where
        T: js_ast::stmt::StatementData,
    {
        Stmt::alloc(t, loc)
    }

    pub(crate) fn load_name_from_ref(&self, r#ref: Ref) -> &'a [u8] {
        use js_ast::base::RefTag;
        match r#ref.tag() {
            RefTag::Symbol => self.symbols[r#ref.inner_index() as usize].original_name,
            RefTag::SourceContentsSlice => {
                let start = r#ref.source_index() as usize;
                let end = start + r#ref.inner_index() as usize;
                &self.source.contents[start..end]
            }
            RefTag::AllocatedName => self.allocated_names[r#ref.inner_index() as usize],
            _ => panic!("Internal error: JS parser tried to load an invalid name from a Ref"),
        }
    }
}

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    pub(crate) const ALLOW_MACROS: bool = !cfg!(target_family = "wasm");

    /// use this instead of checking p.source.index
    /// because when not bundling, p.source.index is `0`
    #[inline]
    pub(crate) fn is_source_runtime(&self) -> bool {
        // Index 0 is the synthetic runtime chunk.
        self.options.bundle && self.source.index.0 == 0
    }

    /// Extracts a matchable "shape" from a dynamic import argument.
    /// Template literals: static parts joined by \x00 placeholders.
    /// Everything else: empty string.
    fn extract_dynamic_specifier_shape<'b>(
        &mut self,
        arg: Expr,
        buf: &'b mut BumpVec<'a, u8>,
    ) -> &'b [u8] {
        if let Some(tmpl) = arg.data.e_template() {
            if tmpl.tag.is_some() {
                return b""; // tagged template — opaque
            }
            match &tmpl.head {
                js_ast::e::TemplateContents::Cooked(head) => {
                    buf.extend_from_slice(head.string(self.arena));
                }
                js_ast::e::TemplateContents::Raw(_) => return b"", // shouldn't happen post-visit but be safe
            }
            for part in tmpl.parts().iter() {
                buf.push(0); // \x00 placeholder per interpolation
                match &part.tail {
                    js_ast::e::TemplateContents::Cooked(tail) => {
                        buf.extend_from_slice(tail.string(self.arena));
                    }
                    js_ast::e::TemplateContents::Raw(_) => return b"", // raw tail — treat as opaque
                }
            }
            return buf.as_slice();
        }
        b""
    }

    pub(crate) fn check_dynamic_specifier(
        &mut self,
        arg: Expr,
        loc: bun_ast::Loc,
        kind: &'static str,
    ) {
        if !self.options.bundle
            || matches!(
                self.options.allow_unresolved,
                crate::parser::options::AllowUnresolved::All
            )
        {
            return;
        }

        let mut shape_buf = BumpVec::new_in(self.arena);
        let shape = self.extract_dynamic_specifier_shape(arg, &mut shape_buf);
        if !self.options.allow_unresolved.allows(shape) {
            let r = js_lexer::range_of_identifier(self.source, loc);
            if !shape.is_empty() {
                // Print a human-readable shape: replace \x00 with *
                let display = self.arena.alloc_slice_copy(shape);
                for c in display.iter_mut() {
                    if *c == 0 {
                        *c = b'*';
                    }
                }
                self.log().add_range_error_fmt_with_note(
                        Some(self.source),
                        r,
                        format_args!(
                            "This {} expression will not be bundled because the argument is not a string literal",
                            kind
                        ),
                        format_args!(
                            "The specifier shape \"{0}\" does not match any --allow-unresolved pattern. \
                             To allow it, add a matching pattern: Bun.build({{ allowUnresolved: [\"{0}\"] }}) or --allow-unresolved '{0}'",
                            bstr::BStr::new(display)
                        ),
                        r,
                    );
            } else {
                self.log().add_range_error_fmt_with_note(
                        Some(self.source),
                        r,
                        format_args!(
                            "This {} expression will not be bundled because the argument is not a string literal",
                            kind
                        ),
                        format_args!(
                            "To allow opaque dynamic specifiers, use Bun.build({{ allowUnresolved: [\"\"] }}) or pass --allow-unresolved with an empty-string pattern"
                        ),
                        r,
                    );
            }
        }
    }

    // ───────────────────────────────────────────────────────────────────────
    // Inlined ExpressionTransposer recursion.
    // Defined as `&mut self` methods so the only live `&mut` is the caller's
    // `&mut P` — avoids the aliased-`&mut` that arises when a transposer
    // *field* holds `&mut self` while a `&mut P` is materialised inside the
    // visitor (PORTING.md §Forbidden).
    /// Applies `leaf` to every branch of a nested ternary. Loops over the `no` branches and only
    /// recurses into `yes`. Returns `None` after logging a stack overflow.
    fn transpose_each_branch(
        &mut self,
        arg: Expr,
        leaf: &mut impl FnMut(&mut Self, Expr) -> Expr,
    ) -> Option<Expr> {
        let js_ast::ExprData::EIf(first) = arg.data else {
            return Some(leaf(self, arg));
        };
        if !self.stack_check.is_safe_to_recurse() || self.reported_stack_overflow.get() {
            self.report_stack_overflow(arg.loc);
            return None;
        }
        let root = Expr::init(E::If { ..*first }, arg.loc);
        let mut link = root.data.e_if().expect("infallible: variant checked");
        loop {
            link.yes = self.transpose_each_branch(link.yes, leaf)?;
            let no = link.no;
            let js_ast::ExprData::EIf(next) = no.data else {
                link.no = leaf(self, no);
                return Some(root);
            };
            link.no = Expr::init(E::If { ..*next }, no.loc);
            link = link.no.data.e_if().expect("infallible: variant checked");
        }
    }

    pub(crate) fn maybe_transpose_if_import(
        &mut self,
        arg: Expr,
        state: &TransposeState,
    ) -> Option<Expr> {
        self.transpose_each_branch(arg, &mut |p, branch| p.transpose_import(branch, state))
    }

    pub(crate) fn maybe_transpose_if_require(
        &mut self,
        arg: Expr,
        state: &TransposeState,
    ) -> Option<Expr> {
        self.transpose_each_branch(arg, &mut |p, branch| p.transpose_require(branch, state))
    }

    pub(crate) fn maybe_transpose_if_require_resolve(
        &mut self,
        arg: Expr,
        state: Expr,
    ) -> Option<Expr> {
        self.transpose_each_branch(arg, &mut |p, branch| {
            p.transpose_require_resolve(branch, state)
        })
    }

    /// Record the destructured property names of an `await import()` /
    /// `import().then(({...}) => ...)` / `require()` result under the given
    /// namespace ref. Returns `None` (and records nothing) if any property is
    /// not a simple `{key}` / `{key: ident}` / `{key = default}` shape — the
    /// caller must then leave the namespace escaped. A trailing `{...rest}`
    /// registers `rest` as a namespace local so later `rest.foo` accesses are
    /// recorded too. The expression itself is never rewritten.
    /// `keep_all`: every key counts as observed even if its local is never
    /// read (`export const { a } = …` re-exports it).
    pub(crate) fn try_track_dynamic_import_destructure(
        &mut self,
        namespace_ref: Ref,
        records: &[u32],
        properties: &[bun_ast::B::Property],
        keep_all: bool,
    ) -> Option<()> {
        let map = self
            .import_items_for_namespace
            .get_mut(&namespace_ref)
            .unwrap();
        let rest_ref = record_destructured_aliases(self.arena, map, properties, keep_all)?;
        if let Some((rest, loc)) = rest_ref {
            self.dynamic_import_copied_locals.insert(rest, ());
            self.register_dynamic_import_namespace_local_multi(rest, loc, records);
        }
        // The destructured locals live in this scope: a direct `eval` here can
        // read them (or the namespace) by name.
        for &import_record_id in records {
            self.imports_to_convert_from_dynamic_import
                .push(DeferredImportNamespace {
                    namespace: LocRef {
                        loc: bun_ast::Loc::EMPTY,
                        ref_: namespace_ref,
                    },
                    import_record_id,
                    scope: Some(self.current_scope.visit_span[0]),
                });
        }
        Some(())
    }

    /// Registers the items of each tracked call as named imports of its record,
    /// as `import { alias as local }` would: the linker matches each against
    /// the export and merges the symbol. One it does not bind reads as written
    /// (`LinkerContext::match_imports_with_exports_for_file`). An exported local
    /// stays a local, or an importer of this file would bind through it and
    /// load the module eagerly. Runs after `ImportScanner` records exports.
    fn register_dynamic_import_items(&mut self) {
        if self.dynamic_import_aliases.count() == 0 {
            return;
        }
        let mut exported: HashMap<Ref, ()> = HashMap::default();
        for export in self.named_exports.values() {
            exported.insert(export.ref_, ());
        }
        for i in 0..self.dynamic_import_aliases.count() {
            let record = self.dynamic_import_aliases.keys()[i];
            let items = self.dynamic_import_aliases.values()[i].items;
            for item in items.slice() {
                if exported.contains_key(&item.local) {
                    continue;
                }
                self.is_import_item.insert(item.local);
                // A name the importee does not export reads `undefined`, as it
                // does off a namespace object, rather than failing the build.
                self.symbols[item.local.inner_index() as usize].import_item_status =
                    bun_ast::ImportItemStatus::Generated;
                self.named_imports.put(
                    item.local,
                    js_ast::NamedImport {
                        alias: Some(item.alias),
                        alias_loc: bun_ast::Loc::EMPTY,
                        namespace_ref: item.namespace_ref,
                        import_record_index: record,
                        local_parts_with_uses: bun_alloc::AstAlloc::vec(),
                        alias_is_star: false,
                        is_exported: false,
                    },
                );
            }
        }
    }

    /// The import record `ns.name` reads an export of, when `ns` holds that one
    /// module's namespace, so the read can become an import item.
    pub(crate) fn dynamic_import_item_record(&self, ns: Ref, name: &[u8]) -> Option<u32> {
        if !self.options.bundle
            || self.options.output_format == options::Format::InternalBakeDev
            || self.dynamic_import_copied_locals.contains_key(&ns)
        {
            return None;
        }
        let &[record] = self.dynamic_import_namespace_locals.get(&ns)?.as_slice() else {
            return None;
        };
        if self.dynamic_import_needs_object.contains_key(&record)
            || is_require_marker(&self.import_records.items()[record as usize], name)
        {
            return None;
        }
        // A destructure of `ns` already holds the name with its own local.
        match self.import_items_for_namespace.get(&ns)?.get(name) {
            Some(existing) if !self.is_import_item.contains(existing.ref_) => None,
            _ => Some(record),
        }
    }

    /// `const { a, b: c } = …` or `.then(({ a }) => …)`: the locals may become
    /// import items. One already read (before its declaration, or from a
    /// function above it) stays a local, since that read must not see the
    /// export.
    pub(crate) fn note_destructured_locals(&mut self, properties: &[bun_ast::B::Property]) {
        // The dev server does not link, so nothing would bind them. A bound
        // name leaves the pattern, and `...rest` would then collect it.
        // Lowering a top-level `using` turns the pattern into an assignment.
        if !self.options.bundle
            || (self.will_wrap_module_in_try_catch_for_using && self.is_in_module_scope())
            || self.options.output_format == options::Format::InternalBakeDev
            || self.react_compiler_may_replace_body
            || properties
                .iter()
                .any(|p| p.flags.contains(bun_ast::flags::Property::IsSpread))
        {
            return;
        }
        for prop in properties {
            if let bun_ast::binding::Data::BIdentifier(id) = prop.value.data
                && prop.default_value.is_none()
                && !prop.flags.contains(bun_ast::flags::Property::IsSpread)
                && self.symbols[id.r#ref.inner_index() as usize].use_count_estimate == 0
            {
                self.dynamic_import_destructured_locals.insert(id.r#ref, ());
            }
        }
    }

    /// Register a user-declared local (`const|let|var ns`, `.then(ns => …)`,
    /// `{...rest}`) as a dynamic-import namespace so later `ns.foo` accesses
    /// are recorded for tree-shaking.
    pub(crate) fn register_dynamic_import_namespace_local(
        &mut self,
        local: Ref,
        loc: bun_ast::Loc,
        import_record_id: u32,
    ) {
        self.register_dynamic_import_namespace_local_multi(local, loc, &[import_record_id]);
    }

    /// One declaration binding `local` to any of `records` (a conditional
    /// initializer); its accesses are attributed to every one of them.
    pub(crate) fn register_dynamic_import_namespace_local_multi(
        &mut self,
        local: Ref,
        loc: bun_ast::Loc,
        records: &[u32],
    ) {
        // One local re-bound to another namespace later (`var {..., ...r} = `
        // twice, or an unwrap-cjs require local): accesses can't be
        // attributed, all escape.
        if self.import_items_for_namespace.contains_key(&local) {
            if let Some(others) = self.dynamic_import_namespace_locals.get(&local) {
                for r in others.clone() {
                    self.dynamic_import_escaped_records.insert(r, ());
                }
            }
            for &r in records {
                self.dynamic_import_escaped_records.insert(r, ());
            }
            return;
        }
        if records.is_empty() {
            return;
        }
        // `ns.a` can only be rewritten to `a` when `ns` is one namespace.
        if records.len() > 1 {
            for &r in records {
                self.dynamic_import_needs_object.insert(r, ());
            }
        }
        self.import_items_for_namespace
            .insert(local, ImportItemForNamespaceMap::default());
        self.dynamic_import_namespace_locals
            .insert(local, records.to_vec());
        if self.react_compiler_may_replace_body {
            self.dynamic_import_copied_locals.insert(local, ());
        }
        for &import_record_id in records {
            self.imports_to_convert_from_dynamic_import
                .push(DeferredImportNamespace {
                    namespace: LocRef { loc, ref_: local },
                    import_record_id,
                    scope: Some(self.current_scope.visit_span[0]),
                });
        }
    }

    /// One use of `ns` (counted by `record_usage`) is an accounted-for read.
    pub(crate) fn note_tracked_namespace_use(&mut self, ns: Ref) {
        if self.is_control_flow_dead {
            return;
        }
        let n = self.namespace_tracked_uses.entry(ns).or_default();
        *n = n.saturating_add(1);
    }

    /// `ns` in a position that only tests it for null/truthiness (`if (ns)`,
    /// `!ns`, `ns ? a : b`, `ns && …`, `ns == null`, `typeof ns`): no export is
    /// observed, so the use does not make the namespace escape.
    pub(crate) fn ignore_namespace_local_test_use(&mut self, expr: &Expr) {
        if let js_ast::ExprData::EIdentifier(id) = expr.data
            && self.dynamic_import_namespace_locals.contains_key(&id.ref_)
        {
            self.note_tracked_namespace_use(id.ref_);
        }
    }

    /// `const ns = cond ? require("./a") : cond2 ? await import("./b") : null` —
    /// collect the import records of the branches; `None` if any branch is
    /// something else.
    pub(crate) fn conditional_namespace_records(
        &mut self,
        mut expr: Expr,
        out: &mut Vec<u32>,
    ) -> Option<()> {
        while let js_ast::ExprData::EIf(e) = expr.data {
            if !self.stack_check.is_safe_to_recurse() || self.reported_stack_overflow.get() {
                self.report_stack_overflow(expr.loc);
                return None;
            }
            self.conditional_namespace_records(e.yes, out)?;
            expr = e.no;
        }
        match expr.data {
            js_ast::ExprData::ERequireString(req)
                if self.options.bundle && req.unwrapped_id.get().is_none() =>
            {
                out.push(req.import_record_index);
                Some(())
            }
            js_ast::ExprData::EAwait(aw) => match aw.value.data {
                js_ast::ExprData::EImport(im) if im.namespace_ref.is_valid() => {
                    self.note_tracked_namespace_use(im.namespace_ref);
                    out.push(im.import_record_index);
                    Some(())
                }
                _ => None,
            },
            js_ast::ExprData::ENull(_) | js_ast::ExprData::EUndefined(_) => Some(()),
            _ => None,
        }
    }

    /// `Promise.all([import("a"), import("b"), other])` — returns the array
    /// literal's items when the callee is the unbound global `Promise.all` and
    /// the single argument is an array literal without spread.
    pub(crate) fn promise_all_import_items(
        &self,
        call: &E::Call,
    ) -> Option<bun_ast::StoreRef<E::Array>> {
        let js_ast::ExprData::EDot(dot) = call.target.data else {
            return None;
        };
        if dot.optional_chain.is_some() || dot.name.slice() != b"all" {
            return None;
        }
        let js_ast::ExprData::EIdentifier(id) = dot.target.data else {
            return None;
        };
        let sym = &self.symbols[id.ref_.inner_index() as usize];
        if sym.kind != js_ast::symbol::Kind::Unbound || sym.original_name != b"Promise" {
            return None;
        }
        let args = call.args.slice();
        if args.len() != 1 {
            return None;
        }
        let js_ast::ExprData::EArray(arr) = args[0].data else {
            return None;
        };
        let items = arr.items.slice();
        if items
            .iter()
            .any(|e| matches!(e.data, js_ast::ExprData::ESpread(_)))
        {
            return None;
        }
        if !items
            .iter()
            .any(|e| matches!(e.data, js_ast::ExprData::EImport(im) if im.namespace_ref.is_valid()))
        {
            return None;
        }
        Some(arr)
    }

    /// Pair each `import()` in a `Promise.all([...])` array with the matching
    /// element of an array destructuring pattern and record the referenced
    /// exports (track-only: the expressions are left intact). An `import()`
    /// with no corresponding binding element observes no exports.
    pub(crate) fn track_promise_all_destructure(
        &mut self,
        arr: bun_ast::StoreRef<E::Array>,
        pattern: &bun_ast::B::Array,
    ) {
        if pattern.has_spread {
            return;
        }
        let items = arr.items.slice();
        let bindings = pattern.items.slice();
        for (i, item) in items.iter().enumerate() {
            let js_ast::ExprData::EImport(im) = item.data else {
                continue;
            };
            if !im.namespace_ref.is_valid() {
                continue;
            }
            let Some(b) = bindings.get(i) else {
                self.note_tracked_namespace_use(im.namespace_ref);
                continue;
            };
            if b.default_value.is_some() {
                continue;
            }
            match b.binding.data {
                bun_ast::binding::Data::BMissing(_) => {
                    self.note_tracked_namespace_use(im.namespace_ref)
                }
                bun_ast::binding::Data::BObject(obj) => {
                    if self
                        .try_track_dynamic_import_destructure(
                            im.namespace_ref,
                            &[im.import_record_index],
                            obj.properties(),
                            false,
                        )
                        .is_some()
                    {
                        self.note_tracked_namespace_use(im.namespace_ref);
                    }
                }
                bun_ast::binding::Data::BIdentifier(id) => {
                    let local = id.r#ref;
                    if self.import_items_for_namespace.contains_key(&local) {
                        continue;
                    }
                    self.register_dynamic_import_namespace_local(
                        local,
                        b.binding.loc,
                        im.import_record_index,
                    );
                    self.note_tracked_namespace_use(im.namespace_ref);
                }
                _ => {}
            }
        }
    }

    /// `require("str")` of an ES module returns its (wrapped or split-out)
    /// namespace, so the same referenced-export tracking as `import()`
    /// applies. Mints a namespace ref for the record so
    /// `try_track_dynamic_import_destructure` / `maybe_rewrite_property_access`
    /// can record aliases against it.
    pub(crate) fn require_namespace_ref(&mut self, req: E::RequireString) -> Option<Ref> {
        if !self.options.bundle || req.unwrapped_id.get().is_some() {
            return None;
        }
        let ns = self.new_symbol(js_ast::symbol::Kind::Other, b"require_ns");
        VecExt::append(&mut self.module_scope_mut().generated, ns);
        self.import_items_for_namespace
            .insert(ns, ImportItemForNamespaceMap::default());
        self.dynamic_import_namespace_locals
            .insert(ns, vec![req.import_record_index]);
        self.dynamic_import_copied_locals.insert(ns, ());
        self.imports_to_convert_from_dynamic_import
            .push(DeferredImportNamespace {
                namespace: LocRef {
                    loc: bun_ast::Loc::EMPTY,
                    ref_: ns,
                },
                import_record_id: req.import_record_index,
                scope: None,
            });
        Some(ns)
    }

    /// The string literals in the second argument of `import(path, { with: { ... } })`.
    fn attributes_of_import_options(&self, options: Expr) -> Option<bun_ast::ImportAttributes<'a>> {
        let options = options.data.e_object()?;
        let with =
            E::Object::get(&options, b"with").or_else(|| E::Object::get(&options, b"assert"))?;
        let mut entries = BumpVec::new_in(self.arena);
        for property in with.data.e_object()?.properties.slice() {
            if let (Some(key), Some(value)) = (property.key, property.value)
                && let Some(key_string) = key.data.as_e_string()
                && let Some(value_string) = value.data.as_e_string()
            {
                entries.push(bun_ast::ImportAttribute {
                    key: key_string.shallow_clone().slice(self.arena),
                    value: value_string.shallow_clone().slice(self.arena),
                    key_loc: key.loc,
                    value_loc: value.loc,
                });
            }
        }
        Some(bun_ast::ImportAttributes {
            entries: entries.into_bump_slice(),
        })
    }

    pub(crate) fn transpose_import(&mut self, arg: Expr, state: &TransposeState) -> Expr {
        // The argument must be a string
        if let Some(mut str_) = arg.data.as_e_string() {
            // Ignore calls to import() if the control flow is provably dead here.
            // We don't want to spend time scanning the required files if they will
            // never be used.
            if self.is_control_flow_dead {
                return self.new_expr(E::Null {}, arg.loc);
            }

            let import_record_index =
                self.add_import_record(ImportKind::Dynamic, arg.loc, str_.slice(self.arena));

            self.import_records.items_mut()[import_record_index as usize].phase =
                state.import_phase;
            if let Some(attributes) = self.attributes_of_import_options(state.import_options) {
                self.import_records.items_mut()[import_record_index as usize]
                    .set_attributes(attributes);
            }

            self.import_records.items_mut()[import_record_index as usize]
                .flags
                .set(
                    bun_ast::ImportRecordFlags::HANDLES_IMPORT_ERRORS,
                    match state.consumer {
                        Consumer::Await => self.fn_or_arrow_data_visit.try_body_count != 0,
                        Consumer::CatchChain => true,
                        Consumer::Declaration | Consumer::Other => false,
                    },
                );
            self.import_records_for_current_part
                .push(import_record_index);

            // Mint a namespace symbol for this import() so that property
            // accesses / destructuring of the awaited result can be recorded
            // and the importee's unobserved exports tree-shaken. It counts as
            // escaped unless exactly the consumer of this expression (`s_local`,
            // `maybe_rewrite_property_access`, `.then`, …) notes a tracked use.
            let namespace_ref = if self.options.bundle
                && state.import_phase != bun_ast::ImportPhase::Source
                && self.options.output_format != options::Format::InternalBakeDev
            {
                let path_name = fs::PathName::init(str_.slice(self.arena));
                let name: &'a [u8] = bun_alloc::arena_format!(
                    in self.arena,
                    "import_{}",
                    bun_core::fmt::fmt_identifier(path_name.non_unique_name_string_base())
                )
                .into_bump_str()
                .as_bytes();
                let ns = self.new_symbol(js_ast::symbol::Kind::Other, name);
                VecExt::append(&mut self.module_scope_mut().generated, ns);
                self.import_items_for_namespace
                    .insert(ns, ImportItemForNamespaceMap::default());
                self.imports_to_convert_from_dynamic_import
                    .push(DeferredImportNamespace {
                        namespace: LocRef {
                            loc: arg.loc,
                            ref_: ns,
                        },
                        import_record_id: import_record_index,
                        // The synthetic ref is not a source-visible name, so a
                        // direct `eval()` in this scope cannot observe it.
                        scope: None,
                    });
                ns
            } else {
                Ref::NONE
            };

            return self.new_expr(
                E::Import {
                    expr: arg,
                    import_record_index,
                    options: state.import_options,
                    namespace_ref,
                },
                state.loc,
            );
        }

        if self.options.warn_about_unbundled_modules {
            // Use a debug log so people can see this if they want to
            let r = js_lexer::range_of_identifier(self.source, state.loc);
            self.log()
                .add_range_debug(
                    Some(self.source),
                    r,
                    b"This \"import\" expression cannot be bundled because the argument is not a string literal",
                );
        }

        self.check_dynamic_specifier(arg, arg.loc, "import()");
        self.reject_phase_import_without_record_in_dev_server(state.import_phase, state.loc);
        if state.import_phase == bun_ast::ImportPhase::Source
            && let Some(call) =
                self.lower_source_import_without_record(arg, state.import_options, state.loc)
        {
            return call;
        }

        self.new_expr(
            E::Import {
                expr: arg,
                options: state.import_options,
                import_record_index: E::Import::no_record(state.import_phase),
                namespace_ref: Ref::NONE,
            },
            state.loc,
        )
    }

    /// `import.source(a, b)` to `__importSource(a, import.meta, b)`, for a browser.
    pub(crate) fn lower_source_import_without_record(
        &mut self,
        specifier: Expr,
        import_options: Expr,
        loc: bun_ast::Loc,
    ) -> Option<Expr> {
        let format = self.options.output_format;
        if !self.options.features.lower_import_source || format == options::Format::InternalBakeDev
        {
            return None;
        }
        let warn = |text: &'static [u8]| {
            if !self.is_control_flow_dead {
                let range = js_lexer::range_of_identifier(self.source, loc);
                self.log().add_range_warning(Some(self.source), range, text);
            }
        };
        if format != options::Format::Esm {
            warn(b"import.source() stays as written unless the output format is \"esm\", and a browser may not parse it");
            return None;
        }
        if specifier.data.as_e_string().is_some() {
            warn(b"This import.source() is not bundled because its options may have side effects");
        }
        let args = [
            specifier,
            self.new_expr(E::ImportMeta {}, loc),
            import_options,
        ];
        let args = &args[..args.len() - usize::from(import_options.is_missing())];
        Some(self.call_runtime(loc, b"__importSource", ExprNodeList::from_slice(args)))
    }

    /// The dev server has no loader for `import.defer()`, and a browser may not parse the syntax itself.
    pub(crate) fn reject_phase_import_without_record_in_dev_server(
        &mut self,
        phase: bun_ast::ImportPhase,
        loc: bun_ast::Loc,
    ) {
        if self.options.output_format == options::Format::InternalBakeDev
            && phase == bun_ast::ImportPhase::Defer
        {
            self.log().add_range_error(
                Some(self.source),
                js_lexer::range_of_identifier(self.source, loc),
                b"Bundling deferred imports is not supported in the development server",
            );
        }
    }

    pub(crate) fn transpose_require_resolve(
        &mut self,
        arg: Expr,
        require_resolve_ref: Expr,
    ) -> Expr {
        // The argument must be a string
        if matches!(arg.data, js_ast::ExprData::EString(_)) {
            return self.transpose_require_resolve_known_string(arg, require_resolve_ref.loc);
        }

        if self.options.warn_about_unbundled_modules {
            // Use a debug log so people can see this if they want to
            let r = js_lexer::range_of_identifier(self.source, arg.loc);
            self.log()
                .add_range_debug(
                    Some(self.source),
                    r,
                    b"This \"require.resolve\" expression cannot be bundled because the argument is not a string literal",
                );
        }

        self.check_dynamic_specifier(arg, arg.loc, "require.resolve()");

        self.new_expr(
            E::Call {
                target: require_resolve_ref,
                args: ExprNodeList::init_one(arg),
                ..Default::default()
            },
            arg.loc,
        )
    }

    #[inline]
    pub(crate) fn transpose_require_resolve_known_string(
        &mut self,
        arg: Expr,
        loc: bun_ast::Loc,
    ) -> Expr {
        debug_assert!(matches!(arg.data, js_ast::ExprData::EString(_)));

        // Ignore calls to import() if the control flow is provably dead here.
        // We don't want to spend time scanning the required files if they will
        // never be used.
        if self.is_control_flow_dead {
            return self.new_expr(E::Null {}, arg.loc);
        }

        let import_record_index = self.add_import_record(
            ImportKind::RequireResolve,
            arg.loc,
            arg.data
                .e_string()
                .expect("infallible: variant checked")
                .string(self.arena),
        );
        self.import_records.items_mut()[import_record_index as usize]
            .flags
            .set(
                bun_ast::ImportRecordFlags::HANDLES_IMPORT_ERRORS,
                self.fn_or_arrow_data_visit.try_body_count != 0,
            );
        self.import_records_for_current_part
            .push(import_record_index);

        self.new_expr(
            E::RequireResolveString {
                import_record_index,
            },
            loc,
        )
    }

    pub(crate) fn transpose_require(&mut self, arg: Expr, state: &TransposeState) -> Expr {
        if !self.options.features.allow_runtime {
            return self.new_expr(
                E::Call {
                    target: self.value_for_require(arg.loc),
                    args: ExprNodeList::init_one(arg),
                    ..Default::default()
                },
                arg.loc,
            );
        }

        match arg.data {
            js_ast::ExprData::EString(mut str_) => {
                // Ignore calls to require() if the control flow is provably dead here.
                // We don't want to spend time scanning the required files if they will
                // never be used.
                if self.is_control_flow_dead {
                    return Expr {
                        data: null_expr_data(),
                        loc: arg.loc,
                    };
                }

                str_.resolve_rope_if_needed(self.arena);
                let pathname = str_.string(self.arena);
                let path = fs::Path::init(pathname);

                let handles_import_errors =
                    self.fn_or_arrow_data_visit.try_body_count != 0 || state.was_aliased_require;

                // For unwrapping CommonJS into ESM to fully work
                // we must also unwrap requires into imports.
                let should_unwrap_require = self.options.features.unwrap_commonjs_to_esm
                    && (self.unwrap_all_requires
                        || path_package_name(&path)
                            .map(|pkg| self.options.features.should_unwrap_require(pkg))
                            .unwrap_or(false))
                    // We cannot unwrap a require wrapped in a try/catch because
                    // import statements cannot be wrapped in a try/catch and
                    // require cannot return a promise.
                    && !handles_import_errors;

                if should_unwrap_require {
                    let import_record_index = self.add_import_record_by_range_and_path(
                        ImportKind::Stmt,
                        self.source.range_of_string(arg.loc),
                        &path,
                    );
                    self.import_records.items_mut()[import_record_index as usize]
                        .flags
                        .set(
                            bun_ast::ImportRecordFlags::HANDLES_IMPORT_ERRORS,
                            handles_import_errors,
                        );

                    // Note that this symbol may be completely removed later.
                    let path_name = fs::PathName::init(pathname);
                    // Render the sanitized-identifier formatter into the bump arena.
                    let name: &'a [u8] = {
                        use core::fmt::Write as _;
                        let mut buf = bun_alloc::ArenaString::new_in(self.arena);
                        write!(
                            &mut buf,
                            "{}",
                            bun_core::fmt::fmt_identifier(path_name.non_unique_name_string_base())
                        )
                        .expect("unreachable");
                        buf.into_bump_str().as_bytes()
                    };
                    let namespace_ref = self.new_symbol(js_ast::symbol::Kind::Other, name);

                    self.imports_to_convert_from_require
                        .push(DeferredImportNamespace {
                            namespace: LocRef {
                                ref_: namespace_ref,
                                loc: arg.loc,
                            },
                            import_record_id: import_record_index,
                            scope: None,
                        });
                    self.import_items_for_namespace
                        .insert(namespace_ref, ImportItemForNamespaceMap::default());
                    self.record_usage(namespace_ref);

                    if state.consumer != Consumer::Declaration {
                        return self.new_expr(
                            E::Identifier {
                                ref_: namespace_ref,
                                ..Default::default()
                            },
                            arg.loc,
                        );
                    }

                    let unwrapped_id = E::UnwrappedRequireIndex::init(
                        u32::try_from(self.imports_to_convert_from_require.len() - 1)
                            .expect("int cast"),
                    )
                    .to_optional();
                    return self.new_expr(
                        E::RequireString {
                            import_record_index,
                            unwrapped_id,
                        },
                        state.loc,
                    );
                }

                let import_record_index = self.add_import_record_by_range_and_path(
                    ImportKind::Require,
                    self.source.range_of_string(arg.loc),
                    &path,
                );
                self.import_records.items_mut()[import_record_index as usize]
                    .flags
                    .set(
                        bun_ast::ImportRecordFlags::HANDLES_IMPORT_ERRORS,
                        handles_import_errors,
                    );
                self.import_records.items_mut()[import_record_index as usize]
                    .flags
                    .set(
                        bun_ast::ImportRecordFlags::WAS_ALIASED_REQUIRE,
                        state.was_aliased_require,
                    );
                self.import_records_for_current_part
                    .push(import_record_index);
                if self.options.features.lists_loads && self.while_loading.functions_around == 0 {
                    self.while_loading.requires.push(import_record_index);
                }

                self.new_expr(
                    E::RequireString {
                        import_record_index,
                        ..Default::default()
                    },
                    state.loc,
                )
            }
            _ => {
                self.check_dynamic_specifier(arg, arg.loc, "require()");
                self.record_usage_of_runtime_require();
                self.new_expr(
                    E::Call {
                        target: self.value_for_require(arg.loc),
                        args: ExprNodeList::init_one(arg),
                        ..Default::default()
                    },
                    arg.loc,
                )
            }
        }
    }

    #[inline]
    pub(crate) fn should_unwrap_common_js_to_esm(&self) -> bool {
        self.options.features.unwrap_commonjs_to_esm
    }

    // ─── Parser.rs `_parse` calls these names (commonjs as one word); other ───
    // ─── visit modules call the `_common_js_` two-word forms above. Keep    ───
    // ─── both spellings until call sites are reconciled.                   ───
    #[inline]
    pub(crate) fn should_unwrap_commonjs_to_esm(&self) -> bool {
        self.should_unwrap_common_js_to_esm()
    }
    #[inline]
    pub(crate) fn is_deoptimized_commonjs(&self) -> bool {
        self.is_deoptimized_common_js()
    }
    #[inline]
    pub(crate) fn deoptimize_commonjs_named_exports(&mut self) {
        self.deoptimize_common_js_named_exports();
    }

    fn clear_symbol_usages_from_dead_part(&mut self, part: &js_ast::Part) {
        let symbol_use_refs = part.symbol_uses.keys();
        let symbol_use_values = part.symbol_uses.values();
        let symbols = self.symbols.as_mut_slice();

        debug_assert_eq!(symbol_use_refs.len(), symbol_use_values.len());
        for (r#ref, prev) in symbol_use_refs.iter().zip(symbol_use_values) {
            symbols[r#ref.inner_index() as usize].use_count_estimate = symbols
                [r#ref.inner_index() as usize]
                .use_count_estimate
                .saturating_sub(prev.count_estimate());
        }
        let declared_refs = part.declared_symbols.refs();
        for declared in declared_refs {
            symbols[declared.inner_index() as usize].use_count_estimate = 0;
        }
    }

    // s() lives in the impl block above (deduped).

    fn take_scope_uses(&mut self) -> js_ast::ast_result::ScopeUseList {
        use js_ast::ast_result::{ScopeUseList, ScopeUseSpan};
        if !self.track_scope_uses {
            return ScopeUseList::default();
        }
        // The module scope is never popped.
        self.module_scope_mut().visit_span[1] = self.visit_scope_count.saturating_sub(1);
        let file = ScopeUseSpan::whole_file;
        let mut spans = core::mem::take(&mut self.span_uses);
        for span in &mut spans {
            if let Some(&last) = self.class_body_ends.get(span.first as usize) {
                span.last = last;
            }
        }
        // `module.exports` prints as `exports`, `exports` may print as
        // `module.exports`.
        spans.push(file(self.exports_ref.inner_index()));
        spans.push(file(self.module_ref.inner_index()));
        // The parser may print a temporary or helper it generated in a deeper
        // scope than it referenced it in; not so its generated import items.
        fn generated(symbols: &[Symbol], scope: &Scope, spans: &mut Vec<ScopeUseSpan>) {
            scope.prefetch_later_scopes();
            for ref_ in scope.generated.slice() {
                if symbols[ref_.inner_index() as usize].kind != js_ast::symbol::Kind::Import {
                    spans.push(ScopeUseSpan::whole_file(ref_.inner_index()));
                }
            }
            for child in scope.children() {
                generated(symbols, child, spans);
            }
        }
        generated(self.symbols.as_slice(), self.module_scope(), &mut spans);
        spans.sort_numbers();
        spans.dedup();

        let list = ScopeUseList {
            tracked: true,
            points: bun_alloc::AstAlloc::vec_from_slice(&self.scope_uses),
            spans: bun_alloc::AstAlloc::vec_from_slice(&spans),
        };
        self.scope_uses = Vec::new();
        list
    }

    fn compute_character_frequency(&self, renamed: &js_ast::CharFreq) -> Option<js_ast::CharFreq> {
        if !self.options.features.minify_identifiers || self.is_source_runtime() {
            return None;
        }

        // Add everything in the file to the histogram
        let mut freq = *renamed;

        freq.scan(&self.source.contents, 1);

        // Subtract out all comments
        for comment_range in self.lexer.all_comments.iter() {
            freq.scan(self.source.text_for_range(*comment_range), -1);
        }

        // Subtract out all import paths
        for record in self.import_records.items() {
            freq.scan(record.path.text, -1);
        }

        // TODO: mangledProps

        Some(freq)
    }

    // new_expr() lives in the impl block above (deduped).

    /// Bump-allocate a binding payload and wrap it in `Binding`.
    ///
    /// If a caller needs to wrap an already-stored payload, construct
    /// `Binding { loc, data }` directly.
    #[inline]
    pub(crate) fn b<T>(&mut self, t: T, loc: bun_ast::Loc) -> Binding
    where
        T: js_ast::binding::BindingAlloc,
    {
        Binding::alloc(self.arena, t, loc)
    }

    pub(crate) fn record_exported_binding(&mut self, binding: Binding) {
        match binding.data {
            js_ast::b::B::BMissing(_) => {}
            js_ast::b::B::BIdentifier(ident) => {
                let ident = ident.get();
                let name = self.symbols[ident.r#ref.inner_index() as usize].original_name;
                self.record_export(binding.loc, name, ident.r#ref);
            }
            js_ast::b::B::BArray(array) => {
                for prop in array.items.slice() {
                    self.record_exported_binding(prop.binding);
                }
            }
            js_ast::b::B::BObject(obj) => {
                for prop in obj.properties.slice() {
                    self.record_exported_binding(prop.value);
                }
            }
        }
    }

    pub(crate) fn record_export(&mut self, loc: bun_ast::Loc, alias: &'a [u8], r#ref: Ref) {
        if let Some(name) = self.named_exports.get(alias) {
            // Duplicate exports are an error
            let notes: Box<[bun_ast::Data]> = Box::new([bun_ast::Data {
                text: std::borrow::Cow::Owned(
                    format!(
                        "\"{}\" was originally exported here",
                        bstr::BStr::new(alias)
                    )
                    .into_bytes(),
                ),
                location: bun_ast::Location::init_or_null(
                    Some(self.source),
                    js_lexer::range_of_identifier(self.source, name.alias_loc),
                ),
                ..Default::default()
            }]);
            self.log().add_range_error_fmt_with_notes(
                Some(self.source),
                js_lexer::range_of_identifier(self.source, loc),
                notes,
                format_args!(
                    "Multiple exports with the same name \"{}\"",
                    bstr::BStr::new(bun_core::trim(alias, b"\"'"))
                ),
            );
        } else if !self.is_deoptimized_common_js() {
            self.named_exports.put(
                alias,
                js_ast::NamedExport {
                    alias_loc: loc,
                    // "export var a; var a": the parts are listed under the merged symbol.
                    ref_: js_ast::symbol::follow_symbols(&self.symbols, r#ref),
                },
            );
        }
    }

    pub(crate) fn is_deoptimized_common_js(&self) -> bool {
        self.commonjs_named_exports_deoptimized && self.commonjs_named_exports.count() > 0
    }

    pub(crate) fn record_usage(&mut self, ref_: Ref) {
        self.record_usage_impl(ref_, true);
    }

    pub(crate) fn record_scope_use(&mut self, ref_: Ref) {
        use js_ast::ast_result::ScopeUseSpan;
        if !self.track_scope_uses {
            return;
        }
        let symbol = ref_.inner_index();
        let scope = &*self.current_scope;
        let class_body = |first| ScopeUseSpan {
            symbol,
            first,
            last: u32::MAX,
        };
        if scope.visit_span[0] == u32::MAX {
            // The parse pass (TypeScript decorator metadata resolves type
            // names then): no scope numbering yet.
            self.span_uses.push(ScopeUseSpan::whole_file(symbol));
        } else if scope.kind == js_ast::scope::Kind::ClassBody {
            // A field initializer is visited in the class body scope but may
            // be printed inside the constructor.
            let span = class_body(scope.visit_span[0]);
            if self.span_uses.last() != Some(&span) {
                self.span_uses.push(span);
            }
        } else {
            let point = js_ast::ast_result::ScopeUse {
                scope: scope.visit_span[0],
                symbol,
            };
            if self.scope_uses.last().copied() != Some(point) {
                self.scope_uses.push(point);
            }
        }
        for &first in &self.field_init_class_bodies {
            if self.span_uses.last() != Some(&class_body(first)) {
                self.span_uses.push(class_body(first));
            }
        }
    }

    /// The current part's use entry for `ref_`, created if absent.
    fn part_use(&mut self, ref_: Ref) -> &mut js_ast::symbol::Use {
        let i = ref_.inner_index() as usize;
        if i >= self.part_use_slot.len() {
            self.part_use_slot.resize(self.symbols.len(), 0);
        }
        let slot = self.part_use_slot[i];
        let index = if (slot >> 32) as u32 == self.part_generation {
            slot as u32 as usize
        } else {
            let index = self.part_uses.len();
            self.part_use_slot[i] = (u64::from(self.part_generation) << 32) | index as u64;
            self.part_uses.push((ref_, js_ast::symbol::Use::default()));
            index
        };
        &mut self.part_uses[index].1
    }

    fn existing_part_use(&mut self, ref_: Ref) -> Option<&mut js_ast::symbol::Use> {
        let slot = *self.part_use_slot.get(ref_.inner_index() as usize)?;
        if (slot >> 32) as u32 != self.part_generation {
            return None;
        }
        Some(&mut self.part_uses[slot as u32 as usize].1)
    }

    /// Drop the current part's uses of `ref_`.
    pub(crate) fn forget_part_use(&mut self, ref_: Ref) {
        if let Some(slot) = self.part_use_slot.get_mut(ref_.inner_index() as usize) {
            *slot = 0;
        }
    }

    /// The current part's uses as a map; starts the next part.
    pub(crate) fn take_symbol_uses(&mut self) -> SymbolUseMap {
        let mut map = SymbolUseMap::default();
        map.ensure_total_capacity(self.part_uses.len());
        let generation = u64::from(self.part_generation) << 32;
        for (at, &(ref_, use_)) in self.part_uses.iter().enumerate() {
            if self.part_use_slot[ref_.inner_index() as usize] == generation | at as u64 {
                map.put_assume_capacity(ref_, use_);
            }
        }
        self.part_uses.clear();
        self.part_generation += 1;
        map
    }

    /// See `used_by_deleted_exports`.
    pub(crate) fn record_usage_by_deleted_export(&mut self, ref_: Ref) {
        let index = ref_.inner_index();
        if !self.used_by_deleted_exports.contains(&index) {
            self.used_by_deleted_exports.push(index);
        }
    }

    /// `scope_use = false`: the reference can never be captured by renaming
    /// another binding (an unbound global, whose name every scope already
    /// avoids), so `scope_uses` skips it.
    pub(crate) fn record_usage_impl(&mut self, ref_: Ref, scope_use: bool) {
        // The use count stored in the symbol is used for generating symbol names
        // during minification. These counts shouldn't include references inside dead
        // code regions since those will be culled.
        if self.is_control_flow_dead && self.in_deleted_export {
            self.record_usage_by_deleted_export(ref_);
        }
        if !self.is_control_flow_dead {
            debug_assert!(self.symbols.len() > ref_.inner_index() as usize);
            self.symbols[ref_.inner_index() as usize].use_count_estimate += 1;
            self.part_use(ref_).add_scoped(1);
            if scope_use {
                self.record_scope_use(ref_);
            }
        } else if self.is_in_dead_clause {
            self.count_commonjs_use_in_dead_clause(ref_, 1);
        }

        // The correctness of TypeScript-to-JavaScript conversion relies on accurate
        // symbol use counts for the whole file, including dead code regions. This is
        // tracked separately in a parser-only data structure.
        if TYPESCRIPT {
            self.ts_use_counts[ref_.inner_index() as usize] += 1;
        }
    }

    /// Marks the root of the link chain, the symbol `symbol::Map::follow`
    /// returns. A block `var n` hoisted onto a parameter `n` is a linked ref
    /// of the same variable.
    pub(crate) fn record_assignment(symbols: &mut [Symbol], ref_: Ref) {
        let root = js_ast::symbol::follow_symbols(symbols, ref_);
        symbols[root.inner_index() as usize].set_has_been_assigned_to(true);
    }

    /// See `Symbol::import_used_as_value`.
    fn note_import_use(&mut self, ref_: Ref, used_as: UsedAs) {
        if !used_as.is_object() && !self.is_control_flow_dead {
            self.symbols[ref_.inner_index() as usize].set_import_used_as_value(true);
        }
    }

    /// The renamer follows links before it reads the flag, so pin the whole chain.
    pub(crate) fn set_must_not_be_renamed_through_links(&mut self, ref_: Ref) {
        let mut ref_ = ref_;
        loop {
            let symbol = &mut self.symbols[ref_.inner_index() as usize];
            symbol.set_must_not_be_renamed(true);
            if !symbol.has_link() {
                return;
            }
            ref_ = symbol.link.get();
        }
    }

    pub(crate) fn log_arrow_arg_errors(&mut self, errors: &mut DeferredArrowArgErrors) {
        if errors.invalid_expr_await.len > 0 {
            let r = errors.invalid_expr_await;
            self.log().add_range_error(
                Some(self.source),
                r,
                b"Cannot use an \"await\" expression here",
            );
        }

        if errors.invalid_expr_yield.len > 0 {
            let r = errors.invalid_expr_yield;
            self.log().add_range_error(
                Some(self.source),
                r,
                b"Cannot use a \"yield\" expression here",
            );
        }
    }

    // Only reached while building diagnostics — keep it off the hot parse path.
    #[cold]
    #[inline(never)]
    pub(crate) fn key_name_for_error(&mut self, key: &js_ast::Expr) -> &'a [u8] {
        match &key.data {
            js_ast::ExprData::EString(s) => s.string(self.arena),
            js_ast::ExprData::EPrivateIdentifier(private) => self.load_name_from_ref(private.ref_),
            _ => b"property",
        }
    }

    /// A sloppy `eval("var x")` in a function between here and the declaration of `x` shadows it.
    #[inline(never)]
    fn could_be_shadowed_by_direct_eval(&self, ref_: Ref) -> bool {
        if !self.module_scope().contains_direct_eval {
            return false;
        }
        let name = self.load_name_from_ref(ref_);
        let hash = Scope::get_member_hash(name);
        self.open_scopes()
            .take_while(|scope| scope.get_member_with_hash(name, hash).is_none())
            .any(|scope| {
                scope.contains_direct_eval
                    && scope.kind_stops_hoisting()
                    && scope.strict_mode == js_ast::StrictModeKind::SloppyMode
            })
    }

    /// This function is very very hot.
    pub(crate) fn handle_identifier(
        &mut self,
        loc: bun_ast::Loc,
        ident: E::Identifier,
        used_as: UsedAs,
    ) -> Expr {
        let ref_ = ident.ref_;

        if self.options.features.inlining
            && self.may_have_const_value.contains(ref_)
            && let Some(&replacement) = self.const_values.get(&ref_)
        {
            if !ident.must_keep_due_to_with_stmt()
                && !used_as.is_assigned_or_deleted()
                && !self.could_be_shadowed_by_direct_eval(ref_)
            {
                self.ignore_usage(ref_);
                return replacement;
            }
            if used_as.is_assigned()
                && let Some(target) = self.assign_to_const_value(ref_, loc)
            {
                return target;
            }
        }

        // Run-time TypeError per spec; only hard-error when bundling (scope hoisting would hide it).
        if used_as.is_assigned_or_deleted()
            && self.symbols[ref_.inner_index() as usize].kind == js_ast::symbol::Kind::Import
        {
            let r = js_lexer::range_of_identifier(self.source, loc);
            let original = self.symbols[ref_.inner_index() as usize].original_name;
            if self.options.bundle {
                self.log().add_range_error_fmt(
                    Some(self.source),
                    r,
                    format_args!("Cannot assign to import \"{}\"", bstr::BStr::new(original)),
                );
            } else if self.warns_about_weird_code() {
                self.log().add_range_warning_fmt(
                    Some(self.source),
                    r,
                    format_args!(
                        "This assignment will throw because \"{}\" is an import",
                        bstr::BStr::new(original)
                    ),
                );
            }
        }

        // Substitute an EImportIdentifier now if this has a namespace alias
        if !used_as.is_assigned_or_deleted() {
            // copy the alias out so the &self.symbols borrow is released
            // before the &mut self calls below.
            let ns_alias_opt = self.symbols[ref_.inner_index() as usize]
                .namespace_alias
                .as_ref()
                .map(|a| (a.namespace_ref, a.alias));
            if let Some((ns_ref, alias_ptr)) = ns_alias_opt {
                let alias: &'a [u8] = alias_ptr.slice();
                if let Some(&js_ast::ts::Data::Namespace(ns)) =
                    self.ref_to_ts_namespace_member.get(&ns_ref)
                {
                    let ns_map: &js_ast::TSNamespaceMemberMap = &ns;
                    if let Some(member) = ns_map.get(alias) {
                        match member.data {
                            js_ast::ts::Data::EnumNumber(num) => {
                                let name = self.symbols[ref_.inner_index() as usize].original_name;
                                return self.wrap_inlined_enum(
                                    Expr {
                                        loc,
                                        data: js_ast::ExprData::ENumber(E::Number::new(num)),
                                    },
                                    name,
                                );
                            }
                            js_ast::ts::Data::EnumString(str_ptr) => {
                                let name = self.symbols[ref_.inner_index() as usize].original_name;
                                let value = self.new_expr(&*str_ptr, loc);
                                return self.wrap_inlined_enum(value, name);
                            }
                            js_ast::ts::Data::Namespace(map) => {
                                let target = self.new_expr(E::Identifier::init(ns_ref), loc);
                                let expr = self.new_expr(
                                    E::Dot {
                                        target,
                                        name: alias.into(),
                                        name_loc: loc,
                                        ..Default::default()
                                    },
                                    loc,
                                );
                                self.ts_namespace = RecentlyVisitedTSNamespace {
                                    expr: expr.data,
                                    map: Some(map),
                                };
                                return expr;
                            }
                            _ => {}
                        }
                    }
                }

                self.note_import_use(ref_, used_as);
                return self.new_expr(E::ImportIdentifier::new(ident.ref_), loc);
            }
        }

        // Substitute an EImportIdentifier now if this is an import item
        if self.is_import_item.contains(ref_) {
            self.note_import_use(ref_, used_as);
            return self.new_expr(E::ImportIdentifier::new(ref_), loc);
        }

        if TYPESCRIPT {
            if let Some(member_data) = self.ref_to_ts_namespace_member.get(&ref_) {
                match member_data {
                    js_ast::ts::Data::EnumNumber(num) => {
                        let num = *num;
                        let name = self.symbols[ref_.inner_index() as usize].original_name;
                        return self.wrap_inlined_enum(
                            Expr {
                                loc,
                                data: js_ast::ExprData::ENumber(E::Number::new(num)),
                            },
                            name,
                        );
                    }
                    js_ast::ts::Data::EnumString(str_ptr) => {
                        let str_ptr = *str_ptr;
                        let name = self.symbols[ref_.inner_index() as usize].original_name;
                        let value = self.new_expr(&*str_ptr, loc);
                        return self.wrap_inlined_enum(value, name);
                    }
                    js_ast::ts::Data::Namespace(map) => {
                        let map = *map;
                        let expr = Expr {
                            data: js_ast::ExprData::EIdentifier(ident),
                            loc,
                        };
                        self.ts_namespace = RecentlyVisitedTSNamespace {
                            expr: expr.data,
                            map: Some(map),
                        };
                        return expr;
                    }
                    _ => {}
                }
            }

            // Substitute a namespace export reference now if appropriate
            if let Some(ns_ref) = self.is_exported_inside_namespace.get(&ref_).copied() {
                let name = self.symbols[ref_.inner_index() as usize].original_name;

                self.record_usage(ns_ref);
                let target = self.new_expr(E::Identifier::init(ns_ref), loc);
                let prop = self.new_expr(
                    E::Dot {
                        target,
                        name: name.into(),
                        name_loc: loc,
                        ..Default::default()
                    },
                    loc,
                );

                if matches!(self.ts_namespace.expr, js_ast::ExprData::EIdentifier(e) if e.ref_.eql(ident.ref_))
                {
                    self.ts_namespace.expr = prop.data;
                }

                return prop;
            }
        }

        Expr {
            data: js_ast::ExprData::EIdentifier(ident),
            loc,
        }
    }

    /// `var { a, b } = require("path")`
    #[optimize(size)]
    #[inline(never)]
    fn generate_require_stmt(
        &mut self,
        import_path: &'a [u8],
        imports: &[(&'static [u8], Ref)],
        parts: &mut ListManaged<'a, js_ast::Part>,
        tag: bun_ast::PartTag,
    ) -> Result<(), crate::Error> {
        let import_record_id =
            self.add_import_record_by_range(ImportKind::Require, bun_ast::Range::NONE, import_path);
        if tag == bun_ast::PartTag::Runtime {
            let record = &mut self.import_records.items_mut()[import_record_id as usize];
            record.path.namespace = b"runtime";
            record.flags.insert(bun_ast::ImportRecordFlags::IS_INTERNAL);
        }
        let mut declared_symbols = bun_ast::DeclaredSymbolList::default();
        declared_symbols.ensure_total_capacity(imports.len())?;
        let mut properties = BumpVec::<B::Property>::with_capacity_in(imports.len(), self.arena);
        for &(alias, r) in imports {
            let key = self.new_expr(E::String::init(alias), bun_ast::Loc::EMPTY);
            let value = self.b(B::Identifier { r#ref: r }, bun_ast::Loc::EMPTY);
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
        let binding = self.b(
            B::Object {
                properties: bun_ast::StoreSlice::from_bump(properties),
                is_single_line: true,
                close_brace_loc: bun_ast::Loc::EMPTY,
            },
            bun_ast::Loc::EMPTY,
        );
        let value = self.new_expr(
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
        let stmt = self.s(
            S::Local {
                kind: js_ast::LocalKind::KVar,
                decls,
                ..Default::default()
            },
            bun_ast::Loc::EMPTY,
        );
        parts.push(js_ast::Part {
            stmts: self.arena.alloc_slice_fill_with(1, |_| stmt).into(),
            declared_symbols,
            import_record_indices: js_ast::PartImportRecordIndices::init_one(import_record_id),
            tag,
            ..Default::default()
        });
        Ok(())
    }

    /// `imports` holds the name of each export and the symbol it is bound to.
    pub(crate) fn generate_import_stmt(
        &mut self,
        import_path: &'a [u8],
        imports: &[(&'static [u8], Ref)],
        parts: &mut ListManaged<'a, js_ast::Part>,
        kind: ImportKind,
        prefix: &'static [u8],
        tag: bun_ast::PartTag,
    ) -> Result<(), crate::Error> {
        if kind == ImportKind::Require {
            return self.generate_require_stmt(import_path, imports, parts, tag);
        }

        let arena = self.arena;
        let is_internal = tag == bun_ast::PartTag::Runtime;
        let import_record_i =
            self.add_import_record_by_range(ImportKind::Stmt, bun_ast::Range::NONE, import_path);
        {
            let import_record = &mut self.import_records.items_mut()[import_record_i as usize];
            if is_internal {
                import_record.path.namespace = b"runtime";
            }
            import_record
                .flags
                .set(bun_ast::ImportRecordFlags::IS_INTERNAL, is_internal);
        }
        // Render the sanitized-identifier formatter into the bump arena (same
        // pattern as `transpose_require` above).
        let import_path_identifier: &'a [u8] = {
            use core::fmt::Write as _;
            let base = self.import_records.items()[import_record_i as usize]
                .path
                .name()
                .non_unique_name_string_base();
            let mut buf = bun_alloc::ArenaString::new_in(arena);
            write!(&mut buf, "{}", bun_core::fmt::fmt_identifier(base)).expect("unreachable");
            buf.into_bump_str().as_bytes()
        };
        let mut namespace_identifier =
            BumpVec::with_capacity_in(import_path_identifier.len() + prefix.len(), arena);
        namespace_identifier.extend_from_slice(prefix);
        namespace_identifier.extend_from_slice(import_path_identifier);
        let namespace_identifier = namespace_identifier.into_bump_slice();

        let clause_items =
            arena.alloc_slice_fill_with::<js_ast::ClauseItem, _>(imports.len(), |_| {
                js_ast::ClauseItem {
                    alias: js_ast::StoreStr::new(b""),
                    original_name: js_ast::StoreStr::new(b""),
                    alias_loc: bun_ast::Loc::default(),
                    name: LocRef::default(),
                }
            });
        let mut declared_symbols = bun_ast::DeclaredSymbolList::default();
        declared_symbols.ensure_total_capacity(imports.len() + 1)?;

        let namespace_ref = self.new_symbol(js_ast::symbol::Kind::Other, namespace_identifier);
        declared_symbols.append_assume_capacity(DeclaredSymbol {
            ref_: namespace_ref,
            is_top_level: true,
        });
        VecExt::append(&mut self.module_scope_mut().generated, namespace_ref);
        for (&(alias_name, ref_), clause_item) in imports.iter().zip(clause_items.iter_mut()) {
            *clause_item = js_ast::ClauseItem {
                alias: js_ast::StoreStr::new(alias_name),
                original_name: js_ast::StoreStr::new(alias_name),
                alias_loc: bun_ast::Loc::default(),
                name: LocRef {
                    ref_,
                    loc: bun_ast::Loc::default(),
                },
            };
            declared_symbols.append_assume_capacity(DeclaredSymbol {
                ref_,
                is_top_level: true,
            });

            // ensure every e_import_identifier holds the namespace
            if self.options.features.hot_module_reloading {
                let symbol = &mut self.symbols[ref_.inner_index() as usize];
                if symbol.namespace_alias.is_none() {
                    symbol.namespace_alias = Some(bun_alloc::ast_box(js_ast::NamespaceAlias {
                        namespace_ref,
                        alias: js_ast::StoreStr::new(alias_name),
                        import_record_index: import_record_i,
                        was_originally_property_access: false,
                    }));
                }
            }

            self.is_import_item.insert(ref_);
            self.named_imports.put(
                ref_,
                js_ast::NamedImport {
                    alias: Some(js_ast::StoreStr::new(alias_name)),
                    alias_loc: bun_ast::Loc::default(),
                    namespace_ref,
                    import_record_index: import_record_i,
                    local_parts_with_uses: bun_alloc::AstAlloc::vec(),
                    alias_is_star: false,
                    is_exported: false,
                },
            );
        }

        let import_stmt = self.s(
            S::Import {
                namespace_ref,
                items: clause_items.into(),
                import_record_index: import_record_i,
                is_single_line: true,
                default_name: None,
                star_name_loc: bun_ast::Loc::EMPTY,
            },
            bun_ast::Loc::default(),
        );
        let stmts = arena.alloc_slice_copy(&[import_stmt]);

        // This import is placed in a part before the main code, however
        // the bundler ends up re-ordering this to be after... The order
        // does not matter as ESM imports are always hoisted.
        //
        // The JSX auto-import only exists to provide `jsx`/`jsxs`/`jsxDEV`/
        // `Fragment`/`createElement` to lowered JSX. When every JSX call is
        // tree-shaken, nothing references this part's declared symbols and the
        // import itself should disappear: the user never wrote it, so keeping
        // it "for side effects" pulls in React for code the user never asked
        // to run. See mark_file_live_step for the matching JsxImport skip.
        let is_jsx = tag == bun_ast::PartTag::JsxImport;
        parts.push(js_ast::Part {
            stmts: stmts.into(),
            declared_symbols,
            import_record_indices: js_ast::PartImportRecordIndices::init_one(import_record_i),
            tag,
            can_be_removed_if_unused: is_jsx,
            force_tree_shaking: is_jsx,
            ..Default::default()
        });
        Ok(())
    }

    pub(crate) fn generate_react_refresh_import(
        &mut self,
        parts: &mut ListManaged<'a, js_ast::Part>,
        import_path: &'a [u8],
        clauses: &[ReactRefreshImportClause<'a>],
    ) -> Result<(), crate::Error> {
        if self.options.features.hot_module_reloading {
            self.generate_react_refresh_import_hmr::<true>(parts, import_path, clauses)
        } else {
            self.generate_react_refresh_import_hmr::<false>(parts, import_path, clauses)
        }
    }

    fn generate_react_refresh_import_hmr<const HOT_MODULE_RELOADING: bool>(
        &mut self,
        parts: &mut ListManaged<'a, js_ast::Part>,
        import_path: &'a [u8],
        clauses: &[ReactRefreshImportClause<'a>],
    ) -> Result<(), crate::Error> {
        // If `hot_module_reloading`, we are going to generate a require call:
        //
        //     const { $RefreshSig$, $RefreshReg$ } = require("react-refresh/runtime")`
        //
        // Otherwise we are going to settle on an import statement. Using
        // require is fine in HMR bundling because `react-refresh` itself is
        // already a CommonJS module, and it will actually be more efficient
        // at runtime this way.
        let arena = self.arena;
        let import_record_index =
            self.add_import_record_by_range(ImportKind::Stmt, bun_ast::Range::NONE, import_path);

        // Const generics can't select a type
        // for a local, so we keep two arena vecs and only fill the one the
        // const-generic arm selects (the other stays empty / zero-cost).
        let len = 1
            + usize::from(self.react_refresh.register_used)
            + usize::from(self.react_refresh.signature_used);
        let mut items_hmr = BumpVec::<B::Property>::with_capacity_in(
            if HOT_MODULE_RELOADING { len } else { 0 },
            arena,
        );
        let mut items_import = BumpVec::<js_ast::ClauseItem>::with_capacity_in(
            if HOT_MODULE_RELOADING { 0 } else { len },
            arena,
        );

        let mut declared_symbols = bun_ast::DeclaredSymbolList::default();
        declared_symbols.ensure_total_capacity(len)?;

        let namespace_ref = self.new_symbol(js_ast::symbol::Kind::Other, b"RefreshRuntime");
        declared_symbols.append_assume_capacity(DeclaredSymbol {
            ref_: namespace_ref,
            is_top_level: true,
        });
        VecExt::append(&mut self.module_scope_mut().generated, namespace_ref);

        for entry in clauses {
            if entry.enabled {
                if HOT_MODULE_RELOADING {
                    let key = self.new_expr(E::String::init(entry.name), bun_ast::Loc::EMPTY);
                    let value = self.b(B::Identifier { r#ref: entry.r#ref }, bun_ast::Loc::EMPTY);
                    items_hmr.push(B::Property {
                        flags: Default::default(),
                        key,
                        value,
                        default_value: None,
                    });
                } else {
                    items_import.push(js_ast::ClauseItem {
                        alias: js_ast::StoreStr::new(entry.name),
                        original_name: js_ast::StoreStr::new(entry.name),
                        alias_loc: bun_ast::Loc::default(),
                        name: LocRef {
                            ref_: entry.r#ref,
                            loc: bun_ast::Loc::default(),
                        },
                    });
                }
                declared_symbols.append_assume_capacity(DeclaredSymbol {
                    ref_: entry.r#ref,
                    is_top_level: true,
                });
                self.is_import_item.insert(entry.r#ref);
                self.named_imports.put(
                    entry.r#ref,
                    js_ast::NamedImport {
                        alias: Some(js_ast::StoreStr::new(entry.name)),
                        alias_loc: bun_ast::Loc::EMPTY,
                        namespace_ref,
                        import_record_index,
                        local_parts_with_uses: bun_alloc::AstAlloc::vec(),
                        alias_is_star: false,
                        is_exported: false,
                    },
                );
            }
        }

        let stmt = if HOT_MODULE_RELOADING {
            let binding = self.b(
                B::Object {
                    properties: bun_ast::StoreSlice::from_bump(items_hmr),
                    is_single_line: false,
                    close_brace_loc: bun_ast::Loc::EMPTY,
                },
                bun_ast::Loc::EMPTY,
            );
            let value = self.new_expr(
                E::RequireString {
                    import_record_index,
                    ..Default::default()
                },
                bun_ast::Loc::EMPTY,
            );
            self.s(
                S::Local {
                    kind: js_ast::s::Kind::KConst,
                    decls: G::DeclList::from_slice(&[Decl {
                        binding,
                        value: Some(value),
                    }]),
                    ..Default::default()
                },
                bun_ast::Loc::EMPTY,
            )
        } else {
            self.s(
                S::Import {
                    namespace_ref,
                    items: bun_ast::StoreSlice::from_bump(items_import),
                    import_record_index,
                    is_single_line: false,
                    default_name: None,
                    star_name_loc: bun_ast::Loc::EMPTY,
                },
                bun_ast::Loc::EMPTY,
            )
        };
        let stmts = arena.alloc_slice_fill_with::<Stmt, _>(1, |_| stmt);

        parts.push(js_ast::Part {
            stmts: stmts.into(),
            declared_symbols,
            import_record_indices: js_ast::PartImportRecordIndices::init_one(import_record_index),
            tag: bun_ast::PartTag::Runtime,
            ..Default::default()
        });
        Ok(())
    }

    pub(crate) fn prepare_for_visit_pass(&mut self) {
        self.is_file_considered_to_have_esm_exports = !self.top_level_await_keyword.is_empty()
            || !self.esm_export_keyword.is_empty()
            || self.options.module_type == options::ModuleType::Esm;

        debug_assert!(self.is_in_module_scope());
        self.current_scope.visit_span[0] = 0;
        self.visit_scope_count = 1;
        self.fn_or_arrow_data_visit.is_outside_fn_or_arrow = true;
        self.has_es_module_syntax = self.has_es_module_syntax
            || self.has_import_meta
            || self.has_type_only_import
            || self.esm_import_keyword.len > 0
            || self.esm_export_keyword.len > 0
            || self.top_level_await_keyword.len > 0;

        if let Some(factory) = self.lexer.jsx_pragma.jsx() {
            // `Span.text` is a `StoreStr` into lexer-owned source; valid for 'a.
            let text = factory.text.slice();
            match options::JSX::Pragma::member_list_to_components_if_different(
                &self.options.jsx.factory,
                text,
            ) {
                Some(members) => self.options.jsx.factory = members,
                None => self.log().add_range_warning_fmt(
                    Some(self.source),
                    factory.range,
                    format_args!("Invalid JSX factory: \"{}\"", bstr::BStr::new(text)),
                ),
            }
        }

        if let Some(fragment) = self.lexer.jsx_pragma.jsx_frag() {
            // SAFETY: Span.text is `ArenaStr` valid for 'a.
            let text = fragment.text.slice();
            match options::JSX::Pragma::member_list_to_components_if_different(
                &self.options.jsx.fragment,
                text,
            ) {
                Some(members) => self.options.jsx.fragment = members,
                None => self.log().add_range_warning_fmt(
                    Some(self.source),
                    fragment.range,
                    format_args!("Invalid JSX fragment: \"{}\"", bstr::BStr::new(text)),
                ),
            }
        }

        if let Some(import_source) = self.lexer.jsx_pragma.jsx_import_source() {
            // SAFETY: Span.text is `ArenaStr` valid for 'a.
            let text = import_source.text.slice();
            self.options.jsx.classic_import_source = text.to_vec().into();
            self.options.jsx.package_name = self.options.jsx.classic_import_source.clone();
            self.options.jsx.set_import_source();
        }

        if let Some(runtime) = self.lexer.jsx_pragma.jsx_runtime() {
            // SAFETY: Span.text is `ArenaStr` valid for 'a.
            let text = runtime.text.slice();
            if let Some(jsx_runtime) = options::JSX::RUNTIME_MAP.get(text) {
                self.options.jsx.runtime = jsx_runtime.runtime;
                if let Some(dev) = jsx_runtime.development {
                    self.options.jsx.development = dev;
                }
            } else {
                // make this a warning instead of an error because we don't support "preserve" right now
                self.log().add_range_warning_fmt(
                    Some(self.source),
                    runtime.range,
                    format_args!("Unsupported JSX runtime: \"{}\"", bstr::BStr::new(text)),
                );
            }
        }

        // ECMAScript modules are always interpreted as strict mode. This has to be
        // done before "hoistSymbols" because strict mode can alter hoisting (!).
        let unproven = js_ast::StrictModeKind::ImplicitStrictModeMaybeModule;
        let (keyword, kind) = if self.esm_export_keyword.len > 0 {
            (
                self.esm_export_keyword,
                js_ast::StrictModeKind::ImplicitStrictModeExport,
            )
        } else if self.top_level_await_keyword.len > 0 {
            (
                self.top_level_await_keyword,
                js_ast::StrictModeKind::ImplicitStrictModeTopLevelAwait,
            )
        } else if self.esm_import_keyword.len > 0 {
            (
                self.esm_import_keyword,
                js_ast::StrictModeKind::ImplicitStrictModeImport,
            )
        } else if self.has_import_meta || self.has_type_only_import {
            (bun_ast::Range::NONE, unproven)
        } else {
            (bun_ast::Range::NONE, js_ast::StrictModeKind::SloppyMode)
        };
        // A line of the REPL never runs as a module.
        if keyword.len > 0 && !self.options.repl_mode {
            self.es_module_keyword = keyword;
            self.es_module_kind = kind;
        }
        if kind != js_ast::StrictModeKind::SloppyMode {
            let kind = match self.options.repl_mode {
                true => unproven,
                false => kind,
            };
            self.module_scope_mut().recursive_set_strict_mode(kind);
        }

        if let Some(loc) = self.lexer.legacy_html_comment.to_nullable() {
            self.report_legacy_html_comment(loc, self.is_file_considered_esm());
        }

        let mut module_scope = core::mem::take(self.current_scope);
        self.hoist_symbols(&mut module_scope, &mut BumpVec::new_in(self.arena));
        *self.current_scope = module_scope;
        core::mem::take(&mut self.reassignments)
            .unmark_annotated_functions(&mut self.symbols, self.define);
        if !self.replaced_functions.is_empty() {
            self.report_duplicate_function_declarations();
        }
        // Only now is it known that the file is an ECMAScript module.
        if self.is_strict_mode() {
            for range in core::mem::take(&mut self.unlabeled_functions) {
                self.mark_strict_mode_feature(StrictModeFeature::LabelFunctionStmt, range, b"");
            }
        }

        let mut generated_symbols_count: u32 = 3;

        if self.options.features.react_fast_refresh {
            generated_symbols_count += 3;
        }

        if self.is_jsx_enabled() {
            generated_symbols_count += 7;
            if self.options.jsx.development {
                generated_symbols_count += 1;
            }
        }

        self.module_scope_mut()
            .generated
            .ensure_unused_capacity(generated_symbols_count as usize * 3);

        self.declare_exports_and_module();

        self.require_ref = self.declare_common_js_symbol(js_ast::symbol::Kind::Unbound, b"require");
        self.dirname_ref =
            self.declare_common_js_symbol(js_ast::symbol::Kind::Unbound, b"__dirname");
        self.filename_ref =
            self.declare_common_js_symbol(js_ast::symbol::Kind::Unbound, b"__filename");

        if self.options.features.react_fast_refresh {
            self.react_refresh.create_signature_ref =
                self.declare_generated_symbol(js_ast::symbol::Kind::Other, b"$RefreshSig$");
            self.react_refresh.register_ref =
                self.declare_generated_symbol(js_ast::symbol::Kind::Other, b"$RefreshReg$");
        }

        {
            match self.options.features.server_components {
                options::ServerComponents::None | options::ServerComponents::ClientSide => {}
                options::ServerComponents::WrapExportsForClientReference => {
                    self.server_components_wrap_ref = self.declare_generated_symbol(
                        js_ast::symbol::Kind::Other,
                        b"registerClientReference",
                    );
                }
                // TODO: these wrapping modes.
                options::ServerComponents::WrapAnonServerFunctions => {}
                options::ServerComponents::WrapExportsForServerReference => {}
            }
        }

        if self.options.features.hot_module_reloading {
            self.hmr_api_ref = self.declare_common_js_symbol(js_ast::symbol::Kind::Unbound, b"hmr");
        }
    }

    #[inline]
    pub(crate) fn check_for_legacy_octal_escape(&mut self, string: bun_ast::Loc) {
        let escapes = &self.lexer.legacy_octal_escapes;
        if let Ok(index) = escapes.binary_search_by_key(&string.start, |it| it.0.start)
            && let Some(&(_, loc)) = escapes.get(index)
            && self.is_strict_mode()
        {
            let r = bun_ast::Range { loc, len: 2 };
            self.mark_strict_mode_feature(StrictModeFeature::LegacyOctalEscape, r, b"");
        }
    }

    /// Neither marker starts a comment in a module. In TypeScript, `a <!--b` means `a < !(--b)`.
    #[cold]
    pub(crate) fn report_legacy_html_comment(&mut self, loc: bun_ast::Loc, is_module: bool) {
        if self.options.module_graph_scan {
            return;
        }
        let is_open = self.source.contents.get(loc.i()) == Some(&b'<');
        let text = if is_open { "<!--" } else { "-->" };
        let range = bun_ast::Range {
            loc,
            len: text.len() as i32,
        };
        if is_module {
            let notes = self.notes_of_es_module();
            self.log().add_range_error_fmt_with_notes(
                Some(self.source),
                range,
                notes,
                format_args!(
                    "Legacy HTML single-line comments are not allowed in ECMAScript modules"
                ),
            );
        } else if is_open && TYPESCRIPT {
            self.log().add_range_error_fmt(
                Some(self.source),
                range,
                format_args!("Legacy HTML single-line comments are not allowed in TypeScript"),
            );
        } else if self.warns_about_weird_code() {
            self.log().add_range_warning_fmt(
                Some(self.source),
                range,
                format_args!(
                    "Treating \"{text}\" as the start of a legacy HTML single-line comment"
                ),
            );
        }
    }

    fn ensure_require_symbol(&mut self) {
        if !self.runtime_imports.__require.is_empty() {
            return;
        }
        let ref_ = self.declare_generated_symbol(js_ast::symbol::Kind::Other, b"__require");
        self.runtime_imports.__require = ref_;
        self.runtime_imports.put(b"__require", ref_);
    }

    pub(crate) fn will_use_renamer(&self) -> bool {
        self.options.bundle || self.options.features.minify_identifiers
    }

    /// True once `import`, `export` or a top-level `await` proves a module. Not for a file that is one by its extension alone.
    #[inline]
    pub(crate) fn is_file_considered_esm(&self) -> bool {
        self.es_module_keyword.len > 0
    }

    /// Runs after hoisting: only then is the strict mode of every scope final.
    fn report_duplicate_function_declarations(&mut self) {
        if self.options.module_graph_scan {
            return;
        }
        let all = core::mem::take(&mut self.replaced_functions);
        // `(index in all, strict mode, whether it is the module's scope, what the name ends up with)`
        let mut found = Vec::new();
        let mut scopes = vec![(self.module_scope(), true)];
        while let Some((scope, is_module)) = scopes.pop() {
            scopes.extend(scope.children().map(|child| (child, false)));
            let is_strict_block =
                scope.kind == js_ast::scope::Kind::Block && scope.strict_mode.has_early_errors();
            if !is_strict_block && !(is_module && self.is_file_considered_esm()) {
                continue;
            }
            for (index, it) in all.iter().enumerate() {
                if it.is_in_module_scope == is_module && (is_module || it.scope_loc == scope.loc) {
                    let name = self.symbols[it.replaced.ref_.inner_index() as usize].original_name;
                    let last = scope.members.get(name).copied();
                    found.push((index, scope.strict_mode, is_module, last));
                }
            }
        }
        found.sort_by_number(|it| it.0 as u32);

        let mut why_module: Option<bun_ast::Data> = None;
        for (index, strict_mode, is_module_top_level, last) in found {
            let ReplacedFunction {
                replaced,
                replacing,
                class_keyword,
                ..
            } = all[index];
            let name = self.symbols[replaced.ref_.inner_index() as usize].original_name;
            let is_function = |p: &Self, member: js_ast::scope::Member| {
                p.symbols[member.ref_.inner_index() as usize]
                    .kind
                    .is_function()
            };
            // A `var` between two functions hides nothing: then the function that the scope ends up with is the duplicate.
            let member = match last {
                _ if is_function(self, replacing) => replacing,
                Some(last) if is_function(self, last) => last,
                _ => continue,
            };

            let why = if is_module_top_level {
                why_module
                    .get_or_insert_with(|| {
                        why_duplicate_function(
                            "Duplicate top-level function declarations are not allowed in an ECMAScript module.",
                            self.notes_of_es_module(),
                        )
                    })
                    .clone()
            } else {
                let (where_, notes) = self.why_strict_mode(Enclosing {
                    strict_mode,
                    class_keyword,
                });
                why_duplicate_function(
                    &format!(
                        "Duplicate function declarations are not allowed in nested blocks {}.",
                        bstr::BStr::new(where_)
                    ),
                    notes,
                )
            };
            let source = self.source;
            self.log().add_symbol_already_declared_error_with_note(
                source,
                name,
                member.loc,
                replaced.loc,
                Some(why),
            );
        }
    }

    /// A function in a block is also a `var`, unless that `var` would be an error or a parameter:
    /// https://tc39.es/ecma262/#sec-block-level-function-declarations-web-legacy-compatibility-semantics
    #[cold]
    fn can_hoist_block_level_fn(
        &mut self,
        name: &[u8],
        outer: &[(js_ast::scope::Kind, &mut js_ast::scope::Members<'a>)],
    ) -> bool {
        use js_ast::symbol::Kind;
        let hash = Scope::get_member_hash(name);
        let mut scopes = outer.iter().rev().map(|(scope, members)| {
            let member = members.get_hashed(hash, name);
            (*scope, member.map(|it| it.ref_.inner_index() as usize))
        });
        let keeps_names = !self.will_use_renamer();
        for (scope, member) in scopes.by_ref() {
            if let Some(existing) = member.and_then(|it| self.symbols.get_mut(it)) {
                match existing.kind {
                    Kind::Unbound | Kind::Hoisted | Kind::CatchIdentifier | Kind::Arguments => {}
                    kind if kind.is_function() && scope.stops_hoisting() => {}
                    _ => {
                        // If this were inlined, the engine would hoist a function in a `switch`
                        existing.use_count_estimate += u32::from(keeps_names);
                        return false;
                    }
                }
            }
            if scope.stops_hoisting() {
                break;
            }
        }
        match scopes.next() {
            Some((js_ast::scope::Kind::FunctionArgs, Some(member))) => {
                self.symbols[member].kind != Kind::Hoisted
            }
            _ => true,
        }
    }

    /// `outer`: the scopes around `scope`, the module's first.
    fn hoist_symbols<'s>(
        &mut self,
        scope: &'s mut Scope<'a>,
        outer: &mut BumpVec<'a, (js_ast::scope::Kind, &'s mut js_ast::scope::Members<'a>)>,
    ) {
        // This runs before the visit pass, so it walks the scope tree at the full
        // nesting depth the parser allowed; deep trees must error here instead of
        // overflowing the stack.
        if !self.stack_check.is_safe_to_recurse() || self.reported_stack_overflow.get() {
            self.report_stack_overflow(bun_ast::Loc::EMPTY);
            return;
        }

        // The directive of a function also makes strict what its parameters hold, such as a function in a decorator.
        if scope.kind == js_ast::scope::Kind::FunctionArgs
            && scope.strict_mode == js_ast::StrictModeKind::ExplicitStrictMode
        {
            for child in scope.children.iter_mut().flatten() {
                child.recursive_set_strict_mode(js_ast::StrictModeKind::ExplicitStrictMode);
            }
        } else if scope.kind == js_ast::scope::Kind::ClassName {
            // A class is strict code, and both the hoisting below and the duplicate check read that.
            scope.recursive_set_strict_mode(js_ast::StrictModeKind::ImplicitStrictModeClass);
        }

        if scope.kind == js_ast::scope::Kind::ClassName {
            scope.recursive_set_strict_mode(js_ast::StrictModeKind::ImplicitStrictModeClass);
        }

        if !scope.kind_stops_hoisting() {
            // Check for collisions that would prevent to hoisting "var" symbols up to the enclosing function scope
            if let Some(parent_depth) = outer.len().checked_sub(1) {
                let scope_strict_mode = scope.strict_mode;
                let scope_is_with = scope.kind == js_ast::scope::Kind::With;
                'next_member: for &(mut value) in scope.members.values() {
                    let mut symbol_idx = value.ref_.inner_index() as usize;

                    let name = self.symbols[symbol_idx].original_name;
                    let mut hash: Option<u32> = None;

                    if outer[parent_depth].0 == js_ast::scope::Kind::CatchBinding
                        && self.symbols[symbol_idx].kind != js_ast::symbol::Kind::Hoisted
                    {
                        hash = Some(Scope::get_member_hash(name));
                        if let Some(existing_member) =
                            outer[parent_depth].1.get_hashed(hash.unwrap(), name)
                        {
                            self.log().add_symbol_already_declared_error(
                                self.source,
                                name,
                                value.loc,
                                existing_member.loc,
                            );
                            continue;
                        }
                    }

                    if !self.symbols[symbol_idx].is_hoisted() {
                        continue;
                    }

                    let mut is_sloppy_mode_block_level_fn_stmt = false;

                    if self.symbols[symbol_idx].kind == js_ast::symbol::Kind::HoistedFunction {
                        // Block-level function declarations behave like "let" in strict mode
                        if scope_strict_mode != js_ast::StrictModeKind::SloppyMode
                            || self.has_typescript_commonjs_syntax
                            || !self.can_hoist_block_level_fn(name, outer)
                        {
                            continue;
                        }

                        // In sloppy mode, block level functions behave like "let" except with
                        // an assignment to "var", sort of. This code:
                        //
                        //   if (x) {
                        //     f();
                        //     function f() {}
                        //   }
                        //   f();
                        //
                        // behaves like this code:
                        //
                        //   if (x) {
                        //     let f2 = function() {}
                        //     var f = f2;
                        //     f2();
                        //   }
                        //   f();
                        //
                        let hoisted_ref = self.new_symbol(js_ast::symbol::Kind::Hoisted, name);
                        VecExt::append(&mut scope.generated, hoisted_ref);
                        self.hoisted_ref_for_sloppy_mode_block_fn
                            .insert(value.ref_, hoisted_ref);
                        value.ref_ = hoisted_ref;
                        symbol_idx = hoisted_ref.inner_index() as usize;
                        is_sloppy_mode_block_level_fn_stmt = true;
                    }

                    // `with (obj) var t = 2` declares `t` in the "with" scope, which the walk below starts above.
                    if scope_is_with {
                        self.set_must_not_be_renamed_through_links(value.ref_);
                    }

                    if hash.is_none() {
                        hash = Some(Scope::get_member_hash(name));
                    }

                    for (depth, (scope_kind, members)) in outer.iter_mut().enumerate().rev() {
                        let scope_kind = *scope_kind;

                        // Variable declarations hoisted past a "with" statement may actually end
                        // up overwriting a property on the target of the "with" statement instead
                        // of initializing the variable. We must not rename them or we risk
                        // causing a behavior change.
                        //
                        //   var obj = { foo: 1 }
                        //   with (obj) { var foo = 2 }
                        //   assert(foo === undefined)
                        //   assert(obj.foo === 2)
                        //
                        if scope_kind == js_ast::scope::Kind::With {
                            self.set_must_not_be_renamed_through_links(value.ref_);
                        }

                        if let Some(&member_in_scope) = members.get_hashed(hash.unwrap(), name) {
                            let existing_idx = member_in_scope.ref_.inner_index() as usize;
                            let existing_kind = self.symbols[existing_idx].kind;

                            // We can hoist the symbol from the child scope into the symbol in
                            // this scope if:
                            //
                            //   - The symbol is unbound (i.e. a global variable access)
                            //   - The symbol is also another hoisted variable
                            //   - The symbol is a function of any kind and we're in a function or module scope
                            //
                            // Is this unbound (i.e. a global access) or also hoisted?
                            if existing_kind == js_ast::symbol::Kind::Unbound
                                || existing_kind == js_ast::symbol::Kind::Hoisted
                                || (existing_kind == js_ast::symbol::Kind::Arguments
                                    && is_sloppy_mode_block_level_fn_stmt)
                                || (Symbol::is_kind_function(existing_kind)
                                    && (scope_kind == js_ast::scope::Kind::Entry
                                        || scope_kind == js_ast::scope::Kind::FunctionBody))
                            {
                                // Silently merge this symbol into the existing symbol
                                self.symbols[symbol_idx].link.set(member_in_scope.ref_);
                                if self.symbols[symbol_idx].must_not_be_renamed() {
                                    self.set_must_not_be_renamed_through_links(
                                        member_in_scope.ref_,
                                    );
                                }

                                // "function foo() {} { var foo; }"
                                if depth == 0
                                    && self.symbols[symbol_idx].kind
                                        == js_ast::symbol::Kind::Hoisted
                                    && Symbol::is_kind_function(existing_kind)
                                {
                                    self.has_top_level_function_merged_with_var = true;
                                }
                                continue 'next_member;
                            }

                            // Otherwise if this isn't a catch identifier, it's a collision
                            if existing_kind != js_ast::symbol::Kind::CatchIdentifier
                                && existing_kind != js_ast::symbol::Kind::Arguments
                            {
                                let r = js_lexer::range_of_identifier(self.source, value.loc);
                                let mut msg = Vec::<u8>::new();
                                let _ = write!(
                                    &mut msg,
                                    "{} was originally declared here",
                                    bstr::BStr::new(name)
                                );
                                let notes: Box<[bun_ast::Data]> =
                                    Box::new([bun_ast::range_data(Some(self.source), r, msg)]);
                                self.log().add_range_error_fmt_with_notes(
                                    Some(self.source),
                                    js_lexer::range_of_identifier(self.source, member_in_scope.loc),
                                    notes,
                                    format_args!(
                                        "{} has already been declared",
                                        bstr::BStr::new(name)
                                    ),
                                );

                                continue 'next_member;
                            }

                            // Unlike the initializer of a "var", a function is not assigned to the catch identifier
                            if is_sloppy_mode_block_level_fn_stmt {
                                continue;
                            }

                            // If this is a catch identifier, silently merge the existing symbol
                            // into this symbol but continue hoisting past this catch scope
                            self.symbols[existing_idx].link.set(value.ref_);
                            *members.get_or_put_hashed(hash.unwrap(), name).value_ptr = value;
                        }

                        if scope_kind.stops_hoisting() {
                            *members.get_or_put_hashed(hash.unwrap(), name).value_ptr = value;
                            break;
                        }
                    }
                }
            }
        }

        scope.prefetch_later_scopes();
        outer.push((scope.kind, &mut scope.members));
        for child in scope.children.iter_mut().flatten() {
            self.hoist_symbols(child, outer);
        }
        outer.pop();
    }

    /// Among the children of the current scope that the visit pass has not passed yet.
    pub(crate) fn index_of_scope_at(&self, loc: bun_ast::Loc) -> Option<usize> {
        let children = &self.current_scope.children;
        (self.current_scope.next_child as usize..children.len())
            .find(|&i| matches!(&children[i], Some(child) if child.loc == loc))
    }

    /// The visit pass skips only the scopes of dropped code, unless it ran out of stack.
    pub(crate) fn has_visited_child_scopes(&self) -> bool {
        let mut children = self.current_scope.children();
        self.reported_stack_overflow.get()
            || children.all(|child| child.loc.is_empty() || child.visit_span().is_some())
    }

    pub(crate) fn push_scope_for_visit_pass(
        &mut self,
        kind: js_ast::scope::Kind,
        loc: bun_ast::Loc,
    ) {
        let found = self.index_of_scope_at(loc).and_then(|index| {
            self.current_scope.next_child = index as u32 + 1;
            self.current_scope.children[index].take_if(|scope| scope.kind == kind)
        });

        // Sanity-check that the scopes generated by the first and second passes match
        let Some(scope) = found else {
            self.log().level.set(bun_ast::Level::Verbose);
            let _ = self.log().add_debug_fmt(
                Some(self.source),
                loc,
                format_args!("Expected this scope (.{})", <&'static str>::from(kind)),
            );
            self.panic("Scope mismatch while visiting", format_args!(""));
        };

        debug_assert!(scope.visit_span[0] == u32::MAX);
        scope.prefetch_later_scopes();
        scope.visit_span[0] = self.visit_scope_count;
        self.visit_scope_count += 1;
        self.enter_scope(scope);
    }

    // All call sites pass a literal so the branch on `kind` is trivially predicted.
    #[allow(non_snake_case)]
    pub(crate) fn push_scope_for_parse_pass(
        &mut self,
        KIND: js_ast::scope::Kind,
        loc: bun_ast::Loc,
    ) {
        let strict_mode = self.current_scope.strict_mode;
        let scope = self.arena.alloc(Scope::new(KIND, loc, strict_mode));

        if KIND == js_ast::scope::Kind::With {
            // "with" statements change the default from ESModule to CommonJS at runtime.
            // "with" statements are not allowed in strict mode.
            if self.options.features.commonjs_at_runtime {
                self.has_with_scope = true;
            }

            // Marked up the chain like contains_direct_eval, for compute_reserved_names_for_scope.
            scope.contains_with = true;
            for s in self.open_scopes_mut().take_while(|s| !s.contains_with) {
                s.contains_with = true;
            }
        }

        let parent = &*self.current_scope;
        if cfg!(debug_assertions) {
            // Enforce strictly increasing scope locations to catch parse/visit pass
            // mismatches. Skip once a parse error is logged: error recovery can push
            // two scopes at one loc and the visit pass won't run anyway.
            let sibling = parent.children().next_back().filter(|s| !s.loc.is_empty());
            let prev_loc = sibling.unwrap_or(parent).loc;
            if self.log().errors.get() == 0 && prev_loc.start >= loc.start {
                self.log().level.set(bun_ast::Level::Verbose);
                let _ = self.log().add_debug_fmt(
                    Some(self.source),
                    prev_loc,
                    format_args!("Previous Scope"),
                );
                let _ =
                    self.log()
                        .add_debug_fmt(Some(self.source), loc, format_args!("Next Scope"));
                self.panic(
                    "Scope location must be greater than previous",
                    format_args!("{} must be greater than {}", loc.start, prev_loc.start),
                );
            }
        }

        // Copy down function arguments into the function body scope. That way we get
        // errors if a statement in the function body tries to re-declare any of the
        // arguments.
        if KIND == js_ast::scope::Kind::FunctionBody {
            debug_assert!(parent.kind == js_ast::scope::Kind::FunctionArgs);

            for (key, value) in parent.members.iter() {
                // Don't copy down the optional function expression name. Re-declaring
                // the name of a function expression is allowed.
                let value = *value;
                let adjacent_kind = self.symbols[value.ref_.inner_index() as usize].kind;
                if adjacent_kind != js_ast::symbol::Kind::HoistedFunction {
                    scope.members.put(key, value);
                }
            }
        }

        self.enter_scope(scope);
    }

    // Note: do not write to "p.log" in this function. Any errors due to conversion
    // from expression to binding should be written to "invalidLog" instead. That
    // way we can potentially keep this as an expression if it turns out it's not
    // needed as a binding after all.
    fn convert_expr_to_binding(
        &mut self,
        expr: ExprNodeIndex,
        invalid_loc: &mut LocList,
    ) -> Option<Binding> {
        match expr.data {
            js_ast::ExprData::EMissing(_) => return None,
            js_ast::ExprData::EIdentifier(ex) => {
                return Some(self.b(B::Identifier { r#ref: ex.ref_ }, expr.loc));
            }
            js_ast::ExprData::EArray(ex) => {
                if let Some(spread) = ex.comma_after_spread.to_nullable() {
                    invalid_loc.push(InvalidLoc {
                        loc: spread,
                        kind: crate::parser::InvalidLocTag::Spread,
                    });
                }

                if ex.is_parenthesized {
                    invalid_loc.push(InvalidLoc {
                        loc: self.source.range_of_operator_before(expr.loc, b"(").loc,
                        kind: crate::parser::InvalidLocTag::Parentheses,
                    });
                }

                // p.markSyntaxFeature(Destructing)
                let mut items = BumpVec::with_capacity_in(ex.items.len_u32() as usize, self.arena);
                let mut is_spread = false;
                for i in 0..ex.items.len_u32() as usize {
                    let mut item = ex.items.slice()[i];
                    if let Some(spread) = item.data.e_spread() {
                        is_spread = true;
                        item = spread.value;
                    }
                    let res = self.convert_expr_to_binding_and_initializer(
                        &mut item,
                        invalid_loc,
                        is_spread,
                    );

                    items.push(bun_ast::ArrayBinding {
                        // It's valid for it to be missing
                        // An example:
                        //      Promise.all(promises).then(([, len]) => true);
                        //                                   ^ Binding is missing there
                        binding: res
                            .binding
                            .unwrap_or_else(|| self.b(B::Missing {}, item.loc)),
                        default_value: res.expr,
                    });
                }

                return Some(self.b(
                    B::Array {
                        items: bun_ast::StoreSlice::new_mut(items.into_bump_slice_mut()),
                        has_spread: is_spread,
                        is_single_line: ex.is_single_line,
                    },
                    expr.loc,
                ));
            }
            js_ast::ExprData::EObject(mut ex) => {
                if let Some(sp) = ex.comma_after_spread.to_nullable() {
                    invalid_loc.push(InvalidLoc {
                        loc: sp,
                        kind: crate::parser::InvalidLocTag::Spread,
                    });
                }

                if ex.is_parenthesized {
                    invalid_loc.push(InvalidLoc {
                        loc: self.source.range_of_operator_before(expr.loc, b"(").loc,
                        kind: crate::parser::InvalidLocTag::Parentheses,
                    });
                }
                // p.markSyntaxFeature(compat.Destructuring, p.source.RangeOfOperatorAfter(expr.Loc, "{"))

                let mut properties =
                    BumpVec::with_capacity_in(ex.properties.len_u32() as usize, self.arena);
                for item in ex.properties.slice_mut() {
                    if item.flags.contains(Flags::Property::IsMethod)
                        || item.kind == js_ast::g::PropertyKind::Get
                        || item.kind == js_ast::g::PropertyKind::Set
                    {
                        invalid_loc.push(InvalidLoc {
                            loc: item.key.expect("infallible: prop has key").loc,
                            kind: if item.flags.contains(Flags::Property::IsMethod) {
                                crate::parser::InvalidLocTag::Method
                            } else if item.kind == js_ast::g::PropertyKind::Get {
                                crate::parser::InvalidLocTag::Getter
                            } else {
                                crate::parser::InvalidLocTag::Setter
                            },
                        });
                        continue;
                    }
                    let value = item.value.as_mut().unwrap();
                    let tup =
                        self.convert_expr_to_binding_and_initializer(value, invalid_loc, false);
                    let initializer = tup.expr.or(item.initializer);
                    let is_spread = item.kind == js_ast::g::PropertyKind::Spread
                        || item.flags.contains(Flags::Property::IsSpread);
                    let mut flags = item.flags & Flags::Property::IsComputed;
                    if is_spread {
                        flags |= Flags::Property::IsSpread;
                    }
                    properties.push(B::Property {
                        flags,
                        key: item
                            .key
                            .unwrap_or_else(|| self.new_expr(E::Missing {}, expr.loc)),
                        value: tup
                            .binding
                            .unwrap_or_else(|| self.b(B::Missing {}, expr.loc)),
                        default_value: initializer,
                    });
                }

                return Some(self.b(
                    B::Object {
                        properties: bun_ast::StoreSlice::new_mut(properties.into_bump_slice_mut()),
                        is_single_line: ex.is_single_line,
                        close_brace_loc: ex.close_brace_loc,
                    },
                    expr.loc,
                ));
            }
            _ => {
                invalid_loc.push(InvalidLoc {
                    loc: expr.loc,
                    kind: crate::parser::InvalidLocTag::Unknown,
                });
                return None;
            }
        }
    }

    pub(crate) fn convert_expr_to_binding_and_initializer(
        &mut self,
        _expr: &mut ExprNodeIndex,
        invalid_log: &mut LocList,
        is_spread: bool,
    ) -> ExprBindingTuple {
        let mut initializer: Option<ExprNodeIndex> = None;
        // `Expr` is `Copy`; read it by value so the `EBinary` arm can switch
        // `expr` to `bin.left` via `StoreRef::Deref` (safe arena read) instead
        // of forging a `&mut` through `as_ptr()`. The result is only ever read.
        let mut expr = *_expr;
        if let js_ast::ExprData::EBinary(bin) = expr.data {
            if bin.op == js_ast::op::Code::BinAssign {
                initializer = Some(bin.right);
                expr = bin.left;
            }
        }

        let bind = self.convert_expr_to_binding(expr, invalid_log);
        if let Some(initial) = initializer {
            let equals_range = self.source.range_of_operator_before(initial.loc, b"=");
            if is_spread {
                self.log().add_range_error(
                    Some(self.source),
                    equals_range,
                    b"A rest argument cannot have a default initializer",
                );
            } else {
                // p.markSyntaxFeature();
            }
        }
        ExprBindingTuple {
            binding: bind,
            expr: initializer,
        }
    }

    #[cold]
    #[inline(never)]
    pub(crate) fn forbid_lexical_decl(&mut self, loc: bun_ast::Loc) {
        self.log().add_error(
            Some(self.source),
            loc,
            b"Cannot use a declaration in a single-statement context",
        );
    }

    /// If we attempt to parse TypeScript syntax outside of a TypeScript file
    /// make it a compile error
    #[inline]
    pub(crate) fn mark_type_script_only(&self) {
        // Const-generic specialization can't express a compile error in stable
        // Rust, so this is a runtime assertion instead.
        if !TYPESCRIPT {
            unreachable!();
        }
    }

    /// The top level parses `await` as a keyword before it is known whether the file is a script.
    #[inline]
    pub(crate) fn forbid_await_or_yield_as_name(&self, name: &[u8], loc: bun_ast::Loc) {
        let data = &self.fn_or_arrow_data_parse;
        let keyword = match name {
            b"await" if !data.is_top_level => data.allow_await,
            b"yield" => data.allow_yield,
            _ => return,
        };
        if keyword != crate::parser::AwaitOrYield::AllowIdent {
            self.log().add_range_error_fmt(
                Some(self.source),
                js_lexer::range_of_identifier(self.source, loc),
                format_args!(
                    "Cannot use \"{}\" as an identifier here",
                    bstr::BStr::new(name)
                ),
            );
        }
    }

    pub(crate) fn log_expr_errors(&mut self, errors: &mut DeferredErrors) {
        if let Some(r) = errors.invalid_expr_default_value {
            self.log()
                .add_range_error(Some(self.source), r, b"Unexpected \"=\"");
        }

        if let Some(r) = errors.invalid_expr_after_question {
            self.log().add_range_error_fmt(
                Some(self.source),
                r,
                format_args!(
                    "Unexpected {}",
                    bstr::BStr::new(&self.source.contents[r.loc.i()..r.end_i()])
                ),
            );
        }
    }

    /// The scope stays among its parent's children, for `hoist_symbols` and `compute_character_frequency`.
    pub(crate) fn pop_and_discard_scope(&mut self) {
        self.current_scope.loc = bun_ast::Loc::EMPTY;
        self.pop_scope();
    }

    /// A macro import and an import of "bun:bundle" are replaced while the file is parsed: `source` has nothing to bind there, and `defer` nothing to defer.
    #[cold]
    fn reject_source_phase_import(&mut self, loc: bun_ast::Loc, what: core::fmt::Arguments<'_>) {
        self.log().add_range_error_fmt(
            Some(self.source),
            js_lexer::range_of_identifier(self.source, loc),
            format_args!("{what} cannot be imported with \"import source\""),
        );
    }

    pub(crate) fn process_import_statement(
        &mut self,
        stmt_: S::Import,
        path: ParsedPath<'a>,
        phase: bun_ast::ImportPhase,
        loc: bun_ast::Loc,
        was_originally_bare_import: bool,
    ) -> Stmt {
        let is_macro =
            Self::ALLOW_MACROS && (path.is_macro || crate::Macro::is_macro_path(path.text));
        let mut stmt = stmt_;
        if is_macro {
            if phase == bun_ast::ImportPhase::Source {
                self.reject_source_phase_import(loc, format_args!("A macro"));
            }
            let id = self.add_import_record(ImportKind::Stmt, path.loc, path.text);
            self.import_records.items_mut()[id as usize].path.namespace = crate::Macro::NAMESPACE;
            self.import_records.items_mut()[id as usize]
                .flags
                .insert(bun_ast::ImportRecordFlags::IS_UNUSED);

            if let Some(name_loc) = stmt.default_name {
                let name = self.load_name_from_ref(name_loc.ref_);
                let r#ref = self.declare_symbol(js_ast::symbol::Kind::Other, name_loc.loc, name);
                self.is_import_item.insert(r#ref);
                self.macro_.refs.put(
                    r#ref,
                    crate::parser::MacroRefData {
                        import_record_id: id,
                        name: Some(b"default"),
                    },
                );
            }

            if let Some(star) = stmt.star_name_loc.to_nullable() {
                let name = self.load_name_from_ref(stmt.namespace_ref);
                let r#ref = self.declare_symbol(js_ast::symbol::Kind::Other, star, name);
                stmt.namespace_ref = r#ref;
                self.macro_.refs.put(
                    r#ref,
                    crate::parser::MacroRefData {
                        import_record_id: id,
                        name: None,
                    },
                );
            }

            // arena-owned `StoreSlice<ClauseItem>` valid for parser 'a.
            for item in stmt.items.iter() {
                let name = self.load_name_from_ref(item.name.ref_);
                let r#ref = self.declare_symbol(js_ast::symbol::Kind::Other, item.name.loc, name);
                self.is_import_item.insert(r#ref);
                // `ClauseItem.alias` is an arena-owned `StoreStr` valid for 'a.
                self.macro_.refs.put(
                    r#ref,
                    crate::parser::MacroRefData {
                        import_record_id: id,
                        name: Some(item.alias.slice()),
                    },
                );
            }

            return self.s(S::Empty {}, loc);
        }

        // Handle `import { feature } from "bun:bundle"` - this is a special import
        // that provides static feature flag checking at bundle time.
        // We handle it here at parse time (similar to macros) rather than at visit time.
        if path.text == b"bun:bundle" {
            if phase == bun_ast::ImportPhase::Source {
                self.reject_source_phase_import(loc, format_args!("\"bun:bundle\""));
            }
            // Look for the "feature" import and validate specifiers
            // arena-owned `StoreSlice<ClauseItem>` valid for parser 'a;
            // loop body only reads from `item`, so a shared borrow suffices and
            // avoids holding a unique borrow across `&mut self` method calls.
            for item in stmt.items.iter() {
                // In ClauseItem from parseImportClause:
                // - alias is the name from the source module ("feature")
                // - original_name is the local binding name
                // - name.ref is the ref for the local binding
                // `ClauseItem.alias` is an arena-owned `StoreStr` valid for 'a.
                let alias: &'a [u8] = item.alias.slice();
                if alias == b"feature" {
                    // Check for duplicate imports of feature
                    if self.bundler_feature_flag_ref.is_valid() {
                        self.log().add_error(
                            Some(self.source),
                            item.alias_loc,
                            b"`feature` from \"bun:bundle\" may only be imported once",
                        );
                        continue;
                    }
                    // Declare the symbol and store the ref
                    let name = self.load_name_from_ref(item.name.ref_);
                    let r#ref =
                        self.declare_symbol(js_ast::symbol::Kind::Other, item.name.loc, name);
                    self.bundler_feature_flag_ref = r#ref;
                } else {
                    self.log().add_error_fmt(
                        self.source,
                        item.alias_loc,
                        format_args!(
                            "\"bun:bundle\" has no export named \"{}\"",
                            bstr::BStr::new(alias)
                        ),
                    );
                }
            }
            // Return empty statement - the import is completely removed
            return self.s(S::Empty {}, loc);
        }

        let macro_remap = if Self::ALLOW_MACROS {
            self.options
                .macro_remap
                .filter(|remap| !remap.is_empty())
                .and_then(|remap| remap.get(path.text))
        } else {
            None
        };
        // A remapping replaces named and default bindings. `import source` keeps its binding as the default one, `import defer * as ns` has neither.
        if macro_remap.is_some() && phase == bun_ast::ImportPhase::Source {
            self.reject_source_phase_import(
                loc,
                format_args!(
                    "\"{}\" has macro remappings and",
                    bstr::BStr::new(path.text)
                ),
            );
        }

        stmt.import_record_index = self.add_statement_import_record(&path);
        self.import_records.items_mut()[stmt.import_record_index as usize]
            .flags
            .set(
                bun_ast::ImportRecordFlags::WAS_ORIGINALLY_BARE_IMPORT,
                was_originally_bare_import,
            );
        self.import_records.items_mut()[stmt.import_record_index as usize].phase = phase;

        if let Some(star) = stmt.star_name_loc.to_nullable() {
            let name = self.load_name_from_ref(stmt.namespace_ref);
            stmt.namespace_ref = self.declare_symbol(js_ast::symbol::Kind::Import, star, name);

            if let Some(uses) = &mut self.parse_pass_symbol_uses {
                uses.put(
                    name,
                    crate::parser::ParsePassSymbolUse {
                        used: false,
                        import_record_index: stmt.import_record_index,
                    },
                );
            }

            // TODO: not sure how to handle macro remappings for namespace imports
        } else {
            let path_name = fs::PathName::init(path.text);
            let name: &'a [u8] = bun_alloc::arena_format!(
                in self.arena,
                "import_{}",
                bun_core::fmt::fmt_identifier(path_name.non_unique_name_string_base())
            )
            .into_bump_str()
            .as_bytes();
            stmt.namespace_ref = self.new_symbol(js_ast::symbol::Kind::Other, name);
            VecExt::append(&mut self.current_scope.generated, stmt.namespace_ref);
        }

        let mut item_refs = ImportItemForNamespaceMap::new();
        // arena-owned `StoreSlice<ClauseItem>` valid for parser 'a.
        let count_excluding_namespace = stmt.items.len() + usize::from(stmt.default_name.is_some());

        item_refs.ensure_unused_capacity(count_excluding_namespace);
        let mut remap_count: u32 = 0;
        // Link the default item to the namespace
        if let Some(name_loc) = &mut stmt.default_name {
            'outer: {
                let name = self.load_name_from_ref(name_loc.ref_);
                let r#ref = self.declare_symbol(js_ast::symbol::Kind::Import, name_loc.loc, name);
                name_loc.ref_ = r#ref;
                self.is_import_item.insert(r#ref);

                // ensure every e_import_identifier holds the namespace
                if self.options.features.hot_module_reloading {
                    let symbol = &mut self.symbols[r#ref.inner_index() as usize];
                    if symbol.namespace_alias.is_none() {
                        symbol.namespace_alias = Some(bun_alloc::ast_box(js_ast::NamespaceAlias {
                            namespace_ref: stmt.namespace_ref,
                            alias: js_ast::StoreStr::new(b"default"),
                            import_record_index: stmt.import_record_index,
                            was_originally_property_access: false,
                        }));
                    }
                }

                if let Some(remap) = macro_remap {
                    if let Some(remapped_path) = remap.get(b"default") {
                        let new_import_id =
                            self.add_import_record(ImportKind::Stmt, path.loc, remapped_path);
                        self.macro_.refs.put(
                            r#ref,
                            crate::parser::MacroRefData {
                                import_record_id: new_import_id,
                                name: Some(b"default"),
                            },
                        );

                        self.import_records.items_mut()[new_import_id as usize]
                            .path
                            .namespace = crate::Macro::NAMESPACE;
                        self.import_records.items_mut()[new_import_id as usize]
                            .flags
                            .insert(bun_ast::ImportRecordFlags::IS_UNUSED);
                        if self.scan_only {
                            self.import_records.items_mut()[new_import_id as usize]
                                .flags
                                .insert(bun_ast::ImportRecordFlags::IS_INTERNAL);
                            self.import_records.items_mut()[new_import_id as usize]
                                .path
                                .is_disabled = true;
                        }
                        stmt.default_name = None;
                        remap_count += 1;
                        break 'outer;
                    }
                }

                if let Some(uses) = &mut self.parse_pass_symbol_uses {
                    uses.put(
                        name,
                        crate::parser::ParsePassSymbolUse {
                            used: false,
                            import_record_index: stmt.import_record_index,
                        },
                    );
                }

                // No need to add the `default_name` to `item_refs` because
                // `.scanImportsAndExports(...)` special cases and handles
                // `default_name` separately
            }
        }
        let mut end: usize = 0;

        let items_slice: &mut [js_ast::ClauseItem] = stmt.items.slice_mut();
        for i in 0..items_slice.len() {
            let mut item = items_slice[i];
            let name = self.load_name_from_ref(item.name.ref_);
            let r#ref = self.declare_symbol(js_ast::symbol::Kind::Import, item.name.loc, name);
            item.name.ref_ = r#ref;

            self.is_import_item.insert(r#ref);
            // `ClauseItem.alias` is an arena-owned `StoreStr` valid for 'a.
            let alias: &'a [u8] = item.alias.slice();
            self.check_for_non_bmp_code_point(item.alias_loc, alias);

            if self.options.features.test_role.injects_globals()
                && path.text == b"vitest"
                && let Some(name) = crate::parser::ChaiImports::name(alias)
            {
                self.chai_imports.0.push((name, r#ref));
                self.did_apply_test_feature = true;
                continue;
            }

            // ensure every e_import_identifier holds the namespace
            if self.options.features.hot_module_reloading {
                let symbol = &mut self.symbols[r#ref.inner_index() as usize];
                if symbol.namespace_alias.is_none() {
                    symbol.namespace_alias = Some(bun_alloc::ast_box(js_ast::NamespaceAlias {
                        namespace_ref: stmt.namespace_ref,
                        alias: js_ast::StoreStr::new(alias),
                        import_record_index: stmt.import_record_index,
                        was_originally_property_access: false,
                    }));
                }
            }

            if let Some(remap) = macro_remap {
                if let Some(remapped_path) = remap.get(alias) {
                    let new_import_id =
                        self.add_import_record(ImportKind::Stmt, path.loc, remapped_path);
                    self.macro_.refs.put(
                        r#ref,
                        crate::parser::MacroRefData {
                            import_record_id: new_import_id,
                            name: Some(alias),
                        },
                    );

                    self.import_records.items_mut()[new_import_id as usize]
                        .path
                        .namespace = crate::Macro::NAMESPACE;
                    self.import_records.items_mut()[new_import_id as usize]
                        .flags
                        .insert(bun_ast::ImportRecordFlags::IS_UNUSED);
                    if self.scan_only {
                        self.import_records.items_mut()[new_import_id as usize]
                            .flags
                            .insert(bun_ast::ImportRecordFlags::IS_INTERNAL);
                        self.import_records.items_mut()[new_import_id as usize]
                            .path
                            .is_disabled = true;
                    }
                    remap_count += 1;
                    continue;
                }
            }

            if let Some(uses) = &mut self.parse_pass_symbol_uses {
                uses.put(
                    name,
                    crate::parser::ParsePassSymbolUse {
                        used: false,
                        import_record_index: stmt.import_record_index,
                    },
                );
            }

            item_refs.put_assume_capacity(alias, item.name);
            items_slice[end] = item;
            end += 1;
        }
        stmt.items = bun_ast::StoreSlice::new_mut(&mut items_slice[..end]);

        // If we remapped the entire import away
        // i.e. import {graphql} "react-relay"

        // arena-owned `StoreSlice<ClauseItem>` valid for parser 'a.
        if remap_count > 0 && stmt.items.is_empty() && stmt.default_name.is_none() {
            self.import_records.items_mut()[stmt.import_record_index as usize]
                .path
                .namespace = crate::Macro::NAMESPACE;
            self.import_records.items_mut()[stmt.import_record_index as usize]
                .flags
                .insert(bun_ast::ImportRecordFlags::IS_UNUSED);

            if self.scan_only {
                self.import_records.items_mut()[stmt.import_record_index as usize]
                    .path
                    .is_disabled = true;
                self.import_records.items_mut()[stmt.import_record_index as usize]
                    .flags
                    .insert(bun_ast::ImportRecordFlags::IS_INTERNAL);
            }

            return self.s(S::Empty {}, loc);
        } else if remap_count > 0 {
            // arena-owned `StoreSlice<ClauseItem>` valid for parser 'a.
            item_refs.shrink_and_free(stmt.items.len() + usize::from(stmt.default_name.is_some()));
        }

        if !path.attributes.entries.is_empty() {
            self.validate_and_set_import_type(&path, &mut stmt);
        }

        if self.options.features.test_role.injects_globals() && is_test_module(path.text) {
            for item in stmt.items.iter() {
                if let Some(api) = MockApi::from_export_name(item.alias.slice()) {
                    self.imported_mock_apis.insert(item.name.ref_, api);
                }
            }
        }

        // Track the items for this namespace
        self.import_items_for_namespace
            .insert(stmt.namespace_ref, item_refs);
        self.s(stmt, loc)
    }

    #[cold]
    fn validate_and_set_import_type(&mut self, path: &ParsedPath, stmt: &mut S::Import) {
        if let Some(loader) = path.attributes.loader() {
            if loader == options::Loader::Sqlite || loader == options::Loader::SqliteEmbedded {
                // arena-owned `StoreSlice<ClauseItem>` valid for parser 'a.
                for item in stmt.items.iter() {
                    // `ClauseItem.alias` is an arena-owned `StoreStr` valid for 'a.
                    let alias: &[u8] = item.alias.slice();
                    if !(alias == b"default" || alias == b"db") {
                        self.log().add_error(
                            Some(self.source),
                            item.alias_loc,
                            b"sqlite imports only support the \"default\" or \"db\" imports",
                        );
                        break;
                    }
                }
            } else if loader == options::Loader::File || loader == options::Loader::Text {
                // arena-owned `StoreSlice<ClauseItem>` valid for parser 'a.
                for item in stmt.items.iter() {
                    // `ClauseItem.alias` is an arena-owned `StoreStr` valid for 'a.
                    if item.alias.slice() != b"default" {
                        self.log().add_error_fmt(
                            Some(self.source),
                            item.alias_loc,
                            format_args!(
                                "The \"{}\" loader only supports the \"default\" import",
                                <&'static str>::from(loader)
                            ),
                        );
                        break;
                    }
                }
            }
        } else if path.import_tag == bun_ast::ImportRecordTag::BakeResolveToSsrGraph {
            self.import_records.items_mut()[stmt.import_record_index as usize].tag =
                path.import_tag;
        }
    }

    pub(crate) fn create_default_name(&mut self, loc: bun_ast::Loc) -> js_ast::LocRef {
        let identifier: &'a [u8] = {
            let s = format!("{}_default", self.source.fmt_identifier());
            self.arena.alloc_slice_copy(s.as_bytes())
        };

        let name = js_ast::LocRef {
            loc,
            ref_: self.new_symbol(js_ast::symbol::Kind::Other, identifier),
        };
        self.symbols[name.ref_.inner_index() as usize].set_is_default_export_name(true);

        VecExt::append(&mut self.current_scope.generated, name.ref_);

        name
    }

    pub(crate) fn new_symbol(&mut self, kind: js_ast::symbol::Kind, identifier: &'a [u8]) -> Ref {
        Self::push_symbol(
            &mut self.symbols,
            &mut self.ts_use_counts,
            self.source,
            kind,
            identifier,
        )
    }

    /// [`Self::new_symbol`] for a caller that borrows another field.
    pub(crate) fn push_symbol(
        symbols: &mut ListManaged<'a, Symbol<'a>>,
        ts_use_counts: &mut List<'a, u32>,
        source: &bun_ast::Source<'_>,
        kind: js_ast::symbol::Kind,
        identifier: &'a [u8],
    ) -> Ref {
        let inner_index = symbols.len() as js_ast::base::RefInt; // @truncate
        symbols.push(Symbol {
            kind,
            original_name: identifier,
            ..Default::default()
        });

        if TYPESCRIPT {
            ts_use_counts.push(0);
        }

        Ref::new(
            inner_index,
            source.index.0 as js_ast::base::RefInt,
            js_ast::base::RefTag::Symbol,
        )
    }

    /// `scope_index`: how many children the current scope had. Scopes discarded by `pop_and_discard_scope` stay.
    pub(crate) fn discard_scopes_up_to(&mut self, scope_index: usize) {
        self.current_scope
            .children
            .extract_if(
                scope_index..,
                |child| matches!(child, Some(child) if !child.loc.is_empty()),
            )
            .for_each(drop);
    }

    // TypeScript namespace lowering — never reached when transpiling plain JS
    // (e.g. node_modules), so keep it out of the hot parse/visit icache window.
    #[cold]
    #[inline(never)]
    pub(crate) fn define_exported_namespace_binding(
        &mut self,
        exported_members: &mut js_ast::TSNamespaceMemberMap,
        binding: Binding,
    ) {
        match binding.data {
            js_ast::b::B::BMissing(_) => {}
            js_ast::b::B::BIdentifier(id) => {
                let id = id.get();
                let name = self.symbols[id.r#ref.inner_index() as usize].original_name;
                exported_members.put(
                    name,
                    js_ast::TSNamespaceMember {
                        loc: binding.loc,
                        data: js_ast::ts::Data::Property,
                    },
                );
                self.ref_to_ts_namespace_member
                    .insert(id.r#ref, js_ast::ts::Data::Property);
            }
            js_ast::b::B::BObject(obj) => {
                for prop in obj.properties.slice() {
                    self.define_exported_namespace_binding(exported_members, prop.value);
                }
            }
            js_ast::b::B::BArray(obj) => {
                for prop in obj.items.slice() {
                    self.define_exported_namespace_binding(exported_members, prop.binding);
                }
            }
        }
    }

    pub(crate) fn forbid_initializers(
        &mut self,
        decls: &[G::Decl],
        loop_type: &'static str,
        is_var: bool,
    ) {
        match decls.len() {
            0 => {}
            1 => {
                if let Some(value) = &decls[0].value {
                    if is_var && matches!(decls[0].binding.data, js_ast::b::B::BIdentifier(_)) {
                        // This is a weird special case. Initializers are allowed in "var"
                        // statements with identifier bindings.
                        return;
                    }
                    self.log().add_error_fmt(
                        Some(self.source),
                        value.loc,
                        format_args!(
                            "for-{} loop variables cannot have an initializer",
                            loop_type
                        ),
                    );
                }
            }
            _ => {
                self.log().add_error_fmt(
                    Some(self.source),
                    decls[0].binding.loc,
                    format_args!("for-{} loops must have a single declaration", loop_type),
                );
            }
        }
    }

    #[allow(non_snake_case)]
    pub(crate) fn require_initializers(&mut self, KIND: js_ast::s::Kind, decls: &[G::Decl]) {
        let what = match KIND {
            js_ast::s::Kind::KAwaitUsing | js_ast::s::Kind::KUsing => "declaration",
            js_ast::s::Kind::KConst => "constant",
            _ => unreachable!(),
        };

        for decl in decls {
            if decl.value.is_none() {
                match &decl.binding.data {
                    js_ast::b::B::BIdentifier(ident) => {
                        let r = js_lexer::range_of_identifier(self.source, decl.binding.loc);
                        let ident_ref = ident.r#ref;
                        let name = self.symbols[ident_ref.inner_index() as usize].original_name;
                        self.log().add_range_error_fmt(
                            Some(self.source),
                            r,
                            format_args!(
                                "The {} \"{}\" must be initialized",
                                what,
                                bstr::BStr::new(name)
                            ),
                        );
                        // return;/
                    }
                    _ => {
                        self.log().add_error_fmt(
                            Some(self.source),
                            decl.binding.loc,
                            format_args!("This {} must be initialized", what),
                        );
                    }
                }
            }
        }
    }

    // Generate a TypeScript namespace object for this namespace's scope. If this
    // namespace is another block that is to be merged with an existing namespace,
    // use that earlier namespace's object instead.
    #[cold]
    #[inline(never)]
    pub(crate) fn get_or_create_exported_namespace_members(
        &self,
        name: &[u8],
        is_export: bool,
    ) -> js_ast::StoreRef<js_ast::TSNamespaceMemberMap> {
        // Merge with a sibling namespace from the same scope
        if let Some(existing_member) = self.current_scope.members.get(name) {
            if let Some(member_data) = self.ref_to_ts_namespace_member.get(&existing_member.ref_) {
                if let js_ast::ts::Data::Namespace(ns) = *member_data {
                    return ns;
                }
            }
        }

        // Merge with a sibling namespace from a different scope
        if is_export {
            if let Some(ns) = &self.current_scope.ts_namespace {
                let exported: &js_ast::TSNamespaceMemberMap = &ns.exported_members;
                if let Some(member) = exported.get(name) {
                    if let js_ast::ts::Data::Namespace(m) = member.data {
                        return m;
                    }
                }
            }
        }

        js_ast::StoreRef::from_bump(self.arena.alloc(Default::default()))
    }

    // TODO:
    pub(crate) fn check_for_non_bmp_code_point(&mut self, _: bun_ast::Loc, _: &[u8]) {}

    pub(crate) fn mark_strict_mode_feature(
        &mut self,
        feature: StrictModeFeature,
        r: bun_ast::Range,
        detail: &[u8],
    ) {
        self.mark_strict_mode_feature_in(self.enclosing(), feature, r, detail);
    }

    /// `enclosing` is what is around the code at `r`.
    fn mark_strict_mode_feature_in(
        &mut self,
        enclosing: Enclosing,
        feature: StrictModeFeature,
        r: bun_ast::Range,
        detail: &[u8],
    ) {
        let is_strict = enclosing.strict_mode.has_early_errors();
        // Sloppy code matters to a bundle only: see `record_sloppy_only_syntax`.
        if self.options.module_graph_scan || (!is_strict && !self.options.bundle) {
            return;
        }
        use js_ast::SloppyOnlyKind as Kind;
        // `None`: sloppy code has it only where the output holds it in another form, or not at all.
        let (kind, text): (Option<Kind>, &'a [u8]) = match feature {
            StrictModeFeature::DeleteBareName => {
                (Some(Kind::DeleteOfName), b"Delete of a bare identifier")
            }
            StrictModeFeature::WithStatement => (Some(Kind::WithStatement), b"With statements"),
            StrictModeFeature::LegacyOctalEscape => (None, b"Legacy octal escape sequences"),
            StrictModeFeature::ForInVarInit => (None, b"Variable initializers inside for-in loops"),
            StrictModeFeature::EvalOrArguments => (
                Some(Kind::EvalOrArguments),
                bun_alloc::arena_format!(
                    in self.arena,
                    "Declarations with the name \"{}\"",
                    bstr::BStr::new(detail)
                )
                .into_bump_str()
                .as_bytes(),
            ),
            StrictModeFeature::AssignToEvalOrArguments => (
                Some(Kind::EvalOrArguments),
                bun_alloc::arena_format!(
                    in self.arena,
                    "Assignments to \"{}\"",
                    bstr::BStr::new(detail)
                )
                .into_bump_str()
                .as_bytes(),
            ),
            StrictModeFeature::ReservedWord => (
                Some(Kind::ReservedWord),
                bun_alloc::arena_format!(
                    in self.arena,
                    "\"{}\" is a reserved word and",
                    bstr::BStr::new(detail)
                )
                .into_bump_str()
                .as_bytes(),
            ),
            StrictModeFeature::IfElseFunctionStmt => {
                (None, b"Function declarations inside if statements")
            }
            StrictModeFeature::LabelFunctionStmt => (None, b"Function declarations inside labels"),
        };

        if is_strict {
            let (where_, notes) = self.why_strict_mode(enclosing);
            self.log().add_range_error_fmt_with_notes(
                Some(self.source),
                r,
                notes,
                format_args!(
                    "{} cannot be used {}",
                    bstr::BStr::new(text),
                    bstr::BStr::new(where_)
                ),
            );
        } else if let Some(kind) = kind {
            self.record_sloppy_only_syntax(kind, r, text);
        }
    }

    /// Tree shaking removes a part as a whole, so each entry from `first` on names the part of its code. Code that makes no part is in no output.
    #[cold]
    fn tag_sloppy_only_syntax(&mut self, first: usize, appended: bool) -> u32 {
        if !appended {
            self.sloppy_only_syntax.truncate(first);
            return 0;
        }
        for syntax in &mut self.sloppy_only_syntax[first..] {
            syntax.part = self.part_generation;
        }
        self.part_generation
    }

    /// `text` names syntax at `r` of sloppy code that strict code cannot hold: an error if the output is strict, which for a bundle the linker knows.
    pub(crate) fn record_sloppy_only_syntax(
        &mut self,
        kind: js_ast::SloppyOnlyKind,
        r: bun_ast::Range,
        text: &'a [u8],
    ) {
        if self.options.strict_output {
            let why: Box<[bun_ast::Data]> = Box::new([bun_ast::range_data(
                Some(self.source),
                bun_ast::Range::NONE,
                b"The development server sends this code to the browser as a module script, which is strict mode code."
                    .as_slice(),
            )]);
            self.log().add_range_error_fmt_with_notes(
                Some(self.source),
                r,
                why,
                format_args!("{} cannot be used in strict mode", bstr::BStr::new(text)),
            );
        } else if self.options.bundle {
            self.sloppy_only_syntax.push(js_ast::SloppyOnlySyntax {
                kind,
                part: 0,
                range: r,
                text: js_ast::StoreStr::new(text),
            });
        }
    }

    /// The phrase that completes "... cannot be used {}" and the note that points at the trigger.
    fn why_strict_mode(&self, enclosing: Enclosing) -> (&'static [u8], Box<[bun_ast::Data]>) {
        match enclosing.strict_mode {
            js_ast::StrictModeKind::ImplicitStrictModeClass => (
                b"in strict mode",
                Box::new([bun_ast::range_data(
                    Some(self.source),
                    enclosing.class_keyword,
                    b"All code inside a class is implicitly in strict mode".as_slice(),
                )]),
            ),
            js_ast::StrictModeKind::ExplicitStrictMode => (
                b"in strict mode",
                Box::new([bun_ast::range_data(
                    Some(self.source),
                    bun_ast::Range::NONE,
                    b"Strict mode is triggered by a \"use strict\" directive".as_slice(),
                )]),
            ),
            js_ast::StrictModeKind::ImplicitStrictModeImport
            | js_ast::StrictModeKind::ImplicitStrictModeExport
            | js_ast::StrictModeKind::ImplicitStrictModeTopLevelAwait => {
                (b"in an ECMAScript module", self.notes_of_es_module())
            }
            js_ast::StrictModeKind::SloppyMode
            | js_ast::StrictModeKind::ImplicitStrictModeMaybeModule => {
                (b"in strict mode", Box::new([]))
            }
        }
    }

    /// The note that says what made this file an ECMAScript module.
    pub(crate) fn notes_of_es_module(&self) -> Box<[bun_ast::Data]> {
        let what = match self.es_module_kind {
            js_ast::StrictModeKind::ImplicitStrictModeExport => "of the \"export\" keyword here:",
            js_ast::StrictModeKind::ImplicitStrictModeTopLevelAwait => {
                "of the top-level \"await\" keyword here:"
            }
            js_ast::StrictModeKind::ImplicitStrictModeImport => "of the \"import\" keyword here:",
            _ => match (
                self.module_type_by_extension_or_package(),
                self.source.path.name().ext,
            ) {
                (options::ModuleType::Esm, b".mjs" | b".mts") => "of its file extension.",
                (options::ModuleType::Esm, _) => {
                    "the \"package.json\" file of its package has \"type\": \"module\"."
                }
                _ if self.has_import_meta => "it uses \"import.meta\".",
                _ if self.has_type_only_import => "it has a type-only import.",
                _ => return Box::new([]),
            },
        };
        why_es_module(self.source, self.es_module_keyword, what)
    }

    pub(crate) fn module_type_by_extension_or_package(&self) -> options::ModuleType {
        crate::parse::parse_entry::module_type_by_extension_or_package(
            self.source.path.name().ext,
            self.options.module_type,
        )
    }

    pub(crate) fn is_await_reserved(&self) -> bool {
        let data = &self.fn_or_arrow_data_parse;
        data.allow_await != crate::AwaitOrYield::AllowIdent
            && (self.is_strict_mode_output_format()
                || !(data.is_field_initializer || data.is_top_level && !self.is_strict_mode()))
    }

    pub(crate) fn is_await_before_operand(&self, token: js_lexer::T) -> bool {
        self.is_await_reserved()
            || crate::parse::parse_prefix::can_start_operand(token)
                && !(self.has_await_binding && self.fn_or_arrow_data_parse.is_top_level)
    }

    pub(crate) fn record_await_binding(&mut self, name: &[u8]) {
        if name == b"await" && self.fn_or_arrow_data_parse.is_top_level {
            self.has_await_binding = true;
        }
    }

    fn is_strict_mode_output_format(&self) -> bool {
        self.options.bundle && matches!(self.options.output_format, options::Format::Esm)
    }

    /// Strict code whose early errors the parser reports: see `StrictModeKind::has_early_errors`.
    #[inline]
    pub(crate) fn is_strict_mode(&self) -> bool {
        self.current_scope.strict_mode.has_early_errors()
    }

    /// Declare an ambient symbol resolvable BY NAME via [`Self::find_symbol`]
    /// during visit (writes `module_scope.members[name]`). Use for parser-minted
    /// symbols that user code references as a bare identifier: CJS wrapper vars
    /// (`exports`, `module`, `require`, `__dirname`, `__filename`), jest globals,
    /// `hmr`.
    ///
    /// Collision contract when a user binding already owns `name` in
    /// `module_scope.members`:
    /// - Both sides `Hoisted` and the file has no ESM syntax: not a collision
    ///   (`var exports` inside the CJS wrapper merges with the `exports`
    ///   argument). Returns the user's existing ref.
    /// - Otherwise: returns a fresh ref appended to `module_scope.generated`
    ///   (so generated code referencing it still gets a renamer-unique name)
    ///   and leaves the user's member entry untouched.
    ///
    /// Callers that only want to emit when the ambient was actually reached check
    /// `symbols[ref].use_count_estimate > 0` after visit: a fresh shadowed ref
    /// is never recorded by `find_symbol`, so the count stays 0.
    ///
    /// Named for its original CJS-wrapper callers. For parser-generated symbols
    /// consumed BY REF (never via `find_symbol`), use
    /// [`Self::declare_generated_symbol`].
    pub(crate) fn declare_common_js_symbol(
        &mut self,
        kind: js_ast::symbol::Kind,
        name: &'static [u8],
    ) -> Ref {
        let name_hash = Scope::get_member_hash(name);
        let member = self.module_scope().get_member_with_hash(name, name_hash);

        // If the code declared this symbol using "var name", then this is actually
        // not a collision. For example, node will let you do this:
        //
        //   var exports;
        //   module.exports.foo = 123;
        //   console.log(exports.foo);
        //
        // This works because node's implementation of CommonJS wraps the entire
        // source file like this:
        //
        //   (function(require, exports, module, __filename, __dirname) {
        //     var exports;
        //     module.exports.foo = 123;
        //     console.log(exports.foo);
        //   })
        //
        // Both the "exports" argument and "var exports" are hoisted variables, so
        // they don't collide.
        if let Some(_member) = &member {
            if self.symbols[_member.ref_.inner_index() as usize].kind
                == js_ast::symbol::Kind::Hoisted
                && kind == js_ast::symbol::Kind::Hoisted
                && !self.has_es_module_syntax
            {
                return _member.ref_;
            }
        }

        // Create a new symbol if we didn't merge with an existing one above
        let ref_ = self.new_symbol(kind, name);

        if member.is_none() {
            self.module_scope_mut().members.put(
                name,
                js_ast::scope::Member {
                    ref_,
                    loc: bun_ast::Loc::EMPTY,
                },
            );
            return ref_;
        }

        // If the variable was declared, then it shadows this symbol. The code in
        // this module will be unable to reference this symbol. However, we must
        // still add the symbol to the scope so it gets minified (automatically-
        // generated code may still reference the symbol).
        VecExt::append(&mut self.module_scope_mut().generated, ref_);
        ref_
    }

    /// Hashed generated-symbol name; arena-owned for symbol lifetime.
    fn hash_generated_name(&self, name: &'static [u8]) -> &'a [u8] {
        let hash = bun_wyhash::hash(name);
        bun_alloc::arena_format!(in self.arena, "{}_{}", bstr::BStr::new(name), bun_core::fmt::truncated_hash32(hash))
            .into_bump_str()
            .as_bytes()
    }

    /// Create a parser-generated symbol (runtime/JSX auto-imports, fast-refresh
    /// hooks, etc.) and register it on `module_scope.generated` only.
    ///
    /// Never inserts into `current_scope.members`, so a user binding of the
    /// same name in any scope cannot capture it. Safe to call from the visit
    /// pass where `current_scope` is nested.
    ///
    /// Name selection:
    /// - [`Self::will_use_renamer`] (bundle or `minify_identifiers`): keep
    ///   `name` as-is. Collision-free printing additionally requires the ref
    ///   to land in some live `Part.declared_symbols` with `is_top_level =
    ///   true` (or the file to be CJS-wrapped); callers do this via their
    ///   import-stmt emitters (`generate_import_stmt` etc.).
    ///   `module_scope.generated` alone is not read by `NumberRenamer`'s
    ///   top-level pass for wrap=none/ESM.
    /// - Otherwise: `printAst` uses `Renamer::no_op`, which prints
    ///   `symbol.original_name` verbatim with no collision handling. The
    ///   `generatedSymbolName` hash suffix appended here is the sole
    ///   collision guard on that path.
    ///
    /// The `'static` bound is the line: generated symbols whose name is
    /// computed at runtime (react-compiler temps, namespace refs from import
    /// paths, `${name}` CJS-export shims) hand-roll `new_symbol` +
    /// `module_scope.generated.append` instead.
    pub(crate) fn declare_generated_symbol(
        &mut self,
        kind: js_ast::symbol::Kind,
        name: &'static [u8],
    ) -> Ref {
        let ref_ = if self.will_use_renamer() {
            self.new_symbol(kind, name)
        } else {
            let hashed = self.hash_generated_name(name);
            self.new_symbol(kind, hashed)
        };
        VecExt::append(&mut self.module_scope_mut().generated, ref_);
        ref_
    }

    pub(crate) fn declare_symbol(
        &mut self,
        kind: js_ast::symbol::Kind,
        loc: bun_ast::Loc,
        name: &'a [u8],
    ) -> Ref {
        // p.checkForNonBMPCodePoint(loc, name)

        // Allocate a new symbol
        let mut ref_ = self.new_symbol(kind, name);

        let scope_kind = self.current_scope.kind;
        let mut replaced_function = None;
        let entry = self
            .current_scope
            .members
            .get_or_put_hashed(js_ast::scope::Members::hash(name), name);
        if entry.found_existing {
            let existing: js_ast::scope::Member = *entry.value_ptr;
            let symbol_idx = existing.ref_.inner_index() as usize;

            use js_ast::scope::SymbolMergeResult as MR;
            let merge = js_ast::Scope::can_merge_symbol_kinds::<TYPESCRIPT>(
                scope_kind,
                self.symbols[symbol_idx].kind,
                kind,
            );
            match merge {
                MR::Forbidden => {
                    // Entry already holds `existing`; leave it untouched.
                    let orig = self.symbols[symbol_idx].original_name;
                    self.log().add_symbol_already_declared_error(
                        self.source,
                        orig,
                        loc,
                        existing.loc,
                    );
                    return existing.ref_;
                }
                MR::KeepExisting => {
                    ref_ = existing.ref_;
                }
                MR::ReplaceWithNew => {
                    self.symbols[symbol_idx].link.set(ref_);

                    let existing_kind = self.symbols[symbol_idx].kind;
                    if existing_kind.is_function() {
                        replaced_function = Some(existing);
                    }
                    // If these are both functions, remove the overwritten declaration
                    if kind.is_function() && existing_kind.is_function() {
                        self.symbols[symbol_idx].set_remove_overwritten_function_declaration(true);
                    } else if self.outer_scopes.is_empty()
                        && ((existing_kind == js_ast::symbol::Kind::Hoisted && kind.is_function())
                            || (existing_kind.is_function()
                                && kind == js_ast::symbol::Kind::Hoisted))
                    {
                        // "var foo; function foo() {}" or "function foo() {} var foo;"
                        self.has_top_level_function_merged_with_var = true;
                    }
                }
                MR::BecomePrivateGetSetPair => {
                    ref_ = existing.ref_;
                    self.symbols[symbol_idx].kind = js_ast::symbol::Kind::PrivateGetSetPair;
                }
                MR::BecomePrivateStaticGetSetPair => {
                    ref_ = existing.ref_;
                    self.symbols[symbol_idx].kind = js_ast::symbol::Kind::PrivateStaticGetSetPair;
                }
                MR::OverwriteWithNew => {}
            }
        }
        let member = js_ast::scope::Member { ref_, loc };
        *entry.value_ptr = member;
        if let Some(replaced) = replaced_function {
            self.note_replaced_function(replaced, member);
        }
        ref_
    }

    /// What is around the code that the parser is on, in the parse pass and in the visit pass.
    #[inline]
    fn enclosing(&self) -> Enclosing {
        Enclosing {
            strict_mode: self.current_scope.strict_mode,
            class_keyword: self.enclosing_class_keyword,
        }
    }

    #[cold]
    fn note_replaced_function(
        &mut self,
        replaced: js_ast::scope::Member,
        replacing: js_ast::scope::Member,
    ) {
        let is_in_module_scope = self.is_in_module_scope();
        if is_in_module_scope || self.current_scope.kind == js_ast::scope::Kind::Block {
            self.replaced_functions.push(ReplacedFunction {
                replaced,
                replacing,
                is_in_module_scope,
                scope_loc: self.current_scope.loc,
                class_keyword: self.enclosing_class_keyword,
            });
        }
    }

    /// Visit-pass check, since ESM and class bodies only become strict after parsing.
    #[inline]
    pub(crate) fn validate_declared_symbol_name(&mut self, loc: bun_ast::Loc, name: &[u8]) {
        // In sloppy code the bundler renames a bound reserved word (`package` to `_package`).
        if is_eval_or_arguments(name)
            || (self.is_strict_mode() && js_lexer::is_strict_mode_reserved_word(name))
        {
            self.report_declared_symbol_name(loc, name);
        }
    }

    /// For a binding of an `S::Import`. One that the parser made (the namespace of an unwrapped `require()`) is not `Kind::Import`: the renamer names it.
    pub(crate) fn validate_import_name(&mut self, loc: bun_ast::Loc, ref_: Ref) {
        if self.symbols[ref_.inner_index() as usize].kind == js_ast::symbol::Kind::Import {
            let name = self.load_name_from_ref(ref_);
            self.validate_declared_symbol_name(loc, name);
        }
    }

    #[cold]
    #[inline(never)]
    fn report_declared_symbol_name(&mut self, loc: bun_ast::Loc, name: &[u8]) {
        let feature = if is_eval_or_arguments(name) {
            StrictModeFeature::EvalOrArguments
        } else {
            StrictModeFeature::ReservedWord
        };
        self.mark_strict_mode_feature(
            feature,
            js_lexer::range_of_identifier(self.source, loc),
            name,
        );
    }

    /// For a bundle, after the visit pass: the renamer keeps each name that a direct `eval` can reach.
    #[cold]
    fn check_names_that_direct_eval_pins(&mut self, pins_module_scope: bool) {
        let mut found: Vec<(Ref, bun_ast::Loc, &'a [u8])> = Vec::new();
        let mut scopes = vec![(self.module_scope(), true)];
        while let Some((scope, is_module)) = scopes.pop() {
            if scope.strict_mode.has_early_errors() {
                continue;
            }
            scopes.extend(
                scope
                    .children()
                    .filter(|child| child.contains_direct_eval)
                    .map(|child| (child, false)),
            );
            if is_module && !pins_module_scope {
                continue;
            }
            for (name, member) in scope.members.iter() {
                // The renamer moves an import, and `e_identifier` reports an unbound name.
                let is_bound = !matches!(
                    self.symbols[member.ref_.inner_index() as usize].kind,
                    js_ast::symbol::Kind::Unbound | js_ast::symbol::Kind::Import
                );
                // A parameter is also a member of the body scope, and a hoisted `var` of each block around it.
                if is_bound
                    && js_lexer::is_strict_mode_reserved_word(name)
                    && !found.iter().any(|it| it.0 == member.ref_)
                {
                    found.push((member.ref_, member.loc, name));
                }
            }
        }
        for (_, loc, name) in found {
            // A sloppy scope: its error has no note about a class.
            let enclosing = Enclosing {
                strict_mode: js_ast::StrictModeKind::SloppyMode,
                class_keyword: bun_ast::Range::NONE,
            };
            let range = js_lexer::range_of_identifier(self.source, loc);
            self.mark_strict_mode_feature_in(
                enclosing,
                StrictModeFeature::ReservedWord,
                range,
                name,
            );
        }
    }

    pub(crate) fn validate_function_name(&mut self, func: &G::Fn) {
        if let Some(name) = &func.name {
            let original_name = self.symbols[name.ref_.inner_index() as usize].original_name;

            if func.flags.contains(Flags::Function::IsAsync) && original_name == b"await" {
                self.log().add_range_error(
                    Some(self.source),
                    js_lexer::range_of_identifier(self.source, name.loc),
                    b"An async function cannot be named \"await\"",
                );
            } else if func.flags.contains(Flags::Function::IsGenerator) && original_name == b"yield"
            {
                self.log().add_range_error(
                    Some(self.source),
                    js_lexer::range_of_identifier(self.source, name.loc),
                    b"A generator function expression cannot be named \"yield\"",
                );
            }
        }
    }

    pub(crate) fn declare_binding(
        &mut self,
        kind: js_ast::symbol::Kind,
        binding: &mut BindingNodeIndex,
        opts: &ParseStatementOptions,
    ) {
        match &mut binding.data {
            js_ast::b::B::BMissing(_) => {}
            js_ast::b::B::BIdentifier(bind) => {
                if !opts.is_typescript_declare || (opts.scope.is_namespace() && opts.is_export()) {
                    bind.r#ref =
                        self.declare_symbol(kind, binding.loc, self.load_name_from_ref(bind.r#ref));
                }
            }
            js_ast::b::B::BArray(bind) => {
                for item in bind.items_mut().iter_mut() {
                    self.declare_binding(kind, &mut item.binding, opts);
                }
            }
            js_ast::b::B::BObject(bind) => {
                for prop in bind.properties_mut().iter_mut() {
                    self.declare_binding(kind, &mut prop.value, opts);
                }
            }
        }
    }

    #[cold]
    fn mark_name_as_used(&mut self, name: &[u8]) {
        if let Some(uses) = &mut self.parse_pass_symbol_uses
            && let Some(res) = uses.get_mut(name)
        {
            res.used = true;
        }
    }

    #[inline]
    pub(crate) fn store_name_in_ref(&mut self, name: &'a [u8]) -> Ref {
        if self.parse_pass_symbol_uses.is_some() {
            self.mark_name_as_used(name);
        }

        let contents_ptr = self.source.contents.as_ptr() as usize;
        let name_ptr = name.as_ptr() as usize;
        if contents_ptr <= name_ptr
            && (name_ptr + name.len()) <= (contents_ptr + self.source.contents.len())
        {
            // Both values are
            // bounded by `source.contents.len()` which the lexer already
            // requires to fit in u32 (Loc is i32). debug_assert preserves the
            // safety check without the per-identifier branch in release.
            let off = name_ptr - contents_ptr;
            debug_assert!(off <= u32::MAX as usize && name.len() <= u32::MAX as usize);
            Ref::new(
                name.len() as u32,
                off as u32,
                js_ast::base::RefTag::SourceContentsSlice,
            )
        } else {
            // `allocated_names.len()` is bounded by the
            // symbol budget (asserted by Ref::pack's INNER_INDEX_BITS check).
            let inner_index = self.allocated_names.len();
            debug_assert!(inner_index <= u32::MAX as usize);
            self.allocated_names.push(name);
            Ref::new(
                inner_index as u32,
                self.source.index.0,
                js_ast::base::RefTag::AllocatedName,
            )
        }
    }

    // load_name_from_ref() lives in the impl block above (deduped).

    #[inline]
    pub(crate) fn add_import_record(
        &mut self,
        kind: ImportKind,
        loc: bun_ast::Loc,
        name: &'a [u8],
    ) -> u32 {
        self.add_import_record_by_range(kind, self.source.range_of_string(loc), name)
    }

    pub(crate) fn add_statement_import_record(&mut self, path: &ParsedPath<'a>) -> u32 {
        let index = self.add_import_record(ImportKind::Stmt, path.loc, path.text);
        self.import_records.items_mut()[index as usize].set_attributes(path.attributes);
        index
    }

    /// JSC has one module for all types of a file but "json", so at run time a re-export keeps
    /// only a `type` that it needs: the file may also be imported as text.
    pub(crate) fn add_re_export_import_record(&mut self, path: &ParsedPath<'a>) -> u32 {
        let index = self.add_statement_import_record(path);
        let record = &mut self.import_records.items_mut()[index as usize];
        record.loader.take_if(|it| {
            it.is_ignored_by_re_export_of(path.text)
                || (*it == js_ast::Loader::Json
                    && (self.define.parsed_extensions.iter()).any(|ext| path.text.ends_with(ext)))
        });
        if self.options.features.commonjs_at_runtime
            && (record.loader)
                .is_none_or(|it| it.is_implied_by_extension(bun_paths::extension(path.text)))
        {
            record.set_attributes(Default::default());
        }
        index
    }

    pub(crate) fn add_import_record_by_range(
        &mut self,
        kind: ImportKind,
        range: bun_ast::Range,
        name: &'a [u8],
    ) -> u32 {
        self.add_import_record_by_range_and_path(kind, range, &fs::Path::init(name))
    }

    pub(crate) fn add_import_record_by_range_and_path(
        &mut self,
        kind: ImportKind,
        range: bun_ast::Range,
        path: &fs::Path<'a>,
    ) -> u32 {
        let path = *path;
        let index = self.import_records.len();
        // No `impl Default for ImportRecord` (range/path/kind have no defaults) —
        // spell out the optional fields explicitly.
        self.import_records.push(ImportRecord {
            kind,
            range,
            path,
            tag: bun_ast::ImportRecordTag::None,
            phase: Default::default(),
            attributes: Default::default(),
            loader: None,
            source_index: bun_ast::Index::INVALID,
            original_path: b"",
            flags: bun_ast::ImportRecordFlags::empty(),
        });
        u32::try_from(index).expect("int cast")
    }

    pub(crate) fn pop_scope(&mut self) {
        let current_scope = &*self.current_scope;
        // We cannot rename anything inside a scope containing a direct eval() call
        if current_scope.contains_direct_eval {
            let mut iter = current_scope.members.iter();
            while let Some(member) = iter.next() {
                // Using direct eval when bundling is not a good idea in general because
                // esbuild must assume that it can potentially reach anything in any of
                // the containing scopes. We try to make it work but this isn't possible
                // in some cases.
                //
                // For example, symbols imported using an ESM import are a live binding
                // to the underlying symbol in another file. This is emulated during
                // scope hoisting by erasing the ESM import and just referencing the
                // underlying symbol in the flattened bundle directly. However, that
                // symbol may have a different name which could break uses of direct
                // eval:
                //
                //   // Before bundling
                //   import { foo as bar } from './foo.js'
                //   console.log(eval('bar'))
                //
                //   // After bundling
                //   let foo = 123 // The contents of "foo.js"
                //   console.log(eval('bar'))
                //
                // There really isn't any way to fix this. You can't just rename "foo" to
                // "bar" in the example above because there may be a third bundled file
                // that also contains direct eval and imports the same symbol with a
                // different conflicting import alias. And there is no way to store a
                // live binding to the underlying symbol in a variable with the import's
                // name so that direct eval can access it:
                //
                //   // After bundling
                //   let foo = 123 // The contents of "foo.js"
                //   const bar = /* cannot express a live binding to "foo" here */
                //   console.log(eval('bar'))
                //
                // Technically a "with" statement could potentially make this work (with
                // a big hit to performance), but they are deprecated and are unavailable
                // in strict mode. This is a non-starter since all ESM code is strict mode.
                //
                // So while we still try to obey the requirement that all symbol names are
                // pinned when direct eval is present, we make an exception for top-level
                // symbols in an ESM file when bundling is enabled. We make no guarantee
                // that "eval" will be able to reach these symbols and we allow them to be
                // renamed or removed by tree shaking.
                // if (p.currentScope.parent == null and p.has_es_module_syntax) {
                //     continue;
                // }

                self.symbols[member.1.ref_.inner_index() as usize].set_must_not_be_renamed(true);
            }
        }

        let is_visited = current_scope.visit_span[0] != u32::MAX;
        debug_assert!(!is_visited || self.has_visited_child_scopes());
        let Some(scope) = self.leave_scope() else {
            self.panic(
                "Internal error: attempted to call popScope() on the topmost scope",
                format_args!(""),
            )
        };
        let parent = &mut *self.current_scope;
        // The parse pass pops scopes before the visit pass numbers them.
        if is_visited {
            scope.visit_span[1] = self.visit_scope_count - 1;
            parent.children[parent.next_child as usize - 1] = Some(scope);
        } else {
            parent.children.push(Some(scope));
        }
    }

    pub(crate) fn mark_expr_as_parenthesized(&mut self, expr: &mut Expr) {
        match &mut expr.data {
            js_ast::ExprData::EArray(ex) => ex.is_parenthesized = true,
            js_ast::ExprData::EObject(ex) => ex.is_parenthesized = true,
            js_ast::ExprData::EBinary(ex) if TYPESCRIPT => {
                self.latest_parenthesized_right_loc = ex.right.loc
            }
            js_ast::ExprData::EFunction(ex) => ex.func.flags |= Flags::Function::IsParenthesized,
            js_ast::ExprData::EArrow(ex) => ex.flags |= Flags::Arrow::IsParenthesized,
            _ => {}
        }
    }

    #[cold]
    pub(crate) fn panic(&mut self, fmt: &'static str, args: core::fmt::Arguments) -> ! {
        self.panic_loc(fmt, args, None)
    }

    #[cold]
    #[inline(never)]
    pub(crate) fn panic_loc(
        &mut self,
        fmt: &'static str,
        args: core::fmt::Arguments,
        loc: Option<bun_ast::Loc>,
    ) -> ! {
        // panic during visit pass leaves the lexer at the end, which
        // would make this location absolutely useless.
        let location = loc.unwrap_or_else(|| self.lexer.loc());
        if (location.start as usize) < self.lexer.source.contents.len() && !location.is_empty() {
            let _ = self.log().add_range_error_fmt(
                Some(self.source),
                bun_ast::Range {
                    loc: location,
                    ..Default::default()
                },
                format_args!("panic here"),
            );
        }

        self.log().level.set(bun_ast::Level::Verbose);
        let _ = self.log().print(Output::error_writer());

        Output::panic(format_args!("{}\n{}", fmt, args));
    }

    pub(crate) fn will_need_binding_pattern(&self) -> bool {
        match self.lexer.token {
            // "[a] = b;"
            js_lexer::T::TEquals => true,
            // "for ([a] in b) {}"
            js_lexer::T::TIn => !self.allow_in,
            // "for ([a] of b) {}"
            js_lexer::T::TIdentifier => !self.allow_in && self.lexer.is_contextual_keyword(b"of"),
            _ => false,
        }
    }

    /// Returns `false` if visiting removed every statement and no part was pushed.
    pub(crate) fn append_part(
        &mut self,
        parts: &mut ListManaged<'a, js_ast::Part>,
        stmts: &'a mut [Stmt],
    ) -> Result<bool, crate::Error> {
        // Uses recorded outside a part's visit (the parse pass resolving
        // decorator-metadata types) belong to no part.
        self.part_uses.clear();
        self.part_generation += 1;
        self.declared_symbols.clear_retaining_capacity();
        let first_scope = self.current_scope.next_child;
        self.import_records_for_current_part.clear();
        self.import_symbol_property_uses.clear_retaining_capacity();
        self.symbol_call_uses.clear();

        self.had_commonjs_named_exports_this_visit = false;

        let arena = self.arena;
        let mut opts = PrependTempRefsOpts::default();
        let mut part_stmts = bun_alloc::vec_from_iter_in(stmts.iter().copied(), arena);
        let first_sloppy_only_syntax = self.sloppy_only_syntax.len();

        self.visit_stmts_and_prepend_temp_refs(&mut part_stmts, &mut opts);

        // Insert any relocated variable statements now
        if !self.relocated_top_level_vars.is_empty() {
            let mut already_declared = RefMap::default();

            for i in 0..self.relocated_top_level_vars.len() {
                // Follow links because "var" declarations may be merged due to hoisting
                let mut local = self.relocated_top_level_vars[i];
                if !local.ref_.is_empty() {
                    local.ref_ = js_ast::symbol::follow_symbols(&self.symbols, local.ref_);
                }
                self.relocated_top_level_vars[i] = local;
                let Some(ref_) = local.ref_.to_nullable() else {
                    continue;
                };
                let declaration_entry = already_declared.get_or_put(ref_);
                if !declaration_entry.found_existing {
                    let mut decls = bun_alloc::AstAlloc::vec();
                    VecExt::append(
                        &mut decls,
                        Decl {
                            binding: self.b(js_ast::b::Identifier { r#ref: ref_ }, local.loc),
                            value: None,
                        },
                    );
                    part_stmts.push(self.s(
                        S::Local {
                            decls,
                            ..Default::default()
                        },
                        local.loc,
                    ));
                    self.declared_symbols.append(DeclaredSymbol {
                        ref_,
                        is_top_level: true,
                    })?;
                }
            }
            self.relocated_top_level_vars.clear();
        }

        let appended = !part_stmts.is_empty();
        let sloppy_only_id = match self.sloppy_only_syntax.len() > first_sloppy_only_syntax {
            true => self.tag_sloppy_only_syntax(first_sloppy_only_syntax, appended),
            false => 0,
        };
        if appended {
            // SAFETY: `into_bump_slice_mut` leaks the BumpVec into the arena and
            // returns the unique `&'a mut [T]` for that allocation. We compute
            // `can_be_removed_if_unused` while the `&mut` is live (reborrowed as
            // shared), then decay it to a raw `*mut` for storage in `Part` so no
            // outstanding `&mut` aliases the stored pointer afterwards.
            let final_stmts = bun_ast::StoreSlice::from_bump(part_stmts);
            let can_be_removed_if_unused = self.stmts_can_be_removed_if_unused(final_stmts.slice());

            let symbol_uses = self.take_symbol_uses();
            parts.push(js_ast::Part {
                stmts: final_stmts,
                symbol_uses,
                symbol_call_uses: match self.symbol_call_uses.as_slice() {
                    [] => bun_ast::StoreSlice::EMPTY,
                    calls => bun_ast::StoreSlice::new_mut(arena.alloc_slice_copy(calls)),
                },
                import_symbol_property_uses: {
                    let m = core::mem::take(&mut self.import_symbol_property_uses);
                    if m.is_empty() {
                        None
                    } else {
                        Some(bun_alloc::ast_box(m))
                    }
                },
                declared_symbols: self.declared_symbols.to_owned_slice(),
                import_record_indices: {
                    let v = core::mem::replace(
                        &mut self.import_records_for_current_part,
                        BumpVec::new_in(self.arena),
                    );
                    js_ast::PartImportRecordIndices::from_slice(v.as_slice())
                },
                scopes: [first_scope, self.current_scope.next_child],
                can_be_removed_if_unused,
                tag: if self.had_commonjs_named_exports_this_visit {
                    bun_ast::PartTag::CommonjsNamedExport
                } else {
                    bun_ast::PartTag::None
                },
                sloppy_only_id,
                ..Default::default()
            });
            // `symbol_uses` / `import_symbol_property_uses` were already reset
            // to empty by `core::mem::take` above; no second assignment needed.
            self.had_commonjs_named_exports_this_visit = false;
        } else if self.declared_symbols.len() > 0 || !self.part_uses.is_empty() {
            // if the part is dead, invalidate all the usage counts
            let symbol_uses = self.take_symbol_uses();
            self.clear_symbol_usages_from_dead_part(&js_ast::Part {
                declared_symbols: self.declared_symbols.clone()?,
                symbol_uses,
                ..Default::default()
            });
            self.declared_symbols.clear_retaining_capacity();
            self.import_records_for_current_part.clear();
        }
        Ok(appended)
    }

    /// A pattern runs getters or the iterator on its value, so only a literal value is side-effect free.
    fn decl_binding_can_be_removed_if_unused_without_dce_check(
        &mut self,
        decl: &js_ast::g::Decl,
    ) -> bool {
        match &decl.value {
            Some(value) => {
                self.pattern_can_be_removed_if_unused_without_dce_check(decl.binding, value)
            }
            None => matches!(decl.binding.data, js_ast::b::B::BIdentifier(_)),
        }
    }

    fn pattern_can_be_removed_if_unused_without_dce_check(
        &mut self,
        binding: Binding,
        value: &Expr,
    ) -> bool {
        match binding.data {
            js_ast::b::B::BIdentifier(_) | js_ast::b::B::BMissing(_) => true,

            // Like esbuild: identifiers and holes over an array literal only.
            js_ast::b::B::BArray(bi) => {
                if !matches!(value.data, js_ast::ExprData::EArray(_)) {
                    return false;
                }
                for item in bi.items.slice() {
                    if !matches!(
                        item.binding.data,
                        js_ast::b::B::BIdentifier(_) | js_ast::b::B::BMissing(_)
                    ) {
                        return false;
                    }
                    if let Some(default) = &item.default_value {
                        if !self.expr_can_be_removed_if_unused_without_dce_check(default) {
                            return false;
                        }
                    }
                }
                true
            }

            // Every key of the pattern must name a data property of the literal.
            js_ast::b::B::BObject(bo) => {
                let js_ast::ExprData::EObject(literal) = &value.data else {
                    return false;
                };
                if !Self::object_literal_has_only_plain_keys(literal) {
                    return false;
                }
                for property in bo.properties.slice() {
                    if property.flags.contains(Flags::Property::IsSpread)
                        || property.flags.contains(Flags::Property::IsComputed)
                    {
                        return false;
                    }
                    if let Some(default) = &property.default_value {
                        if !self.expr_can_be_removed_if_unused_without_dce_check(default) {
                            return false;
                        }
                    }
                    let js_ast::ExprData::EString(key) = &property.key.data else {
                        return false;
                    };
                    let Some(matched) = Self::object_literal_data_property(literal, key) else {
                        return false;
                    };
                    if !self.pattern_can_be_removed_if_unused_without_dce_check(
                        property.value,
                        &matched,
                    ) {
                        return false;
                    }
                }
                true
            }
        }
    }

    /// Only string keys (a numeric key `0` is the same property as `"0"`), no spread, no computed key, and no `__proto__` (it sets the prototype).
    fn object_literal_has_only_plain_keys(literal: &E::Object) -> bool {
        literal.properties.slice().iter().all(|property| {
            property.kind != js_ast::g::PropertyKind::Spread
                && !property.flags.contains(Flags::Property::IsComputed)
                && property.initializer.is_none()
                && match &property.key {
                    Some(Expr {
                        data: js_ast::ExprData::EString(key),
                        ..
                    }) => !key.eql_comptime(b"__proto__"),
                    _ => false,
                }
        })
    }

    /// The value of data property `key`: the last duplicate key wins, an accessor gives `None`.
    fn object_literal_data_property(literal: &E::Object, key: &E::EString) -> Option<Expr> {
        literal
            .properties
            .slice()
            .iter()
            .rev()
            .find(|property| {
                matches!(
                    &property.key,
                    Some(Expr {
                        data: js_ast::ExprData::EString(literal_key),
                        ..
                    }) if literal_key.eql_string(key)
                )
            })
            .and_then(|property| {
                if property.kind == js_ast::g::PropertyKind::Normal {
                    property.value
                } else {
                    None
                }
            })
    }

    fn stmts_can_be_removed_if_unused(&mut self, stmts: &[Stmt]) -> bool {
        if !self.options.features.dead_code_elimination {
            return false;
        }
        self.stmts_can_be_removed_if_unused_without_dce_check(stmts)
    }

    fn stmts_can_be_removed_if_unused_without_dce_check(&mut self, stmts: &[Stmt]) -> bool {
        for stmt in stmts {
            match &stmt.data {
                // These never have side effects
                js_ast::StmtData::SFunction(_) | js_ast::StmtData::SEmpty(_) => {}

                // Let these be removed if they are unused. Note that we also need to
                // check if the imported file is marked as "sideEffects: false" before we
                // can remove a SImport statement. Otherwise the import must be kept for
                // its side effects.
                js_ast::StmtData::SImport(_) => {}

                js_ast::StmtData::SClass(st) => {
                    if !self.class_can_be_removed_if_unused(&st.class) {
                        return false;
                    }
                }

                js_ast::StmtData::SExpr(st) => {
                    if st.does_not_affect_tree_shaking {
                        // Expressions marked with this are automatically generated and have
                        // no side effects by construction.
                        continue;
                    }
                    if !self.expr_can_be_removed_if_unused_without_dce_check(&st.value) {
                        return false;
                    }
                }

                js_ast::StmtData::SLocal(st) => {
                    // "await" is a side effect because it affects code timing
                    if st.kind == js_ast::s::Kind::KAwaitUsing {
                        return false;
                    }

                    for decl in st.decls.slice() {
                        if !self.decl_binding_can_be_removed_if_unused_without_dce_check(decl) {
                            return false;
                        }
                        if let Some(decl_value) = &decl.value {
                            if !self.expr_can_be_removed_if_unused_without_dce_check(decl_value) {
                                return false;
                            } else if st.kind == js_ast::s::Kind::KUsing {
                                // "using" declarations are only side-effect free if they are initialized to null or undefined
                                if !matches!(
                                    decl_value.data.known_primitive(),
                                    js_ast::KnownPrimitive::Null
                                        | js_ast::KnownPrimitive::Undefined
                                ) {
                                    return false;
                                }
                            }
                        }
                    }
                }

                js_ast::StmtData::STry(try_) => {
                    // arena-owned `StoreSlice<Stmt>` valid for parser 'a; no aliasing &mut outstanding
                    if !self.stmts_can_be_removed_if_unused_without_dce_check(try_.body.slice())
                        || try_.finally.as_ref().is_some_and(|finally| {
                            !self.stmts_can_be_removed_if_unused_without_dce_check(
                                finally.stmts.slice(),
                            )
                        })
                    {
                        return false;
                    }
                }

                // Exports are tracked separately, so this isn't necessary
                js_ast::StmtData::SExportClause(_) | js_ast::StmtData::SExportFrom(_) => {}

                js_ast::StmtData::SExportDefault(st) => match &st.value {
                    js_ast::StmtOrExpr::Stmt(s2) => match &s2.data {
                        js_ast::StmtData::SExpr(s_expr) => {
                            if !self.expr_can_be_removed_if_unused_without_dce_check(&s_expr.value)
                            {
                                return false;
                            }
                        }
                        // These never have side effects
                        js_ast::StmtData::SFunction(_) => {}
                        js_ast::StmtData::SClass(sc) => {
                            if !self.class_can_be_removed_if_unused(&sc.class) {
                                return false;
                            }
                        }
                        _ => {
                            // Standard decorator lowering can produce non-class
                            // statements as the export default value; conservatively
                            // assume they have side effects.
                            return false;
                        }
                    },
                    js_ast::StmtOrExpr::Expr(exp) => {
                        if !self.expr_can_be_removed_if_unused_without_dce_check(exp) {
                            return false;
                        }
                    }
                },

                _ => {
                    // Assume that all statements not explicitly special-cased here have side
                    // effects, and cannot be removed even if unused
                    return false;
                }
            }
        }
        true
    }

    pub(crate) fn deoptimize_common_js_named_exports(&mut self) {
        // exists for debugging
        self.commonjs_named_exports_deoptimized = true;
    }

    /// Records an assignment to `exports.name`, or a call of it.
    pub(crate) fn note_commonjs_export_use(&mut self, name: &[u8], ref_: Ref, used_as: UsedAs) {
        if used_as.is_assigned()
            && let Some(export) = self.commonjs_named_exports.get_mut(name)
        {
            export.assign_count = export.assign_count.saturating_add(1);
        }
        if used_as.is_callee() {
            self.symbols[ref_.inner_index() as usize].set_called_as_method(true);
            let call = self
                .import_symbol_property_uses
                .get_or_put_value(self.exports_ref, Default::default())
                .value_ptr
                .get_or_put_value(name, Default::default());
            call.count_estimate += 1;
            call.is_call_target = true;
        }
    }

    /// Sets `CALL_IGNORES_THIS` on each lifted export whose calls ignore `this`.
    fn mark_commonjs_exports_that_ignore_this(&mut self) {
        use bun_ast::ast_result::CommonJSExportValue;

        for export in self.commonjs_named_exports.values() {
            if export.assign_count != 1 {
                continue;
            }
            let ignores_this = match export.decl_value {
                CommonJSExportValue::Other => false,
                CommonJSExportValue::FunctionIgnoringThis => true,
                // An assignment can change `name`. A merged `var` keeps the file wrapped.
                CommonJSExportValue::Identifier(binding) => {
                    let symbol = &self.symbols[binding.inner_index() as usize];
                    symbol.kind.is_function()
                        && symbol.call_ignores_this()
                        && !symbol.has_been_assigned_to()
                }
            };
            if ignores_this {
                self.symbols[export.loc_ref.ref_.inner_index() as usize]
                    .set_call_ignores_this(true);
            }
        }
    }

    /// Moves the recorded calls out of each part. A call that reads `this` uses `exports_ref`.
    fn use_namespace_for_method_calls(&self, parts: &mut [js_ast::Part]) {
        for part in parts {
            let Some(uses) = part.import_symbol_property_uses.as_mut() else {
                continue;
            };
            let Some(calls) = uses.remove(&self.exports_ref) else {
                continue;
            };
            if uses.is_empty() {
                part.import_symbol_property_uses = None;
            }
            let count: u32 = calls
                .iter()
                .filter(|(name, _)| {
                    self.commonjs_named_exports.get(name).is_some_and(|export| {
                        !self.symbols[export.loc_ref.ref_.inner_index() as usize]
                            .call_ignores_this()
                    })
                })
                .map(|(_, call)| call.count_estimate)
                .sum();
            if count > 0 {
                part.symbol_uses
                    .get_or_put_value(self.exports_ref, Default::default())
                    .value_ptr
                    .merge(js_ast::symbol::Use::unscoped(count));
            }
        }
    }

    /// Call after visiting a value in a place that names an anonymous function. One that folding uncovered gets no name.
    #[inline]
    pub(crate) fn keep_unnamed(&mut self, written: Expr, visited: &mut Expr) {
        if !written.is_function_or_class()
            && visited.is_anonymous_named()
            && !self.restore_unused_name(visited)
        {
            let zero = Expr {
                loc: visited.loc,
                data: prefill::data::ZERO,
            };
            *visited = zero.join_with_comma(*visited);
        }
    }

    pub(crate) fn visit_value_of_binding(&mut self, binding: Binding, value: &mut Expr) {
        let written = *value;
        self.propagate_name_of_binding(binding, value);
        self.visit_expr(value);
        if let js_ast::binding::Data::BIdentifier(_) = binding.data {
            self.keep_unnamed(written, value);
        }
    }

    pub(crate) fn visit_value_of_target(&mut self, target: &Expr, value: &mut Expr) {
        let written = *value;
        self.propagate_name_of_target(target, value);
        self.visit_expr(value);
        if let js_ast::ExprData::EIdentifier(_) = target.data {
            self.keep_unnamed(written, value);
        }
    }

    /// Call right before visiting `value`, in a place that names an anonymous class.
    #[inline]
    pub(crate) fn propagate_name(
        &mut self,
        value: &Expr,
        name: impl FnOnce(&Self) -> Option<&'a [u8]>,
    ) {
        if let js_ast::ExprData::EClass(_) = value.data {
            self.name_to_keep = name(self);
        }
    }

    #[inline]
    pub(crate) fn propagate_name_of_binding(&mut self, binding: Binding, value: &Expr) {
        self.propagate_name_of_variable(value, || match binding.data {
            js_ast::b::B::BIdentifier(id) => Some(id.r#ref),
            _ => None,
        });
    }

    #[inline]
    pub(crate) fn propagate_name_of_target(&mut self, target: &Expr, value: &Expr) {
        self.propagate_name_of_variable(value, || Some(target.data.e_identifier()?.ref_));
    }

    #[inline]
    fn propagate_name_of_variable(&mut self, value: &Expr, variable: impl Fn() -> Option<Ref>) {
        // An `opaque_path` stands for a property, which names nothing.
        self.propagate_name(value, |p| {
            Some(p.load_name_from_ref(variable()?))
                .filter(|name| !bun_core::strings::contains_char(name, b'.'))
        });
        if self.options.features.minify_keep_names
            && value.is_anonymous_named()
            && let Some(ref_) = variable().filter(|it| it.is_symbol())
        {
            self.symbols[ref_.inner_index() as usize].set_names_its_value(true);
        }
    }

    #[inline]
    pub(crate) fn propagate_name_of_key(&mut self, key: Option<Expr>, value: &Expr) {
        self.propagate_name(value, |p| match key?.data {
            js_ast::ExprData::EString(key) => Some(key.flattened(p.arena).string(p.arena)),
            js_ast::ExprData::EPrivateIdentifier(id) => Some(p.load_name_from_ref(id.ref_)),
            _ => Some(b""),
        });
    }

    fn restore_unused_name(&mut self, expr: &Expr) -> bool {
        let address = match expr.data {
            js_ast::ExprData::EFunction(func) => func.as_ptr().addr(),
            js_ast::ExprData::EClass(class) => class.as_ptr().addr(),
            _ => return false,
        };
        let Some(name) = self.unused_expression_names.get(&address).copied() else {
            return false;
        };
        if !self.options.features.minify_identifiers {
            match expr.data {
                js_ast::ExprData::EFunction(mut func) => func.func.name = Some(name),
                js_ast::ExprData::EClass(mut class) => class.class_name = Some(name),
                _ => {}
            }
        }
        true
    }

    pub(crate) fn value_for_this(&mut self, loc: bun_ast::Loc) -> Option<Expr> {
        if !self.fn_only_data_visit.is_this_nested {
            // In the REPL, top-level `this` must evaluate to the global object
            // (matching Node's `> this` and `deno repl > this`). The REPL wraps
            // user input in an arrow IIFE that has no `exports` binding, so the
            // CommonJS substitution below would emit a reference to an
            // undefined `exports`. Leaving `E::This` in place lets the arrow
            // inherit `this` from the enclosing (global) scope at runtime.
            if self.options.repl_mode {
                return None;
            }
            if self.has_es_module_syntax && self.commonjs_named_exports.count() == 0 {
                // In an ES6 module, "this" is supposed to be undefined. Instead of
                // doing this at runtime using "fn.call(undefined)", we do it at
                // compile time using expression substitution here.
                return Some(self.new_expr(E::Undefined {}, loc));
            } else if self.options.bundle || self.options.features.commonjs_at_runtime {
                // In a CommonJS module, "this" is supposed to be the same as "exports".
                // Instead of doing this at runtime using "fn.call(module.exports)", we
                // do it at compile time using expression substitution here.
                let exports_ref = self.exports_ref;
                self.record_usage(exports_ref);
                self.deoptimize_common_js_named_exports();
                return Some(self.new_expr(
                    E::Identifier {
                        ref_: exports_ref,
                        ..Default::default()
                    },
                    loc,
                ));
            }
        }

        None
    }

    #[cold]
    #[inline(never)]
    pub(crate) fn report_invalid_assignment_target(&mut self, expr: &Expr) {
        // An identifier here is `eval` or `arguments`: an early error of strict mode code only.
        if let js_ast::ExprData::EIdentifier(ident) = &expr.data {
            if self.options.module_graph_scan {
                return;
            }
            // Sloppy code can assign to them: the cause is then a strict chunk.
            if !self.is_strict_mode() {
                let name = self.load_name_from_ref(ident.ref_);
                self.mark_strict_mode_feature(
                    StrictModeFeature::AssignToEvalOrArguments,
                    js_lexer::range_of_identifier(self.source, expr.loc),
                    name,
                );
                return;
            }
        }
        self.log()
            .add_error(Some(self.source), expr.loc, b"Invalid assignment target");
    }

    // PERF: takes `&Expr` — `Expr` inlines `ExprData`, so a by-value pass copies
    // the full union. The only caller (`visit_expr_as`) already holds `&mut Expr`.
    pub(crate) fn is_valid_assignment_target(&self, expr: &Expr) -> bool {
        match &expr.data {
            js_ast::ExprData::EIdentifier(ident) => {
                // The renamer keeps `eval` and `arguments`, and a bundle can print sloppy code in a strict chunk.
                !((self.is_strict_mode() || self.options.bundle)
                    && is_eval_or_arguments(self.load_name_from_ref(ident.ref_)))
            }
            js_ast::ExprData::EDot(e) => e.optional_chain.is_none(),
            js_ast::ExprData::EIndex(e) => e.optional_chain.is_none(),
            js_ast::ExprData::EArray(e) => !e.is_parenthesized,
            js_ast::ExprData::EObject(e) => !e.is_parenthesized,
            _ => false,
        }
    }

    /// This is only allowed to be called if allow_runtime is true
    /// If --target=bun, this does nothing.
    pub(crate) fn record_usage_of_runtime_require(&mut self) {
        // target bun does not have __require
        if self.options.features.auto_polyfill_require {
            debug_assert!(self.options.features.allow_runtime);
            self.ensure_require_symbol();
            let r = self.runtime_identifier_ref(b"__require");
            self.record_usage(r);
        }
    }

    pub(crate) fn ignore_usage_of_runtime_require(&mut self) {
        if self.options.features.auto_polyfill_require {
            debug_assert!(!self.runtime_imports.__require.is_empty());
            let r = self.runtime_identifier_ref(b"__require");
            self.ignore_usage(r);
            self.symbols[self.require_ref.inner_index() as usize].use_count_estimate = self.symbols
                [self.require_ref.inner_index() as usize]
                .use_count_estimate
                .saturating_sub(1);
        }
    }

    #[inline]
    pub(crate) fn value_for_require(&self, loc: bun_ast::Loc) -> Expr {
        debug_assert!(!self.is_source_runtime());
        Expr {
            data: js_ast::ExprData::ERequireCallTarget,
            loc,
        }
    }

    #[inline]
    pub(crate) fn value_for_import_meta_main(&mut self, inverted: bool, loc: bun_ast::Loc) -> Expr {
        if let Some(known) = self.options.import_meta_main_value {
            return Expr {
                loc,
                data: js_ast::ExprData::EBoolean(E::Boolean {
                    value: if inverted { !known } else { known },
                }),
            };
        }
        // Node.js does not have import.meta.main, so we end up lowering
        // this to `require.main === module`, but with the ESM format,
        // both `require` and `module` are not present, so the code
        // generation we need is:
        //
        //     import { createRequire } from "node:module";
        //     var __require = createRequire(import.meta.url);
        //     var import_meta_main = __require.main === __require.module;
        //
        // The printer can handle this for us, but we need to reference
        // a handle to the `__require` function.
        if self.options.lower_import_meta_main_for_node_js {
            self.record_usage_of_runtime_require();
            if self.options.output_format == options::Format::Iife {
                // An IIFE compares with the real `module`, so no wrapper may take that name.
                self.declare_generated_symbol(js_ast::symbol::Kind::Unbound, b"module");
            }
        }
        Expr {
            loc,
            data: js_ast::ExprData::EImportMetaMain(E::ImportMetaMain { inverted }),
        }
    }

    pub(crate) fn is_simple_parameter_list(args: &[G::Arg], has_rest_arg: bool) -> bool {
        if has_rest_arg {
            return false;
        }
        for arg in args {
            if !matches!(arg.binding.data, js_ast::b::B::BIdentifier(_)) || arg.default.is_some() {
                return false;
            }
        }
        true
    }

    /// The name of the global variable that `expr` reads.
    pub(crate) fn unbound_name(&self, expr: &Expr) -> Option<&'a [u8]> {
        let js_ast::ExprData::EIdentifier(id) = expr.data else {
            return None;
        };
        let symbol = self.symbols.get(id.ref_.inner_index() as usize)?;
        (symbol.kind == js_ast::symbol::Kind::Unbound && !id.must_keep_due_to_with_stmt())
            .then_some(symbol.original_name)
    }

    /// `Symbol.iterator` or `Symbol["iterator"]`
    fn is_symbol_instance(&self, expr: &Expr) -> bool {
        let is_symbol = |target| self.unbound_name(target) == Some(b"Symbol");
        match &expr.data {
            js_ast::ExprData::EDot(dot) => dot.can_be_removed_if_unused && is_symbol(&dot.target),
            js_ast::ExprData::EIndex(index) if is_symbol(&index.target) => {
                let js_ast::ExprData::EString(name) = &index.index.data else {
                    return false;
                };
                crate::defines_table::GLOBAL_NO_SIDE_EFFECT_PROPERTY_ACCESSES
                    .iter()
                    .any(|path| matches!(path, [b"Symbol", known] if name.eql_comptime(known)))
            }
            _ => false,
        }
    }

    /// `bun run` makes every call that is not written with `@__PURE__`. So does a function that is not mangled: libraries read `fn.toString()`.
    #[inline]
    pub(crate) fn infers_pure_calls(&self) -> bool {
        self.should_mangle()
            || ((self.options.bundle || self.options.features.remove_unused_parts)
                && self.fn_or_arrow_data_visit.is_outside_fn_or_arrow)
    }

    /// In "try { RegExp.escape('') } catch {}" the error is the point. `bun run` has to agree with `--aot`.
    #[inline]
    pub(crate) fn may_be_feature_test(&self) -> bool {
        self.fn_or_arrow_data_visit.try_body_count != 0
            && (self.options.bundle
                || self.options.transform_only
                || self.should_mangle()
                || self.options.features.remove_unused_parts)
    }

    pub(crate) fn is_declared_without_side_effects(&self, callee: &Expr) -> bool {
        matches!(callee.data, js_ast::ExprData::EIdentifier(id)
            if !id.must_keep_due_to_with_stmt()
                && self.symbols.get(id.ref_.inner_index() as usize)
                    .is_some_and(|symbol| symbol.call_can_be_unwrapped_if_unused()))
    }

    /// A script that ends in "(() => { return a })()" gives "a" to what evaluates it. esbuild takes that for unused.
    pub(crate) fn returns_result_of_script(&self, call: &E::Call) -> bool {
        let start = call.target.loc.start;
        let is_nested = self.is_inside_single_stmt_body
            || self.current_scope.kind == js_ast::scope::Kind::Block;
        if !self.fn_or_arrow_data_visit.is_outside_fn_or_arrow
            || start < self.last_expr_stmt.start
            || (start >= self.last_expr_stmt.end && !is_nested)
        {
            return false;
        }
        let body = match call.target.data {
            _ if self.last_calls.contains(&call.close_paren_loc) => return true,
            js_ast::ExprData::EDot(_) => return true,
            js_ast::ExprData::EArrow(arrow) => arrow.body.stmts,
            js_ast::ExprData::EFunction(function) => function.func.body.stmts,
            _ => return false,
        };
        (body.iter()).any(|it| matches!(it.data, js_ast::StmtData::SReturn(s) if s.value.is_some()))
    }

    /// Whether `call` does nothing observable beyond evaluating its arguments.
    pub(crate) fn is_known_pure_call(&mut self, call: &E::Call) -> bool {
        use js_ast::{ExprData, KnownPrimitive};
        match (&call.target.data, call.args.slice()) {
            (ExprData::EArrow(arrow), _) => {
                !arrow.is_async && self.iife_can_be_removed_if_unused(&arrow.args, &arrow.body)
            }
            (ExprData::EFunction(function), _) => {
                let func = &function.func;
                func.flags
                    .is_disjoint(Flags::Function::IsAsync | Flags::Function::IsGenerator)
                    && self.iife_can_be_removed_if_unused(&func.args, &func.body)
            }
            (ExprData::EIdentifier(_), _)
                if self.is_declared_without_side_effects(&call.target) =>
            {
                true
            }
            (ExprData::EIdentifier(_), args @ ([] | [_])) => {
                self.unbound_name(&call.target) == Some(b"Symbol")
                    && args
                        .iter()
                        .all(|arg| arg.data.known_primitive() != KnownPrimitive::Unknown)
            }
            (ExprData::EDot(dot), [arg]) if dot.can_be_removed_if_unused => {
                match (self.unbound_name(&dot.target), dot.name.slice()) {
                    (Some(b"Object"), b"create") => {
                        matches!(arg.data, ExprData::ENull(_) | ExprData::EObject(_))
                    }
                    (Some(b"RegExp"), b"escape") => {
                        arg.data.known_primitive() == KnownPrimitive::String
                    }
                    _ => false,
                }
            }
            _ => false,
        }
    }

    fn iife_can_be_removed_if_unused(&mut self, args: &[G::Arg], body: &G::FnBody) -> bool {
        self.classes_may_throw = !self.fn_or_arrow_data_visit.is_outside_fn_or_arrow;
        let result = args.iter().all(|arg| {
            matches!(arg.binding.data, js_ast::b::B::BIdentifier(_))
                && arg
                    .default
                    .is_none_or(|value| self.expr_can_be_removed_if_unused(&value))
        }) && body.stmts.iter().all(|stmt| match stmt.data {
            js_ast::StmtData::SReturn(ret) => ret
                .value
                .is_none_or(|value| self.expr_can_be_removed_if_unused(&value)),
            // See `may_be_feature_test`
            js_ast::StmtData::STry(_) => false,
            _ => self.stmts_can_be_removed_if_unused(core::slice::from_ref(stmt)),
        });
        self.classes_may_throw = false;
        result
    }

    // This one is never called in places that haven't already checked if DCE is enabled.
    pub(crate) fn class_can_be_removed_if_unused(&mut self, class: &G::Class) -> bool {
        if let Some(extends) = &class.extends {
            if self.classes_may_throw
                || !self.expr_can_be_removed_if_unused_without_dce_check(extends)
            {
                return false;
            }
        }

        // arena-owned `StoreSlice<Property>` valid for parser 'a; no aliasing &mut outstanding
        for property in class.properties.iter() {
            if property.kind == js_ast::g::PropertyKind::ClassStaticBlock {
                let csb = property.class_static_block_ref().unwrap();
                if !self.stmts_can_be_removed_if_unused_without_dce_check(csb.stmts.slice()) {
                    return false;
                }
                continue;
            }

            // ToPropertyKey on a computed key can run user code (a custom
            // "toString"), so a non-primitive literal key keeps the class.
            // A side-effect-free reference (`[TypeId]`, `[Ns.TypeId]`) is
            // accepted anyway: such keys are almost always string or symbol
            // constants, and rejecting them blocks tree-shaking of entire
            // libraries that brand classes with type-id fields (#40114).
            if property.flags.contains(Flags::Property::IsComputed) {
                let Some(key) = property.key else {
                    return false;
                };
                let key = key.unwrap_inlined();
                // The name of the class itself is not initialized yet.
                if let (js_ast::ExprData::EIdentifier(id), Some(name)) =
                    (key.data, class.class_name)
                    && id.ref_ == name.ref_
                {
                    return false;
                }
                let is_reference = matches!(
                    key.data,
                    js_ast::ExprData::EIdentifier(_)
                        | js_ast::ExprData::EImportIdentifier(_)
                        | js_ast::ExprData::ECommonjsExportIdentifier(_)
                        | js_ast::ExprData::EDot(_)
                );
                if !key.is_primitive_literal()
                    && !self.is_symbol_instance(&key)
                    && !(is_reference
                        && !self.classes_may_throw
                        && self.expr_can_be_removed_if_unused_without_dce_check(&key))
                {
                    return false;
                }
            }

            // Non-static values/initializers only run on construction or access, never for an unused class.
            if property.flags.contains(Flags::Property::IsStatic) {
                if let Some(val) = &property.value {
                    if !self.expr_can_be_removed_if_unused_without_dce_check(val) {
                        return false;
                    }
                }

                if let Some(val) = &property.initializer {
                    if !self.expr_can_be_removed_if_unused_without_dce_check(val) {
                        return false;
                    }
                }
            }
        }

        true
    }

    // TODO:
    // When React Fast Refresh is enabled, anything that's a JSX component should not be removable
    // This is to improve the reliability of fast refresh between page loads.
    pub(crate) fn expr_can_be_removed_if_unused(&mut self, expr: &Expr) -> bool {
        if !self.options.features.dead_code_elimination {
            return false;
        }
        self.expr_can_be_removed_if_unused_without_dce_check(expr)
    }

    /// Unlike tree shaking, takes "class extends a {}" for a test of whether "a" is a constructor.
    pub(crate) fn can_skip_evaluating(&mut self, expr: &Expr) -> bool {
        self.classes_may_throw = true;
        let result = self.expr_can_be_removed_if_unused(expr);
        self.classes_may_throw = false;
        result
    }

    fn expr_can_be_removed_if_unused_without_dce_check(&mut self, expr: &Expr) -> bool {
        // Not an error: statements that are joined with commas get this deep.
        if !self.stack_check.is_safe_to_recurse() || self.reported_stack_overflow.get() {
            return false;
        }
        match &expr.data {
            js_ast::ExprData::ENull(_)
            | js_ast::ExprData::EUndefined(_)
            | js_ast::ExprData::EMissing(_)
            | js_ast::ExprData::EBoolean(_)
            | js_ast::ExprData::EBranchBoolean(_)
            | js_ast::ExprData::ENumber(_)
            | js_ast::ExprData::EBigInt(_)
            | js_ast::ExprData::EString(_)
            | js_ast::ExprData::ERegExp(_)
            | js_ast::ExprData::EFunction(_)
            | js_ast::ExprData::EArrow(_)
            | js_ast::ExprData::EImportMeta(_) => return true,

            js_ast::ExprData::EThis(_) => {
                return !self.fn_only_data_visit.is_this_possibly_uninitialized;
            }

            js_ast::ExprData::EInlinedEnum(e) => {
                return self.expr_can_be_removed_if_unused_without_dce_check(&e.value);
            }

            js_ast::ExprData::EDot(ex) => return ex.can_be_removed_if_unused,
            js_ast::ExprData::EClass(ex) => return self.class_can_be_removed_if_unused(&**ex),
            js_ast::ExprData::EIdentifier(ex) => {
                debug_assert!(!ex.ref_.is_source_contents_slice()); // was not visited

                if ex.must_keep_due_to_with_stmt() {
                    return false;
                }

                // Unbound identifiers cannot be removed because they can have side effects.
                // One possible side effect is throwing a ReferenceError if they don't exist.
                // Another one is a getter with side effects on the global object:
                //
                //   Object.defineProperty(globalThis, 'x', {
                //     get() {
                //       sideEffect();
                //     },
                //   });
                //
                // Be very careful about this possibility. It's tempting to treat all
                // identifier expressions as not having side effects but that's wrong. We
                // must make sure they have been declared by the code we are currently
                // compiling before we can tell that they have no side effects.
                //
                // Note that we currently ignore ReferenceErrors due to TDZ access. This is
                // incorrect but proper TDZ analysis is very complicated and would have to
                // be very conservative, which would inhibit a lot of optimizations of code
                // inside closures. This may need to be revisited if it proves problematic.
                if ex.can_be_removed_if_unused()
                    || self.symbols[ex.ref_.inner_index() as usize].kind
                        != js_ast::symbol::Kind::Unbound
                {
                    return true;
                }
            }
            js_ast::ExprData::ECommonjsExportIdentifier(_)
            | js_ast::ExprData::EImportIdentifier(_) => {
                // References to an ES6 import item are always side-effect free in an
                // ECMAScript environment.
                //
                // They could technically have side effects if the imported module is a
                // CommonJS module and the import item was translated to a property access
                // (which esbuild's bundler does) and the property has a getter with side
                // effects.
                //
                // But this is very unlikely and respecting this edge case would mean
                // disabling tree shaking of all code that references an export from a
                // CommonJS module. It would also likely violate the expectations of some
                // developers because the code *looks* like it should be able to be tree
                // shaken.
                //
                // So we deliberately ignore this edge case and always treat import item
                // references as being side-effect free.
                return true;
            }
            js_ast::ExprData::EIf(ex) => {
                return self.expr_can_be_removed_if_unused_without_dce_check(&ex.test)
                    && (self.is_side_effect_free_unbound_identifier_ref(ex.yes, ex.test, true)
                        || self.expr_can_be_removed_if_unused_without_dce_check(&ex.yes))
                    && (self.is_side_effect_free_unbound_identifier_ref(ex.no, ex.test, false)
                        || self.expr_can_be_removed_if_unused_without_dce_check(&ex.no));
            }
            js_ast::ExprData::EArray(ex) => {
                for mut item in ex.items.slice() {
                    // Spread of an inline array such as "[...[x]]" is side-effect free
                    if let js_ast::ExprData::ESpread(spread) = &item.data
                        && matches!(spread.value.data, js_ast::ExprData::EArray(_))
                    {
                        item = &spread.value;
                    }
                    if !self.expr_can_be_removed_if_unused_without_dce_check(item) {
                        return false;
                    }
                }
                return true;
            }
            js_ast::ExprData::EObject(ex) => {
                for property in ex.properties.slice() {
                    // The key must still be evaluated if it's computed or a spread.
                    // A computed key is side-effect free only if it's a primitive
                    // literal or a symbol; unwrap inlined enum members (e.g. `[A.FOO]`)
                    // first so they're treated like the literal they inline to.
                    if property.kind == js_ast::g::PropertyKind::Spread
                        || (property.flags.contains(Flags::Property::IsComputed)
                            && !property.key.is_some_and(|key| {
                                key.unwrap_inlined().is_primitive_literal()
                                    || self.is_symbol_instance(&key)
                            }))
                        || property.flags.contains(Flags::Property::IsSpread)
                    {
                        return false;
                    }
                    if let Some(val) = &property.value {
                        if !self.expr_can_be_removed_if_unused_without_dce_check(val) {
                            return false;
                        }
                    }
                }
                return true;
            }
            js_ast::ExprData::ECall(ex) => {
                // A call that has been marked "__PURE__" can be removed if all arguments
                // can be removed. The annotation causes us to ignore the target.
                if ex.can_be_unwrapped_if_unused != js_ast::CanBeUnwrapped::Never {
                    for arg in ex.args.slice() {
                        let can_be_removed = if ex.can_be_unwrapped_if_unused
                            == js_ast::CanBeUnwrapped::IfUnusedAndToStringSafe
                        {
                            arg.data.is_safe_to_string()
                        } else {
                            self.expr_can_be_removed_if_unused_without_dce_check(arg)
                        };
                        if !can_be_removed {
                            return false;
                        }
                    }
                    return true;
                }
            }
            js_ast::ExprData::ENew(ex) => {
                // A call that has been marked "__PURE__" can be removed if all arguments
                // can be removed. The annotation causes us to ignore the target.
                if ex.can_be_unwrapped_if_unused != js_ast::CanBeUnwrapped::Never {
                    for arg in ex.args.slice() {
                        let can_be_removed = if ex.can_be_unwrapped_if_unused
                            == js_ast::CanBeUnwrapped::IfUnusedAndToStringSafe
                        {
                            arg.data.is_safe_to_string()
                        } else {
                            self.expr_can_be_removed_if_unused_without_dce_check(arg)
                        };
                        if !can_be_removed {
                            return false;
                        }
                    }
                    return true;
                }
            }
            js_ast::ExprData::EUnary(ex) => match ex.op {
                // These operators must not have any type conversions that can execute code
                // such as "toString" or "valueOf". They must also never throw any exceptions.
                js_ast::op::Code::UnVoid | js_ast::op::Code::UnNot => {
                    return self.expr_can_be_removed_if_unused_without_dce_check(&ex.value);
                }

                js_ast::op::Code::UnNeg => {
                    return matches!(ex.value.data, js_ast::ExprData::EBigInt(_));
                }

                // The "typeof" operator doesn't do any type conversions so it can be removed
                // if the result is unused and the operand has no side effects. However, it
                // has a special case where if the operand is an identifier expression such
                // as "typeof x" and "x" doesn't exist, no reference error is thrown so the
                // operation has no side effects.
                //
                // Note that there *is* actually a case where "typeof x" can throw an error:
                // when "x" is being referenced inside of its TDZ (temporal dead zone). TDZ
                // checks are not yet handled correctly by bun or esbuild, so this possibility is
                // currently ignored.
                js_ast::op::Code::UnTypeof => {
                    if matches!(ex.value.data, js_ast::ExprData::EIdentifier(_))
                        && ex
                            .flags
                            .contains(E::UnaryFlags::WAS_ORIGINALLY_TYPEOF_IDENTIFIER)
                    {
                        return true;
                    }
                    return self.expr_can_be_removed_if_unused_without_dce_check(&ex.value);
                }
                _ => {}
            },
            js_ast::ExprData::EBinary(ex) => match ex.op {
                // These operators must not have any type conversions that can execute code
                // such as "toString" or "valueOf". They must also never throw any exceptions.
                js_ast::op::Code::BinStrictEq
                | js_ast::op::Code::BinStrictNe
                | js_ast::op::Code::BinComma
                | js_ast::op::Code::BinNullishCoalescing => {
                    return self.expr_can_be_removed_if_unused_without_dce_check(&ex.left)
                        && self.expr_can_be_removed_if_unused_without_dce_check(&ex.right);
                }
                // Special-case "||" to make sure "typeof x === 'undefined' || x" can be removed
                js_ast::op::Code::BinLogicalOr => {
                    return self.expr_can_be_removed_if_unused_without_dce_check(&ex.left)
                        && (self
                            .is_side_effect_free_unbound_identifier_ref(ex.right, ex.left, false)
                            || self.expr_can_be_removed_if_unused_without_dce_check(&ex.right));
                }
                // Special-case "&&" to make sure "typeof x !== 'undefined' && x" can be removed
                js_ast::op::Code::BinLogicalAnd => {
                    return self.expr_can_be_removed_if_unused_without_dce_check(&ex.left)
                        && (self
                            .is_side_effect_free_unbound_identifier_ref(ex.right, ex.left, true)
                            || self.expr_can_be_removed_if_unused_without_dce_check(&ex.right));
                }
                // For "==" and "!=", pretend the operator was actually "===" or "!==". If
                // we know that we can convert it to "==" or "!=", then we can consider the
                // operator itself to have no side effects. This matters because our mangle
                // logic will convert "typeof x === 'object'" into "typeof x == 'object'"
                // and since "typeof x === 'object'" is considered to be side-effect free,
                // we must also consider "typeof x == 'object'" to be side-effect free.
                js_ast::op::Code::BinLooseEq | js_ast::op::Code::BinLooseNe => {
                    // The same goes for "a === null || a === undefined", which is minified to "a == null".
                    let is_null_check =
                        self.should_mangle() && matches!(ex.right.data, js_ast::ExprData::ENull(_));
                    return (is_null_check
                        || js_ast::simplify::can_change_strict_to_loose(
                            &ex.left.data,
                            &ex.right.data,
                        ))
                        && self.expr_can_be_removed_if_unused_without_dce_check(&ex.left)
                        && self.expr_can_be_removed_if_unused_without_dce_check(&ex.right);
                }
                // Special-case "<" and ">" with string, number, or bigint arguments
                js_ast::op::Code::BinLt
                | js_ast::op::Code::BinGt
                | js_ast::op::Code::BinLe
                | js_ast::op::Code::BinGe => {
                    let left = ex.left.data.known_primitive();
                    let right = ex.right.data.known_primitive();
                    match left {
                        js_ast::KnownPrimitive::String
                        | js_ast::KnownPrimitive::Number
                        | js_ast::KnownPrimitive::Bigint => {
                            return right == left
                                && self.expr_can_be_removed_if_unused_without_dce_check(&ex.left)
                                && self.expr_can_be_removed_if_unused_without_dce_check(&ex.right);
                        }
                        _ => {}
                    }
                }
                _ => {}
            },
            js_ast::ExprData::ETemplate(templ) => {
                if templ.tag.is_none_or(|tag| tag.can_be_unwrapped_if_unused) {
                    for part in templ.parts().iter() {
                        if !self.expr_can_be_removed_if_unused_without_dce_check(&part.value)
                            || (templ.tag.is_none()
                                && part.value.data.known_primitive()
                                    == js_ast::KnownPrimitive::Unknown)
                        {
                            return false;
                        }
                    }
                    return true;
                }
            }
            _ => {}
        }
        false
    }

    fn is_side_effect_free_unbound_identifier_ref(
        &mut self,
        value: Expr,
        guard_condition: Expr,
        is_yes_branch_: bool,
    ) -> bool {
        let js_ast::ExprData::EIdentifier(id) = value.data else {
            return false;
        };
        if self.symbols[id.ref_.inner_index() as usize].kind != js_ast::symbol::Kind::Unbound {
            return false;
        }
        let js_ast::ExprData::EBinary(binary) = guard_condition.data else {
            return false;
        };
        let mut is_yes_branch = is_yes_branch_;

        match binary.op {
            js_ast::op::Code::BinStrictEq
            | js_ast::op::Code::BinStrictNe
            | js_ast::op::Code::BinLooseEq
            | js_ast::op::Code::BinLooseNe => {
                // typeof x !== 'undefined'
                let mut typeof_: js_ast::ExprData = binary.left.data;
                let mut compare: js_ast::ExprData = binary.right.data;
                // typeof 'undefined' !== x
                if matches!(typeof_, js_ast::ExprData::EString(_)) {
                    typeof_ = binary.right.data;
                    compare = binary.left.data;
                }

                // this order because Expr.Data Tag is not a pointer
                // so it should be slightly faster to compare
                let js_ast::ExprData::EString(compare_str) = compare else {
                    return false;
                };
                let js_ast::ExprData::EUnary(unary) = typeof_ else {
                    return false;
                };

                if unary.op != js_ast::op::Code::UnTypeof {
                    return false;
                }
                let js_ast::ExprData::EIdentifier(id2) = unary.value.data else {
                    return false;
                };

                ((compare_str.eql_comptime(b"undefined") == is_yes_branch)
                    == (binary.op == js_ast::op::Code::BinStrictNe
                        || binary.op == js_ast::op::Code::BinLooseNe))
                    && id.ref_.eql(id2.ref_)
            }
            js_ast::op::Code::BinLt
            | js_ast::op::Code::BinGt
            | js_ast::op::Code::BinLe
            | js_ast::op::Code::BinGe => {
                // Pattern match for "typeof x < <string>"
                let mut typeof_: js_ast::ExprData = binary.left.data;
                let mut str_: js_ast::ExprData = binary.right.data;

                // Check if order is flipped: 'u' >= typeof x
                if matches!(typeof_, js_ast::ExprData::EString(_)) {
                    typeof_ = binary.right.data;
                    str_ = binary.left.data;
                    is_yes_branch = !is_yes_branch;
                }

                if let (js_ast::ExprData::EUnary(unary), js_ast::ExprData::EString(s)) =
                    (typeof_, str_)
                {
                    if unary.op == js_ast::op::Code::UnTypeof
                        && unary
                            .flags
                            .contains(E::UnaryFlags::WAS_ORIGINALLY_TYPEOF_IDENTIFIER)
                        && s.eql_comptime(b"u")
                    {
                        if let js_ast::ExprData::EIdentifier(id2) = unary.value.data {
                            // In "typeof x < 'u' ? x : null", the reference to "x" is side-effect free
                            // In "typeof x > 'u' ? x : null", the reference to "x" is side-effect free
                            if is_yes_branch
                                == (binary.op == js_ast::op::Code::BinLt
                                    || binary.op == js_ast::op::Code::BinLe)
                                && id.ref_.eql(id2.ref_)
                            {
                                return true;
                            }
                        }
                    }
                }
                false
            }
            _ => false,
        }
    }

    pub(crate) fn jsx_import_automatic(&mut self, loc: bun_ast::Loc, is_static: bool) -> Expr {
        self.jsx_import(
            if is_static
                && !self.options.jsx.development
                && bun_core::feature_flags::SUPPORT_JSXS_IN_JSX_TRANSFORM
            {
                JSXImport::Jsxs
            } else if self.options.jsx.development {
                JSXImport::JsxDEV
            } else {
                JSXImport::Jsx
            },
            loc,
        )
    }

    pub(crate) fn jsx_import(&mut self, kind: JSXImport, loc: bun_ast::Loc) -> Expr {
        let ref_: Ref = match self.jsx_imports.get_with_tag(kind) {
            Some(existing) => existing,
            None => {
                let symbol_name = kind.tag_name();
                let new_ref =
                    self.declare_generated_symbol(js_ast::symbol::Kind::Other, symbol_name);
                let loc_ref = LocRef { loc, ref_: new_ref };
                self.is_import_item.insert(new_ref);
                self.jsx_imports.set(kind, loc_ref);
                new_ref
            }
        };

        self.record_usage(ref_);
        self.handle_identifier(
            loc,
            E::Identifier::init(ref_)
                .with_can_be_removed_if_unused(true)
                .with_call_can_be_unwrapped_if_unused(true),
            UsedAs::Value,
        )
    }

    /// esbuild's `minifySyntax`. The React Compiler reads a function after its visit, and needs its control flow as written.
    #[inline]
    pub(crate) fn should_mangle(&self) -> bool {
        self.options.features.minify_restructure && !self.react_compiler_may_replace_body
    }

    /// `bun run` has `minify_syntax` too, but it joins no statements and loses fewer names.
    #[inline]
    pub(crate) fn minifies_for_size(&self) -> bool {
        let features = &self.options.features;
        features.minify_restructure
            || (features.minify_syntax && self.options.bundle && !features.is_library)
    }

    pub(crate) fn should_remove_dead_statements(&self) -> bool {
        let features = &self.options.features;
        features.minify_syntax || (features.is_library && features.dead_code_elimination)
    }

    pub(crate) fn select_local_kind(&self, kind: js_ast::s::Kind) -> js_ast::s::Kind {
        // Use "var" instead of "let" and "const" if the variable declaration may
        // need to be separated from the initializer. This allows us to safely move
        // this declaration into a nested scope.
        if (self.options.bundle || self.will_wrap_module_in_try_catch_for_using)
            && self.is_in_module_scope()
            && !kind.is_using()
            && !(kind == js_ast::s::Kind::KConst
                && self.options.features.is_library
                && !self.will_wrap_module_in_try_catch_for_using)
        {
            return js_ast::s::Kind::KVar;
        }

        // Optimization: use "let" instead of "const" because it's shorter. This is
        // only done when bundling because assigning to "const" is only an error when bundling.
        if self.options.bundle
            && kind == js_ast::s::Kind::KConst
            && self.options.features.minify_syntax
            && !self.options.features.is_library
        {
            return js_ast::s::Kind::KLet;
        }

        kind
    }

    /// `X.name` / `X["name"]` on an import: count it as a use of the property
    /// rather than of `X` itself, so that cross-file enum inlining and
    /// namespace-member binding in the linker can drop `X` when every use was
    /// resolved that way. Returns whether it was recorded; the caller marks the
    /// node (`E::Dot::is_import_property_use`) so the printer knows the two agree.
    pub(crate) fn record_import_property_use(
        &mut self,
        target: &Expr,
        name: &[u8],
        used_as: UsedAs,
    ) -> bool {
        let base = match target.data {
            js_ast::ExprData::EImportIdentifier(id) => id.ref_,
            // Not an import item until `parse_entry` decides it is one, but
            // its reads are recorded the same way so that it can be.
            // Every `x.y` reaches this: skip the lookup call in a file with none.
            js_ast::ExprData::EIdentifier(id)
                if !self.dynamic_import_destructured_locals.is_empty()
                    && self
                        .dynamic_import_destructured_locals
                        .contains_key(&id.ref_) =>
            {
                id.ref_
            }
            _ => return false,
        };
        if !self.options.bundle || self.is_control_flow_dead || used_as.is_assigned_or_deleted() {
            return false;
        }
        let Some(use_) = self.existing_part_use(base) else {
            return false;
        };
        use_.subtract(1);
        // note: this use is not removed as we assume it exists later

        let gop = self
            .import_symbol_property_uses
            .get_or_put_value(base, Default::default());
        let inner_use = gop.value_ptr.get_or_put_value(name, Default::default());
        inner_use.count_estimate += 1;
        inner_use.is_call_target |= used_as.is_callee();
        true
    }

    pub(crate) fn ignore_usage(&mut self, r#ref: Ref) {
        if let Some(found) = &mut self.found_symbols {
            found.pop_if(|last| *last == r#ref);
        }
        if !self.is_control_flow_dead {
            debug_assert!((r#ref.inner_index() as usize) < self.symbols.len());
            self.symbols[r#ref.inner_index() as usize].use_count_estimate = self.symbols
                [r#ref.inner_index() as usize]
                .use_count_estimate
                .saturating_sub(1);
            if let Some(use_) = self.existing_part_use(r#ref) {
                use_.subtract(1);
                if use_.count_estimate() == 0 {
                    self.forget_part_use(r#ref);
                }
            }
        } else if self.is_in_dead_clause {
            self.count_commonjs_use_in_dead_clause(r#ref, -1);
        }

        // Don't roll back the "tsUseCounts" increment. This must be counted even if
        // the value is ignored because that's what the TypeScript compiler does.
    }

    pub(crate) fn ignore_usage_of_identifier_in_dot_chain(&mut self, expr: Expr) {
        let mut current = expr;
        loop {
            match &current.data {
                js_ast::ExprData::EIdentifier(id) => {
                    self.ignore_usage(id.ref_);
                }
                js_ast::ExprData::EDot(dot) => {
                    current = dot.target;
                    continue;
                }
                js_ast::ExprData::EIndex(index) => {
                    if index.index.is_string() {
                        current = index.target;
                        continue;
                    }
                }
                _ => return,
            }
            return;
        }
    }

    pub(crate) fn is_export_to_eliminate(&self, r#ref: Ref) -> bool {
        self.export_replacement(self.load_name_from_ref(r#ref))
            .is_some()
    }

    pub(crate) fn inject_replacement_export(
        &mut self,
        stmts: &mut crate::parser::StmtList<'a>,
        name_ref: Ref,
        loc: bun_ast::Loc,
        replacement: &crate::parser::Runtime::ReplaceableExport,
    ) -> bool {
        match replacement {
            crate::parser::Runtime::ReplaceableExport::Delete => false,
            crate::parser::Runtime::ReplaceableExport::Replace(value) => {
                let count = stmts.len();
                let decls = js_ast::g::DeclList::from_slice(&[G::Decl {
                    binding: self.b(B::Identifier { r#ref: name_ref }, loc),
                    value: Some(*value),
                }]);
                let mut local = self.s(
                    S::Local {
                        is_export: true,
                        decls,
                        ..Default::default()
                    },
                    loc,
                );
                self.visit_and_append_stmt(stmts, &mut local);
                count != stmts.len()
            }
            crate::parser::Runtime::ReplaceableExport::Inject { value, .. }
                if replacement.injects_default() =>
            {
                self.inject_default_export(stmts, *value, loc)
            }
            crate::parser::Runtime::ReplaceableExport::Inject { name, value } => {
                let count = stmts.len();
                // `ReplaceableExport::Inject` boxes the name, so copy into the bump
                // arena to satisfy `declare_symbol`'s `&'a [u8]`.
                let name: &'a [u8] = self.arena.alloc_slice_copy(name);
                let inject_ref = self.declare_symbol(js_ast::symbol::Kind::Other, loc, name);
                let decls = js_ast::g::DeclList::from_slice(&[G::Decl {
                    binding: self.b(B::Identifier { r#ref: inject_ref }, loc),
                    value: Some(*value),
                }]);
                let mut local = self.s(
                    S::Local {
                        is_export: true,
                        decls,
                        ..Default::default()
                    },
                    loc,
                );
                self.visit_and_append_stmt(stmts, &mut local);
                count != stmts.len()
            }
        }
    }

    pub(crate) fn inject_default_export(
        &mut self,
        stmts: &mut crate::parser::StmtList<'a>,
        value: Expr,
        loc: bun_ast::Loc,
    ) -> bool {
        let count = stmts.len();
        let mut export_default = self.s(
            S::ExportDefault {
                default_name: js_ast::LocRef::default(),
                value: js_ast::StmtOrExpr::Expr(value),
            },
            loc,
        );
        // Hide `replace_exports` from the visitor so it doesn't replace the export generated here.
        let replace_exports = self.options.replace_exports.take();
        // The export that this one replaces is visited as dead code.
        let was_dead = core::mem::replace(&mut self.is_control_flow_dead, false);
        self.visit_and_append_stmt(stmts, &mut export_default);
        self.is_control_flow_dead = was_dead;
        self.options.replace_exports = replace_exports;
        count != stmts.len()
    }

    pub(crate) fn replace_decl_and_possibly_remove(
        &mut self,
        decl: &mut G::Decl,
        replacement: &crate::parser::Runtime::ReplaceableExport,
    ) -> bool {
        use crate::parser::Runtime::ReplaceableExport;
        match replacement {
            ReplaceableExport::Delete => false,
            // `s_local` injects `export default` because `default` can't be a binding name.
            ReplaceableExport::Inject { .. } if replacement.injects_default() => false,
            ReplaceableExport::Replace(value) => {
                let mut v = *value;
                self.visit_expr(&mut v);
                decl.value = Some(v);
                true
            }
            ReplaceableExport::Inject { name, value } => {
                let bind_loc = decl.binding.loc;
                let val_loc = decl.value.map(|v| v.loc).unwrap_or(bind_loc);
                // declare_symbol stores the name in the symbol table for the parser lifetime;
                // arena-copy the boxed `name` so it lives for `'a`.
                let name: &'a [u8] = self.arena.alloc_slice_copy(name);
                let r#ref = self.declare_symbol(js_ast::symbol::Kind::Other, bind_loc, name);
                // Preserve pre-refactor evaluation order: original by-value form built the
                // G::Decl struct literal field-order (binding via self.b() first, then
                // visit_expr for value). P::b is a pure arena alloc so the order is not
                // observable today, but keep it mechanical so the &mut refactor stays a
                // semantics-neutral rewrite.
                let binding = self.b(B::Identifier { r#ref }, bind_loc);
                let mut v = Expr {
                    data: value.data,
                    loc: val_loc,
                };
                self.visit_expr(&mut v);
                *decl = G::Decl {
                    binding,
                    value: Some(v),
                };
                true
            }
        }
    }

    #[cold]
    #[inline(never)]
    pub(crate) fn mark_exported_decls_inside_namespace(&mut self, ns_ref: Ref, decls: &[G::Decl]) {
        for decl in decls {
            self.mark_exported_binding_inside_namespace(ns_ref, decl.binding);
        }
    }

    #[cold]
    #[inline(never)]
    fn mark_exported_binding_inside_namespace(&mut self, r#ref: Ref, binding: BindingNodeIndex) {
        match binding.data {
            js_ast::b::B::BMissing(_) => {}
            js_ast::b::B::BIdentifier(ident) => {
                self.is_exported_inside_namespace.insert(ident.r#ref, r#ref);
            }
            js_ast::b::B::BArray(array) => {
                for item in array.items.slice() {
                    self.mark_exported_binding_inside_namespace(r#ref, item.binding);
                }
            }
            js_ast::b::B::BObject(obj) => {
                for item in obj.properties.slice() {
                    self.mark_exported_binding_inside_namespace(r#ref, item.value);
                }
            }
        }
    }

    // Large TS namespace/enum lowering body — cold for already-transpiled JS.
    #[cold]
    #[inline(never)]
    pub(crate) fn generate_closure_for_type_script_namespace_or_enum(
        &mut self,
        stmts: &mut ListManaged<'a, Stmt>,
        stmt_loc: bun_ast::Loc,
        is_export: bool,
        name_loc: bun_ast::Loc,
        original_name_ref: Ref,
        arg_ref: Ref,
        stmts_inside_closure: &'a mut [Stmt],
        all_values_are_pure: bool,
    ) {
        // Follow the link chain in case symbols were merged
        let name_ref = js_ast::symbol::follow_symbols(&self.symbols, original_name_ref);
        let symbol_kind = self.symbols[name_ref.inner_index() as usize].kind;
        let arena = self.arena;

        // Make sure to only emit a variable once for a given namespace, since there
        // can be multiple namespace blocks for the same namespace
        if (symbol_kind == js_ast::symbol::Kind::TsNamespace
            || symbol_kind == js_ast::symbol::Kind::TsEnum)
            && !self.emitted_namespace_vars.contains_key(&name_ref)
        {
            self.emitted_namespace_vars.put_no_clobber(name_ref, ());

            let decls = js_ast::g::DeclList::from_slice(&[G::Decl {
                binding: self.b(B::Identifier { r#ref: name_ref }, name_loc),
                value: None,
            }]);

            if self.is_in_module_scope() {
                // Top-level namespace: "var"
                stmts.push(self.s(
                    S::Local {
                        kind: js_ast::s::Kind::KVar,
                        decls,
                        is_export,
                        ..Default::default()
                    },
                    stmt_loc,
                ));
            } else {
                // Nested namespace: "let"
                stmts.push(self.s(
                    S::Local {
                        kind: js_ast::s::Kind::KLet,
                        decls,
                        ..Default::default()
                    },
                    stmt_loc,
                ));
            }
        }

        let arg_expr: Expr = 'arg_expr: {
            // TODO: unsupportedJSFeatures.has(.logical_assignment)
            // If the "||=" operator is supported, our minified output can be slightly smaller
            if is_export {
                if let Some(namespace) = self.enclosing_namespace_arg_ref {
                    let name = self.symbols[name_ref.inner_index() as usize].original_name;

                    // "name = (enclosing.name ||= {})"
                    self.record_usage(namespace);
                    self.record_usage(name_ref);
                    let left = self.new_expr(
                        E::Dot {
                            target: Expr::init_identifier(namespace, name_loc),
                            name: name.into(),
                            name_loc,
                            ..Default::default()
                        },
                        name_loc,
                    );
                    let right = self.new_expr(E::Object::default(), name_loc);
                    break 'arg_expr Expr::assign(
                        Expr::init_identifier(name_ref, name_loc),
                        self.new_expr(
                            E::Binary {
                                op: js_ast::op::Code::BinLogicalOrAssign,
                                left,
                                right,
                            },
                            name_loc,
                        ),
                    );
                }
            }

            // "name ||= {}"
            self.record_usage(name_ref);
            let right = self.new_expr(E::Object::default(), name_loc);
            self.new_expr(
                E::Binary {
                    op: js_ast::op::Code::BinLogicalOrAssign,
                    left: Expr::init_identifier(name_ref, name_loc),
                    right,
                },
                name_loc,
            )
        };

        let func_args = bun_ast::StoreSlice::new_mut(arena.alloc_slice_copy(&[G::Arg {
            binding: self.b(B::Identifier { r#ref: arg_ref }, name_loc),
            ..Default::default()
        }]));

        let args_list = ExprNodeList::init_one(arg_expr);

        let target = 'target: {
            // "(() => { foo() })()" => "(() => foo())()"
            if self.options.features.minify_syntax && stmts_inside_closure.len() == 1 {
                if let js_ast::StmtData::SExpr(se) = &stmts_inside_closure[0].data {
                    let val = se.value;
                    let l = stmts_inside_closure[0].loc;
                    stmts_inside_closure[0] = self.s(S::Return { value: Some(val) }, l);
                }
            }

            break 'target self.new_expr(
                E::Arrow {
                    args: func_args,
                    body: G::FnBody {
                        loc: stmt_loc,
                        stmts: arena.alloc_slice_copy(stmts_inside_closure).into(),
                    },
                    prefer_expr: true,
                    ..Default::default()
                },
                stmt_loc,
            );
        };

        // Call the closure with the name object
        let call = self.new_expr(
            E::Call {
                target,
                args: args_list,
                // TODO: make these fully tree-shakable. this annotation
                // as-is is incorrect.  This would be done by changing all
                // enum wrappers into `var Enum = ...` instead of two
                // separate statements. This way, the @__PURE__ annotation
                // is attached to the variable binding.
                //
                // can_be_unwrapped_if_unused: all_values_are_pure,
                ..Default::default()
            },
            stmt_loc,
        );

        let closure = self.s(
            S::SExpr {
                value: call,
                does_not_affect_tree_shaking: all_values_are_pure,
            },
            stmt_loc,
        );

        stmts.push(closure);
    }

    // ─── helpers extracted from the gated impl block below ───
    // These are leaf utilities (no parse_*/visit_* deps) that block
    // handle_identifier / jsx_import / record_usage_of_runtime_require.

    #[cold]
    #[inline(never)]
    pub(crate) fn wrap_inlined_enum(&mut self, value: Expr, comment: &'a [u8]) -> Expr {
        debug_assert!(
            value
                .data
                .as_e_string()
                .is_none_or(|str_| str_.next.is_none()),
            "inlined enum strings must be flat, string folding appends to rope chains in place"
        );
        if strings::contains(comment, b"*/") {
            // Don't wrap with a comment
            return value;
        }
        // Wrap with a comment
        let loc = value.loc;
        self.new_expr(
            E::InlinedEnum {
                value,
                comment: comment.into(),
            },
            loc,
        )
    }

    pub(crate) fn runtime_identifier_ref(&mut self, name: &'static [u8]) -> Ref {
        self.has_called_runtime = true;

        if !self.runtime_imports.contains(name) {
            let ref_ = self.declare_generated_symbol(js_ast::symbol::Kind::Other, name);
            self.runtime_imports.put(name, ref_);
            ref_
        } else {
            self.runtime_imports.at(name).unwrap()
        }
    }

    pub(crate) fn runtime_identifier(&mut self, loc: bun_ast::Loc, name: &'static [u8]) -> Expr {
        let ref_ = self.runtime_identifier_ref(name);
        self.record_usage(ref_);
        self.new_expr(E::ImportIdentifier::new(ref_), loc)
    }

    pub(crate) fn call_runtime(
        &mut self,
        loc: bun_ast::Loc,
        name: &'static [u8],
        args: ExprNodeList,
    ) -> Expr {
        let target = self.runtime_identifier(loc, name);
        self.new_expr(
            E::Call {
                target,
                args,
                ..Default::default()
            },
            loc,
        )
    }
}

fn why_es_module(
    source: &bun_ast::Source,
    keyword: bun_ast::Range,
    what: &str,
) -> Box<[bun_ast::Data]> {
    Box::new([bun_ast::range_data(
        Some(source),
        keyword,
        format!("This file is considered to be an ECMAScript module because {what}").into_bytes(),
    )])
}

/// One note: `rule`, and behind it the reason that the code is strict, with its location.
fn why_duplicate_function(rule: &str, reason: Box<[bun_ast::Data]>) -> bun_ast::Data {
    let mut text = rule.as_bytes().to_vec();
    let mut location = None;
    if let Some(note) = reason.into_vec().pop() {
        text.push(b' ');
        text.extend_from_slice(&note.text);
        location = note.location;
    }
    bun_ast::Data {
        text: text.into(),
        location,
    }
}

/// The unscoped npm package of a specifier (`react/x`) or path (`node_modules<sep>react<sep>x.js`).
fn path_package_name<'a>(path: &fs::Path<'a>) -> Option<&'a [u8]> {
    let (name_to_use, separators): (&[u8], &[u8]) =
        match strings::last_index_of(path.text, bun_paths::NODE_MODULES_NEEDLE) {
            Some(node_modules) => (
                &path.text[node_modules + bun_paths::NODE_MODULES_NEEDLE.len()..],
                if cfg!(windows) { b"/\\" } else { b"/" },
            ),
            None => (path.pretty, b"/"),
        };

    let pkgname = {
        let str = name_to_use;
        'brk: {
            if str.is_empty() {
                break 'brk str;
            }
            if str[0] == b'@' {
                if let Some(first_slash) = strings::index_of_any(&str[1..], separators) {
                    let remainder = &str[1 + first_slash + 1..];
                    if let Some(last_slash) = strings::index_of_any(remainder, separators) {
                        break 'brk &str[0..first_slash + 1 + last_slash + 1];
                    }
                }
            }
            if let Some(first_slash) = strings::index_of_any(str, separators) {
                break 'brk &str[0..first_slash];
            }
            str
        }
    };
    if pkgname.is_empty() || !pkgname[0].is_ascii_alphanumeric() {
        return None;
    }
    Some(pkgname)
}

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    /// What `emitDecoratorMetadata` appends to the decorators of a class member.
    #[cold]
    #[inline(never)]
    pub(crate) fn emit_decorator_metadata_for_prop(
        &mut self,
        prop: &G::Property,
        array: &mut BumpVec<'a, Expr>,
        loc: bun_ast::Loc,
    ) {
        use js_ast::g::PropertyKind;

        let Some(function) = prop.value.and_then(|value| value.data.e_function()) else {
            // Models that import each other use `declare`, and reading such a name would throw.
            if prop.kind != PropertyKind::Declare || !self.names_a_binding(prop.ts_metadata) {
                array.push(self.type_metadata(b"design:type", prop.ts_metadata, loc));
            }
            return;
        };
        let (args, return_type) = (function.func.args, function.func.return_ts_metadata);
        match prop.kind {
            PropertyKind::Get => {
                array.push(self.type_metadata(b"design:type", return_type, loc));
                array.push(self.param_types_metadata(&[], loc));
            }
            PropertyKind::Set => {
                array.push(self.param_types_metadata(&args, loc));
                if let Some(arg) = args.first() {
                    array.push(self.type_metadata(b"design:type", arg.ts_metadata, loc));
                }
            }
            _ => {
                array.push(self.type_metadata(b"design:type", prop.ts_metadata, loc));
                array.push(self.param_types_metadata(&args, loc));
                array.push(self.type_metadata(b"design:returntype", return_type, loc));
            }
        }
    }

    /// Says that the use of `ref_` that was just recorded is in a type annotation.
    pub(crate) fn note_metadata_use(&mut self, ref_: Ref) {
        if self.is_import_item.contains(ref_) {
            let count = self.metadata_use_counts.get(&ref_).map_or(1, |it| it + 1);
            self.metadata_use_counts.insert(ref_, count);
        }
    }

    fn names_a_binding(&self, ts_metadata: bun_ast::ts::Metadata) -> bool {
        let root = match ts_metadata {
            bun_ast::ts::Metadata::MIdentifier(ref_) => Some(ref_),
            bun_ast::ts::Metadata::MDot(refs) => refs.first().copied(),
            _ => None,
        };
        root.is_some_and(|ref_| {
            let name = self.load_name_from_ref(ref_);
            let mut namespaces = self.open_scopes().filter_map(|it| it.ts_namespace.as_ref());
            (self.symbol_in_scope(name))
                .is_some_and(|symbol| symbol.kind != js_ast::symbol::Kind::Unbound)
                || namespaces.any(|it| it.exported_members.contains(name))
        })
    }

    /// Unlike `find_symbol`, this has no side effects.
    pub(crate) fn symbol_in_scope(&self, name: &[u8]) -> Option<&Symbol<'a>> {
        let member = (self.open_scopes()).find_map(|scope| scope.members.get(name))?;
        self.symbols.get(member.ref_.inner_index() as usize)
    }

    pub(crate) fn param_types_metadata(&mut self, args: &[G::Arg], loc: bun_ast::Loc) -> Expr {
        let mut types = E::Array::default();
        for arg in args {
            let value = self.serialize_metadata(arg.ts_metadata);
            types.items.push(value);
        }
        let types = self.new_expr(types, bun_ast::Loc::EMPTY);
        self.call_metadata(b"design:paramtypes", types, loc)
    }

    fn type_metadata(
        &mut self,
        key: &'static [u8],
        ts_metadata: bun_ast::ts::Metadata,
        loc: bun_ast::Loc,
    ) -> Expr {
        let value = self.serialize_metadata(ts_metadata);
        self.call_metadata(key, value, loc)
    }

    fn call_metadata(&mut self, key: &'static [u8], value: Expr, loc: bun_ast::Loc) -> Expr {
        let key = self.new_expr(E::EString::from_static(key), bun_ast::Loc::EMPTY);
        let args = ExprNodeList::from_arena_slice(&[key, value]);
        self.call_runtime(loc, b"__legacyMetadataTS", args)
    }

    fn serialize_metadata(&mut self, ts_metadata: bun_ast::ts::Metadata) -> Expr {
        use bun_ast::ts::Metadata as M;
        // Local: `find_symbol` for a builtin name as an E::Identifier expr.
        macro_rules! ident {
            ($name:expr) => {{
                let r = self.find_symbol(bun_ast::Loc::EMPTY, $name).r#ref;
                self.new_expr(E::Identifier::init(r), bun_ast::Loc::EMPTY)
            }};
        }
        match ts_metadata {
            M::MNone | M::MAny | M::MUnknown | M::MObject => ident!(b"Object"),
            M::MNever | M::MUndefined | M::MNull | M::MVoid => {
                self.new_expr(E::Undefined {}, bun_ast::Loc::EMPTY)
            }
            M::MString => ident!(b"String"),
            M::MNumber => ident!(b"Number"),
            M::MFunction => ident!(b"Function"),
            M::MBoolean => ident!(b"Boolean"),
            M::MArray => ident!(b"Array"),
            M::MBigint => {
                let e = ident!(b"BigInt");
                self.maybe_defined_helper(e)
            }
            M::MSymbol => {
                let e = ident!(b"Symbol");
                self.maybe_defined_helper(e)
            }
            M::MPromise => ident!(b"Promise"),
            M::MIdentifier(ref_) => {
                self.record_usage(ref_);
                self.note_metadata_use(ref_);
                let e = if self.is_import_item.contains(ref_) {
                    self.note_import_use(ref_, UsedAs::Value);
                    self.new_expr(
                        E::ImportIdentifier {
                            ref_,
                            ..Default::default()
                        },
                        bun_ast::Loc::EMPTY,
                    )
                } else {
                    self.new_expr(E::Identifier::init(ref_), bun_ast::Loc::EMPTY)
                };
                self.maybe_defined_helper(e)
            }
            M::MDot(refs) => {
                debug_assert!(refs.len() >= 2);
                // (refs.deinit(p.arena) — arena-backed; nothing to free in Rust)

                macro_rules! ref_name {
                    ($r:expr) => {
                        E::Str::new(self.load_name_from_ref($r))
                    };
                }

                let mut dots = self.new_expr(
                    E::Dot {
                        name: ref_name!(refs[refs.len() - 1]),
                        name_loc: bun_ast::Loc::EMPTY,
                        target: Expr::default(), // patched below
                        ..Default::default()
                    },
                    bun_ast::Loc::EMPTY,
                );

                // `StoreRef<Expr>` (safe `Deref`/`DerefMut`) tracks the arena slot
                // being patched, so the chain walk stays in safe code per hop.
                let mut current_expr = js_ast::StoreRef::from_bump(
                    &mut dots
                        .data
                        .e_dot_mut()
                        .expect("infallible: variant checked")
                        .target,
                );
                let mut i: usize = refs.len() - 2;
                while i > 0 {
                    *current_expr = self.new_expr(
                        E::Dot {
                            name: ref_name!(refs[i]),
                            name_loc: bun_ast::Loc::EMPTY,
                            target: Expr::default(),
                            ..Default::default()
                        },
                        bun_ast::Loc::EMPTY,
                    );
                    let next = js_ast::StoreRef::from_bump(
                        &mut current_expr
                            .data
                            .e_dot_mut()
                            .expect("infallible: variant checked")
                            .target,
                    );
                    current_expr = next;
                    i -= 1;
                }

                if self.is_import_item.contains(refs[0]) {
                    self.record_usage(refs[0]);
                    self.note_metadata_use(refs[0]);
                    *current_expr = self.new_expr(
                        E::ImportIdentifier {
                            ref_: refs[0],
                            ..Default::default()
                        },
                        bun_ast::Loc::EMPTY,
                    );
                } else {
                    *current_expr =
                        self.new_expr(E::Identifier::init(refs[0]), bun_ast::Loc::EMPTY);
                }

                let dot_identifier = *current_expr;
                let mut current_dot = dots;

                let right0 = self.check_if_defined_helper(current_dot);
                let mut maybe_defined_dots = self.new_expr(
                    E::Binary {
                        op: js_ast::OpCode::BinLogicalOr,
                        right: right0,
                        left: Expr::default(), // patched below
                    },
                    bun_ast::Loc::EMPTY,
                );

                if i < refs.len() - 2 {
                    current_dot = current_dot
                        .data
                        .e_dot()
                        .expect("infallible: variant checked")
                        .target;
                }
                current_expr = js_ast::StoreRef::from_bump(
                    &mut maybe_defined_dots
                        .data
                        .e_binary_mut()
                        .expect("infallible: variant checked")
                        .left,
                );

                while i < refs.len() - 2 {
                    let right_n = self.check_if_defined_helper(current_dot);
                    *current_expr = self.new_expr(
                        E::Binary {
                            op: js_ast::OpCode::BinLogicalOr,
                            right: right_n,
                            left: Expr::default(),
                        },
                        bun_ast::Loc::EMPTY,
                    );
                    let next = js_ast::StoreRef::from_bump(
                        &mut current_expr
                            .data
                            .e_binary_mut()
                            .expect("infallible: variant checked")
                            .left,
                    );
                    current_expr = next;
                    i += 1;
                    if i < refs.len() - 2 {
                        current_dot = current_dot
                            .data
                            .e_dot()
                            .expect("infallible: variant checked")
                            .target;
                    }
                }

                *current_expr = self.check_if_defined_helper(dot_identifier);

                let yes = ident!(b"Object");
                self.new_expr(
                    E::If {
                        yes,
                        no: dots,
                        test: maybe_defined_dots,
                    },
                    bun_ast::Loc::EMPTY,
                )
            }
        }
    }

    #[cold]
    #[inline(never)]
    pub(crate) fn wrap_identifier_namespace(&mut self, loc: bun_ast::Loc, r#ref: Ref) -> Expr {
        let enclosing_ref = self
            .enclosing_namespace_arg_ref
            .expect("infallible: in namespace");
        self.record_usage(enclosing_ref);

        let name = self.symbols[r#ref.inner_index() as usize].original_name;

        self.new_expr(
            E::Dot {
                target: Expr::init_identifier(enclosing_ref, loc),
                name: name.into(),
                name_loc: loc,
                ..Default::default()
            },
            loc,
        )
    }

    pub(crate) fn wrap_identifier_hoisting(&mut self, loc: bun_ast::Loc, r#ref: Ref) -> Expr {
        self.relocated_top_level_vars
            .push(LocRef { loc, ref_: r#ref });
        self.record_usage(r#ref);
        Expr::init_identifier(r#ref, loc)
    }

    // One statement could potentially expand to several statements
    pub(crate) fn stmts_to_single_stmt(
        &mut self,
        loc: bun_ast::Loc,
        stmts: &'a mut [Stmt],
    ) -> Stmt {
        if stmts.is_empty() {
            return Stmt {
                data: js_ast::StmtData::SEmpty(S::Empty {}),
                loc,
            };
        }

        if stmts.len() == 1 && !statement_cares_about_scope(&stmts[0]) {
            // "let" and "const" must be put in a block when in a single-statement context
            return stmts[0];
        }

        self.s(
            S::Block {
                stmts: bun_ast::StoreSlice::new_mut(stmts),
                close_brace_loc: bun_ast::Loc::EMPTY,
            },
            loc,
        )
    }

    pub(crate) fn find_label_symbol(
        &mut self,
        loc: bun_ast::Loc,
        name: &[u8],
    ) -> Option<FoundLabel> {
        for scope in self.open_scopes() {
            if scope.kind_stops_hoisting() {
                break;
            }
            if let Some(label_ref) = scope.label_ref.to_nullable() {
                if scope.kind == js_ast::scope::Kind::Label
                    && strings::eql(
                        name,
                        self.symbols[label_ref.inner_index() as usize].original_name,
                    )
                {
                    let is_loop = scope.label_stmt_is_loop;
                    // Track how many times we've referenced this symbol
                    self.record_usage(label_ref);
                    return Some(FoundLabel {
                        r#ref: label_ref,
                        is_loop,
                    });
                }
            }
        }

        let r = js_lexer::range_of_identifier(self.source, loc);
        self.log().add_range_error_fmt(
            Some(self.source),
            r,
            format_args!(
                "There is no containing label named \"{}\"",
                bstr::BStr::new(name)
            ),
        );

        // Allocate an "unbound" symbol
        let r#ref = self.new_symbol(
            js_ast::symbol::Kind::Unbound,
            self.arena.alloc_slice_copy(name),
        );

        // Track how many times we've referenced this symbol
        self.record_usage(r#ref);

        None
    }

    pub(crate) fn extract_decls_for_binding(
        binding: Binding,
        decls: &mut ListManaged<'a, G::Decl>,
    ) {
        match binding.data {
            js_ast::b::B::BMissing(_) => {}
            js_ast::b::B::BIdentifier(_) => {
                decls.push(G::Decl {
                    binding,
                    value: None,
                });
            }
            js_ast::b::B::BArray(arr) => {
                for item in arr.items().iter() {
                    Self::extract_decls_for_binding(item.binding, decls);
                }
            }
            js_ast::b::B::BObject(obj) => {
                for prop in obj.properties().iter() {
                    Self::extract_decls_for_binding(prop.value, decls);
                }
            }
        }
    }

    #[inline]
    pub(crate) fn module_exports(&mut self, loc: bun_ast::Loc) -> Expr {
        let target = self.new_expr(
            E::Identifier {
                ref_: self.module_ref,
                ..Default::default()
            },
            loc,
        );
        self.new_expr(
            E::Dot {
                name: exports_string_name.into(),
                name_loc: loc,
                target,
                ..Default::default()
            },
            loc,
        )
    }

    pub(crate) fn pop_and_flatten_scope(&mut self) {
        let to_flatten = self.leave_scope().unwrap();
        self.current_scope.children.append(&mut to_flatten.children);
    }

    /// Everything the parse pass mutates, so that a speculative parse of an
    /// expression can be undone with [`Self::restore_parser_snapshot`]. The
    /// lexer-only backtracking in `parse_skip_typescript.rs` only covers
    /// types: an expression also declares symbols, pushes scopes, records
    /// dynamic imports and logs through `P::log()`, which ignores
    /// `lexer.is_log_disabled`. Lists are captured as lengths and truncated
    /// on restore; the attempt's arena allocations just become unreachable.
    /// The legal comments waiting for the next statement are moved out
    /// instead: a block body or `import()` drains them, so a length cannot
    /// restore them.
    pub(crate) fn parser_snapshot(&mut self) -> ParserSnapshot<'a> {
        let comments_to_preserve_before =
            core::mem::take(&mut self.lexer.comments_to_preserve_before);
        let log = self.log_position();
        ParserSnapshot {
            lexer: self.lexer.snapshot(),
            comments_to_preserve_before,
            log,
            allow_in: self.allow_in,
            allow_private_identifiers: self.allow_private_identifiers,
            has_non_local_export_declare_inside_namespace: self
                .has_non_local_export_declare_inside_namespace,
            should_fold_typescript_constant_expressions: self
                .should_fold_typescript_constant_expressions,
            fn_or_arrow_data_parse: self.fn_or_arrow_data_parse.clone(),
            latest_arrow_arg_loc: self.latest_arrow_arg_loc,
            forbid_suffix_after_as_loc: self.forbid_suffix_after_as_loc,
            after_arrow_body_loc: self.after_arrow_body_loc,
            esm_import_keyword: self.esm_import_keyword,
            esm_export_keyword: self.esm_export_keyword,
            enclosing_class_keyword: self.enclosing_class_keyword,
            outer_scopes_len: self.outer_scopes.len(),
            current_scope_children_len: self.current_scope.children.len(),
            symbols_len: self.symbols.len(),
            replaced_functions_len: self.replaced_functions.len(),
            unlabeled_functions_len: self.unlabeled_functions.len(),
            allocated_names_len: self.allocated_names.len(),
            import_records_len: self.import_records.len(),
        }
    }

    pub(crate) fn log_position(&self) -> LogPosition {
        let log = self.log();
        LogPosition {
            msgs_len: log.msgs.len(),
            errors: log.errors.get(),
            warnings: log.warnings.get(),
        }
    }

    /// Drop what was logged since [`Self::log_position`].
    pub(crate) fn restore_log(&self, position: LogPosition) {
        let log = self.log();
        log.msgs.truncate(position.msgs_len);
        log.errors.set(position.errors);
        log.warnings.set(position.warnings);
    }

    /// Undo every parse-pass mutation made since [`Self::parser_snapshot`].
    pub(crate) fn restore_parser_snapshot(&mut self, snapshot: ParserSnapshot<'a>) {
        self.lexer.restore(&snapshot.lexer);
        self.lexer.comments_to_preserve_before = snapshot.comments_to_preserve_before;

        self.restore_log(snapshot.log);

        self.allow_in = snapshot.allow_in;
        self.allow_private_identifiers = snapshot.allow_private_identifiers;
        self.has_non_local_export_declare_inside_namespace =
            snapshot.has_non_local_export_declare_inside_namespace;
        self.should_fold_typescript_constant_expressions =
            snapshot.should_fold_typescript_constant_expressions;
        self.fn_or_arrow_data_parse = snapshot.fn_or_arrow_data_parse;
        self.latest_arrow_arg_loc = snapshot.latest_arrow_arg_loc;
        self.forbid_suffix_after_as_loc = snapshot.forbid_suffix_after_as_loc;
        self.after_arrow_body_loc = snapshot.after_arrow_body_loc;
        self.esm_import_keyword = snapshot.esm_import_keyword;
        self.esm_export_keyword = snapshot.esm_export_keyword;
        self.enclosing_class_keyword = snapshot.enclosing_class_keyword;

        // Every scope pushed since is a descendant of the then-current scope, appended
        // to its `children` (also by `pop_and_flatten_scope`).
        while self.outer_scopes.len() > snapshot.outer_scopes_len {
            self.leave_scope();
        }
        self.current_scope
            .children
            .truncate(snapshot.current_scope_children_len);

        // Enum and namespace symbols also key `ref_to_ts_namespace_member`; a symbol
        // that later reuses the index must not inherit their namespace data.
        if self.symbols.len() > snapshot.symbols_len {
            self.symbols.truncate(snapshot.symbols_len);
            if TYPESCRIPT {
                self.ts_use_counts.truncate(snapshot.symbols_len);
            }
            let stale: Vec<Ref> = self
                .ref_to_ts_namespace_member
                .keys()
                .filter(|ref_| ref_.inner_index() as usize >= snapshot.symbols_len)
                .copied()
                .collect();
            for ref_ in stale {
                self.ref_to_ts_namespace_member.remove(&ref_);
            }
        }
        self.replaced_functions
            .truncate(snapshot.replaced_functions_len);
        self.unlabeled_functions
            .truncate(snapshot.unlabeled_functions_len);
        self.allocated_names.truncate(snapshot.allocated_names_len);
        self.import_records.truncate(snapshot.import_records_len);
    }

    /// When not transpiling we dont use the renamer, so our solution is to generate really
    /// hard to collide with variables, instead of actually making things collision free
    pub(crate) fn generate_temp_ref(&mut self, default_name: Option<&'a [u8]>) -> Ref {
        let r#ref = self.new_temp_symbol(default_name);
        VecExt::append(&mut self.current_scope.generated, r#ref);
        r#ref
    }

    fn new_temp_symbol(&mut self, default_name: Option<&'a [u8]>) -> Ref {
        let name: &'a [u8] = if let Some(n) = default_name.filter(|_| self.will_use_renamer()) {
            n
        } else {
            self.temp_ref_count += 1;
            bun_alloc::arena_format!(in self.arena, "__bun_temp_ref_{:x}$", self.temp_ref_count)
                .into_bump_str()
                .as_bytes()
        };
        self.new_symbol(js_ast::symbol::Kind::Other, name)
    }

    /// `bun run` doesn't rename symbols, so there a generated name gets a per-file counter.
    pub(crate) fn temp_var_name(&mut self, name: &'a [u8]) -> &'a [u8] {
        if self.will_use_renamer() {
            return name;
        }
        self.temp_ref_count += 1;
        bun_alloc::arena_format!(in self.arena, "{}${}", bstr::BStr::new(name), self.temp_ref_count)
            .into_bump_str()
            .as_bytes()
    }

    pub(crate) fn generate_temp_var(&mut self, name: &'a [u8]) -> Ref {
        let name = self.temp_var_name(name);
        let ref_ = self.new_symbol(js_ast::symbol::Kind::Other, name);
        self.declare_temp_var(ref_);
        ref_
    }

    /// Nested scopes are renamed from `Scope::generated`, a file's top level from `Part::declared_symbols`.
    pub(crate) fn declare_temp_var(&mut self, ref_: Ref) {
        let scope = self.open_scopes_mut().find(|s| s.is_var_scope()).unwrap();
        VecExt::append(&mut scope.generated, ref_);
        let is_top_level = scope.loc == loc_module_scope;
        self.declared_symbols
            .append(DeclaredSymbol { ref_, is_top_level })
            .expect("oom");
    }

    /// Called where `await` is written like the keyword. See `await_is_undecided`.
    #[cold]
    pub(crate) fn decide_top_level_await(&mut self) {
        let hash = Scope::get_member_hash(b"await");
        let is_declared = self
            .open_scopes()
            .any(|scope| scope.get_member_with_hash(b"await", hash).is_some());
        if !is_declared {
            let data = &mut self.fn_or_arrow_data_parse;
            data.await_is_undecided = false;
            data.allow_await = crate::AwaitOrYield::AllowExpr;
            data.is_top_level = true;
        }
    }

    /// Returns false for a top-level `await` in dead code, which a bundle leaves out.
    #[cold]
    pub(crate) fn keep_top_level_await(&mut self, loc: bun_ast::Loc) -> bool {
        if self.options.bundle && self.is_control_flow_dead {
            return false;
        }
        self.live_top_level_await_keyword = js_lexer::range_of_identifier(self.source, loc);
        if !self.options.features.top_level_await {
            self.log().add_range_error_fmt(
                Some(self.source),
                self.live_top_level_await_keyword,
                format_args!(
                    "Top-level await is currently not supported with the \"{}\" output format",
                    if self.options.output_format == options::Format::Iife {
                        "iife"
                    } else {
                        "cjs"
                    }
                ),
            );
        }
        true
    }

    pub(crate) fn should_lower_using_declarations(&self, stmts: &[Stmt]) -> bool {
        // TODO: We do not support lowering await, but when we do this needs to point to that var
        let lower_await = false;

        // Check feature flags first, then iterate statements.
        if !self.options.features.lower_using && !lower_await {
            return false;
        }

        for stmt in stmts {
            if let js_ast::StmtData::SLocal(local) = &stmt.data {
                // Need to re-check lower_using for the k_using case in case lower_await is true
                if (local.kind == js_ast::s::Kind::KUsing && self.options.features.lower_using)
                    || local.kind == js_ast::s::Kind::KAwaitUsing
                {
                    return true;
                }
            }
        }

        false
    }

    const IMPORT_META_HOT_ACCEPT_ERR: &'static [u8] =
        b"Dependencies to `import.meta.hot.accept` must be statically analyzable module specifiers matching direct imports.";

    /// The signatures for `import.meta.hot.accept` are:
    /// `accept()`                   - self accept
    /// `accept(Function)`           - self accept
    /// `accept(string, Function)`   - accepting another module
    /// `accept(string[], Function)` - accepting multiple modules
    ///
    /// The strings that can be passed in the first argument must be module
    /// specifiers that were imported. We enforce that they line up exactly
    /// with ones that were imported, so that it can share an import record.
    ///
    /// This function replaces all specifier strings with `e_special.resolved_specifier_string`
    pub(crate) fn handle_import_meta_hot_accept_call(&mut self, call: &mut E::Call) {
        if call.args.len_u32() == 0 {
            return;
        }
        // match `data` by value (it is `Copy`) so the `StoreRef<_>`
        // payloads bind owned + `mut`, letting `to_utf8` mutate the EString in
        // place and `arr.items.slice_mut()` write through `DerefMut` into the
        // underlying arena slots.
        match call.args.at(0).data {
            js_ast::ExprData::EString(mut str_) => {
                let loc = call.args.at(0).loc;
                let Some(d) = self.rewrite_import_meta_hot_accept_string(&mut str_, loc) else {
                    return;
                };
                call.args.mut_(0).data = d;
            }
            js_ast::ExprData::EArray(mut arr) => {
                for item in arr.items.slice_mut() {
                    let js_ast::ExprData::EString(mut s) = item.data else {
                        let _ = self.log().add_error(
                            Some(self.source),
                            item.loc,
                            Self::IMPORT_META_HOT_ACCEPT_ERR,
                        );
                        continue;
                    };
                    let Some(d) = self.rewrite_import_meta_hot_accept_string(&mut s, item.loc)
                    else {
                        return;
                    };
                    item.data = d;
                }
            }
            _ => return,
        }

        call.target.data = js_ast::ExprData::ESpecial(E::Special::HotAcceptVisited);
    }

    fn rewrite_import_meta_hot_accept_string(
        &mut self,
        str_: &mut E::String,
        loc: bun_ast::Loc,
    ) -> Option<js_ast::ExprData> {
        str_.to_utf8(self.arena);
        let specifier = str_.data;

        let import_record_index = 'found: {
            for (i, import_record) in self.import_records.items().iter().enumerate() {
                if strings::eql(&specifier, import_record.path.text) {
                    break 'found i;
                }
            }
            let _ = self
                .log()
                .add_error(Some(self.source), loc, Self::IMPORT_META_HOT_ACCEPT_ERR);
            return None;
        };

        if !self.is_control_flow_dead {
            self.import_records.items_mut()[import_record_index].flags |=
                bun_ast::ImportRecordFlags::IS_HOT_ACCEPTED;
        }

        Some(js_ast::ExprData::ESpecial(
            E::Special::ResolvedSpecifierString(
                u32::try_from(import_record_index).expect("int cast"),
            ),
        ))
    }

    /// Like react-refresh's Babel plugin: a function, or a call such as `memo()` or `forwardRef()` whose first
    /// argument is a function, a component or such a call.
    pub(crate) fn makes_react_component(&self, value: Expr) -> bool {
        let mut value = value;
        let mut is_argument = false;
        loop {
            match value.data {
                js_ast::ExprData::EArrow(_) | js_ast::ExprData::EFunction(_) => return true,
                js_ast::ExprData::EBinary(binary) if binary.op == js_ast::op::Code::BinComma => {
                    value = binary.right;
                }
                js_ast::ExprData::EIdentifier(js_ast::E::Identifier { ref_, .. })
                | js_ast::ExprData::EImportIdentifier(js_ast::E::ImportIdentifier {
                    ref_, ..
                }) if is_argument => {
                    let name = self.symbols[ref_.inner_index() as usize].original_name;
                    return ReactRefresh::is_componentish_name(name);
                }
                js_ast::ExprData::ECall(call)
                    if matches!(
                        call.target.data,
                        js_ast::ExprData::EIdentifier(_)
                            | js_ast::ExprData::EImportIdentifier(_)
                            | js_ast::ExprData::EDot(_)
                    ) =>
                {
                    let Some(first) = call.args.slice().first() else {
                        return false;
                    };
                    value = *first;
                    is_argument = true;
                }
                _ => return false,
            }
        }
    }

    pub(crate) fn handle_react_refresh_register(
        &mut self,
        stmts: &mut ListManaged<'a, Stmt>,
        original_name: &'a [u8],
        r#ref: Ref,
        export_kind: ReactRefreshExportKind,
    ) {
        debug_assert!(self.options.features.react_fast_refresh);
        debug_assert!(self.is_in_module_scope());

        if ReactRefresh::is_componentish_name(original_name) {
            self.emit_react_refresh_register(stmts, original_name, r#ref, export_kind);
        }
    }

    pub(crate) fn emit_react_refresh_register(
        &mut self,
        stmts: &mut ListManaged<'a, Stmt>,
        original_name: &'a [u8],
        r#ref: Ref,
        export_kind: ReactRefreshExportKind,
    ) {
        debug_assert!(self.options.features.react_fast_refresh);
        debug_assert!(self.is_in_module_scope());

        // $RefreshReg$(component, "file.ts:Original Name")
        let loc = bun_ast::Loc::EMPTY;
        let label: &'a [u8] = self.arena.alloc_slice_copy(&strings::concat(&[
            self.source.path.pretty,
            b":",
            match export_kind {
                ReactRefreshExportKind::Named => original_name,
                ReactRefreshExportKind::Default => b"default",
            },
        ]));
        let label_expr = self.new_expr(E::String::init(label), loc);
        let call = self.new_expr(
            E::Call {
                target: Expr::init_identifier(self.react_refresh.register_ref, loc),
                args: ExprNodeList::from_slice(&[Expr::init_identifier(r#ref, loc), label_expr]),
                ..Default::default()
            },
            loc,
        );
        stmts.push(self.s(
            S::SExpr {
                value: call,
                ..Default::default()
            },
            loc,
        ));

        self.record_usage(r#ref);
        self.react_refresh.register_used = true;
    }

    pub(crate) fn wrap_value_for_server_component_reference(
        &mut self,
        val: Expr,
        original_name: &'a [u8],
    ) -> Expr {
        debug_assert!(self.options.features.server_components.wraps_exports());
        debug_assert!(self.is_in_module_scope());

        if self.options.features.server_components
            == options::ServerComponents::WrapExportsForServerReference
        {
            bun_core::todo_panic!("registerServerReference");
        }

        // Dev server only (`ParseTask` rejects production), where the source path is the module id.
        let module_path = self.new_expr(
            E::String::init(self.source.path.pretty),
            bun_ast::Loc::EMPTY,
        );

        // registerClientReference(
        //   Comp,
        //   "src/filepath.tsx",
        //   "Comp"
        // );
        let name_expr = self.new_expr(E::String::init(original_name), bun_ast::Loc::EMPTY);
        self.new_expr(
            E::Call {
                target: Expr::init_identifier(self.server_components_wrap_ref, bun_ast::Loc::EMPTY),
                args: ExprNodeList::from_slice(&[val, module_path, name_expr]),
                ..Default::default()
            },
            bun_ast::Loc::EMPTY,
        )
    }

    pub(crate) fn handle_react_refresh_hook_call(
        &mut self,
        hook_call: js_ast::StoreRef<E::Call>,
        original_name: &[u8],
    ) {
        debug_assert!(self.options.features.react_fast_refresh);
        debug_assert!(ReactRefresh::is_hook_name(original_name));
        let mut ctx = match self.react_refresh.replace_hook_calls(HookCalls::Ignored) {
            HookCalls::Ignored => return,
            HookCalls::NoneSeen => Box::new(self.new_hook_context()),
            HookCalls::Seen(ctx) => ctx,
        };

        ctx.hasher.update(original_name);

        if let Some(built_in_hook) = crate::BuiltInHook::from_bytes(original_name) {
            'hash_arg: {
                let arg_index: usize = match built_in_hook {
                    // useState first argument is initial state.
                    crate::BuiltInHook::useState => 0,
                    // useReducer second argument is initial state.
                    crate::BuiltInHook::useReducer => 1,
                    _ => break 'hash_arg,
                };
                if (hook_call.args.len_u32() as usize) <= arg_index {
                    break 'hash_arg;
                }
                let arg = hook_call.args.slice()[arg_index];
                arg.data.write_to_hasher(&mut ctx.hasher, &self.symbols);
            }
        } else {
            match &hook_call.target.data {
                js_ast::ExprData::EIdentifier(id) => {
                    let gop = ctx.user_hooks.get_or_put(id.ref_);
                    if !gop.found_existing {
                        *gop.value_ptr = Expr {
                            data: js_ast::ExprData::EIdentifier(*id),
                            loc: bun_ast::Loc::EMPTY,
                        };
                    }
                }
                js_ast::ExprData::EImportIdentifier(id) => {
                    let gop = ctx.user_hooks.get_or_put(id.ref_);
                    if !gop.found_existing {
                        *gop.value_ptr = Expr {
                            data: js_ast::ExprData::EImportIdentifier(*id),
                            loc: bun_ast::Loc::EMPTY,
                        };
                    }
                }
                js_ast::ExprData::ECommonjsExportIdentifier(id) => {
                    let gop = ctx.user_hooks.get_or_put(id.ref_);
                    if !gop.found_existing {
                        *gop.value_ptr = Expr {
                            data: js_ast::ExprData::ECommonjsExportIdentifier(*id),
                            loc: bun_ast::Loc::EMPTY,
                        };
                    }
                }
                _ => {}
            }
        }

        ctx.hasher.update(b"\x00");

        self.react_refresh.hook_calls = HookCalls::Seen(ctx);
        self.react_refresh.last_hook_seen = Some(hook_call);
    }

    fn new_hook_context(&mut self) -> crate::HookContext {
        self.react_refresh.signature_used = true;

        // `var _s = $RefreshSig$()` goes in the statement list around this function, so the name lives where a `var` there hoists to.
        let signature_cb = self.new_temp_symbol(Some(b"_s"));
        let scope = self
            .open_scopes_mut()
            .skip_while(|scope| scope.kind != js_ast::scope::Kind::FunctionBody)
            // Out of this function: its body, then its arguments.
            .skip(2)
            .find(|scope| scope.is_var_scope());
        let scope = match scope {
            Some(scope) => scope,
            None => self.module_scope_mut(),
        };
        VecExt::append(&mut scope.generated, signature_cb);

        // The file's top level is renamed from `Part::declared_symbols`.
        self.declared_symbols
            .append(DeclaredSymbol {
                is_top_level: true,
                ref_: signature_cb,
            })
            .expect("oom");

        crate::HookContext {
            hasher: Wyhash::init(0),
            signature_cb,
            user_hooks: Default::default(),
        }
    }

    pub(crate) fn handle_react_refresh_post_visit_function_body(
        &mut self,
        stmts: &mut ListManaged<'a, Stmt>,
        signature_cb: Ref,
    ) {
        debug_assert!(self.options.features.react_fast_refresh);

        // We need to prepend `_s();` as a statement, after the directive prologue.
        let at = crate::visit::leading_directive_count(stmts.as_slice());
        if stmts.len() == stmts.capacity() {
            // If the ArrayList does not have enough capacity, it is
            // re-allocated entirely to fit. Only one slot of new capacity
            // is used since we know this statement list is not going to be
            // appended to afterwards; This function is a post-visit handler.
            let mut new_stmts = BumpVec::with_capacity_in(stmts.len() + 1, self.arena);
            new_stmts.extend_from_slice(&stmts[..at]);
            new_stmts.push(Stmt::empty()); // placeholder, overwritten below
            new_stmts.extend_from_slice(&stmts[at..]);
            *stmts = new_stmts;
        } else {
            // The array has enough capacity, so there is no possibility of
            // allocation failure. We just move all of the statements over
            // by one, and increase the length using `addOneAssumeCapacity`
            stmts.push(Stmt::empty());
            let len = stmts.len();
            stmts.copy_within(at..len - 1, at + 1);
        }

        let loc = bun_ast::Loc::EMPTY;
        let value = self.new_expr(
            E::Call {
                target: Expr::init_identifier(signature_cb, loc),
                ..Default::default()
            },
            loc,
        );
        let prepended_stmt = self.s(
            S::SExpr {
                value,
                ..Default::default()
            },
            loc,
        );
        stmts[at] = prepended_stmt;
    }

    pub(crate) fn get_react_refresh_hook_signal_decl(&mut self, signal_cb_ref: Ref) -> Stmt {
        let loc = bun_ast::Loc::EMPTY;
        self.react_refresh.latest_signature_ref = signal_cb_ref;
        // var s_ = $RefreshSig$();
        let binding = self.b(
            B::Identifier {
                r#ref: signal_cb_ref,
            },
            loc,
        );
        let value = Some(self.new_expr(
            E::Call {
                target: Expr::init_identifier(self.react_refresh.create_signature_ref, loc),
                ..Default::default()
            },
            loc,
        ));
        self.s(
            S::Local {
                decls: G::DeclList::init_one(G::Decl { binding, value }),
                ..Default::default()
            },
            loc,
        )
    }

    pub(crate) fn get_react_refresh_hook_signal_init(
        &mut self,
        ctx: &crate::HookContext,
        function_with_hook_calls: Expr,
    ) -> Expr {
        let loc = bun_ast::Loc::EMPTY;

        let final_ = ctx.hasher.final_();
        let hash_data =
            self.arena
                .alloc_slice_fill_default::<u8>(bun_base64::encode_len_from_size(
                    core::mem::size_of_val(&final_),
                ));
        let _written = bun_base64::encode(hash_data, &final_.to_ne_bytes());
        debug_assert!(_written == hash_data.len());

        let have_custom_hooks = ctx.user_hooks.count() > 0;
        let have_force_arg = have_custom_hooks || self.react_refresh.force_reset;

        let n_args = 2 + usize::from(have_force_arg) + usize::from(have_custom_hooks);
        let mut args = BumpVec::with_capacity_in(n_args, self.arena);

        args.push(function_with_hook_calls);
        args.push(self.new_expr(E::String::init(hash_data), loc));

        if have_force_arg {
            args.push(self.new_expr(
                E::Boolean {
                    value: self.react_refresh.force_reset,
                },
                loc,
            ));
        }

        if have_custom_hooks {
            // () => [useCustom1, useCustom2]
            let array = self.new_expr(
                E::Array {
                    items: ExprNodeList::from_slice(ctx.user_hooks.values()),
                    ..Default::default()
                },
                loc,
            );
            let ret = self.s(S::Return { value: Some(array) }, loc);
            args.push(self.new_expr(
                E::Arrow {
                    body: G::FnBody {
                        stmts: bun_ast::StoreSlice::new_mut(self.arena.alloc_slice_copy(&[ret])),
                        loc,
                    },
                    prefer_expr: true,
                    ..Default::default()
                },
                loc,
            ));
        }

        // _s(func, "<hash>", force, () => [useCustom])
        self.new_expr(
            E::Call {
                target: Expr::init_identifier(ctx.signature_cb, loc),
                args: ExprNodeList::from_slice(args.as_slice()),
                ..Default::default()
            },
            loc,
        )
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// P::to_ast — final assembly P→Ast.
// ═══════════════════════════════════════════════════════════════════════════
impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    pub(crate) fn to_ast(
        &mut self,
        parts: &mut ListManaged<'a, js_ast::Part>,
        exports_kind: js_ast::ExportsKind,
        wrap_mode: WrapMode,
        hashbang: &'a [u8],
        // The module's directive prologue, which `_parse` took off the top-level statements.
        mut directives: &'a [Stmt],
    ) -> Result<Box<js_ast::Ast<'a>>, crate::Error> {
        use crate::lower::lower_esm_exports_hmr::ConvertESMExportsForHmr;
        use crate::scan::scan_imports::ImportScanner;

        let arena = self.arena;
        self.bind_exports_and_module();

        if self.options.features.remove_unused_parts && !self.module_scope().contains_direct_eval {
            crate::scan::scan_unused_parts::remove_unused_parts(&self.symbols, parts);
        }

        let bundling = self.options.bundle;

        if TYPESCRIPT {
            self.scan_for_unused_ts_import_equals(parts);
        }

        // When bundling with HMR, we need every module to be just a
        // single part, as we later wrap each module into a function,
        // which requires a single part. Otherwise, you'll end up with
        // multiple instances of a module, each with different parts of
        // the file. That is also why tree-shaking is disabled.
        if self.options.features.hot_module_reloading {
            debug_assert!(!self.options.tree_shaking);
            debug_assert!(self.options.features.hot_module_reloading);

            // `split_last_mut` keeps the head slice and tail part as
            // disjoint borrows; `finalize()` takes only the head prefix so the
            // two `&mut` regions stay disjoint (Stacked-Borrows-clean).
            let (last_part, head_parts) = parts
                .split_last_mut()
                .expect("hot_module_reloading parse always has at least one part");
            let mut hmr_transform_ctx = ConvertESMExportsForHmr {
                last_part,
                is_in_node_modules: self.source.path.is_node_module(),
                imports_seen: Default::default(),
                export_star_props: Vec::new(),
                export_props: Vec::new(),
                stmts: Vec::new(),
            };
            hmr_transform_ctx.stmts.reserve({
                // get a estimate on how many statements there are going to be
                let mut count: usize = 0;
                for part in head_parts.iter() {
                    count += part.stmts.len();
                }
                count += hmr_transform_ctx.last_part.stmts.len();
                count + 2
            });

            for part in head_parts.iter() {
                let _ = ImportScanner::scan(
                    self,
                    part.stmts.slice_mut(),
                    wrap_mode != WrapMode::None,
                    Some(&mut hmr_transform_ctx),
                )?;
            }
            // Re-run for the last part.
            {
                let last_stmts = hmr_transform_ctx.last_part.stmts;
                let _ = ImportScanner::scan(
                    self,
                    last_stmts.slice_mut(),
                    wrap_mode != WrapMode::None,
                    Some(&mut hmr_transform_ctx),
                )?;
            }

            hmr_transform_ctx.finalize(self, head_parts)?;
        } else {
            // Handle import paths after the whole file has been visited because we need
            // symbol usage counts to be able to remove unused type-only imports in
            // TypeScript code.

            // leave the first part in there for namespace export when bundling
            let begin = usize::from(bundling);
            let mut parts_end = begin;
            let slots = parts.as_mut_slice();
            // Potentially remove some statements, then the parts that have none left
            for idx in begin..slots.len() {
                let (before, rest) = slots.split_at_mut(idx);
                let part = &mut rest[0];
                self.import_records_for_current_part.clear();
                self.declared_symbols.clear_retaining_capacity();

                let result = ImportScanner::scan(
                    self,
                    part.stmts.slice_mut(),
                    wrap_mode != WrapMode::None,
                    None,
                )?;

                part.stmts = bun_ast::StoreSlice::new_mut(result.stmts);
                if part.stmts.is_empty() {
                    continue;
                }

                if self.module_scope().contains_direct_eval && part.declared_symbols.len() > 0 {
                    // The eval'd code may reference any top-level symbol.
                    part.can_be_removed_if_unused = false;
                }
                if part.declared_symbols.len() == 0 {
                    part.declared_symbols = self.declared_symbols.clone().expect("unreachable");
                } else {
                    part.declared_symbols
                        .append_list(&self.declared_symbols)
                        .expect("unreachable");
                }

                if part.import_record_indices.is_empty() {
                    part.import_record_indices =
                        Vec::from_arena_slice(self.import_records_for_current_part.as_slice());
                } else {
                    part.import_record_indices
                        .append_slice(self.import_records_for_current_part.as_slice());
                }

                if let Some(removed) = before.get_mut(parts_end) {
                    core::mem::swap(removed, part);
                }
                parts_end += 1;
            }
            parts.truncate(parts_end);

            // Do a second pass for exported items now that imported items are filled out.
            // This isn't done for HMR because it already deletes all `.s_export_clause`s
            for part in parts.iter() {
                for stmt in part.stmts.iter() {
                    if let js_ast::StmtData::SExportClause(clause) = &stmt.data {
                        for item in clause.items.iter() {
                            if let Some(import) = self.named_imports.get_ptr_mut(&item.name.ref_) {
                                import.is_exported = true;
                            }
                        }
                    }
                }
            }
        }

        self.register_dynamic_import_items();

        // A direct eval at module scope can assign every top-level variable and
        // reach every top-level name. Nested scopes are pinned in `pop_scope`;
        // the module scope never pops. When the bundler wraps this file in a
        // CommonJS closure those names stay private to it, so pin them too. A
        // flat ESM file's top-level names share the chunk's scope with other
        // files', so they stay renameable (as in esbuild) and eval may not see
        // them. Import bindings are left out: the linker merges them into the
        // exporting file's symbol, which would pin that name in every chunk
        // that references it. Without bundling, names are pinned in every file.
        if self.module_scope().contains_direct_eval {
            if bundling {
                let pin = exports_kind == js_ast::ExportsKind::Cjs;
                self.check_names_that_direct_eval_pins(pin);
            }
            for member in self.current_scope.members.values() {
                let kind = self.symbols[member.ref_.inner_index() as usize].kind;
                let is_import = kind == js_ast::symbol::Kind::Import;
                if !is_import && kind != js_ast::symbol::Kind::Unbound {
                    Self::record_assignment(&mut self.symbols, member.ref_);
                }
                let symbol = &mut self.symbols[member.ref_.inner_index() as usize];
                let is_pinned = match bundling {
                    true => exports_kind == js_ast::ExportsKind::Cjs && !is_import,
                    false => !symbol.hides_defined_path(),
                };
                if is_pinned {
                    symbol.set_must_not_be_renamed(true);
                }
            }
        }

        if self.options.features.lists_loads && !self.options.features.remove_cjs_module_wrapper {
            let is_wrapped = wrap_mode == WrapMode::BunCommonjs;
            let depth = match is_wrapped && self.options.features.defers_requires {
                true => self.defer_requires(parts),
                false => 0,
            };
            let comment = self.comment_on_loads(depth + u32::from(is_wrapped));
            parts.push(js_ast::Part {
                stmts: bun_ast::StoreSlice::new_mut(arena.alloc_slice_copy(&[comment])),
                ..Default::default()
            });
        }

        if wrap_mode == WrapMode::BunCommonjs && !self.options.features.remove_cjs_module_wrapper {
            // This transforms the user's code into.
            //
            //   (function (exports, require, module, __filename, __dirname) {
            //      ...
            //   })
            //
            //  which is then called in `evaluateCommonJSModuleOnce`
            let args = arena.alloc_slice_fill_default::<Arg>(5 + usize::from(self.has_import_meta));
            args[0] = Arg {
                binding: self.b(
                    B::Identifier {
                        r#ref: self.exports_ref,
                    },
                    bun_ast::Loc::EMPTY,
                ),
                ..Default::default()
            };
            args[1] = Arg {
                binding: self.b(
                    B::Identifier {
                        r#ref: self.require_ref,
                    },
                    bun_ast::Loc::EMPTY,
                ),
                ..Default::default()
            };
            args[2] = Arg {
                binding: self.b(
                    B::Identifier {
                        r#ref: self.module_ref,
                    },
                    bun_ast::Loc::EMPTY,
                ),
                ..Default::default()
            };
            args[3] = Arg {
                binding: self.b(
                    B::Identifier {
                        r#ref: self.filename_ref,
                    },
                    bun_ast::Loc::EMPTY,
                ),
                ..Default::default()
            };
            args[4] = Arg {
                binding: self.b(
                    B::Identifier {
                        r#ref: self.dirname_ref,
                    },
                    bun_ast::Loc::EMPTY,
                ),
                ..Default::default()
            };
            if self.has_import_meta {
                self.import_meta_ref =
                    self.new_symbol(js_ast::symbol::Kind::Other, b"$Bun_import_meta");
                args[5] = Arg {
                    binding: self.b(
                        B::Identifier {
                            r#ref: self.import_meta_ref,
                        },
                        bun_ast::Loc::EMPTY,
                    ),
                    ..Default::default()
                };
            }

            // The prologue of the file is the prologue of the wrapper function.
            let mut total_stmts_count: usize = directives.len();
            for part in parts.iter() {
                total_stmts_count += part.stmts.len();
            }

            // Stmt is not Default; fill with `Stmt::empty()`.
            let stmts_to_copy = arena.alloc_slice_fill_with(total_stmts_count, |_| Stmt::empty());
            {
                let mut remaining_stmts = &mut stmts_to_copy[..];
                remaining_stmts[..directives.len()].copy_from_slice(directives);
                remaining_stmts = &mut remaining_stmts[directives.len()..];
                directives = &[];

                for part in parts.iter() {
                    let src = part.stmts.slice();
                    remaining_stmts[..src.len()].copy_from_slice(src);
                    remaining_stmts = &mut remaining_stmts[src.len()..];
                }
            }

            let wrapper = self.new_expr(
                E::Function {
                    func: G::Fn {
                        name: None,
                        open_parens_loc: bun_ast::Loc::EMPTY,
                        args: bun_ast::StoreSlice::new_mut(args),
                        body: G::FnBody {
                            loc: bun_ast::Loc::EMPTY,
                            stmts: bun_ast::StoreSlice::new_mut(stmts_to_copy),
                        },
                        flags: Flags::FUNCTION_NONE,
                        ..Default::default()
                    },
                },
                bun_ast::Loc::EMPTY,
            );

            let top_level_stmts = arena.alloc_slice_copy(&[self.s(
                S::SExpr {
                    value: wrapper,
                    ..Default::default()
                },
                bun_ast::Loc::EMPTY,
            )]);

            // BumpVec has no `set_len`-on-grow path; ensure at least one slot then truncate.
            if parts.is_empty() {
                parts.push(js_ast::Part::default());
            }
            parts.truncate(1);
            parts[0].stmts = bun_ast::StoreSlice::new_mut(top_level_stmts);
        }

        // REPL mode transforms
        if self.options.repl_mode {
            // `apply_repl_transforms` is declared in ast::repl_transforms as an
            // `impl P` mixin.
            self.apply_repl_transforms(parts, arena, directives);
            directives = &[];
        }

        let mut top_level_symbols_to_parts = bun_ast::ast_result::TopLevelSymbolToParts::default();

        if self.options.bundle {
            // Each part tracks the other parts it depends on within this file
            // closure captures (top_level, symbols) via the `ctx` arg of
            // `for_each_top_level_symbol`, since the iterator borrows `parts` while the
            // closure mutates `top_level_symbols_to_parts` (disjoint from `self.symbols`).
            struct Ctx<'s> {
                top_level: &'s mut bun_ast::ast_result::TopLevelSymbolToParts,
                symbols: &'s [Symbol<'s>],
                part_index: u32,
            }
            for (part_index, part) in parts.iter_mut().enumerate() {
                let mut ctx = Ctx {
                    top_level: &mut top_level_symbols_to_parts,
                    symbols: self.symbols.as_slice(),
                    part_index: part_index as u32,
                };
                DeclaredSymbol::for_each_top_level_symbol(
                    &part.declared_symbols,
                    &mut ctx,
                    |ctx: &mut Ctx<'_>, input: Ref| {
                        // If this symbol was merged, use the symbol at the end of the
                        // linked list in the map. This is the case for multiple "var"
                        // declarations with the same name, for example.
                        let r#ref = js_ast::symbol::follow_symbols(ctx.symbols, input);

                        ctx.top_level
                            .entry(r#ref)
                            .or_insert_with(bun_alloc::AstAlloc::vec)
                            .push(ctx.part_index);
                    },
                );
            }

            // Pulling in the exports of this module always pulls in the export part
            top_level_symbols_to_parts
                .entry(self.exports_ref)
                .or_insert_with(bun_alloc::AstAlloc::vec)
                .push(js_ast::NAMESPACE_EXPORT_PART_INDEX);
        }

        let force_cjs_to_esm = self.unwrap_all_requires
            || exports_kind == js_ast::ExportsKind::EsmWithDynamicFallbackFromCjs;

        let wrapper_ref: Ref = 'brk: {
            if self.options.features.hot_module_reloading {
                break 'brk self.hmr_api_ref;
            }

            // When code splitting is enabled, always create wrapper_ref to match esbuild behavior.
            // The linker wraps every CommonJS file and may wrap a FORCE_CJS_TO_ESM file, so those need one too.
            // Otherwise, use needsWrapperRef() to optimize away unnecessary wrappers.
            if self.options.bundle
                && (self.options.code_splitting
                    || exports_kind == js_ast::ExportsKind::Cjs
                    || force_cjs_to_esm
                    || self.needs_wrapper_ref(parts.as_slice()))
            {
                use core::fmt::Write as _;
                let mut buf = bun_alloc::ArenaString::new_in(arena);
                let _ = write!(&mut buf, "require_{}", self.source.fmt_identifier());
                break 'brk self
                    .new_symbol(js_ast::symbol::Kind::Other, buf.into_bump_str().as_bytes());
            }

            Ref::NONE
        };

        // ── Precompute fields whose initializers borrow `self` mutably so the
        //    Ast struct literal below has no overlapping borrows ──
        // Assign slots to symbols in nested scopes. This is some precomputation for
        // the symbol renaming pass that will happen later in the linker. It's done
        // now in the parser because we want it to be done in parallel per file and
        // we're already executing code in parallel here
        let mut freq = js_ast::CharFreq::default();
        let nested_scope_slot_counts = if self.options.features.minify_identifiers {
            renamer::assign_nested_scope_slots(self.current_scope, &mut self.symbols, &mut freq)
        } else {
            js_ast::SlotCounts::default()
        };
        let char_freq = self
            .compute_character_frequency(&freq)
            .map(bun_alloc::ast_box);

        let ts_enums = self.compute_ts_enums_map(arena);
        let const_values = self.exported_const_values();
        if self.inlines_after_linking() {
            self.unmark_mutated_functions();
        }

        let scope_uses = self.take_scope_uses();

        // Scope is not `Clone` (Vec/HashMap members), so move it out and leave
        // a default behind. `to_ast` is terminal.
        let module_scope = core::mem::take(self.module_scope_mut());

        let uses_module_ref =
            self.symbols[self.module_ref.inner_index() as usize].use_count_estimate > 0;
        let uses_exports_ref =
            self.symbols[self.exports_ref.inner_index() as usize].use_count_estimate > 0;
        let uses_require_ref = if self.options.bundle {
            !self.runtime_imports.__require.is_empty()
                && self.symbols[self.runtime_imports.__require.inner_index() as usize]
                    .use_count_estimate
                    > 0
        } else {
            self.symbols[self.require_ref.inner_index() as usize].use_count_estimate > 0
        };

        // Move the
        // parser's accumulated runtime-helper refs into the Ast so the linker /
        // printer can emit `__require`, `__toESM`, etc. Precompute `require_ref`
        // first since it reads `__require` from the same struct we're taking.
        let require_ref = self
            .runtime_imports
            .__require
            .to_nullable()
            .unwrap_or(self.require_ref);
        let runtime_imports = core::mem::take(&mut self.runtime_imports);

        if !self.commonjs_named_exports_deoptimized {
            self.mark_commonjs_exports_that_ignore_this();
        }
        if self.should_unwrap_common_js_to_esm() {
            self.use_namespace_for_method_calls(parts.as_mut_slice());
        }

        // Re-tag the arena-backed buffer
        // into the `Ast` and leave the parser-side slot empty — a pointer move,
        // no realloc/memcpy. `Ast.{symbols,parts,import_records}` are now
        // `ArenaVec<'a, T>` so the move is type-checked.
        let symbols = core::mem::replace(&mut self.symbols, BumpVec::new_in(arena));
        let parts_list = core::mem::replace(parts, BumpVec::new_in(arena));
        let import_records = self.import_records.move_to_baby_list(arena);

        // PERF: box at the construction site so the ~1 KB `Ast` is written
        // straight into the heap allocation and only the thin `Box` pointer is
        // returned up the `_parse → parse → cache → transpiler` chain (see
        // `js_parser::Result` PERF NOTE).
        Ok(Box::new(js_ast::Ast {
            runtime_imports,
            module_scope,
            exports_ref: self.exports_ref,
            wrapper_ref,
            module_ref: self.module_ref,
            export_star_import_records: bun_alloc::AstAlloc::vec_from_slice(
                self.export_star_import_records.as_slice(),
            ),
            approximate_newline_count: self.lexer.approximate_newline_count,
            exports_kind,
            named_imports: core::mem::take(&mut self.named_imports),
            named_exports: core::mem::take(&mut self.named_exports),
            dynamic_import_aliases: core::mem::take(&mut self.dynamic_import_aliases),
            export_keyword: self.esm_export_keyword,
            top_level_symbols_to_parts,
            char_freq,
            scope_uses,
            directives: bun_ast::StoreSlice::new(directives),
            nested_scope_slot_counts,

            require_ref,

            force_cjs_to_esm,
            commonjs_lifted_to_esm: force_cjs_to_esm && !self.has_es_module_syntax,
            uses_module_ref,
            uses_exports_ref,
            uses_require_ref,
            commonjs_module_exports_assigned_deoptimized: self
                .commonjs_module_exports_assigned_deoptimized,
            top_level_await_keyword: if self.options.bundle {
                self.live_top_level_await_keyword
            } else {
                self.top_level_await_keyword
            },
            commonjs_named_exports: core::mem::take(&mut self.commonjs_named_exports),
            has_commonjs_export_names: self.has_commonjs_export_names,

            hashbang: hashbang.into(),
            trivia: self.take_trivia(),
            export_default_alias_of_import: self.export_default_alias_of_import,
            const_values,
            ts_enums,
            import_meta_ref: self.import_meta_ref,
            depends_on_more_than_source: self.depends_on_more_than_source(),
            has_deferred_requires: self.has_deferred_requires,
            sloppy_only_syntax: bun_alloc::AstAlloc::vec_from_slice(&self.sloppy_only_syntax),

            symbols,
            parts: parts_list,
            import_records,

            // ── Remaining fields spelled out explicitly. Previously
            //    `..Default::default()` constructed a
            //    full temporary `Ast` — including a `Scope::default()` for
            //    `module_scope` and empty `Vec`/map headers for
            //    `parts`/`symbols`/`import_records`/`named_*` — only to drop
            //    every one of those (all are explicitly set above). Spelling
            //    the six actually-defaulted scalars avoids that temporary's
            //    construct/drop entirely. ──
            has_lazy_export: false,
            redirect_import_record_index: None,
            target: js_ast::Target::Browser,
        }))
    }

    #[cold]
    #[inline(never)]
    pub(crate) fn compute_ts_enums_map(&self, _arena: &'a Bump) -> bun_ast::ast_result::TsEnumsMap {
        // When hot module reloading is enabled, we disable enum inlining
        // to avoid making the HMR graph more complicated.
        if self.options.features.hot_module_reloading {
            return Default::default();
        }

        use bun_ast::{InlinedEnumValue, InlinedEnumValueDecoded};
        let mut map = bun_ast::ast_result::TsEnumsMap::default();
        map.ensure_total_capacity(self.top_level_enums.len());
        for r#ref in self.top_level_enums.iter() {
            // Only the newest symbol of a merged `enum E {} enum E {}` is looked up. It has no link.
            if self.symbols[r#ref.inner_index() as usize].has_link() {
                continue;
            }
            let Some(js_ast::ts::Data::Namespace(namespace)) =
                self.ref_to_ts_namespace_member.get(r#ref)
            else {
                // Must be present and a namespace for top-level enums.
                unreachable!("top_level_enums entry missing namespace member data");
            };
            let ns: &js_ast::TSNamespaceMemberMap = namespace;
            let mut inner_map = StringHashMap::<InlinedEnumValue, bun_alloc::AstAlloc>::default();
            inner_map.ensure_total_capacity(ns.count());
            for i in 0..ns.count() {
                let key = &ns.keys()[i];
                let val = &ns.values()[i];
                match val.data {
                    js_ast::ts::Data::EnumNumber(num) => {
                        inner_map.put_assume_capacity(
                            key,
                            InlinedEnumValue::encode(InlinedEnumValueDecoded::Number(num)),
                        );
                    }
                    js_ast::ts::Data::EnumString(str_) => {
                        inner_map.put_assume_capacity(
                            key,
                            InlinedEnumValue::encode(InlinedEnumValueDecoded::String(
                                str_.as_ptr(),
                            )),
                        );
                    }
                    _ => continue,
                }
            }
            map.put_assume_capacity(*r#ref, inner_map);
        }
        map
    }

    /// The bundler will generate wrappers to contain top-level side effects using
    /// the '__esm' helper. Example:
    ///
    /// ```js
    /// var init_foo = __esm(() => {
    ///     someExport = Math.random();
    /// });
    /// ```
    ///
    /// This wrapper can be removed if all of the constructs get moved
    /// outside of the file. Due to paralleization, we can't retroactively
    /// delete the `init_foo` symbol, but instead it must be known far in
    /// advance if the symbol is needed or not.
    ///
    /// The logic in this function must be in sync with the hoisting
    /// logic in `LinkerContext.generateCodeForFileInChunkJS`
    fn needs_wrapper_ref(&self, parts: &[js_ast::Part]) -> bool {
        debug_assert!(self.options.bundle);
        for part in parts {
            // Part.stmts is an arena-owned slice valid for 'a.
            for stmt in part.stmts.iter() {
                match &stmt.data {
                    js_ast::StmtData::SFunction(_) => {}
                    js_ast::StmtData::SClass(class) => {
                        if !class.class.can_be_moved() {
                            return true;
                        }
                    }
                    js_ast::StmtData::SLocal(local) => {
                        // The linker keeps a `using` declaration inside the wrapper.
                        if local.kind.is_using() {
                            return true;
                        }
                        if local.origin.is_commonjs_export()
                            || self.commonjs_named_exports.count() == 0
                        {
                            for decl in local.decls.slice() {
                                if let Some(value) = &decl.value {
                                    // The linker keeps a pattern inside the wrapper.
                                    if !matches!(value.data, js_ast::ExprData::EMissing(_))
                                        && (!value.can_be_moved()
                                            || !matches!(
                                                decl.binding.data,
                                                js_ast::b::B::BIdentifier(_)
                                            ))
                                    {
                                        return true;
                                    }
                                }
                            }
                            continue;
                        }
                        return true;
                    }
                    js_ast::StmtData::SExportDefault(ed) => {
                        if !ed.can_be_moved() {
                            return true;
                        }
                    }
                    js_ast::StmtData::SExportEquals(e) => {
                        if !e.value.can_be_moved() {
                            return true;
                        }
                    }
                    _ => return true,
                }
            }
        }
        false
    }
}

impl<'a, 'log, const TYPESCRIPT: bool> P<'a, 'log, TYPESCRIPT> {
    /// PERF: `P` is over 4 KiB. The literal is the tail expression, with no `Result`, so it is written in the caller's frame.
    pub fn init(
        arena: &'a Bump,
        source: &'a bun_ast::Source<'a>,
        define: &'a Define,
        mut lexer: js_lexer::Lexer<'a, 'log>,
        mut opts: ParserOptions<'a, 'log>,
    ) -> Self {
        // Pre-size the symbols and the module scope's members, so that they
        // rarely grow. Both live as long as the file's AST: what is reserved
        // and never filled stays until the bundle is linked.
        let estimated_symbol_count = source.contents.len() / 64;
        let estimated_top_level_count = source.contents.len() / 512;

        let scope = arena.alloc(Scope::new(
            js_ast::scope::Kind::Entry,
            loc_module_scope,
            js_ast::StrictModeKind::SloppyMode,
        ));
        // In a sparse table each one costs a page fault.
        scope.members.reserve(estimated_top_level_count.min(256));

        // Only enable during bundling, when not bundling CJS
        let commonjs_named_exports_deoptimized = if opts.bundle {
            opts.output_format == options::Format::Cjs
        } else {
            true
        };

        lexer.track_comments = opts.features.minify_identifiers || opts.trivia.collects_anything();
        let track_scope_uses = opts.bundle && !opts.features.minify_identifiers;
        lexer.track_react_suppressions = opts.features.react_compiler.is_enabled();

        if !TYPESCRIPT {
            // This is so it doesn't impact runtime transpiler caching when not in use
            opts.features.emit_decorator_metadata = false;
        }

        let unwrap_all_requires = 'brk: {
            if opts.bundle && opts.output_format != options::Format::Cjs {
                // `bun_paths::fs::Path<'static>` is the
                // crate-local minimal stub (no `pretty`, no `package_name()`),
                // so reuse the free `path_package_name` body via a borrowed
                // `bun_paths::fs::Path` view over the same `text`. `pretty`
                // is irrelevant once `node_modules/` is found in `text`; when
                // it isn't, the result won't match any `unwrap_commonjs_packages`
                // entry anyway. (Goes away if `bun_paths::fs::Path<'static>` is
                // ever unified with the resolver `bun_paths::fs::Path`.)
                let path_view = fs::Path {
                    text: source.path.text,
                    pretty: source.path.text,
                    ..Default::default()
                };
                if let Some(pkg) = path_package_name(&path_view) {
                    if opts.features.should_unwrap_require(pkg) {
                        if pkg == b"react" || pkg == b"react-dom" {
                            let version = opts.package_version;
                            if version.len() > 2
                                && (version[0] == b'0' || (version[0] == b'1' && version[1] < b'8'))
                            {
                                break 'brk false;
                            }
                        }
                        break 'brk true;
                    }
                }
            }
            false
        };

        let mut fn_or_arrow_data_parse = FnOrArrowDataParse::default();
        if opts.features.top_level_await {
            fn_or_arrow_data_parse.allow_await = crate::AwaitOrYield::AllowExpr;
            fn_or_arrow_data_parse.is_top_level = true;
        } else {
            fn_or_arrow_data_parse.await_is_undecided = opts.bundle;
        }

        // JSX transform mode — was the `<J: JsxT>` const-generic parameter,
        // now a runtime field (matches `Parser::parse`'s own `if jsx.parse`
        // dispatch). Computed before the literal so it can still read `opts`.
        let jsx_transform = JSXTransformType::from_parse_flag(opts.jsx.parse);

        Self {
            // This must default to true or else parsing "in" won't work right.
            // It will fail for the case in the "in-keyword.js" file
            allow_in: true,

            derived_constructor: None,
            has_await_binding: false,
            unused_expression_names: HashMap::default(),
            stmt_expr_value: null_expr_data(),
            last_expr_stmt: 0..0,
            last_calls: Vec::new(),
            loop_body: null_stmt_data(),
            define,
            import_records: ImportRecordList::Owned(BumpVec::new_in(arena)), // a scan overwrites it
            named_imports: Default::default(),
            named_exports: Default::default(),
            stack_check: bun_core::StackCheck::init(),
            starts_for_parse_only: None,
            reported_stack_overflow: core::cell::Cell::new(false),
            ts_infer_constraint_backtracks: Vec::new(),
            ts_conditional_arrow_attempts: Vec::new(),
            arena,
            then_catch_chain: ThenCatchChain {
                next_target: null_expr_data(),
                has_multiple_args: false,
                has_catch: false,
            },
            source,
            host: None,
            macro_: MacroState::init(),
            current_scope: scope,
            outer_scopes: BumpVec::new_in(arena),
            needs_jsx_import: false,
            scan_only: false,
            lexer,

            commonjs_named_exports_deoptimized,

            // ─── all remaining fields default ───
            allow_private_identifiers: false,
            has_top_level_return: false,
            did_warn_about_commonjs_in_esm: false,
            has_commonjs_check_in_esm: false,
            latest_return_had_semicolon: false,
            has_import_meta: false,
            has_type_only_import: false,
            es_module_keyword: bun_ast::Range::NONE,
            es_module_kind: js_ast::StrictModeKind::SloppyMode,
            trivia: Default::default(),
            has_es_module_syntax: false,
            top_level_await_keyword: bun_ast::Range::NONE,
            live_top_level_await_keyword: bun_ast::Range::NONE,
            fn_or_arrow_data_parse,
            fn_or_arrow_data_visit: FnOrArrowDataVisit::default(),
            while_loading: Default::default(),
            has_deferred_requires: false,
            fn_only_data_visit: FnOnlyDataVisit::default(),
            allocated_names: BumpVec::new_in(arena),
            latest_arrow_arg_loc: bun_ast::Loc::EMPTY,
            latest_parenthesized_right_loc: bun_ast::Loc::EMPTY,
            forbid_suffix_after_as_loc: bun_ast::Loc::EMPTY,
            symbols: BumpVec::with_capacity_in(estimated_symbol_count, arena),
            ts_use_counts: BumpVec::new_in(arena),
            metadata_use_counts: Default::default(),
            exports_ref: Ref::NONE,
            require_ref: Ref::NONE,
            module_ref: Ref::NONE,
            filename_ref: Ref::NONE,
            dirname_ref: Ref::NONE,
            import_meta_ref: Ref::NONE,
            import_metas: Vec::new(),
            hmr_api_ref: Ref::NONE,
            bundler_feature_flag_ref: Ref::NONE,
            in_branch_condition: false,
            has_classic_runtime_warned: false,
            macro_call_count: 0,
            hoisted_ref_for_sloppy_mode_block_fn: Default::default(),
            replaced_functions: Vec::new(),
            unlabeled_functions: Vec::new(),
            sloppy_only_syntax: Vec::new(),
            has_typescript_commonjs_syntax: false,
            has_with_scope: false,
            has_top_level_function_merged_with_var: false,
            is_file_considered_to_have_esm_exports: false,
            has_called_runtime: false,
            part_uses: Vec::new(),
            part_use_slot: Vec::new(),
            part_generation: 1,
            declared_symbols: Default::default(),
            runtime_imports: RuntimeImports::default(),
            imports_to_convert_from_require: BumpVec::new_in(arena),
            imports_to_convert_from_dynamic_import: BumpVec::new_in(arena),
            dynamic_import_aliases: Default::default(),
            dynamic_import_namespace_locals: Default::default(),
            dynamic_import_escaped_records: Default::default(),
            dynamic_import_needs_object: Default::default(),
            dynamic_import_copied_locals: Default::default(),
            dynamic_import_destructured_locals: Default::default(),
            namespace_tracked_uses: Default::default(),
            unwrap_all_requires,
            commonjs_named_exports: Default::default(),
            commonjs_module_exports_assigned_deoptimized: false,
            module_exports_rewrite_count: 0,
            commonjs_named_exports_needs_conversion: u32::MAX,
            had_commonjs_named_exports_this_visit: false,
            commonjs_replacement_stmts: js_ast::StmtNodeList::EMPTY,
            this_expr_count: 0,
            parse_pass_symbol_uses: None,
            has_commonjs_export_names: false,
            should_fold_typescript_constant_expressions: false,
            emitted_namespace_vars: RefMap::default(),
            is_exported_inside_namespace: Default::default(),
            local_type_names: StringBoolMap::default(),
            enclosing_namespace_arg_ref: None,
            jsx_imports: crate::JSXImportSymbols::default(),
            react_refresh: ReactRefresh::default(),
            react_compiler: None,
            react_compiler_candidate_name: None,
            react_compiler_in_react_hoc: false,
            react_compiler_pending: None,
            react_compiler_result: None,
            react_compiler_may_replace_body: false,
            react_compiler_outlined_from_nested: Vec::new(),
            block_functions_of_repl: Vec::new(),
            functions_kept_in_switch: Vec::new(),
            server_components_wrap_ref: Ref::NONE,
            jest: Jest::default(),
            imported_mock_apis: Default::default(),
            chai_imports: Default::default(),
            did_apply_test_feature: false,
            has_hoisted_mock_stmt: false,
            import_meta_glob_use: Default::default(),
            import_meta_glob_imports: BumpVec::new_in(arena),
            import_meta_glob_eager_calls: BumpVec::new_in(arena),
            import_records_for_current_part: BumpVec::new_in(arena),
            export_star_import_records: BumpVec::new_in(arena),
            import_symbol_property_uses: Default::default(),
            symbol_call_uses: Vec::new(),
            original_branches: Vec::new(),
            reassignments: Default::default(),
            esm_import_keyword: bun_ast::Range::NONE,
            esm_export_keyword: bun_ast::Range::NONE,
            enclosing_class_keyword: bun_ast::Range::NONE,
            import_items_for_namespace: Default::default(),
            is_import_item: Default::default(),
            may_have_const_value: Default::default(),
            export_default_alias_of_import: Ref::NONE,
            classes_may_throw: false,
            is_control_flow_dead: false,
            is_in_dead_clause: false,
            may_be_commonjs_with_imports: false,
            in_deleted_export: false,
            used_by_deleted_exports: Default::default(),
            track_scope_uses,
            visit_scope_count: 0,
            field_init_class_bodies: Vec::new(),
            found_symbols: None,
            scope_uses: Vec::new(),
            span_uses: Vec::new(),
            class_body_ends: Vec::new(),
            scope_contains_direct_eval: Vec::new(),
            is_inside_single_stmt_body: false,
            has_non_local_export_declare_inside_namespace: false,
            await_target: None,
            temp_ref_count: 0,
            decorated_class_names: BumpVec::new_in(arena),
            super_ctor: None,
            relocated_top_level_vars: BumpVec::new_in(arena),
            after_arrow_body_loc: bun_ast::Loc::EMPTY,
            const_values: Default::default(),
            assigned_macro_results: Vec::new(),
            binary_expression_stack: BumpVec::new_in(arena),
            ref_to_ts_namespace_member: Default::default(),
            ts_namespace: RecentlyVisitedTSNamespace {
                expr: null_expr_data(),
                map: None,
            },
            top_level_enums: BumpVec::new_in(arena),
            has_enum_stmts: false,
            will_wrap_module_in_try_catch_for_using: false,
            nearest_stmt_list: None,
            name_to_keep: None,

            jsx_transform,

            // Moved-in last so the field expressions above can still read `opts.*`.
            options: opts,
        }

        // The transposer recursion lives as inherent `P::maybe_transpose_if_*` methods
        // called directly (no stored `*mut P`).
        //
        // For a scan, the caller (Parser) moves the `ScanPassResult`'s containers in afterwards.
    }
}

// ─── LowerUsingDeclarationsContext ───
pub(crate) struct LowerUsingDeclarationsContext {
    pub(crate) first_using_loc: bun_ast::Loc,
    pub(crate) stack_ref: Ref,
    pub(crate) has_await_using: bool,
}

impl LowerUsingDeclarationsContext {
    pub(crate) fn init<'a, const T: bool>(p: &mut P<'a, '_, T>) -> Self {
        Self {
            first_using_loc: bun_ast::Loc::EMPTY,
            stack_ref: p.generate_temp_ref(Some(b"__stack")),
            has_await_using: false,
        }
    }

    pub(crate) fn scan_stmts<'a, const T: bool>(
        &mut self,
        p: &mut P<'a, '_, T>,
        stmts: &mut [Stmt],
    ) {
        for stmt in stmts.iter_mut() {
            // Match the `StoreRef` by value (Copy ptr)
            // so DerefMut writes through to the arena slot.
            let stmt_loc = stmt.loc;
            let js_ast::StmtData::SLocal(mut local) = stmt.data else {
                continue;
            };
            if !local.kind.is_using() {
                continue;
            }

            if self.first_using_loc.is_empty() {
                self.first_using_loc = stmt_loc;
            }
            if local.kind == js_ast::s::Kind::KAwaitUsing {
                self.has_await_using = true;
            }
            let local_kind = local.kind;
            for decl in local.decls.slice_mut() {
                if let Some(decl_value) = &mut decl.value {
                    let value_loc = decl_value.loc;
                    p.record_usage(self.stack_ref);
                    let args = p.arena.alloc_slice_copy(&[
                        p.new_expr(
                            E::Identifier {
                                ref_: self.stack_ref,
                                ..Default::default()
                            },
                            stmt_loc,
                        ),
                        *decl_value,
                        // 1. always pass this param for hopefully better jit performance
                        // 2. pass 1 or 0 to be shorter than `true` or `false`
                        p.new_expr(
                            E::Number::new(if local_kind == js_ast::s::Kind::KAwaitUsing {
                                1.0
                            } else {
                                0.0
                            }),
                            stmt_loc,
                        ),
                    ]);
                    decl.value = Some(p.call_runtime(
                        value_loc,
                        b"__using",
                        ExprNodeList::from_arena_slice(args),
                    ));
                }
            }
            local.kind = js_ast::s::Kind::KConst;
        }
    }

    fn export_item(alias: &[u8], name: LocRef) -> js_ast::ClauseItem {
        js_ast::ClauseItem {
            alias: alias.into(),
            alias_loc: name.loc,
            name,
            ..Default::default()
        }
    }

    fn declare_var<const T: bool>(
        p: &mut P<'_, '_, T>,
        name: LocRef,
        value: Expr,
        loc: bun_ast::Loc,
    ) -> Stmt {
        let decls = G::DeclList::init_one(G::Decl {
            binding: p.b(B::Identifier { r#ref: name.ref_ }, name.loc),
            value: Some(value),
        });
        p.s(
            S::Local {
                decls,
                ..Default::default()
            },
            loc,
        )
    }

    /// With `is_module`, every declaration stays visible outside of the `try`.
    pub(crate) fn finalize<'a, const T: bool>(
        &mut self,
        p: &mut P<'a, '_, T>,
        stmts: &'a mut [Stmt],
        is_module: bool,
    ) -> ListManaged<'a, Stmt> {
        let mut result = BumpVec::new_in(p.arena);
        let mut exports = BumpVec::<js_ast::ClauseItem>::new_in(p.arena);
        let mut end: u32 = 0;
        for i in 0..stmts.len() {
            let mut stmt = stmts[i];
            match stmt.data {
                js_ast::StmtData::SDirective(_)
                | js_ast::StmtData::SImport(_)
                | js_ast::StmtData::SExportFrom(_)
                | js_ast::StmtData::SExportStar(_) => {
                    // These can't go in a try/catch block
                    result.push(stmt);
                    continue;
                }
                js_ast::StmtData::SFunction(_) if is_module => {
                    // Hoist function declarations for cross-file ESM references
                    result.push(stmt);
                    continue;
                }
                js_ast::StmtData::SClass(mut data) if is_module => {
                    if let Some(name) = data.class.class_name {
                        if data.is_export {
                            exports.push(Self::export_item(p.load_name_from_ref(name.ref_), name));
                        }
                        let value = p.new_expr(core::mem::take(&mut data.class), stmt.loc);
                        stmt = Self::declare_var(p, name, value, stmt.loc);
                    }
                }
                js_ast::StmtData::SExportDefault(data) => {
                    let value = match data.value {
                        js_ast::StmtOrExpr::Expr(value) => value,
                        js_ast::StmtOrExpr::Stmt(value) => match value.data {
                            js_ast::StmtData::SExpr(s) => s.value,
                            js_ast::StmtData::SClass(mut s) => {
                                p.new_expr(core::mem::take(&mut s.class), value.loc)
                            }
                            _ => {
                                // Hoist function declarations for cross-file ESM references
                                result.push(stmt);
                                continue;
                            }
                        },
                    };
                    exports.push(Self::export_item(b"default", data.default_name));
                    stmt = Self::declare_var(p, data.default_name, value, stmt.loc);
                }
                js_ast::StmtData::SExportClause(data) => {
                    // Merge export clauses together.
                    exports.extend_from_slice(data.items.slice());
                    continue;
                }
                js_ast::StmtData::SLocal(mut local) if is_module => {
                    local.kind = js_ast::s::Kind::KVar;
                    if core::mem::take(&mut local.is_export) {
                        for decl in local.decls.slice() {
                            decl.binding.for_each_identifier(|name| {
                                let alias = p.load_name_from_ref(name.ref_);
                                exports.push(Self::export_item(alias, name));
                            });
                        }
                    }
                }
                _ => {}
            }

            // The linker only moves top-level declarations out of an `__esm` wrapper.
            if is_module
                && p.options.bundle
                && let js_ast::StmtData::SLocal(local) = stmt.data
            {
                match p.relocate_vars_to_top_level(
                    &local.decls,
                    crate::parser::RelocateVarsMode::Normal,
                ) {
                    Some(assignment) => stmt = assignment,
                    None => continue,
                }
            }

            stmts[end as usize] = stmt;
            end += 1;
        }

        let non_exported_statements = bun_ast::StoreSlice::new_mut(&mut stmts[..end as usize]);

        let caught_ref = p.generate_temp_ref(Some(b"_catch"));
        let err_ref = p.generate_temp_ref(Some(b"_err"));
        let has_err_ref = p.generate_temp_ref(Some(b"_hasErr"));

        for ref_ in [self.stack_ref, caught_ref, err_ref, has_err_ref] {
            p.declare_temp_var(ref_);
        }

        let loc = self.first_using_loc;
        let call_dispose = {
            p.record_usage(self.stack_ref);
            p.record_usage(err_ref);
            p.record_usage(has_err_ref);
            let args = p.arena.alloc_slice_copy(&[
                p.new_expr(
                    E::Identifier {
                        ref_: self.stack_ref,
                        ..Default::default()
                    },
                    loc,
                ),
                p.new_expr(
                    E::Identifier {
                        ref_: err_ref,
                        ..Default::default()
                    },
                    loc,
                ),
                p.new_expr(
                    E::Identifier {
                        ref_: has_err_ref,
                        ..Default::default()
                    },
                    loc,
                ),
            ]);
            p.call_runtime(loc, b"__callDispose", ExprNodeList::from_arena_slice(args))
        };

        let finally_stmts: &'a mut [Stmt] = if self.has_await_using {
            let promise_ref = p.generate_temp_ref(Some(b"_promise"));
            p.declare_temp_var(promise_ref);

            let promise_ref_expr = p.new_expr(
                E::Identifier {
                    ref_: promise_ref,
                    ..Default::default()
                },
                loc,
            );

            let await_expr = p.new_expr(
                E::Await {
                    value: promise_ref_expr,
                },
                loc,
            );
            p.record_usage(promise_ref);

            // var promise = __callDispose(stack, error, hasError);
            let promise_binding = p.b(B::Identifier { r#ref: promise_ref }, loc);
            let stmt0 = p.s(
                S::Local {
                    decls: G::DeclList::init_one(Decl {
                        binding: promise_binding,
                        value: Some(call_dispose),
                    }),
                    ..Default::default()
                },
                loc,
            );

            // The "await" must not happen if an error was thrown before the
            // "await using", so we conditionally await here:
            //
            //   var promise = __callDispose(stack, error, hasError);
            //   promise && await promise;
            //
            let cond_await = p.new_expr(
                E::Binary {
                    op: js_ast::op::Code::BinLogicalAnd,
                    left: promise_ref_expr,
                    right: await_expr,
                },
                loc,
            );
            let stmt1 = p.s(
                S::SExpr {
                    value: cond_await,
                    ..Default::default()
                },
                loc,
            );

            p.arena.alloc_slice_copy(&[stmt0, stmt1])
        } else {
            let call_dispose_loc = call_dispose.loc;
            p.arena.alloc_slice_copy(&[p.s(
                S::SExpr {
                    value: call_dispose,
                    ..Default::default()
                },
                call_dispose_loc,
            )])
        };

        // Wrap everything in a try/catch/finally block
        p.record_usage(caught_ref);
        result.reserve(2 + usize::from(!exports.is_empty()));
        let stack_binding = p.b(
            B::Identifier {
                r#ref: self.stack_ref,
            },
            loc,
        );
        // The flag is a `var`, so it would still be set in the next iteration.
        if p.fn_or_arrow_data_visit.is_inside_loop {
            let name = LocRef {
                loc,
                ref_: has_err_ref,
            };
            let zero = p.new_expr(E::Number::new(0.0), loc);
            result.push(Self::declare_var(p, name, zero, loc));
        }
        let stack_init = p.new_expr(E::Array::default(), loc);
        result.push(p.s(
            S::Local {
                decls: G::DeclList::init_one(Decl {
                    binding: stack_binding,
                    value: Some(stack_init),
                }),
                kind: js_ast::s::Kind::KLet,
                ..Default::default()
            },
            loc,
        ));
        let catch_binding = p.b(B::Identifier { r#ref: caught_ref }, loc);
        let catch_body: js_ast::StmtNodeList = {
            let err_binding = p.b(B::Identifier { r#ref: err_ref }, loc);
            let err_value = p.new_expr(
                E::Identifier {
                    ref_: caught_ref,
                    ..Default::default()
                },
                loc,
            );
            let has_err_binding = p.b(B::Identifier { r#ref: has_err_ref }, loc);
            let has_err_value = p.new_expr(E::Number::new(1.0), loc);
            let mut decls = bun_alloc::AstAlloc::vec();
            VecExt::append(
                &mut decls,
                Decl {
                    binding: err_binding,
                    value: Some(err_value),
                },
            );
            VecExt::append(
                &mut decls,
                Decl {
                    binding: has_err_binding,
                    value: Some(has_err_value),
                },
            );
            let stmt0 = p.s(
                S::Local {
                    decls,
                    ..Default::default()
                },
                loc,
            );
            bun_ast::StoreSlice::new_mut(p.arena.alloc_slice_copy(&[stmt0]))
        };
        result.push(p.s(
            S::Try {
                body: non_exported_statements,
                body_loc: loc,
                catch: Some(js_ast::Catch {
                    binding: Some(catch_binding),
                    body: catch_body,
                    body_loc: loc,
                    loc,
                }),
                finally: Some(js_ast::Finally {
                    loc,
                    stmts: bun_ast::StoreSlice::new_mut(finally_stmts),
                    body_loc: loc,
                }),
            },
            loc,
        ));

        if !exports.is_empty() {
            result.push(p.s(
                S::ExportClause {
                    items: bun_ast::StoreSlice::new_mut(exports.into_bump_slice_mut()),
                    is_single_line: false,
                },
                loc,
            ));
        }

        result
    }
}

// ─── Module-level constructor fns ───
// These are fns rather than statics since `js_ast::ExprData` has interior
// pointers and isn't `const`.
#[inline]
pub(crate) fn null_expr_data() -> js_ast::ExprData {
    js_ast::ExprData::EMissing(E::Missing {})
}
#[inline]
pub(crate) fn null_stmt_data() -> js_ast::StmtData {
    js_ast::StmtData::SEmpty(S::Empty {})
}

/// `require()` of an ES module returns a copy of the namespace with
/// `__esModule` set, and reads `default` off `module.exports`: neither name is
/// the export the linker would bind.
pub(crate) fn is_require_marker(record: &ImportRecord, name: &[u8]) -> bool {
    record.kind == bun_ast::ImportKind::Require && (name == b"default" || name == b"__esModule")
}

/// The property walk of `try_track_dynamic_import_destructure`, which does not
/// depend on the parser's const generics: validate the pattern, record each
/// key into `map`, and hand back the trailing `...rest` binding if any.
fn record_destructured_aliases(
    arena: &Bump,
    map: &mut ImportItemForNamespaceMap,
    properties: &[bun_ast::B::Property],
    keep_all: bool,
) -> Option<Option<(Ref, bun_ast::Loc)>> {
    let mut rest_ref: Option<(Ref, bun_ast::Loc)> = None;
    for (i, prop) in properties.iter().enumerate() {
        if prop.flags.contains(bun_ast::flags::Property::IsSpread) {
            // An exported `...rest` is observed whole by importers of this file.
            if i + 1 != properties.len() || keep_all {
                return None;
            }
            let bun_ast::binding::Data::BIdentifier(id) = prop.value.data else {
                return None;
            };
            rest_ref = Some((id.r#ref, prop.value.loc));
            continue;
        }
        if prop.flags.contains(bun_ast::flags::Property::IsComputed) {
            return None;
        }
        prop.key.data.as_e_string()?;
    }
    for prop in properties {
        if prop.flags.contains(bun_ast::flags::Property::IsSpread) {
            continue;
        }
        let alias: &[u8] = prop
            .key
            .data
            .as_e_string()
            .expect("infallible: checked above")
            .slice(arena);
        // `Ref::NONE` keeps the alias regardless of whether the local is
        // read: a default value makes reading the (possibly absent) export
        // observable, a nested pattern reads through it, and a repeated key
        // (`{x, x: y}`) has two locals.
        let local_ref = match prop.value.data {
            bun_ast::binding::Data::BIdentifier(id)
                if !keep_all && prop.default_value.is_none() && !map.contains(alias) =>
            {
                id.r#ref
            }
            _ => Ref::NONE,
        };
        map.put(
            alias,
            LocRef {
                loc: prop.key.loc,
                ref_: local_ref,
            },
        );
    }
    Some(rest_ref)
}
