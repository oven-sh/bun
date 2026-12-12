//! NOTE on arena slices: this is the AST crate. Nearly every slice-typed
//! struct field points into either the source text or the
//! parser arena and is bulk-freed at end-of-parse. Per PORTING.md, lifetime
//! params are not added to AST structs; arena-owned slices are typed as
//! `StoreSlice<T>` / `StoreStr` here. A future refactor could thread a
//! crate-wide `'bump` and rewrite these to `&'bump [T]` / `&'bump mut [T]`.

#![feature(adt_const_params)]

pub mod error;
pub mod function_identities;
pub use error::Error;
pub use error::Result as CrateResult;

pub enum LinkedSignatures {}

// ─── module layout (see docs/REFACTOR_BUN_AST.md) ───────────────────────────
pub mod parser;
// Re-export parser-helper types at crate root so p.rs can `use crate::{...}`.
pub use parser::*;
pub mod lexer;

pub(crate) mod commonjs_variables;
pub(crate) mod fold;
pub mod lower;
pub mod p;
pub mod parse;
pub mod react_compiler_host;
pub(crate) mod repl_transforms;
pub mod scan;
mod trivia;
pub mod typescript;
pub mod visit;

pub use lower::import_meta_glob::*;
pub use p::P;
pub use parse::parse_entry::{
    CacheLookup, Options as ParserOptions, ParsedForCache, Parser, TranspilerCache,
};

// The part of macros that needs no JSC. The rest is in `bun_js_parser_jsc::Macro`.
#[allow(non_snake_case)]
pub mod Macro {
    use bun_collections::StringArrayHashMap;

    pub const NAMESPACE: &[u8] = b"macro";
    pub const NAMESPACE_WITH_COLON: &[u8] = b"macro:";

    #[inline]
    pub fn is_macro_path(str_: &[u8]) -> bool {
        str_.starts_with(NAMESPACE_WITH_COLON)
    }

    #[derive(Clone, Copy)]
    pub struct MacroContext<'a> {
        /// A `bun_bundler::Transpiler`, which this crate cannot name.
        transpiler: *mut (),
        /// Where the resolver of `transpiler` reports to while it looks for the macro.
        pub resolver_log: &'a bun_ast::Log,
        /// A structured clone, for every call.
        pub last_argument: Option<&'a [u8]>,
    }

    // Defined in `bun_js_parser_jsc::Macro`.
    bun_core::declare_linked! {
        fn __bun_macro_context_call(
            ctx: MacroContext<'_>,
            arena: &bun_alloc::Arena,
            import_record_path: &[u8],
            source_dir: &[u8],
            log: &bun_ast::Log,
            source: &bun_ast::Source,
            import_range: bun_ast::Range,
            caller: bun_ast::Expr,
            function_name: &[u8],
        ) -> Result<bun_ast::Expr, crate::Error>;
    }

    impl<'a> MacroContext<'a> {
        /// # Safety
        /// `transpiler` is a `bun_bundler::Transpiler` that is live for `'a`, and nothing else
        /// uses its resolver, or writes to its options, at the time the parser calls a macro.
        pub unsafe fn new(
            transpiler: *mut (),
            resolver_log: &'a bun_ast::Log,
            last_argument: Option<&'a [u8]>,
        ) -> Self {
            Self {
                transpiler,
                resolver_log,
                last_argument,
            }
        }

        pub fn transpiler(self) -> *mut () {
            self.transpiler
        }

        /// The strings of the result are in `arena`.
        #[inline]
        pub(crate) fn call(
            self,
            arena: &bun_alloc::Arena,
            import_record_path: &[u8],
            source_dir: &[u8],
            log: &bun_ast::Log,
            source: &bun_ast::Source,
            import_range: bun_ast::Range,
            caller: bun_ast::Expr,
            function_name: &[u8],
        ) -> Result<bun_ast::Expr, crate::Error> {
            __bun_macro_context_call(
                self,
                arena,
                import_record_path,
                source_dir,
                log,
                source,
                import_range,
                caller,
                function_name,
            )
        }
    }

    /// Matches `bun_resolver::package_json::MacroMap`.
    pub type MacroRemap = StringArrayHashMap<StringArrayHashMap<Box<[u8]>>>;
}
use bun_ast::{Ast, Ref};

// NOTE: shadows the prelude `Result` for this module — all error-union return
// types in this file are spelled `core::result::Result<T, E>` to disambiguate.
//
// PERF NOTE: `bun_ast::Ast` is ~1 KB (40+ fields incl. Scope, NamedImports,
// NamedExports, CharFreq, several HashMaps). Storing it inline made this enum
// ~1 KB and forced a ~1 KB memmove at every layer of the return chain
// `P::to_ast → _parse → parse → cache::JavaScript::parse → Transpiler::parse_*`.
// Boxing the
// `Ast` variant collapses `Result` to 16 B so only a thin pointer is moved up
// the stack — one mimalloc-arena alloc per parsed module is far cheaper than
// 4+ kilobyte memmoves. The other variants are already tiny.
pub enum Result<'a> {
    AlreadyBundled(AlreadyBundled),
    Cached,
    Ast(Box<Ast<'a>>),
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum AlreadyBundled {
    Bun,
    BunCjs,
    Bytecode,
    BytecodeCjs,
}

/// `impl EqlParser for P` — moved out of `bun_ast::expr` (next to `P`).
impl<'a, const IS_TS: bool> bun_ast::expr::EqlParser for crate::p::P<'a, '_, IS_TS> {
    #[inline]
    fn arena(&self) -> &bun_alloc::Arena {
        self.arena
    }
    #[inline]
    fn module_ref(&self) -> Ref {
        self.module_ref
    }
}

