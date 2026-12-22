//! Answers type queries on demand. Nothing is computed until it is requested, every result is
//! cached, and a circular query yields "unresolved".
//!
//! [`Program`] is shared by all threads and only ever grows. A [`Checker`] belongs to one thread
//! and owns the stack of queries in progress and all other transient state.

/// Concatenates the pieces.
macro_rules! cat {
    ($($piece:expr),+ $(,)?) => { [$(&$piece[..]),+].concat() };
}

mod alias;
pub mod aot;
mod call;
mod check_order;
mod check_source_file;
pub mod commit;
mod context;
pub(crate) mod creation_order;
mod decl;
mod decorators;
mod enclosing_declaration;
pub mod errors;
mod errors_access;
mod errors_aliases;
mod errors_assign;
mod errors_call;
mod errors_circular;
mod errors_classes;
mod errors_collisions;
mod errors_decl;
mod errors_declaration_emit;
mod errors_duplicates;
mod errors_emit_helpers;
mod errors_enums_names;
mod errors_flow;
mod errors_grammar;
mod errors_grammar_modifiers;
mod errors_heritage;
mod errors_implicit;
mod errors_isolated_declarations;
mod errors_iteration;
pub(crate) mod errors_js;
mod errors_jsx;
mod errors_misc;
mod errors_modules;
mod errors_names_and_exports;
mod errors_operators;
mod errors_order;
mod errors_overloads;
mod errors_signatures;
mod errors_small;
mod errors_statements;
mod errors_type_nodes;
mod errors_unused;
pub mod explain;
mod explain_relation;
mod expr;
mod flow;
mod grammarchecks;
mod infer;
mod instantiate;
pub mod jsdoc;
mod jsx;
mod late_bound;
mod links;
mod mapped;
mod order;
mod print;
pub(crate) mod regexp_scanner;
mod relate;
mod related;
mod related_expected;
pub mod services;
mod shape;
pub mod shared_indexes;
mod shortcuts;
mod signature_links;
mod sink;
pub mod spans;
mod symbol_ids;
#[cfg(feature = "baselines")]
#[path = "../standalone/symbol_writer.rs"]
pub mod symbol_writer;
mod symbols;
mod tag_filter;
pub mod task;
#[cfg(feature = "baselines")]
#[path = "../standalone/type_writer.rs"]
pub mod type_writer;
mod union_property;
mod unions;
#[cfg(feature = "baselines")]
#[path = "../standalone/visit_node.rs"]
mod visit_node;
mod wide_types;

use crate::atom::{Atom, Atoms, known};
use crate::bind::{AssignmentKind, AssignmentTarget, Bound, ModuleInstanceState, SymFlags};
use crate::check::symbols::IterationProtocol;
use crate::hir::{self, *};
use crate::local::MaybeLocal;
use crate::program::{FileId, Files, ModuleCell, ModuleTrees, Sym};
use crate::session::{Arena, ArenaBox, Session};
use crate::session::{ArenaVec, vec_from_iter_in};
use crate::table::{At, Bases, Buffered, ById, ByIdIndirect, ByKey, ByNode, ByNodeIndirect};
use crate::table::{ByIdInCell, FileLocal, FourFlags, Frozen, OfExpressions};
use crate::types::Prop;
use crate::types::*;
use crate::util::{FxHashMap, List, OrderedSet};
use aot::DiagnosticClass;
use bun_threading::Guarded;
use errors_aliases::{SpecifierSite, SpecifierUsage};
pub use errors_declaration_emit::{
    DeclaredImport, ExportKind, Linkage, NamedGlobal, Untyped, names_declared_by,
};
use errors_names_and_exports::{root_declaration, root_pattern};
use errors_small::SymbolAtLocation;
use errors_type_nodes::array_element_type_node;
use errors_type_nodes::has_parse_diagnostics;
use errors_type_nodes::start_of_type;
pub use regexp_scanner::get_spelling_suggestion;
use regexp_scanner::spelling_suggestion;
use shape::members_among;
use sink::{Arg, Deferred, NonexistentProperty, Reported, TypeNotIterable};
pub use sink::{Encounter, is_circularity_error, is_reported_once};
use spans::end_of_brackets;
use spans::is_identifier_part;
use spans::skip_trivia;
use spans::start_of_token_before;
use spans::token_end;
use spans::{is_word_at, word_at, word_end, word_start};
use spans::{skip_trivia_back, trim_trivia_end};
use std::hash::{Hash, Hasher};
use std::hint::cold_path;
use symbols::AliasTarget;
use task::{Open, OrderDependent, Stored, Task, WORK_TRAP_DISARMED};

pub use call::ResolvedCall;
pub use shape::Members;
pub use spans::{compute_ecma_line_starts, normalize_jsdoc_type_source_text};
pub use task::Precedence;

const RECENT_SIGS: usize = 256;
const RECENT_TYPE_PARAMS: usize = 64;
const RECENT_THIS_PARAMS: usize = 128;
const RECENT_ALIASES: usize = 128;

/// The state of the checker at a `before_check_in_flow_loop` call.
#[derive(Copy, Clone)]
pub(super) struct CheckInFlowLoop {
    work: u64,
    /// The height of `stack`.
    height: usize,
    /// The length of `reported`.
    reported: usize,
    interruptions: (u64, u64, u64),
    /// `check_expression_in_flow_loop` has begun.
    is_second_visit: bool,
}

struct EarlyRead {
    raw: u64,
    has_cycle: bool,
    has_members_in_place: bool,
    has_any_signature: bool,
}

/// A non-cacheable query result. It's valid while `frames[depth]` has the serial number `serial`.
#[derive(Copy, Clone)]
struct Provisional {
    /// The result as one word: a `TypeId`, a `Packed` value, or a pointer for `Query::Shape`.
    raw: u64,
    depth: u32,
    /// A hit taints the frames from this index up. `u32::MAX` means none, see `cache_provisionally`.
    from: u32,
    /// `stack.len()` when the query was pushed.
    height: u32,
    /// Bit set of what happened while it was computed:
    /// - 1: `cycles` was incremented
    /// - 2: `limits` was incremented
    /// - 4: an incomplete flow-loop type was read
    /// - 8: a query was rejected for lack of native stack or query depth
    /// - 16: the cycle passes a barrier (`is_behind_barrier`)
    /// - 32: a request for members got the members in place, which bit 1 doesn't cover
    /// - 64: `anySignature` was read
    /// - 128: the query itself has reported something
    /// - 256: a name got a type that isn't `links.resolvedType` (`note_unassigned_type`)
    event_bits: u16,
    /// The length of `flow_loops` when it was computed.
    flow_loops: u32,
    serial: u64,
    /// The serial number of the query's own frame.
    own_serial: u64,
    /// It isn't a hit while the frame with this serial number is in progress. 0 means none. See
    /// `hide_provisional_from_call_in_progress`.
    hidden_under: u64,
}

struct InitializerCheckedInside {
    quick_type_frame: usize,
    /// `links.resolvedSignature`, if it's a call.
    signature: Option<call::ResolvedCall>,
    /// What `resolveCall` reported for that signature.
    call_errors: Option<Vec<Reported>>,
    /// `resolvedReturnType` of the signatures whose return type the check was the first to ask for.
    return_types: Vec<((FileId, FnId), TypeId)>,
    reported: Vec<Reported>,
    /// `links.resolvedType` of the initializer.
    ty: TypeId,
}

/// Calls `$each!` with the names of the `Buffered` fields of `Program`. A table whose entries
/// contain handles into another table comes after that table, so `shapes` is before `members`. This
/// is the only list, so a new `Buffered` field must be added here.
macro_rules! buffered_fields {
    ($each:ident) => {
        $each!(
            type_node_types fn_return_types pat_types literal_prop_types symbol_types
            circular_base_types circular_alias_targets circular_mapped_constraints circular_write_types
            base_constructor_types mapped_types_with_errors declared_types shapes
            distributed_intersections sig_params
            sig_type_params resolved_return_types call_signatures construct_signatures candidate_orders members
            resolved_type_arguments instantiations alias_instantiations key_properties composed outer_type_params
            declared_type_params
            identity_mappers identity_mappers_with_adopted base_types context_checked relations variances
            member_layouts targets_of_member_layouts any_mapped_in_cycles
            awaited_types mapped_prop_types reverse_mapped_cache reverse_mapped_prop_types optional_properties
            intersected_props
            union_properties union_objects intersection_objects keys_of_properties never_intersections mapped_targets inferred_constraints constraints plain_global_refs
            equivalent_base_types disputed_synthetic_defaults type_param_constraints enum_values type_param_defaults
            circular_type_param_defaults conditionals
            mapped_param_constraints distributed_constraints huge_unions
            optional_discriminants discriminated_unions contextual_properties_of_unions apparent_contextual_unions
            expr_types flows_too_deep calls call_return_types call_diagnostics diagnostics_of_re_resolved_calls
            decorator_diagnostics
            effects_signatures resolved_effects_signatures context_free_expr_types context_free_types
            context_free_types_in_loops
            type_predicates_from_body initializer_is_undefined circular_initializers circular_returns deferred_nodes
            resolved_parameter_symbols instantiated_symbol_types
            calls_before_signatures accesses_of_any_in_cycles untyped_signatures_in_js jsx_fragment_types
            members_bound_in_several_calls
            blocks_too_large_for_flow_analysis
        )
    };
}
pub(crate) use buffered_fields;

/// The policy type of the `Buffered` field `$field`. It identifies the slot where a task keeps its
/// local part of the table.
macro_rules! buffered {
    ($field:ident) => {
        Buffered<At<{ task::slot_of(stringify!($field)) }>>
    };
    ($field:ident, in $cell:ident) => {
        Buffered<crate::table::InRecord<{ task::slot_of(stringify!($field)) }, { CellInRecord::$cell as u8 }>>
    };
    ($field:ident, of expressions) => {
        Buffered<OfExpressions<{ task::slot_of(stringify!($field)) }>>
    };
}

/// Like `buffered_fields`, for the `FileLocal` fields. Only a pure cache may be `FileLocal`, that is, a
/// function of published entries. Anything tsgo stores on a node, symbol or signature is `Buffered`, so
/// that a task sees an outer evaluation's result together with what was evaluated inside it.
macro_rules! file_local_fields {
    ($each:ident) => {
        $each!(flow_node_reachable jsx_attributes_types)
    };
}
pub(crate) use file_local_fields;

/// The signature passed to `assignContextualParameterTypes`, if it was called, and a flag that's
/// true if `instantiateSignature` created it for the call.
pub(crate) type AssignedSignature = (Option<SigId>, bool);

/// A chain of `||` and `??` whose operators, from `top` down its left operands to `leftmost`, which isn't one,
/// `Checker::check_known_truthy_type` has checked with this `body`. It would find nothing to report if it checked them
/// again, except for those in `repeated`.
struct KnownTruthyChain {
    file: FileId,
    top: ExprId,
    leftmost: ExprId,
    body: crate::hir::Node,
    repeated: smallvec::SmallVec<[ExprId; 2]>,
}

/// See `Checker::contextual_signature_in_check`. The signature is the same for as long as
/// `Checker::contextual` and `Checker::inference_contexts` have these lengths.
#[derive(Clone, Copy)]
struct ContextualSignatureInCheck {
    function: (FileId, crate::hir::FnId),
    signature: Option<SigId>,
    contextual_types: usize,
    inference_contexts: usize,
}

struct ContextCheck {
    function: (FileId, FnId),
    assigned: AssignedSignature,
    /// The number of parameters for which `assignParameterType` has returned.
    assigned_parameter_count: usize,
    /// What `assignNonContextualParameterTypes` has assigned to a `this` parameter without an annotation.
    assigned_this: Option<TypeId>,
    /// False for `CheckModeNormal`.
    has_check_mode: bool,
}

/// A stack in which no function is twice.
#[derive(Default)]
struct ContextChecks {
    checks: Vec<ContextCheck>,
    /// Empty unless there are more than `FEW` checks.
    positions: FxHashMap<(FileId, FnId), usize>,
}

impl ContextChecks {
    const FEW: usize = 16;

    fn is_empty(&self) -> bool {
        self.checks.is_empty()
    }

    #[inline]
    fn get(&self, file: FileId, func: FnId) -> Option<&ContextCheck> {
        if self.checks.is_empty() {
            return None;
        }
        self.find(file, func)
    }

    fn find(&self, file: FileId, func: FnId) -> Option<&ContextCheck> {
        Some(&self.checks[self.position(file, func)?])
    }

    fn position(&self, file: FileId, func: FnId) -> Option<usize> {
        let function = (file, func);
        if self.positions.is_empty() {
            return self.checks.iter().rposition(|it| it.function == function);
        }
        self.positions.get(&function).copied()
    }

    fn contains(&self, file: FileId, func: FnId) -> bool {
        self.find(file, func).is_some()
    }

    fn push(&mut self, file: FileId, func: FnId, assigned: AssignedSignature) -> usize {
        debug_assert!(!self.contains(file, func));
        let position = self.checks.len();
        self.checks.push(ContextCheck {
            function: (file, func),
            assigned,
            assigned_parameter_count: 0,
            assigned_this: None,
            has_check_mode: false,
        });
        if position >= Self::FEW {
            let known = self.positions.len();
            let checks = self.checks.iter().enumerate().skip(known);
            (self.positions).extend(checks.map(|(position, check)| (check.function, position)));
        }
        position
    }

    fn pop(&mut self) {
        let popped = self.checks.pop();
        if self.checks.len() <= Self::FEW {
            self.positions.clear();
        } else if let Some(check) = popped {
            self.positions.remove(&check.function);
        }
    }
}

pub struct Program<'s> {
    /// Owns the arenas for the program and everything computed from it.
    pub session: &'s Session,
    /// `Task::order_dependent_variances` of the valid commits so far: the first value for each
    /// symbol. Written at a commit and by `share_variances`, read on a cache miss in `variances_worker`. Any thread
    /// can add to this map, so it's on the regular heap. See `release`.
    serial_variances: Guarded<FxHashMap<Sym, &'s [u8]>>,
    /// The symbols whose variances were measured in a cycle of several symbols, each with a hash of its name.
    variances_of_cycles: Guarded<FxHashMap<Sym, u64>>,
    /// The rank of the first file whose task has visited the initializer. See `is_initializer_visited`.
    ranks_of_bodiless_initializers: Guarded<FxHashMap<(FileId, ExprId), u32>>,
    /// See `Checker::measures_again`.
    variances_of_discarded_visits: Guarded<FxHashMap<Sym, FileId>>,
    /// See `commit`.
    commits: commit::Commits<'s>,
    /// The private members marked by an access in a file other than the one that declares them, and checked no later
    /// (`mark_property_as_referenced`). The task that checks the declaration's file may be past it when another task
    /// marks one, so `finish_file` retracts what that task reported. Tasks write to this set directly.
    properties_referenced_before: Guarded<crate::util::FxHashSet<Sym>>,
    /// The type nodes for which `resolves_names_at_first_instantiation`, once the check of their file or an earlier one
    /// has instantiated their type. Tasks write to this set directly.
    instantiated_below_import_type_arguments: Guarded<crate::util::FxHashSet<(FileId, TypeNodeId)>>,
    /// Each `addDeferredDiagnostic` callback, and each error in a JSDoc type that `checkSourceFile` doesn't reach, that the
    /// check of an earlier file than theirs got to first, by file and position: that file's rank, and true if the error
    /// was discarded.
    errors_met_by_earlier_files: Guarded<FxHashMap<(FileId, u32), (u32, bool)>>,
    /// The files whose `GetDeclarationDiagnostics` wait until every file is checked. See `Checker::leave_declaration`.
    declarations_left: Guarded<Vec<FileId>>,
    /// See `Checker::note_search_of_program`.
    files_that_search_program: Guarded<crate::util::FxHashSet<FileId>>,
    /// See `Checker::note_effect_on_errors_of`.
    files_that_share_errors: Guarded<crate::util::FxHashSet<FileId>>,
    /// `Checker::infer_ahead` is in use. Clearing it ends the calls in progress. Relaxed: it publishes nothing.
    pub infers_ahead: std::sync::atomic::AtomicBool,
    /// See `Checker::note_reported_once`.
    files_reporting_once: Guarded<crate::util::FxHashSet<FileId>>,
    /// See `Program::take_encounters`.
    encounters: Guarded<Vec<Encounter>>,
    /// By a file: its aliases for which `Checker::module_with_exports_to_resolve` is some module, and that module. Sorted.
    aliases_with_exports_to_resolve:
        crate::util::ShardedMap<FileId, Box<[(crate::bind::SymbolId, Sym)]>, &'s Session>,
    /// The unions that the check of a file has awaited and that have a member which can't be awaited: the rank of the first
    /// such file. See `Checker::was_union_awaited`.
    unions_awaited: Guarded<FxHashMap<TypeId, u32>>,
    /// See `Program::order_clones_as_created`.
    orders_clones_as_created: std::sync::atomic::AtomicBool,
    /// For each relation key under which the check of a generator compares two references, where it compares the
    /// generator's type with its return type annotation: the first such generator, by the rank of its file and then by
    /// its position, after that place. Tasks write to this map directly. See `Checker::note_generator_compared`.
    generators_compared: Guarded<FxHashMap<relate::Key, ((u32, u32), FileId, FnId)>>,
    /// See `only_checked_file`.
    only_checked_file: Option<FileId>,
    /// The nodes that the checks of later files than theirs have deferred, with the number of the first commit that did. See
    /// `Checker::nodes_of_later_visits_found_earlier`.
    nodes_deferred_by_later_files: Guarded<FxHashMap<FileId, FxHashMap<ExprId, u32>>>,
    /// `Checker::circular_constraint_origins` of the task that ran `Checker::transform_before_check`, for the type
    /// parameters that every task knows.
    circular_constraint_origins_of_transforms: Guarded<Vec<(TypeId, Option<CurrentNode>)>>,
    /// The imports that the check of an earlier file than theirs marked as referenced when it printed a type
    /// (`Checker::imports_referenced_in_later_files`). `finish_file` retracts what the check of their file reported.
    imports_referenced_before: Guarded<crate::util::FxHashSet<Sym>>,
    /// `autoArrayType`
    auto_array_type: TypeId,
    /// See `Services::file_info`. Built on first use.
    package_names_of_linked_files: std::sync::OnceLock<FxHashMap<FileId, Vec<u8>>>,
    /// See `Checker::modules_that_export`. The first task that has built one and commits after its file publishes it.
    exporting_modules:
        std::sync::OnceLock<std::sync::Arc<errors_declaration_emit::ExportingModules>>,
    exporting_modules_stopped_at: std::sync::atomic::AtomicU32,
    #[cfg(any(test, feature = "test_support"))]
    modules_searched_for_exports: std::sync::atomic::AtomicUsize,
    aot_symbols: aot::ProgramSymbols,
    aot_store_indexes: std::sync::OnceLock<&'s [std::sync::OnceLock<aot::StoreIndex<'s>>]>,
    aot_written_stores: std::sync::OnceLock<&'s [std::sync::OnceLock<aot::WrittenStores<'s>>]>,
    aot_prototype_links: std::sync::OnceLock<&'s [aot::LinksOfFile<'s>]>,
    pub files: &'s Files<'s>,
    pub types: TypeStore<'s>,

    /// `links.resolvedType` of an expression (`checkExpressionCached`). Also serves as a memo where
    /// tsgo rechecks an expression.
    expr_types:
        ByNode<(FileId, ExprId), TypeId, buffered!(expr_types, of expressions), &'s Session>,
    type_node_types: ByNode<(FileId, TypeNodeId), TypeId, buffered!(type_node_types), &'s Session>,
    /// The flag, here and in `pat_types`, `declared_types` and `constraints`, is true if the type
    /// is the result of a resolution cycle (`!popTypeResolution()`). For an element of a pattern,
    /// something also has to be reported about it.
    fn_return_types:
        ByNode<(FileId, FnId), (TypeId, bool), buffered!(fn_return_types), &'s Session>,
    pat_types: ByNode<(FileId, PatId), (TypeId, bool), buffered!(pat_types), &'s Session>,
    literal_prop_types:
        ByNode<(FileId, PropId), TypeId, buffered!(literal_prop_types), &'s Session>,
    symbol_types: ByNode<Sym, TypeId, buffered!(symbol_types), &'s Session>,
    /// The parameters for which `parameterInitializerContainsUndefined` closed a cycle. Their entry
    /// in `pat_types` is older than the cycle.
    circular_initializers:
        ByNode<(FileId, PatId), (), buffered!(circular_initializers), &'s Session>,
    /// The classes and interfaces whose base types were requested while they were being resolved
    /// (2310).
    circular_base_types: ByNode<Sym, (), buffered!(circular_base_types), &'s Session>,
    /// The aliases whose `aliasTarget` is `unknownSymbol` because `resolveAlias` found a cycle
    /// through a type (2303).
    circular_alias_targets: ByNode<Sym, (), buffered!(circular_alias_targets), &'s Session>,
    /// The mapped types whose key has a circular constraint (2313), keyed by node and mapper. Their
    /// `constraintType` is `errorType`.
    circular_mapped_constraints: ByKey<
        (FileId, TypeNodeId, MapperId),
        (),
        buffered!(circular_mapped_constraints),
        &'s Session,
    >,
    /// The annotations of the setters whose `writeType` is `anyType` because
    /// `getWriteTypeOfAccessors` found a cycle (2502).
    circular_write_types:
        ByKey<(FileId, TypeNodeId), (), buffered!(circular_write_types), &'s Session>,
    /// The containers whose late-bound members were bound by more than one call, because a computed name led back to
    /// them, and the index of their table in `late_bound_tables`. Once the types of those names are known, a single call
    /// binds all members.
    members_bound_in_several_calls:
        ByKey<Sym, u32, buffered!(members_bound_in_several_calls), &'s Session>,
    late_bound_tables: Guarded<Vec<late_bound::LateBoundSymbols>>,
    /// The functions for which 7023 was reported and whose entry in `fn_return_types` isn't the result of the cycle.
    /// Either the entry is in flight and keeps its inferred type, or the cycle belongs to a composite signature.
    circular_returns: ByNode<(FileId, FnId), (), buffered!(circular_returns), &'s Session>,
    /// The calls that found no signature among members that were in place, or while index
    /// signatures were being computed. The callee may be the static side of a class whose members
    /// were in place and whose signatures were not (`resolveAnonymousTypeMembers`).
    calls_before_signatures:
        ByNode<(FileId, ExprId), (), buffered!(calls_before_signatures), &'s Session>,
    /// The callees and arguments that had the type `any` in a cycle where `links.resolvedSignature` of their call was assigned.
    /// `getResolvedSignature` doesn't check them again.
    accesses_of_any_in_cycles:
        ByNode<(FileId, ExprId), (), buffered!(accesses_of_any_in_cycles), &'s Session>,
    /// `links.resolvedType` of the symbols that `instantiateSymbol` creates, by target and mapper, if a cycle has assigned the
    /// target another type. See `keep_type_of_instantiated_symbol`.
    instantiated_symbol_types:
        ByKey<(Sym, MapperId), TypeId, buffered!(instantiated_symbol_types), &'s Session>,
    /// True if there have been any `instantiated_symbol_types`.
    has_instantiated_symbol_types: std::sync::atomic::AtomicBool,
    /// True if there have been any `accesses_of_any_in_cycles`.
    has_accesses_of_any_in_cycles: std::sync::atomic::AtomicBool,
    /// References whose control flow walk reached depth 2000 (2563). `getTypeAtFlowNode`
    flows_too_deep: ByNode<(FileId, ExprId), (), buffered!(flows_too_deep), &'s Session>,
    /// The same for references that aren't expressions: a binding pattern, a function, the name of
    /// a parameter, a synthesized access. `FindAncestor(reference, IsFunctionOrModuleBlock)`.
    blocks_too_large_for_flow_analysis:
        ByKey<(FileId, Node), (), buffered!(blocks_too_large_for_flow_analysis), &'s Session>,
    /// `getEffectsSignature`, by call.
    effects_signatures: ByNode<
        (FileId, ExprId),
        Option<SigId>,
        buffered!(effects_signatures, of expressions),
        &'s Session,
    >,
    /// `links.effectsSignature` of the calls that `getEffectsSignature` has to resolve because
    /// they're generic or overloaded.
    resolved_effects_signatures: ByNode<
        (FileId, ExprId),
        Option<SigId>,
        buffered!(resolved_effects_signatures, of expressions),
        &'s Session,
    >,
    /// `links.contextFreeType` of an expression (`getContextFreeTypeOfExpression`).
    /// `context_free_types` is that of a function.
    context_free_expr_types: ByNode<
        (FileId, ExprId),
        TypeId,
        buffered!(context_free_expr_types, of expressions),
        &'s Session,
    >,
    /// The same, for the results that depend on the incomplete type of a loop in progress. See
    /// `Checker::note_type_of_unfinished_loop`.
    context_free_types_in_loops:
        ByKey<(FileId, Node), TypeId, buffered!(context_free_types_in_loops), &'s Session>,
    /// `flowNodeReachable`
    flow_node_reachable: ByNode<(FileId, crate::bind::FlowId), bool, FileLocal, &'s Session>,
    /// `sig.resolvedTypePredicate` for a function without a return type annotation.
    type_predicates_from_body: ByNodeIndirect<
        (FileId, FnId),
        Option<decl::Predicate>,
        buffered!(type_predicates_from_body),
        &'s Session,
    >,
    /// `resolvedBaseConstructorType` of each class.
    base_constructor_types: ByNode<Sym, TypeId, buffered!(base_constructor_types), &'s Session>,
    /// `symbolReferenceLinks`: see `errors_unused::reference_kinds`. What a name resolves to doesn't depend on the
    /// task that resolves it, so tasks write here directly. A task marks a node's symbol before it stores the node's
    /// type. So the task that checks the file either finds that type and the mark, or makes the mark itself. It has no
    /// room for the symbols of a leaf that's parsed when it's checked: see `Checker::late_reference_kinds`.
    reference_kinds: ByNode<Sym, FourFlags, Frozen, &'s Session>,
    /// The keys of `context_checked` and of `literal_prop_types` that some task has stored under, whether or not another task finds
    /// the entry. A task adds one before it publishes anything that follows from it. See `Checker::repeat_unseen_check`.
    functions_checked_by_any_task: ByNode<(FileId, FnId), (), Frozen, &'s Session>,
    members_checked_by_any_task: ByNode<(FileId, PropId), (), Frozen, &'s Session>,
    /// `GetGlobalDiagnostics`: errors that don't belong to a file, like
    /// `Cannot find global type 'Array'.` Each entry is the code and the message arguments.
    global_errors: bun_threading::Guarded<std::collections::BTreeSet<(u32, Vec<Vec<u8>>)>>,
    sink: sink::Sink<'s>,
    /// `MappedType.containsError`
    mapped_types_with_errors: ById<TypeId, (), buffered!(mapped_types_with_errors), &'s Session>,
    /// `NodeCheckFlagsInitializerIsUndefinedComputed` and `NodeCheckFlagsInitializerIsUndefined`
    initializer_is_undefined:
        ByNode<(FileId, ParamId), bool, buffered!(initializer_is_undefined), &'s Session>,
    /// `links.resolvedType != nil` for the symbol of a parameter that `is_resolved_on_request`. The
    /// type is in `pat_types` either way.
    resolved_parameter_symbols:
        ByNode<(FileId, ParamId), (), buffered!(resolved_parameter_symbols), &'s Session>,
    /// See `is_untyped_signature_in_js_file`.
    untyped_signatures_in_js:
        ByNode<(FileId, FnId), bool, buffered!(untyped_signatures_in_js), &'s Session>,
    /// For a type alias, the flag is true if `typeAliasLinks.typeParameters` is nil because no
    /// evaluation has ended with a successful `popTypeResolution`.
    declared_types: ByNode<Sym, (TypeId, bool), buffered!(declared_types), &'s Session>,
    shapes: ByIdIndirect<TypeId, shape::Resolved<'s>, buffered!(shapes, in Shape), &'s Session>,
    /// `intersectionTypes`, for sets that contain a union.
    distributed_intersections:
        ByKey<unions::IntersectionKey, TypeId, buffered!(distributed_intersections), &'s Session>,
    sig_params: ByIdIndirect<
        SigId,
        ArenaBox<'s, [SigParam]>,
        buffered!(sig_params, in Params),
        &'s Session,
    >,
    sig_type_params:
        ByIdIndirect<SigId, ArenaBox<'s, [TypeId]>, buffered!(sig_type_params), &'s Session>,
    /// `Signature.resolvedReturnType` of a signature with a `target`.
    resolved_return_types: ById<SigId, TypeId, buffered!(resolved_return_types), &'s Session>,
    call_signatures: ByIdInCell<
        TypeId,
        ArenaBox<'s, [SigId]>,
        buffered!(call_signatures, in CallSignatures),
        &'s Session,
    >,
    construct_signatures: ByIdInCell<
        TypeId,
        ArenaBox<'s, [SigId]>,
        buffered!(construct_signatures, in ConstructSignatures),
        &'s Session,
    >,
    /// Keyed by the first of several signatures. The value is the list they're in, followed by the
    /// same list in the order that `candidates_in_order` produces.
    candidate_orders:
        ByIdIndirect<SigId, ArenaBox<'s, [SigId]>, buffered!(candidate_orders), &'s Session>,
    /// The result of `members` for a type, once it is final.
    members: ByIdInCell<TypeId, shape::CachedMembers, buffered!(members, in Members), &'s Session>,
    /// `TypeReference.resolvedTypeArguments` of a deferred type reference.
    resolved_type_arguments: ByIdIndirect<
        TypeId,
        ArenaBox<'s, [TypeId]>,
        buffered!(resolved_type_arguments),
        &'s Session,
    >,
    instantiations: ByKey<(TypeId, MapperId), TypeId, buffered!(instantiations), &'s Session>,
    /// `links.instantiations` of a type alias, for the keys with an alias.
    alias_instantiations: ByKey<
        instantiate::AliasInstantiationKey,
        TypeId,
        buffered!(alias_instantiations),
        &'s Session,
    >,
    /// `UnionType.keyPropertyName`, `constituentMap`
    key_properties: ByIdIndirect<
        TypeId,
        Option<(Atom, FxHashMap<TypeId, TypeId>)>,
        buffered!(key_properties),
        &'s Session,
    >,
    /// `compose`
    composed: ByKey<(MapperId, MapperId), MapperId, buffered!(composed), &'s Session>,
    outer_type_params: ByNodeIndirect<
        (FileId, crate::bind::ScopeId),
        ArenaBox<'s, [TypeId]>,
        buffered!(outer_type_params),
        &'s Session,
    >,
    /// `type_param`
    declared_type_params:
        ByNode<(FileId, TypeParamId), TypeId, buffered!(declared_type_params), &'s Session>,
    /// `identity_mapper`
    identity_mappers:
        ByNode<(FileId, crate::bind::ScopeId), MapperId, buffered!(identity_mappers), &'s Session>,
    identity_mappers_with_adopted: ByNode<
        (FileId, crate::bind::ScopeId),
        MapperId,
        buffered!(identity_mappers_with_adopted),
        &'s Session,
    >,
    base_types: ByNodeIndirect<Sym, ArenaBox<'s, [TypeId]>, buffered!(base_types), &'s Session>,
    /// `memberLayoutCache`, for the keys that were requested while a base type had only some of its members. The value
    /// has a property for each one of a base type that isn't a reference, whose type is that base type.
    member_layouts: ByKey<shape::MemberLayoutKey, TypeId, buffered!(member_layouts), &'s Session>,
    /// The declared types that have `member_layouts`.
    targets_of_member_layouts: ById<TypeId, (), buffered!(targets_of_member_layouts), &'s Session>,
    /// The keys under which `getMappedTypeConstituentInstantiation` has left an object type for `any`, because the
    /// constraint that would have made it an array was being resolved.
    any_mapped_in_cycles:
        ByKey<(FileId, TypeNodeId, MapperId), (), buffered!(any_mapped_in_cycles), &'s Session>,
    /// `links.resolvedSignature`. `Checker::cached_resolved_signature` reads it together with
    /// `call_return_types`, and `cache_call` writes both.
    calls: ByNode<(FileId, ExprId), Option<SigId>, buffered!(calls, of expressions), &'s Session>,
    /// `ResolvedCall::ret` of the entry in `calls`. It's a separate table because a cell has 32 bits.
    call_return_types:
        ByNode<(FileId, ExprId), TypeId, buffered!(call_return_types, of expressions), &'s Session>,
    /// `links.deferredNodes` for a file that the task wasn't checking at the time. See `check_node_deferred`. Also the
    /// unresolved identifiers that it got to in the body of that file's `with` statements.
    deferred_nodes: ByNode<(FileId, ExprId), (), buffered!(deferred_nodes), &'s Session>,
    /// `links.jsxFragmentType` of a source file.
    jsx_fragment_types: ByKey<FileId, TypeId, buffered!(jsx_fragment_types), &'s Session>,
    /// `getEffectiveFirstArgumentForJsxSignature` of the signature a JSX element is resolved to,
    /// keyed by the element.
    jsx_attributes_types: ByNode<(FileId, JsxId), TypeId, FileLocal, &'s Session>,
    /// The diagnostics `resolveCall` reported for a call at its final resolution, with their
    /// related information.
    call_diagnostics:
        ByNodeIndirect<(FileId, ExprId), Vec<Reported>, buffered!(call_diagnostics), &'s Session>,
    /// What `checkDecorator` reported for the decorators that were resolved in a cycle.
    decorator_diagnostics: ByNodeIndirect<
        (FileId, ExprId),
        Vec<Reported>,
        buffered!(decorator_diagnostics),
        &'s Session,
    >,
    /// `NodeCheckFlagsContextChecked`, with the signature passed to
    /// `assignContextualParameterTypes`. `None` means it wasn't called.
    context_checked:
        ByNode<(FileId, FnId), AssignedSignature, buffered!(context_checked), &'s Session>,
    /// `contextFreeTypes` for a function.
    context_free_types: ByNode<(FileId, FnId), TypeId, buffered!(context_free_types), &'s Session>,
    /// The diagnostics `resolveCall` reported for a call each time it was resolved again while its
    /// resolution was in progress, with their related information. Or those of the resolution in progress, if it
    /// failed after that and its result isn't stored.
    diagnostics_of_re_resolved_calls: ByNodeIndirect<
        (FileId, ExprId),
        Vec<Reported>,
        buffered!(diagnostics_of_re_resolved_calls),
        &'s Session,
    >,
    relations: ByKey<relate::Key, u8, buffered!(relations), &'s Session>,
    variances: ByNodeIndirect<Sym, &'s [u8], buffered!(variances), &'s Session>,
    /// `CachedTypeKindAwaitedType`. `None` means `awaited_no_alias` with an empty `awaitedTypeStack` has no result.
    awaited_types: ById<TypeId, Option<TypeId>, buffered!(awaited_types), &'s Session>,
    /// `getTypeOfMappedSymbol`: `resolvedType` of a property of a mapped type, keyed by the mapped
    /// type and the property name.
    mapped_prop_types: ByKey<(TypeId, Atom), TypeId, buffered!(mapped_prop_types), &'s Session>,
    /// `reverseMappedCache`
    reverse_mapped_cache: ByKey<
        (TypeId, TypeId, TypeId),
        Option<TypeId>,
        buffered!(reverse_mapped_cache),
        &'s Session,
    >,
    /// `getTypeOfReverseMappedSymbol`: `resolvedType` of a property of a reverse mapped type, keyed by that type and the
    /// property name. It keeps what `reverse_mapped_cache` had when the property was first read.
    reverse_mapped_prop_types:
        ByKey<(TypeId, Atom), TypeId, buffered!(reverse_mapped_prop_types), &'s Session>,
    /// See `cached_optional_property`.
    optional_properties: ById<TypeId, TypeId, buffered!(optional_properties), &'s Session>,
    intersected_props: ByKey<(TypeId, Atom), TypeId, buffered!(intersected_props), &'s Session>,
    /// `UnionOrIntersectionType.propertyCache`. The property is wrapped in a synthetic type.
    union_properties:
        ByKey<(TypeId, Atom), Option<TypeId>, buffered!(union_properties), &'s Session>,
    /// `UnionOrIntersectionType.resolvedProperties` of a union: `union_as_object`.
    union_objects: ById<TypeId, TypeId, buffered!(union_objects), &'s Session>,
    /// An object type with the signatures and the index signatures of an intersection:
    /// `structured_members`.
    intersection_objects: ById<TypeId, TypeId, buffered!(intersection_objects), &'s Session>,
    /// `get_literal_type_from_properties` without index flags. Instantiations under several
    /// mappers arrive at one object type.
    keys_of_properties: ById<TypeId, TypeId, buffered!(keys_of_properties), &'s Session>,
    never_intersections:
        ById<TypeId, bool, buffered!(never_intersections, in IsNeverIntersection), &'s Session>,
    /// `getRecursionIdentityTarget` of a mapped type.
    mapped_targets: ById<TypeId, TypeId, buffered!(mapped_targets, in MappedTarget), &'s Session>,
    inferred_constraints:
        ById<TypeId, Option<TypeId>, buffered!(inferred_constraints), &'s Session>,
    /// `ConstrainedType.resolvedBaseConstraint`. `None` is `noConstraintType`, and the flag means
    /// `circularConstraintType`.
    constraints: ById<
        TypeId,
        (Option<TypeId>, bool),
        buffered!(constraints, in BaseConstraint),
        &'s Session,
    >,
    /// `global_ref` of a name, without type arguments.
    plain_global_refs: ById<Atom, TypeId, buffered!(plain_global_refs), &'s Session>,
    /// `CachedTypeKindEquivalentBaseType`
    equivalent_base_types: ById<
        TypeId,
        Option<TypeId>,
        buffered!(equivalent_base_types, in EquivalentBaseType),
        &'s Session,
    >,
    /// `synthetic_default_import_types` of the modules with `Files::has_disputed_synthetic_default`.
    disputed_synthetic_defaults:
        ById<TypeId, bool, buffered!(disputed_synthetic_defaults), &'s Session>,
    /// `constraint_of_type_param` of a type parameter, once it is final.
    type_param_constraints: ById<
        TypeId,
        Option<TypeId>,
        buffered!(type_param_constraints, in TypeParamConstraint),
        &'s Session,
    >,
    enum_values: ByNodeIndirect<
        (FileId, EnumMemberId),
        decl::Evaluated,
        buffered!(enum_values),
        &'s Session,
    >,
    /// `default_of_type_param` of a type parameter, once it is final.
    type_param_defaults: ById<TypeId, Option<TypeId>, buffered!(type_param_defaults), &'s Session>,
    /// The type parameters whose `resolvedDefaultType` is `circularConstraintType`.
    circular_type_param_defaults:
        ById<TypeId, (), buffered!(circular_type_param_defaults), &'s Session>,
    /// `ConditionalRoot.instantiations`, for the keys without an alias. The flag is true if `non_cacheable_mark`
    /// didn't change while the type was computed, so `getConditionalType` would return the same type again.
    conditionals:
        ByKey<(FileId, TypeNodeId, MapperId), (TypeId, bool), buffered!(conditionals), &'s Session>,
    /// See `Checker::create_huge_union_once`.
    huge_unions: ByKey<unions::IntersectionKey, TypeId, buffered!(huge_unions), &'s Session>,
    /// See `distribute_over_constraint`.
    distributed_constraints: ByKey<
        (FileId, TypeNodeId, MapperId),
        TypeId,
        buffered!(distributed_constraints),
        &'s Session,
    >,
    optional_discriminants: ByIdIndirect<
        TypeId,
        context::OptionalDiscriminants<'s>,
        buffered!(optional_discriminants),
        &'s Session,
    >,
    /// `discriminate_contextual_type` of a union with many optional discriminants.
    discriminated_unions:
        ByKey<context::DiscriminationKey, TypeId, buffered!(discriminated_unions), &'s Session>,
    /// `contextual_property` of a union of several object types.
    contextual_properties_of_unions: ByKey<
        (TypeId, Atom),
        Option<TypeId>,
        buffered!(contextual_properties_of_unions),
        &'s Session,
    >,
    /// `apparent_contextual_type` of a union of many members, keyed by the union and the signature's outer mapper.
    apparent_contextual_unions:
        ByKey<(TypeId, MapperId), TypeId, buffered!(apparent_contextual_unions), &'s Session>,
    /// Each mapped type's parameter constraint, if any. See `constraint_of_mapped_param`.
    mapped_param_constraints: ByNode<
        (FileId, TypeNodeId),
        Option<TypeId>,
        buffered!(mapped_param_constraints),
        &'s Session,
    >,
}

/// Contains no ids. The arguments are printed when it's created, and `take_reported_from` never
/// hands a table a callback (`Reported::deferred`).
impl crate::types::Follow for Reported {
    fn visit<V: crate::types::Visitor>(&self, visitor: &mut V) {
        visitor.plain(&(self.file.0, self.start, self.end, self.code));
    }
}

impl crate::types::Follow for decl::Predicate {
    fn visit<V: crate::types::Visitor>(&self, visitor: &mut V) {
        let decl::Predicate {
            param,
            name,
            ty,
            asserts,
        } = self;
        visitor.plain(&(param, asserts));
        name.visit(visitor);
        ty.visit(visitor);
    }
}

/// A finished checker's task and largest caches, all empty. The next checker on the thread reuses their memory. It's
/// about 20 KB, so it's boxed to keep stack frames small.
pub struct Spare<'s> {
    task: Task<'s>,
    task_facts: shortcuts::TaskFacts,
    simplified: [shortcuts::TypeMap<TypeId>; 2],
    reduced_unions: shortcuts::TypeMap<TypeId>,
    links: links::TypeLinks,
    signature_links: signature_links::SignatureLinks,
    widened_types: shortcuts::TypeMap<TypeId>,
    apparent_types_of_intersections: shortcuts::TypeMap<TypeId>,
    aot_answers: aot::KeptAnswers,
    spare_of_probes: Option<Box<Spare<'s>>>,
}

/// `Checker::rechecked_exprs` and `Checker::rechecked_members`.
type Rechecked = (
    FxHashMap<(FileId, ExprId), TypeId>,
    FxHashMap<(FileId, PropId), TypeId>,
);

/// What a `Program` reads from the trees of all files, before the first task.
pub struct ProgramInputs {
    /// For each file: whether it is a leaf, and how many nodes of each kind it has.
    node_counts: Vec<(bool, [usize; 10])>,
    aot_symbols: aot::ProgramSymbols,
}

impl ProgramInputs {
    pub fn read(files: &Files<'_>) -> ProgramInputs {
        // The counts are read in one pass because the modules are far apart in memory.
        let counts = files.modules.iter().map(|m| {
            let ModuleTrees { hir, bound, .. } = m.trees();
            let counts = [
                hir.exprs.len(),
                hir.types.len(),
                hir.fns.len(),
                hir.pats.len(),
                hir.props.len(),
                hir.params.len(),
                hir.enum_members.len(),
                bound.scopes.len(),
                hir.type_params.len(),
                bound.symbols.len(),
            ];
            (m.is_leaf(), counts)
        });
        ProgramInputs {
            node_counts: counts.collect(),
            aot_symbols: aot::ProgramSymbols::resolve(files),
        }
    }
}

/// The file of a program in which no other file is type checked. `None` in a build, where several tasks ask about a file.
pub(crate) fn only_checked_file(files: &Files<'_>) -> Option<FileId> {
    if files.is_compile_build() {
        return None;
    }
    let mut checked = (0..files.modules.len() as u32).map(FileId).filter(|&file| {
        files.module(file).facts.kind != FileKind::Json && !files.skips_type_checking(file)
    });
    checked.next().filter(|_| checked.next().is_none())
}

impl<'s> Program<'s> {
    pub fn new(
        session: &'s Session,
        files: &'s Files<'s>,
        records: EmptyRecords<'s>,
    ) -> Program<'s> {
        Program::with_records(session, files, &ProgramInputs::read(files), records)
    }

    pub fn with_inputs(
        session: &'s Session,
        files: &'s Files<'s>,
        inputs: &ProgramInputs,
    ) -> Program<'s> {
        Program::with_records(session, files, inputs, EmptyRecords::new_in(session))
    }

    #[allow(
        clippy::large_unopt_stack_frames,
        reason = "every table is made here and moved into the program, each with its chunks' addresses in line; runs once per program, close to the bottom of the stack"
    )]
    fn with_records(
        session: &'s Session,
        files: &'s Files<'s>,
        inputs: &ProgramInputs,
        records: EmptyRecords<'s>,
    ) -> Program<'s> {
        let counts = &inputs.node_counts;
        // Nothing that mentions a leaf file's node is published, so the shared part has no capacity
        // for those nodes, and `Bases::at` returns `None` for them.
        let bases = |kind: usize| {
            let shared = counts.iter().map(|it| if it.0 { 0 } else { it.1[kind] });
            Bases::new_in(shared, &session)
                .with_counts(counts.iter().map(|it| it.1[kind]), &session)
        };
        let [
            exprs,
            type_nodes,
            fns,
            pats,
            props,
            params,
            enum_members,
            scopes,
            type_params,
            symbols,
        ] = std::array::from_fn(bases);
        let all_symbols = Bases::new_in(counts.iter().map(|it| it.1[9]), &session);
        let mut types = TypeStore::with_records(session, files.atoms, records);
        let arena = session.arena();
        let auto_array_type =
            types.publish_constant(match files.global_type_of_arity(known::Array, 1) {
                Some(target) => TypeData::Ref {
                    target,
                    args: TypeArguments::given_in(&[TypeId::AUTO], arena),
                },
                // It's only a marker, so without a global `Array` it still has to be a distinct type.
                None => TypeData::synth_in(
                    Shape {
                        literal: Literalness::AutoArray,
                        ..Shape::new_in(arena)
                    },
                    arena,
                ),
            });
        // `anyArrayType` and `anyReadonlyArrayType`. No type node creates them, so they lack `ObjectFlagsFromTypeNode`.
        for name in [known::Array, known::ReadonlyArray] {
            if let Some(target) = files.global_type_of_arity(name, 1) {
                let args = TypeArguments::given_in(&[TypeId::ANY], arena);
                types.publish_constant(TypeData::Ref { target, args });
            }
        }
        types.share_records();
        let only_checked_file = only_checked_file(files);
        if only_checked_file.is_some() {
            types.number_types();
        }
        let mut program = Program {
            session,
            serial_variances: Guarded::default(),
            variances_of_cycles: Guarded::default(),
            ranks_of_bodiless_initializers: Guarded::default(),
            variances_of_discarded_visits: Guarded::default(),
            commits: commit::Commits::new_in(session.arena())
                .for_files(files.ranks(), session.arena()),
            properties_referenced_before: Default::default(),
            instantiated_below_import_type_arguments: Default::default(),
            imports_referenced_before: Default::default(),
            nodes_deferred_by_later_files: Default::default(),
            circular_constraint_origins_of_transforms: Default::default(),
            errors_met_by_earlier_files: Default::default(),
            declarations_left: Default::default(),
            files_that_search_program: Default::default(),
            files_that_share_errors: Default::default(),
            infers_ahead: Default::default(),
            files_reporting_once: Default::default(),
            encounters: Default::default(),
            aliases_with_exports_to_resolve: crate::util::ShardedMap::new_in(session),
            unions_awaited: Default::default(),
            orders_clones_as_created: Default::default(),
            generators_compared: Default::default(),
            only_checked_file,
            auto_array_type,
            package_names_of_linked_files: Default::default(),
            exporting_modules: Default::default(),
            exporting_modules_stopped_at: std::sync::atomic::AtomicU32::new(u32::MAX),
            #[cfg(any(test, feature = "test_support"))]
            modules_searched_for_exports: Default::default(),
            aot_symbols: inputs.aot_symbols,
            aot_store_indexes: Default::default(),
            aot_written_stores: Default::default(),
            aot_prototype_links: Default::default(),
            types,
            expr_types: ByNode::new_in(&exprs, session),
            type_node_types: ByNode::new_in(&type_nodes, session),
            fn_return_types: ByNode::new_in(&fns, session),
            pat_types: ByNode::new_in(&pats, session),
            literal_prop_types: ByNode::new_in(&props, session),
            symbol_types: ByNode::new_in(&symbols, session),
            circular_initializers: ByNode::new_in(&pats, session),
            circular_base_types: ByNode::new_in(&symbols, session),
            circular_alias_targets: ByNode::new_in(&symbols, session),
            circular_mapped_constraints: ByKey::new_in(session),
            circular_write_types: ByKey::new_in(session),
            members_bound_in_several_calls: ByKey::new_in(session),
            late_bound_tables: Default::default(),
            circular_returns: ByNode::new_in(&fns, session),
            calls_before_signatures: ByNode::new_in(&exprs, session),
            accesses_of_any_in_cycles: ByNode::new_in(&exprs, session),
            has_accesses_of_any_in_cycles: Default::default(),
            instantiated_symbol_types: ByKey::new_in(session),
            has_instantiated_symbol_types: Default::default(),
            flows_too_deep: ByNode::new_in(&exprs, session),
            effects_signatures: ByNode::new_in(&exprs, session),
            resolved_effects_signatures: ByNode::new_in(&exprs, session),
            context_free_expr_types: ByNode::new_in(&exprs, session),
            context_free_types_in_loops: ByKey::new_in(session),
            // A `FileLocal` table has no shared array, so it ignores the bases.
            flow_node_reachable: ByNode::new_in(&exprs, session),
            type_predicates_from_body: ByNodeIndirect::new_in(&fns, session),
            base_constructor_types: ByNode::new_in(&symbols, session),
            sink: sink::Sink::new_in(files.modules.len(), session.arena()),
            reference_kinds: ByNode::new_in(&all_symbols, session),
            global_errors: Default::default(),
            mapped_types_with_errors: ById::new_in(session),
            initializer_is_undefined: ByNode::new_in(&params, session),
            resolved_parameter_symbols: ByNode::new_in(&params, session),
            untyped_signatures_in_js: ByNode::new_in(&fns, session),
            declared_types: ByNode::new_in(&symbols, session),
            shapes: ByIdIndirect::new_in(session),
            distributed_intersections: ByKey::new_in(session),
            sig_params: ByIdIndirect::new_in(session),
            sig_type_params: ByIdIndirect::new_in(session),
            resolved_return_types: ById::new_in(session),
            call_signatures: ByIdInCell::new_in(session),
            construct_signatures: ByIdInCell::new_in(session),
            candidate_orders: ByIdIndirect::new_in(session),
            members: ByIdInCell::new_in(session),
            resolved_type_arguments: ByIdIndirect::new_in(session),
            instantiations: ByKey::new_in(session),
            alias_instantiations: ByKey::new_in(session),
            key_properties: ByIdIndirect::new_in(session),
            composed: ByKey::new_in(session),
            outer_type_params: ByNodeIndirect::new_in(&scopes, session),
            declared_type_params: ByNode::new_in(&type_params, session),
            identity_mappers: ByNode::new_in(&scopes, session),
            identity_mappers_with_adopted: ByNode::new_in(&scopes, session),
            base_types: ByNodeIndirect::new_in(&symbols, session),
            member_layouts: ByKey::new_in(session),
            targets_of_member_layouts: ById::new_in(session),
            any_mapped_in_cycles: ByKey::new_in(session),
            calls: ByNode::new_in(&exprs, session),
            call_return_types: ByNode::new_in(&exprs, session),
            deferred_nodes: ByNode::new_in(&exprs, session),
            jsx_fragment_types: ByKey::new_in(session),
            blocks_too_large_for_flow_analysis: ByKey::new_in(session),
            jsx_attributes_types: ByNode::new_in(&exprs, session),
            call_diagnostics: ByNodeIndirect::new_in(&exprs, session),
            decorator_diagnostics: ByNodeIndirect::new_in(&exprs, session),
            context_checked: ByNode::new_in(&fns, session),
            functions_checked_by_any_task: ByNode::new_in(&fns, session),
            members_checked_by_any_task: ByNode::new_in(&props, session),
            context_free_types: ByNode::new_in(&fns, session),
            diagnostics_of_re_resolved_calls: ByNodeIndirect::new_in(&exprs, session),
            relations: ByKey::new_in(session),
            variances: ByNodeIndirect::new_in(&symbols, session),
            awaited_types: ById::new_in(session),
            mapped_prop_types: ByKey::new_in(session),
            reverse_mapped_cache: ByKey::new_in(session),
            reverse_mapped_prop_types: ByKey::new_in(session),
            optional_properties: ById::new_in(session),
            intersected_props: ByKey::new_in(session),
            union_properties: ByKey::new_in(session),
            never_intersections: ById::new_in(session),
            mapped_targets: ById::new_in(session),
            union_objects: ById::new_in(session),
            intersection_objects: ById::new_in(session),
            keys_of_properties: ById::new_in(session),
            inferred_constraints: ById::new_in(session),
            constraints: ById::new_in(session),
            plain_global_refs: ById::new_in(session),
            equivalent_base_types: ById::new_in(session),
            disputed_synthetic_defaults: ById::new_in(session),
            type_param_constraints: ById::new_in(session),
            enum_values: ByNodeIndirect::new_in(&enum_members, session),
            type_param_defaults: ById::new_in(session),
            circular_type_param_defaults: ById::new_in(session),
            conditionals: ByKey::new_in(session),
            distributed_constraints: ByKey::new_in(session),
            huge_unions: ByKey::new_in(session),
            optional_discriminants: ByIdIndirect::new_in(session),
            discriminated_unions: ByKey::new_in(session),
            contextual_properties_of_unions: ByKey::new_in(session),
            apparent_contextual_unions: ByKey::new_in(session),
            mapped_param_constraints: ByNode::new_in(&type_nodes, session),
            files,
        };
        task::number_tables(&mut program);
        program
    }

    /// Frees what the program owns on the regular heap: the diagnostics, the keys or values of
    /// some tables with few entries, and the alias type arguments in the keys of `alias_instantiations`.
    /// Everything else is in the session's arenas and is freed with them, so a program that's itself
    /// allocated in an arena doesn't need `Drop`.
    pub fn release(&mut self) {
        let session = self.session;
        let no_nodes = Bases::none_in(&session);
        self.sink.release();
        self.types.release();
        self.commits.release();
        *self.serial_variances.get_mut() = FxHashMap::default();
        *self.instantiated_below_import_type_arguments.get_mut() = Default::default();
        *self.variances_of_cycles.get_mut() = Default::default();
        *self.ranks_of_bodiless_initializers.get_mut() = FxHashMap::default();
        *self.variances_of_discarded_visits.get_mut() = FxHashMap::default();
        *self.properties_referenced_before.get_mut() = Default::default();
        *self.imports_referenced_before.get_mut() = Default::default();
        *self.errors_met_by_earlier_files.get_mut() = FxHashMap::default();
        self.declarations_left.get_mut().clear();
        *self.files_that_search_program.get_mut() = Default::default();
        *self.files_that_share_errors.get_mut() = Default::default();
        *self.files_reporting_once.get_mut() = Default::default();
        *self.encounters.get_mut() = Vec::new();
        self.aliases_with_exports_to_resolve = crate::util::ShardedMap::new_in(session);
        *self.unions_awaited.get_mut() = FxHashMap::default();
        *self.generators_compared.get_mut() = FxHashMap::default();
        *self.nodes_deferred_by_later_files.get_mut() = FxHashMap::default();
        *self.circular_constraint_origins_of_transforms.get_mut() = Vec::new();
        *self.late_bound_tables.get_mut() = Vec::new();
        *self.global_errors.get_mut() = Default::default();
        self.exporting_modules = Default::default();
        self.call_diagnostics = ByNodeIndirect::new_in(&no_nodes, session);
        self.decorator_diagnostics = ByNodeIndirect::new_in(&no_nodes, session);
        self.diagnostics_of_re_resolved_calls = ByNodeIndirect::new_in(&no_nodes, session);
        self.key_properties = ByIdIndirect::new_in(session);
        self.distributed_intersections = ByKey::new_in(session);
        self.huge_unions = ByKey::new_in(session);
        self.alias_instantiations = ByKey::new_in(session);
        self.member_layouts = ByKey::new_in(session);
        self.discriminated_unions = ByKey::new_in(session);
        self.release_prototype_links();
    }

    /// `GetGlobalDiagnostics`. Returns the errors that don't belong to a file, sorted and
    /// deduplicated. Call it after all files have been checked.
    pub fn global_errors(&self) -> Vec<(u32, Vec<Vec<u8>>)> {
        if self.files.modules.is_empty() {
            return Vec::new();
        }
        let mut required = self.required_global_types();
        if required.any(|(name, arity)| self.files.get_global_type(name, arity).is_err()) {
            let mut checker = Box::new(self.checker());
            checker.check_required_global_types(None);
            checker.end();
        }
        self.global_errors.lock().iter().cloned().collect()
    }

    /// The global types that `initializeChecker` requests from `getGlobalType` with `reportErrors`,
    /// whether or not anything uses them, each with its type parameter count.
    fn required_global_types(&self) -> impl Iterator<Item = (Atom, usize)> {
        // `getGlobalStrictFunctionType`
        let strict: &[(Atom, usize)] = if self.files.options.strict_bind_call_apply {
            &[(known::CallableFunction, 0), (known::NewableFunction, 0)]
        } else {
            &[]
        };
        let first = [
            (known::IArguments, 0),
            (known::Array, 1),
            (known::Object, 0),
            (known::Function, 0),
        ];
        let last = [
            (known::String, 0),
            (known::Number, 0),
            (known::Boolean, 0),
            (known::RegExp, 0),
        ];
        first.into_iter().chain(strict.iter().copied()).chain(last)
    }

    pub fn checker(&self) -> Checker<'_, 's> {
        self.checker_reusing(None)
    }

    /// Returns a new task and empty caches, for a thread's first checker.
    fn empty_spare(&self) -> Box<Spare<'s>> {
        Box::new(Spare {
            task: Task::new_in(self.session.arena(), &self.types),
            task_facts: Default::default(),
            simplified: Default::default(),
            reduced_unions: Default::default(),
            links: Default::default(),
            signature_links: Default::default(),
            widened_types: Default::default(),
            apparent_types_of_intersections: Default::default(),
            aot_answers: Default::default(),
            spare_of_probes: None,
        })
    }

    /// Returns a new checker. `spare` is what `Checker::into_spare` returned on this thread, and
    /// the new checker reuses its memory.
    pub fn checker_reusing<'p>(&'p self, spare: Option<Box<Spare<'s>>>) -> Checker<'p, 's> {
        let arena = self.session.arena();
        let spare = spare.unwrap_or_else(|| self.empty_spare());

        Checker {
            p: self,
            arena,
            task: spare.task,
            left_frame: None,
            files: self.files,
            modules: &self.files.modules,
            variance_type_parameter: Atom::NONE,
            auto_array_type: self.auto_array_type,
            stack: Vec::new(),
            nearest_resolutions: Default::default(),
            stack_index: Default::default(),
            in_progress: vec![0; 1024],
            in_progress_shift: 54,
            frames: Vec::new(),
            last_enter: EnterOutcome::Entered,
            resolution_start: 0,
            eager: Vec::new(),
            adopting_type_params: Vec::new(),
            private_members: Default::default(),
            early_parameters: Vec::new(),
            cut_parameters: 0,
            loop_values: Vec::new(),
            unmarked_rejections: 0,
            interrupted_barrier: None,
            interrupted_cycle_at: 0,
            non_circular_returns: Vec::new(),
            any_returns_in_resolution: 0,
            comparisons_waiting_for_returns: Vec::new(),
            replaced_any_return_comparisons: Vec::new(),
            array_or_tuple_constraint_requests: Vec::new(),
            mapped_instantiations_in_progress: Vec::new(),
            contextual_binding_patterns: Vec::new(),
            requested_assignment_target: None,
            looked_at_type_node: None,
            late_bound_members: Default::default(),
            late_bound_declarations: Default::default(),
            this_types: Default::default(),
            this_types_in_progress: Vec::new(),
            thisless_members: Default::default(),
            recent_symbol_types: Default::default(),
            flow_type_skips: Default::default(),
            instantiated_symbol_links: Default::default(),
            late_binding: Vec::new(),
            late_binding_by_symbol: Vec::new(),
            declared_names: Vec::new(),
            resolving_members_again: None,
            symbol_names_in_progress: Vec::new(),
            permanently_early_bound: Default::default(),
            declared_members_in_progress: Vec::new(),
            computed_names_in_progress: Vec::new(),
            reporting_nonexistent: Vec::new(),
            checking_end_of: None,
            resolving_aliases_in_reach: Vec::new(),
            declared_index_infos_in_progress: Vec::new(),
            anonymous_members_in_place: Vec::new(),
            union_members_set_in_the_meantime: Vec::new(),
            index_infos_in_instantiation: Vec::new(),
            references_in_resolution: Vec::new(),
            enum_values_in_progress: Vec::new(),
            inheriting: Vec::new(),
            resolving_object_types: Vec::new(),
            base_types_so_far: Vec::new(),
            members_resolved_before_base_types: Vec::new(),
            first_base_types_start: 0,
            resolving_at_base_types: Vec::new(),
            mapped_constraints_in_progress: Vec::new(),
            mapped_props_reentered_through_members: Vec::new(),
            serialization_level: 0,
            flow_type_cache: FlowTypeCache::empty(usize::MAX),
            flow_type_caches_of_resolutions: Vec::new(),
            flow_invocation_count: 0,
            discarded: None,
            non_existent_properties: Default::default(),
            signatures_resolved_with_errors_discarded: Vec::new(),
            expressions_cached_with_errors_discarded: Vec::new(),
            starts_of_discarded_errors: Vec::new(),
            printing_closes_cycles: false,
            printing_floors: Vec::new(),
            untyped_calls: Vec::new(),
            predicate_floors: Vec::new(),
            serialized_types: Default::default(),
            context_free_level: usize::MAX,
            is_resolving_array_mutation: false,
            type_arguments_from_any: 0,
            calls_to_resolve_afresh: None,
            calls_resolved_afresh: Vec::new(),
            found_cycle: false,
            left_a_cycle: false,
            stale_resolutions: Vec::new(),
            cached_in_cycles: Default::default(),
            checked_for_predicates: Default::default(),
            provisional_aliases: Default::default(),
            unpopped_resolutions: Default::default(),
            hides_from_earlier_files: false,
            popped_for_symbol: None,
            circular_before_parameter_symbol: Default::default(),
            parameter_symbol_taken_as_unresolved: None,
            taints: 0,
            incomplete_flow_taints: 0,
            checked_type_references: (None, Vec::new()),
            taints_before_patterns: 0,
            cycles: 0,
            lowest_taint: usize::MAX,
            taints_not_by_circular_returns: 0,
            returns_inferred: 0,
            unsettled_at: Default::default(),
            known_inferences: Default::default(),
            members_filtered_by_tag: Default::default(),
            context_checked_under: Vec::new(),
            function_without_parameter_types: None,
            this_parameters_in_progress: Default::default(),
            this_parameters_without_context: Default::default(),
            initializers_resolved_by_nested_visit: Vec::new(),
            resolved_parameter_types: Default::default(),
            partial_sig_params: Default::default(),
            declared_parameters: Default::default(),
            listed_in_unions: Default::default(),
            types_built_from: Default::default(),
            quick_initializers: Vec::new(),
            initializers_checked_inside: Vec::new(),
            contextual: Default::default(),
            pulls_contextual_types_at: usize::MAX,
            rechecks_at: usize::MAX,
            mode_of_recheck: CheckMode::empty(),
            signature_requests_for_inference: Vec::new(),
            type_only_node: None,
            rechecked_exprs: Default::default(),
            rechecked_members: Default::default(),
            members_checked_in_literal: Vec::new(),
            spare_rechecked: Vec::new(),
            inference_contexts: InferenceContexts::default(),
            instantiation_depth: 0,
            deepest_instantiation: 0,
            instantiation_stack: [TypeId::ERROR; 100],
            outermost_comparison: None,
            instantiation_count: 0,
            instantiations_computed: 0,
            skipped_instantiations: Default::default(),
            keeps_bodies_private: false,
            visited_file_without_exports: None,
            file_with_known_order: None,
            encounters: Vec::new(),
            awaits_evaluations: false,
            is_ahead: false,
            evaluations: Vec::new(),
            waited_for_evaluations: std::time::Duration::ZERO,
            recent_instantiations: Default::default(),
            type_parameters_in: Default::default(),
            recent_composed: Default::default(),
            composed_by_levels: Default::default(),
            instantiated_by_levels: Default::default(),
            recent_with_this: Default::default(),
            recent_const_type_variables: Default::default(),
            recent_walks_outwards: Default::default(),
            recent_derived_sigs: Default::default(),
            known_mapped_prop_types: Default::default(),
            members_in_place_hits: 0,
            members_in_place_hit_at: 0,
            active_mappers: Default::default(),
            limits: 0,
            instantiation_limit_hits: 0,
            limits_in_earlier_files: 0,
            comparisons_of_deeply_nested_types: 0,
            comparisons_after_failed_variances: 0,
            references_of_declared_aliases: Default::default(),
            relations_of_this_task: Default::default(),
            relations_of_query: Default::default(),
            spare_relations_of_query: Vec::new(),
            question_in_progress: None,
            stores_relations_per_task: false,
            constraints_of_this_task: Default::default(),
            constraint_cuts: Default::default(),
            instantiations_in_progress: Vec::new(),
            instantiation_chain: Vec::new(),
            refused_instantiations: Vec::new(),
            leaves_depth_limit_unreported: false,
            answers_lowering: false,
            first_instantiation_count: 0,
            reads_types_alone: false,
            recursive_conditionals: Default::default(),
            refused_instantiations_tried: Default::default(),
            instantiations_spent_on_refused: 0,
            cycles_entered: Default::default(),
            records_cycles_entered: Default::default(),
            keys_of_properties_in_progress: Vec::new(),
            type_param_constraints_in_progress: Vec::new(),
            instantiations_up_to_a_limit: Default::default(),
            members_up_to_a_limit: Default::default(),
            tuples_with_known_length: Default::default(),
            property_types_up_to_a_limit: Default::default(),
            mapped_constraints_up_to_a_limit: Default::default(),
            relations_cut_short: Default::default(),
            enum_relation: Default::default(),
            enum_literal_types: Default::default(),
            task_facts: spare.task_facts,
            relation_sizes: [0; 6],
            relation_entries_for_query: None,
            is_comparing_for_query: false,
            size_refusals_in_queries: 0,
            untainting_events: std::cell::Cell::new(0),
            write_constraints_refused_for_size: Default::default(),
            variances_cut_short: Default::default(),
            variances_taken_of_cycles: Default::default(),
            free_relaters: Vec::new(),
            spare_inferences: Vec::new(),
            reliability: 0,
            in_variance_computation: false,
            is_trial_comparison: false,
            variances_in_progress: Vec::new(),
            variances_marked_empty: Vec::new(),
            suspended_variances: Vec::new(),
            open_variances_of_restart: Vec::new(),
            variance_restarts_ended: 0,
            unfinished_measurements: Vec::new(),
            last_measurement_cycle: MeasurementCycle::default(),
            has_uncommitted_measurement_cycle: false,
            variances_awaiting_commit: Default::default(),
            in_progress_variance_reads: 0,
            assumed_comparisons: Vec::new(),
            decisive_symbols: Vec::new(),
            has_other_assumptions: false,
            measurements_crossed: 0,
            undecided_variances: Vec::new(),
            variances_measured: Vec::new(),
            measured_before_crossing: 0,
            crossed_before_measuring: 0,
            failed_type_argument: 0,
            order_dependent: Default::default(),
            order_dependent_uses: 0,
            simplified: spare.simplified,
            inherited_names: [0; 4],
            inherited_name_set: None,
            cond_distributive_memo: Default::default(),
            indexed_access_constraint_memo: Default::default(),
            relation_too_complex: false,
            current_source_element: None,
            is_type_checked: false,
            #[cfg(feature = "baselines")]
            questions: Default::default(),
            reported: Vec::new(),
            is_checking_in_flow_loop: false,
            check_in_flow_loop: None,
            checked_in_flow_loop: FxHashMap::default(),
            is_printing_declarations: false,
            flow_loop_checks: Vec::new(),
            never_checked: Default::default(),
            never_checked_in_last_file: Vec::new(),
            left_out: Default::default(),
            file_with_early_error: None,
            first_early_error: Default::default(),
            dead_code: Default::default(),
            never_in_progress: Vec::new(),
            reduced_unions: spare.reduced_unions,
            union_members: Default::default(),
            unlisted_intersections: Default::default(),
            class_members_by_name: Default::default(),
            sibling_intersections: None,
            mapped_types_in_progress: Default::default(),
            never_in_progress_from: Vec::new(),
            reverse_mapped_inferences_from: Vec::new(),
            mapped_type_nodes_in_progress: Vec::new(),
            defaults_in_progress: Vec::new(),
            explicit_types_in_progress: Vec::new(),
            identical_base_types_in_progress: Vec::new(),
            names_of_small_numbers: Default::default(),
            names_of_other_numbers: std::cell::RefCell::new(Box::new([(0, Atom::NONE); 256])),
            interface_declarations: Default::default(),
            identical_inherited_properties: Default::default(),
            local_properties: Default::default(),
            modifiers_of_type_parameters: Default::default(),
            symbols_with_identical_type_parameters: Default::default(),
            counted_export_declarations: Default::default(),
            has_class_or_function_declaration: Default::default(),
            flow_containers_of_classes: Default::default(),
            generic_mapped_types_in_progress: Vec::new(),
            circular_type_arguments: Vec::new(),
            mapped_types_with_object_keys: Vec::new(),
            stack_below_generic_mapped_types: 0,
            generic_mapped_types_cut_short: Vec::new(),
            recent_members: Box::new([shape::RecentMembers::NONE; shape::RECENT_MEMBERS]),
            recent_unions: Default::default(),
            recent_orders: Default::default(),
            recent_unreduced_unions: Default::default(),
            unions_of_union_types: Default::default(),
            first_unit_properties: Default::default(),
            last_this_type: None,
            literals_passed_over: Vec::new(),
            any_function_type: Default::default(),
            unions_without_subtypes: Default::default(),
            unrelated_classes: Default::default(),
            grown_unions: Default::default(),
            unions_less_a_member: Default::default(),
            unions_without_member: Default::default(),
            subsets_of_unions: Default::default(),
            unions_with_empty_member: Default::default(),
            unions_with_global_object: Default::default(),
            have_same_members: Default::default(),
            unions_of_large_unions: Default::default(),
            grown_signatures: Default::default(),
            union_members_compared: 0,
            union_calls: Default::default(),
            constraint_stack: Vec::new(),
            instantiation_expressions_in_error: Vec::new(),
            instantiated_by_nested_visits: Vec::new(),
            constraints_marked_circular: Vec::new(),
            circular_constraint_origins: Vec::new(),
            type_arguments_in_instantiation: Vec::new(),
            conditional_constraint_depth: 0,
            deepest_stack: std::cell::Cell::new(0),
            ran_out_of_stack: std::cell::Cell::new(false),
            needs_stack_of_last_round: std::cell::Cell::new(false),
            scopes_inside_exprs: Default::default(),
            containers_inside: Default::default(),
            fns_around: Default::default(),
            this_containers_around: Default::default(),
            spread_indices_of_many: Default::default(),
            functions_typed_with_literals: Default::default(),
            times_cut_short: std::cell::Cell::new(0),
            exprs_by_kind: [None, None],
            alias_declarations: Default::default(),
            shared_indexes: None,
            provisional_shapes: Default::default(),
            provisional: Default::default(),
            early_reads: Default::default(),
            early_reads_serial: 0,
            taint_events: Vec::new(),
            queries_seen_to_allow_caching: Default::default(),
            query_that_forbids_caching: std::cell::Cell::new((usize::MAX, 0)),
            cycle_at: 0,
            limit_at: 0,
            rejected_at: 0,
            aliases_in_tables: Default::default(),
            enclosing_module_specifier: None,
            emit_resolver_links: Default::default(),
            expected: Requested::All,
            declaration_file: None,
            declaration_indent: None,
            has_ambient_context: false,
            suggestions_among_globals: Default::default(),
            checked_leaves: Default::default(),
            links: spare.links,
            signature_links: spare.signature_links,
            reparsed_for_await: None,
            flow_analysis_disabled: Vec::new(),
            inline_level: 0,
            walk_declared: TypeId::NEVER,
            constants_in_evaluation: Default::default(),
            evaluated_initializers: Default::default(),
            evaluations_of_the_moment: 0,
            calls_among_assignments: Default::default(),
            recent_sig_params: Box::new([(SigId(u32::MAX), &[] as &[SigParam]); RECENT_SIGS]),
            recent_sig_type_params: Box::new([(SigId(u32::MAX), &[] as &[TypeId]); RECENT_SIGS]),
            recent_type_params: Box::new(std::array::from_fn(|_| {
                std::cell::Cell::new(((FileId(u32::MAX), TypeParamId(0)), TypeId::UNRESOLVED))
            })),
            recent_this_params: Box::new([const { std::cell::Cell::new(None) }; _]),
            recent_steps: Box::new(std::array::from_fn(|_| {
                std::cell::Cell::new(((FileId(u32::MAX), FnId(0), MapperId::IDENTITY), None))
            })),
            awaiting: Vec::new(),
            last_flow_node: (FileId(u32::MAX), crate::bind::FlowId::NONE, false),
            synthetic_default_import_types: Default::default(),
            union_representatives: Default::default(),
            index_keys_by_prefix: Default::default(),
            modules_with_resolved_exports: Default::default(),
            aliases_without_module_member: Default::default(),
            types_of_properties_under_keys: Default::default(),
            keys_that_name_no_private_member: Default::default(),
            tracked_names: Default::default(),
            late_reference_kinds: Default::default(),
            unused_private_members: Vec::new(),
            unused_imports: Vec::new(),
            imports_referenced_in_later_files: Default::default(),
            widening_contexts: Vec::new(),
            widened_types: spare.widened_types,
            iteration_types_cache: Default::default(),
            member_types_asked: Default::default(),
            iterations_asked: Default::default(),
            generators_compared: Vec::new(),
            measurement_began: std::time::Instant::now(),
            has_variance_claim: None,
            is_contending: false,
            has_ordered_member_types: false,
            declarations_that_escape: None,
            reported_iteration_requests: Vec::new(),
            iife_resolving: Vec::new(),
            any_signature_reads: 0,
            any_signature_read_at: 0,
            flow_loops: Vec::new(),
            reverse_mapped_source_stack: Vec::new(),
            reverse_mapped_target_stack: Vec::new(),
            reverse_expanding: 0,
            flow_memo: Default::default(),
            fixed_length_asked_last: None,
            discriminated: Default::default(),
            implicit_jsx_namespace: None,
            conditional_roots: Default::default(),
            mapped_modifiers_sources: Default::default(),
            recent_mapped_layouts: Default::default(),
            types_of_mapped_props: Default::default(),
            types_of_mapped_props_kept: 0,
            keys_with_mappers: Default::default(),
            recent_function_types: Default::default(),
            shared_declarations: Default::default(),
            shared_declaration_lists: Default::default(),
            uses_by_base_types: Default::default(),
            contextual_properties: Default::default(),
            apparent_types_of_intersections: spare.apparent_types_of_intersections,
            apparent_types_with_this_argument: Default::default(),
            deferred_nodes: Default::default(),
            deferred_type_parameters: Vec::new(),
            unresolved_identifiers: Vec::new(),
            aliases_looked_up: Default::default(),
            withheld_until_the_file_ends: Vec::new(),
            files_with_errors: Default::default(),
            nodes_deferred_in_earlier_files: Default::default(),
            errors_met_in_later_files: Default::default(),
            unions_awaited: Default::default(),
            clones_created: Default::default(),
            sorts_clones_as_met: Default::default(),
            exporting_modules_built: None,
            signatures_resolved_by_walk: 0,
            function_types_resolved_by_walk: Default::default(),
            unions_with_lost_members: 0,
            work_at_last_error: 0,
            alias_targets_reported: Default::default(),
            alias_targets_in_progress: Vec::new(),
            aliases_of_properties: (FileId(u32::MAX), 0, Vec::new()),
            has_import_equals: (FileId(u32::MAX), false),
            is_deferred_node: Default::default(),
            deferred_diagnostics: Vec::new(),
            save_deferred_diagnostics: false,
            is_producing_deferred_diagnostics: false,
            lost_callbacks: Vec::new(),
            node_check_flags: Default::default(),
            within_unreachable_code: false,
            reported_unreachable_nodes: Default::default(),
            renamed_binding_elements_in_types: Vec::new(),
            unvisited_exprs: Vec::new(),
            import_types_with_arguments: Vec::new(),
            names_resolved_on_demand: Vec::new(),
            unvisited_type_nodes: Vec::new(),
            unvisited_initializers: Vec::new(),
            checked_with_contextual_type: Vec::new(),
            contextual_signatures_at_check: Vec::new(),
            call_resolution_errors: None,
            errors_of_provisional_call: None,
            decorators_in_progress: Vec::new(),
            accepted_decorators: Default::default(),
            module_with_every_helper: None,
            recent_alias_targets: Box::new([None; RECENT_ALIASES]),
            global_arrays: [known::Array, known::ReadonlyArray]
                .map(|name| self.files.global_type_of_arity(name, 1)),
            decorator_signatures_in_progress: Vec::new(),
            is_call_re_resolved: false,
            untyped_call_resolved_again: None,
            assigned_parameters: Vec::new(),
            parameters_resolved_as_properties: Vec::new(),
            assigned_from_declarations: Vec::new(),
            reported_in_cycle: Default::default(),
            assigned_unknown: Vec::new(),
            context_checking: ContextChecks::default(),
            contextual_signature_in_check: None,
            last_logical_chain: (FileId(0), ExprId::NONE, crate::bind::Parent::None),
            last_known_truthy_chain: None,
            is_prechecking: false,
            last_nullishness: ((FileId(0), ExprId::NONE), 0),
            context_checked_here: Default::default(),
            in_check_identifier: Vec::new(),
            resolved_meanwhile: Vec::new(),
            calls_with_own_instantiation: Vec::new(),
            last_call_outcome: call::CallOutcome::Chosen,
            is_callee_any: false,
            call_resolution_stack: Vec::new(),
            recursive_call_resolutions: 0,
            resolved_meanwhile_of_class: [0; 256],
            fully_marked: FullyMarked::default(),
            resolutions_marked_circular: Default::default(),
            frames_with_result: Default::default(),
            no_type_resolution: Default::default(),
            signatures_resolved_within: Default::default(),
            resolutions_with_unused_result: 0,
            signature_resolved_in_callee: None,
            signatures_assigned_within: Default::default(),
            min_argument_counts: Default::default(),
            return_types_assigned_within: Default::default(),
            literal_members_assigned_within: Default::default(),
            signature_return_types_assigned_within: Default::default(),
            errors_of_nested_resolutions: Vec::new(),
            restrictive_instantiations: Default::default(),
            unresolved_renamed_params: Default::default(),
            pinned_restrictive_instantiations: Default::default(),
            left_a_renamed_param_unchanged: Default::default(),
            expression_without_query: None,
            prepared: Default::default(),
            last_prepared: (FileId(u32::MAX), FnId::NONE),
            prepared_exprs: (FileId(u32::MAX), Vec::new()),
            stack_base: stack_pointer(),
            stack_limit: 6 << 20,
            stack_limit_of_rings: 6 << 20,
            most_stack_of_rings: 6 << 20,
            has_little_memory: false,
            lacks_stack_of_rings: false,
            is_stack_of_rings_known: false,
            resolution_starts: Vec::new(),
            has_stack_for_questions: false,
            work: 0,
            copies_of_types_by_spread: Default::default(),
            scopes_begun: 0,
            rejected_expressions: OutermostRanges::default(),
            aot_answers: spare.aot_answers,
            spare_of_probes: spare.spare_of_probes,
            side_effect_free: Default::default(),
            augmentation_ranges: Default::default(),
            file_without_augmentation: Default::default(),
            last_class_with_late_property: Default::default(),
            reach_of_augmentations: Default::default(),
            unwind_to: usize::MAX,
            lowest_to_start_over: 0,
            failed_restart_search: FailedRestartSearch::default(),
            unrestartable_ranges: Vec::new(),
            unwound: Vec::new(),
            unwound_at: Default::default(),
            unwound_marked: 0..0,
            circular_when_unwound: Default::default(),
            returns_before_predicates: Vec::new(),
            trap_of_unwound: WORK_TRAP_DISARMED,
            deeper_than_stack: Default::default(),
            unwind_work: 0,
            restart_with: None,
        }
    }
}

bun_core::declare_scope!(SemaCycles, hidden);

/// See `Checker::begin_scope`.
#[must_use]
struct Scope {
    /// `Checker::lowest_taint` of the enclosing scope.
    outer_taint: usize,
    /// `frames.len()` when it began, to compare with `lowest_taint`.
    frames: u32,
    /// `non_cacheable_mark()` when it began, for `end_scope_by_counters`.
    counters: (u64, u64),
    /// `Task::held_back` when it began, for `Stored::since`.
    held_back: u64,
}

#[derive(Copy, Clone)]
struct UnfinishedMeasurement {
    sym: Sym,
    stack_height: usize,
}

#[derive(Copy, Clone, Default)]
struct MeasurementCycle {
    innermost_query: u64,
    stack_height: usize,
}

/// A query that may be circular.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
// With a one-byte tag, a query is written in pieces that a read of the whole has to wait for.
#[repr(u32)]
enum Query {
    Expr(FileId, ExprId),
    /// Never entered. It owns the diagnostics that `getTypeOfExpression` reports for the expression
    /// while a loop is analyzed. Every task that analyzes the loop reports them, and the final
    /// check of the expression, which owns `Expr`, doesn't.
    ExprInFlowLoop(FileId, ExprId),
    Symbol(Sym),
    Declared(Sym),
    Return(FileId, FnId),
    /// `contextuallyCheckFunctionExpressionOrObjectLiteralMethod`: the return type of a contextually
    /// typed function, computed the first time the function is checked. No resolution is pushed for
    /// it, so any caller that requests the return type in the meantime starts its own resolution.
    ReturnAtFirstLook(FileId, FnId),
    /// `TypeSystemPropertyNameResolvedReturnType` of a signature with a `target`. It encloses the
    /// resolution of the declared signature (`Return`) and the instantiation of its result.
    ReturnOfSignature(SigId),
    Shape(TypeId),
    /// `getPropertiesOfUnionOrIntersectionType` of an intersection, whose `Shape` is
    /// `resolveIntersectionTypeMembers`. See `structured_members`.
    Properties(TypeId),
    Bases(Sym),
    /// `TypeSystemPropertyNameResolvedBaseConstructorType`
    BaseConstructor(Sym),
    Constraint(TypeId),
    InferredConstraint(TypeId),
    Call(FileId, ExprId),
    Pat(FileId, PatId),
    /// `getTypeOfSymbol` of a parameter whose name is the pattern. For such a pattern, `Pat` is
    /// `getTypeForVariableLikeDeclaration`, which doesn't push a resolution. Both store in `pat_types`.
    ParameterSymbol(FileId, PatId),
    LiteralProp(FileId, PropId),
    TypeNode(FileId, TypeNodeId),
    /// The type of a property of a mapped type: the mapped type and the property name. `getTypeOfMappedSymbol`
    MappedProp(TypeId, Atom),
    Enum(FileId, EnumMemberId),
    Cond(FileId, TypeNodeId, MapperId),
    /// Asks if a parameter's initializer can be `undefined`.
    InitializerIsUndefined(FileId, ParamId),
    /// `TypeSystemPropertyNameResolvedTypeArguments`
    TypeArguments(TypeId),
    /// `TypeSystemPropertyNameAliasTarget`, around the types that `getTargetOfAliasDeclaration` requests.
    /// The link step finds a cycle that consists only of aliases (`AliasSymbolLinks::circularity`).
    AliasTarget(Sym),
    /// `TypeSystemPropertyNameWriteType` of the accessors whose setter has the annotation at the
    /// node.
    WriteType(FileId, TypeNodeId),
    /// The relation cache entry for two types, keyed by a hash of their printed names, which is the
    /// same in every task. It's never on the stack and only owns the diagnostic of a stack depth
    /// overflow (`error_about_comparison_at_current_node`). The entry of a `MappedProp` gets one
    /// too (`circular_mapped_property`).
    ///
    /// The hash is in halves, because with one field of 8 bytes here two fields of the other variants are read as one, which stalls.
    Comparison(u32, u32),
    /// Never on the stack. A cycle that begins with a measurement is entered through it.
    Variances(Sym),
}

/// Hashes what `#[derive(Hash)]` hashes. Written out so that it's inlined, which drops the `match` where the caller
/// has just built the query.
impl Hash for Query {
    #[inline(always)]
    fn hash<H: Hasher>(&self, state: &mut H) {
        state.write_isize(self.discriminant());
        match *self {
            Query::Expr(file, e) | Query::ExprInFlowLoop(file, e) | Query::Call(file, e) => {
                (file, e).hash(state);
            }
            Query::Symbol(sym)
            | Query::Declared(sym)
            | Query::Bases(sym)
            | Query::BaseConstructor(sym)
            | Query::AliasTarget(sym) => sym.hash(state),
            Query::Return(file, function) | Query::ReturnAtFirstLook(file, function) => {
                (file, function).hash(state);
            }
            Query::ReturnOfSignature(sig) => sig.hash(state),
            Query::Shape(ty)
            | Query::Properties(ty)
            | Query::Constraint(ty)
            | Query::InferredConstraint(ty)
            | Query::TypeArguments(ty) => ty.hash(state),
            Query::Pat(file, pat) | Query::ParameterSymbol(file, pat) => (file, pat).hash(state),
            Query::LiteralProp(file, prop) => (file, prop).hash(state),
            Query::TypeNode(file, node) | Query::WriteType(file, node) => (file, node).hash(state),
            Query::MappedProp(ty, name) => (ty, name).hash(state),
            Query::Enum(file, member) => (file, member).hash(state),
            Query::Cond(file, node, mapper) => (file, node, mapper).hash(state),
            Query::InitializerIsUndefined(file, param) => (file, param).hash(state),
            Query::Comparison(high, low) => (u64::from(high) << 32 | u64::from(low)).hash(state),
            Query::Variances(sym) => sym.hash(state),
        }
    }
}

/// The last number in a `Query`, and a mix of what comes before it. See `Checker::class_in_progress`.
#[derive(Default)]
struct QueryWords {
    earlier: u64,
    last: u32,
}

impl Hasher for QueryWords {
    #[inline(always)]
    fn write_u32(&mut self, word: u32) {
        (self.earlier, self.last) = (self.finish(), word);
    }

    #[inline(always)]
    fn write_isize(&mut self, discriminant: isize) {
        self.write_u32(discriminant as u32);
    }

    fn write(&mut self, bytes: &[u8]) {
        self.write_u32(crate::util::fx_hash(bytes) as u32);
    }

    #[inline(always)]
    fn finish(&self) -> u64 {
        (self.earlier ^ u64::from(self.last)).wrapping_mul(0x9E37_79B9_7F4A_7C15)
    }
}

/// A record that `Mentioned` still has to visit, or has visited.
#[derive(Copy, Clone, PartialEq, Eq, Hash)]
enum Mention {
    Type(TypeId),
    Signature(SigId),
    Mapper(MapperId),
    Components(ComponentsId),
}

/// Searches a record, and the records it references, for a node or symbol of a file that `is_near` accepts. See
/// `Checker::is_reachable_only_by_importers`.
struct Mentioned<'a> {
    is_near: &'a dyn Fn(FileId) -> bool,
    is_found: bool,
    seen: crate::util::FxHashSet<Mention>,
    to_visit: Vec<Mention>,
}

impl Mentioned<'_> {
    fn record(&mut self, record: Mention) {
        if !self.is_found && self.seen.insert(record) {
            self.to_visit.push(record);
        }
    }
}

impl Visitor for Mentioned<'_> {
    fn atom(&mut self, _: Atom) {}
    fn components(&mut self, id: ComponentsId) {
        self.record(Mention::Components(id));
    }
    fn mapper(&mut self, id: MapperId) {
        self.record(Mention::Mapper(id));
    }
    fn sig(&mut self, id: SigId) {
        self.record(Mention::Signature(id));
    }
    fn ty(&mut self, id: TypeId) {
        self.record(Mention::Type(id));
    }
    fn file(&mut self, file: FileId) {
        self.is_found |= (self.is_near)(file);
    }
    fn plain<T: std::hash::Hash + ?Sized>(&mut self, _: &T) {}
}

/// True if tsgo detects a cycle that comes back to `q`. See `Checker::close_ring_from`.
fn is_guarded(q: Query) -> bool {
    !matches!(
        q,
        Query::TypeNode(..) | Query::Cond(..) | Query::InferredConstraint(_)
    )
}

impl Query {
    #[inline(always)]
    fn discriminant(&self) -> isize {
        match self {
            Query::Expr(..) => 0,
            Query::ExprInFlowLoop(..) => 1,
            Query::Symbol(_) => 2,
            Query::Declared(_) => 3,
            Query::Return(..) => 4,
            Query::ReturnAtFirstLook(..) => 5,
            Query::ReturnOfSignature(_) => 6,
            Query::Shape(_) => 7,
            Query::Properties(_) => 8,
            Query::Bases(_) => 9,
            Query::BaseConstructor(_) => 10,
            Query::Constraint(_) => 11,
            Query::InferredConstraint(_) => 12,
            Query::Call(..) => 13,
            Query::Pat(..) => 14,
            Query::ParameterSymbol(..) => 15,
            Query::LiteralProp(..) => 16,
            Query::TypeNode(..) => 17,
            Query::MappedProp(..) => 18,
            Query::Enum(..) => 19,
            Query::Cond(..) => 20,
            Query::InitializerIsUndefined(..) => 21,
            Query::TypeArguments(_) => 22,
            Query::AliasTarget(_) => 23,
            Query::WriteType(..) => 24,
            Query::Comparison(..) => 25,
            Query::Variances(_) => 26,
        }
    }

    fn comparison(hash: u64) -> Query {
        Query::Comparison((hash >> 32) as u32, hash as u32)
    }

    /// Returns the file whose syntax the key refers to, or `None` if the key is a type or a signature.
    #[inline]
    fn file_that_names_it(self) -> Option<FileId> {
        match self {
            Query::AliasTarget(alias) => Some(alias.file),
            Query::WriteType(file, _) => Some(file),
            Query::Cond(..) => None,
            _ => self.syntax(),
        }
    }

    fn syntax(self) -> Option<FileId> {
        match self {
            Query::Expr(file, _)
            | Query::ExprInFlowLoop(file, _)
            | Query::Call(file, _)
            | Query::LiteralProp(file, _)
            | Query::Return(file, _)
            | Query::ReturnAtFirstLook(file, _)
            | Query::Pat(file, _)
            | Query::ParameterSymbol(file, _)
            | Query::InitializerIsUndefined(file, _)
            | Query::TypeNode(file, _)
            | Query::Cond(file, ..)
            | Query::Enum(file, _) => Some(file),
            Query::Symbol(sym)
            | Query::Declared(sym)
            | Query::Bases(sym)
            | Query::BaseConstructor(sym)
            | Query::Variances(sym) => Some(sym.file),
            Query::ReturnOfSignature(_)
            | Query::Shape(_)
            | Query::Properties(_)
            | Query::Constraint(_)
            | Query::InferredConstraint(_)
            | Query::MappedProp(..)
            | Query::TypeArguments(_)
            | Query::AliasTarget(_)
            | Query::WriteType(..)
            | Query::Comparison(..) => None,
        }
    }
}

bitflags::bitflags! {
    /// `CheckMode`. `CheckModeNormal` is `empty()`.
    #[derive(Copy, Clone, PartialEq, Eq, Debug)]
    struct CheckMode: u8 {
        const CONTEXTUAL = 1 << 0;
        const INFERENTIAL = 1 << 1;
        const SKIP_CONTEXT_SENSITIVE = 1 << 2;
        const SKIP_GENERIC_FUNCTIONS = 1 << 3;
        const REST_BINDING_ELEMENT = 1 << 5;
        const TYPE_ONLY = 1 << 6;
        const FORCE_TUPLE = 1 << 7;
    }
}

bitflags::bitflags! {
    /// `ContextFlags`
    #[derive(Copy, Clone, PartialEq, Eq)]
    struct ContextFlags: u8 {
        const SIGNATURE = 1 << 0;
        const NO_CONSTRAINTS = 1 << 1;
        const SKIP_BINDING_PATTERNS = 1 << 3;
    }
}

/// `ContextualInfo`
#[derive(Copy, Clone)]
struct ContextualInfo {
    file: FileId,
    node: ExprId,
    /// `None` for `pushCachedContextualType` of a node without a contextual type.
    t: Option<TypeId>,
    is_cache: bool,
    /// See `Checker::are_literals_around_pushed`.
    are_literals_around_pushed: Option<bool>,
}

/// `InferenceContextInfo`
struct InferenceContextInfo {
    file: FileId,
    node: ExprId,
    /// `None` for `pushInferenceContext(node, nil)`. Boxed because it's moved back and forth
    /// between here and the code that works on it.
    context: Option<Box<infer::Inference>>,
}

/// Whose type `Checker::note_checked_again_with_assigned_type` is about.
#[derive(Copy, Clone, PartialEq, Eq)]
enum CheckedAgain {
    Variable,
    Property,
    /// `getTypeOfAccessors` returned the error type and assigned nothing.
    GetterInProgress,
}

/// `inferenceContextInfos`
#[derive(Default)]
struct InferenceContexts {
    infos: Vec<InferenceContextInfo>,
    /// Indexes into `infos` from `SEARCHED_ONE_BY_ONE` on, lowest first.
    higher: FxHashMap<(FileId, ExprId), smallvec::SmallVec<[u32; 1]>>,
}

impl InferenceContexts {
    const SEARCHED_ONE_BY_ONE: usize = 64;

    #[inline]
    fn push(&mut self, info: InferenceContextInfo) {
        if self.infos.len() >= Self::SEARCHED_ONE_BY_ONE {
            self.note_place_of(info.file, info.node);
        }
        self.infos.push(info);
    }

    #[inline]
    fn pop(&mut self) -> Option<InferenceContextInfo> {
        let info = self.infos.pop()?;
        if self.infos.len() >= Self::SEARCHED_ONE_BY_ONE {
            self.forget_highest_place_of(info.file, info.node);
        }
        Some(info)
    }

    #[cold]
    #[inline(never)]
    fn note_place_of(&mut self, file: FileId, node: ExprId) {
        let places = self.higher.entry((file, node)).or_default();
        places.push(self.infos.len() as u32);
    }

    #[cold]
    #[inline(never)]
    fn forget_highest_place_of(&mut self, file: FileId, node: ExprId) {
        if let Some(places) = self.higher.get_mut(&(file, node)) {
            places.pop();
            if places.is_empty() {
                self.higher.remove(&(file, node));
            }
        }
    }

    /// True if a search of `infos` would take long.
    #[inline]
    fn are_many(&self) -> bool {
        self.infos.len() > Self::SEARCHED_ONE_BY_ONE
    }

    /// Returns the highest index of `node` among those from `SEARCHED_ONE_BY_ONE` on.
    fn highest_place_of(&self, file: FileId, node: ExprId) -> Option<usize> {
        let places = self.higher.get(&(file, node))?;
        Some(*places.last()? as usize)
    }

    /// Returns the lowest index of `node`.
    fn lowest_place_of(&self, file: FileId, node: ExprId) -> Option<usize> {
        let mut lower = self.infos.iter().take(Self::SEARCHED_ONE_BY_ONE);
        let found = lower.position(|it| it.file == file && it.node == node);
        found.or_else(|| Some(*self.higher.get(&(file, node))?.first()? as usize))
    }
}

impl std::ops::Deref for InferenceContexts {
    type Target = [InferenceContextInfo];
    #[inline]
    fn deref(&self) -> &[InferenceContextInfo] {
        &self.infos
    }
}

impl std::ops::DerefMut for InferenceContexts {
    #[inline]
    fn deref_mut(&mut self) -> &mut [InferenceContextInfo] {
        &mut self.infos
    }
}

/// The result of an `enter` call.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
enum EnterOutcome {
    Entered,
    /// Out of time, stack or depth, or a cycle that tsgo detects, defers or never runs into.
    Rejected,
}

/// `Checker.currentNode`
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum CurrentNode {
    Expr(FileId, ExprId),
    TypeNode(FileId, TypeNodeId),
    Node(FileId, Node),
}

/// An entry of `Checker::stack`.
#[derive(Copy, Clone, PartialEq, Eq)]
struct FrameId {
    at: usize,
    /// `QueryFrame::serial`
    serial: u64,
}

struct FlowTypeCacheOfResolution {
    owner: FrameId,
    types: FxHashMap<(FileId, ExprId), TypeId>,
}

/// `c.flowTypeCache`, for the loop back edge being traversed.
struct FlowTypeCache {
    types: FxHashMap<(FileId, ExprId), TypeId>,
    /// `stack.len()` when that traversal began, or `usize::MAX` if no back edge is being traversed.
    depth: usize,
    /// Nothing else stores these types, so what follows from one isn't stored either, from this index of `stack` up.
    /// It's `depth`, or the frame above the resolution whose types these are (`FlowTypeCacheOfResolution`).
    taints_from: usize,
}

impl FlowTypeCache {
    fn empty(depth: usize) -> Self {
        let types = FxHashMap::default();
        Self {
            types,
            depth,
            taints_from: depth,
        }
    }
}

/// The fields are private to this module, so taking a mark away from a frame takes `FullyMarked` too.
mod marks {
    use super::QueryFrame;
    use super::task::RangesInProgress;
    use crate::util::SharedSort;
    use smallvec::SmallVec;
    use std::ops::Range;

    /// What `mark_tainted_from` sets on a `QueryFrame`.
    #[derive(Copy, Clone, Default)]
    pub(super) struct Marks {
        /// A query it made re-entered an entry below it.
        tainted: bool,
        /// Its diagnostics are dropped because the result depends on a cycle, a speculative evaluation
        /// or a provisional type, and will be recomputed.
        drops_reported: bool,
    }

    /// The frames that have both marks because `mark_tainted_from` gave them to every frame from one up, and those
    /// that `taint_from` has marked in the same way.
    #[derive(Default)]
    pub(super) struct FullyMarked {
        with_both_marks: RangesInProgress,
        tainted_by_incomplete_flow: RangesInProgress,
        /// The frames in `tainted_by_incomplete_flow` that aren't marked, in ascending order: their positions and serial
        /// numbers.
        left_out: Vec<(usize, u64)>,
        /// The same for those that are no longer left out. The next call that marks frames from there or below marks them.
        to_mark: Vec<(usize, u64)>,
        /// No frame below this position is tainted.
        lowest_tainted: usize,
        /// No frame below this position has `incomplete_flow`.
        lowest_incomplete_flow: usize,
    }

    impl Marks {
        #[inline]
        pub(super) fn both() -> Self {
            Self {
                tainted: true,
                drops_reported: true,
            }
        }

        #[inline]
        pub(super) fn tainted(self) -> bool {
            self.tainted
        }

        #[inline]
        pub(super) fn drops_reported(self) -> bool {
            self.drops_reported
        }

        pub(super) fn drop_reported(&mut self) {
            self.drops_reported = true;
        }

        pub(super) fn clear_tainted(&mut self, fully_marked: &mut FullyMarked) {
            self.tainted = false;
            fully_marked.with_both_marks.clear();
            fully_marked.tainted_by_incomplete_flow.clear();
            fully_marked.left_out.clear();
            fully_marked.to_mark.clear();
        }

        pub(super) fn set_drops_reported(&mut self, drops: bool, fully_marked: &mut FullyMarked) {
            if self.drops_reported && !drops {
                fully_marked.with_both_marks.clear();
            }
            self.drops_reported = drops;
        }
    }

    impl FullyMarked {
        /// Gives both marks to every frame from `from` up that isn't known to have them.
        pub(super) fn mark_from(&mut self, frames: &mut [QueryFrame], from: usize) {
            let mut unmarked: SmallVec<[Range<usize>; 2]> = SmallVec::new();
            (self.with_both_marks).add_from(frames, from, |new| unmarked.push(new));
            for new in unmarked {
                for frame in &mut frames[new] {
                    frame.marks = Marks::both();
                }
            }
            self.lowest_tainted = self.lowest_tainted.min(from);
        }

        /// Marks every frame from `from` up that isn't known to be marked, except those that `is_left_out` is true of. Call
        /// `end_leaving_out_from` when it's no longer true of one of them.
        pub(super) fn taint_by_incomplete_flow_from(
            &mut self,
            frames: &mut [QueryFrame],
            from: usize,
            is_left_out: impl Fn(usize) -> bool,
        ) {
            let taint = |frame: &mut QueryFrame| {
                frame.marks.tainted = true;
                frame.incomplete_flow = true;
            };
            while let Some(&(at, serial)) = self.left_out.last() {
                if let Some(frame) = frames.get_mut(at)
                    && frame.serial == serial
                {
                    if at < from || is_left_out(at) {
                        break;
                    }
                    taint(frame);
                }
                self.left_out.pop();
            }
            while let Some(&(at, serial)) = self.to_mark.last() {
                if let Some(frame) = frames.get_mut(at)
                    && frame.serial == serial
                {
                    if at < from {
                        break;
                    }
                    if is_left_out(at) {
                        let behind = self.left_out.partition_point(|it| it.0 < at);
                        self.left_out.insert(behind, (at, serial));
                    } else {
                        taint(frame);
                    }
                }
                self.to_mark.pop();
            }
            let mut unmarked: SmallVec<[Range<usize>; 2]> = SmallVec::new();
            (self.tainted_by_incomplete_flow).add_from(frames, from, |new| unmarked.push(new));
            let highest = self.left_out.last().copied();
            let known = self.left_out.len();
            for at in unmarked.into_iter().rev().flatten() {
                if is_left_out(at) {
                    self.left_out.push((at, frames[at].serial));
                } else {
                    taint(&mut frames[at]);
                }
            }
            if (self.left_out.get(known)).is_some_and(|&lowest| Some(lowest) < highest) {
                self.left_out.shared_sort_unstable();
            }
            self.lowest_tainted = self.lowest_tainted.min(from);
            self.lowest_incomplete_flow = self.lowest_incomplete_flow.min(from);
        }

        /// True if a frame from `from` up may be left out.
        #[inline]
        pub(super) fn may_leave_out_from(&self, from: usize) -> bool {
            self.left_out.last().is_some_and(|last| last.0 >= from)
        }

        /// Call when no frame from `from` up is left out any longer.
        pub(super) fn end_leaving_out_from(&mut self, frames: &[QueryFrame], from: usize) {
            let is_on_stack = |&(at, serial): &(usize, u64)| {
                (frames.get(at)).is_some_and(|frame: &QueryFrame| frame.serial == serial)
            };
            while self.to_mark.last().is_some_and(|last| !is_on_stack(last)) {
                self.to_mark.pop();
            }
            let first = self.left_out.partition_point(|it| it.0 < from);
            for left_out in self.left_out.drain(first..).filter(is_on_stack) {
                let behind = self.to_mark.partition_point(|it| it.0 < left_out.0);
                self.to_mark.insert(behind, left_out);
            }
        }

        pub(super) fn taint(&mut self, frames: &mut [QueryFrame], at: usize) {
            frames[at].marks.tainted = true;
            self.lowest_tainted = self.lowest_tainted.min(at);
        }

        /// Returns the position of the outermost tainted frame. A frame that's pushed as tainted is above a tainted one.
        pub(super) fn outermost_tainted(&mut self, frames: &[QueryFrame]) -> Option<usize> {
            let above = frames.get(self.lowest_tainted..).unwrap_or_default();
            let tainted = above.iter().position(|frame| frame.marks.tainted);
            self.lowest_tainted = tainted.map_or_else(
                || self.lowest_tainted.max(frames.len()),
                |at| self.lowest_tainted + at,
            );
            tainted.map(|_| self.lowest_tainted)
        }

        /// Returns the position of the outermost frame that has `incomplete_flow`. A frame that's pushed with it is above
        /// another one.
        pub(super) fn outermost_with_incomplete_flow(
            &mut self,
            frames: &[QueryFrame],
        ) -> Option<usize> {
            let above = frames
                .get(self.lowest_incomplete_flow..)
                .unwrap_or_default();
            let found = above.iter().position(|frame| frame.incomplete_flow);
            self.lowest_incomplete_flow = found.map_or_else(
                || self.lowest_incomplete_flow.max(frames.len()),
                |at| self.lowest_incomplete_flow + at,
            );
            found.map(|_| self.lowest_incomplete_flow)
        }
    }
}
use marks::{FullyMarked, Marks};

/// How many entries of `Checker::stack` are searched before `StackIndex` is brought up to date.
const FRAMES_BEFORE_INDEX: usize = 64;

/// Positions on `Checker::stack`, in ascending order, for searches that would go through most of it.
#[derive(Default)]
struct StackIndex {
    /// `is_resolution`
    resolutions: Vec<usize>,
    /// `has_members_in_place_before_result`
    with_members_in_place: Vec<usize>,
    /// How many entries were on the stack when it was last brought up to date.
    len: usize,
    /// `QueryFrame::serial` of the innermost query at that time. A query pushed since has a higher one.
    innermost: u64,
}

impl StackIndex {
    /// Looks at the entries that were pushed since the last time.
    fn bring_up_to_date(
        &mut self,
        frames: &[QueryFrame],
        is_resolution: impl Fn(usize) -> bool,
        has_members_in_place: impl Fn(usize) -> bool,
    ) {
        let innermost = frames.last().map_or(0, |frame| frame.serial);
        if innermost == self.innermost && frames.len() == self.len {
            return;
        }
        let bottom = &frames[..self.len.min(frames.len())];
        let kept = bottom.partition_point(|frame| frame.serial <= self.innermost);
        for positions in [&mut self.resolutions, &mut self.with_members_in_place] {
            positions.truncate(positions.partition_point(|&at| at < kept));
        }
        self.resolutions
            .extend((kept..frames.len()).filter(|&at| is_resolution(at)));
        (self.with_members_in_place)
            .extend((kept..frames.len()).filter(|&at| has_members_in_place(at)));
        self.len = frames.len();
        self.innermost = innermost;
    }

    fn first_resolution_from(&self, from: usize, height: usize) -> usize {
        let at = self.resolutions.partition_point(|&at| at < from);
        self.resolutions.get(at).copied().unwrap_or(height)
    }

    fn has_members_in_place(&self, positions: std::ops::Range<usize>) -> bool {
        let at = (self.with_members_in_place).partition_point(|&at| at < positions.start);
        (self.with_members_in_place.get(at)).is_some_and(|at| *at < positions.end)
    }
}

/// Ranges of source text, none of which is inside another one. In ascending order of their starts, and so of their ends.
#[derive(Default)]
struct OutermostRanges(Vec<(FileId, u32, u32)>);

impl OutermostRanges {
    fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    fn clear(&mut self) {
        self.0.clear();
    }

    /// Returns how many of the ranges `is_before` is true of.
    fn count_before(&self, is_before: impl Fn((FileId, u32)) -> bool) -> usize {
        (self.0).partition_point(|&(file, start, _)| is_before((file, start)))
    }

    /// True if the range of text from `start` to `end` is inside one of the ranges.
    fn contains(&self, (file, start, end): (FileId, u32, u32)) -> bool {
        // Of the ranges that don't start behind `start`, the last one ends last.
        let outer = self.0[..self.count_before(|it| it <= (file, start))].last();
        outer.is_some_and(|outer| outer.0 == file && end <= outer.2)
    }

    fn add(&mut self, range: (FileId, u32, u32)) {
        if self.contains(range) {
            return;
        }
        let (file, start, end) = range;
        let at = self.count_before(|it| it < (file, start));
        let mut from_here = self.0[at..].iter();
        let behind = from_here.position(|it| it.0 != file || end < it.2);
        let inside = behind.unwrap_or(self.0.len() - at);
        self.0.drain(at..at + inside);
        self.0.insert(at, range);
    }
}

/// See `Checker::cached_in_cycles`.
#[derive(Copy, Clone)]
enum CachedInCycle {
    Expr(ExprId),
    /// A member of an object literal.
    Member(PropId),
}

/// Whether a `Query::Expr` or a `Query::LiteralProp` has read members from `anonymous_members_in_place`.
#[derive(Copy, Clone, PartialEq, Eq)]
enum InPlaceMembers {
    /// Also if there's no next visit, see `note_members_in_place_read_above`.
    Unread,
    Read,
    /// Because of `note_checked_again_with_assigned_type`.
    ReadAndCheckedAgain,
}

/// Metadata for an entry of `Checker::stack`.
#[derive(Copy, Clone)]
struct QueryFrame {
    /// A number unique to this query.
    serial: u64,
    /// `instantiation_depth` when it was pushed.
    entry_depth: u32,
    marks: Marks,
    /// It `is_resolution`, and is part of a cycle of resolutions. See `mark_cycle_from`.
    circular: bool,
    /// The length of `Checker::reported` when it was pushed. Later entries belong to it.
    reported_from: u32,
    /// Its index in `Checker::in_progress`.
    class: u32,
    /// What `Checker::in_progress` held for its class when it was pushed: the next entry of the class further down.
    next_of_class: u32,
    /// `typeResolutionHasProperty`: this checker has cached a result for the same query since the frame was pushed.
    has_result: bool,
    /// Non-cacheable because an incomplete flow-loop type was read (`taint_from`).
    incomplete_flow: bool,
    /// It's a `Query::Expr`, and a nested visit of the expression has stored its type since the
    /// frame was pushed. Every later visit is a cache hit, which reports nothing.
    is_stored_by_nested_visit: bool,
    /// `checkExpression` doesn't store anything, and the next visit sees whatever members exist by then, so no
    /// type is stored here either if they were read.
    in_place_members: InPlaceMembers,
    /// The next visit gets another type for a name that was read under it. See `note_unassigned_type`.
    has_read_unassigned_type: bool,
    /// The next visit doesn't report it again. See `keep_errors_about_unassigned_type`.
    keeps_reported: bool,
    /// Something was reported while it was the innermost one.
    has_reported: bool,
    /// An error in another file than the visited one was discarded while it was the innermost one. The check of that file reports
    /// it, so it has to get there again.
    has_lost_error_of_other_file: bool,
    /// It's `left_frame`, and something that was reported under it hadn't been discarded when it was left.
    is_left_with_errors: bool,
    /// `getNarrowableTypeForReference` reached `isConstraintPosition` under it, so whether the
    /// constraints are substituted depends on the check mode and the contextual type. See `is_rechecked`.
    may_substitute_constraints: bool,
    /// It's the `Query::Expr` under which `getQuickTypeOfExpression` runs. That isn't a
    /// `checkExpression`, so `c.currentNode` doesn't change.
    is_quick_type: bool,
    /// `Checker::current_source_element` when it was pushed.
    source_element: Option<CurrentNode>,
    /// `Task::held_back` when it was pushed, for `Stored::since`.
    held_back: u64,
}

#[cfg(test)]
impl QueryFrame {
    fn for_test(serial: u64) -> QueryFrame {
        QueryFrame {
            serial,
            entry_depth: 0,
            marks: Marks::default(),
            circular: false,
            reported_from: 0,
            class: 0,
            next_of_class: 0,
            has_result: false,
            incomplete_flow: false,
            is_stored_by_nested_visit: false,
            in_place_members: InPlaceMembers::Unread,
            has_read_unassigned_type: false,
            keeps_reported: false,
            has_reported: false,
            has_lost_error_of_other_file: false,
            is_left_with_errors: false,
            may_substitute_constraints: false,
            is_quick_type: false,
            source_element: None,
            held_back: 0,
        }
    }
}

/// Which diagnostics of a file `check_file` computes.
#[derive(Copy, Clone, PartialEq, Eq)]
pub enum Requested {
    /// `GetSyntacticDiagnostics`: the diagnostics of the parser and the scanner.
    Syntactic,
    /// The same, for a caller that then requests the types it needs, as typescript-eslint and tsgolint do,
    /// and doesn't read diagnostics. A file that `has_types_that_depend_on_order` is checked in full, as
    /// under `All`. If it's too large for control flow analysis (TS2563), that check turns the analysis off
    /// one block at a time and stores the types of everything else before any rule requests them.
    Types,
    /// `GetDeclarationDiagnostics` alone. The declaration transformer queries the checker only about what the file exports.
    Declaration,
    /// `GetSyntacticDiagnostics`, `getBindAndCheckDiagnostics` and `GetDeclarationDiagnostics`.
    All,
    /// `Syntactic`, and every diagnostic of class `EarlyError`. It computes no type.
    EarlyErrors,
}

/// The ancestors of a node at which `conditional_flow_type_of_type` finds nothing.
#[derive(Clone, Copy)]
struct FlowTypeSkip {
    /// The highest of them, or the node itself.
    below: Node,
    /// The highest type node among them. `NONE` if there's none.
    node: TypeNodeId,
    /// True if an odd number of them are parameters.
    flips_variance: bool,
}

const RECENT_THISLESS_MEMBERS: usize = 128;

const NO_MEMBER: Sym = Sym {
    file: FileId(u32::MAX),
    id: crate::bind::SymbolId::NONE,
};

struct ThislessMembers {
    known: FxHashMap<Sym, bool>,
    recent: [(Sym, bool); RECENT_THISLESS_MEMBERS],
}

impl Default for ThislessMembers {
    fn default() -> Self {
        ThislessMembers {
            known: FxHashMap::default(),
            recent: [(NO_MEMBER, false); RECENT_THISLESS_MEMBERS],
        }
    }
}

impl ThislessMembers {
    #[inline]
    #[allow(clippy::trivially_copy_pass_by_ref)]
    fn get(&mut self, member: &Sym) -> Option<&bool> {
        let recent = &mut self.recent[member.id.idx() % RECENT_THISLESS_MEMBERS];
        if recent.0 != *member {
            *recent = (*member, *self.known.get(member)?);
        }
        Some(&recent.1)
    }

    fn insert(&mut self, member: Sym, is_thisless: bool) {
        self.recent[member.id.idx() % RECENT_THISLESS_MEMBERS] = (member, is_thisless);
        self.known.insert(member, is_thisless);
    }

    fn retain(&mut self, is_kept: impl FnMut(&Sym, &mut bool) -> bool) {
        self.recent = [(NO_MEMBER, false); RECENT_THISLESS_MEMBERS];
        self.known.retain(is_kept);
    }

    fn len(&self) -> usize {
        self.known.len()
    }
}

const RECENT_SYMBOL_TYPES: usize = 512;

#[derive(Copy, Clone)]
struct RecentSymbolType {
    symbol: Sym,
    /// `View::snapshot_of` the symbol's file when it was looked up.
    snapshot: u32,
    /// `RecentSymbolTypes::visit` at that time.
    visit: u32,
    ty: TypeId,
}

/// FOR SPEED. What `Program::symbol_types` has returned for symbols of files that the task isn't visiting. It returns the
/// same again during the visit, as long as the task sees the same commits in the symbol's file.
struct RecentSymbolTypes {
    entries: Box<[RecentSymbolType; RECENT_SYMBOL_TYPES]>,
    /// Counts the visits, from 1 on.
    visit: u32,
}

impl Default for RecentSymbolTypes {
    fn default() -> Self {
        let free = RecentSymbolType {
            symbol: NO_MEMBER,
            snapshot: 0,
            visit: 0,
            ty: TypeId::NEVER,
        };
        RecentSymbolTypes {
            entries: Box::new([free; RECENT_SYMBOL_TYPES]),
            visit: 1,
        }
    }
}

impl RecentSymbolTypes {
    fn begin_visit(&mut self) {
        self.visit += 1;
    }

    #[inline]
    fn index_of(symbol: Sym) -> usize {
        let mixed = symbol.id.0 ^ symbol.file.0.wrapping_mul(0x9E37_79B1);
        mixed as usize % RECENT_SYMBOL_TYPES
    }

    #[inline]
    fn get(&self, symbol: Sym, snapshot: u32) -> Option<TypeId> {
        let entry = &self.entries[Self::index_of(symbol)];
        let is_known =
            entry.symbol == symbol && entry.snapshot == snapshot && entry.visit == self.visit;
        is_known.then_some(entry.ty)
    }

    #[inline]
    fn put(&mut self, symbol: Sym, snapshot: u32, ty: TypeId) {
        self.entries[Self::index_of(symbol)] = RecentSymbolType {
            symbol,
            snapshot,
            visit: self.visit,
            ty,
        };
    }

    fn forget(&mut self, symbol: Sym) {
        self.entries[Self::index_of(symbol)].visit = 0;
    }
}

// The fields are laid out as declared: small ones that most accesses touch first, where x86-64 reaches them with a
// one-byte offset.
#[repr(C)]
pub struct Checker<'p, 's> {
    files: &'p Files<'s>,
    modules: &'s [ModuleCell<'s>],
    pub p: &'p Program<'s>,
    /// The arena of the thread that runs the task. It's for the records the task creates, which may
    /// be published. Everything else that a task allocates is on the regular heap.
    pub arena: &'s Arena,
    /// The lowest index given to `mark_tainted_from` since the innermost `begin_scope`.
    lowest_taint: usize,
    /// Number of circular queries.
    cycles: u64,
    deepest_stack: std::cell::Cell<usize>,
    /// How many times `error_at_current_node` had nothing to report since `check_file` began. The
    /// computation in progress at that point isn't cached.
    limits: u64,
    ran_out_of_stack: std::cell::Cell<bool>,
    /// True if the task was discarded where another one would have started over (`starts_over_from_lower`).
    needs_stack_of_last_round: std::cell::Cell<bool>,
    /// The task that this checker runs. Every access to a `Buffered` or `FileLocal` table takes it
    /// as an argument because it owns the write buffer.
    task: Task<'s>,
    /// For each class, the position of its innermost entry of `stack`, plus one. 0: the class is empty, and a query
    /// of it isn't in progress. `QueryFrame::next_of_class` leads on to the other entries of the class.
    /// It has no fewer classes than `stack` has entries (`grow_classes_in_progress`): a chain of functions whose
    /// results are inferred is a stack as deep as the chain is long, and every question goes through a class.
    in_progress: Vec<u32>,
    /// The class of a query is what is left of its hash behind a shift by this much.
    in_progress_shift: u32,
    /// For each class of calls, the position of its innermost entry of `resolved_meanwhile`, plus one. As `in_progress`
    /// and `QueryFrame::next_of_class`.
    resolved_meanwhile_of_class: [u32; 256],
    /// See `union_property`.
    union_members: union_property::UnionMembers<'p>,
    /// See check/sibling_intersections.rs. `Some` while `reduced_members` filters a union.
    sibling_intersections: Option<shape::SiblingIntersections<'p>>,
    union_calls: unions::UnionCalls,
    /// A 256-bit filter of the property names of `Object`, `Function`, `CallableFunction` and
    /// `NewableFunction`. A name whose bit is clear isn't one of them. All zero means it isn't built yet.
    pub(super) inherited_names: [u64; 4],
    /// The names themselves, to check a name whose bit is set. `None` if it isn't built yet, or if the members
    /// of one of the four types aren't stored, so that looking up a name in that type resolves them again.
    pub(super) inherited_name_set: Option<crate::util::FxHashSet<Atom>>,
    /// The spans of `task.file` that `checkSourceFile` never visits. The passes that iterate over
    /// all nodes of a kind do visit them.
    never_checked: std::cell::RefCell<Vec<(u32, u32)>>,
    /// `never_checked` as it was when the check of the last file ended. Kept in a compile build.
    never_checked_in_last_file: Vec<(u32, u32)>,
    /// `number_name` of each index, or `NONE` if it hasn't been requested.
    names_of_small_numbers: std::cell::RefCell<Vec<Atom>>,
    /// The numbers asked for last among the others, by their bits, each with its name.
    names_of_other_numbers: std::cell::RefCell<Box<[(u64, Atom); 256]>>,
    /// `membersAndExportsLinks`, keyed by container and side.
    late_bound_members: late_bound::LateBoundSides,
    /// `symbolNodeLinks.Get(decl).resolvedSymbol != nil`: the declarations that `lateBindMember`
    /// has bound, for the containers in `late_binding`.
    late_bound_declarations: crate::util::FxHashSet<(FileId, crate::bind::Decl)>,
    /// `has_this_type` of an interface.
    this_types: FxHashMap<Sym, bool>,
    /// See `is_thisless_for_this_mapper`.
    thisless_members: ThislessMembers,
    recent_symbol_types: RecentSymbolTypes,
    /// See `skip_ancestors_without_flow_constraint`.
    flow_type_skips: FxHashMap<(FileId, Node), FlowTypeSkip>,
    /// `links.resolvedType` of instantiated symbols, by target and mapper. Only contains the ones that differ from what
    /// the target's type gives. See `link_of_instantiated_symbol`.
    instantiated_symbol_links: FxHashMap<Sym, Vec<(MapperId, TypeId)>>,
    /// The sides for which `resolveDeclaredMembers` or `resolveAnonymousTypeMembers` assigned
    /// `earlySymbols` at the request of a computed name that was being bound for `late_binding_by_symbol`.
    /// No outer call assigns the members again, so no type of the container gets the late-bound members.
    permanently_early_bound: crate::util::FxHashSet<(Sym, ClassSide)>,
    flow_type_cache: FlowTypeCache,
    /// `NodeCheckFlagsTypeChecked` on the name of a property access, until the end of the check of its
    /// file: `true` if its 2339 has been created, `false` if only the callback that exists may
    /// create it.
    non_existent_properties: FxHashMap<(FileId, ExprId), bool>,
    /// Those of `c.typeToStringNodebuilder`.
    serialized_types: print::SerializedTypes,
    /// The `module` and `exports` symbols whose entry was left there.
    unpopped_resolutions: crate::util::FxHashSet<Sym>,
    /// The task has resolved `module` or `exports` where the check of an earlier file may be the first to. That check has to
    /// get there itself (`leave_without_pop`), so each commit of the task counts as one that found an error in the files
    /// that it stores under. See `View::hides`.
    hides_from_earlier_files: bool,
    /// The binding elements that got their type from `reportCircularityError` while
    /// `links.resolvedType` of their parameter's symbol, which `is_resolved_on_request`, was still
    /// nil. A default in the pattern reads them while that symbol is being resolved.
    circular_before_parameter_symbol: crate::util::FxHashSet<(FileId, PatId)>,
    /// Results of rechecks with nothing pushed, which are the same for any caller. Keyed by
    /// expression, and by member of an object literal or JSX attribute.
    rechecked_exprs: FxHashMap<(FileId, ExprId), TypeId>,
    rechecked_members: FxHashMap<(FileId, PropId), TypeId>,
    /// The members that a recheck of an object literal in progress has checked with a result that isn't valid for every
    /// caller, with the serial number of the frame of that check and the type. See `check_of_literal_around`.
    members_checked_in_literal: Vec<((FileId, PropId), u64, TypeId)>,
    /// The types that `type_of_mapped_prop` found in `Program::mapped_prop_types`, keyed by what
    /// decides which entry it reads: the mapped type in the property's source, the property's mapper
    /// and its name. It isn't a `Recent` because the properties of a union of a hundred `Omit<..>`
    /// are read in turn, over and over, and there are more of them than a `Recent` has slots.
    known_mapped_prop_types: FxHashMap<(TypeId, MapperId, Atom), TypeId>,
    /// Only in a task that commits. The comparisons that succeed because a nested comparison was `TernaryMaybe`, for
    /// two deeply nested types or at 100 levels. Another task may get a different result, and in `Program::relations`
    /// the first result would win for every task. See `known_relation`. It lives as long as the task, like
    /// everything the task has derived from it. Also the comparisons that replace a failure that's published already,
    /// those during which a type was inferred from a body (`returns_inferred`), and in every task those that got the
    /// error type from a circular type resolution.
    relations_of_this_task: FxHashMap<relate::Key, u8>,
    /// What the comparison that answers a question of `aot::Queries` has settled: see `Relater::is_for_query`. Empty otherwise.
    relations_of_query: FxHashMap<relate::Key, u8>,
    spare_relations_of_query: Vec<FxHashMap<relate::Key, u8>>,
    question_in_progress: Option<relate::Question>,
    /// The same for base constraints that were cut short, or that follow from one that was. Where
    /// the cut happens depends on how deep the computation was when it reached the type. See
    /// `known_constraint`.
    constraints_of_this_task: FxHashMap<TypeId, (Option<TypeId>, bool)>,
    /// The results withheld from `Program::instantiations` because `instantiate` returned the error
    /// type at a limit, each with the serial number of the mapper's activation and a flag that's
    /// true if `limits` changed. While the mapper is active, no path to the limit is taken twice
    /// (`activeTypeMappersCaches`). The next caller hits the limit itself. An entry stored while no mapper was active has
    /// the number 0 and serves every caller until the end of the task.
    instantiations_up_to_a_limit: FxHashMap<(TypeId, MapperId), (u32, TypeId, Option<u64>)>,
    /// The members of the references whose index infos were instantiated up to the limit, where they can't be stored.
    /// `ObjectFlagsMembersResolved` is set at any limit, so the next request reports nothing.
    members_up_to_a_limit: FxHashMap<TypeId, shape::Built<'p>>,
    /// See `type_of_tuple_length`. The instantiations that their members take are counted already.
    tuples_with_known_length: crate::util::FxHashSet<TypeId>,
    /// The types of the properties that were requested past 5,000,000 instantiations: `links.resolvedType`.
    property_types_up_to_a_limit: FxHashMap<(Atom, TypeId, MapperId), TypeId>,
    /// The same for `mapped_constraint`: tsgo assigns `constraintType` at any depth, and each level of `Partial<Partial<..>>`
    /// requests that of the next one twice. If `limits` changed, the number is that of the outermost activation, and
    /// otherwise 0.
    mapped_constraints_up_to_a_limit: FxHashMap<(FileId, TypeNodeId, MapperId), (u32, TypeId, u64)>,
    /// The same for the results of `check_type_related_to` and of `variances_of` during which `cuts` changed.
    relations_cut_short: FxHashMap<relate::Key, (u64, bool)>,
    /// `enumRelation`, keyed by the source and target symbols.
    enum_relation: FxHashMap<(Sym, Sym), bool>,
    /// `enumLiteralTypes` and `enumNaNLiteralTypes`, keyed by the enum symbol and the value.
    enum_literal_types: FxHashMap<(Sym, crate::types::EnumValue), TypeId>,
    /// The arguments of `Checker::write_constraint` for which the answer is the error type, for no other reason than such a refusal.
    write_constraints_refused_for_size: crate::util::FxHashSet<(TypeId, TypeId, u16)>,
    variances_cut_short: FxHashMap<Sym, (u64, &'s [u8])>,
    /// The variances of cycles that this task has taken from another one.
    variances_taken_of_cycles: FxHashMap<Sym, &'s [u8]>,
    /// The index of each symbol in `Task::order_dependent_variances`.
    order_dependent: FxHashMap<Sym, u32>,
    /// `resolvedConstraintOfDistributive`. `None` is `noConstraintType`.
    cond_distributive_memo: FxHashMap<TypeId, Option<TypeId>>,
    /// `IndexedAccessType.resolvedConstraint`, with `TypeLinks::restrictive_resets` when its computation began. `None`
    /// is `noConstraintType`.
    indexed_access_constraint_memo: FxHashMap<TypeId, (Option<TypeId>, u32)>,
    interface_declarations: FxHashMap<Sym, std::rc::Rc<errors_heritage::InterfaceDeclarations>>,
    /// What `check_inherited_properties_are_identical` has answered for an interface.
    identical_inherited_properties: FxHashMap<Sym, bool>,
    local_properties: FxHashMap<TypeId, std::rc::Rc<errors_heritage::LocalProperties>>,
    modifiers_of_type_parameters: std::cell::RefCell<FxHashMap<(Sym, TypeId), Flags>>,
    symbols_with_identical_type_parameters: crate::util::FxHashSet<Sym>,
    /// For `check_namespace_merge_order`: whether a class or a function is among the declarations of a symbol.
    has_class_or_function_declaration: FxHashMap<Sym, bool>,
    flow_containers_of_classes: FxHashMap<(FileId, ClassId), shape::FlowContainers>,
    /// For `check_external_module_exports`: how many declarations of an exported symbol count as duplicates.
    counted_export_declarations: FxHashMap<Sym, usize>,
    /// `unionOfUnionTypes`, for `UnionReductionSubtype`: the lower id first.
    unions_of_union_types: FxHashMap<(TypeId, TypeId), TypeId>,
    /// The unions in which `removeSubtypes` has compared every member with every other and removed none, and whether
    /// primitives were compared too.
    unions_without_subtypes: FxHashMap<TypeId, bool>,
    unrelated_classes: unions::UnrelatedClasses,
    grown_unions: FxHashMap<TypeId, unions::Growth>,
    unions_less_a_member: FxHashMap<TypeId, unions::Loss>,
    /// The rest of a union by the union and the member that was removed.
    unions_without_member: FxHashMap<(TypeId, TypeId), TypeId>,
    /// `isTypeSubsetOfUnion` of unions of `unions::MANY_MEMBERS` or more.
    subsets_of_unions: FxHashMap<(TypeId, TypeId), bool>,
    /// `isEmptyObjectType` of unions of `unions::MANY_MEMBERS` or more, asked while the members of no type were being resolved.
    unions_with_empty_member: FxHashMap<TypeId, bool>,
    /// Whether a union of `unions::MANY_MEMBERS` or more has the global `Object`.
    unions_with_global_object: FxHashMap<TypeId, bool>,
    /// Whether two different unions of `unions::MANY_MEMBERS` or more have the same members.
    have_same_members: FxHashMap<(TypeId, TypeId), bool>,
    /// `unionOfUnionTypes`, for `UnionReductionLiteral`, where one of the two has `unions::MANY_MEMBERS` or more: the lower id first.
    unions_of_large_unions: FxHashMap<(TypeId, TypeId), TypeId>,
    /// The same for the signature of a union of function types: the signature that combines one fewer, and the one more.
    grown_signatures: FxHashMap<SigId, (SigId, SigId)>,
    /// `spread_indices` of the array literals and the calls with many elements or arguments.
    spread_indices_of_many: FxHashMap<(FileId, ExprId), Option<(usize, usize)>>,
    /// The first function in each object literal whose signature requests the literal's type.
    /// See `check_containing_object_literal_cached`.
    functions_typed_with_literals: FxHashMap<(FileId, ExprId), Option<FnId>>,
    /// Non-cacheable query results, kept for reuse while the computation that made them
    /// non-cacheable is in flight. See `cache_provisionally`.
    provisional: FxHashMap<Query, Provisional>,
    /// Results of early reads of parameters, kept until the outermost query ends. See `remember_early_read`.
    early_reads: FxHashMap<Query, EarlyRead>,
    /// The serial number of that query.
    early_reads_serial: u64,
    aliases_in_tables: errors_declaration_emit::AliasesInTables,
    /// `cachedTypes[CachedTypeKindSyntheticType]`, keyed by a module's type. True if the cached
    /// type has a synthetic `default`.
    synthetic_default_import_types: FxHashMap<TypeId, bool>,
    /// By a union: the index of the constituent whose property list names the properties of the union, or `u32::MAX`
    /// if the lists of all constituents do. See `constituents_naming_properties`.
    union_representatives: FxHashMap<TypeId, u32>,
    /// Keyed by the address of a `shape::Resolved` with many index signatures.
    index_keys_by_prefix: FxHashMap<usize, unions::PatternsByPrefix<'p>>,
    /// `moduleSymbolLinks.resolvedExports != nil`, for the modules for which `getExportsOfModuleWorker` asks for types.
    /// See `resolve_exports_of_module`.
    modules_with_resolved_exports: crate::util::FxHashSet<Sym>,
    /// The aliases that `resolve_exports_for_missing_member` has run for.
    aliases_without_module_member: crate::util::FxHashSet<Sym>,
    /// By a holder and a union of keys that each name a property of it: the declared types of those properties, each
    /// once. An element access that reads under the union narrows each of them by its own flow.
    types_of_properties_under_keys: FxHashMap<(TypeId, TypeId), std::sync::Arc<[TypeId]>>,
    /// A receiver and a union of keys of which none names a private member: `mark_property_as_referenced` has nothing
    /// to mark for them, wherever the access stands.
    keys_that_name_no_private_member: crate::util::FxHashSet<(TypeId, TypeId)>,
    /// `Resolve` with `isUse` in `trackComputedName` and `trackExistingEntityName`, by the file it
    /// starts from: the scope, the name and the meaning. `check_unused` of that file resolves it
    /// again.
    tracked_names: FxHashMap<FileId, Vec<(crate::bind::ScopeId, Atom, SymFlags)>>,
    /// `Program::reference_kinds` of the symbols that it has no room for, by file: those of a leaf that's parsed when
    /// it's checked (`Files::parse_leaf`). Only the task that checks such a file resolves the names in it.
    late_reference_kinds: std::cell::RefCell<FxHashMap<FileId, Vec<u8>>>,
    /// `iterationTypesCache`, keyed by the type and `IterationUse::cache_flags`. The flag is true
    /// if tsgo has the entry too (`iterable_types`).
    iteration_types_cache: FxHashMap<(TypeId, u8), (symbols::Iter3, bool)>,
    /// The instantiated function types that the visit of a file has asked for, each with the number of requests that
    /// this map and the next two had noted before (`requests_noted`). See `note_member_type_asked`.
    member_types_asked: FxHashMap<TypeId, u32>,
    /// The same for the types whose iteration types the visit has asked for. See `note_iteration_asked`.
    iterations_asked: FxHashMap<TypeId, u32>,
    /// The same for the generators whose type the visit has compared with their return type annotation. See
    /// `note_generator_compared`.
    generators_compared: Vec<(FileId, FnId, u32)>,
    /// When the outermost measurement in progress began, and whether it has a claim. See `commit::Contenders`.
    measurement_began: std::time::Instant,
    has_variance_claim: Option<Sym>,
    /// The measurement in progress has called `contend_for_variances`.
    is_contending: bool,
    /// `is_asked_no_earlier` has answered from the three during the visit.
    has_ordered_member_types: bool,
    /// `declarations_that_escape` of the file being checked, once it's needed.
    declarations_that_escape: Option<Vec<(u32, crate::bind::SymbolId)>>,
    /// The aliases in the file being checked that were resolved by the lookup of a name that isn't a
    /// reference. `true` if `addDiagnostic` discarded the errors.
    aliases_looked_up: FxHashMap<Sym, bool>,
    /// The files in which this task has found an error since its last commit, and those that a commit stores under while
    /// the task `hides_from_earlier_files`. See `View::hides`.
    files_with_errors: crate::util::FxHashSet<FileId>,
    /// What the task adds to `Program::nodes_deferred_by_later_files` when it commits.
    nodes_deferred_in_earlier_files: crate::util::FxHashSet<(FileId, ExprId)>,
    /// What the task adds to `Program::errors_met_by_earlier_files` when it commits.
    errors_met_in_later_files: FxHashMap<(FileId, u32), (u32, bool)>,
    /// What the task adds to `Program::unions_awaited` when it commits.
    unions_awaited: FxHashMap<TypeId, u32>,
    /// What the task adds to `Program::encounters` when it commits.
    encounters: Vec<Encounter>,
    /// The clones of type parameters that the walk of the visited file has met: which of the types that
    /// `note_signatures_resolved` has noted has them, by number.
    clones_created: FxHashMap<TypeId, u32>,
    /// See `members_as_met`.
    sorts_clones_as_met: std::cell::Cell<bool>,
    /// What the task makes `Program::exporting_modules` with the commit that follows a file. See `exporting_modules`.
    exporting_modules_built: Option<std::sync::Arc<errors_declaration_emit::ExportingModules>>,
    /// The number of types that `note_signatures_resolved` has noted in the walk of the visited file.
    signatures_resolved_by_walk: u32,
    /// The function types among them.
    function_types_resolved_by_walk: crate::util::FxHashSet<TypeId>,
    /// The number of unions with a member that can't be awaited that were awaited.
    unions_with_lost_members: u32,
    /// `work` at the last error since the last commit. `files_with_errors` has the files of the frames in progress then.
    work_at_last_error: u64,
    /// The aliases that `check_target_of_alias_symbol` has reported on since `check_file` began:
    /// `aliasSymbolLinks.aliasTarget != nil`, or `resolveAlias` is in progress.
    alias_targets_reported: crate::util::FxHashSet<Sym>,
    is_deferred_node: crate::util::FxHashSet<ExprId>,
    /// `nodeLinks.flags` for the file being checked.
    node_check_flags: FxHashMap<Node, u8>,
    /// `reportedUnreachableNodes` for the file being checked.
    reported_unreachable_nodes: crate::util::FxHashSet<StmtId>,
    /// `discriminatedContextualTypes`: the result of `discriminate_once` for an object literal or a JSX
    /// element and a union, if it's final.
    discriminated: FxHashMap<(FileId, ExprId, TypeId), TypeId>,
    /// The last file for which `jsx_namespace_at` went through the implicit import, and the result.
    implicit_jsx_namespace: Option<(FileId, Option<Sym>)>,
    /// Caches a `ConditionalRoot` per conditional type node, once the types of its check and extends nodes are final.
    conditional_roots: FxHashMap<(FileId, TypeNodeId), mapped::ConditionalRoot>,
    /// The settled results of `mapped_modifiers_source`.
    mapped_modifiers_sources: FxHashMap<(FileId, TypeNodeId), Option<(TypeId, bool)>>,
    /// For an object type and the modifiers of a mapped type over its keys, such a mapped type. See `build_mapped_shape`.
    recent_mapped_layouts: instantiate::Recent,
    /// For a mapped type and a union of its keys, the types of those properties. See `keep_types_of_mapped_props`.
    types_of_mapped_props: FxHashMap<(TypeId, TypeId), std::rc::Rc<[Option<TypeId>]>>,
    /// The length of all lists in `types_of_mapped_props` together.
    types_of_mapped_props_kept: usize,
    /// For a mapped type with an `as` clause, each key and the mapper that includes it. See `get_index_type_for_mapped_type`.
    keys_with_mappers: FxHashMap<TypeId, Vec<(TypeId, MapperId)>>,
    /// The most recent results of `uninstantiated_function_type`, by their first declaration.
    recent_function_types: instantiate::Recent,
    /// The results of `shared_declarations_of` that have one symbol, and those that have several.
    shared_declarations: FxHashMap<mapped::DeclaredProp, SharedProps<'s>>,
    shared_declaration_lists: crate::util::FxHashSet<SharedProps<'s>>,
    /// The settled results of `use_of_type_arguments_by_base_types`.
    uses_by_base_types: FxHashMap<Sym, shape::UseByBaseTypes>,
    /// See `contextual_property_of_value`.
    contextual_properties: FxHashMap<(TypeId, Atom, Option<TypeId>), Option<TypeId>>,
    /// `cachedTypes[CachedTypeKindApparentType]`, keyed by the intersection and a different `this` argument.
    apparent_types_with_this_argument: FxHashMap<(TypeId, TypeId), TypeId>,
    /// The functions whose entry in `Program::context_checked` this checker wrote or tried to
    /// write. See `is_context_checked`.
    context_checked_here: crate::util::FxHashSet<(FileId, crate::hir::FnId)>,
    /// The parameters of instantiated signatures, by index, whose `links.resolvedType` is assigned.
    /// `sig_params` computes the types of all parameters at once. See
    /// `note_parameter_types_resolved`.
    resolved_parameter_types: crate::util::FxHashSet<(SigId, u32)>,
    /// The `sig_params_with_first` lists that are missing a type, each with the number of
    /// parameters before the first one without a type.
    partial_sig_params: FxHashMap<SigId, (usize, &'p [SigParam])>,
    /// Pairs of a type and a union for which `is_empty_intersection` has looked up every property
    /// name of the type in the union, and the results are stored.
    listed_in_unions: crate::util::FxHashSet<(TypeId, TypeId)>,
    /// The results of `is_type_built_from`.
    types_built_from: FxHashMap<(TypeId, TypeId), bool>,
    /// The results of `declared_parameter` for all parameters of a function, once `is_declared_parameter_settled`.
    declared_parameters: FxHashMap<(FileId, FnId), &'p [SigParam]>,
    /// `cachedTypes[CachedTypeKindRestrictiveInstantiation][t] == t`: the conditional types that
    /// `getRestrictiveInstantiation` has returned.
    restrictive_instantiations: crate::util::FxHashSet<TypeId>,
    /// The type parameters that `getUniqueTypeParameters` renamed and whose constraint hasn't been
    /// requested since (`tp.constraint == nil`). They have no constraint declaration, so
    /// `getRestrictiveTypeParameter` returns such a type parameter unchanged.
    unresolved_renamed_params: crate::util::FxHashSet<TypeId>,
    /// `cachedTypes[CachedTypeKindRestrictiveInstantiation]` for the types in which a renamed type
    /// parameter was left unchanged. The entry stays when the constraint is requested later.
    pinned_restrictive_instantiations: crate::util::FxHashMap<TypeId, TypeId>,
    /// Functions whose context `prepare_enclosing` has already prepared.
    prepared: crate::util::FxHashSet<(FileId, FnId)>,
    /// The derived parts of signatures.
    signature_links: signature_links::SignatureLinks,
    /// The functions that a build leaves out of the executable, which `check_file` does not check.
    left_out: aot::LeftOutOfCheck<'p>,
    /// `deferredNodes` of the file being checked, an ordered set.
    deferred_nodes: std::collections::VecDeque<ExprId>,
    /// See `is_type_reference_checked`: the file, and a bit for each of its type nodes.
    checked_type_references: (Option<FileId>, Vec<u64>),
    /// A file, and which of its expressions `prepare_ancestors` has processed.
    prepared_exprs: (FileId, Vec<bool>),
    exprs_by_kind: [Option<(FileId, std::sync::Arc<hir::ExprsByKind>)>; 2],
    /// `symbols_of_alias_declarations` of the last file that was asked about.
    alias_declarations:
        std::cell::RefCell<Option<(FileId, std::sync::Arc<errors_aliases::AliasDeclarations>)>>,
    /// Of the large file whose parts several checkers ask about.
    shared_indexes: Option<(FileId, std::sync::Arc<shared_indexes::SharedIndexes<'s>>)>,
    /// See `provisional_shape`, which returns a reference to one and pushes the next.
    provisional_shapes: crate::util::memory::LocalVec<shape::Resolved<'s>>,
    /// The innermost resolution that was in progress at the rejection. The frame at `unwind_to`
    /// resolves it and starts over.
    restart_with: Option<Restart>,
    /// The `errorNode` of the comparison that began while no query or instantiation was in progress
    /// and hasn't ended yet. See `begin_comparison`.
    outermost_comparison: Option<Option<(FileId, u32, u32)>>,
    /// `resolved_signature` resolves the calls in this range of a file as if they had never been
    /// resolved, and doesn't store the results. See `context_free_type_of_freshly_resolved_call`.
    calls_to_resolve_afresh: Option<(FileId, u32, u32)>,
    /// Where `add_diagnostic` stores a diagnostic it discards.
    discarded: Option<sink::Reported>,
    /// `simplifiedForReading` and `simplifiedForWriting`.
    simplified: [shortcuts::TypeMap<TypeId>; 2],
    dead_code: aot::DeadCodeRanges,
    /// `c.flowInvocationCount`
    flow_invocation_count: u64,
    /// The height of `inference_contexts` while `getContextFreeTypeOfExpression` or
    /// `report_discarded_errors_of` rechecks an expression. Diagnostics reported then are kept.
    context_free_level: usize,
    /// See `resolve_array_mutation`.
    is_resolving_array_mutation: bool,
    /// How often a type argument was `any` because the contextual type of the call was.
    type_arguments_from_any: u64,
    /// How many cycles `mark_cycle_from` has left unmarked because of `eager`. If it grows during a
    /// walk of a loop, tsgo doesn't make that walk. See `Flow::Loop` in `flow_type`.
    unmarked_rejections: u64,
    /// The index and the serial of the outermost barrier in progress that a cycle hasn't been marked for, and the serial of the
    /// innermost frame at the last such cycle.
    interrupted_barrier: Option<(usize, u64, u64)>,
    /// The last query at which a cycle wasn't marked because of `is_interrupted_since`.
    interrupted_cycle_at: u64,
    /// The index in `stack` from which a query counts as in progress.
    resolution_start: usize,
    /// Number of times frames were marked non-cacheable for any reason except `mark_tainted_by_pattern_from`.
    taints: u64,
    /// How many of those, and of `cycles`, come from `taint_from`.
    incomplete_flow_taints: u64,
    /// `taints` when the first entry of `contextual_binding_patterns` was pushed, or `u64::MAX` if
    /// the innermost frame was non-cacheable then.
    taints_before_patterns: u64,
    /// The height of `stack` at which `getContextualType` finds nothing pushed. There, the contextual
    /// types recorded by call resolution (`arg_contexts`) aren't read, and an argument's contextual type
    /// comes from the parameters of `links.resolvedSignature`. A query entered above that height is
    /// evaluated normally, so its cached result doesn't depend on the caller. `usize::MAX` means nowhere.
    pulls_contextual_types_at: usize,
    /// The height of `stack` at which `checkExpression` isn't memoized. There, an expression is rechecked, and its
    /// cached type is neither read nor replaced. See `get_type_of_expression_after_check`. `usize::MAX` means nowhere.
    rechecks_at: usize,
    /// How many instantiations missed every cache.
    instantiations_computed: u64,
    /// What `skip_instantiation_of_function` has added to `instantiation_count`.
    skipped_instantiations: instantiate::SkippedInstantiations,
    /// See `keep_bodies_private`.
    keeps_bodies_private: bool,
    /// The visited file, if no other task gets to its declarations. See `is_created_after_in_file`.
    visited_file_without_exports: Option<FileId>,
    /// See `knows_order_of_creation`.
    file_with_known_order: Option<FileId>,
    /// See `wait_for_evaluations`.
    awaits_evaluations: bool,
    /// See `infer_ahead`.
    is_ahead: bool,
    /// What the task has entered in `commit::Evaluations`.
    evaluations: Vec<commit::OwnEvaluation>,
    /// How long the checker has waited for evaluations of other tasks.
    waited_for_evaluations: std::time::Duration,
    /// How many times a request for members got the members in place. That covers a re-entered query that
    /// `has_members_in_place`, `has_no_members_in_place`, and a provisional result that follows from any of
    /// them. Each one also counts in `cycles`, so no other memo stores what follows from it. tsgo doesn't mark
    /// anything there. What tsgo assigns once, no matter what's in progress, is stored here as well: `compose`
    /// (`resolveObjectTypeMembers`), `resolve_type_arguments` (`getTypeArguments`) and
    /// `instantiate_index_infos` (`resolveAnonymousTypeMembers`). Otherwise n type references that each need a
    /// member of the others are resolved n! times.
    members_in_place_hits: u64,
    /// `work` at the last of them.
    members_in_place_hit_at: u64,
    /// How many times `instantiate` returned the error type at a limit.
    instantiation_limit_hits: u64,
    /// The sum of `limits` at the end of each file that `check_file` has finished.
    limits_in_earlier_files: u64,
    /// How many comparisons were `TernaryMaybe` because both types were deeply nested (`isDeeplyNestedType`).
    /// That depends on the comparisons in progress and on the order in which the types were created.
    comparisons_of_deeply_nested_types: u64,
    /// The type references and tuple types that `normalized` has made from deferred ones in declarations of aliases
    /// without type parameters, since the visit of the file began. The number is `scopes_begun` when it last did. See
    /// `is_among_declared_aliases`.
    references_of_declared_aliases: FxHashMap<TypeId, u64>,
    /// How many times a base constraint was cut short, or an entry of `constraints_of_this_task` was read.
    constraint_cuts: std::cell::Cell<u64>,
    /// `Relation.size()`, indexed by `relate::Relation`: the entries of `relations` that this task has
    /// stored. The entries from files that a single checker would have checked earlier aren't counted.
    relation_sizes: [i32; 6],
    /// How many times `refuse_cross_product_of_two_unions` has left the task as it is.
    size_refusals_in_queries: u64,
    /// How many times a partial result was used (`close_cycle_above`) or a limit was reported at the current node. Neither
    /// taints, because tsgo caches what follows from them. `Task::held_back` counts them too, but depends on other tasks.
    untainting_events: std::cell::Cell<u64>,
    /// Counts requests for the variances of a symbol that is still being measured.
    in_progress_variance_reads: u64,
    /// The comparisons that the outermost measurement assumed to hold, because it was measuring the variances that decide
    /// them.
    assumed_comparisons: Vec<(TypeId, TypeId)>,
    /// The symbols whose variances did more in that measurement than to let a comparison hold.
    decisive_symbols: Vec<Sym>,
    /// True if that measurement assumed anything else.
    has_other_assumptions: bool,
    /// Counts what makes the measurement of one symbol depend on that of another that's still in progress: reads of its
    /// variances, and comparisons of its marker types.
    measurements_crossed: u64,
    /// The variances that the task was discarded for, because no earlier file had decided them.
    undecided_variances: Vec<Sym>,
    /// How many times variances in `order_dependent` were used.
    order_dependent_uses: u64,
    /// Mapped types whose members are being resolved. See `has_base_type_in_progress`.
    mapped_types_in_progress: smallvec::SmallVec<[TypeId; 4]>,
    /// How many pairs of members `removeSubtypes` has compared.
    union_members_compared: u64,
    /// `enclosing_scope_of_expr` for the contents of these expressions.
    scopes_inside_exprs: std::cell::RefCell<FxHashMap<(FileId, ExprId), crate::bind::ScopeId>>,
    /// How often the native stack ran low, or a result of `relations_cut_short` or `variances_cut_short` was read.
    times_cut_short: std::cell::Cell<u64>,
    /// `work` when `cycles` was last incremented, when `limits` was, and when a query was last
    /// rejected by `bailed_out`. `QueryFrame::serial` is `work` when the frame was pushed, so the
    /// event happened since then if the value is at least the serial number.
    cycle_at: u64,
    limit_at: u64,
    rejected_at: u64,
    suggestions_among_globals: errors::SuggestionsAmongGlobals,
    /// `work` at the last of them.
    any_signature_read_at: u64,
    last_prepared: (FileId, FnId),
    /// The stack pointer when the checker was created, and how far below that it may go.
    stack_base: usize,
    stack_limit: usize,
    /// The same for what can't start over (`starts_over_from_lower`).
    stack_limit_of_rings: usize,
    /// What `stack_limit_of_rings` is raised to for the rest of a file, if a ring in it fits (`raise_stack_limit_of_rings`).
    most_stack_of_rings: usize,
    /// True if `raise_stack_limit_of_rings` has been called for this file.
    is_stack_of_rings_known: bool,
    /// See `set_has_little_memory`.
    has_little_memory: bool,
    /// There's no more stack for a ring than for anything else, so the last round restarts where a shorter stack ends. Also true
    /// in every round of a process with little memory.
    lacks_stack_of_rings: bool,
    /// See `note_resolution_start`. The heights rise.
    resolution_starts: Vec<ResolutionStart>,
    /// The thread has `most_stack_of_rings` twice: `begin_stack_of_question`.
    has_stack_for_questions: bool,
    /// Number of queries made so far.
    pub work: u64,
    /// `get_spread_type(EMPTY_OBJECT, right, readonly)` at rank 0 without a symbol, by `(right, readonly)`. See
    /// `can_keep_copies_of_types_by_spread` and `mark_of_what_a_copy_by_spread_read`.
    copies_of_types_by_spread: FxHashMap<(TypeId, bool), TypeId>,
    /// Number of `begin_scope` calls so far for a result that's permanent once stored. It excludes
    /// the calls for a memo that evicts entries, like `FlowMemo::types_with_facts`, which begins
    /// another scope for the same question without computing anything new.
    scopes_begun: u64,
    /// `is_side_effect_free` of the binary expressions with a long chain of binary expressions on their left.
    side_effect_free: std::cell::RefCell<FxHashMap<(FileId, ExprId), bool>>,
    /// The last class that `may_have_accessors` was asked about, and the answer.
    last_class_with_late_property: std::cell::Cell<Option<(FileId, ClassId, bool)>>,
    /// The ranges of the outermost `declare module "m"` and `declare global` of these files, and of their namespaces and
    /// enums that other files declare too, in order.
    augmentation_ranges: std::cell::RefCell<FxHashMap<FileId, Box<[hir::TextRange]>>>,
    /// The last file that `is_in_augmentation` was asked about and that has none.
    file_without_augmentation: std::cell::Cell<Option<FileId>>,
    /// The last file that `is_in_augmentation` was asked about and that has some, the start of the first one, and the end
    /// of the last one.
    reach_of_augmentations: std::cell::Cell<Option<(FileId, u32, u32)>>,
    /// Set when a query was rejected for lack of stack. `enter` rejects every query while `stack` is
    /// higher than this. `usize::MAX` if no query was rejected. See `starts_over_from_lower`.
    unwind_to: usize,
    /// The height of `stack` above the innermost query that waits in `retry_too_deep_query`. What starts over is
    /// looked for from here up.
    lowest_to_start_over: usize,
    failed_restart_search: FailedRestartSearch,
    /// From the bottom up. They don't overlap.
    unrestartable_ranges: Vec<UnrestartableRange>,
    /// The queries that the waiting ones in `retry_too_deep_query` unwound. For tsgo they're in progress.
    unwound: Vec<UnwoundQuery>,
    /// The position in `unwound`. A query that gets back to one of them from a full stack is part of a ring that needs more
    /// stack than there is.
    unwound_at: crate::util::FxHashMap<Query, usize>,
    /// The positions in `unwound` that were marked circular last.
    unwound_marked: std::ops::Range<usize>,
    /// The resolutions that were circular when they were unwound. They are when they start over too.
    circular_when_unwound: crate::util::FxHashSet<Query>,
    /// The heights of `stack` where `resolve_return_type_before_predicate` resolves a return type.
    returns_before_predicates: Vec<usize>,
    /// `work_trap` if it's set for what was unwound alone. Only an `enter` of what may start over is about that.
    trap_of_unwound: u64,
    /// Those whose retry failed. They're rejected until the end of `check_file`, like the `rejected_expressions`.
    deeper_than_stack: crate::util::FxHashSet<Query>,
    /// `work` of the next `enter` while unwinding. That `enter` takes the slow path (`work_trap`).
    unwind_work: u64,
    /// The entries most recently found in `Program::members`, indexed by the low bits of the key.
    recent_members: Box<[shape::RecentMembers<'p>; shape::RECENT_MEMBERS]>,
    /// The most recent final results of `sig_params` and `sig_type_params`, indexed by the low bits
    /// of the signature id.
    recent_sig_params: Box<[(SigId, &'p [SigParam]); RECENT_SIGS]>,
    recent_sig_type_params: Box<[(SigId, &'p [TypeId]); RECENT_SIGS]>,
    /// The most recent results of `type_param`, indexed by the low bits of the type parameter's number.
    recent_type_params: Box<[std::cell::Cell<((FileId, TypeParamId), TypeId)>; RECENT_TYPE_PARAMS]>,
    /// The most recent results of `this_param`, indexed by the low bits of the symbol's number.
    recent_this_params: Box<[std::cell::Cell<Option<(Sym, TypeId)>>; RECENT_THIS_PARAMS]>,
    /// The most recent results of `steps_of_sig_mapper` for functions with type parameters, indexed by the low bits of
    /// the mapper id.
    recent_steps: Box<[std::cell::Cell<instantiate::Steps>; RECENT_SIGS]>,
    checked_leaves: errors::CheckedLeaves,
    /// The tainted frame that `leave` popped last, for `cache_provisionally`.
    left_frame: Option<QueryFrame>,
    /// See check/unlisted_intersections.rs.
    unlisted_intersections: shape::UnlistedIntersections<'p>,
    /// `Some`: the next call of `related` answers a question of `aot::Queries`, which no check of the program asks, with this much `relationCount`.
    relation_entries_for_query: Option<i32>,
    /// The last file of a build in which `check_file` found an early error.
    file_with_early_error: Option<FileId>,
    /// The first of those errors in the text: its message, and the offset where it starts.
    first_early_error: (Vec<u8>, u32),
    /// The output `get_declaration_diagnostics` leaves for `checked`.
    declaration_file: Option<Vec<u8>>,
    /// `reparseTopLevelAwait`: the statements of that file that end up in an await context. Sorted.
    /// Computed on first use.
    reparsed_for_await: Option<Vec<StmtId>>,
    /// The diagnostics `resolveCall` has just reported. `resolved_signature` takes them, and stores
    /// them only together with the entry of `calls`.
    call_resolution_errors: Option<Vec<Reported>>,
    decorators_in_progress: Vec<decorators::DecoratorInProgress>,
    /// The decorators of the visited file that were checked with nothing in progress, and without an error.
    accepted_decorators: crate::util::FxHashSet<(FileId, ExprId)>,
    /// The last `tslib` for which `emit_helpers_has_every_helper` was true.
    module_with_every_helper: Option<Sym>,
    /// The aliases that `resolve_alias_ex` most recently resolved from the tables alone, each with its target, indexed by
    /// the low bits of the alias's number.
    recent_alias_targets: Box<[Option<(Sym, Sym)>; RECENT_ALIASES]>,
    /// `globalArrayType` and `globalReadonlyArrayType`
    global_arrays: [Option<Sym>; 2],
    decorator_signatures_in_progress: Vec<(FileId, DecoratorOwner)>,
    flow_memo: flow::FlowMemo,
    aot_answers: aot::KeptAnswers,
    /// The derived parts of conditional and mapped types, and the aliases of types.
    links: links::TypeLinks,
    emit_resolver_links: errors_declaration_emit::EmitResolverLinks,
    /// See `shortcuts::task_fact`.
    task_facts: shortcuts::TaskFacts,
    /// `resolvedReducedType` of a union, once the answer for every member is final.
    reduced_unions: shortcuts::TypeMap<TypeId>,
    /// `cachedTypes[CachedTypeKindWidened]`
    widened_types: shortcuts::TypeMap<TypeId>,
    /// `resolvedApparentType` of an intersection, where the `this` argument is the intersection itself.
    apparent_types_of_intersections: shortcuts::TypeMap<TypeId>,
    active_mappers: instantiate::ActiveMappers,
    /// The functions whose first check is in progress, see `context_checked`. They're published to
    /// `Program::context_checked`, for every thread, only together with the results of the first check.
    /// A thread that found one without the other would continue without doing its own first check.
    context_checking: ContextChecks,
    /// The entries most recently read from or written to `Program::instantiations`.
    recent_instantiations: instantiate::Recent,
    type_parameters_in: instantiate::TypeParametersIn,
    /// The entries most recently read from or written to `Program::composed`.
    recent_composed: instantiate::Recent,
    /// The most recent results of `compose_by_levels`, and those of `instantiate_by_levels` by type and mapper. They aren't
    /// in `recent_composed` and `recent_instantiations`, whose readers would get past the limit of depth with them. Both are
    /// empty until a member has a deep mapper.
    composed_by_levels: instantiate::Recent,
    instantiated_by_levels: instantiate::Recent,
    /// The references that `type_with_this_argument_ex` made most recently, keyed by the reference and the argument.
    recent_with_this: instantiate::Recent,
    /// `is_const_type_variable`, keyed by the type and 1 + the depth.
    recent_const_type_variables: instantiate::Recent,
    /// Keyed by a signature and a `relate::DerivedSig`.
    recent_derived_sigs: instantiate::Recent,
    /// The most recent results of `compare_types` in the sort of a long list.
    recent_orders: std::cell::RefCell<instantiate::Recent>,
    /// The most recent results of `union` for two types, the lower id first.
    recent_unions: instantiate::Recent,
    /// The same for `union_unreduced`, in the order of the arguments.
    recent_unreduced_unions: instantiate::Recent,
    stack: Vec<Query>,
    nearest_resolutions: std::cell::RefCell<Vec<(u64, u32)>>,
    stack_index: std::cell::RefCell<StackIndex>,
    /// One per entry of `stack`.
    frames: Vec<QueryFrame>,
    /// The patterns whose implied type is being computed as the contextual type of their
    /// initializer, and the stack depth when that began.
    contextual_binding_patterns: Vec<(FileId, PatId, usize)>,
    /// The interfaces for which `has_this_type` is in progress.
    this_types_in_progress: Vec<Sym>,
    /// The `getResolvedMembersOrExportsOfSymbol` calls that are binding computed names, with `earlySymbols` in
    /// `links[resolutionKind]`. Each entry is the depth of `stack` at that point, the container, and its
    /// side. See `is_late_binding`. If `earlySymbols` is nil, only the outermost call has an entry.
    late_binding: Vec<(usize, Sym, ClassSide)>,
    /// The sides of containers for which `getLateBoundSymbol` itself is calling
    /// `getMembersOfSymbol` or `getExportsOfSymbol`.
    late_binding_by_symbol: Vec<(Sym, ClassSide)>,
    /// The classes and interfaces whose `declaredMembers` are in place and whose members are being resolved. A request in
    /// the meantime resolves the members again, but it doesn't bind their names again.
    declared_names: Vec<shape::DeclaredNames>,
    /// The type whose members are about to be resolved again, for such a request.
    resolving_members_again: Option<TypeId>,
    /// The names `[Symbol.x]` that are being looked up in the type of the global `Symbol`.
    symbol_names_in_progress: Vec<(FileId, ExprId)>,
    /// The `resolveDeclaredMembers` calls that are inside `getMembersOfSymbol`. Each assigns
    /// `declaredMembers` once the names are bound. See `gets_early_symbols_permanently`.
    declared_members_in_progress: Vec<shape::Declaring>,
    /// `nonExistentProperties`: property accesses whose 2339 message is being printed, with
    /// `stack.len()` when printing started.
    reporting_nonexistent: Vec<(FileId, ExprId, usize)>,
    /// The function that `checkAllCodePathsInNonVoidFunctionReturnOrThrow` is checking before its return type is resolved.
    checking_end_of: Option<(FileId, FnId)>,
    /// How many queries were in progress at each search for a suggestion, which resolves the aliases in reach of a name.
    resolving_aliases_in_reach: Vec<usize>,
    /// The `resolveDeclaredMembers` calls that are inside `getIndexInfosOfSymbol`, with `declaredMembersResolved` set.
    /// Each entry is the depth of `stack` at that point (with the `Query::Shape` on top if `resolveObjectTypeMembers`
    /// is the caller) and the first member of the declaration whose computed name is some string, number or symbol. The
    /// last field is `None` for members that aren't the instance side of a class or interface.
    declared_index_infos_in_progress: Vec<(usize, FileId, MemberId, Option<shape::Declaring>)>,
    /// The `resolveAnonymousTypeMembers` calls for a class or enum value that are past their first
    /// `setStructuredTypeMembers`, so `ObjectFlagsMembersResolved` is set. Each entry is the type's
    /// origin, the members assigned so far, and the height of `stack` at that point.
    anonymous_members_in_place: Vec<(Origin, shape::MembersInPlace, usize)>,
    /// The unions whose members a request has resolved again while `resolveUnionTypeMembers` is resolving them, each with
    /// the members that request has set. See `union_type_members_in_the_meantime`.
    union_members_set_in_the_meantime: Vec<(TypeId, &'p shape::Resolved<'p>)>,
    /// The `resolveAnonymousTypeMembers` calls for an instantiated type that are inside
    /// `instantiateIndexInfos`, with `ObjectFlagsMembersResolved` set and no members, and the
    /// `resolveObjectTypeMembers` calls that are, without that flag.
    index_infos_in_instantiation: Vec<shape::IndexInfosInInstantiation<'p>>,
    /// `t` of each `resolveObjectTypeMembers` call in progress for a reference that is its own `this`, with a flag that's
    /// true once a call inside it has assigned the members of `t`.
    references_in_resolution: Vec<(TypeId, bool)>,
    /// The enum declarations that `computeEnumMemberValues` is working on, which have
    /// `NodeCheckFlagsEnumValuesComputed`. Each comes with `enumMemberLinks.Get(member).value` of
    /// the members reached so far.
    enum_values_in_progress: Vec<((FileId, EnumId), Vec<decl::Evaluated>)>,
    /// The `resolveObjectTypeMembers` calls that are resolving the members of the base types.
    inheriting: Vec<shape::Inheriting<'p>>,
    /// `resolvingObjectTypeStack`: the `resolveObjectTypeMembers` calls that are past `getBaseTypes(source)`. A lookup by
    /// name in the type of one of them is answered from what the type declares and from its instantiated base types.
    resolving_object_types: Vec<shape::ResolvingObjectType<'p>>,
    /// `resolvedBaseTypes` of each class or interface whose base types are being resolved.
    base_types_so_far: Vec<(Sym, Vec<TypeId>)>,
    /// The classes and interfaces whose members were resolved while their `getBaseTypes` was in
    /// progress. Their `ObjectFlagsMembersResolved` lasts until `getBaseTypes` returns. Each entry
    /// is the shape key, the shape, and the index of the entry in `base_types_so_far`.
    members_resolved_before_base_types: Vec<(TypeId, &'p shape::Resolved<'p>, usize)>,
    /// The height of `stack` at the innermost `base_types` call of `base_types_in_progress`, or 0.
    first_base_types_start: usize,
    /// `t` of each `resolveObjectTypeMembers` call that's inside `getBaseTypes(source)`. When that
    /// returns, the call sets `t`'s members and overwrites whatever a request in the meantime has set.
    resolving_at_base_types: Vec<TypeId>,
    /// `pushTypeResolution(key, ResolvedBaseConstraint)`. Each entry is the key of a mapped type
    /// whose constraint type is being resolved, the height of `stack` at that time, and a flag
    /// that's true if a cycle has closed around it (`mark_cycle_from`).
    mapped_constraints_in_progress: Vec<((FileId, TypeNodeId, MapperId), usize, bool)>,
    /// The indices in `stack` of the `MappedProp` frames that were re-entered through what
    /// `resolveMappedTypeMembers` resolves before the symbol exists (`type_of_mapped_prop`).
    mapped_props_reentered_through_members: Vec<usize>,
    /// The calls in the file being checked whose `links.resolvedSignature` was assigned at
    /// `maxSerializationLevel`. The errors that `resolveCall` reported in the callee, the type
    /// arguments and the arguments were discarded, and nothing checks them again.
    signatures_resolved_with_errors_discarded: Vec<ExprId>,
    /// The same for `links.resolvedType` of the expressions in the file being checked that
    /// `is_checked_by_check_expression_cached`.
    expressions_cached_with_errors_discarded: Vec<ExprId>,
    /// The start of each error in the file being checked that was discarded at `maxSerializationLevel`.
    starts_of_discarded_errors: Vec<u32>,
    /// The height of `stack` when each `typeToStringEx` or `signatureToString` in progress began.
    printing_floors: Vec<usize>,
    /// The height of `stack` in each `resolveUntypedCall` in progress.
    untyped_calls: Vec<usize>,
    /// The height of `stack` when each `getTypePredicateFromBody` in progress began.
    predicate_floors: Vec<usize>,
    /// The calls resolved that way, each with its result, or `None` while it's being resolved.
    calls_resolved_afresh: Vec<(ExprId, Option<ResolvedCall>)>,
    /// The stack depth at each point where a query was made that TypeScript wouldn't have made
    /// there, or not yet. A cycle through such a point may be an artifact of this resolver, so the
    /// result is unresolved rather than an error.
    eager: Vec<usize>,
    /// The members with a private name of the large class that was asked about last.
    private_members: std::cell::RefCell<(Option<(FileId, ClassId)>, FxHashMap<Atom, MemberId>)>,
    /// The functions that `adopted_type_params_of` is looking up.
    adopting_type_params: Vec<(FileId, FnId)>,
    /// The entries of `eager` that represent the type of a parameter, read before TypeScript requests it.
    early_parameters: Vec<usize>,
    /// How many parameters of the list being computed reached a limit early, or have a type that isn't assigned yet.
    cut_parameters: u32,
    /// The entries of `eager` that represent the value assigned on the back edge of a loop in
    /// progress. TypeScript requests that value there as well, so a cycle through it is an error.
    loop_values: Vec<usize>,
    /// The height of `stack` at each request of `getNonCircularReturnTypeOfSignature` in progress.
    non_circular_returns: Vec<usize>,
    /// How often `any` was read for one of those return types while it was being resolved.
    any_returns_in_resolution: u64,
    /// The comparisons in progress that have requested one of them.
    comparisons_waiting_for_returns: Vec<Vec<relate::Key>>,
    /// The entries of `relations_of_this_task` that one of those will replace. It takes them over when it has the return
    /// type (`relate::Relater::replaces`).
    replaced_any_return_comparisons: Vec<relate::Key>,
    /// The height of `stack` at each request of `hasArrayOrTypeTypeConstraint` in progress.
    array_or_tuple_constraint_requests: Vec<usize>,
    /// The `getObjectTypeInstantiation` calls on mapped types that missed the cache on their key
    /// and haven't assigned `instantiations[key]` yet.
    mapped_instantiations_in_progress: Vec<mapped::MappedInstantiation>,
    /// The stale entries on `typeResolutions` above a resolution in progress.
    /// `getTypeOfVariableOrParameterOrPropertyWorker` returns the type of `module` or `exports`
    /// without `popTypeResolution`, so every resolution around it pops the entry above its own and
    /// leaves its own behind. Listed from the bottom. Each entry is the height of `stack` below it
    /// and `!result`. Each has its property (`typeResolutionHasProperty`).
    stale_resolutions: Vec<(usize, bool)>,
    /// The expressions of JavaScript files for which `checkExpressionCached` has stored a type in a
    /// cycle that's in progress, with the serial of their frame. This checker checks them again
    /// instead, which gives the same type unless an alias gets another one (`reassign_type_of_alias`).
    cached_in_cycles: crate::util::FxHashMap<FileId, Vec<(u64, CachedInCycle, TypeId)>>,
    /// The functions whose return type is being resolved and whose body `getTypePredicateFromBody` has checked where that
    /// resolution isn't found.
    checked_for_predicates: crate::util::FxHashSet<(FileId, FnId)>,
    /// The aliases in JavaScript files whose type was once provisional. `getTypeOfAlias` assigned that type, so it
    /// doesn't resolve them again.
    provisional_aliases: crate::util::FxHashSet<Sym>,
    contextual: context::PushedContextualTypes,
    /// Empty maps that `set_rechecked_aside` reuses.
    spare_rechecked: Vec<Rechecked>,
    /// `inferenceContextInfos`
    inference_contexts: InferenceContexts,
    recent_walks_outwards: std::cell::RefCell<instantiate::Recent>,
    /// Only in a task that commits. The keys of the `instantiate_cached` calls in progress that missed the
    /// cache, and the types of the `get_literal_type_from_properties` calls in progress. Of two calls with the
    /// same key, the outer one stores last and its entry wins, so the inner one doesn't write immediately.
    instantiations_in_progress: Vec<(TypeId, MapperId)>,
    /// Outermost first. Kept while `leaves_depth_limit_unreported`.
    instantiation_chain: Vec<(TypeId, MapperId)>,
    /// `compute_refused_instantiations`
    refused_instantiations: Vec<(TypeId, MapperId)>,
    /// `leave_depth_limit_unreported`
    leaves_depth_limit_unreported: bool,
    /// `with_queries` is in progress.
    answers_lowering: bool,
    /// What `instantiation_count` begins with at each statement. See `leave_fewer_instantiations`.
    first_instantiation_count: u32,
    /// Nobody holds what is found against tsgo's list, TS2563 least of all: a walk of the flow need not go as deep as tsgo's. So while `with_queries` is in
    /// progress, and where a build checks a file whole.
    reads_types_alone: bool,
    /// `is_recursive_conditional`
    recursive_conditionals: crate::util::FxHashMap<(FileId, TypeNodeId), bool>,
    /// `compute_refused_instantiations`
    refused_instantiations_tried: crate::util::FxHashSet<(TypeId, MapperId)>,
    /// `compute_refused_instantiations`
    instantiations_spent_on_refused: u64,
    cycles_entered: std::cell::RefCell<Vec<Query>>,
    records_cycles_entered: std::cell::Cell<bool>,
    keys_of_properties_in_progress: Vec<TypeId>,
    /// The type parameters whose `constraint_of_type_param` is in progress, each with a flag that's true once an evaluation
    /// inside that one has stored its result.
    type_param_constraints_in_progress: Vec<(TypeId, bool)>,
    #[expect(
        clippy::vec_box,
        reason = "taking one moves a pointer instead of 280 bytes"
    )]
    free_relaters: Vec<Box<relate::Relater>>,
    /// Each equals `Inference::for_params(&[], None)`. They're swapped in for an inference that's taken out.
    #[expect(
        clippy::vec_box,
        reason = "taking one moves a pointer instead of 592 bytes"
    )]
    spare_inferences: Vec<Box<infer::Inference>>,
    /// What the next probe of `are_variances_order_independent` reuses.
    spare_of_probes: Option<Box<Spare<'s>>>,
    variances_in_progress: Vec<Sym>,
    /// In-progress symbols that a cycle re-entered. Their variances read as empty until the measurement finishes.
    variances_marked_empty: Vec<Sym>,
    /// Measurements suspended by a restart. Their marker types still count as marker types.
    suspended_variances: Vec<Sym>,
    /// What the restarts in progress have measured with a symbol that read as empty.
    open_variances_of_restart: Vec<(Sym, &'s [u8])>,
    variance_restarts_ended: u64,
    unfinished_measurements: Vec<UnfinishedMeasurement>,
    last_measurement_cycle: MeasurementCycle,
    has_uncommitted_measurement_cycle: bool,
    variances_awaiting_commit: std::cell::RefCell<Vec<(Sym, &'s [u8])>>,
    /// The entries cached since the outermost `variances_worker` call on the stack began.
    variances_measured: Vec<(Sym, &'s [u8])>,
    /// How many of `variances_measured`, from the first, ended before a measurement in progress was crossed.
    measured_before_crossing: usize,
    /// `measurements_crossed` when the outermost `variances_worker` call on the stack began.
    crossed_before_measuring: u64,
    /// The diagnostics reported for the queries in progress, and with none in progress. See `sink`.
    reported: Vec<Reported>,
    /// The intersections being tested for being uninhabited.
    pub(super) never_in_progress: Vec<TypeId>,
    /// See check/class_members_by_name.rs.
    class_members_by_name: shape::ClassMembersByName<'p>,
    /// The height of `stack` at which `is_empty_intersection` began, for each one in progress.
    pub(super) never_in_progress_from: Vec<usize>,
    /// The height of `stack` at which the worker of each `inferReverseMappedType` in progress began.
    pub(super) reverse_mapped_inferences_from: Vec<usize>,
    /// The mapped type nodes whose keys' constraints `getTypeFromMappedTypeNode` is resolving, each
    /// with the height of `stack` when that began.
    pub(super) mapped_type_nodes_in_progress: Vec<(usize, (FileId, TypeNodeId))>,
    /// The type parameters whose `resolvedDefaultType` is `resolvingDefaultType`, each with the height
    /// of `stack` when that began. The flag is true once it has become `circularConstraintType`.
    defaults_in_progress: Vec<(TypeId, usize, bool)>,
    /// `resolvingExplicitTypeOfSymbol`, each with the height of `stack` when it was added.
    explicit_types_in_progress: Vec<(flow::SymbolInDottedName<'p>, usize)>,
    /// The type references for which `getSingleBaseForNonAugmentingSubtype` has set
    /// `ObjectFlagsIdenticalBaseTypeCalculated` and hasn't returned, each with the height of `stack` when that began.
    identical_base_types_in_progress: Vec<(TypeId, usize)>,
    /// The mapped types with an `as` clause for which `isGenericMappedType` is in progress.
    generic_mapped_types_in_progress: Vec<(FileId, TypeNodeId)>,
    /// `stack_in_use` when the first of them began.
    stack_below_generic_mapped_types: isize,
    /// The ones for which it hit the `instantiation_count` limit since `check_file` began.
    generic_mapped_types_cut_short: Vec<TypeId>,
    /// The type references whose members have been requested while their type arguments are being resolved.
    circular_type_arguments: Vec<TypeId>,
    /// The mapped types whose constraint types, which contain an object type, `isGenericMappedType` is testing.
    mapped_types_with_object_keys: Vec<TypeId>,
    /// The `stack` of `getResolvedBaseConstraint`: the type of each nested constraint computation
    /// in progress, with its recursion identity (`baseConstraintFrame`).
    constraint_stack: Vec<(relate::RecursionId, TypeId)>,
    /// The instantiation expressions whose error is being printed.
    instantiation_expressions_in_error: Vec<call::InstantiationExpressionInError>,
    /// See `keep_for_visits_in_progress`.
    instantiated_by_nested_visits: Vec<call::InstantiatedByNestedVisit>,
    /// The types whose `Query::Constraint` is in flight and was marked at a rejected `enter`.
    /// `pushTypeResolution` marks every entry from the start of the cycle to the top of the stack.
    /// The frame's `leave` removes the type and stores the flag.
    constraints_marked_circular: Vec<TypeId>,
    /// The type parameters whose constraint this task has found to be circular, each with
    /// `c.currentNode` at that moment. `None` under `eager`, or in a check after `check_source_file`.
    circular_constraint_origins: Vec<(TypeId, Option<CurrentNode>)>,
    /// The deferred type references for which `resolve_type_arguments` is in
    /// `c.instantiateTypes(typeArguments, d.mapper)`, outermost first. A reference can appear many
    /// times, because no `Query` is in flight at that point (`popTypeResolution` has already run).
    /// Each comes with `d.resolvedTypeArguments`, which a request in the meantime has assigned.
    type_arguments_in_instantiation: Vec<(TypeId, Option<&'p [TypeId]>)>,
    /// `get_control_flow_container` for the children of these expressions and statements.
    containers_inside: std::cell::RefCell<FxHashMap<(FileId, errors::Passed), errors::Container>>,
    /// `enclosing_fn` for the children of these expressions and statements.
    fns_around: std::cell::RefCell<FxHashMap<(FileId, errors::Passed), Option<crate::hir::FnId>>>,
    /// `this_container_from` these nodes, where an arrow function is a container.
    this_containers_around:
        std::cell::RefCell<FxHashMap<(FileId, crate::node::Node), crate::node::Node>>,
    /// `work` and `from` of each call of `mark_tainted_by_pattern_from` and `taint_from`, in order.
    /// An event is dropped when a later one has a lower or equal `from`, so `from` increases and
    /// the length is bounded by the depth of `stack`. See `lowest_taint_since`.
    taint_events: Vec<(u64, u32)>,
    queries_seen_to_allow_caching: std::cell::Cell<u64>,
    query_that_forbids_caching: std::cell::Cell<(usize, u64)>,
    /// `flowAnalysisDisabled`: the files for which it's set, in the order it was set. There's more than
    /// one if a query from a file that's too long reaches another file that's too long. Only
    /// `checkBlock` restores it, so after a reference outside any function or module block it stays set
    /// for the rest of the file. In tsgo it applies to every reference, including one in another file
    /// that a query reaches in the meantime, whose `errorType` then ends up in what the query stores.
    flow_analysis_disabled: Vec<FileId>,
    /// The constants whose initializers `evaluateEntity` is evaluating.
    constants_in_evaluation: crate::util::FxHashSet<(FileId, VarDeclId)>,
    /// What `evaluate` has found for the initializer of a constant, and whether that was for a build.
    evaluated_initializers: FxHashMap<(FileId, VarDeclId, bool), decl::Evaluated>,
    /// How often `evaluate` has met something that it may answer differently another time: a constant or an enum whose
    /// evaluation was in progress, an error that it reported, the end of the stack.
    evaluations_of_the_moment: u32,
    /// `calls_among_assignments_of_symbol`, by the address of a permanent list of declarations.
    calls_among_assignments: FxHashMap<usize, smallvec::SmallVec<[(FileId, ExprId); 2]>>,
    /// The unions whose members are being awaited.
    awaiting: Vec<TypeId>,
    /// `Checked::unused_private_members` of the file being checked.
    unused_private_members: Vec<(Sym, u32)>,
    /// `Checked::unused_imports` of the file being checked.
    unused_imports: Vec<errors::UnusedImport>,
    /// The imports of later files that `tracked_names` refers to, since the last commit.
    imports_referenced_in_later_files: crate::util::FxHashSet<Sym>,
    /// The contexts of the unions being widened. A `*WideningContext` is an index into it.
    widening_contexts: Vec<symbols::WideningContext<'p>>,
    /// The keys of the entries whose request has reported something that a frame in progress may
    /// still drop, each with `work` at that time, in that order (`settle_iteration_requests`).
    reported_iteration_requests: Vec<(u64, (TypeId, u8))>,
    /// The calls of immediately invoked function expressions whose arguments are being checked to
    /// type the parameters.
    iife_resolving: Vec<(FileId, ExprId)>,
    /// The loops in progress, for any walk (`flowLoopStack`): the loop, the reference, its declared
    /// and its initial type, the antecedent types collected so far, and the depth of `stack` when
    /// the pass began.
    flow_loops: Vec<(
        crate::bind::FlowId,
        flow::Reference,
        TypeId,
        TypeId,
        TypeId,
        usize,
    )>,
    /// The types for which a reverse mapped type inference is in progress, each with its push number. See
    /// `is_at_least_as_new`.
    reverse_mapped_source_stack: Vec<(TypeId, u32)>,
    reverse_mapped_target_stack: Vec<(TypeId, u32)>,
    /// The class expressions that have two entries in `deferred_nodes`, the first for their type
    /// parameters. Each has the entry that `checkDeferredNodes` reaches next.
    deferred_type_parameters: Vec<(ExprId, check_source_file::ClassEntry)>,
    /// The identifiers that `getResolvedSymbol` couldn't resolve, held until `report_unresolved_identifiers`.
    unresolved_identifiers: Vec<(FileId, ExprId, Atom)>,
    /// Entries of `Log::node_keys`. See the function of the same name.
    withheld_until_the_file_ends: Vec<[u32; 3]>,
    /// The ones for which `resolveAlias` is in progress.
    alias_targets_in_progress: Vec<Sym>,
    /// The file `resolve_aliases_in_reach` was last called for in this visit, its `unresolved_until` and its
    /// `first_marks_of_missing`.
    aliases_of_properties: (FileId, u32, Vec<(Sym, u32)>),
    /// The file being checked, and whether it has an `import a = b.c`.
    has_import_equals: (FileId, bool),
    /// `deferredDiagnosticCallbacks`: the declarations for which `checkWeakMapSetCollision` or
    /// `checkReflectCollision` is deferred. The other callbacks are in `reported`
    /// (`Reported::deferred`).
    deferred_diagnostics: Vec<Node>,
    /// `renamedBindingElementsInTypes`
    renamed_binding_elements_in_types: Vec<PatPropId>,
    /// The expressions in the file being checked whose parent's check returned before reaching
    /// them, each with the start of its node: initializers and computed property names
    /// (`checkVariableLikeDeclaration`). Such an expression is checked only if the type of a
    /// declaration is computed from it.
    unvisited_exprs: Vec<(u32, ExprId)>,
    /// The type nodes in the type arguments of import types in the file being checked whose members or signature are only
    /// resolved if something needs them.
    unvisited_type_nodes: Vec<TypeNodeId>,
    /// Those that are initializers of parameters of functions without a body.
    unvisited_initializers: Vec<ExprId>,
    /// The initializers in the parameters of functions without a body that `getTypeFromBindingElement`
    /// has checked. `checkExpressionWithContextualType` doesn't store a type, and with a type parameter in scope nothing
    /// else does either.
    checked_with_contextual_type: Vec<(FileId, ExprId)>,
    /// `getContextualSignature` as `contextuallyCheckFunctionExpressionOrObjectLiteralMethod` got it, before the
    /// inference context instantiates it, for the functions for which `contextual_param_type_at_check` is requested.
    contextual_signatures_at_check: Vec<((FileId, FnId), SigId)>,
    /// The indices in `stack` of the parameters whose type `assignParameterType` is computing. It doesn't
    /// push a type resolution, so a cycle through such a parameter's initializer isn't the parameter's cycle.
    assigned_parameters: Vec<usize>,
    /// Those that have no contextual type.
    assigned_from_declarations: Vec<usize>,
    /// What the frame with this `serial` had reported before `leave` dropped it. See `log_reported_in_cycle`.
    reported_in_cycle: (u64, Vec<Reported>),
    /// The patterns of the parameters whose `links.resolvedType` is `unknown` while
    /// `assignParameterType` computes the type of the pattern to replace it.
    assigned_unknown: Vec<(FileId, PatId)>,
    /// The functions whose first check isn't published because a frame in progress is tainted, with the index and
    /// serial of the lowest such frame. tsgo sets `NodeCheckFlagsContextChecked` and assigns the parameter types no
    /// matter what's in progress. So until that frame is popped, the function counts as checked, with that signature.
    context_checked_under: Vec<(
        usize,
        u64,
        (FileId, crate::hir::FnId),
        AssignedSignature,
        Option<TypeId>,
    )>,
    /// The function whose body is checked before `assignContextualParameterTypes`. See
    /// `is_checked_before_failed_call`.
    function_without_parameter_types: Option<(FileId, crate::hir::FnId)>,
    /// The functions whose `this` parameter `type_of_this_parameter` or `sig_this_parameter` is computing.
    this_parameters_in_progress: smallvec::SmallVec<[(FileId, crate::hir::FnId); 2]>,
    /// The function expressions whose `this` parameter is `any` because nothing says what it is.
    this_parameters_without_context: crate::util::FxHashSet<(FileId, crate::hir::FnId)>,
    /// `links.resolvedType` of an initializer that `checkExpressionCached` is checking, as assigned
    /// by a nested `checkExpressionCached` of the same initializer. Each entry is the index and
    /// serial of the outermost visit's frame, and the type. See `check_declaration_initializer`.
    initializers_resolved_by_nested_visit: Vec<(usize, u64, TypeId)>,
    /// Ranges of `stack`: the resolutions of declarations whose initializer
    /// `getQuickTypeOfExpression` is evaluating, and those of a `...rest`. See
    /// `is_flow_loop_visible`.
    quick_initializers: Vec<(usize, usize)>,
    /// `NodeCheckFlagsInCheckIdentifier`: the patterns for which `getNarrowedTypeOfSymbol` is in
    /// progress.
    in_check_identifier: Vec<(FileId, crate::hir::PatId)>,
    /// `resolvedSignature = result`, while `resolveCall` reports the errors of a call that no
    /// candidate accepts.
    resolved_meanwhile: Vec<call::ResolvedMeanwhile>,
    /// `links.resolvedSignature` of a call that's being resolved, assigned by the first resolution
    /// nested in the outermost one that returns, if `Program::calls` doesn't accept that result.
    /// `getResolvedSignature` returns it instead of the result of each enclosing resolution.
    signatures_resolved_within: FxHashMap<(FileId, ExprId), call::ResolvedCall>,
    /// The call that was resolved inside itself while `defers_call_of_generic_function` checked its callee.
    signature_resolved_in_callee: Option<(FileId, ExprId)>,
    /// Those that aren't from a resolution that tsgo doesn't make there.
    signatures_assigned_within: FxHashMap<(FileId, ExprId), call::ResolvedCall>,
    /// `signature.resolvedMinArgumentCount` of the signatures whose parameters aren't stored yet, and the `serial` of the
    /// outermost frame at that time.
    min_argument_counts: FxHashMap<SigId, (u64, usize)>,
    /// `sig.resolvedReturnType` of the functions in progress, as a nested resolution has assigned it.
    return_types_assigned_within: FxHashMap<(FileId, FnId), TypeId>,
    /// The members of the object literals that nested resolutions of return types have assigned.
    literal_members_assigned_within: crate::util::FxHashSet<(FileId, PropId)>,
    /// The same for the signatures that aren't the declared signature of a function.
    signature_return_types_assigned_within: FxHashMap<SigId, TypeId>,
    /// The file, start and end of the expressions in which a query was rejected for lack of native
    /// stack. See `reject_for_lack_of_stack`.
    rejected_expressions: OutermostRanges,
    /// The tuple type that `contextual_element_at` looked at last, and its `fixed_length`.
    fixed_length_asked_last: Option<(TypeId, usize)>,
    fully_marked: FullyMarked,
    /// `stack.len()` and `work` when `is_no_type_resolution_in_progress` found none last.
    no_type_resolution: std::cell::Cell<(usize, u64)>,
    /// Every resolution among these frames is `circular`. See `mark_cycle_from`.
    resolutions_marked_circular: task::RangesInProgress,
    /// The position and the serial number of each frame that `has_result`, and those of frames that are gone.
    frames_with_result: std::cell::RefCell<std::collections::BinaryHeap<(u32, u64)>>,
    /// What becomes an entry of `diagnostics_of_re_resolved_calls` when the outermost resolution returns.
    errors_of_nested_resolutions: Vec<(FileId, ExprId, Vec<Reported>)>,
    /// During declaration emit: the indentation depth of the current line.
    declaration_indent: Option<usize>,
    /// `varianceTypeParameter`: its name.
    variance_type_parameter: Atom,
    /// `autoArrayType`
    auto_array_type: TypeId,
    /// `c.serializationLevel`: how many `TypeToString` calls are in progress, counting those whose
    /// resolutions are made eagerly.
    serialization_level: u32,
    instantiation_depth: u32,
    /// The greatest `instantiation_depth` of a `begin_height` inside the innermost one.
    deepest_instantiation: u32,
    /// `instantiationCount`: the instantiations computed since the last statement, type node or expression check began.
    instantiation_count: u32,
    /// After `type_arguments_related_to` returns false, the index of the unrelated pair.
    failed_type_argument: u32,
    /// `conditionalConstraintDepth`
    conditional_constraint_depth: u32,
    /// Nesting depth of the `const ok = test` conditions being inlined.
    inline_level: u32,
    /// The declared type of the reference that the flow walk in progress narrows.
    walk_declared: TypeId,
    /// How often `resolved_signature` has returned `anySignature` for a call in `iife_resolving`.
    any_signature_reads: u32,
    /// `lastFlowNode`, `lastFlowNodeReachable`
    last_flow_node: (FileId, crate::bind::FlowId, bool),
    /// `c.currentNode`, as `checkSourceElement` and `checkDeferredNode` set it. See `current_node`.
    pub(super) current_source_element: Option<CurrentNode>,
    /// `left` of the latest `getTypeOfExpression(left)` of `getContextualTypeForAssignmentExpression`.
    requested_assignment_target: Option<(FileId, ExprId)>,
    /// The type node whose type `precheck_type_node` is requesting.
    looked_at_type_node: Option<(FileId, TypeNodeId)>,
    /// The parameter of one of those, set while `report_on_circular_pat` handles it.
    parameter_symbol_taken_as_unresolved: Option<(FileId, ParamId)>,
    /// `node` of the innermost `getTypeOfExpression` in progress, which is checked under
    /// `CheckModeTypeOnly`. See `is_checked_type_only`.
    type_only_node: Option<(FileId, ExprId)>,
    /// The call whose arguments `resolveUntypedCall` is checking, if the call was already being
    /// resolved and its callee is `any`. See
    /// `contextually_check_function_expression_or_object_literal_method`.
    untyped_call_resolved_again: Option<(FileId, ExprId)>,
    /// `checkMode` of the non-memoized check. See `check_mode`.
    mode_of_recheck: CheckMode,
    /// The heights of `stack` where `instantiateTypeWithSingleGenericCallSignature` is requesting the signatures of a type.
    signature_requests_for_inference: Vec<usize>,
    /// The flags that the comparisons in progress have set about the reliability of the variance being computed.
    reliability: u8,
    reverse_expanding: u8,
    /// True if the restrictive instantiation in progress left such a type parameter unchanged.
    left_a_renamed_param_unchanged: std::cell::Cell<bool>,
    expected: Requested,
    /// The result of `pop_type_resolution` for a `Query::Pat`, passed on to the `Query::Symbol` right below it.
    popped_for_symbol: Option<bool>,
    /// The result of the last `enter`. `leave` and `excessively_deep` reset it to `Entered`.
    last_enter: EnterOutcome,
    /// True if the next `with_printer` isn't a barrier for cycle detection, because it prints when
    /// and what tsgo prints.
    printing_closes_cycles: bool,
    /// True if the last `enter` rejected the query because it's one of TypeScript's own resolutions and is in progress.
    found_cycle: bool,
    /// True if the frame popped by the last `leave` was in a cycle.
    left_a_cycle: bool,
    /// True if `insert_relation` stores in `relations_of_this_task`.
    stores_relations_per_task: bool,
    /// A comparison that answers such a question is in progress, with whatever it evaluates on the way.
    is_comparing_for_query: bool,
    in_variance_computation: bool,
    /// True if the next `related` call is the speculative comparison of `check_type_related_to_ex`.
    /// See `Relater::stores_failures_locally`.
    pub(super) is_trial_comparison: bool,
    /// Set when a comparison exhausts `Relater::relation_count` (2859). A caller that wants to know clears it before
    /// comparing and then puts the old value back, so once it's set outside such a caller it stays set.
    pub(super) relation_too_complex: bool,
    /// `NodeCheckFlagsTypeChecked` of `task.file`: `check_file` has finished it.
    is_type_checked: bool,
    #[cfg(feature = "baselines")]
    questions: services::questions::Questions,
    /// True while `check_expression` runs for `check_expression_in_flow_loop`, possibly in a file
    /// other than the task's. It then records nothing for the end of `checkSourceFile`, which is
    /// the file walk's job, and it checks the calls that it visits.
    is_checking_in_flow_loop: bool,
    /// True while the declaration transformer runs for a file that was just checked.
    is_printing_declarations: bool,
    /// The expressions in progress that `check_expression_in_flow_loop` checks after their type is computed.
    flow_loop_checks: Vec<call::FlowLoopCheck>,
    /// True if anything in the file being checked is in an ambient context.
    has_ambient_context: bool,
    /// True from the start of a file's check until `produceDeferredDiagnostics`. A callback that's
    /// added later is never called.
    save_deferred_diagnostics: bool,
    /// True while `produceDeferredDiagnostics` runs. `checkSourceFile` calls it outside of every source element, so
    /// `c.currentNode` is nil until a callback enters a `checkExpression`. See `is_current_node_nil`.
    is_producing_deferred_diagnostics: bool,
    /// The positions of the callbacks that were added meanwhile, which it drops, for expressions that are checked once.
    /// Only with `Options::has_one_checker`.
    lost_callbacks: Vec<(FileId, u32, sink::CheckedOnce)>,
    /// `withinUnreachableCode`
    within_unreachable_code: bool,
    /// True if the call that `resolve_signature` is resolving was already being resolved.
    is_call_re_resolved: bool,
    /// The `[e]` whose `checkComputedPropertyName` is in progress.
    computed_names_in_progress: Vec<(FileId, ExprId)>,
    /// `c.flowTypeCache`, for each resolution in progress that has something in it, outermost first.
    flow_type_caches_of_resolutions: Vec<FlowTypeCacheOfResolution>,
    /// How many times `lowest_taint` was lowered, except where `getReturnTypeOfSignature` returned the error type
    /// because `pushTypeResolution` found a cycle.
    taints_not_by_circular_returns: u64,
    /// How many times `getReturnTypeFromBody` ran for a function expression or for a method or an accessor of an object
    /// literal.
    returns_inferred: u64,
    /// `work` when `note_state_was_read` was last called, or a query was requested while it's in flight. Until the outermost
    /// query ends, what's stored after that may be replaced.
    unsettled_at: std::cell::Cell<u64>,
    known_inferences: infer::KnownInferences,
    /// By the node of a conditional type, a member of its check type and `TagFilter::context`. See `filter_by_tag`.
    members_filtered_by_tag:
        FxHashMap<((FileId, TypeNodeId), TypeId, u64), tag_filter::FilteredMember>,
    /// `instantiationStack`: the first `instantiation_depth` entries are the types being instantiated.
    instantiation_stack: [TypeId; 100],
    /// How many comparisons continued after their variance check failed, to explain the error (`relate_variances`).
    comparisons_after_failed_variances: u64,
    /// The innermost `before_check_in_flow_loop` whose `check_expression_in_flow_loop` hasn't returned.
    check_in_flow_loop: Option<CheckInFlowLoop>,
    /// The types and signatures that follow from a loop's incomplete type, each with the `work` of
    /// the check that computed it. They're for the second visit of that check.
    checked_in_flow_loop: FxHashMap<Query, (u64, u64)>,
    /// The results of `first_unit_property`. A class without such a property has all its properties read each time.
    first_unit_properties: FxHashMap<TypeId, Option<(Atom, TypeId)>>,
    /// The class of the last `instance_this_type_in`, and its `this` type.
    last_this_type: Option<(FileId, ClassId, TypeId)>,
    /// One bit for each expression of the visited file. It's set for a string or a number that has been checked by a
    /// caller that had no use for its type, so none is in `expr_types`.
    literals_passed_over: Vec<u64>,
    /// See `any_function_type`.
    any_function_type: std::cell::OnceCell<TypeId>,
    /// `TryGetModuleSpecifierFromDeclaration(enclosingDeclaration)`, while the name of an import or an export is
    /// printed.
    enclosing_module_specifier: Option<enclosing_declaration::EnclosingModuleSpecifier>,
    /// The import types with type arguments in `task.file` that `checkSourceFile` has visited. A query can get here with
    /// a node of another file (`precheck_type_node`), whose own walk visits it again. See `never_check_deferred_types`.
    import_types_with_arguments: Vec<TypeNodeId>,
    /// See `resolve_names_at_first_instantiation`.
    names_resolved_on_demand: Vec<(u32, u32)>,
    /// The errors of the last call whose signature `resolved_signature` only cached provisionally.
    errors_of_provisional_call: Option<(FileId, ExprId, Vec<Reported>)>,
    /// The indices in `stack` of the `Query::Pat` of a parameter that stands for the resolution of the property that the
    /// parameter declares. See `type_of_property_of_parameter_in_flight`.
    parameters_resolved_as_properties: Vec<usize>,
    /// `getContextualSignature` of the innermost of them, if no inference context covers it.
    contextual_signature_in_check: Option<ContextualSignatureInCheck>,
    /// The operator that `parent_of_logical_chain` was last called for, and the result.
    last_logical_chain: (FileId, ExprId, crate::bind::Parent),
    /// See `check_known_truthy_types`.
    last_known_truthy_chain: Option<KnownTruthyChain>,
    /// `precheck_with` is running its argument.
    is_prechecking: bool,
    /// The `??` or `??=` that `syntactic_nullishness` last answered for, and the answer.
    last_nullishness: ((FileId, ExprId), u8),
    /// The initializers that a circular resolution of their variable was the first to check with `checkExpressionCached`,
    /// while an outer resolution was in `getQuickTypeOfExpression`, with the index of that frame, the type and what the
    /// check reported. See `type_of_declaration_initializer_ex`.
    initializers_checked_inside: Vec<InitializerCheckedInside>,
    /// The calls in `resolved_meanwhile` that no candidate accepts and whose signature `pickLongestCandidateSignature`
    /// made with `createSignatureInstantiation`. See `with_return_type_of_call`.
    calls_with_own_instantiation: Vec<(FileId, ExprId)>,
    /// How the last `resolve_call` got the signature it returned.
    last_call_outcome: call::CallOutcome,
    /// True if `resolve_call_or_new` has just resolved a call whose callee is `any`. A callee of the type `Function` can
    /// be called without a signature as well, but it's checked like any other.
    is_callee_any: bool,
    /// `callResolutionStack`. The flag is for a decorator, which is another node than its expression.
    call_resolution_stack: Vec<(FileId, ExprId, bool)>,
    /// How many entries of `call_resolution_stack` have the same call below them (`recursiveResolution`).
    recursive_call_resolutions: u32,
    /// The number of resolutions in progress of a call that has an entry there. `getResolvedSignature` would return that
    /// signature and check nothing.
    resolutions_with_unused_result: u32,
    /// A node that `checkExpressionEx` is checking while no query for it is in `stack`, and the depth of `stack` when
    /// that began. It's the argument of `instantiateTypeWithSingleGenericCallSignature`, an object literal whose
    /// contextual type a member requests, or the `JsxAttributes` of an element.
    expression_without_query: Option<(CurrentNode, usize)>,
}

/// Returns the thread's stack pointer minus a constant. Only the difference between two results is
/// used. `StackCheck` reads the register rather than the address of a local, because under a
/// sanitizer that detects use after return, locals whose address is taken aren't on the stack at all.
#[inline(always)]
fn stack_pointer() -> usize {
    // Without a bound, `remaining` counts from address 0.
    bun_core::StackCheck::default().remaining()
}

/// What the query that waits resolves before it starts over.
#[derive(Clone, Copy)]
struct Restart {
    innermost: Query,
    /// Where its part of `Checker::unwound` begins.
    unwound: usize,
    resolution_start: usize,
    has_resolutions_of_typescript: bool,
}

/// See `Checker::note_resolution_start`.
struct ResolutionStart {
    /// The position in `stack`.
    height: usize,
    /// `QueryFrame::serial`
    serial: u64,
    start: usize,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum UnwoundRole {
    /// It's a resolution that's here only so that it's circular when it's entered again.
    CircularOnly,
    StartsOver,
    /// An entry further down in `Checker::unwound` starts over with the same query.
    StartsOverTwice,
}

/// See `Checker::unwound`.
struct UnwoundQuery {
    query: Query,
    role: UnwoundRole,
    /// The height of `stack` above the query that waits.
    height: usize,
    is_circular: bool,
    /// False if a call hides it from what starts over.
    is_visible: bool,
    /// False if a function's body was in progress for its type predicate. TypeScript has no resolution of the function then.
    is_resolution_of_typescript: bool,
}

/// What a `FailedRestartSearch` knows about `stack` above its `height`.
#[derive(Clone, Copy, Default, PartialEq, Eq)]
enum AboveHeight {
    #[default]
    Unsearched,
    NothingStartsOver,
    /// Nothing starts over, until most of `stack_limit_of_rings` is in use.
    InProgressTwice,
}

/// `starts_over_from_lower` has looked at `stack` up to `height`, while the frame below that had this serial, and found no
/// two queries that start over. Without it, every query made in the last quarter of the stack would look at the whole `stack`.
#[derive(Clone, Copy, Default)]
struct FailedRestartSearch {
    height: usize,
    serial: u64,
    above: AboveHeight,
    contexts: RestartContexts,
}

/// What `starts_over_from_lower` reads besides `stack`: the number of entries, and the last one. More entries than these
/// let nothing else start over.
#[derive(Clone, Copy, Default)]
struct RestartContexts {
    floor: usize,
    unwound: usize,
    has_flow_loops: bool,
    inference_context: Option<(usize, (FileId, ExprId))>,
    context_check: Option<(usize, (FileId, FnId))>,
    context_checked_under: Option<(usize, (u64, (FileId, FnId)))>,
    quick_initializer: Option<(usize, (usize, usize))>,
    barrier: Option<usize>,
}

impl RestartContexts {
    /// Of two entries of the same list, the inner one ends first.
    fn include(&mut self, other: &RestartContexts) {
        fn add<T: Copy>(entry: &mut Option<(usize, T)>, other: Option<(usize, T)>) {
            if other.map(|it| it.0) > entry.map(|it| it.0) {
                *entry = other;
            }
        }
        self.has_flow_loops |= other.has_flow_loops;
        add(&mut self.inference_context, other.inference_context);
        add(&mut self.context_check, other.context_check);
        add(&mut self.context_checked_under, other.context_checked_under);
        add(&mut self.quick_initializer, other.quick_initializer);
    }
}

/// An index of `inference_contexts`, `context_checking.checks` or `context_checked_under`.
enum ContextInProgress {
    Inference(usize),
    Check(usize),
    CheckedUnder(usize),
}

/// None of `stack[from..to]` starts over until one of `contexts` has ended.
struct UnrestartableRange {
    from: usize,
    to: usize,
    /// `Checker::work` when that was found. Every frame that was there has a lower `QueryFrame::serial`.
    work: u64,
    contexts: RestartContexts,
}

fn last_entry<E, T>(entries: &[E], name: impl Fn(&E) -> T) -> Option<(usize, T)> {
    let last = entries.len().checked_sub(1)?;
    Some((last, name(&entries[last])))
}

fn still_has<E, T: PartialEq>(
    entries: &[E],
    last: Option<(usize, T)>,
    name: impl Fn(&E) -> T,
) -> bool {
    last.is_none_or(|(at, entry)| entries.get(at).is_some_and(|it| name(it) == entry))
}

/// What `createPromiseReturnType` makes the promise for.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum PromiseSite {
    AsyncFunction,
    ImportCall,
}

impl<'p, 's> Checker<'p, 's> {
    // ───────────────────────────── access ─────────────────────────────

    #[inline]
    fn module_trees(&self, file: FileId) -> &'s ModuleTrees<'s> {
        // No shortcut for the visited file: whether `file` is that one can't be predicted.
        match (self.modules.get(file.idx())).and_then(ModuleCell::unwatched_trees) {
            Some(trees) => trees,
            None => self.look_up_trees(file),
        }
    }

    #[cold]
    #[inline(never)]
    extern "rust-cold" fn look_up_trees(&self, file: FileId) -> &'s ModuleTrees<'s> {
        self.trees_of_any_file(file)
    }

    /// `module_trees` with the bounds check inline.
    #[inline(always)]
    fn trees_of_any_file(&self, file: FileId) -> &'s ModuleTrees<'s> {
        self.modules[file.idx()].trees()
    }

    #[inline]
    pub fn hir(&self, file: FileId) -> &'p hir::File<'s> {
        &self.module_trees(file).hir
    }

    #[inline]
    pub fn bound(&self, file: FileId) -> &'p Bound<'s> {
        &self.module_trees(file).bound
    }

    #[inline]
    pub fn data(&self, ty: TypeId) -> &'p TypeData<'p> {
        self.types().get(ty)
    }

    /// `getNonDistributedTypeParameter`
    #[inline]
    pub(super) fn non_distributed(&self, ty: TypeId) -> TypeId {
        self.types().non_distributed(ty)
    }

    /// A view of the published types plus the task-local ones, which is everything the task sees.
    #[inline(always)]
    pub fn types(&self) -> Types<'p, 's> {
        Types::new(&self.p.types, &self.task.own)
    }

    #[inline]
    pub fn atoms(&self) -> Atoms<'p, 's> {
        Atoms::new(&self.p.files.atoms, &self.task.own)
    }

    #[inline(always)]
    pub fn intern(&self, data: TypeData<'s>) -> TypeId {
        self.types().intern(data)
    }

    /// `intern` for a type with lists, which are copied to the arena only if the type is new.
    #[inline(always)]
    pub fn intern_key(&self, key: TypeKey<'_>) -> TypeId {
        self.types().intern_key(key)
    }

    /// `intern_key`. For `first_request`, see `Types::as_first_request`.
    #[inline]
    fn intern_key_as(&self, key: TypeKey<'_>, first_request: FirstRequest) -> TypeId {
        let types = self.types();
        types.as_first_request(first_request, || types.intern_key(key))
    }

    /// Copies `items` into the arena, to store in a type, a signature or a table value.
    #[inline]
    pub fn list<T: Copy>(&self, items: &[T]) -> ArenaBox<'s, [T]> {
        ArenaBox::copy_from_slice_in(items, self.arena)
    }

    #[inline]
    pub fn list_of<T>(&self, items: impl IntoIterator<Item = T>) -> ArenaBox<'s, [T]> {
        ArenaBox::from_iter_in(items, self.arena)
    }

    #[inline]
    pub fn packed_list_of<T>(&self, items: impl IntoIterator<Item = T>) -> PackedList<'s, T> {
        PackedList::new_in(self.list_of(items), self.arena)
    }

    /// `IndexInfo.components`
    #[inline]
    pub fn index_components(&self, id: ComponentsId) -> &'p [IndexComponent] {
        self.types().components(id)
    }

    /// Returns the type parameter `tp` of `file`, as declared.
    #[inline]
    pub fn type_param(&self, file: FileId, tp: TypeParamId) -> TypeId {
        let recent = &self.recent_type_params[tp.0 as usize % RECENT_TYPE_PARAMS];
        if recent.get().0 == (file, tp) {
            return recent.get().1;
        }
        let declared = match self.p.declared_type_params.get(&self.task, &(file, tp)) {
            Some(cached) => cached,
            None => self.intern_type_param(file, tp),
        };
        recent.set(((file, tp), declared));
        declared
    }

    /// The `this` type parameter of the class or interface `owner`.
    pub(super) fn this_param(&self, owner: Sym) -> TypeId {
        let recent = &self.recent_this_params[owner.id.0 as usize % RECENT_THIS_PARAMS];
        if let Some((_, known)) = recent.get().filter(|it| it.0 == owner) {
            return known;
        }
        let this = self.intern(TypeData::ThisParam(owner));
        recent.set(Some((owner, this)));
        this
    }

    #[inline(never)]
    fn intern_type_param(&self, file: FileId, tp: TypeParamId) -> TypeId {
        use crate::bind::{Decl::TypeParam, ScopeKind};
        // `getDeclaredTypeOfTypeParameter(getSymbolOfDeclaration(tp))`: the declarations of a class
        // or an interface declare their type parameters in `symbol.Members`, so type parameters
        // with the same name are one symbol and one type.
        let (bound, files) = (self.bound(file), self.files());
        let scope = bound.scopes.get(bound.type_param_scope[tp.idx()].idx());
        let declarations = match scope.map(|scope| scope.kind) {
            Some(ScopeKind::Class(_) | ScopeKind::Interface(_)) => {
                files.decls_of(files.sym(file, bound.type_param_symbol[tp.idx()]))
            }
            _ => List::default(),
        };
        let (of, first) = declarations
            .iter()
            .find_map(|&(of, declaration)| match declaration {
                TypeParam(first) => Some((of, first)),
                _ => None,
            })
            .unwrap_or((file, tp));
        let created = self.intern(TypeData::TypeParam(of, first, MapperId::IDENTITY));
        (self.p.declared_type_params).insert(&self.task, (file, tp), created, Stored::new())
    }

    /// `cloneTypeParameter`: the type parameter `tp` of a signature found where the signature's outer
    /// type parameters are mapped by `outer_mapper`. With an identity mapping nothing was instantiated, so
    /// it's the declared type parameter (`resolveObjectTypeMembers`, `getObjectTypeInstantiation`).
    pub fn cloned_type_param(
        &self,
        file: FileId,
        tp: TypeParamId,
        outer_mapper: MapperId,
    ) -> TypeId {
        let outer_mapper = if self
            .types()
            .mapping(outer_mapper)
            .iter()
            .all(|p| p.0 == p.1)
        {
            MapperId::IDENTITY
        } else {
            outer_mapper
        };
        self.intern(TypeData::TypeParam(file, tp, outer_mapper))
    }

    #[inline]
    fn files(&self) -> &'p Files<'s> {
        self.files
    }

    // ───────────────────────────── queries in progress ─────────────────────────────

    /// Sets which diagnostics `check_file` computes from now on.
    pub fn set_requested(&mut self, expected: Requested) {
        self.expected = expected;
    }

    /// Sets how much stack the thread has from here on. Queries that need more yield "unresolved".
    #[cfg(any(test, feature = "test_support"))]
    pub fn set_stack_limit(&mut self, bytes: usize) {
        self.stack_base = stack_pointer();
        self.stack_limit = bytes;
        self.most_stack_of_rings = bytes;
        self.begin_stack_of_file();
    }

    /// A ring in the file before says nothing about the next.
    pub(super) fn begin_stack_of_file(&mut self) {
        self.stack_limit_of_rings = self.stack_limit;
        self.is_stack_of_rings_known = false;
        self.lacks_stack_of_rings = self.has_little_memory
            || self.has_stack_of_last_round() && self.most_stack_of_rings == self.stack_limit;
    }

    /// The thread has that much stack a second time. A thread of the tests says that it has less than it has.
    #[cfg(any(test, feature = "test_support"))]
    pub fn set_has_stack_for_questions(&mut self) {
        self.has_stack_for_questions = true;
    }

    /// From here on the stack that queries use is counted from where the caller stands: a question of whoever lowers gets as much
    /// as a task, however much of the task's the asker has in use. Returns what `end_stack_of_question` takes.
    #[inline]
    pub(crate) fn begin_stack_of_question(&mut self) -> usize {
        match self.has_stack_for_questions {
            true => std::mem::replace(&mut self.stack_base, stack_pointer()),
            false => self.stack_base,
        }
    }

    #[inline]
    pub(crate) fn end_stack_of_question(&mut self, base_of_task: usize) {
        self.stack_base = base_of_task;
    }

    #[inline]
    pub(super) fn stack_in_use(&self) -> isize {
        self.stack_base.wrapping_sub(stack_pointer()) as isize
    }

    #[inline]
    fn note_stack_in_use(&self, used: isize) {
        if used > self.deepest_stack.get() as isize {
            cold_path();
            self.deepest_stack.set(used as usize);
        }
    }

    /// True if there's little stack left for recursion.
    #[inline]
    pub(crate) fn is_stack_low(&self) -> bool {
        let used = self.stack_in_use();
        self.note_stack_in_use(used);
        if used > self.stack_limit_of_rings as isize {
            cold_path();
            self.ran_out_of_stack.set(true);
            self.times_cut_short.set(self.times_cut_short.get() + 1);
            self.note_gave_up();
            return true;
        }
        false
    }

    /// `is_stack_low` for the printer. The printer elides what's nested too deeply, which doesn't
    /// drop an error, so this doesn't count as running out of stack. The threshold leaves enough
    /// stack for the queries that the printer makes.
    #[inline]
    pub(crate) fn is_stack_low_for_printing(&self) -> bool {
        let limit = self.stack_limit_of_rings;
        self.stack_base.saturating_sub(stack_pointer()) > limit - limit / 8
    }

    /// Call when the printer elides a type for lack of stack. `in_use` was in use when it began. If most of it isn't the
    /// printer's own, what is elided isn't nested deeply, and the last round has the stack for it.
    #[cold]
    pub(crate) fn note_elided_for_lack_of_stack(&self, in_use: isize) {
        let own = self.stack_in_use() - in_use;
        if own < self.stack_limit as isize / 16 && !self.has_stack_of_last_round() {
            self.ran_out_of_stack.set(true);
            self.times_cut_short.set(self.times_cut_short.get() + 1);
            self.note_gave_up();
        }
    }

    /// True if half of the stack that queries may use is in use. It's for a recursion that
    /// typescript-go ends at `instantiationCount`, on a stack that grows.
    #[inline]
    pub(crate) fn is_half_of_stack_in_use(&self) -> bool {
        self.stack_base.saturating_sub(stack_pointer()) > self.stack_limit / 2
    }

    #[inline]
    fn is_most_of_stack_of_rings_in_use(&self) -> bool {
        let limit = self.stack_limit_of_rings;
        self.stack_base.saturating_sub(stack_pointer()) > limit - limit / 4
    }

    /// The same for what can't start over.
    #[inline]
    pub(crate) fn is_half_of_stack_of_rings_in_use(&self) -> bool {
        self.stack_base.saturating_sub(stack_pointer()) > self.stack_limit_of_rings / 2
    }

    /// True if three quarters of the stack that queries may use are in use. A chain of declarations
    /// starts over at this point (`starts_over_from_lower`), while there's still stack for the
    /// recursion between two queries, which only checks `is_stack_low`.
    #[inline]
    pub(crate) fn is_most_of_stack_in_use(&self) -> bool {
        self.stack_base.saturating_sub(stack_pointer()) > self.stack_limit - self.stack_limit / 4
    }

    /// Returns the most stack in use at any query.
    pub fn deepest_stack(&self) -> usize {
        self.deepest_stack.get()
    }

    /// What `take_ran_out_of_stack` would answer. It changes nothing.
    pub fn ran_out_of_stack(&self) -> bool {
        self.ran_out_of_stack.get()
    }

    /// Returns false if the query is already in progress further down the stack.
    #[inline(always)]
    fn enter(&mut self, q: Query) -> bool {
        let class = self.class_in_progress(q);
        if !self.take_free_class(class) {
            return self.enter_slowly(q);
        }
        self.stack.push(q);
        self.push_frame(class, 0);
        true
    }

    /// The start of `enter`. Returns false if something of `class` is in progress, or if a limit is near.
    #[inline(never)]
    fn take_free_class(&mut self, class: u32) -> bool {
        self.work += 1;
        self.found_cycle = false;
        let used = self.stack_in_use();
        let height = self.stack.len();
        if self.work >= self.task.work_trap.get()
            || used > (self.stack_limit / 2) as isize
            || height >= self.in_progress.len()
            || height == self.stack.capacity()
            || self.frames.len() == self.frames.capacity()
            || self.in_progress[class as usize] != 0
        {
            cold_path();
            return false;
        }
        self.note_stack_in_use(used);
        self.last_enter = EnterOutcome::Entered;
        if height == 0 {
            self.reset_instantiation_count_if_idle();
        }
        self.in_progress[class as usize] = height as u32 + 1;
        true
    }

    #[cold]
    #[inline(never)]
    fn enter_slowly(&mut self, q: Query) -> bool {
        let may_start_over = matches!(q, Query::Symbol(_) | Query::Return(..) | Query::Declared(_));
        let mut is_trapped = self.work >= self.task.work_trap.get();
        if self.work == self.trap_of_unwound
            && !may_start_over
            && self.unwind_to == usize::MAX
            && !self.rejects_every_query()
        {
            is_trapped = false;
            self.task.work_trap.set(self.work + 1);
            self.trap_of_unwound = self.work + 1;
        }
        if (is_trapped || self.is_stack_low()) && self.reject_for_lack_of_stack(q) {
            return false;
        }
        if self.is_in_flight(q) {
            self.unsettled_at.set(self.work);
        }
        let mut class = self.class_in_progress(q);
        let from = self.resolution_start;
        // `checkExpression` and `checkPropertyAssignment` have no re-entrancy guard, so an uncached
        // check runs again while it's in progress.
        if !(matches!(q, Query::Expr(..) | Query::LiteralProp(..)) && self.is_rechecking())
            && self.in_progress[class as usize] != 0
            && let Some(i) = self.position_in_progress(q, from)
            && self.on_reentry(q, i + from)
        {
            return false;
        }
        if from != 0
            && self.in_progress[class as usize] != 0
            && self.task.commits()
            && !self.task.is_trusted_about_every_cycle()
            && self.is_resolution(q)
            && let Some(at) = self.position_in_progress(q, 0)
            && at < from
        {
            self.note_hidden_cycle(q, at);
        }
        if may_start_over
            && !self.lacks_stack_of_rings
            && !self.unwound.is_empty()
            && self.closes_cycle_at_unwound(q)
        {
            return false;
        }
        if self.is_half_of_stack_in_use() {
            if !self.is_stack_of_rings_known {
                self.is_stack_of_rings_known = true;
                self.raise_stack_limit_of_rings();
            }
            if may_start_over && !self.lacks_stack_of_rings {
                self.note_resolution_start();
            }
            if self.is_most_of_stack_in_use() && self.starts_over_from_lower(q) {
                return false;
            }
        }
        self.last_enter = EnterOutcome::Entered;
        if self.stack.is_empty() {
            self.reset_instantiation_count_if_idle();
        }
        self.stack.push(q);
        if self.stack.len() > self.in_progress.len() {
            class = self.grow_classes_in_progress(q);
        }
        let next_of_class = self.in_progress[class as usize];
        self.in_progress[class as usize] = self.stack.len() as u32;
        self.push_frame(class, next_of_class);
        if !self.circular_when_unwound.is_empty()
            && self.circular_when_unwound.remove(&q)
            && let Some(frame) = self.frames.last_mut()
        {
            frame.circular = true;
        }
        true
    }

    #[inline(never)]
    fn push_frame(&mut self, class: u32, next_of_class: u32) {
        // A query made under a context that a non-cacheable query has pushed is non-cacheable too.
        // Diagnostics reported under a loop in progress are kept (`taint_from`).
        let (marks, incomplete_flow) = match self.frames.last() {
            Some(innermost)
                if !self.inference_contexts.is_empty()
                    && innermost.marks.tainted()
                    && !self.is_declared_outside_of_inference() =>
            {
                (innermost.marks, innermost.incomplete_flow)
            }
            _ => (Marks::default(), false),
        };
        self.frames.push(QueryFrame {
            class,
            next_of_class,
            serial: self.work,
            entry_depth: self.instantiation_depth,
            marks,
            circular: false,
            reported_from: self.reported.len() as u32,
            has_result: false,
            incomplete_flow,
            is_stored_by_nested_visit: false,
            in_place_members: InPlaceMembers::Unread,
            has_read_unassigned_type: false,
            keeps_reported: false,
            has_reported: false,
            has_lost_error_of_other_file: false,
            is_left_with_errors: false,
            may_substitute_constraints: false,
            is_quick_type: false,
            source_element: self.current_source_element,
            held_back: self.task.held_back(),
        });
    }

    /// True if the innermost query is about the type of a variable that isn't declared in any of
    /// the expressions being checked as arguments. If a loop is visible, it's in the variable's own function. If one is in
    /// progress that isn't, the variable isn't in a function.
    /// Nothing about those calls is a context for its initializer, and tsgo stores its type.
    #[cold]
    #[inline(never)]
    fn is_declared_outside_of_inference(&self) -> bool {
        // The query has no frame yet.
        let is_visible = |loop_at| self.is_flow_loop_visible_below(self.frames.len(), loop_at);
        let is_in_loop = (self.flow_loops.last()).is_some_and(|pushed| is_visible(pushed.5));
        let declared = match self.stack.last() {
            Some(&Query::Symbol(sym)) => match self.files().value_declaration(sym) {
                Some((file, crate::bind::Decl::Var(pat))) => Some((file, pat)),
                _ => None,
            },
            Some(&Query::Pat(file, pat)) => Some((file, pat)),
            _ => None,
        };
        let Some((file, pat)) = declared else {
            return false;
        };
        let hir = self.hir(file);
        let at = hir[pat].pos;
        let is_declared_outside = match root_declaration(self.bound(file), pat) {
            crate::bind::PatParent::Var(variable) => match is_in_loop {
                true => self.is_in_function_of_innermost_loop(file, variable),
                false => self.flow_loops.is_empty() || self.is_outside_of_functions(file, variable),
            },
            crate::bind::PatParent::Param(p) => {
                let function = self.bound(file).param_fn[p.idx()];
                let is_pattern = !matches!(hir[hir[p].pat].kind, crate::hir::PatKind::Ident(_));
                self.flow_loops.is_empty()
                    && function.is_some()
                    && hir[p].ty.is_none()
                    && (hir[p].default.is_some() || pat != hir[p].pat || is_pattern)
            }
            _ => false,
        };
        if is_declared_outside && self.inference_contexts.are_many() {
            return self.argument_around(file, hir.node(pat)).is_none();
        }
        is_declared_outside
            && self.inference_contexts.iter().all(|it| {
                let is_inside = || {
                    (self.start_of(file, it.node)..self.end_of_expr(file, it.node)).contains(&at)
                };
                it.file != file || !is_inside()
            })
    }

    /// Neighboring nodes are queried one after the other, so 16 of them share a cache line of `in_progress`.
    #[inline(always)]
    fn class_in_progress(&self, q: Query) -> u32 {
        let mut words = QueryWords::default();
        q.hash(&mut words);
        let line = crate::util::fx_hash(&(words.earlier ^ u64::from(words.last / 16)));
        (line >> self.in_progress_shift) as u32 ^ (words.last % 16)
    }

    /// `q` has been pushed on `stack` and has no frame yet. Returns its class among four times as many.
    #[cold]
    #[inline(never)]
    fn grow_classes_in_progress(&mut self, q: Query) -> u32 {
        self.in_progress_shift -= 2;
        let classes = self.in_progress.len() * 4;
        self.in_progress.clear();
        self.in_progress.resize(classes, 0);
        for at in 0..self.frames.len() {
            let class = self.class_in_progress(self.stack[at]);
            self.frames[at].class = class;
            self.frames[at].next_of_class = self.in_progress[class as usize];
            self.in_progress[class as usize] = at as u32 + 1;
        }
        self.class_in_progress(q)
    }

    /// Returns the position of the innermost `q` in `stack[from..]`.
    #[cold]
    #[inline(never)]
    fn position_in_progress(&self, q: Query, from: usize) -> Option<usize> {
        let innermost = self.positions_in_progress(q).next();
        let at = innermost.and_then(|it| it.checked_sub(from));
        // A resolution that's in progress below `resolution_start` begins again and reports nothing. If the checker had
        // entered the ring at a resolution above it, it would come back around to that one.
        if at.is_none()
            && self.is_resolution(q)
            && let Some(hidden) = innermost
        {
            self.task.hold_back();
            if self.keeps_ring_of_one_function(hidden) {
                return None;
            }
            let members = self.stack[hidden..].iter().map(crate::util::fx_hash);
            let ring = hidden..self.stack.len();
            let is_reachable_only_by_importers = || self.is_reachable_only_by_importers(ring);
            (self.task).enter_ring_silently(is_reachable_only_by_importers, hidden, members);
        }
        at
    }

    /// Returns the positions of `q` in `stack`, from the innermost one down.
    fn positions_in_progress(&self, q: Query) -> impl Iterator<Item = usize> {
        let mut next = self.in_progress[self.class_in_progress(q) as usize];
        std::iter::from_fn(move || {
            while next != 0 {
                let at = next as usize - 1;
                next = self.frames[at].next_of_class;
                if self.stack[at] == q {
                    return Some(at);
                }
            }
            None
        })
    }

    /// Call before `q` is resolved again in a task that isn't the first in order, where `resolutionStart` hides `stack[at]`,
    /// which is `q` too. What is found from here on may depend on where the cycle was entered. So nothing is written before
    /// the task commits. It's discarded if the cycle leads through an earlier file, whose check enters it elsewhere.
    ///
    /// The arguments of a call are checked with the types that were assigned to the parameters first, so the task is also
    /// discarded if the type of a variable or a property leads to itself through a parameter, and if the type of a parameter
    /// that is read early leads to a query from before that: TypeScript reads it later, where `resolutionStart` may not hide
    /// that query.
    #[cold]
    #[inline(never)]
    fn note_hidden_cycle(&self, q: Query, at: usize) {
        self.task.stop_writing_immediately();
        let is_of_earlier_file = |q: &Query| {
            q.syntax().is_some_and(|file| {
                !self.is_checked_for_good(file)
                    && (self.task.file)
                        .is_some_and(|visited| !self.is_checked_no_later_than(visited, file))
            })
        };
        if self.stack[at..].iter().any(is_of_earlier_file) && !self.keeps_ring_of_one_function(at) {
            self.task.discard_unless_first(|| false);
        }
        let is_parameter = |q: &Query| match *q {
            Query::ParameterSymbol(..) => true,
            Query::Pat(file, pat) => matches!(
                root_declaration(self.bound(file), pat),
                crate::bind::PatParent::Param(_)
            ),
            _ => false,
        };
        if (self.early_parameters.first()).is_some_and(|&early| at < early)
            || matches!(q, Query::Symbol(_) | Query::Return(..))
                && self.stack[at..].iter().any(is_parameter)
        {
            self.task.discard_unless_first(|| false);
        }
    }

    /// Nothing is rejected any longer because something was rejected before.
    pub(super) fn forget_rejected(&mut self) {
        self.rejected_expressions.clear();
        self.deeper_than_stack.clear();
    }

    pub(super) fn has_rejected(&self) -> bool {
        !self.rejected_expressions.is_empty() || !self.deeper_than_stack.is_empty()
    }

    pub(super) fn forget_unwound(&mut self) {
        self.restart_with = None;
        self.unwound.clear();
        self.unwound_at.clear();
        self.unwound_marked = 0..0;
        self.circular_when_unwound.clear();
    }

    /// True if nothing that the rest of the visit computes is kept. It ends at the next statement, but a class with all its
    /// members is one, and what the types of other files need has no end in sight.
    fn rejects_every_query(&self) -> bool {
        self.task.was_discarded()
    }

    /// True if every query is rejected until some frame has been popped. Then a comparison is too: it would expand generic
    /// types that refer to each other without end, because it keeps neither their variances nor any result.
    #[inline]
    fn rejects_comparison(&mut self) -> bool {
        self.task.work_trap.get() != WORK_TRAP_DISARMED && self.rejects_comparison_slowly()
    }

    #[cold]
    #[inline(never)]
    fn rejects_comparison_slowly(&mut self) -> bool {
        if self.rejects_every_query() {
            self.mark_rejected_from(0);
            return true;
        }
        let from = if self.unwind_to < self.stack.len() && self.is_unwinding() {
            self.unwind_to
        } else {
            return false;
        };
        self.bailed_out_from(from);
        true
    }

    /// The slow path of the first test in `enter`. Returns false if `q` isn't rejected.
    ///
    /// After a rejection no query in flight is cacheable. Every later query about a part of the same
    /// expression or type node would descend the same chain and be rejected again, which costs depth^3
    /// for nested calls. So the outermost one in flight is recorded, and until the end of `check_file`
    /// every query about an expression or a type node inside it is rejected immediately.
    #[cold]
    #[inline(never)]
    fn reject_for_lack_of_stack(&mut self, q: Query) -> bool {
        if self.rejects_every_query() {
            self.last_enter = EnterOutcome::Rejected;
            self.mark_rejected_from(0);
            return true;
        }
        if self.unwind_to != usize::MAX {
            if self.work == self.unwind_work && self.stack.len() > self.unwind_to {
                self.unwind_work = self.work + 1;
                self.task.work_trap.set(self.work + 1);
                self.last_enter = EnterOutcome::Rejected;
                self.bailed_out_from(self.unwind_to);
                return true;
            }
            // The frame has been popped, and it isn't one that starts over.
            self.unwind_to = usize::MAX;
            self.forget_restart();
        }
        let is_low = self.is_stack_low();
        if is_low && !self.answers_lowering && !self.has_stack_of_last_round() {
            self.needs_stack_of_last_round.set(true);
        }
        if is_low || self.is_rejected(q) {
            if !is_low {
                self.reject_types_in_flight();
            }
            self.reject_all_in_flight(q);
            self.last_enter = EnterOutcome::Rejected;
            self.bailed_out();
            return true;
        }
        self.trap_next_enter_if_needed();
        false
    }

    /// Every `enter` takes the slow path while there are `rejected_expressions`, or queries that were unwound, or every query is
    /// rejected.
    fn trap_next_enter_if_needed(&mut self) {
        let rejects = !self.rejected_expressions.is_empty()
            || !self.deeper_than_stack.is_empty()
            || self.rejects_every_query();
        let has_unwound = !self.unwound.is_empty() || !self.circular_when_unwound.is_empty();
        let next = |is_needed: bool| match is_needed {
            true => self.work + 1,
            false => WORK_TRAP_DISARMED,
        };
        self.task.work_trap.set(next(rejects || has_unwound));
        self.trap_of_unwound = next(has_unwound && !rejects);
    }

    /// Handles an `enter` of a `q` that a waiting query has unwound. For tsgo it's in progress, with the ones that were unwound
    /// after it and everything above the waiting query inside. Returns false if `q` isn't circular.
    #[cold]
    #[inline(never)]
    fn closes_cycle_at_unwound(&mut self, q: Query) -> bool {
        // Lowering asks for the types alone, and every one of them has its type when it's entered once more.
        if self.answers_lowering {
            return false;
        }
        let Some(&at) = self.unwound_at.get(&q) else {
            return false;
        };
        let unwound = &self.unwound[at];
        let height = unwound.height;
        if !unwound.is_visible {
            return false;
        }
        // TypeScript goes around once more then, from where it is. What has started over does that from a lower height, and the
        // cycles that it finds may be others.
        let goes_around_once_more = !unwound.is_resolution_of_typescript
            || self.is_resolution(q)
                && (height < self.resolution_start || self.is_resolved_since(height));
        if goes_around_once_more {
            self.ran_out_of_stack.set(true);
        }
        if goes_around_once_more || !self.is_resolution(q) {
            return false;
        }
        if self.is_behind_barrier(height) {
            return false;
        }
        self.close_cycle(height - 1);
        self.last_enter = EnterOutcome::Rejected;
        if height < self.stack.len() {
            self.mark_tainted_from(height);
        }
        self.mark_frames_circular_from(height);
        self.mark_unwound_circular_from(at);
        self.found_cycle = true;
        self.note_cycle();
        self.task.closed_a_cycle = true;
        true
    }

    fn mark_unwound_circular_from(&mut self, from: usize) {
        let len = self.unwound.len();
        let marked = self.unwound_marked.clone();
        let new = match from <= marked.end {
            true => [from..marked.start.max(from), marked.end..len],
            false => [from..len, 0..0],
        };
        for at in new.into_iter().flatten() {
            let q = self.unwound[at].query;
            self.unwound[at].is_circular |= self.is_resolution(q);
        }
        self.unwound_marked = match from <= marked.end {
            true => from.min(marked.start)..len,
            false => from..len,
        };
    }

    /// Removes `unwound[from..]`. Calls `forget` with each.
    fn truncate_unwound(&mut self, from: usize, mut forget: impl FnMut(&mut Self, Query)) {
        while self.unwound.len() > from
            && let Some(unwound) = self.unwound.pop()
        {
            if self.unwound_at.get(&unwound.query) == Some(&self.unwound.len()) {
                self.unwound_at.remove(&unwound.query);
            }
            if unwound.role == UnwoundRole::StartsOverTwice {
                let below = self.unwound.iter().rposition(|it| {
                    it.role != UnwoundRole::CircularOnly && it.query == unwound.query
                });
                if let Some(below) = below {
                    self.unwound_at.insert(unwound.query, below);
                }
            }
            if unwound.is_circular {
                self.circular_when_unwound.insert(unwound.query);
            }
            if unwound.role != UnwoundRole::CircularOnly {
                forget(self, unwound.query);
            }
        }
        let marked = &mut self.unwound_marked;
        marked.start = marked.start.min(from);
        marked.end = marked.end.min(from);
    }

    /// `q` is the innermost query. Nothing in flight is cacheable now, and nothing that a query in flight would still ask
    /// for is either, so every query is rejected until `stack` is empty.
    fn reject_all_in_flight(&mut self, q: Query) {
        self.reject_outermost_in_flight(q);
        // Not every query is about an expression or a type node. One that continues regardless ends up here again.
        self.unwind_to = 0;
        self.unwind_work = self.work + 1;
        self.task.work_trap.set(self.work + 1);
        self.forget_restart();
    }

    /// Every type and every call in flight depends on a query that's rejected from any stack height until the end of
    /// `check_file`. In a ring of n functions each one would otherwise go around to the same rejected query again.
    #[cold]
    fn reject_types_in_flight(&mut self) {
        for at in 0..self.stack.len() {
            let q = self.stack[at];
            let is_about_one_declaration =
                matches!(q, Query::Symbol(_) | Query::Return(..) | Query::Declared(_));
            if matches!(q, Query::Call(..))
                || is_about_one_declaration && !self.has_context_in_progress(q)
            {
                self.deeper_than_stack.insert(q);
            }
        }
    }

    /// Call when the queries that `starts_over_from_lower` unwound last don't start over.
    fn forget_restart(&mut self) {
        if let Some(restart) = self.restart_with.take() {
            self.truncate_unwound(restart.unwound, |_, _| {});
        }
    }

    /// Returns the file, start and end of the expression or type node that `q` is about.
    fn span_of_query(&self, q: Query) -> Option<(FileId, u32, u32)> {
        match q {
            Query::Expr(file, e) | Query::Call(file, e) => {
                Some((file, self.start_of(file, e), self.end_of_expr(file, e)))
            }
            Query::TypeNode(file, node) => {
                let node = &self.hir(file)[node];
                Some((file, node.pos, node.end.max(node.pos)))
            }
            _ => None,
        }
    }

    fn is_in_rejected_expression(&self, span: (FileId, u32, u32)) -> bool {
        self.rejected_expressions.contains(span)
    }

    /// True if `q` is about part of one of the `rejected_expressions`, or is `deeper_than_stack`.
    fn is_rejected(&self, q: Query) -> bool {
        self.deeper_than_stack.contains(&q)
            || !self.rejected_expressions.is_empty()
                && (self.span_of_query(q)).is_some_and(|span| self.is_in_rejected_expression(span))
    }

    /// Adds the outermost expression or type node in flight to `rejected_expressions`. `q` is the innermost.
    fn reject_outermost_in_flight(&mut self, q: Query) {
        let mut in_flight = self.stack.iter().chain([&q]);
        let outermost = in_flight.find_map(|&q| Some((q, self.span_of_query(q)?)));
        if let Some((outermost, span)) = outermost
            && !self.is_in_rejected_expression(span)
        {
            let span = match outermost {
                Query::TypeNode(..) => self.enclosing_statement_span(span),
                _ => span,
            };
            self.rejected_expressions.add(span);
        }
    }

    /// Returns the span of the top-level statement that contains `span`. That's what is rejected for a type node.
    ///
    /// `checkSourceElement` isn't a query, and it requests a type node's type after visiting the node's
    /// children. So the outermost type node in flight is the one it has just returned to, and the next
    /// one it returns to encloses that. That one would descend to the rejected node and be cut short,
    /// then the one around it, and so on, which costs depth^2, and more with the search in `stack`.
    fn enclosing_statement_span(&self, span: (FileId, u32, u32)) -> (FileId, u32, u32) {
        let hir = self.hir(span.0);
        let mut statements = hir.ids(hir.body).map(|s| hir[s].loc);
        match statements.find(|loc| (loc.pos..loc.end).contains(&span.1)) {
            Some(loc) => (span.0, loc.pos, loc.end.max(span.2)),
            None => span,
        }
    }

    /// Called when `is_most_of_stack_in_use` and `q` would use more. tsgo has a stack that grows.
    /// Returns true if `q` is rejected.
    ///
    /// A variable's type, a function's return type and a symbol's declared type are the same from any stack
    /// height, as long as nothing in progress is a context for them. The calls whose arguments are being checked are a
    /// context for what's declared in those arguments and for nothing else, and a loop in progress is a context for what
    /// sees it (`is_flow_loop_visible`). In that case the outermost such frame
    /// resolves the innermost one from its own height, where it can use the stack that the frames in
    /// between took, and then starts over (`retry_too_deep_query`). The frames below it don't see a
    /// rejection. That frame's query stays on `stack` meanwhile, so a ring that needs more stack than there is
    /// closes when it comes back around to it.
    ///
    /// None of the frames in between cache their result. A frame that continued regardless would recompute,
    /// from its lower height, what the frames above it couldn't finish, and a chain of functions that's n
    /// links too long would cost n^3. So every query is rejected until `stack` is back at `unwind_to`.
    ///
    /// A task that's discarded when it gives up doesn't start over. Nothing of what it would compute is kept, and the last
    /// round computes it. A question of lowering lacks stack then, so that the ones after it aren't asked.
    ///
    /// Anything else continues with the stack that's left. See `reject_for_lack_of_stack`.
    #[cold]
    #[inline(never)]
    fn starts_over_from_lower(&mut self, q: Query) -> bool {
        let has_no_context = self.contextual_binding_patterns.is_empty()
            && self.printing_floors.is_empty()
            && self.assigned_parameters.is_empty();
        if !has_no_context {
            return false;
        }
        // Its type is its declaration: that takes no stack, and what starts over for it would end up here again.
        if let Query::Symbol(sym) = q {
            let flags = self.files().flags(sym);
            let has_other_type =
                flags.intersects(SymFlags::VARIABLE | SymFlags::PROPERTY | SymFlags::ACCESSOR);
            if flags.contains(SymFlags::FUNCTION) && !has_other_type && !self.lacks_stack_of_rings {
                return false;
            }
        }
        // TypeScript has no resolution of a function whose body is in progress for its type predicate.
        let has_resolutions_of_typescript =
            !self.lacks_stack_of_rings && self.flow_memo.type_predicates_in_progress.is_empty();
        if !has_resolutions_of_typescript
            && !self.lacks_stack_of_rings
            && !self.task.was_discarded()
            && !self.is_most_of_stack_of_rings_in_use()
        {
            return false;
        }
        let floor = self.lowest_to_start_over.min(self.stack.len());
        let known = &self.failed_restart_search;
        let frame = known
            .height
            .checked_sub(1)
            .and_then(|at| self.frames.get(at));
        let is_known = frame.is_some_and(|frame| frame.serial == known.serial)
            && self.are_restart_contexts_open(&known.contexts, floor)
            && (known.above == AboveHeight::Unsearched || known.contexts.floor == floor);
        if is_known
            && match known.above {
                AboveHeight::Unsearched => false,
                AboveHeight::NothingStartsOver => true,
                AboveHeight::InProgressTwice => !self.is_most_of_stack_of_rings_in_use(),
            }
        {
            return false;
        }
        let looked_at = match is_known {
            true => known.height.max(floor),
            false => floor,
        };
        let nearest = self.innermost_restartable(looked_at);
        // `resolutionStart` where the innermost one was requested.
        let mut resolution_start = self.resolution_start;
        let innermost = match self.is_restartable(q) {
            true => Some(q),
            false => {
                if let Some(at) = nearest {
                    match self.resolution_start_of(at) {
                        Some(start) => resolution_start = start,
                        // If a call above it has changed it, nobody knows what it was.
                        None if at < resolution_start
                            && !self.lacks_stack_of_rings
                            && !self.answers_lowering
                            && !self.task.was_discarded() =>
                        {
                            return false;
                        }
                        None => {}
                    }
                }
                nearest.map(|at| self.stack[at])
            }
        };
        let outermost = innermost.and_then(|_| {
            let floor = floor.max(self.innermost_barrier().unwrap_or(0));
            self.outermost_restartable(floor)
        });
        // Lowering asks for the types alone. Where the stack ends in a ring has no say in which of them it gets.
        let has_deeper = !self.answers_lowering
            && !(self.unwound_at.is_empty() && self.deeper_than_stack.is_empty());
        let is_deeper = |q: &Query| {
            has_deeper && (self.unwound_at.contains_key(q) || self.deeper_than_stack.contains(q))
        };
        let is_final = innermost.is_some_and(|innermost| {
            has_deeper
                && (innermost != q && is_deeper(&innermost)
                    || self.stack[floor..].iter().any(is_deeper))
        });
        let has_come_around = is_final || innermost.as_ref().is_some_and(is_deeper);
        let (outermost, innermost) = match (outermost, innermost) {
            (Some(at), Some(innermost)) if self.stack[at] != innermost && !has_come_around => {
                (at, innermost)
            }
            _ => {
                if is_final || outermost.is_none() || innermost != Some(q) {
                    self.failed_restart_search = FailedRestartSearch {
                        height: self.stack.len(),
                        serial: self.frames.last().map_or(0, |frame| frame.serial),
                        above: match is_final {
                            true => AboveHeight::NothingStartsOver,
                            false => AboveHeight::Unsearched,
                        },
                        contexts: self.restart_contexts(floor),
                    };
                }
                return false;
            }
        };
        // Every one of them is in progress twice: `resolutionStart` of a call hid the first one, and the second one ends at what
        // it finds above that. From a lower height it would end somewhere else.
        let mut above = outermost..self.stack.len();
        let twice = match self.task.was_discarded() || self.answers_lowering {
            true => None,
            false => above.find(|&at| self.is_in_progress_below(at)),
        };
        if self.lacks_stack_of_rings && twice.is_some_and(|at| at < resolution_start) {
            self.ran_out_of_stack.set(true);
        }
        if let Some(at) = twice
            && !self.lacks_stack_of_rings
            && !self.is_most_of_stack_of_rings_in_use()
        {
            self.failed_restart_search = FailedRestartSearch {
                height: at + 1,
                serial: self.frames[at].serial,
                above: AboveHeight::InProgressTwice,
                // What was found doesn't depend on the other contexts.
                contexts: RestartContexts {
                    floor,
                    barrier: self.innermost_barrier(),
                    ..Default::default()
                },
            };
            return false;
        }
        let has_resolutions_of_typescript = has_resolutions_of_typescript && twice.is_none();
        self.note_gave_up();
        if self.task.was_discarded() {
            match self.answers_lowering {
                true => self.ran_out_of_stack.set(true),
                false => self.needs_stack_of_last_round.set(true),
            }
            self.reject_all_in_flight(q);
            self.last_enter = EnterOutcome::Rejected;
            self.bailed_out();
            return true;
        }
        // What is above `innermost` is entered anew when that starts over, which isn't coming around to it.
        let innermost_at = nearest.filter(|_| innermost != q);
        let unwound = self.unwound.len();
        for at in outermost + 1..self.stack.len() {
            let query = self.stack[at];
            if query == innermost {
                continue;
            }
            let starts_over = self.is_restartable(query) && innermost_at.is_none_or(|it| at < it);
            if !starts_over && (self.lacks_stack_of_rings || !self.is_resolution(query)) {
                continue;
            }
            let role = match starts_over {
                true => match self.unwound_at.insert(query, self.unwound.len()) {
                    Some(_) => UnwoundRole::StartsOverTwice,
                    None => UnwoundRole::StartsOver,
                },
                false => UnwoundRole::CircularOnly,
            };
            self.unwound.push(UnwoundQuery {
                query,
                role,
                height: outermost + 1,
                is_circular: false,
                is_visible: at >= resolution_start,
                is_resolution_of_typescript: has_resolutions_of_typescript,
            });
        }
        bun_core::scoped_log!(
            SemaCycles,
            "too deep: {:?}",
            &self.stack[self.stack.len().saturating_sub(12)..]
        );
        self.last_enter = EnterOutcome::Rejected;
        self.unwind_work = self.work + 1;
        self.task.work_trap.set(self.work + 1);
        self.unwind_to = outermost;
        self.restart_with = Some(Restart {
            innermost,
            unwound,
            resolution_start: resolution_start.min(outermost + 1),
            has_resolutions_of_typescript,
        });
        self.bailed_out_from(outermost);
        true
    }

    /// Notes `resolution_start` of the query that's entered, because it's of use only when the stack is full.
    #[cold]
    fn note_resolution_start(&mut self) {
        let height = self.stack.len();
        while (self.resolution_starts.last()).is_some_and(|noted| noted.height >= height) {
            self.resolution_starts.pop();
        }
        self.resolution_starts.push(ResolutionStart {
            height,
            serial: self.work,
            start: self.resolution_start,
        });
    }

    /// `resolution_start` when `stack[at]` was entered, if less than half of the stack was left then.
    fn resolution_start_of(&self, at: usize) -> Option<usize> {
        let above = (self.resolution_starts).partition_point(|noted| noted.height <= at);
        let noted = &self.resolution_starts[above.checked_sub(1)?];
        let is_noted = noted.height == at && self.frames[at].serial == noted.serial;
        is_noted.then_some(noted.start)
    }

    /// Every function in the files of what is in flight may be part of the same ring. If that would need more stack
    /// than `most_stack_of_rings`, `stack_limit` is all it gets, because stack that has been used once takes memory.
    #[cold]
    fn raise_stack_limit_of_rings(&mut self) {
        if self.most_stack_of_rings == self.stack_limit {
            return;
        }
        let mut symbols = crate::util::FxHashSet::<Query>::default();
        let mut returns = crate::util::FxHashSet::<Query>::default();
        let mut calls = crate::util::FxHashSet::<Query>::default();
        let mut files = crate::util::FxHashSet::<FileId>::default();
        for &q in &self.stack {
            let file = match q {
                Query::Return(file, _) => {
                    returns.insert(q);
                    file
                }
                Query::Symbol(sym) => {
                    symbols.insert(q);
                    sym.file
                }
                Query::Call(file, _) => {
                    calls.insert(q);
                    file
                }
                _ => continue,
            };
            files.insert(file);
        }
        let in_flight = symbols.len().max(returns.len()).max(calls.len());
        if in_flight == 0 {
            return;
        }
        let functions: usize = files.iter().map(|&file| self.hir(file).fns.len()).sum();
        // A ring of calls, or of variables, goes around once more for what the functions return.
        let rounds = match returns.len() < in_flight / 2 {
            true => 2,
            false => 1,
        };
        let needed = self.stack_in_use() as usize / in_flight * functions * rounds;
        if needed <= self.most_stack_of_rings - self.most_stack_of_rings / 8 {
            self.stack_limit_of_rings = self.most_stack_of_rings;
        }
    }

    /// True if the query at `stack[at]` is a resolution that's in progress further down too.
    fn is_in_progress_below(&self, at: usize) -> bool {
        let q = self.stack[at];
        let mut next = self.frames[at].next_of_class;
        while next != 0 && self.is_resolution(q) {
            let below = next as usize - 1;
            if self.stack[below] == q {
                return true;
            }
            next = self.frames[below].next_of_class;
        }
        false
    }

    fn restart_contexts(&self, floor: usize) -> RestartContexts {
        RestartContexts {
            floor,
            unwound: self.unwound_at.len(),
            has_flow_loops: !self.flow_loops.is_empty(),
            inference_context: last_entry(&self.inference_contexts, |it| (it.file, it.node)),
            context_check: last_entry(&self.context_checking.checks, |it| it.function),
            context_checked_under: last_entry(&self.context_checked_under, |it| (it.1, it.2)),
            quick_initializer: last_entry(&self.quick_initializers, |it| *it),
            barrier: self.innermost_barrier(),
        }
    }

    fn is_restartable(&self, q: Query) -> bool {
        matches!(q, Query::Symbol(_) | Query::Return(..) | Query::Declared(_))
            && !self.has_context_in_progress(q)
            && (self.flow_loops.is_empty() || self.is_resolution(q))
    }

    /// Returns None if `stack[at]` starts over. Otherwise, it doesn't before one of these has ended.
    fn contexts_preventing_restart(&self, at: usize) -> Option<RestartContexts> {
        let q = self.stack[at];
        let mut contexts = RestartContexts::default();
        if !matches!(q, Query::Symbol(_) | Query::Return(..) | Query::Declared(_)) {
            return Some(contexts);
        }
        match self.context_in_progress(q) {
            Some(ContextInProgress::Inference(at)) => {
                let it = &self.inference_contexts[at];
                contexts.inference_context = Some((at, (it.file, it.node)));
                return Some(contexts);
            }
            Some(ContextInProgress::Check(at)) => {
                let it = &self.context_checking.checks[at];
                contexts.context_check = Some((at, it.function));
                return Some(contexts);
            }
            Some(ContextInProgress::CheckedUnder(at)) => {
                let it = &self.context_checked_under[at];
                contexts.context_checked_under = Some((at, (it.1, it.2)));
                return Some(contexts);
            }
            None => {}
        }
        if self.flow_loops.is_empty() {
            return None;
        }
        contexts.has_flow_loops = true;
        if self.is_resolution(q) {
            let mut quick = self.quick_initializers.iter();
            let index = quick.position(|it| (it.0..it.1).contains(&at))?;
            contexts.quick_initializer = Some((index, self.quick_initializers[index]));
        }
        Some(contexts)
    }

    /// Returns where the part of `known` that still holds ends.
    fn valid_end_of(&self, known: &UnrestartableRange) -> usize {
        match self.are_restart_contexts_open(&known.contexts, 0) {
            true => {
                let there = (self.frames).partition_point(|frame| frame.serial < known.work);
                known.to.min(there)
            }
            false => 0,
        }
    }

    /// Returns the position of the innermost query in `stack[floor..]` that starts over. It looks at each query in flight
    /// once, unless a context that kept it from starting over has ended.
    fn innermost_restartable(&mut self, floor: usize) -> Option<usize> {
        let mut at = self.stack.len();
        let mut contexts = RestartContexts::default();
        loop {
            if let Some(known) = self.unrestartable_ranges.last() {
                let end = self.valid_end_of(known);
                let is_over = end <= known.from;
                if is_over || end == at {
                    if !is_over {
                        at = known.from;
                        contexts.include(&known.contexts);
                    }
                    self.unrestartable_ranges.pop();
                    continue;
                }
            }
            if at <= floor {
                break;
            }
            match self.contexts_preventing_restart(at - 1) {
                Some(it) => contexts.include(&it),
                None => break,
            }
            at -= 1;
        }
        if let Some(below) = self.unrestartable_ranges.last_mut() {
            below.to = below.to.min(at);
        }
        if at < self.stack.len() {
            self.unrestartable_ranges.push(UnrestartableRange {
                from: at,
                to: self.stack.len(),
                work: self.work,
                contexts,
            });
        }
        (at > floor).then(|| at - 1)
    }

    /// Returns the position of the outermost one.
    fn outermost_restartable(&self, floor: usize) -> Option<usize> {
        let mut at = floor;
        while at < self.stack.len() {
            let next = (self.unrestartable_ranges).partition_point(|known| known.from <= at);
            let known = next.checked_sub(1).map(|it| &self.unrestartable_ranges[it]);
            match known.map_or(0, |known| self.valid_end_of(known)) {
                end if end > at => at = end,
                _ if self.contexts_preventing_restart(at).is_none() => return Some(at),
                _ => at += 1,
            }
        }
        None
    }

    /// False if one of `contexts` has ended.
    fn are_restart_contexts_open(&self, contexts: &RestartContexts, floor: usize) -> bool {
        contexts.floor <= floor
            && contexts.unwound <= self.unwound_at.len()
            && (!contexts.has_flow_loops || !self.flow_loops.is_empty())
            && still_has(&self.inference_contexts, contexts.inference_context, |it| {
                (it.file, it.node)
            })
            && still_has(
                &self.context_checking.checks,
                contexts.context_check,
                |it| it.function,
            )
            && still_has(
                &self.context_checked_under,
                contexts.context_checked_under,
                |it| (it.1, it.2),
            )
            && still_has(&self.quick_initializers, contexts.quick_initializer, |it| {
                *it
            })
            && contexts.barrier <= self.innermost_barrier()
    }

    /// Returns the innermost entry of `eager` that isn't one of `loop_values`. A query from below it isn't asked for what is
    /// above it: a cycle through it is unresolved, and it would be an error without it.
    fn innermost_barrier(&self) -> Option<usize> {
        let mut loops = self.loop_values.iter().rev().peekable();
        let mut barriers = self.eager.iter().rev();
        barriers.find(|at| loops.next_if_eq(at).is_none()).copied()
    }

    /// True if what `q` is about is declared in one of the expressions being checked as arguments, or in a function whose
    /// first check is in progress or isn't published yet.
    fn has_context_in_progress(&self, q: Query) -> bool {
        if self.inference_contexts.is_empty()
            && self.context_checking.is_empty()
            && self.context_checked_under.is_empty()
        {
            return false;
        }
        match q {
            Query::Return(..) | Query::Symbol(_) | Query::Declared(_) => {
                self.context_in_progress(q).is_some()
            }
            _ => true,
        }
    }

    /// Returns the lowest index in `inference_contexts` of an expression that contains `node`.
    fn argument_around(&self, file: FileId, node: Node) -> Option<usize> {
        let hir = self.hir(file);
        let mut lowest: Option<usize> = None;
        hir.find_ancestor(node, |node| {
            if let NodeData::Expr(e) = hir.data(node)
                && let Some(at) = self.inference_contexts.lowest_place_of(file, e)
            {
                lowest = Some(lowest.map_or(at, |it| it.min(at)));
            }
            lowest == Some(0)
        });
        lowest
    }

    /// Returns one of them, for the type of one declaration. It goes through what contains the declaration. In a deep ring of
    /// functions there are as many contexts as queries in flight, and it's called for each of those.
    fn context_in_progress(&self, q: Query) -> Option<ContextInProgress> {
        let around = |file: FileId, declaration: Node| {
            if let Some(at) = self.argument_around(file, declaration) {
                return Some(ContextInProgress::Inference(at));
            }
            let hir = self.hir(file);
            let (mut check, mut under) = (None, None);
            hir.find_ancestor(declaration, |node| {
                let function = (file, hir.function_of(node));
                if function.1.is_some() {
                    check = check.or_else(|| self.context_checking.position(file, function.1));
                    let mut entries = self.context_checked_under.iter();
                    under = under.or_else(|| entries.position(|it| it.2 == function));
                }
                check.is_some()
            });
            check
                .map(ContextInProgress::Check)
                .or_else(|| under.map(ContextInProgress::CheckedUnder))
        };
        match q {
            Query::Return(file, func) => around(file, self.hir(file).node(func)),
            Query::Symbol(sym) | Query::Declared(sym) => {
                let declarations = self.files().decls_of(sym);
                (declarations.iter())
                    .find_map(|&(file, decl)| around(file, self.hir(file).node(decl)))
            }
            _ => None,
        }
    }

    /// True if a query was rejected to free the stack, and every `enter` since was rejected in turn. A query that ends
    /// meanwhile was cut short, so its result must not be kept. It may be false in a discarded task, which keeps nothing.
    fn is_unwinding(&self) -> bool {
        self.unwind_work == self.work + 1
    }

    /// Call after the `leave` of a `Query::Symbol`, a `Query::Return` or a `Query::Declared`, if
    /// `stack.len() == unwind_to`. `waiting` is that query. Returns true if the caller should start over
    /// because the query that `starts_over_from_lower` rejected now has a result.
    #[cold]
    #[inline(never)]
    fn retry_too_deep_query(&mut self, waiting: Query) -> bool {
        if !self.is_unwinding() {
            self.forget_restart();
        }
        let restart_with = self.restart_with.take();
        self.unwind_to = usize::MAX;
        self.trap_next_enter_if_needed();
        let Some(restart) = restart_with else {
            return false;
        };
        // For tsgo `waiting` is in progress all the while.
        let is_waiting = self.enter(waiting);
        let lowest_to_start_over =
            std::mem::replace(&mut self.lowest_to_start_over, self.stack.len());
        let resolution_start = match self.answers_lowering || self.lacks_stack_of_rings {
            true => self.resolution_start,
            false => restart.resolution_start,
        };
        let resolution_start = std::mem::replace(&mut self.resolution_start, resolution_start);
        let mut is_resolved = match restart.innermost {
            Query::Symbol(sym) => {
                self.type_of_symbol(sym);
                self.p.symbol_types.get(&self.task, &sym).is_some()
            }
            Query::Declared(sym) => {
                self.declared_type(sym);
                self.p.declared_types.get(&self.task, &sym).is_some()
            }
            Query::Return(file, func) => {
                self.return_type_of_fn(file, func);
                let key = (file, func);
                self.p.fn_return_types.get(&self.task, &key).is_some()
            }
            _ => false,
        };
        self.resolution_start = resolution_start;
        self.lowest_to_start_over = lowest_to_start_over;
        if is_waiting {
            let _ = self.leave(waiting);
            match restart.has_resolutions_of_typescript {
                // tsgo reports every member, and the ones that were unwound don't know.
                // Every one of them has its type all the same, and lowering reads types alone.
                false if self.left_a_cycle && !self.answers_lowering => {
                    self.ran_out_of_stack.set(true);
                }
                _ if self.left_a_cycle && !self.answers_lowering => {
                    self.circular_when_unwound.insert(waiting);
                }
                _ if self.answers_lowering && !is_resolved => {
                    is_resolved = match waiting {
                        // The result of a circular function is `any`, whatever its body has.
                        Query::Return(file, func) if self.left_a_cycle => {
                            self.store_circular_return_type(file, func);
                            true
                        }
                        // It's part of a cycle with what is below.
                        _ => self.provisional(restart.innermost).is_some(),
                    };
                }
                _ => {}
            }
        }
        self.truncate_unwound(restart.unwound, |checker, q| {
            if !is_resolved {
                checker.deeper_than_stack.insert(q);
            }
        });
        self.trap_next_enter_if_needed();
        if !is_resolved {
            self.ran_out_of_stack.set(true);
            self.reject_all_in_flight(waiting);
            self.bailed_out();
        }
        is_resolved
    }

    /// Called when the checker has come back around to `stack[i]`. Calls `Task::close_cycle`, unless the ring
    /// gives the same result no matter where it's entered. tsgo goes around until it reaches a member that it
    /// guards. Type syntax and conditional types have no guard, so a ring with only one other member closes at
    /// that member, wherever it was entered. And base constraints that lead to each other are all circular. The default
    /// of a type parameter isn't a query, and is guarded. So is a mapped type, which has its type while the constraint of
    /// its key is being resolved.
    pub(super) fn close_ring_from(&self, i: usize) {
        let mut guarded = self.stack[i..].iter().filter(|&&q| is_guarded(q));
        let are_constraints = matches!(guarded.next(), Some(Query::Constraint(_)));
        let has_default = (self.defaults_in_progress.last()).is_some_and(|it| it.1 > i);
        let has_mapped_type =
            (self.mapped_type_nodes_in_progress.last()).is_some_and(|it| it.0 > i);
        if has_default
            || has_mapped_type
            || guarded.any(|q| !are_constraints || !matches!(q, Query::Constraint(_)))
        {
            self.close_cycle(i);
        }
    }

    /// Call when the checker has come back around to `stack[from]` and goes on without an error. Returns true, and keeps the
    /// results, if the ring has nothing but the return type of a function expression and the expressions that
    /// it returns. In `useCallback(() => f())` the function is its own contextual type, so the call asks for its return type.
    ///
    /// No check enters such a ring anywhere else. It gets to those expressions from the return type or from the type predicate,
    /// and both begin at the outermost one. So the task needn't be first.
    fn keeps_ring_of_one_function(&self, from: usize) -> bool {
        // Otherwise something other than a check can ask about any expression.
        if !self.keeps_bodies_private || self.is_type_checked || !self.flow_loops.is_empty() {
            return false;
        }
        let is_expression = |q: &Query| {
            matches!(
                q,
                Query::Expr(..)
                    | Query::Call(..)
                    | Query::LiteralProp(..)
                    | Query::ReturnAtFirstLook(..)
            )
        };
        const MOST_MEMBERS: usize = 64;
        let mut below = self.stack.len().saturating_sub(MOST_MEMBERS)..=from;
        let Some(entry) = below.rfind(|&at| !is_expression(&self.stack[at])) else {
            return false;
        };
        let Query::Return(file, func) = self.stack[entry] else {
            return false;
        };
        let (hir, bound) = (self.hir(file), self.bound(file));
        let is_member = |q: &Query| {
            let pos = match *q {
                _ if *q == self.stack[entry] => return true,
                _ if q.syntax() != Some(file) => return false,
                Query::Expr(_, e) | Query::Call(_, e) => hir[e].pos,
                Query::LiteralProp(_, prop) => hir[prop].pos,
                Query::ReturnAtFirstLook(_, callback) => hir[callback].start,
                _ => return false,
            };
            match hir[func].body {
                FnBody::Expr(body) => (self.start_of(file, body)..hir[body].end).contains(&pos),
                _ => (bound.ids(bound.fns[func.idx()].returns))
                    .any(|it| (hir[it].start..hir[it].loc.end).contains(&pos)),
            }
        };
        let is_of_one_function = !hir.is_js()
            && matches!(hir[func].kind, FnKind::Arrow | FnKind::Expr)
            && !self.in_variance_computation
            && self.serialization_level == 0
            && self.stack[entry..].iter().rev().all(is_member);
        if is_of_one_function {
            let members = self.stack[entry..].iter().map(crate::util::fx_hash);
            self.task.resolve_ring(entry, members);
        }
        is_of_one_function
    }

    /// Calls `Task::close_cycle` for a cycle whose queries are all in `stack[from..]`.
    pub(super) fn close_cycle(&self, from: usize) {
        if self.is_printing_declarations {
            self.leave_declaration(from);
        }
        self.task.close_cycle_in_progress(
            |positions| self.is_reachable_only_by_importers(positions),
            &self.stack,
            &self.frames,
            from,
        );
        if self.records_cycles_entered.get() && !self.task.was_discarded() {
            self.note_cycle_entered(from);
        }
    }

    #[cold]
    #[inline(never)]
    fn close_cycle_of_measurement(
        &mut self,
        UnfinishedMeasurement { sym, stack_height }: UnfinishedMeasurement,
    ) {
        let serial = self.frames.last().map_or(0, |frame| frame.serial);
        let last = self.last_measurement_cycle;
        if last.innermost_query == serial && last.stack_height <= stack_height
            || self.task.was_discarded()
        {
            return;
        }
        self.last_measurement_cycle = MeasurementCycle {
            innermost_query: serial,
            stack_height,
        };
        self.has_uncommitted_measurement_cycle = true;
        let inside = self.stack[stack_height..].iter();
        let outermost = inside.filter_map(|&q| self.positions_in_progress(q).last());
        let from = outermost
            .min()
            .map_or(stack_height, |at| at.min(stack_height));
        self.task.close_cycle_in_progress(
            |positions| self.is_reachable_only_by_importers(positions),
            &self.stack,
            &self.frames,
            from,
        );
        if self.records_cycles_entered.get() && !self.task.was_discarded() {
            match from == stack_height {
                true => self.add_cycle_entered(Query::Variances(sym)),
                false => self.note_cycle_entered(from),
            }
        }
    }

    #[cold]
    fn note_cycle_entered(&self, from: usize) {
        let (below, members) = self.stack.split_at(from);
        let entry = below
            .iter()
            .position(|q| members.contains(q))
            .unwrap_or(from);
        let named = self.stack[..=entry].iter().rev();
        let Some(&entry) = named.into_iter().find(|q| q.file_that_names_it().is_some()) else {
            return;
        };
        self.add_cycle_entered(entry);
    }

    fn add_cycle_entered(&self, entry: Query) {
        let mut entered = self.cycles_entered.borrow_mut();
        if entered.last() != Some(&entry) {
            entered.push(entry);
        }
    }

    /// True if only files that import the current file can run any query in `stack[positions]`.
    ///
    /// That's the case when every query is about, or mentions, a declaration in the current file's import cycle
    /// (`Components`), and those files declare nothing global. An importer comes after the files it imports in program
    /// order, unless they import each other.
    ///
    /// The target of an alias is an exception. A file that prints the name of a type it doesn't import resolves the
    /// exports of every module in the program (`exporting_modules`), whether it imports them or not.
    pub(super) fn is_reachable_only_by_importers(&self, positions: std::ops::Range<usize>) -> bool {
        self.are_reachable_only_by_importers(&self.stack[positions])
    }

    fn are_reachable_only_by_importers(&self, queries: &[Query]) -> bool {
        let (files, Some(visited)) = (self.files(), self.task.file) else {
            return false;
        };
        let component_of = |file: FileId| files.components.of_file.get(file.idx());
        let is_near = |file: FileId| {
            component_of(file) == component_of(visited) && files.module(file).is_closed()
        };
        let mut mentioned = Mentioned {
            is_near: &is_near,
            is_found: false,
            seen: Default::default(),
            to_visit: Vec::new(),
        };
        queries.iter().all(|&q| {
            mentioned.is_found = q.syntax().is_some_and(is_near);
            match q {
                Query::Shape(ty)
                | Query::Properties(ty)
                | Query::Constraint(ty)
                | Query::InferredConstraint(ty)
                | Query::TypeArguments(ty)
                | Query::MappedProp(ty, _) => mentioned.ty(ty),
                Query::ReturnOfSignature(signature) => mentioned.sig(signature),
                Query::Cond(_, _, mapper) => mentioned.mapper(mapper),
                Query::AliasTarget(alias) if files.module(alias.file).is_searched_for_exports() => {
                    return false;
                }
                Query::AliasTarget(alias) => mentioned.file(alias.file),
                Query::WriteType(file, _) => mentioned.file(file),
                _ => {}
            }
            self.search_mentioned(&mut mentioned)
        })
    }

    /// True if `ty`, or a type it's built from, mentions a node or a symbol of `file`.
    fn mentions_file(&self, ty: TypeId, file: FileId) -> bool {
        self.search_mentioned(&mut Mentioned {
            is_near: &|it| it == file,
            is_found: false,
            seen: Default::default(),
            to_visit: vec![Mention::Type(ty)],
        })
    }

    fn search_mentioned(&self, mentioned: &mut Mentioned<'_>) -> bool {
        while let Some(record) = mentioned.to_visit.pop().filter(|_| !mentioned.is_found) {
            match record {
                Mention::Type(ty) => self.data(ty).visit(mentioned),
                Mention::Signature(signature) => self.types().sig(signature).visit(mentioned),
                Mention::Mapper(mapper) => {
                    for &(from, to) in self.types().mapping(mapper) {
                        mentioned.ty(from);
                        mentioned.ty(to);
                    }
                }
                Mention::Components(list) => self.types().components(list).visit(mentioned),
            }
        }
        mentioned.to_visit.clear();
        mentioned.seen.clear();
        mentioned.is_found
    }

    /// Like `close_ring_from`, for in-progress state that isn't a query and was started when `stack` had
    /// `height` entries. tsgo silently continues with the partial state. If it had entered the cycle at
    /// one of the resolutions in between, it would have reported a circular reference there instead.
    pub(super) fn close_cycle_above(&self, height: usize) {
        self.untainting_events.set(self.untainting_events.get() + 1);
        self.task.hold_back();
        self.note_state_was_read();
        if self.has_resolution_from(height) {
            self.close_cycle(height);
        }
    }

    /// True if repeating the path from `stack[i]` ends at a call that has been assigned its signature since
    /// (`resolved_meanwhile`), and the return type of that is written. The path gets there before it reaches a resolution, or
    /// the call is in `q`, an expression or a member of an object literal.
    fn ends_at_resolved_call(&self, q: Query, i: usize) -> bool {
        if self.resolved_meanwhile.is_empty() {
            return false;
        }
        let resolution = self.first_resolution_from(i);
        let has_written_return = |sig: SigId| {
            let declaration = self.sig_decl(self.types().sig_origin(sig));
            declaration.is_some_and(|(file, func, _)| self.hir(file)[func].ret.is_some())
        };
        self.resolved_meanwhile.iter().rev().any(|it| {
            let call = Query::Expr(it.file, it.call);
            let is_on_path = it.height <= resolution
                || q == call
                || q.syntax() == Some(it.file) && self.is_part_of(call, q);
            it.height > i && is_on_path && it.resolved.sig.is_some_and(has_written_return)
        })
    }

    /// Handles an `enter` of a `q` that's in progress at `stack[i]`. Returns false if `q` is restarted.
    #[cold]
    #[inline(never)]
    fn on_reentry(&mut self, q: Query, i: usize) -> bool {
        if self.is_resolution(q) || !self.keeps_ring_of_one_function(i) {
            self.close_ring_from(i);
        }
        if (self.returns_before_predicates.last()).is_some_and(|&from| from > i)
            && !self.answers_lowering
        {
            cold_path();
            self.ran_out_of_stack.set(true);
        }
        // `findResolutionCycleStartIndex` doesn't search below a resolution that has its result, so
        // the query is restarted and arrives at that result.
        if self.is_resolution(q) && self.is_resolved_since(i) {
            return false;
        }
        // `assignParameterType` and `assignBindingElementTypes` don't push a type resolution, and
        // they assign `links.resolvedType` at the end. A request in the meantime resolves the
        // declaration itself. That doesn't apply to a request that tsgo might not make (`eager`).
        if self.assigned_parameters.contains(&i) && !self.is_behind_barrier(i + 1) {
            return false;
        }
        // `contextuallyCheckFunctionExpressionOrObjectLiteralMethod` sets `NodeCheckFlagsContextChecked` before it
        // assigns the parameter types. So the function expression is checked again and gets its type immediately.
        if self.is_function_in_context_check(q) {
            return false;
        }
        // `getConditionalTypeInstantiation` has no re-entrancy check and caches its result only when it
        // returns, so the conditional type is evaluated again. The recursion ends at a type resolution
        // that detects a cycle, at members that are already installed, or at an instantiation limit.
        if matches!(q, Query::Cond(..)) {
            return false;
        }
        // `getDeclaredTypeOfEnum`, `getDeclaredTypeOfEnumMember` and `getTypeOfEnumMember` have no
        // re-entrancy check either. The second visit uses the values that `computeEnumMemberValues`
        // has assigned so far (`enum_values_in_progress`).
        let is_enum_query = match q {
            Query::Declared(sym) => {
                let flags = self.files().flags(sym);
                flags.intersects(SymFlags::ENUM | SymFlags::ENUM_MEMBER)
            }
            Query::Symbol(sym) => self.files().flags(sym).contains(SymFlags::ENUM_MEMBER),
            _ => false,
        };
        if is_enum_query && !self.is_resolution(q) {
            return false;
        }
        // Neither does `getTypeFromTypeNode`. The result gets one more level per round, up to the limit.
        if matches!(q, Query::TypeNode(..)) && self.is_runaway(i) {
            return false;
        }
        // `checkExpression`, `checkPropertyAssignment`, `getTypeFromTypeNode` and, for a declaration
        // whose name is a pattern, `getTypeForVariableLikeDeclaration` have no re-entrancy guard. The
        // second visit doesn't close a cycle if it ends in one of these ways:
        // - It gets `any` for the return type that's being resolved.
        // - It gets the result that a resolution in progress has been assigned in the meantime.
        // - It does without the base constraint that's being resolved.
        // - It finds the members in place, the intersection as is, no equivalent base type, no type predicate, or a
        //   function that gets its type immediately.
        // - It finds a loop in `flowLoopCache` that wasn't there for the first visit.
        // - It gets the signature that a call has been assigned since, before the call's errors are reported.
        // - It gets no predicate (`noTypePredicate`) from the function whose predicate is being inferred.
        // - It gets the type that a read through a class has assigned to the property.
        // - It gets no variances for the type whose variances are being measured.
        // - It gets the mapped type whose key's constraint is being resolved.
        // - It gets the conditional type that a nested evaluation has cached.
        // - It gets the members that have the error type for the type arguments that are being resolved.
        // - It's below a stale entry, where `findResolutionCycleStartIndex` stops.
        // - It's a type node below a parameter that has its result, where `findResolutionCycleStartIndex` also stops.
        // - It looks for the name that isn't found again, without the aliases in progress.
        // - It reaches the `typeToStringEx` call that led here, with no type resolution on the way, and
        //   prints one serialization level higher. That can close a cycle through what the first call
        //   is resolving. At `maxSerializationLevel` the printer returns "?" and resolves nothing.
        //   `signatureToString` has no levels. It gets `any` for the return type that the first call is resolving.
        let first_printing = self.printing_floors.iter().find(|&&floor| floor > i);
        let is_through_printing = first_printing
            .is_some_and(|&floor| !self.stack[i..floor].iter().any(|&q| self.is_resolution(q)));
        if matches!(
            q,
            Query::Expr(..) | Query::LiteralProp(..) | Query::TypeNode(..) | Query::Pat(..)
        ) && !self.is_resolution(q)
            && (is_through_printing
                || self.ends_at_non_circular_return(i)
                || self.ends_at_resolution_with_result(i)
                || self.ends_at_array_or_tuple_constraint(i)
                || self.ends_at_members_in_place(i)
                || self.ends_at_reduction_in_progress(i)
                || self.ends_at_reverse_mapped_inference_in_progress(i)
                || self.ends_at_type_predicate_in_progress(i)
                || self.ends_at_default_in_progress(i)
                || self.ends_at_mapped_type_in_progress(i)
                || self.ends_at_cached_conditional(i)
                || self.ends_at_circular_type_arguments(i)
                || self.ends_at_identical_base_type_in_progress(i)
                || self.ends_at_function_in_context_check(i)
                || self.is_flow_loop_cached_since(self.frames[i].serial)
                || self.ends_at_signature_request_for_inference(i)
                || self.ends_at_resolved_call(q, i)
                || self.ends_at_predicate_in_progress(i)
                || self.ends_at_instantiated_property(i)
                || self.ends_at_measurement_in_progress(i)
                || self.is_below_stale_resolution(i)
                || self.ends_behind_result(i)
                || matches!(q, Query::TypeNode(..)) && self.is_below_parameter_with_result(i)
                || self.ends_at_reported_name(i))
        {
            return false;
        }
        // `resolveIntersectionTypeMembers` has no guard either, and calls `setStructuredTypeMembers` at the end.
        // The same goes for `getPropertiesOfUnionOrIntersectionType`, which sets `resolvedProperties` at the end.
        if matches!(q, Query::Shape(ty) | Query::Properties(ty) if matches!(self.data(ty), TypeData::Intersection(_)))
            && self.ends_at_reduction_in_progress(i)
        {
            return false;
        }
        self.last_enter = EnterOutcome::Rejected;
        // Everything in progress between there and here is computed without the result, so it's provisional.
        let from = i + usize::from(!self.is_requested_eagerly(i));
        // The exception is a repeated request for base types. `getBaseTypes` ends by resetting the
        // members of the class or interface itself, and whatever else was resolved stays. In
        // `interface D extends M<D>`, that's the members that `M<D>` got from `D` without a base type.
        let from = match q {
            Query::Bases(sym) => {
                // `t.objectFlags &^= ObjectFlagsMembersResolved` applies only to the declared type.
                // Its shape can also be keyed with the declared type as the `this` argument.
                let declared = self.p.declared_types.get(&self.task, &sym).map(|it| it.0);
                let own_arguments = declared.and_then(|declared| match self.data(declared) {
                    TypeData::Ref { args, .. } => args.actual(),
                    _ => None,
                });
                let is_own = |f: &Query| {
                    let Query::Shape(t) = *f else { return false };
                    let TypeData::Ref { target, args } = self.data(t) else {
                        return false;
                    };
                    *target == sym
                        && (declared.is_none_or(|declared| declared == t)
                            || matches!((args.actual(), own_arguments), (Some(args), Some(own))
                                if args.split_last() == declared.as_ref().map(|this| (this, own))))
                };
                let own = self.stack[from..].iter().rposition(is_own);
                own.map_or(self.stack.len(), |above| from + above)
            }
            _ => from,
        };
        // Only base types leave frames above `i` as they are. One that TypeScript wouldn't have requested there (`eager`)
        // has no result: TypeScript requests it later, and finds the base types resolved or in a cycle.
        let barrier = (self.eager.iter().copied())
            .find(|&at| at > i && at < from && !self.loop_values.contains(&at));
        if let Some(barrier) = barrier {
            self.mark_tainted_from(barrier);
        } else if from < self.stack.len() {
            let lowest_taint = self.lowest_taint;
            self.mark_tainted_from(from);
            // A comparison that requested those members began below them, so its result stays.
            if matches!(q, Query::Bases(_)) {
                self.lowest_taint = lowest_taint.min(from + 1);
            }
        }
        // TypeScript doesn't detect an expression that's rechecked while it's being checked. It follows
        // the same path again, and the first resolution on that path becomes circular. A call that's
        // queried for an argument's contextual type while it's being resolved is different
        // (`resolvingSignature`): the caller gets no result, and that isn't an error. The same holds
        // for members that are already installed, and for a path that leads to `typeToStringEx` first.
        let marked = !self.ends_at_members_in_place(i)
            && (self.is_resolution(q) || !is_through_printing)
            && self.mark_cycle_from(i);
        self.found_cycle = marked && self.is_resolution(q);
        if self.has_members_in_place(q) {
            self.note_members_in_place();
        } else {
            self.note_cycle();
        }
        self.task.closed_a_cycle = true;
        bun_core::scoped_log!(SemaCycles, "cycle: {:?}", &self.stack[i..]);
        // `checkExpression` has no re-entrancy guard. The expression is checked again, up to the resolution
        // on that path that has just become circular, which is `any` there. So when a call is resolved
        // again, its callee has its type and its arguments have their contextual types. See
        // `recheck_in_flow_loop` for a path that ends at a visible loop. `getTypeFromTypeNode` has no guard
        // either, so the node has its type for the next request. Neither do `checkPropertyAssignment` and,
        // for a declaration whose name is a pattern, `getTypeForVariableLikeDeclaration`.
        let restarts = matches!(
            q,
            Query::Expr(..) | Query::TypeNode(..) | Query::Pat(..) | Query::LiteralProp(..)
        ) && !self.is_resolution(q);
        // From the top: the innermost resolution is the nearest.
        !(marked && restarts && (self.frames[i + 1..].iter().rev()).any(|frame| frame.circular))
    }

    /// True if `stack[i]` has begun to measure the variances of a type, with no resolution in between. `getVariances` returns an
    /// empty list until it's done, and types that need it are assumed to be related.
    fn ends_at_measurement_in_progress(&self, i: usize) -> bool {
        let mut measurements = self.unfinished_measurements.iter();
        let first = measurements.find(|it| it.stack_height > i);
        first.is_some_and(|first| first.stack_height <= self.first_resolution_from(i))
    }

    /// True if the first resolution above `stack[i]` is that of a property that has since been read through its class.
    /// `getTypeOfInstantiatedSymbol` has assigned the type then, although the property is still being resolved.
    fn ends_at_instantiated_property(&self, i: usize) -> bool {
        if self.instantiated_symbol_links.is_empty() {
            return false;
        }
        let mut above = self.stack[i + 1..].iter();
        matches!(above.find(|&&q| self.is_resolution(q)), Some(Query::Symbol(property))
            if self.instantiated_symbol_links.contains_key(property))
    }

    /// True if `q` requests the members of a type literal, of a function, class, enum or module as a value,
    /// or of a mapped type. For a type literal, `resolveAnonymousTypeMembers` begins with
    /// `setStructuredTypeMembers(t, nil, nil, nil, nil)`. `resolveAnonymousTypeMembers` calls
    /// `setStructuredTypeMembers` before it requests the base constructor type or a signature, and
    /// `resolveMappedTypeMembers` before anything else ("such that recursive references see an empty object
    /// type"). So for any caller in the meantime, `resolveStructuredTypeMembers` returns immediately.
    fn has_members_in_place(&self, q: Query) -> bool {
        matches!(q, Query::Shape(ty) if matches!(
            self.data(ty),
            TypeData::Anon {
                origin: Origin::TypeLiteral(..)
                    | Origin::ClassStatic(_)
                    | Origin::Function(_)
                    | Origin::EnumObject(_)
                    | Origin::Module(_)
                    | Origin::GlobalThis
                    | Origin::Mapped(..),
                ..
            }
        ))
    }

    /// True if `resolve_aliases_in_reach` comes before every resolution on the path from `stack[i]`.
    fn ends_at_reported_name(&self, i: usize) -> bool {
        (self.resolving_aliases_in_reach.iter())
            .any(|&depth| depth > i && !self.stack[i..depth].iter().any(|&q| self.is_resolution(q)))
    }

    /// True if a resolution that has its result is above the first one on the path from `stack[i]`.
    /// `findResolutionCycleStartIndex` doesn't search below it, so that one is restarted as well.
    fn ends_behind_result(&self, i: usize) -> bool {
        self.highest_frame_with_result()
            .is_some_and(|at| at >= i && at >= self.first_resolution_from(i))
    }

    /// True if the first resolution on the path from `stack[i]` is a return type that
    /// `getNonCircularReturnTypeOfSignature` or `getContextualReturnType` has requested.
    fn ends_at_non_circular_return(&self, i: usize) -> bool {
        !self.non_circular_returns.is_empty() && {
            let at = self.first_resolution_from(i);
            matches!(
                self.stack.get(at),
                Some(Query::Return(..) | Query::ReturnOfSignature(_))
            ) && self.non_circular_returns.contains(&at)
        }
    }

    /// True if the path from `stack[i]` leads to the body of a function whose type predicate is being inferred, with no
    /// type resolution on the way.
    fn ends_at_predicate_in_progress(&self, i: usize) -> bool {
        let first = self.predicate_floors.iter().find(|&&floor| floor > i);
        first.is_some_and(|&floor| !self.stack[i..floor].iter().any(|&q| self.is_resolution(q)))
    }

    /// True if `stack[i]` is an expression or a type node and a resolution on the path from it has its result by now.
    /// Those before it on the path are resolved again, because `findResolutionCycleStartIndex` stops there. The type of a
    /// parameter whose name is a pattern is a resolution in TypeScript, which finds the cycle.
    fn ends_at_resolution_with_result(&self, i: usize) -> bool {
        // tsc doesn't get here at all, so the visit ends as early as it can.
        if self.resolutions_with_unused_result != 0 {
            return matches!(self.stack[i], Query::Expr(..))
                && (self.frames.get(self.first_resolution_from(i)))
                    .is_some_and(|frame| frame.has_result);
        }
        matches!(self.stack[i], Query::Expr(..) | Query::TypeNode(..))
            && self.frames[i..].iter().any(|frame| frame.has_result)
    }

    /// True if the first resolution on the path from `stack[i]` is a base constraint that `instantiateMappedType`
    /// has requested. It doesn't request one that `findResolutionCycleStartIndex` finds.
    fn ends_at_array_or_tuple_constraint(&self, i: usize) -> bool {
        !self.array_or_tuple_constraint_requests.is_empty() && {
            let at = self.first_resolution_from(i);
            matches!(self.stack.get(at), Some(Query::Constraint(_)))
                && (self.array_or_tuple_constraint_requests).contains(&at)
        }
    }

    /// True if repeating the path from `stack[i]` ends before it reaches a resolution, at an
    /// intersection whose properties `getReducedType` is examining. `getReducedType` sets
    /// `ObjectFlagsIsNeverIntersectionComputed` first, and returns the intersection the next time.
    fn ends_at_reduction_in_progress(&self, i: usize) -> bool {
        if self.never_in_progress_from.is_empty() {
            return false;
        }
        let resolution = self.first_resolution_from(i);
        let mut began = self.never_in_progress_from.iter();
        began.any(|&height| height > i && height <= resolution)
    }

    /// True if repeating the path from `stack[i]` ends before it reaches a resolution, at an
    /// `inferReverseMappedType` whose worker is running. The next one for the same source and
    /// target has both `reverseExpandingFlags` and infers nothing.
    fn ends_at_reverse_mapped_inference_in_progress(&self, i: usize) -> bool {
        if self.reverse_mapped_inferences_from.is_empty() {
            return false;
        }
        let resolution = self.first_resolution_from(i);
        let mut began = self.reverse_mapped_inferences_from.iter();
        began.any(|&height| height > i && height <= resolution)
    }

    /// True if there's a resolution in `stack[i..]`.
    fn has_resolution_from(&self, i: usize) -> bool {
        match self.stack.len() - i > FRAMES_BEFORE_INDEX {
            true => (self.indexed_stack().resolutions.last()).is_some_and(|&at| at >= i),
            false => self.stack[i..].iter().any(|&q| self.is_resolution(q)),
        }
    }

    /// Returns the index in `stack` of the first resolution from `stack[i]` up, or `stack.len()` if there is none.
    fn first_resolution_from(&self, i: usize) -> usize {
        let near = self.stack.len().min(i + FRAMES_BEFORE_INDEX);
        let resolution = (i..near).find(|&at| self.is_resolution(self.stack[at]));
        resolution.unwrap_or_else(|| match near == self.stack.len() {
            true => near,
            false => self
                .indexed_stack()
                .first_resolution_from(near, self.stack.len()),
        })
    }

    #[cold]
    #[inline(never)]
    fn indexed_stack(&self) -> std::cell::RefMut<'_, StackIndex> {
        debug_assert!(self.frames.len() == self.stack.len());
        let mut index = self.stack_index.borrow_mut();
        index.bring_up_to_date(
            &self.frames,
            |at| self.is_resolution(self.stack[at]),
            |at| self.has_members_in_place_before_result(self.stack[at]),
        );
        index
    }

    fn has_members_in_place_before_result(&self, q: Query) -> bool {
        self.has_members_in_place(q) || matches!(q, Query::Enum(..))
    }

    /// True if repeating the path from `stack[i]` ends before it reaches a resolution, at a type
    /// parameter whose default is being resolved. `getResolvedTypeParameterDefault` assigns
    /// `resolvingDefaultType` first, and returns `circularConstraintType` the next time.
    fn ends_at_default_in_progress(&self, i: usize) -> bool {
        if self.defaults_in_progress.is_empty() {
            return false;
        }
        let resolution = self.first_resolution_from(i);
        let mut began = self.defaults_in_progress.iter();
        began.any(|&(_, height, _)| height > i && height <= resolution)
    }

    /// True if repeating the path from `stack[i]` ends before it reaches a resolution, at a mapped
    /// type node whose key's constraint is being resolved. `getTypeFromMappedTypeNode` sets
    /// `links.resolvedType` first.
    fn ends_at_mapped_type_in_progress(&self, i: usize) -> bool {
        if self.mapped_type_nodes_in_progress.is_empty() {
            return false;
        }
        let resolution = self.first_resolution_from(i);
        let mut began = self.mapped_type_nodes_in_progress.iter();
        began.any(|&(height, _)| height > i && height <= resolution)
    }

    /// True if repeating the path from `stack[i]` ends before it reaches a resolution, at a conditional type that has been
    /// evaluated again since. `getConditionalTypeInstantiation` caches its result when it returns.
    fn ends_at_cached_conditional(&self, i: usize) -> bool {
        if self.provisional.is_empty() {
            return false;
        }
        let is_cached = |q: &Query| {
            matches!(q, Query::Cond(..))
                && self.provisional.get(q).is_some_and(|entry| {
                    let frame = self.frames.get(entry.depth as usize);
                    frame.is_some_and(|frame| frame.serial == entry.serial)
                })
        };
        let resolution = self.first_resolution_from(i);
        self.stack[i..resolution].iter().any(is_cached)
    }

    /// True if the first resolution on the path from `stack[i]` is of type arguments, and the members
    /// of the type reference have been requested since.
    fn ends_at_circular_type_arguments(&self, i: usize) -> bool {
        if self.circular_type_arguments.is_empty() {
            return false;
        }
        match self.stack.get(self.first_resolution_from(i)) {
            Some(Query::TypeArguments(ty)) => self.circular_type_arguments.contains(ty),
            _ => false,
        }
    }

    /// True if repeating the path from `stack[i]` ends before it reaches a resolution, at a type
    /// reference whose base types `getSingleBaseForNonAugmentingSubtype` has requested. It sets
    /// `ObjectFlagsIdenticalBaseTypeCalculated` first, and returns nil the next time.
    fn ends_at_identical_base_type_in_progress(&self, i: usize) -> bool {
        if self.identical_base_types_in_progress.is_empty() {
            return false;
        }
        let resolution = self.first_resolution_from(i);
        let mut began = self.identical_base_types_in_progress.iter();
        began.any(|&(_, height)| height > i && height <= resolution)
    }

    /// True if `q` is the check of a function expression or of a method of an object literal for
    /// which `contextuallyCheckFunctionExpressionOrObjectLiteralMethod` has set
    /// `NodeCheckFlagsContextChecked` and hasn't returned.
    fn is_function_in_context_check(&self, q: Query) -> bool {
        matches!(q, Query::Expr(file, e)
            if matches!(self.hir(file)[e].kind, ExprKind::Fn(func)
                if self.context_checking.contains(file, func)))
    }

    /// True if repeating the path from `stack[i]` ends before it reaches a resolution, at such a
    /// function. It gets its type immediately, and neither its parameters nor its return type are
    /// requested again. False for a request that tsgo might not make (`eager`).
    fn ends_at_function_in_context_check(&self, i: usize) -> bool {
        if self.context_checking.is_empty() || self.is_behind_barrier(i + 1) {
            return false;
        }
        let resolution = self.first_resolution_from(i);
        let mut before_first_resolution = self.stack[i..resolution].iter();
        before_first_resolution.any(|&q| self.is_function_in_context_check(q))
    }

    /// True if repeating the path from `stack[i]` ends before it reaches a resolution, because it goes through
    /// `instantiateTypeWithSingleGenericCallSignature`, and `checkExpressionEx` doesn't call that in `CheckModeNormal`. False
    /// for a request that tsgo might not make (`eager`).
    fn ends_at_signature_request_for_inference(&self, i: usize) -> bool {
        if self.signature_requests_for_inference.is_empty()
            || self.is_behind_barrier(i + 1)
            || !self.check_mode().is_empty()
        {
            return false;
        }
        let is_under_mode = |q: &Query| matches!(q, Query::Expr(..) | Query::LiteralProp(..));
        (self.signature_requests_for_inference.iter())
            .any(|&height| height > i && self.stack[i..height].iter().all(is_under_mode))
    }

    /// True if repeating the path from `stack[i]` ends before it reaches a resolution, at members
    /// that are already installed or at the values of an enum declaration that are being computed.
    fn ends_at_members_in_place(&self, i: usize) -> bool {
        let resolution = self.first_resolution_from(i);
        // `resolveDeclaredMembers` has them in place while it resolves the index signatures,
        // and `getResolvedMembersOrExportsOfSymbol` has the early-bound ones in place while it
        // binds the rest. `computeEnumMemberValues` has set `NodeCheckFlagsEnumValuesComputed`.
        let is_before_resolution = |height: usize| height > i && height <= resolution;
        let mut members = self.declared_index_infos_in_progress.iter();
        members.any(|it| is_before_resolution(it.0))
            || (self.late_binding.iter()).any(|it| is_before_resolution(it.0))
            || match resolution - i > FRAMES_BEFORE_INDEX {
                true => self.indexed_stack().has_members_in_place(i..resolution),
                false => (self.stack[i..resolution].iter())
                    .any(|&q| self.has_members_in_place_before_result(q)),
            }
    }

    /// True if re-entering `stack[i]` is a recursion that tsgo doesn't detect. `getTypeFromTypeNode`,
    /// `getTypeAliasInstantiation` and `getConditionalType` don't push a type resolution and cache their result
    /// only when they return, so a cycle that consists only of type nodes and conditional types runs into an
    /// instantiation limit. tsgo ends the cycle where it defers a type reference
    /// (`getObjectTypeInstantiation`), which here is an `instantiate` nested in the reference's `instantiate`.
    fn is_runaway(&self, i: usize) -> bool {
        let (cycle, frames) = (&self.stack[i..], &self.frames[i..]);
        cycle
            .iter()
            .all(|q| matches!(q, Query::TypeNode(..) | Query::Cond(..)))
            // Every round adds an instantiation level. That can happen without a conditional type,
            // because `instantiateMappedArrayType` instantiates the template immediately.
            && (cycle.iter().any(|q| matches!(q, Query::Cond(..)))
                || self.instantiation_depth > frames[0].entry_depth)
            && (frames.iter().zip(&frames[1..])).all(|(a, b)| b.entry_depth <= a.entry_depth + 1)
            && frames
                .last()
                .is_some_and(|last| self.instantiation_depth <= last.entry_depth + 1)
    }

    /// True if the query at `stack[i]` is itself one that TypeScript wouldn't have made there (`eager`). What it finds
    /// in progress differs from what TypeScript finds where it does make the query. For example, the parameter types of
    /// `a` are computed for `a()` behind the barrier of `getResolvedSignature`, and TypeScript requests one after that
    /// call has returned. So a cycle that closes at this query isn't marked, and the query has no result either.
    fn is_requested_eagerly(&self, i: usize) -> bool {
        self.eager.contains(&i) && !self.loop_values.contains(&i)
    }

    /// True if a query in progress that TypeScript wouldn't have made there (`eager`) has no result. TypeScript makes it
    /// later, with other queries in progress, so what's checked under it now is checked again then.
    fn is_under_eager_request_without_result(&self) -> bool {
        let has_no_result = |&at: &usize| {
            self.is_requested_eagerly(at)
                && self
                    .frames
                    .get(at)
                    .is_some_and(|frame| frame.marks.tainted())
        };
        self.eager.iter().any(has_no_result)
    }

    /// Call for a cycle that isn't marked because of a barrier at or above `stack[i]`.
    fn note_interrupted_barrier(&mut self, i: usize) {
        let barrier = match self.is_requested_eagerly(i) {
            true => Some(i),
            false => self
                .eager
                .iter()
                .copied()
                .find(|at| *at > i && !self.loop_values.contains(at)),
        };
        let first_predicate = self.predicate_floors.first().copied().unwrap_or(usize::MAX);
        let Some(barrier) = barrier.filter(|&at| at < self.frames.len() && first_predicate <= at)
        else {
            return;
        };
        let innermost = self.frames.last().map_or(0, |frame| frame.serial);
        let around = self.interrupted_barrier.filter(|it| {
            it.0 < barrier
                && self
                    .frames
                    .get(it.0)
                    .is_some_and(|frame| frame.serial == it.1)
        });
        let (barrier, serial) =
            around.map_or((barrier, self.frames[barrier].serial), |it| (it.0, it.1));
        self.interrupted_barrier = Some((barrier, serial, innermost));
    }

    /// True if a cycle hasn't been marked because of a barrier that's still there, below `stack[i]`, since `stack[i]` was entered.
    /// TypeScript makes another query instead of the one behind the barrier, and that one closes that cycle first.
    fn is_interrupted_since(&self, i: usize) -> bool {
        self.interrupted_barrier
            .is_some_and(|(barrier, serial, innermost)| {
                barrier < i
                    && self.frames[barrier].serial == serial
                    && self.frames[i].serial <= innermost
            })
    }

    /// The index of `interrupted_barrier` if it's still there.
    fn interrupted_barrier_in_progress(&self) -> Option<usize> {
        let (barrier, serial, _) = self.interrupted_barrier?;
        let frame = self.frames.get(barrier)?;
        (frame.serial == serial).then_some(barrier)
    }

    /// `pushTypeResolution` when the query is already in progress at `i`. Every resolution from
    /// there up is in the cycle and resolves to `any`. Returns false and marks nothing if
    /// TypeScript doesn't search that far down, or wouldn't have made the query.
    fn mark_cycle_from(&mut self, i: usize) -> bool {
        if i < self.resolution_start || self.is_resolved_since(i) {
            return false;
        }
        if self.is_requested_eagerly(i) || self.is_behind_barrier(i + 1) {
            self.unmarked_rejections += 1;
            self.note_interrupted_barrier(i);
            return false;
        }
        if self.is_interrupted_since(i) {
            self.unmarked_rejections += 1;
            self.interrupted_cycle_at = self.work;
            return false;
        }
        self.mark_frames_circular_from(i);
        if !self.unwound.is_empty() && !self.answers_lowering && !self.lacks_stack_of_rings {
            let above = self.unwound.partition_point(|it| it.height <= i);
            self.mark_unwound_circular_from(above);
        }
        for in_progress in &mut self.mapped_constraints_in_progress {
            in_progress.2 |= in_progress.1 > i;
        }
        true
    }

    /// Rejects a request for a decorator in progress since `height`, if TypeScript wouldn't have made it there (`eager`).
    fn reject_decorator_behind_barrier(&mut self, height: usize) -> bool {
        if !self.is_behind_barrier(height) {
            return false;
        }
        cold_path();
        self.close_ring_from(height);
        if height < self.stack.len() {
            self.mark_tainted_from(height);
        }
        self.note_cycle();
        self.task.closed_a_cycle = true;
        true
    }

    fn mark_frames_circular_from(&mut self, i: usize) {
        // Nearly every member of one cycle is a member of the cycle before.
        let mut unmarked: smallvec::SmallVec<[std::ops::Range<usize>; 2]> = Default::default();
        match self.assigned_parameters.is_empty() {
            true => {
                let marked = &mut self.resolutions_marked_circular;
                marked.add_from(&self.frames, i, |new| unmarked.push(new));
            }
            false => unmarked.push(i..self.stack.len()),
        }
        for j in unmarked.into_iter().flatten() {
            let q = self.stack[j];
            if !self.is_resolution(q) || j != i && self.assigned_parameters.contains(&j) {
                continue;
            }
            if !self.frames[j].circular {
                bun_core::scoped_log!(SemaCycles, "CIRCLE {:?} in {:?}", q, &self.stack[i..]);
            }
            self.frames[j].circular = true;
        }
    }

    /// The end of `getTypeOfMappedSymbol`, where `popTypeResolution` finds the cycle. Reports 2615 at `c.currentNode`.
    pub(super) fn circular_mapped_property(
        &mut self,
        mapped: TypeId,
        name: Atom,
        reentered_through_members: bool,
    ) {
        // `resolveMappedTypeMembers` resolves the constraint `keyof R` first, and
        // `resolveReverseMappedTypeMembers` resolves the type of every public property of `R`'s
        // source. tsgo finds a cycle through one of those there, with no mapped symbol in progress.
        if reentered_through_members
            && (self.types().object_flags(mapped)).contains(ObjectFlags::HAS_REVERSE_MAPPED)
        {
            return;
        }
        let at = match self.current_node().or(self.current_source_element) {
            Some(current) => self.span_of_current_node(current),
            // A check after `check_source_file`. See `error_at_current_node`.
            None => match self.outermost_comparison.flatten() {
                Some(error_node) => error_node,
                None => return,
            },
        };
        let property = match self.prop_ref(mapped, name) {
            Some((prop, _)) => Arg::Prop(prop),
            None => Arg::Atom(name),
        };
        let diagnostic = self.new_diagnostic(at, 2615, &[property, Arg::Type(mapped)]);
        // The id of `mapped` can be task-local, and each task is at a different node.
        let declaration = self.mapped_origin(mapped).map(|it| (it.0, it.1));
        let entry = crate::util::fx_hash(&(diagnostic.code, declaration, &diagnostic.args));
        self.add_diagnostic_of(Some(Query::comparison(entry)), diagnostic);
    }

    fn height_of_nearest_resolution(&self, below: usize) -> usize {
        debug_assert!(below <= self.frames.len());
        let mut known = self.nearest_resolutions.borrow_mut();
        if known.len() < below {
            known.resize(below, (0, 0));
        }
        let mut height = below;
        let (nearest, asked_from) = loop {
            if height == 0 {
                break (0, 0);
            }
            let (serial, nearest) = known[height - 1];
            if serial == self.frames[height - 1].serial {
                break (nearest as usize, height);
            }
            if self.is_resolution(self.stack[height - 1]) {
                break (height, height - 1);
            }
            height -= 1;
        };
        for at in asked_from..below {
            known[at] = (self.frames[at].serial, nearest as u32);
        }
        nearest
    }

    /// True if `q` is a query that TypeScript tracks as well (`TypeSystemPropertyName`): the type of a named
    /// declaration, the return type of a function, the base types of a class or an interface, the target of a
    /// type alias, the base constraint of a type, or whether a parameter's initializer can be `undefined`. In
    /// TypeScript a circular one is an error and resolves to `any`. Here, any other circular query is unresolved.
    fn is_resolution(&self, q: Query) -> bool {
        match q {
            Query::Return(..)
            | Query::ReturnOfSignature(_)
            | Query::MappedProp(..)
            | Query::Bases(_)
            | Query::BaseConstructor(_)
            | Query::Constraint(_)
            | Query::InitializerIsUndefined(..)
            | Query::TypeArguments(_)
            | Query::AliasTarget(_)
            | Query::WriteType(..)
            | Query::ParameterSymbol(..) => true,
            // `getTypeOfSymbol` tests for a variable or a property first.
            // `getTypeOfFuncClassEnumModule` and `getTypeOfEnumMember` don't push a resolution.
            Query::Symbol(sym) => {
                let flags = self.files().flags(sym);
                flags.intersects(SymFlags::VARIABLE | SymFlags::PROPERTY | SymFlags::MODULE_EXPORTS)
                    || !flags.intersects(
                        SymFlags::FUNCTION
                            | SymFlags::CLASS
                            | SymFlags::ENUM
                            | SymFlags::VALUE_MODULE
                            | SymFlags::ENUM_MEMBER,
                    )
            }
            // A missing name is an identifier.
            Query::Pat(file, pat) => {
                matches!(
                    self.hir(file)[pat].kind,
                    PatKind::Ident(_) | PatKind::Missing
                )
            }
            // `getTypeOfAccessors` of an accessor of an object literal. `Query::Return` of the
            // getter is only `getReturnTypeOfSignature`.
            Query::LiteralProp(file, p) => {
                matches!(self.hir(file)[p].kind, PropKind::Getter | PropKind::Setter)
            }
            // `getDeclaredTypeOfTypeAlias` is the only one to push `TypeSystemPropertyNameDeclaredType`.
            Query::Declared(sym) => self.files().flags(sym).contains(SymFlags::TYPE_ALIAS),
            _ => false,
        }
    }

    /// `typeResolutionHasProperty` for the frames from `i` up. In tsgo, `links` belong to one
    /// checker. A result that another thread has cached in the meantime is a valid value for any
    /// caller, but it's unrelated to the queries this checker has in flight.
    fn is_resolved_since(&self, i: usize) -> bool {
        self.highest_frame_with_result().is_some_and(|at| at >= i)
            || self.is_below_stale_resolution(i)
    }

    /// `highest_frame_with_result() >= i`, and that's the frame of a parameter that has a type annotation.
    fn is_below_parameter_with_result(&self, i: usize) -> bool {
        use crate::bind::PatParent::Param;
        let at = self.highest_frame_with_result().filter(|&at| at >= i);
        let Some(Query::Pat(file, pat)) = at.map(|at| self.stack[at]) else {
            return false;
        };
        matches!(self.bound(file).pat_parent[pat.idx()], Param(p) if self.hir(file)[p].ty.is_some())
    }

    /// A frame that is still there has everything below it still there.
    fn highest_frame_with_result(&self) -> Option<usize> {
        let mut with_result = self.frames_with_result.borrow_mut();
        while let Some(&(at, serial)) = with_result.peek() {
            let frame = self.frames.get(at as usize);
            if frame.is_some_and(|frame| frame.serial == serial) {
                return Some(at as usize);
            }
            with_result.pop();
        }
        None
    }

    /// True if there's a stale entry on `typeResolutions` above `stack[i]`.
    fn is_below_stale_resolution(&self, i: usize) -> bool {
        (self.stale_resolutions.last()).is_some_and(|stale| stale.0 > i)
    }

    /// False if `q` isn't on `stack`. Reads the per-class counter that `enter` tests before it scans the stack.
    #[inline(always)]
    fn may_be_in_flight(&self, q: Query) -> bool {
        self.in_progress[self.class_in_progress(q) as usize] != 0
    }

    /// True if `q` is on `stack`. It goes through the entries of the class of `q` alone.
    #[inline(always)]
    fn is_in_flight(&self, q: Query) -> bool {
        self.innermost_in_flight(q).is_some()
    }

    /// The position of the innermost `q` on `stack`.
    #[inline(always)]
    fn innermost_in_flight(&self, q: Query) -> Option<usize> {
        match self.in_progress[self.class_in_progress(q) as usize] {
            0 => None,
            innermost => self.innermost_of_class(innermost, q),
        }
    }

    /// `next`: the entry of `in_progress` for the class of `q`.
    #[inline(never)]
    fn innermost_of_class(&self, mut next: u32, q: Query) -> Option<usize> {
        loop {
            let at = next.checked_sub(1)? as usize;
            if self.stack[at] == q {
                return Some(at);
            }
            next = self.frames[at].next_of_class;
        }
    }

    /// The position of the outermost `q` in `stack[from..]`, counted from the bottom of `stack`.
    fn outermost_in_flight(&self, q: Query, from: usize) -> Option<usize> {
        let positions = self.positions_in_progress(q);
        positions.take_while(|&at| at >= from).last()
    }

    /// `resolvedX == nil && findResolutionCycleStartIndex(target, property) >= 0`, from this checker's own state.
    ///
    /// The caller goes on without the result of `q` and reports nothing. If the checker had entered the ring at one of
    /// the resolutions since, it would ask for `q` here, come back around to that resolution and report it as circular.
    #[inline(always)]
    fn is_resolving(&self, q: Query) -> bool {
        self.may_be_in_flight(q) && self.is_resolving_slowly(q)
    }

    fn is_resolving_slowly(&self, q: Query) -> bool {
        let from = self.resolution_start.min(self.stack.len());
        let at = self.positions_in_progress(q).next();
        let at = at.filter(|&i| i >= from && !self.is_resolved_since(i));
        if let Some(i) = at {
            self.note_state_was_read();
            if self.stack[i + 1..].iter().any(|&q| self.is_resolution(q)) {
                self.close_cycle(i);
            }
        }
        at.is_some()
    }

    /// True if `assignParameterType`, without a contextual type, has requested `q` further down the stack. Until it assigns
    /// `links.resolvedType`, nothing does.
    #[cold]
    #[inline(never)]
    fn is_parameter_being_assigned(&self, q: Query) -> bool {
        (self.assigned_from_declarations.iter()).any(|&at| self.stack.get(at) == Some(&q))
    }

    /// Call when this checker has cached a result for `q`. Marks the frames of `q` that are still on the stack.
    #[cold]
    #[inline(never)]
    fn note_result(&mut self, q: Query) {
        if self.is_resolution(q) {
            self.highest_frame_with_result();
            let mut next = self.in_progress[self.class_in_progress(q) as usize];
            while next != 0 {
                let at = next as usize - 1;
                next = self.frames[at].next_of_class;
                if self.stack[at] != q {
                    continue;
                }
                // So do the ones further down.
                if self.frames[at].has_result {
                    break;
                }
                self.frames[at].has_result = true;
                let with_result = self.frames_with_result.get_mut();
                with_result.push((at as u32, self.frames[at].serial));
            }
        }
    }

    /// See `QueryFrame::is_stored_by_nested_visit`.
    #[inline(always)]
    fn note_stored_by_nested_visit(&mut self, q: Query) {
        let innermost_of_class = self.in_progress[self.class_in_progress(q) as usize];
        if innermost_of_class != 0 {
            self.mark_stored_by_nested_visit(q, innermost_of_class);
        }
    }

    #[cold]
    #[inline(never)]
    fn mark_stored_by_nested_visit(&mut self, q: Query, innermost_of_class: u32) {
        let mut next = innermost_of_class;
        while next != 0 {
            let at = next as usize - 1;
            next = self.frames[at].next_of_class;
            if self.stack[at] == q {
                self.frames[at].is_stored_by_nested_visit = true;
                // To print the message of an error in this frame, the expression was checked again.
                self.frames[at].keeps_reported |=
                    (self.printing_floors.last()).is_some_and(|&floor| at < floor);
            }
        }
    }

    /// See `QueryFrame::in_place_members`. `height` is that of the
    /// `anonymous_members_in_place` entry that was read. A comparison that began since then isn't
    /// stored either, because in tsgo the entry of one that began earlier replaces it.
    fn note_members_in_place_read_above(&mut self, height: usize) {
        self.taints_not_by_circular_returns += 1;
        self.lowest_taint = self.lowest_taint.min(height);
        for at in height..self.stack.len() {
            let q = self.stack[at];
            // `checkExpressionCached` does store, and then nothing visits the expression or any
            // part of it again, except a visit that's already in progress further down.
            if let Query::Expr(file, e) = q
                && (self.is_checked_by_check_expression_cached(file, e)
                    || self.is_checked_for_assignment_declaration(file, e, at))
                && !self.quick_initializers.iter().any(|quick| quick.1 == at)
                && !self.stack[..at].contains(&q)
            {
                break;
            }
            let members = &mut self.frames[at].in_place_members;
            if *members == InPlaceMembers::Unread
                && matches!(q, Query::Expr(..) | Query::LiteralProp(..))
            {
                *members = InPlaceMembers::Read;
            }
        }
    }

    /// True if `getAssignmentDeclarationInitializerType` is what checks `e`, the query at `stack[at]`: an assignment to
    /// `module.exports` or to a property of `exports` assigns `e`, and the query below isn't the check of the
    /// assignment. That's a `checkExpressionCached`, whereas `checkBinaryExpression` checks `e` again.
    fn is_checked_for_assignment_declaration(&self, file: FileId, e: ExprId, at: usize) -> bool {
        use crate::bind::{JsDeclarationKind, Parent, assignment_declaration_kind};
        let (hir, bound) = (self.hir(file), self.bound(file));
        let is_assigned_by = |parent: ExprId, value: ExprId| {
            parent.is_some()
                && matches!(hir[parent].kind, ExprKind::Assign { value: assigned, .. } if assigned == value)
        };
        let Parent::Expr(parent) = bound.parent_of_expr(e) else {
            return false;
        };
        let is_checked_by_assignment =
            at.checked_sub(1).map(|below| self.stack[below]) == Some(Query::Expr(file, parent));
        if !is_assigned_by(parent, e) || is_checked_by_assignment {
            return false;
        }
        // `GetRightMostAssignedExpression`
        let (mut assignment, mut value) = (parent, e);
        while is_assigned_by(assignment, value) {
            if matches!(
                assignment_declaration_kind(hir, assignment),
                JsDeclarationKind::ModuleExports | JsDeclarationKind::ExportsProperty(_)
            ) {
                return true;
            }
            let Parent::Expr(outer) = bound.parent_of_expr(assignment) else {
                return false;
            };
            (assignment, value) = (outer, assignment);
        }
        false
    }

    /// `getTypeOfVariableOrParameterOrProperty` has returned a type that isn't `links.resolvedType`, which a request in between
    /// has assigned. The caller gets the one type, and the next check of the expressions in progress gets the other. So they
    /// are stored only where tsgo stores them. What is stored doesn't follow from the assigned type, so another task must see
    /// both or neither.
    #[cold]
    #[inline(never)]
    fn note_unassigned_type(&mut self) {
        self.task.keep_results_of_cycle(0);
        self.keep_errors_about_unassigned_type();
        self.mark_unassigned_type();
    }

    /// `note_unassigned_type`, for a caller that has read a result computed from such a type.
    #[cold]
    #[inline(never)]
    fn mark_unassigned_type(&mut self) {
        let first_loop_at = self.first_flow_loop_pushed_at().unwrap_or(0);
        let is_in_loop = self.is_in_flow_loop();
        let is_quick = |at: usize| {
            self.frames[at].is_quick_type
                || self.quick_initializers.iter().any(|quick| quick.1 == at)
        };
        // `checkExpressionCached` stores nothing with a check mode.
        let is_first_look =
            |at: usize| at > 0 && matches!(self.stack[at - 1], Query::ReturnAtFirstLook(..));
        let is_stored = |at: usize| match self.stack[at] {
            Query::Expr(file, e) => {
                !is_quick(at)
                    && (self.is_checked_by_check_expression_cached(file, e) && !is_first_look(at)
                        || !is_in_loop
                            && matches!(
                                self.hir(file)[e].kind,
                                ExprKind::Call(_) | ExprKind::New(_)
                            ))
            }
            // `getResolvedSignature` doesn't store it then.
            Query::Call(..) => !is_in_loop,
            Query::LiteralProp(..) => false,
            _ => true,
        };
        let innermost = (0..self.stack.len()).rposition(is_stored);
        // What was entered before the first loop ends when `flowLoopStack` is empty again, and tsgo stores it then: the
        // call of the statement that the walk is at gets its signature.
        let from = innermost.map_or(0, |at| at + 1).max(first_loop_at);
        if from >= self.stack.len() {
            return;
        }
        // Nothing checks the expression of a statement again.
        if !is_in_loop && innermost.is_none() {
            return;
        }
        // The rest of the call sees the type that its callee got. An argument is checked again where its error is reported.
        if !is_in_loop
            && let Some(at) = innermost
            && matches!(self.stack[at], Query::Call(..) | Query::Expr(..))
            && !self.is_argument_of_call(at)
        {
            return;
        }
        self.taints += 1;
        self.lowest_taint = self.lowest_taint.min(from);
        self.note_taint_event(from);
        self.note_state_was_read();
        for at in from..self.frames.len() {
            self.fully_marked.taint(&mut self.frames, at);
            self.frames[at].has_read_unassigned_type = true;
            self.frames[at].keeps_reported = true;
        }
    }

    /// True if `stack[at]` is the resolution of a call, and the next query is for one of its arguments.
    fn is_argument_of_call(&self, at: usize) -> bool {
        let Query::Call(file, call) = self.stack[at] else {
            return false;
        };
        let hir = self.hir(file);
        let (ExprKind::Call(c) | ExprKind::New(c)) = hir[call].kind else {
            return false;
        };
        (hir.ids(hir[c].args)).any(|arg| self.stack.get(at + 1) == Some(&Query::Expr(file, arg)))
    }

    /// Call where the innermost query gets a type that isn't `links.resolvedType`. No later check of the expression sees that
    /// type, and tsgo doesn't drop the errors about it.
    fn keep_errors_about_unassigned_type(&mut self) {
        for at in (0..self.stack.len()).rev() {
            self.frames[at].keeps_reported = true;
            let is_operand = match self.stack[at] {
                Query::Expr(file, e) => {
                    matches!(
                        self.hir(file)[e].kind,
                        ExprKind::Ident(_) | ExprKind::NonNull(_)
                    )
                }
                Query::Pat(file, pat) => {
                    matches!(
                        self.hir(file)[pat].kind,
                        PatKind::Object(_) | PatKind::Array(_)
                    )
                }
                _ => false,
            };
            if !is_operand {
                return;
            }
        }
    }

    /// True if every check of `e` is a `checkExpressionCached`, because it's the initializer of a variable,
    /// parameter or property (`checkDeclarationInitializer`, `checkVariableLikeDeclaration`), or the
    /// expression of a `return` statement (`checkAndAggregateReturnExpressionTypes`, `checkReturnStatement`).
    fn is_checked_by_check_expression_cached(&self, file: FileId, e: ExprId) -> bool {
        use crate::bind::Parent;
        let hir = self.hir(file);
        match self.bound(file).parent_of_expr(e) {
            Parent::VarInit(_) | Parent::ParamDefault(_) => true,
            Parent::MemberInit(m) => hir[m].init == e,
            Parent::Stmt(s) => s.is_some() && matches!(hir[s].kind, StmtKind::Return(_)),
            _ => false,
        }
    }

    /// True if `getReturnTypeFromBody` infers what `func` returns with a check mode. `checkExpressionCached` doesn't store the
    /// types of the function's expressions then, so `checkReturnStatement` checks them again.
    fn infers_return_type_with_check_mode(&self, file: FileId, func: FnId) -> bool {
        let Some(check) = self.context_checking.get(file, func) else {
            return false;
        };
        let is_of_function = |q: &&Query| match **q {
            Query::Return(of, f) | Query::ReturnAtFirstLook(of, f) => (of, f) == (file, func),
            _ => false,
        };
        check.has_check_mode
            && matches!(
                self.stack.iter().rfind(is_of_function),
                Some(Query::ReturnAtFirstLook(..))
            )
    }

    /// True if `e` is checked with a check mode, as `checkExpressionWithContextualType` checks an argument of a call that's
    /// being resolved. `resolveUntypedCall` has none.
    fn is_checking_argument(&self, file: FileId, e: ExprId) -> bool {
        use crate::bind::Parent;
        let is_check = |q: &Query| matches!(q, Query::Expr(..) | Query::LiteralProp(..));
        let Some(at) = self.stack.iter().rposition(|q| !is_check(q)) else {
            return false;
        };
        let Query::Call(of, call) = self.stack[at] else {
            return false;
        };
        if of != file || self.untyped_calls.last() == Some(&(at + 1)) {
            return false;
        }
        let (hir, bound) = (self.hir(file), self.bound(file));
        let mut part = e;
        loop {
            part = match bound.parent_of_expr(part) {
                Parent::Expr(around) if around == call => {
                    return match hir[call].kind {
                        ExprKind::Call(c) | ExprKind::New(c) => hir[c].callee != part,
                        _ => true,
                    };
                }
                Parent::Prop(p) if hir[p].kind != PropKind::Spread => bound.prop_owner[p.idx()],
                Parent::Expr(around) if around.is_some() => match hir[around].kind {
                    ExprKind::Array(_)
                    | ExprKind::Cond { .. }
                    | ExprKind::Binary { .. }
                    | ExprKind::Assign { .. }
                    | ExprKind::As { .. }
                    | ExprKind::AsConst(_) => around,
                    _ => return false,
                },
                _ => return false,
            };
        }
    }

    /// True if `checkExpressionCached` assigns the type of `e`, even if that isn't the only check of `e`, as for the body of
    /// an arrow function. If that body is in parentheses, `checkIfExpressionRefinesAnyParameter` assigns the type of what's
    /// in them, and `getReturnTypeFromBody` reads that of the whole.
    fn is_assigned_by_check_expression_cached(&self, file: FileId, e: ExprId) -> bool {
        use crate::bind::Parent;
        self.is_checked_by_check_expression_cached(file, e)
            || matches!(self.bound(file).parent_of_expr(e), Parent::FnBody(_))
                && !is_parenthesized(self.hir(file), e)
    }

    /// Returns the expression that the object literal member `p` is part of and whose type `checkExpressionCached` assigns.
    fn cached_expression_around(&self, file: FileId, p: PropId) -> Option<ExprId> {
        let bound = self.bound(file);
        let mut e = bound.prop_owner[p.idx()];
        while e.is_some() {
            if self.is_assigned_by_check_expression_cached(file, e) {
                return Some(e);
            }
            e = bound.parent_expr(e)?;
        }
        None
    }

    /// True if `checkExpressionCached` assigns the result of `q`, or the type of an object literal that it's a member of.
    fn is_assigned_in_expression(&self, q: Query) -> bool {
        match q {
            Query::Expr(file, e) => self.is_assigned_by_check_expression_cached(file, e),
            Query::LiteralProp(file, p) => self.cached_expression_around(file, p).is_some(),
            _ => false,
        }
    }

    /// True if `checkExpressionCached` has assigned a type, in a cycle that's in progress, to an expression that the object
    /// literal member `p` is part of. So nothing checks `p` again.
    fn is_member_of_assigned_expression(&self, file: FileId, p: PropId) -> bool {
        let entry = self
            .cached_expression_around(file, p)
            .and_then(|e| self.provisional.get(&Query::Expr(file, e)));
        entry.is_some_and(|entry| {
            let scope = self.frames.get(entry.depth as usize);
            scope.is_some_and(|frame| frame.serial == entry.serial)
        })
    }

    /// Changes whenever a computation is cut short at a point that depends on the depth of the
    /// caller: an instantiation limit was hit, or the native stack ran low.
    #[inline]
    fn cuts(&self) -> u64 {
        self.limits + self.times_cut_short.get()
    }

    /// Changes whenever a query is rejected or a computation is cut short. If it's the same before
    /// and after, what was computed in between is complete and may outlive the frames around it.
    #[inline]
    fn interruptions(&self) -> (u64, u64, u64) {
        (self.unmarked_rejections, self.cuts(), self.rejected_at)
    }

    /// Call when a result that was cut short has been read. Records the same marks as recomputing
    /// it would, so that results computed from it are recorded in turn.
    fn cut_short_again(&mut self) {
        if !self.is_comparing_for_query && !self.early_parameters.is_empty() {
            self.note_gave_up();
            return self.mark_tainted_by_limit();
        }
        // An instantiation limit has cut it short, and the stack has nothing to do with it.
        if !self.is_comparing_for_query && !self.ran_out_of_stack.get() {
            self.note_gave_up();
            return self.mark_tainted_by_limit();
        }
        self.times_cut_short.set(self.times_cut_short.get() + 1);
        // Every other cut discards the task.
        if self.is_comparing_for_query {
            self.task.stop_writing_immediately();
            return self.mark_rejected_from(0);
        }
        self.bailed_out();
    }

    /// Call when a query was rejected only because of the depth at which it was made. Made from
    /// elsewhere it would have a result, so nothing computed from the missing result may be cached.
    fn bailed_out(&mut self) {
        self.bailed_out_from(0);
    }

    /// `bailed_out` for the case where the frame at `from` makes the query again. See `starts_over_from_lower`.
    fn bailed_out_from(&mut self, from: usize) {
        self.note_gave_up();
        self.mark_rejected_from(from);
    }

    /// What `bailed_out_from` leaves in the checker.
    fn mark_rejected_from(&mut self, from: usize) {
        self.mark_tainted_from(from);
        self.note_cycle();
        self.rejected_at = self.work;
    }

    /// True if `q` is a `checkExpression` call. A method or accessor of an object literal isn't an expression,
    /// and `checkObjectLiteralMethod` calls `checkFunctionExpressionOrObjectLiteralMethod` itself.
    fn is_check_expression(&self, q: Query) -> bool {
        matches!(q, Query::Expr(file, e)
            if !matches!(self.hir(file)[e].kind, ExprKind::Fn(func)
                if !matches!(self.hir(file)[func].kind, FnKind::Expr | FnKind::Arrow)))
    }

    /// `c.currentNode`. What `checkExpression` sets is derived from the queries in progress. `getTypeFromTypeNode`
    /// never sets it, but `checkSourceElement` visits a type node before anything resolves it: a type node in an
    /// expression (`checkAssertion`), the type arguments of a call (`resolveCall`), the signature of a function
    /// expression (`looked_at_type_node`), and the type nodes that the checks after `check_source_file` query. A
    /// type node reached through any other query is resolved on demand and doesn't change `currentNode`. Returns
    /// `None` if `currentNode` is what `checkSourceElement` set, see `current_source_element`.
    pub(super) fn current_node(&self) -> Option<CurrentNode> {
        if let Some((node, depth)) = self.expression_without_query
            && !(self.stack.iter().zip(&self.frames).skip(depth))
                .any(|(&q, frame)| !frame.is_quick_type && self.is_check_expression(q))
        {
            return Some(node);
        }
        let innermost_expr = (self.stack.iter().zip(&self.frames))
            .rposition(|(&q, frame)| !frame.is_quick_type && self.is_check_expression(q));
        // `checkSourceElement` has set it since the innermost `checkExpression` began.
        let before = innermost_expr.and_then(|i| self.frames[i].source_element);
        if self.current_source_element != before {
            return None;
        }
        let mut inner = &self.stack[innermost_expr.unwrap_or(0)..];
        let mut current = None;
        if innermost_expr.is_some()
            && let [Query::Expr(file, e), rest @ ..] = inner
        {
            current = Some(CurrentNode::Expr(*file, *e));
            if !matches!(
                self.hir(*file)[*e].kind,
                ExprKind::As { .. }
                    | ExprKind::Satisfies { .. }
                    | ExprKind::Instantiation { .. }
                    | ExprKind::Call(_)
                    | ExprKind::New(_)
                    | ExprKind::TaggedTemplate(_)
                    | ExprKind::Jsx(_)
            ) && !matches!(rest, [Query::TypeNode(of, node), ..]
                if self.looked_at_type_node == Some((*of, *node)))
            {
                return current;
            }
            inner = match rest {
                [Query::Call(..), rest @ ..] => rest,
                _ => rest,
            };
        }
        for q in inner {
            let Query::TypeNode(file, node) = *q else {
                break;
            };
            current = Some(CurrentNode::TypeNode(file, node));
        }
        current
    }

    /// `IsPartOfTypeNode(c.currentNode)`
    fn is_current_node_part_of_type_node(&self) -> bool {
        let Some(current) = self.current_node().or(self.current_source_element) else {
            return false;
        };
        let (file, node) = self.node_of_current_node(current);
        self.hir(file).is_part_of_type_node(node)
    }

    fn node_of_current_node(&self, current: CurrentNode) -> (FileId, Node) {
        match current {
            CurrentNode::Expr(file, e) => (file, self.hir(file).node(e)),
            CurrentNode::TypeNode(file, node) => (file, self.hir(file).node(node)),
            CurrentNode::Node(file, node) => (file, node),
        }
    }

    /// `GetErrorRangeForNode(c.currentNode)`
    fn span_of_current_node(&self, current: CurrentNode) -> (FileId, u32, u32) {
        match current {
            CurrentNode::Expr(file, e) => (
                file,
                self.error_start_inside_parentheses(file, e),
                self.error_end_inside_parentheses(file, e),
            ),
            CurrentNode::TypeNode(file, node) => (
                file,
                self.hir(file)
                    .skip_trivia_of_node_at(self.hir(file)[node].pos),
                self.end_of_type_node(file, node),
            ),
            CurrentNode::Node(file, node) => {
                let (start, end) = self.get_error_range_for_node(file, node);
                (file, start, end)
            }
        }
    }

    /// True if `c.currentNode` is nil where tsgo evaluates what's in progress: in `produceDeferredDiagnostics` or before
    /// the check, outside of every `checkExpression`. A type node that's resolved on demand there has no
    /// `checkSourceElement` around it, and a comparison doesn't set `currentNode` to its error node.
    fn is_current_node_nil(&self) -> bool {
        (self.is_producing_deferred_diagnostics || self.is_asked_before_check())
            && self.eager.len() <= self.loop_values.len()
            && self.current_source_element.is_none()
            && self.expression_without_query.is_none()
            && !(self.stack.iter().zip(&self.frames))
                .any(|(&q, frame)| !frame.is_quick_type && self.is_check_expression(q))
    }

    /// `TupleNormalizer.normalize`: the tuple would have 10,000 elements or more. Reports 2799 or 2800 at `c.currentNode`
    /// and returns the error type. If `currentNode` is nil, nothing is reported, and what's in progress stores its
    /// result like any other. So a later request from a node finds the error type and reports nothing either. Whether
    /// a node asks first depends on the files that are checked before, so the task isn't trusted (`note_gave_up`).
    pub(super) fn tuple_too_large(&mut self) -> TypeId {
        if self.is_current_node_nil() {
            self.note_gave_up();
        } else {
            let is_type_node = self.is_current_node_part_of_type_node();
            self.error_at_current_node(if is_type_node { 2799 } else { 2800 });
        }
        TypeId::ERROR
    }

    /// `instantiateTypeWithAlias`, `getConditionalType`: an instantiation limit was hit. Reports
    /// 2589 at `currentNode` and returns the error type. Safe to call after any rejected `enter`.
    /// Returns `UNRESOLVED` where the recursion here isn't evidence of recursion in tsgo: after a
    /// rejection, and more than 60 levels of `instantiate` deep under a conditional type.
    pub(super) fn excessively_deep(&mut self) -> TypeId {
        self.note_gave_up();
        if !self.is_limit_in_tsgo() {
            return TypeId::UNRESOLVED;
        }
        self.error_at_current_node(2589);
        TypeId::ERROR
    }

    /// `excessively_deep` for `tailCount == 1000` in `getConditionalType`. Every call counts from 0, so the result is
    /// the same at any depth, and the queries in progress store theirs. The next request finds the error type in
    /// `root.instantiations`, or in `links.instantiations` if it has an alias, and reports nothing.
    pub(super) fn too_many_tail_calls(&mut self) -> TypeId {
        if !self.is_limit_in_tsgo() {
            self.note_gave_up();
            return TypeId::UNRESOLVED;
        }
        self.note_limit_for_every_caller();
        self.report_limit_at_current_node(2589, sink::Args::default());
        TypeId::ERROR
    }

    fn is_limit_in_tsgo(&mut self) -> bool {
        // Only the call right after a rejected `enter` sees the rejection.
        match std::mem::replace(&mut self.last_enter, EnterOutcome::Entered) {
            EnterOutcome::Rejected => false,
            // `getConditionalType` loops where `conditional_type` recurses, so a tail call costs one
            // level of `instantiate` here and none in tsgo. `instantiate` allows at least 60 levels.
            EnterOutcome::Entered => {
                self.instantiation_depth <= 60
                    || !self.stack.iter().any(|q| matches!(q, Query::Cond(..)))
            }
        }
    }

    /// `instantiateTypeWithAlias`: `instantiationDepth == 100`. `instantiation_depth` counts what tsgo counts under a
    /// conditional type too, because `resolve_conditional` follows a tail call in a loop, as `getConditionalType` does.
    pub(super) fn instantiation_too_deep(&mut self) -> TypeId {
        // The depth is tested in front of every cache, so the refused one itself would be refused again.
        if self.leaves_depth_limit_unreported
            && self.instantiation_count < 5_000_000
            && let Some(&middle) = self
                .instantiation_chain
                .get(self.instantiation_chain.len() / 2)
            && self.refused_instantiations.last() != Some(&middle)
        {
            self.refused_instantiations.push(middle);
        }
        self.note_gave_up();
        self.instantiation_limit_hits += 1;
        // Nothing the task does from now on is kept. With every instantiation at the limit, it gets to the end of the
        // statement without 5,000,000 more of them.
        if self.task.was_discarded() {
            self.instantiation_count = 5_000_000;
            return TypeId::ERROR;
        }
        if std::mem::replace(&mut self.last_enter, EnterOutcome::Entered) == EnterOutcome::Rejected
        {
            return TypeId::UNRESOLVED;
        }
        if self.leaves_depth_limit_unreported && self.instantiation_count < 5_000_000 {
            self.note_limit();
            self.mark_tainted_from(0);
            return TypeId::ERROR;
        }
        // With 5,000,000, tsgo might not get to the limit here. An earlier statement has the error.
        if self.first_instantiation_count != 0 && self.instantiation_count >= 5_000_000 {
            return TypeId::ERROR;
        }
        let names = self.circular_type_names();
        let (code, names) = match &names[..] {
            [] => {
                self.error_at_current_node(2589);
                return TypeId::ERROR;
            }
            [name] => (5114, name.clone()),
            // `quotedAndCommaSeparated`
            _ => (5115, cat!(b"'", names.join(&b"', '"[..]), b"'")),
        };
        let args = self.stringify_args(&[Arg::Bytes(&names)]);
        self.report_at_current_node(code, args);
        TypeId::ERROR
    }

    /// `getCircularTypeNames`: the names of the types that are being instantiated three times or more.
    fn circular_type_names(&mut self) -> Vec<Vec<u8>> {
        let stack = self.instantiation_stack;
        let stack = &stack[..(self.instantiation_depth as usize).min(stack.len())];
        let mut names = Vec::new();
        for (at, ty) in stack.iter().enumerate() {
            if stack[..at].iter().filter(|earlier| *earlier == ty).count() != 2 {
                continue;
            }
            let name = match (self.alias_symbol_of_type(*ty), self.symbol_of_type(*ty)) {
                (Some(symbol), _) | (None, Some(SymbolAtLocation::Symbol(symbol))) => {
                    if self.has_internal_name(symbol) {
                        continue;
                    }
                    self.symbol_to_string(symbol)
                }
                _ => match self.data(*ty) {
                    // Its symbol is the alias in lib.d.ts.
                    TypeData::StringMapping { kind, .. } => {
                        print::string_mapping_name(*kind).to_vec()
                    }
                    _ => continue,
                },
            };
            if !names.contains(&name) {
                names.push(name);
            }
        }
        names
    }

    /// True if `symbol.Name` is empty or starts with `InternalSymbolNamePrefix`.
    fn has_internal_name(&self, symbol: Sym) -> bool {
        match self.files().symbol(symbol).name {
            Atom::NONE
            | known::anonymous_function
            | known::object_literal
            | known::computed
            | known::assignment_declaration
            | known::missing
            | known::constructor_declaration
            | known::call_signature
            | known::construct_signature
            | known::index_signature
            | known::type_literal => true,
            name => self.atoms().bytes(name).first() == Some(&0xFE),
        }
    }

    /// `checkSourceElement`, `checkDeferredNode` and `checkExpressionEx` begin with
    /// `c.instantiationCount = 0`, so the limit of 5,000,000 applies to one statement or expression. The
    /// checks that `check_file` runs after `check_source_file` are parts of those functions. They visit the
    /// nodes in their own loops, and nothing marks where the check of a node begins. But whatever such a
    /// check requests begins while nothing is in progress. `enter`, `begin_comparison` and `instantiate`
    /// call this, and every instantiation is under one of them. Returns true if nothing is in progress.
    #[inline]
    pub(super) fn reset_instantiation_count_if_idle(&mut self) -> bool {
        let is_idle = self.stack.is_empty()
            && self.instantiation_depth == 0
            && self.current_source_element.is_none()
            && self.outermost_comparison.is_none();
        if is_idle {
            self.reset_instantiation_count();
        }
        is_idle
    }

    /// `c.instantiationCount = 0`. A discarded task stays at the limit (see `instantiation_too_deep`).
    #[inline]
    pub(super) fn reset_instantiation_count(&mut self) {
        if self.instantiation_count >= 5_000_000 && !self.task.was_discarded() {
            self.leave_fewer_instantiations();
        }
        self.restart_instantiation_count();
    }

    /// The same for a caller that puts the count back, so the statement around it isn't over.
    #[inline]
    pub(super) fn restart_instantiation_count(&mut self) {
        if !self.task.was_discarded() {
            self.instantiation_count = self.first_instantiation_count;
        }
    }

    /// Call after a statement that has used up its instantiations. tsgo computes 5,000,000 again for each call whose type
    /// doesn't end, only to get the error type. In a build, the statements of the file that follow get half as many, down to
    /// `FEWEST`. So all of them together cost about as much as two statements.
    #[cold]
    #[inline(never)]
    fn leave_fewer_instantiations(&mut self) {
        const FEWEST: u32 = 50_000;
        if self.files().is_compile_build() {
            let left = 5_000_000 - self.first_instantiation_count;
            self.first_instantiation_count = 5_000_000 - (left / 2).max(FEWEST);
        }
    }

    /// Call at the start of a `checkTypeRelatedToEx` run, or of `checkTypeAssignableToAndOptionallyElaborate`,
    /// which has several runs. `error_node` is its `errorNode`. Returns true if no query, instantiation or
    /// comparison is in progress. Pass the result to `end_comparison`.
    pub(super) fn begin_comparison(&mut self, error_node: Option<(FileId, u32, u32)>) -> bool {
        let is_outermost = self.stack.is_empty()
            && self.instantiation_depth == 0
            && self.outermost_comparison.is_none();
        if is_outermost {
            self.reset_instantiation_count_if_idle();
            self.outermost_comparison = Some(error_node);
        }
        is_outermost
    }

    pub(super) fn end_comparison(&mut self, is_outermost: bool) {
        if is_outermost {
            self.outermost_comparison = None;
        }
    }

    /// `c.error_at(c.currentNode, ..)`: the computation in progress has reached a limit. Like a
    /// tsgo checker, the task reports it once, at the node it's checking at that moment, and stores
    /// the results of the queries in progress, however little depth they had left.
    #[cold]
    fn error_at_current_node(&mut self, code: u32) {
        self.report_at_current_node(code, sink::Args::default());
    }

    /// If there's no node to report at, nothing in progress is stored.
    fn report_at_current_node(&mut self, code: u32, args: sink::Args) {
        self.note_gave_up();
        self.report_limit_at_current_node(code, args);
    }

    /// Call in front of `report_limit_at_current_node` at a limit that every evaluation of the type reaches, whatever was
    /// computed before. Only the node to report at depends on which file gets there first. So the task is trusted if every
    /// earlier file is final, and the file doesn't wait for the last round.
    #[cold]
    fn note_limit_for_every_caller(&mut self) {
        if self.span_to_report_limit_at().is_none() {
            return self.note_gave_up();
        }
        self.note_state_was_read();
        self.task.commit_only_between_files();
        self.task.discard_unless_first(|| false);
    }

    /// `error_at_current_node(2590)` for a cross product of unions.
    #[cold]
    pub(super) fn refuse_cross_product(&mut self) {
        // A later file that finds what these queries store doesn't get to the limit, so they run in program order.
        if self.frames.iter().any(|frame| frame.entry_depth > 0) {
            return self.error_at_current_node(2590);
        }
        self.note_limit_for_every_caller();
        self.report_limit_at_current_node(2590, sink::Args::default());
    }

    /// `error_at_current_node(2590)` for the intersection of two unions, neither of which has primitive types alone.
    #[cold]
    fn refuse_cross_product_of_two_unions(&mut self) {
        if !self.is_comparing_for_query || self.span_to_report_limit_at().is_some() {
            return self.error_at_current_node(2590);
        }
        self.size_refusals_in_queries += 1;
        self.note_state_was_read();
        self.task.stop_writing_immediately();
        self.report_limit_at_current_node(2590, sink::Args::default());
    }

    /// Where `report_at_current_node` reports. `None`: nowhere.
    fn span_to_report_limit_at(&self) -> Option<(FileId, u32, u32)> {
        // Under `eager`, tsgo evaluates this later or never, with another `currentNode`. It does evaluate `loop_values` there.
        if self.eager.len() > self.loop_values.len() {
            return None;
        }
        if self.is_asked_before_check() && self.is_current_node_nil() {
            return Some(explain::NOWHERE);
        }
        // Outside of an expression, `c.currentNode` is the statement or declaration that `checkSourceElement`
        // is at. The checks after `check_source_file` don't know it. The `errorNode` of their comparison
        // begins at the same position for an assignment, a variable declaration and a `return` statement.
        match self.current_node() {
            Some(current) => Some(self.span_of_current_node(current)),
            None => match self.current_source_element {
                Some(current) => Some(self.span_of_current_node(current)),
                None => self.outermost_comparison.flatten(),
            },
        }
    }

    /// `report_at_current_node`, but for what becomes of the task.
    fn report_limit_at_current_node(&mut self, code: u32, args: sink::Args) {
        self.untainting_events.set(self.untainting_events.get() + 1);
        let Some(at) = self.span_to_report_limit_at() else {
            // The result is the error type, to which everything is related, and tsgo reports 2589.
            // The count is reset as in tsgo, so the file isn't reported as clean.
            if self.eager.is_empty() && self.instantiation_count >= 5_000_000 {
                self.ran_out_of_stack.set(true);
            }
            self.mark_tainted_by_limit();
            return;
        };
        // Past the limit of 5,000,000, every further instantiation in the statement reports the same error.
        // `sort_and_deduplicate_diagnostics` would keep only one, so don't accumulate millions until then.
        let diagnostic = Reported::new(at, code, args);
        if !self.is_last_diagnostic_of_task(&diagnostic) {
            self.add_diagnostic_of(None, diagnostic);
        }
    }

    /// 2859 in `checkTypeRelatedToEx` without an error node: `errorNode = c.currentNode`.
    #[cold]
    fn error_about_comparison_at_current_node(&mut self, args: &[Arg<'_>]) {
        let current = self.current_node().or(self.current_source_element);
        if let (Some(current), true) = (current, self.eager.is_empty()) {
            let at = self.span_of_current_node(current);
            let diagnostic = self.new_diagnostic(at, 2859, args);
            // tsgo caches the overflow in the relation cache, so the next comparison of the two
            // types is a cache hit and reports nothing.
            let mut hasher = crate::util::FxHasher::default();
            std::hash::Hash::hash(&diagnostic.args, &mut hasher);
            let comparison = Query::comparison(std::hash::Hasher::finish(&hasher));
            self.add_diagnostic_of(Some(comparison), diagnostic);
        }
    }

    /// See `pulls_contextual_types_at`.
    #[inline]
    fn pulls_contextual_types(&self) -> bool {
        self.stack.len() == self.pulls_contextual_types_at
    }

    /// Pops the frame of `q`. Returns `Ok` if the result is final, with a token that permits storing it. Returns
    /// `Err` if the result depends on a frame that's still in progress, so it may only go to `cache_provisionally`.
    #[inline(always)]
    fn leave(&mut self, q: Query) -> Result<Stored, Open> {
        debug_assert!(self.stack.last() == Some(&q));
        match self.leave_plain_frame() {
            Some(stored) => Ok(stored),
            None => self.leave_slowly(q),
        }
    }

    /// `leave` for a frame that nothing has happened to. Returns `None` for any other, and leaves it in place.
    #[inline(never)]
    fn leave_plain_frame(&mut self) -> Option<Stored> {
        if let Some(frame) = self.frames.last()
            && frame.next_of_class == 0
            && !frame.marks.tainted()
            && self.reported.len() <= frame.reported_from as usize
            && self.stale_resolutions.is_empty()
            && self.task.cycles_end_below(self.stack.len())
        {
            let (class, circular, held_back) = (frame.class, frame.circular, frame.held_back);
            self.stack.pop();
            self.frames.pop();
            self.last_enter = EnterOutcome::Entered;
            self.in_progress[class as usize] = 0;
            self.left_a_cycle = circular;
            return Some(Stored::since(held_back));
        }
        None
    }

    #[cold]
    #[inline(never)]
    fn leave_slowly(&mut self, q: Query) -> Result<Stored, Open> {
        let popped = self.stack.pop();
        debug_assert!(popped == Some(q));
        self.task.leaves_the_cycles_below(self.stack.len());
        self.last_enter = EnterOutcome::Entered;
        let mut frame = self.frames.pop().unwrap();
        frame.is_left_with_errors = self.reported.len() > frame.reported_from as usize;
        // It's still in progress for what starts over, and circular when it's entered again.
        if frame.circular
            && !self.answers_lowering
            && !self.lacks_stack_of_rings
            && self.restart_with.is_some()
            && self.unwind_to <= self.stack.len()
            && self.is_unwinding()
        {
            cold_path();
            frame.circular = false;
            self.circular_when_unwound.insert(q);
        }
        self.in_progress[frame.class as usize] = frame.next_of_class;
        if frame.next_of_class != 0 {
            cold_path();
            if (!frame.marks.tainted() || frame.circular) && !self.is_parameter_being_assigned(q) {
                self.note_result(q);
            }
        }
        self.left_a_cycle = if self.stale_resolutions.is_empty() {
            frame.circular
        } else {
            cold_path();
            self.pop_type_resolution(q, frame.circular)
        };
        if self.reported.len() > frame.reported_from as usize {
            cold_path();
            self.settle_reported(frame, q);
        }
        if frame.marks.tainted() {
            cold_path();
            self.left_frame = Some(frame);
            return Err(Open);
        }
        Ok(Stored::since(frame.held_back))
    }

    /// `leave` has just returned `Err`.
    fn is_left_with_errors(&self) -> bool {
        (self.left_frame.as_ref()).is_some_and(|frame| frame.is_left_with_errors)
    }

    /// `leave` for `module` or `exports`. The first time, its entry stays on `typeResolutions`. Only its
    /// own file refers to it, and `checkSourceFile` checks every reference. So for a single checker,
    /// which visits the files in program order, the first time is no later than the check of that file.
    fn leave_without_pop(&mut self, symbol: Sym) -> Result<Stored, Open> {
        let is_resolved_by_check = self.task.file.is_some_and(|current| {
            current != symbol.file && self.is_checked_no_later_than(symbol.file, current)
        });
        if !is_resolved_by_check
            && let Some(frame) = self.frames.last()
            && self.unpopped_resolutions.insert(symbol)
        {
            let (height, circular) = (self.frames.len() - 1, frame.circular);
            let above = (self.stale_resolutions).partition_point(|stale| stale.0 <= height);
            self.stale_resolutions.insert(above, (height, circular));
            // Which of the resolutions around it are circular depends on which file gets here first.
            let mut around = self.stack[..height].iter();
            if let Some(outermost) = around.position(|&q| self.is_popped_resolution(q)) {
                self.close_cycle(outermost);
            }
        }
        // The check of an earlier file that gets here first leaves the entry among its own resolutions. It doesn't get here if
        // it finds a type that this task has stored.
        if !self.is_task_first_at(self.stack.len().saturating_sub(1)) {
            self.hides_from_earlier_files = true;
        }
        self.leave(Query::Symbol(symbol))
    }

    /// True if TypeScript calls `popTypeResolution` for `q`.
    #[cold]
    fn is_popped_resolution(&self, q: Query) -> bool {
        let is_module_exports = matches!(q, Query::Symbol(symbol)
            if self.files().flags(symbol).contains(SymFlags::MODULE_EXPORTS));
        !is_module_exports && self.is_resolution(q)
    }

    /// `popTypeResolution` for the frame of `q`, which `leave` has just popped, while there are
    /// `stale_resolutions`. It pops the last entry, so a resolution with stale entries above its
    /// own gets the result of the last of them, and its own entry stays behind in their place.
    /// `circular` is `!result` of `q`'s entry. Returns `!result` of the popped entry.
    #[cold]
    #[inline(never)]
    fn pop_type_resolution(&mut self, q: Query, circular: bool) -> bool {
        let height = self.stack.len();
        let above = (self.stale_resolutions).partition_point(|stale| stale.0 <= height);
        for stale in &mut self.stale_resolutions[above..] {
            stale.0 = height;
        }
        let pat_result = self.popped_for_symbol.take();
        let mut popped = pat_result.unwrap_or(circular);
        if pat_result.is_none()
            && self.is_popped_resolution(q)
            && above < self.stale_resolutions.len()
            && let Some((_, last)) = self.stale_resolutions.pop()
        {
            self.stale_resolutions.insert(above, (height, circular));
            popped = last;
            // The two queries are one resolution in tsgo.
            if let Query::Pat(file, pat) = q {
                let symbol = self.bound(file).pat_symbol[pat.idx()];
                if symbol.is_some()
                    && self.stack.last() == Some(&Query::Symbol(self.files().sym(file, symbol)))
                {
                    self.popped_for_symbol = Some(popped);
                }
            }
        }
        // Nothing is going to pop them, and there's no entry below them to close a cycle at.
        if !self.stack.iter().any(|&below| self.is_resolution(below)) {
            self.stale_resolutions.clear();
        }
        popped
    }

    /// See `rechecks_at`.
    #[inline]
    fn is_rechecking(&self) -> bool {
        self.stack.len() == self.rechecks_at
    }

    /// The `checkMode` parameter of `checkExpression`. Cached results are checked in
    /// `CheckModeNormal`.
    #[inline]
    fn check_mode(&self) -> CheckMode {
        if self.is_rechecking() {
            cold_path();
            self.mode_of_recheck
        } else {
            CheckMode::empty()
        }
    }

    /// Starts rechecking: while `stack` stays at its current height, expressions are rechecked with
    /// nothing pushed. Returns the argument for `end_recheck`.
    fn begin_recheck(&mut self) -> (usize, usize) {
        let height = self.stack.len();
        (
            std::mem::replace(&mut self.pulls_contextual_types_at, height),
            std::mem::replace(&mut self.rechecks_at, height),
        )
    }

    /// Suspends rechecking: while `stack` stays at its current height, expressions are checked once
    /// (`checkExpressionCached`). Returns the argument for `end_recheck`.
    fn suspend_recheck(&mut self) -> (usize, usize) {
        (
            std::mem::replace(&mut self.pulls_contextual_types_at, usize::MAX),
            std::mem::replace(&mut self.rechecks_at, usize::MAX),
        )
    }

    fn end_recheck(&mut self, outer: (usize, usize)) {
        (self.pulls_contextual_types_at, self.rechecks_at) = outer;
    }

    /// Marks the results of the queries from `stack[from]` up as not valid for every caller.
    fn mark_tainted_from(&mut self, from: usize) {
        self.taints += 1;
        self.mark_tainted_by_pattern_from(from);
    }

    /// The innermost expressions are being checked with a type of a variable or property that later requests don't get.
    /// No type is stored for them, as in `note_members_in_place_read_above`, if tsc checks them again:
    /// - They're part of an argument of the call that's being resolved, and not of another call in it. That's not for
    ///   a property.
    /// - They're part of the callee that `getQuickTypeOfExpression` checks. It doesn't resolve the call. That's not for
    ///   a getter in progress.
    fn note_checked_again_with_assigned_type(&mut self, of: CheckedAgain) {
        let is_part = |&q: &Query| match q {
            Query::Expr(file, e) => !matches!(
                self.hir(file)[e].kind,
                ExprKind::Call(_)
                    | ExprKind::New(_)
                    | ExprKind::TaggedTemplate(_)
                    | ExprKind::Jsx(_)
            ),
            // The type of an object literal reads the types of its members from their queries, so every pass has to
            // see the same ones.
            Query::LiteralProp(..) => {
                of != CheckedAgain::GetterInProgress && !self.is_resolution(q)
            }
            _ => false,
        };
        let Some(at) = self.stack.iter().rposition(|q| !is_part(q)) else {
            return;
        };
        // A part of the callee can be directly above the call too (`resolve_chain_innermost_first`).
        let is_argument = of != CheckedAgain::Property
            && matches!(self.stack[at], Query::Call(file, e)
                if matches!(self.hir(file)[e].kind,
                    ExprKind::Call(c) | ExprKind::New(c) | ExprKind::TaggedTemplate(c)
                    if (self.hir(file).ids(self.hir(file)[c].args))
                        .any(|arg| self.stack.get(at + 1) == Some(&Query::Expr(file, arg)))));
        if is_argument || self.frames[at].is_quick_type && of != CheckedAgain::GetterInProgress {
            self.note_members_in_place_read_above(at + 1);
            for frame in &mut self.frames[at + 1..] {
                if frame.in_place_members == InPlaceMembers::Read {
                    frame.in_place_members = InPlaceMembers::ReadAndCheckedAgain;
                }
            }
        }
    }

    /// A limit was hit where nothing can be reported. A caller that needs the type of a parameter requests it again
    /// where TypeScript does, so what's below an early read of one doesn't depend on the limit.
    pub(super) fn mark_tainted_by_limit(&mut self) {
        self.note_limit();
        let Some(&from) = self.early_parameters.last() else {
            return self.mark_tainted_from(0);
        };
        let outer = std::mem::replace(&mut self.lowest_taint, usize::MAX);
        self.mark_tainted_from(from);
        self.lowest_taint = outer.min(from + 1);
    }

    fn begin_early_parameter(&mut self) -> (u64, u64, usize) {
        self.eager.push(self.stack.len());
        self.early_parameters.push(self.stack.len());
        let outer = std::mem::replace(&mut self.lowest_taint, usize::MAX);
        (self.limits, self.limit_at, outer)
    }

    fn end_early_parameter(&mut self, (limits, limit_at, outer): (u64, u64, usize)) {
        self.eager.pop();
        self.early_parameters.pop();
        if self.limits != limits && self.lowest_taint > self.stack.len() {
            (self.limits, self.limit_at) = (limits, limit_at);
            self.cut_parameters += 1;
        }
        self.lowest_taint = self.lowest_taint.min(outer);
    }

    /// Identifies the outermost query in progress, or the outermost of the innermost early read of a parameter's type.
    /// What was cut short under it is valid until it ends.
    pub(super) fn serial_of_outermost(&self) -> u64 {
        let early = self
            .early_parameters
            .last()
            .and_then(|&at| self.frames.get(at));
        early
            .or_else(|| self.frames.first())
            .map_or(0, |frame| frame.serial)
    }

    /// `mark_tainted_from` for the case where an identifier declared in a pattern in
    /// `contextual_binding_patterns` evaluated to `any`. Not counted in `taints`.
    fn mark_tainted_by_pattern_from(&mut self, from: usize) {
        self.lowest_taint = self.lowest_taint.min(from);
        self.note_taint_event(from);
        self.note_state_was_read();
        // While the stack unwinds for lack of room, every query that is turned away marks the same frames again, and so
        // does every step of a walk through functions that call one another.
        self.fully_marked.mark_from(&mut self.frames, from);
    }

    /// Returns the argument for `restore_drops_reported`.
    fn save_drops_reported(&self) -> Vec<bool> {
        let frames = self.frames.iter();
        frames.map(|frame| frame.marks.drops_reported()).collect()
    }

    /// Whatever the queries since `save_drops_reported` re-entered, the frames that were in progress then drop what they
    /// reported only if they did so then.
    fn restore_drops_reported(&mut self, saved: Vec<bool>) {
        for (frame, drops) in self.frames.iter_mut().zip(saved) {
            frame
                .marks
                .set_drops_reported(drops, &mut self.fully_marked);
        }
    }

    /// Returns the argument for `restore_tainted`.
    fn save_tainted(&self) -> (Vec<bool>, usize, Vec<(u64, u32)>) {
        let frames = self
            .frames
            .iter()
            .map(|frame| frame.marks.tainted())
            .collect();
        (frames, self.lowest_taint, self.taint_events.clone())
    }

    /// Whatever the queries since `save_tainted` re-entered, the results of the frames that were in progress then are only
    /// provisional if they were so then.
    fn restore_tainted(&mut self, (saved, lowest, events): (Vec<bool>, usize, Vec<(u64, u32)>)) {
        for (frame, tainted) in self.frames.iter_mut().zip(saved) {
            if !tainted {
                frame.marks.clear_tainted(&mut self.fully_marked);
            }
        }
        self.lowest_taint = lowest;
        self.taint_events = events;
    }

    fn note_taint_event(&mut self, from: usize) {
        self.taints_not_by_circular_returns += 1;
        let is_covered = |event: &(u64, u32)| event.1 as usize >= from;
        while self.taint_events.last().is_some_and(is_covered) {
            self.taint_events.pop();
        }
        self.taint_events.push((self.work, from as u32));
    }

    /// Returns the lowest index from which frames were tainted since the frame with the serial
    /// number `serial` was pushed, or `usize::MAX` if there was no such event.
    fn lowest_taint_since(&self, serial: u64) -> usize {
        let first = self.taint_events.partition_point(|event| event.0 < serial);
        let event = self.taint_events.get(first);
        event.map_or(usize::MAX, |event| event.1 as usize)
    }

    /// Drops the innermost query's diagnostics, whether or not its result is cached.
    fn drop_reported(&mut self) {
        if let Some(frame) = self.frames.last_mut() {
            frame.marks.drop_reported();
        }
    }

    /// Begins a computation that isn't a query on `stack` but whose result is cached, such as a type comparison.
    #[inline]
    fn begin_scope(&mut self) -> Scope {
        self.scopes_begun += 1;
        Scope {
            outer_taint: std::mem::replace(&mut self.lowest_taint, usize::MAX),
            frames: self.frames.len() as u32,
            counters: self.non_cacheable_mark(),
            held_back: self.task.held_back(),
        }
    }

    /// `leave`, for the computation since `begin_scope`. It counts as a frame on top of those in
    /// flight when it began. A cycle among queries that were entered and left since then is closed,
    /// so those queries have their final results, and so does the computation.
    #[inline]
    fn end_scope(&mut self, scope: Scope) -> Result<Stored, Open> {
        let is_open = self.lowest_taint <= scope.frames as usize;
        self.end_scope_as(scope, is_open)
    }

    /// `end_scope` for a memo that's guarded only by the counters. Returns `Ok` iff `non_cacheable_mark()`
    /// hasn't changed since `begin_scope`. A taint event that doesn't change a counter is ignored here.
    #[inline]
    fn end_scope_by_counters(&mut self, scope: Scope) -> Result<Stored, Open> {
        let is_open = self.non_cacheable_mark() != scope.counters;
        self.end_scope_as(scope, is_open)
    }

    /// `end_scope` for a memo with its own test.
    #[inline]
    fn end_scope_as(
        &mut self,
        Scope {
            outer_taint,
            held_back,
            ..
        }: Scope,
        is_open: bool,
    ) -> Result<Stored, Open> {
        self.lowest_taint = self.lowest_taint.min(outer_taint);
        if is_open {
            Err(Open)
        } else {
            Ok(Stored::since(held_back))
        }
    }

    /// Returns permission to store the result that a member of a resolution cycle gets, which is `any` or the error
    /// type. tsgo caches it for every member (`!popTypeResolution()`) and after a failed `pushTypeResolution`, even
    /// where `leave` returns `Err`. The value is a constant, so it isn't derived from an unfinished result.
    ///
    /// The entry waits for a commit, but what the task computes from it until then looks like any
    /// other result, hence `Task::stop_writing_immediately`. Which member gets it can depend on where
    /// the task entered the cycle, see `close_ring_from`.
    fn cycle_result(&self) -> Stored {
        debug_assert!(self.left_a_cycle || self.found_cycle);
        self.task.stop_writing_immediately();
        Stored::new()
    }

    /// Returns permission to store the result of `q`, for which `leave` has just returned `Err`, if
    /// the only reason is a loop's incomplete type (`taint_from`). It's for a result that tsgo
    /// computes with `flowLoopStack` as it is and stores anyway. Nothing computes it again, so what
    /// was reported for it belongs to the entry, as after an `Ok`, and no frame below drops it.
    fn incomplete_flow_result(&mut self, q: Query) -> Option<Stored> {
        let frame = self.left_frame.take()?;
        if !frame.incomplete_flow || frame.marks.drops_reported() {
            return None;
        }
        if self.reported.len() > frame.reported_from as usize {
            let finished = QueryFrame {
                marks: Marks::default(),
                ..frame
            };
            self.settle_reported(finished, q);
        }
        Some(Stored::new())
    }

    #[inline]
    fn is_innermost_tainted(&self) -> bool {
        (self.frames.last()).is_some_and(|frame| frame.marks.tainted())
    }

    /// Returns the expressions of `file` grouped by kind, for callers that need a few kinds and would
    /// otherwise iterate over all expressions. It's built once per file. The handle doesn't borrow
    /// `self`, so this works: `let index = self.exprs_by_kind(file); for &e in index.of(ExprTag::Call)`.
    pub(crate) fn exprs_by_kind(&mut self, file: FileId) -> std::sync::Arc<hir::ExprsByKind> {
        for (of, index) in self.exprs_by_kind.iter().flatten() {
            if *of == file {
                return std::sync::Arc::clone(index);
            }
        }
        let index = self.shared_exprs_by_kind(file);
        let is_visited = self.task.file == Some(file);
        self.exprs_by_kind[usize::from(is_visited)] = Some((file, std::sync::Arc::clone(&index)));
        index
    }

    /// Changes whenever an event makes the computation in progress invalid for the next caller: a
    /// query was circular, a result was read that depends on a candidate being tried, or an
    /// instantiation went too deep, which is reported again to every caller that gets there.
    #[inline]
    fn non_cacheable_mark(&self) -> (u64, u64) {
        (self.cycles, self.limits)
    }

    /// Stores `raw`, the result of `q`, for which `leave` has just returned `Err(open)`.
    /// `provisional` returns it while it's valid.
    ///
    /// A frame is non-cacheable if its result depends on a query in flight (a cycle), on a rejected query (native
    /// stack, instantiation depth) or on a binding pattern whose implied type is being computed. Nothing is
    /// written to a shared cache then. The result stays valid until the outermost non-cacheable frame is popped,
    /// because everything it depends on is unchanged until then. It's stored in `provisional` for that time.
    /// Otherwise it would be recomputed on every use, and a computation that uses each sub-result twice would
    /// cost 2^depth. After that frame is popped, the next use computes the result from a clean state.
    ///
    /// A result that depends on an incomplete flow-loop type is valid for a shorter time. The
    /// incomplete type of a loop changes when the traversal of one of its back edges returns. So
    /// the scope is a frame that was pushed during the traversal in progress of the innermost loop:
    /// the frame at the stack height at which that loop was pushed, or the outermost frame marked
    /// by `taint_from` if that is higher.
    ///
    /// A result that depends on a rejected query (`bailed_out`) is reused only at the same or a
    /// greater stack height, where recomputing it would be rejected again. A query from a lower
    /// height has more capacity and may succeed, so it recomputes.
    ///
    /// A hit has the same effects as recomputing the result, and no more. A type comparison in
    /// flight isn't stored in `relations` if a frame at or below its own height is tainted before
    /// it ends, so a hit that taints too much turns that memo table off.
    /// - A frame that `enter` pushed as tainted, and that no taint event reached, doesn't taint a caller when it's
    ///   recomputed. So a hit taints nothing. It's a hit only where `enter` would push a tainted frame again.
    /// - Otherwise a hit taints from the lowest index of the events since the frame was pushed, which
    ///   is one above the cycle head. The entry is valid only while the head is in flight too.
    #[cold]
    #[inline(never)]
    fn cache_provisionally(&mut self, q: Query, raw: u64, _: Open) {
        let Some(frame) = self.left_frame.take() else {
            return;
        };
        // A frame that `enter` pushed above a resolution inherits the mark of the frame below it, but it hasn't seen a
        // loop from below the resolution (`is_flow_loop_visible`). So its result is no more short-lived than that of
        // any other non-cacheable frame. It's also requested from places where the loop isn't visible, where a result
        // that follows from a loop isn't a hit. Every use would then recompute it, and nested uses cost uses ^ depth.
        let flow = frame.incomplete_flow && self.is_in_flow_loop();
        // The result of a check that was cut short isn't remembered. What read a name that was assigned meanwhile is:
        // `note_unassigned_type` taints it without `incomplete_flow`.
        if (flow || frame.has_read_unassigned_type)
            && matches!(q, Query::Expr(..) | Query::Call(..))
            && let Some(check) = self.check_in_flow_loop
            && check.interruptions == self.interruptions()
        {
            self.checked_in_flow_loop.insert(q, (raw, check.work));
        }
        // The next visit reads another type, so nothing is kept for it. The second visit of the check in progress is
        // this visit: it has the entry above.
        if frame.has_read_unassigned_type {
            return self.cache_unassigned_type(q, raw, frame.serial);
        }
        // tsgo recomputes it, and then finds the loop in `flowLoopCache`, whereas this computation
        // only saw the types collected so far.
        if flow && self.is_flow_loop_cached_since(frame.serial) {
            return;
        }
        let scope = if flow {
            let innermost_loop = self.flow_loops.last().map(|in_progress| in_progress.5);
            let outermost = (self.fully_marked).outermost_with_incomplete_flow(&self.frames);
            (outermost.zip(innermost_loop))
                .map(|(outermost, innermost_loop)| outermost.max(innermost_loop))
        } else {
            self.fully_marked.outermost_tainted(&self.frames)
        };
        // An event from the frame's own index up hasn't tainted a caller.
        let from = self.lowest_taint_since(frame.serial);
        let from = (from < self.frames.len()).then_some(from);
        let is_behind_barrier = match flow {
            true => {
                self.cycle_at >= frame.serial
                    && scope.is_some_and(|depth| self.is_behind_barrier(depth))
            }
            false => from.is_some_and(|from| self.is_behind_barrier(from)),
        };
        // It's resolved again once the cycle has ended, and reports again. So an expression around it that's kept
        // (`keep_type_of_returned_expression_in_cycle`) doesn't report what this resolution found.
        if !flow
            && frame.marks.drops_reported()
            && (from.is_some() || self.cycle_at >= frame.serial || self.rejected_at >= frame.serial)
            && self.is_resolution(q)
        {
            self.reported
                .truncate((frame.reported_from as usize).min(self.reported.len()));
        }
        // What starts over would find it: a frame below may be tainted by something else, and then that's the one that is
        // looked at.
        if !self.lacks_stack_of_rings
            && self.restart_with.is_some()
            && self.rejected_at >= frame.serial
        {
            return;
        }
        let scope = scope.map(|depth| match from {
            Some(from) if !flow => depth.max(from.saturating_sub(1)),
            _ => depth,
        });
        // `checkExpressionCached` doesn't check it again, so it's valid until the query at which the cycle closed ends.
        let scope = match from {
            Some(from)
                if !flow
                    && from != 0
                    && self.rejected_at < frame.serial
                    && scope == Some(from)
                    && self.is_assigned_in_expression(q) =>
            {
                Some(from - 1)
            }
            _ => scope,
        };
        // TypeScript makes another query instead of the one behind the barrier, and that one marks the cycle.
        let barrier = match !is_behind_barrier && self.interrupted_cycle_at >= frame.serial {
            true => self.interrupted_barrier_in_progress(),
            false => None,
        };
        let scope = scope.map(|depth| barrier.map_or(depth, |barrier| depth.max(barrier)));
        if scope.is_none() && from.is_none() && !flow && !frame.circular {
            self.remember_early_read(q, raw, &frame);
        }
        if !frame.circular
            && let Some(depth) = scope
            && let Some(scope) = self.frames.get(depth)
        {
            let since = |at: u64| u16::from(at >= frame.serial);
            self.provisional.insert(
                q,
                Provisional {
                    raw,
                    depth: depth as u32,
                    from: match from {
                        Some(_) if flow => depth as u32,
                        Some(from) => from as u32,
                        None => u32::MAX,
                    },
                    height: self.stack.len() as u32,
                    event_bits: since(self.cycle_at)
                        | since(self.limit_at) << 1
                        | u16::from(flow) << 2
                        | since(self.rejected_at) << 3
                        | u16::from(is_behind_barrier) << 4
                        | since(self.members_in_place_hit_at) << 5
                        | since(self.any_signature_read_at) << 6
                        | u16::from(frame.has_reported) << 7,
                    flow_loops: self.flow_loops.len() as u32,
                    serial: scope.serial,
                    own_serial: frame.serial,
                    hidden_under: 0,
                },
            );
        }
    }

    /// Call after `cache_provisionally` for a `q` with `ReadAndCheckedAgain`. The next pass of the `resolveCall`
    /// in progress checks the argument again, so it doesn't find the result. A later request for the call gets
    /// `links.resolvedSignature` and checks no argument. Here it's resolved again, and that resolution does find it.
    fn hide_provisional_from_call_in_progress(&mut self, q: Query) {
        let is_call = |q: &Query| matches!(q, Query::Call(..));
        if let Some(call) = self.stack.iter().rposition(is_call)
            && let Some(entry) = self.provisional.get_mut(&q)
        {
            entry.hidden_under = self.frames[call].serial;
        }
    }

    /// `cache_provisionally` for a result that `note_unassigned_type` has marked. One check of an expression gets it once. Only
    /// the next check of the whole expression computes it again.
    fn cache_unassigned_type(&mut self, q: Query, raw: u64, own_serial: u64) {
        if self.is_in_flow_loop() {
            return;
        }
        let unmarked = (self.frames.iter()).rposition(|frame| !frame.has_read_unassigned_type);
        let depth = unmarked.map_or(0, |at| at + 1);
        if let Some(scope) = self.frames.get(depth) {
            let entry = Provisional {
                raw,
                depth: depth as u32,
                from: depth as u32,
                height: self.stack.len() as u32,
                event_bits: 256,
                flow_loops: self.flow_loops.len() as u32,
                serial: scope.serial,
                own_serial,
                hidden_under: 0,
            };
            self.provisional.insert(q, entry);
        }
    }

    /// True if `note_unassigned_type` has marked the query that `leave` has just returned `Err` for.
    #[cold]
    fn has_left_unassigned_type(&self) -> bool {
        (self.left_frame.as_ref()).is_some_and(|frame| frame.has_read_unassigned_type)
    }

    /// The result that `cache_unassigned_type` stored for `q`, for a caller that doesn't read what else `provisional` returns.
    #[inline]
    fn provisional_unassigned_type(&mut self, q: Query) -> Option<u64> {
        if self.provisional.is_empty() {
            return None;
        }
        cold_path();
        let is_marked = |entry: &Provisional| entry.event_bits & 256 != 0;
        match self.provisional.get(&q).is_some_and(is_marked) {
            true => self.provisional_hit(q),
            false => None,
        }
    }

    /// Returns permission to store the result of the query that `leave` has just returned `Err` for, because it depends on
    /// resolutions in progress. It's for a result that tsgo assigns anyway. `None` if a limit, a rejected query, a barrier or a
    /// loop has changed the result, or if the check of another file has to compute it again to report an error.
    #[cold]
    #[inline(never)]
    fn stored_in_cycle(&self) -> Option<Stored> {
        let frame = self.left_frame.as_ref()?;
        match frame.incomplete_flow || frame.has_lost_error_of_other_file {
            true => None,
            false => self.stored_in_cycle_since(frame.serial),
        }
    }

    /// `stored_in_cycle` for a result whose first query had the serial number `serial`.
    #[cold]
    #[inline(never)]
    pub(super) fn stored_in_cycle_since(&self, serial: u64) -> Option<Stored> {
        let since = |at: u64| at >= serial;
        if since(self.limit_at)
            || since(self.rejected_at)
            || since(self.any_signature_read_at)
            || self.eager.len() > self.loop_values.len()
            || self.is_in_flow_loop()
        {
            return None;
        }
        self.task.stop_writing_immediately();
        Some(Stored::new())
    }

    /// Stores `raw`, the result of `q`, which was an early read of the type of a pattern that is a parameter
    /// (`begin_early_parameter`). It depended on no query in progress but `q` itself, at which a cycle closed that
    /// isn't marked. Another early read of `q` closes the same cycle, so until the outermost query ends, it gets `raw`.
    /// Otherwise each caller of the function computes the type again, and a ring of `n` functions takes `2^n` of them.
    fn remember_early_read(&mut self, q: Query, raw: u64, frame: &QueryFrame) {
        let is_early = self.early_parameters.last() == Some(&self.stack.len());
        let Some(outermost) = self.frames.first() else {
            return;
        };
        let outermost = outermost.serial;
        if !is_early
            || self.is_resolution(q)
            || self.limit_at >= frame.serial
            || self.rejected_at >= frame.serial
            || self.interrupted_barrier_in_progress().is_some()
        {
            return;
        }
        let since = |at: u64| at >= frame.serial;
        if self.early_reads_serial != outermost {
            self.early_reads.clear();
            self.early_reads_serial = outermost;
        }
        self.early_reads.insert(
            q,
            EarlyRead {
                raw,
                has_cycle: since(self.cycle_at),
                has_members_in_place: since(self.members_in_place_hit_at),
                has_any_signature: since(self.any_signature_read_at),
            },
        );
    }

    /// True if the type of the parameter whose pattern is `q` is being resolved. A cycle closes there instead of at an
    /// early read of `q`.
    fn is_parameter_requested(&self, q: Query) -> bool {
        match q {
            Query::Pat(file, pat) => {
                self.is_in_flight(q) || self.is_in_flight(Query::ParameterSymbol(file, pat))
            }
            _ => false,
        }
    }

    /// The result that `remember_early_read` stored for `q`, for an early read of it.
    #[inline(never)]
    fn early_read(&mut self, q: Query) -> Option<u64> {
        if self.early_parameters.last() != Some(&self.stack.len()) {
            return None;
        }
        let outermost = self.frames.first()?.serial;
        if self.early_reads_serial != outermost
            || self.interrupted_barrier_in_progress().is_some()
            || self.is_parameter_requested(q)
        {
            return None;
        }
        let entry = self.early_reads.get(&q)?;
        let (raw, cycle, members, any_signature) = (
            entry.raw,
            entry.has_cycle,
            entry.has_members_in_place,
            entry.has_any_signature,
        );
        self.unmarked_rejections += 1;
        if cycle {
            self.note_cycle();
        }
        if members {
            self.note_members_in_place();
        }
        if any_signature {
            self.note_any_signature();
        }
        Some(raw)
    }

    /// True if `mark_cycle_from` rejects a cycle whose head is `stack[from - 1]` because of `eager`.
    fn is_behind_barrier(&self, from: usize) -> bool {
        // Every entry of `loop_values` is an entry of `eager` too.
        let above = |barriers: &[usize]| barriers.len() - barriers.partition_point(|&at| at < from);
        above(&self.eager) > above(&self.loop_values)
    }

    /// Returns the result that `cache_provisionally` stored for `q`, if it's still valid.
    #[inline(always)]
    fn provisional(&mut self, q: Query) -> Option<u64> {
        if self.provisional.is_empty() && self.check_in_flow_loop.is_none() {
            return None;
        }
        cold_path();
        self.provisional_hit(q)
    }

    #[inline(never)]
    fn provisional_hit(&mut self, q: Query) -> Option<u64> {
        // Not where `checkExpressionCached` has emptied `flowLoopStack`, as below.
        if let Some(check) = self.check_in_flow_loop
            && let Some(&(raw, computed_by)) = self.checked_in_flow_loop.get(&q)
            && check.is_second_visit
            && computed_by == check.work
            && self.is_flow_loop_visible(check.height)
        {
            self.taint_from(check.height);
            return Some(raw);
        }
        if self.stack.is_empty() {
            // `clear` costs O(capacity).
            if self.provisional.capacity() > 1024 {
                self.provisional = FxHashMap::default();
            }
            self.provisional.clear();
            return None;
        }
        let entry = *self.provisional.get(&q)?;
        let depth = entry.depth as usize;
        if self.frames.get(depth).map(|frame| frame.serial) != Some(entry.serial) {
            self.provisional.remove(&q);
            return None;
        }
        if entry.event_bits & 256 != 0 {
            self.mark_unassigned_type();
            return Some(entry.raw);
        }
        if entry.event_bits & 8 != 0 && self.stack.len() < entry.height as usize {
            return None;
        }
        if entry.hidden_under != 0
            && (self.frames)
                .binary_search_by_key(&entry.hidden_under, |frame| frame.serial)
                .is_ok()
        {
            return None;
        }
        // `getResolvedSignature` has reset `resolutionStart` since, so the cycle isn't visible, and only the signature of a call
        // and what `checkExpressionCached` returned are kept.
        if entry.event_bits & 1 != 0
            && entry.from != 0
            && entry.from as usize <= self.resolution_start
            && self.early_parameters.is_empty()
            && match q {
                Query::Expr(file, e) => {
                    !self.is_assigned_by_check_expression_cached(file, e)
                        && match self.hir(file)[e].kind {
                            // After the error of a cycle, its return type is requested again.
                            ExprKind::Call(_) | ExprKind::New(_) => {
                                entry.raw == u64::from(TypeId::ERROR.0)
                                    && self.is_resolved_signature_assigned(file, e)
                            }
                            _ => true,
                        }
                }
                Query::LiteralProp(file, p) => {
                    entry.raw == u64::from(TypeId::ERROR.0)
                        && !self.is_member_of_assigned_expression(file, p)
                }
                _ => false,
            }
        {
            return None;
        }
        // `findResolutionCycleStartIndex` doesn't search below a resolution that has its result, and the rest is checked again.
        if entry.event_bits & 1 != 0
            && entry.from != 0
            && matches!(q, Query::Expr(file, e) if !self.is_assigned_by_check_expression_cached(file, e))
            && self
                .highest_frame_with_result()
                .is_some_and(|at| at >= entry.from as usize)
        {
            return None;
        }
        // What it reported may have been dropped with an argument that was checked as one candidate expects it.
        if entry.event_bits & 128 != 0
            && self.is_checking_in_flow_loop
            && matches!(q, Query::Expr(..))
        {
            return None;
        }
        // `checkExpressionCached` empties `flowLoopStack`, so what follows from a loop's incomplete
        // type is recomputed where the loop isn't visible.
        if entry.event_bits & 4 != 0
            && (!self.is_flow_loop_visible(depth)
                || entry.flow_loops != self.flow_loops.len() as u32)
        {
            return None;
        }
        // Without the barrier the cycle is marked.
        if entry.event_bits & 16 != 0 && !self.is_behind_barrier(entry.from as usize) {
            return None;
        }
        // A limit that an early read of a parameter's type hit isn't one for other callers.
        let has_limit = entry.event_bits & 2 != 0 && !matches!(entry.from, 0 | u32::MAX);
        let early = self.early_parameters.last().copied();
        if has_limit && early.is_none_or(|at| at < entry.from as usize) {
            return None;
        }
        // The same test as in `enter`. A member of an object literal is also read through the type of the literal, after
        // the context is popped, and that type has what the check that made it computed.
        if entry.from == u32::MAX
            && (!self.is_innermost_tainted()
                || self.inference_contexts.is_empty() && !matches!(q, Query::LiteralProp(..)))
        {
            return None;
        }
        if entry.event_bits & 8 != 0 {
            self.rejected_at = self.work;
        }
        if (self.interrupted_barrier_in_progress()).is_some_and(|barrier| barrier <= depth) {
            self.interrupted_cycle_at = self.work;
        }
        // The counters that guard the other memo tables change if they changed then.
        let is_early_limit =
            has_limit && early == Some(entry.from as usize) && entry.event_bits & 5 == 0;
        match (entry.from, entry.event_bits & 4) {
            (u32::MAX, _) => {}
            _ if is_early_limit => self.mark_tainted_by_limit(),
            (from, 0) => self.mark_tainted_from(from as usize),
            (from, _) => self.taint_from(from as usize),
        }
        if entry.event_bits & 1 != 0 {
            self.note_cycle();
        }
        if entry.event_bits & 32 != 0 {
            self.note_members_in_place();
        }
        if entry.event_bits & 2 != 0 && !is_early_limit {
            self.note_limit();
        }
        if entry.event_bits & 64 != 0 {
            self.note_any_signature();
        }
        Some(entry.raw)
    }

    /// True if `provisional` has a result for `q` that depends on a cycle through a query below a resolution that has its result.
    /// `findResolutionCycleStartIndex` doesn't find that cycle.
    #[cold]
    #[inline(never)]
    fn is_cycle_behind_result(&self, q: Query) -> bool {
        self.provisional.get(&q).is_some_and(|entry| {
            entry.event_bits & 1 != 0
                && entry.from != 0
                && (self.highest_frame_with_result()).is_some_and(|at| at >= entry.from as usize)
        })
    }

    /// `provisional` for a caller that reads what tsgo assigned when the computation returned.
    /// Nothing is recomputed, so a hit has no side effects. Also returns `None` for a result that
    /// depends on more than a cycle and members in place.
    fn provisional_as_assigned(&self, q: Query) -> Option<u64> {
        let entry = self.provisional.get(&q)?;
        let scope = self.frames.get(entry.depth as usize)?;
        let is_valid = scope.serial == entry.serial
            && entry.from != u32::MAX
            && entry.event_bits & !(1 | 32 | 128) == 0;
        is_valid.then_some(entry.raw)
    }

    /// Calls `Task::hold_back`. The computations in progress have read something that's only valid for this
    /// checker's current stack: a query in progress, members that are in place, `anySignature`, the incomplete
    /// type of a loop, a limit, or a result that follows from one of these. Most of them don't store anything
    /// then. Some do, as tsgo does, based on their own test (`end_scope_as`, `end_scope_by_counters`, a frame
    /// that members in place don't taint). What they store is only for this task.
    #[inline]
    fn note_state_was_read(&self) {
        self.unsettled_at.set(self.work);
        self.task.hold_back();
    }

    /// True if all that the outermost query in progress has read and stored so far is final. See `unsettled_at`.
    #[inline]
    fn is_all_settled(&self) -> bool {
        (self.frames.first()).is_some_and(|outermost| self.unsettled_at.get() < outermost.serial)
    }

    /// Call when the checker gives up: at an instantiation limit (2589), a union size limit (2590) or a
    /// comparison limit (2859), for lack of native stack, or at a depth at which a query is rejected. The
    /// result then isn't a function of the question alone. How far from the limit a computation begins, and
    /// how much of it is left to do, depends on what was computed before, which for a task that sees commits
    /// includes what it found there. Such a task is discarded. The exceptions are `refuse_cross_product_of_two_unions`,
    /// `refuse_subtype_reduction` and `note_limit_for_every_caller`.
    #[cold]
    #[inline(never)]
    pub(super) fn note_gave_up(&self) {
        self.note_state_was_read();
        self.share_variances_awaiting_commit();
        self.task.discard();
    }

    /// Increments `cycles`.
    #[inline]
    fn note_cycle(&mut self) {
        self.cycles += 1;
        self.cycle_at = self.work;
        self.note_state_was_read();
    }

    /// Increments `cycles` for a request for members that got the members in place. See `members_in_place_hits`.
    #[inline]
    fn note_members_in_place(&mut self) {
        self.close_cycle(0);
        self.count_members_in_place();
    }

    /// Like `note_members_in_place`, when the partial members belong to `key`, so the cycle starts
    /// at its `Query::Shape`.
    fn note_members_in_place_of(&mut self, key: TypeId) {
        let from = self.innermost_in_flight(Query::Shape(key));
        self.close_cycle(from.unwrap_or(0));
        self.count_members_in_place();
    }

    fn count_members_in_place(&mut self) {
        self.cycles += 1;
        self.members_in_place_hits += 1;
        self.members_in_place_hit_at = self.work;
        self.note_state_was_read();
    }

    /// Increments `any_signature_reads`.
    #[inline]
    fn note_any_signature(&mut self) {
        self.any_signature_reads += 1;
        self.any_signature_read_at = self.work;
        self.note_state_was_read();
    }

    /// Increments `limits`.
    #[inline]
    fn note_limit(&mut self) {
        self.limits += 1;
        self.limit_at = self.work;
        self.note_state_was_read();
    }

    /// Call when a provisional value was just read that was stored when `stack` was `depth` deep. The results of
    /// the queries started since then aren't cached. This applies to a loop in progress: `getResolvedSignature`
    /// doesn't store anything while `flowLoopStack` isn't empty, and `checkExpressionCached` empties it first.
    /// Their diagnostics are kept, because `getTypeOfExpression` reports as usual.
    fn taint_from(&mut self, depth: usize) {
        if depth >= self.frames.len() {
            return;
        }
        self.lowest_taint = self.lowest_taint.min(depth);
        self.note_taint_event(depth);
        // A walk can end with an incomplete type after its loops are complete (`get_flow_type_of_reference`).
        let stores_signatures = !self.is_in_flow_loop();
        // The check of the call's statement finds the signature and doesn't check the callee or the
        // arguments again.
        let is_call = |q: &Query| matches!(q, Query::Call(..));
        let stored_call = match stores_signatures {
            true => self.stack[depth..].iter().position(is_call),
            false => None,
        };
        let stored_from = stored_call.map_or(self.frames.len(), |above| depth + above);
        // `getTypeOfVariableOrParameterOrProperty` stores what `getQuickTypeOfExpression` returns,
        // which checks the callee with the loops visible, and the type of a `...rest`. Nothing stores
        // the type of a pattern around a binding element, which is recomputed for the next element.
        let mut frames = std::mem::take(&mut self.frames);
        let mut fully_marked = std::mem::take(&mut self.fully_marked);
        fully_marked.taint_by_incomplete_flow_from(&mut frames[..stored_from], depth, |at| {
            self.is_in_quick_initializer(at) && self.is_resolution(self.stack[at])
        });
        (self.frames, self.fully_marked) = (frames, fully_marked);
        for at in stored_from..self.stack.len() {
            if let Query::Expr(file, e) = self.stack[at] {
                self.note_checked_with_incomplete_walk(file, e);
            }
        }
        self.taints += 1;
        self.incomplete_flow_taints += 1;
        self.note_cycle();
    }

    // ───────────────────────────── kinds of types ─────────────────────────────

    #[inline]
    pub fn is_any(&self, ty: TypeId) -> bool {
        ty == TypeId::UNRESOLVED || self.has_any_flag(ty)
    }

    /// `TypeFlagsAny`: `anyType`, `errorType`, or the type of a type name that doesn't resolve.
    #[inline]
    pub fn has_any_flag(&self, ty: TypeId) -> bool {
        ty.is_any() || self.is_unresolved_name(ty)
    }

    /// `isErrorType`
    #[inline]
    pub fn is_error_type(&self, ty: TypeId) -> bool {
        ty == TypeId::ERROR || self.is_unresolved_name(ty)
    }

    #[inline]
    fn is_unresolved_name(&self, ty: TypeId) -> bool {
        self.types().is_unresolved_name(ty)
    }

    /// `getUnresolvedSymbolForEntityName`, `getTypeFromTypeAliasReference`
    pub(super) fn unresolved_name_type(&mut self, names: &[Atom], args: &[TypeId]) -> TypeId {
        // A missing identifier has no text. It resolves to `unknownSymbol`, for which
        // `getTypeReferenceType` returns `errorType`.
        if names.last() == Some(&known::empty) {
            return TypeId::ERROR;
        }
        let mut path: Vec<u8> = Vec::new();
        for (i, &name) in names.iter().enumerate() {
            if i > 0 {
                path.push(b'.');
            }
            path.extend_from_slice(self.atoms().bytes(name));
        }
        let name = self.atoms().intern(&path);
        self.intern(TypeData::UnresolvedName {
            name,
            args: self.list(args),
        })
    }

    #[inline]
    pub fn has_type_variables(&self, ty: TypeId) -> bool {
        self.types()
            .object_flags(ty)
            .contains(ObjectFlags::COULD_CONTAIN_TYPE_VARIABLES)
    }

    /// `Type.flags`
    #[inline]
    pub fn flags(&self, ty: TypeId) -> u32 {
        self.types().flags(ty)
    }

    #[inline(always)]
    pub fn is_union(&self, ty: TypeId) -> bool {
        self.flags(ty) & tf::UNION != 0
    }

    /// Returns a union's members, nothing for `never`, and the type itself for anything else.
    #[inline]
    pub fn parts(&self, ty: TypeId) -> &'p [TypeId] {
        self.types().parts(ty)
    }

    /// `TypeFlagsObject`, except for an evolving array.
    #[inline(always)]
    pub fn is_object_type(&self, ty: TypeId) -> bool {
        self.types().is_object_type(ty)
    }

    #[inline]
    pub fn is_type_variable(&self, ty: TypeId) -> bool {
        self.flags(ty) & tf::TYPE_VARIABLE != 0
    }

    /// `ObjectFlagsAnonymous`
    pub(super) fn is_anonymous_object_type(&self, ty: TypeId) -> bool {
        match self.data(ty) {
            TypeData::Anon { origin, .. } => !matches!(origin, Origin::Mapped(..)),
            TypeData::Fns { .. } | TypeData::Synth(_) | TypeData::ReverseMapped { .. } => true,
            _ => false,
        }
    }

    /// True for a type whose members can't be resolved until its type parameters are instantiated.
    #[inline]
    pub fn is_deferred(&self, ty: TypeId) -> bool {
        self.flags(ty) & (tf::INSTANTIABLE_NON_PRIMITIVE | tf::INDEX) != 0
    }

    #[inline]
    pub fn is_literal(&self, ty: TypeId) -> bool {
        self.flags(ty) & tf::LITERAL != 0
    }

    #[inline]
    pub fn is_unit(&self, ty: TypeId) -> bool {
        self.flags(ty) & tf::UNIT != 0
    }

    #[inline]
    pub fn is_string_like(&self, ty: TypeId) -> bool {
        self.flags(ty) & tf::STRING_LIKE != 0
    }

    #[inline]
    pub fn is_number_like(&self, ty: TypeId) -> bool {
        self.flags(ty) & tf::NUMBER_LIKE != 0
    }

    #[inline]
    pub fn is_bigint_like(&self, ty: TypeId) -> bool {
        self.flags(ty) & tf::BIGINT_LIKE != 0
    }

    /// `getUnionTypeFromSortedList` sets the flag on the union of the two boolean literal types,
    /// regardless of its alias or origin.
    #[inline]
    pub fn is_boolean(&self, ty: TypeId) -> bool {
        self.flags(ty) & tf::BOOLEAN != 0
    }

    #[inline]
    pub fn is_boolean_like(&self, ty: TypeId) -> bool {
        self.flags(ty) & tf::BOOLEAN_LITERAL != 0
    }

    #[inline]
    pub fn is_symbol_like(&self, ty: TypeId) -> bool {
        self.flags(ty) & tf::ES_SYMBOL_LIKE != 0
    }

    #[inline]
    pub fn is_nullish(&self, ty: TypeId) -> bool {
        self.flags(ty) & (tf::NULLABLE | tf::VOID) != 0
    }

    /// `TypeFlagsPrimitive`, except for the unions that have it: `boolean`, an enum.
    #[inline]
    pub fn is_primitive(&self, ty: TypeId) -> bool {
        let flags = self.flags(ty);
        flags & tf::PRIMITIVE != 0 && flags & tf::UNION == 0
    }

    /// True if `f` holds for every member of `ty`.
    pub fn every_type(&self, ty: TypeId, f: impl Fn(&Self, TypeId) -> bool) -> bool {
        match self.data(ty) {
            TypeData::Union(members) => members.iter().all(|&m| f(self, m)),
            _ => f(self, ty),
        }
    }

    /// `every_type(ty, is_unit)`
    pub(crate) fn is_every_type_unit(&self, ty: TypeId) -> bool {
        // An enum member has `ENUM_LITERAL` in addition to its value's flag. An intersection is never a unit type.
        let others = self.types().member_flags(ty) & !(tf::UNIT | tf::ENUM_LITERAL);

        others == 0 && !self.may_be_reduced(ty)
    }

    pub fn some_type(&self, ty: TypeId, f: impl Fn(&Self, TypeId) -> bool) -> bool {
        match self.data(ty) {
            TypeData::Union(members) => members.iter().any(|&m| f(self, m)),
            _ => f(self, ty),
        }
    }

    // ───────────────────────────── literals ─────────────────────────────

    pub fn string_literal(&self, value: Atom, fresh: bool) -> TypeId {
        self.types().string_literal(value, fresh)
    }

    /// `getNumberLiteralType`: there is one `NaN` and one zero.
    pub fn number_literal(&self, value: f64, fresh: bool) -> TypeId {
        let value = if value.is_nan() {
            f64::NAN
        } else if value == 0.0 {
            0.0
        } else {
            value
        };
        self.intern(TypeData::NumberLit {
            bits: value.to_bits(),
            fresh,
        })
    }

    pub fn bool_literal(&self, value: bool, fresh: bool) -> TypeId {
        match (value, fresh) {
            (false, false) => TypeId::FALSE,
            (true, false) => TypeId::TRUE,
            (false, true) => TypeId::FRESH_FALSE,
            (true, true) => TypeId::FRESH_TRUE,
        }
    }

    /// `t.freshType` or `t.regularType` of a literal type. Any other type is returned unchanged.
    fn with_freshness(&self, ty: TypeId, fresh: bool) -> TypeId {
        if !fresh && self.has_no_fresh_literal(ty) {
            return ty;
        }
        match *self.data(ty) {
            TypeData::StringLit { value, fresh: f } if f != fresh => {
                self.string_literal(value, fresh)
            }
            TypeData::NumberLit { bits, fresh: f } if f != fresh => {
                self.intern(TypeData::NumberLit { bits, fresh })
            }
            TypeData::BigIntLit {
                text,
                negative,
                fresh: f,
            } if f != fresh => self.intern(TypeData::BigIntLit {
                text,
                negative,
                fresh,
            }),
            TypeData::BoolLit { value, fresh: f } if f != fresh => self.bool_literal(value, fresh),
            TypeData::EnumLit {
                member,
                value,
                fresh: f,
            } if f != fresh => self.intern(TypeData::EnumLit {
                member,
                value,
                fresh,
            }),
            TypeData::Enum { symbol, fresh: f } if f != fresh => {
                self.intern(TypeData::Enum { symbol, fresh })
            }
            _ => ty,
        }
    }

    pub fn is_fresh_literal(&self, ty: TypeId) -> bool {
        !self.has_no_fresh_literal(ty) && relate::is_fresh_literal_kind(self.data(ty))
    }

    /// Returns the literal type as an annotation would denote it.
    pub fn regular(&mut self, ty: TypeId) -> TypeId {
        if self.has_no_fresh_literal(ty) {
            return ty;
        }
        cold_path();
        match self.data(ty) {
            TypeData::Union(members) if members.iter().any(|&m| self.is_fresh_literal(m)) => {
                self.map_type(ty, |c, m| c.with_freshness(m, false))
            }
            _ => self.with_freshness(ty, false),
        }
    }

    pub fn fresh(&self, ty: TypeId) -> TypeId {
        self.with_freshness(ty, true)
    }

    /// `getBaseTypeOfLiteralType`: `"a"` becomes `string`, fresh or not, and so do
    /// `` `a${string}` `` and `Uppercase<T>`.
    pub fn base_of_literal(&mut self, ty: TypeId) -> TypeId {
        match self.data(ty) {
            TypeData::StringLit { .. }
            | TypeData::Template { .. }
            | TypeData::StringMapping { .. } => TypeId::STRING,
            TypeData::NumberLit { .. } => TypeId::NUMBER,
            TypeData::BigIntLit { .. } => TypeId::BIGINT,
            TypeData::BoolLit { .. } => TypeId::BOOLEAN,
            TypeData::EnumLit { member, .. } => self.enum_type_of_member(*member),
            // `getBaseTypeOfEnumLikeType`: an enum without members is its own base type.
            TypeData::Enum { symbol, .. }
                if self.files().flags(*symbol).contains(SymFlags::ENUM_MEMBER) =>
            {
                self.enum_type_of_member(*symbol)
            }
            TypeData::Union(_) => self.map_type(ty, |c, m| c.base_of_literal(m)),
            _ => ty,
        }
    }

    /// Returns the type of a mutable location initialized with `ty`. A fresh `"a"` becomes `string`.
    pub fn widen_literal(&mut self, ty: TypeId) -> TypeId {
        if self.has_no_fresh_literal(ty) {
            return ty;
        }
        match self.data(ty) {
            TypeData::Union(members) => {
                if !members.iter().any(|&m| self.is_fresh_literal(m)) {
                    return ty;
                }
                self.map_type(ty, |c, m| c.widen_literal(m))
            }
            _ if self.is_fresh_literal(ty) => self.base_of_literal(ty),
            _ => ty,
        }
    }

    // ───────────────────────────── well-known global types ─────────────────────────────

    /// Reports an error that isn't in any file: `c.error(nil, ..)`. It belongs to the entry of the
    /// innermost query, or to the task.
    pub(super) fn report_global_error(&mut self, code: u32, args: Vec<Vec<u8>>) {
        let owner = self.stack.last().copied();
        let diagnostic = Reported::new(explain::NOWHERE, code, sink::held(args));
        self.add_diagnostic_of(owner, diagnostic);
    }

    /// `getGlobalSymbol`. `diagnostic` is the message to report if there's no such symbol.
    /// `resolveName` has no location, so `onFailedToResolveSymbol` reports outside any file.
    pub(super) fn get_global_symbol(
        &mut self,
        name: Atom,
        meaning: SymFlags,
        diagnostic: Option<u32>,
    ) -> Option<Sym> {
        let symbol = self.files.global(name, meaning);
        if symbol.is_none()
            && let Some(name_not_found_message) = diagnostic
        {
            let diagnostic = self.name_not_found_diagnostic(
                None,
                explain::NOWHERE,
                Arg::Atom(name),
                name,
                meaning,
                name_not_found_message,
            );
            let owner = self.stack.last().copied();
            self.add_diagnostic_of(owner, diagnostic);
        }
        symbol
    }

    #[inline]
    pub fn global_type_symbol(&self, name: Atom) -> Option<Sym> {
        self.files.global_type_symbol(name)
    }

    /// `getGlobalType`: the global class or interface `name` that has `arity` type parameters. Any
    /// other declaration of that name counts as missing.
    #[inline]
    pub fn global_type_of_arity(&self, name: Atom, arity: usize) -> Option<Sym> {
        self.files.global_type_of_arity(name, arity)
    }

    /// `getGlobalType` with `reportErrors`. `None` means `emptyGenericType`, or `emptyObjectType` for an `arity` of 0.
    pub(super) fn get_global_type(&mut self, name: Atom, arity: usize) -> Option<Sym> {
        let (code, symbol) = match self.files.get_global_type(name, arity) {
            Ok(symbol) => return Some(symbol),
            Err(error) => error,
        };
        let Some(symbol) = symbol else {
            return self.get_global_symbol(name, SymFlags::TYPE, Some(code));
        };
        let declaration = self.files.global_type_declaration(symbol);
        let error_node =
            declaration.and_then(|(file, node)| self.error_span_of_declaration(file, node));
        // Only 2317 mentions the number.
        let args = [Arg::Atom(name), Arg::Number(arity)];
        let args = &args[..1 + usize::from(code == 2317)];
        let diagnostic = self.new_diagnostic(error_node.unwrap_or(explain::NOWHERE), code, args);
        let owner = self.stack.last().copied();
        self.add_diagnostic_of(owner, diagnostic);
        None
    }

    /// Reports what `initializeChecker`'s `getGlobalType` calls report at a declaration in `file`,
    /// or outside any file for `None`.
    fn check_required_global_types(&mut self, file: Option<FileId>) {
        let p = self.p;
        for (name, arity) in p.required_global_types() {
            if let Err((_, symbol)) = self.files.get_global_type(name, arity) {
                let declaration = symbol.and_then(|it| self.files.global_type_declaration(it));
                if declaration.map(|(declared_in, _)| declared_in) == file {
                    self.get_global_type(name, arity);
                }
            }
        }
    }

    /// Returns `Name<args>` for a global class or interface. If it doesn't exist the result is
    /// `{}`, which is a valid result, not a missing one (`createTypeFromGenericGlobalType`, and
    /// `getGlobalType` itself for one without type parameters).
    pub fn global_ref(&mut self, name: Atom, args: &[TypeId]) -> TypeId {
        match self.global_type_of_arity(name, args.len()) {
            Some(target) => self.intern_key(TypeKey::Ref { target, args }),
            None => TypeId::EMPTY_OBJECT,
        }
    }

    /// `global_ref` for the case where the global type's resolver has `reportErrors`.
    pub(super) fn global_ref_checked(&mut self, name: Atom, args: &[TypeId]) -> TypeId {
        match self.get_global_type(name, args.len()) {
            Some(target) => self.intern_key(TypeKey::Ref { target, args }),
            None => TypeId::EMPTY_OBJECT,
        }
    }

    pub fn array_of(&mut self, element: TypeId) -> TypeId {
        self.array_as(element, false, FirstRequest::NONE)
    }

    pub fn readonly_array_of(&mut self, element: TypeId) -> TypeId {
        self.array_as(element, true, FirstRequest::NONE)
    }

    /// `global_ref` for `Array` or `ReadonlyArray`. `globalReadonlyArrayType` is `globalArrayType`
    /// if `ReadonlyArray` doesn't exist. For `first_request`, see `Types::as_first_request`.
    pub(super) fn array_as(
        &mut self,
        element: TypeId,
        readonly: bool,
        first_request: FirstRequest,
    ) -> TypeId {
        let name = if readonly && self.global_type_of_arity(known::ReadonlyArray, 1).is_some() {
            known::ReadonlyArray
        } else {
            known::Array
        };
        let args = &[element];
        match self.global_type_of_arity(name, 1) {
            Some(target) => self.intern_key_as(TypeKey::Ref { target, args }, first_request),
            None => TypeId::EMPTY_OBJECT,
        }
    }

    /// `createPromiseType`
    pub fn promise_of(&mut self, promised_type: TypeId) -> TypeId {
        // `getGlobalPromiseTypeChecked`
        let Some(target) = self.get_global_type(known::Promise, 1) else {
            return TypeId::UNKNOWN;
        };
        let unwrapped = self.unwrap_awaited_type(promised_type);
        let promised_type = self.awaited_no_alias(unwrapped).unwrap_or(TypeId::UNKNOWN);
        self.intern_key(TypeKey::Ref {
            target,
            args: &[promised_type],
        })
    }

    /// `createPromiseReturnType`. `error_node` is `fn`.
    pub(super) fn create_promise_return_type(
        &mut self,
        error_node: (FileId, u32, u32),
        site: PromiseSite,
        promised_type: TypeId,
    ) -> TypeId {
        let promise_type = self.promise_of(promised_type);
        if promise_type == TypeId::UNKNOWN {
            self.error_at(
                error_node,
                match site {
                    PromiseSite::ImportCall => 2711,
                    PromiseSite::AsyncFunction => 2697,
                },
                &[],
            );
            return TypeId::ERROR;
        }
        // `getGlobalPromiseConstructorSymbol`
        let constructor = self.get_global_symbol(known::Promise, SymFlags::VALUE, Some(2468));
        if constructor.is_none() {
            self.error_at(
                error_node,
                match site {
                    PromiseSite::ImportCall => 2712,
                    PromiseSite::AsyncFunction => 2705,
                },
                &[],
            );
        }
        promise_type
    }

    /// `createGeneratorType`
    pub fn generator_of(
        &mut self,
        yielded: TypeId,
        returned: TypeId,
        next: TypeId,
        protocol: IterationProtocol,
    ) -> TypeId {
        let (generator, iterable_iterator) = match protocol {
            IterationProtocol::Async => (known::AsyncGenerator, known::AsyncIterableIterator),
            IterationProtocol::Sync => (known::Generator, known::IterableIterator),
        };
        // `resolveIterationType`
        let (yielded, returned) = match protocol {
            IterationProtocol::Async => (
                self.awaited_or_none(yielded).unwrap_or(TypeId::UNKNOWN),
                self.awaited_or_none(returned).unwrap_or(TypeId::UNKNOWN),
            ),
            IterationProtocol::Sync => (yielded, returned),
        };
        let args = [yielded, returned, next];
        if self.global_type_of_arity(generator, 3).is_some() {
            return self.global_ref(generator, &args);
        }
        // "Fall back to the global IterableIterator type."
        self.global_ref_checked(iterable_iterator, &args)
    }

    /// True if `ty` is a reference to `getGlobalType(name, arity)`.
    fn is_reference_to_global(&self, ty: TypeId, name: Atom, arity: usize) -> bool {
        matches!(self.data(ty), TypeData::Ref { target, .. }
            if self.files().symbol(*target).name == name
                && self.global_type_of_arity(name, arity) == Some(*target))
    }

    /// Returns the type arguments of `ty`, if it's a reference to `getGlobalType(name, arity)`.
    fn is_global_ref(&mut self, ty: TypeId, name: Atom, arity: usize) -> Option<&'p [TypeId]> {
        if self.is_reference_to_global(ty, name, arity) {
            Some(self.type_arguments(ty))
        } else {
            None
        }
    }

    /// Returns the element type of `T[]` or `readonly T[]`.
    pub fn array_element(&mut self, ty: TypeId) -> Option<TypeId> {
        if self.is_array(ty) {
            self.type_arguments(ty).first().copied()
        } else {
            None
        }
    }

    #[inline]
    fn is_global_array(&self, target: Sym) -> bool {
        self.global_arrays.contains(&Some(target))
    }

    /// `isArrayType`
    pub fn is_array(&self, ty: TypeId) -> bool {
        matches!(self.data(ty), TypeData::Ref { target, .. } if self.is_global_array(*target))
    }

    pub fn is_tuple(&self, ty: TypeId) -> bool {
        matches!(self.data(ty), TypeData::Tuple { .. })
    }

    pub fn is_array_or_tuple(&self, ty: TypeId) -> bool {
        match self.data(ty) {
            TypeData::Ref { target, .. } => self.is_global_array(*target),
            TypeData::Tuple { .. } => true,
            _ => false,
        }
    }

    /// `createNormalizedTupleTypeEx`, once the variadic elements that are known have been spread (`normalized_tuple`).
    pub fn tuple(&mut self, elems: &[TypeId], flags: &[ElemFlags], readonly: bool) -> TypeId {
        self.tuple_as(elems, flags, readonly, FirstRequest::NONE)
    }

    /// `tuple`. `first_request` applies to the result, see `Types::as_first_request`.
    pub(super) fn tuple_as(
        &mut self,
        elems: &[TypeId],
        flags: &[ElemFlags],
        readonly: bool,
        first_request: FirstRequest,
    ) -> TypeId {
        if !flags
            .iter()
            .any(|f| f.intersects(ElemFlags::OPTIONAL | ElemFlags::REST | ElemFlags::VARIADIC))
        {
            let key = TypeKey::Tuple {
                elems,
                flags,
                readonly,
            };
            return self.intern_key_as(key, first_request);
        }
        // `TupleNormalizer.add`: an optional element may be undefined.
        let mut types = Vec::with_capacity(elems.len());
        for (&elem, flag) in elems.iter().zip(flags) {
            types.push(if flag.contains(ElemFlags::OPTIONAL) {
                self.optional_property(elem)
            } else {
                elem
            });
        }
        let mut infos = flags.to_vec();
        let last_required = flags
            .iter()
            .rposition(|f| f.contains(ElemFlags::REQUIRED))
            .unwrap_or(0);
        let first_rest = flags.iter().position(|f| f.contains(ElemFlags::REST));
        let last_loose = flags
            .iter()
            .rposition(|f| f.intersects(ElemFlags::OPTIONAL | ElemFlags::REST));
        // `TupleNormalizer.normalize`: an element before a required element is required too.
        for info in &mut infos[..last_required] {
            if info.contains(ElemFlags::OPTIONAL) {
                *info = ElemFlags::REQUIRED.with_label(info.labeled_declaration());
            }
        }
        // Everything from the first rest element to the last optional or rest element collapses
        // into one rest element.
        if let (Some(first), Some(last)) = (first_rest, last_loose)
            && first < last
        {
            let merged: Vec<TypeId> = (first..=last)
                .map(|i| {
                    if infos[i].contains(ElemFlags::VARIADIC) {
                        self.indexed_access(types[i], TypeId::NUMBER)
                    } else {
                        types[i]
                    }
                })
                .collect();
            types[first] = self.union(&merged);
            types.drain(first + 1..=last);
            infos.drain(first + 1..=last);
        }
        // `getTupleTargetType`: `[...X[]]` is `X[]`.
        if let ([element], [only]) = (&types[..], &infos[..])
            && only.contains(ElemFlags::REST)
        {
            return self.array_as(*element, readonly, first_request);
        }
        let key = TypeKey::Tuple {
            elems: &types,
            flags: &infos,
            readonly,
        };
        self.intern_key_as(key, first_request)
    }

    #[inline(never)]
    pub fn synth(&self, mut shape: Shape<'s>) -> TypeId {
        // A symbol that's given its type has no mapper (`createSymbolWithType`, `getSpreadSymbol`).
        // Keeping the mapper of the property it was made from would make the shape look generic forever.
        for prop in &mut shape.props {
            if let PropSource::Type(_) | PropSource::Copy(..) = prop.source {
                prop.mapper = MapperId::IDENTITY;
            }
        }
        self.intern(TypeData::synth_in(shape, self.arena))
    }

    /// `addOptionality`: `T | undefined`, which only strictNullChecks distinguishes from `T`.
    pub fn optional(&mut self, ty: TypeId) -> TypeId {
        if !self.p.files.options.strict_null_checks {
            return ty;
        }
        self.union(&[ty, TypeId::UNDEFINED])
    }

    /// Returns the type read through an index signature that may have no entry, under noUncheckedIndexedAccess:
    /// `getUnionType([ty, missingType])`, regardless of strictNullChecks and exactOptionalPropertyTypes.
    pub fn with_missing(&mut self, ty: TypeId) -> TypeId {
        self.union(&[ty, TypeId::MISSING])
    }

    /// `undefinedOrMissingType`
    pub fn undefined_or_missing(&self) -> TypeId {
        if self.p.files.options.exact_optional_property_types {
            TypeId::MISSING
        } else {
            TypeId::UNDEFINED
        }
    }

    /// `addOptionalityEx(ty, isProperty = true, true)`: the type of an optional property or element of type `ty`.
    pub fn optional_property(&mut self, ty: TypeId) -> TypeId {
        if !self.p.files.options.strict_null_checks {
            return ty;
        }
        let missing = self.undefined_or_missing();
        self.union(&[ty, missing])
    }

    /// `removeMissingType`
    #[inline(always)]
    pub fn remove_missing_type(&mut self, ty: TypeId, is_optional: bool) -> TypeId {
        if is_optional && self.p.files.options.exact_optional_property_types {
            self.filter(ty, |_, m| m != TypeId::MISSING)
        } else {
            ty
        }
    }

    /// `removeMissingOrUndefinedType`
    pub fn remove_missing_or_undefined_type(&mut self, ty: TypeId) -> TypeId {
        if self.p.files.options.exact_optional_property_types {
            self.filter(ty, |_, m| m != TypeId::MISSING)
        } else {
            self.type_with_ne_undefined(ty)
        }
    }

    /// `containsMissingType`
    pub fn contains_missing_type(&self, ty: TypeId) -> bool {
        self.parts(ty).contains(&TypeId::MISSING)
    }
}