pub mod defines_table;

pub mod defines;
pub use defines::{Define, DefineData};

// ─── from bun_js_printer::renamer ────────────────────────────────────────────
// Only the slot-assignment helpers the parser calls (`P.rs:6658`) live here;
// the full `NumberRenamer`/`MinifyRenamer` machinery stays in `bun_js_printer`
// (it depends on the printer's name-buffer and reserved-names tables).
pub mod renamer {
    use bun_ast::scope::Scope;
    use bun_ast::symbol::{INVALID_NESTED_SCOPE_SLOT, SlotNamespace, Symbol};
    use bun_ast::{CharFreq, SlotCounts};
    use bun_collections::VecExt;
    use bun_sort::SortByNumber;

    fn subtract_name(freq: &mut CharFreq, symbol: &Symbol, count: u32) {
        if symbol.slot_namespace() != SlotNamespace::MustNotBeRenamed {
            freq.scan(symbol.original_name, -count.cast_signed());
        }
    }

    /// Also subtracts the names that will be minified from `freq`, to walk the scopes only once.
    pub(crate) fn assign_nested_scope_slots(
        module_scope: &Scope,
        symbols: &mut [Symbol],
        freq: &mut CharFreq,
    ) -> SlotCounts {
        let mut slot_counts = SlotCounts::default();
        let mut sorted_members: Vec<u32> = Vec::new();

        // Temporarily set the nested scope slots of top-level symbols to valid so
        // they aren't renamed in nested scopes. This prevents us from accidentally
        // assigning nested scope slots to variables declared using "var" in a nested
        // scope that are actually hoisted up to the module scope to become a top-
        // level symbol.
        const VALID_SLOT: u32 = 0;
        for member in module_scope.members.values() {
            let symbol = &mut symbols[member.ref_.inner_index() as usize];
            symbol.nested_scope_slot = VALID_SLOT;
            subtract_name(freq, symbol, symbol.use_count_estimate);
        }
        for ref_ in module_scope.generated.slice() {
            symbols[ref_.inner_index() as usize].nested_scope_slot = VALID_SLOT;
        }

        for child in module_scope.children() {
            slot_counts.union_max(assign_nested_scope_slots_helper(
                &mut sorted_members,
                child,
                symbols,
                freq,
                SlotCounts::default(),
            ));
        }

        // Then set the nested scope slots of top-level symbols back to zero. Top-
        // level symbols are not supposed to have nested scope slots.
        for member in module_scope.members.values() {
            symbols[member.ref_.inner_index() as usize].nested_scope_slot =
                INVALID_NESTED_SCOPE_SLOT;
        }
        for ref_ in module_scope.generated.slice() {
            symbols[ref_.inner_index() as usize].nested_scope_slot = INVALID_NESTED_SCOPE_SLOT;
        }

        slot_counts
    }

    fn assign_nested_scope_slots_helper(
        sorted_members: &mut Vec<u32>,
        scope: &Scope,
        symbols: &mut [Symbol],
        freq: &mut CharFreq,
        slot_to_copy: SlotCounts,
    ) -> SlotCounts {
        let mut slot = slot_to_copy;

        // Sort member map keys for determinism
        {
            sorted_members.clear();
            sorted_members.reserve(scope.members.len());
            for member in scope.members.values() {
                sorted_members.push(member.ref_.inner_index());
            }
            sorted_members.sort_numbers();

            // Assign slots for this scope's symbols. Only do this if the slot is
            // not already assigned. Nested scopes have copies of symbols from parent
            // scopes and we want to use the slot from the parent scope, not child scopes.
            for &inner_index in sorted_members.iter() {
                let symbol = &mut symbols[inner_index as usize];
                subtract_name(freq, symbol, symbol.use_count_estimate);
                let ns = symbol.slot_namespace();
                if ns != SlotNamespace::MustNotBeRenamed && symbol.nested_scope_slot().is_none() {
                    symbol.nested_scope_slot = slot.slots[ns];
                    slot.slots[ns] += 1;
                }
            }
        }

        for ref_ in scope.generated.slice() {
            let symbol = &mut symbols[ref_.inner_index() as usize];
            let ns = symbol.slot_namespace();
            if ns != SlotNamespace::MustNotBeRenamed && symbol.nested_scope_slot().is_none() {
                symbol.nested_scope_slot = slot.slots[ns];
                slot.slots[ns] += 1;
            }
        }

        // Labels are always declared in a nested scope, so we don't need to check.
        if let Some(ref_) = scope.label_ref.to_nullable() {
            let symbol = &mut symbols[ref_.inner_index() as usize];
            subtract_name(freq, symbol, symbol.use_count_estimate + 1);
            let ns = SlotNamespace::Label;
            symbol.nested_scope_slot = slot.slots[ns];
            slot.slots[ns] += 1;
        }

        // Assign slots for the symbols of child scopes
        scope.prefetch_later_scopes();
        let mut slot_counts = slot;
        for child in scope.children() {
            slot_counts.union_max(assign_nested_scope_slots_helper(
                sorted_members,
                child,
                symbols,
                freq,
                slot,
            ));
        }

        slot_counts
    }

    // The remaining renamer types are only consumed by the printer and bundler
    // — they live in `bun_js_printer`.
}

#[cold]
pub fn log_assignment_to_macro_result(
    log: &bun_ast::Log,
    source: &bun_ast::Source,
    loc: bun_ast::Loc,
) {
    let range = lexer::range_of_identifier(source, loc);
    let name = bstr::BStr::new(source.text_for_range(range));
    log.add_range_error_fmt(
        Some(source),
        range,
        format_args!("Cannot assign to \"{name}\" because the result of its macro is inlined"),
    );
}
