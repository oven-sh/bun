//! A file's diagnostics. The resolver answers queries and never reports. This pass visits every node of the file once,
//! queries the resolver, and reports the inconsistencies.
//!
//! The codes are the TypeScript compiler's. An error that depends on something the resolver couldn't resolve isn't
//! reported. A false negative is better than a false positive.

use super::aot::{DiagnosticClass, DiagnosticSubject};
use super::enclosing_declaration::{Enclosing, EnclosingModuleSpecifier};
use super::errors_aliases::Directives;
use super::errors_names_and_exports::fully_qualified_name;
use super::errors_operators::has_empty_object_intersection;
use super::explain::{Explained, NOWHERE};
use super::sink::{MAX_SERIALIZATION_LEVEL, NO_DIRECTIVE, held};
use super::*;
use crate::bind::{
    ClassOwner, Decl, Flow, FlowId, FlowTarget, FnOwner, MemberOwner, Parent, PatParent, ScopeId,
    ScopeKind, SymbolId,
};
use crate::content_mapper::Fidelity;
use crate::program::SymbolTable;
use crate::util::{PositionSet, SharedSort};
use bun_core::current_work;
use bun_core::strings;
use bun_sort::SortByNumber;

/// The finalized diagnostics that `check_file` passes to `Program::finish_file`. Diagnostics reported inside a query
/// are in their file's buffer instead.
pub struct Checked {
    /// `GetSyntacticDiagnostics`
    syntactic: Vec<Reported>,
    /// The part of `getBindAndCheckDiagnostics` that was reported with no query in flight, plus `JSDocDiagnostics`.
    /// `None` if the file isn't checked.
    semantic: Option<Vec<Reported>>,
    /// `GetDeclarationDiagnostics`
    declaration: Vec<Reported>,
    /// `GetIncludeProcessorDiagnostics`, minus those that a directive suppresses.
    include: Vec<Reported>,
    /// `Checker::expected_errors`
    expected_errors: Vec<Reported>,
    never_checked: Vec<(u32, u32)>,
    /// The private members that `checkUnusedClassMembers` reported, and where. See
    /// `Program::properties_referenced_before`.
    unused_private_members: Vec<(Sym, u32)>,
    /// The imports that `reportUnusedImports` reported, by position. See `Program::imports_referenced_before`.
    unused_imports: Vec<UnusedImport>,
    /// `Options::writes_declaration_files`: the emitted text of the file's declaration file, if it has one.
    pub declaration_file: Option<Vec<u8>>,
}

pub(super) struct UnusedImport {
    pub(super) symbol: Sym,
    /// Of its own error.
    pub(super) start: u32,
    /// Of the import declaration, if every import of it is unused.
    pub(super) declaration: Option<u32>,
}

impl Checked {
    pub fn has_syntax_errors(&self) -> bool {
        !self.syntactic.is_empty()
    }

    /// True if `finish_file` only returns what is in the file's buffer (`Program::has_buffered_diagnostics`).
    pub fn has_no_diagnostics(&self) -> bool {
        let Checked {
            syntactic,
            semantic,
            declaration,
            include,
            expected_errors,
            never_checked: _,
            unused_private_members: _,
            unused_imports: _,
            declaration_file: _,
        } = self;
        let lists = [syntactic, declaration, include, expected_errors];
        lists.into_iter().chain(semantic).all(Vec::is_empty)
    }

    /// Moves the declaration diagnostics (`GetDeclarationDiagnostics`) into their own `Checked`, so that `finish_file`
    /// converts them separately. Returns `None` if there are none.
    pub fn take_declaration_diagnostics(&mut self) -> Option<Checked> {
        (!self.declaration.is_empty()).then(|| Checked {
            syntactic: Vec::new(),
            semantic: None,
            declaration: std::mem::take(&mut self.declaration),
            include: Vec::new(),
            expected_errors: Vec::new(),
            never_checked: Vec::new(),
            unused_private_members: Vec::new(),
            unused_imports: Vec::new(),
            declaration_file: None,
        })
    }
}

/// `ReportsUnnecessary`
fn reports_unnecessary(code: u32) -> bool {
    matches!(
        code,
        2695 | 6133 | 6138 | 6192 | 6196 | 6198 | 6199 | 7027 | 7028
    )
}

impl Program<'_> {
    /// The files that `Requested::All` left without `GetDeclarationDiagnostics`, in program order.
    pub fn take_declarations_left(&self) -> Vec<FileId> {
        let mut left = std::mem::take(&mut *self.declarations_left.lock());
        left.shared_sort_unstable_by_key(|&file| self.files.index_in_program(file));
        left
    }

    /// See `Checker::note_search_of_program`.
    pub fn has_searched_program(&self, file: FileId) -> bool {
        self.files_that_search_program.lock().contains(&file)
    }

    /// See `Checker::note_effect_on_errors_of`. In no order.
    pub fn take_files_that_share_errors(&self) -> Vec<FileId> {
        self.files_that_share_errors.lock().drain().collect()
    }

    /// See `Checker::note_reported_once`. In no order.
    pub fn take_files_reporting_once(&self) -> Vec<FileId> {
        self.files_reporting_once.lock().drain().collect()
    }

    /// For each of `variances_of_cycles`: its file, and hashes of its name and of its variances. In no order.
    pub fn take_variances_of_cycles(&self) -> Vec<(FileId, [u64; 2])> {
        let all = std::mem::take(&mut *self.variances_of_cycles.lock());
        let serial = self.serial_variances.lock();
        let hashes = |(sym, name): (Sym, u64)| {
            Some((sym.file, [name, crate::util::fx_hash(serial.get(&sym)?)]))
        };
        all.into_iter().filter_map(hashes).collect()
    }

    /// Those of the tasks that have committed. Sorted, and distinct.
    pub fn take_encounters(&self) -> Vec<Encounter> {
        let mut all = std::mem::take(&mut *self.encounters.lock());
        all.shared_sort_unstable();
        all.dedup();
        all
    }

    /// Call when a task commits. The first file in program order that got to a name decides.
    pub(super) fn note_errors_met_in_later_files(
        &self,
        names: &mut FxHashMap<(FileId, u32), (u32, bool)>,
    ) {
        let mut met = self.errors_met_by_earlier_files.lock();
        for (name, by) in names.drain() {
            let first = met.entry(name).or_insert(by);
            if by.0 < first.0 {
                *first = by;
            }
        }
    }

    /// Adds the unions with a member that can't be awaited that a task has awaited, when it commits.
    #[cold]
    #[inline(never)]
    pub(super) fn note_unions_awaited(&self, unions: &mut FxHashMap<TypeId, u32>) {
        let mut awaited = self.unions_awaited.lock();
        for (union, rank) in unions.drain() {
            let first = awaited.entry(union).or_insert(rank);
            *first = rank.min(*first);
        }
    }

    /// Call before the first task. `orders`: every file is checked in full. Then its messages order the clones of a type
    /// parameter as tsgo does, see `Checker::members_as_met`.
    pub fn order_clones_as_created(&self, orders: bool) {
        let ordering = std::sync::atomic::Ordering::Relaxed;
        self.orders_clones_as_created.store(orders, ordering);
    }

    /// Retracts what the check of a file reported for imports that the check of an earlier file has marked as referenced, and
    /// leaves one error per declaration of which every import is unused.
    fn retract_unused_imports(&self, mut unused: Vec<UnusedImport>, out: &mut Vec<Reported>) {
        let referenced = self.imports_referenced_before.lock();
        let is_referenced = |it: &UnusedImport| referenced.contains(&it.symbol);
        let used = unused.iter().filter(|it| is_referenced(it));
        let mut used: Vec<u32> = used.filter_map(|it| it.declaration).collect();
        used.shared_sort_unstable();
        unused.shared_sort_unstable_by_key(|it| it.start);
        out.retain(|d| match d.code {
            6192 => used.binary_search(&d.start).is_err(),
            6133 | 6196 => match unused.binary_search_by_key(&d.start, |it| it.start) {
                Ok(at) => {
                    let it = &unused[at];
                    let is_alone = |declaration| used.binary_search(&declaration).is_ok();
                    !is_referenced(it) && it.declaration.is_none_or(is_alone)
                }
                Err(_) => true,
            },
            _ => true,
        });
    }

    /// Returns the errors of `file`. Call it after the last task has ended. It doesn't run queries or read the HIR.
    pub fn finish_file(&self, file: FileId, checked: Checked) -> Vec<Explained> {
        let mut out = Vec::new();
        if let Some(semantic) = checked.semantic {
            out = semantic;
            // Diagnostics for nodes `checkSourceFile` never reaches aren't reported, whichever task evaluated them.
            let is_checked = |d: &Reported| {
                let mut never_checked = checked.never_checked.iter();
                d.by_another_node || !never_checked.any(|&(from, to)| (from..to).contains(&d.start))
            };
            out.extend(self.take_buffer(file).into_iter().filter(is_checked));
            // The check of a file in between may have reported it before the first one committed.
            if out.iter().any(|d| d.is_dropped_by_first) {
                let met = self.errors_met_by_earlier_files.lock();
                out.retain(|d| {
                    !d.is_dropped_by_first || !met.get(&(file, d.start)).is_some_and(|it| it.1)
                });
            }
            if !checked.unused_private_members.is_empty() {
                let referenced = self.properties_referenced_before.lock();
                let mut unused = checked.unused_private_members;
                unused.retain(|it| referenced.contains(&it.0));
                let is_referenced = |d: &Reported| {
                    matches!(d.code, 6133 | 6138) && unused.iter().any(|it| it.1 == d.start)
                };
                out.retain(|d| !is_referenced(d));
            }
            if !checked.unused_imports.is_empty() {
                self.retract_unused_imports(checked.unused_imports, &mut out);
            }
            // `getDiagnosticsWithPrecedingDirectives`
            let used = out.iter().map(|d| d.directive);
            let mut used: Vec<u32> = used.filter(|&start| start != NO_DIRECTIVE).collect();
            used.shared_sort_unstable();
            // `FilterNoEmitSemanticDiagnostics` comes after the directives.
            let no_emit = self.files.options.no_emit || self.files.options.is_only_checked;
            let keeps_early_errors = self.is_in_compile_build(file);
            out.retain(|d| {
                (d.directive == NO_DIRECTIVE
                    || keeps_early_errors && d.class == DiagnosticClass::EarlyError)
                    && !(no_emit && d.skipped_on_no_emit)
            });
            let expected = checked.expected_errors.into_iter();
            out.extend(expected.filter(|unused| used.binary_search(&unused.start).is_err()));
            if let Some(mapped) = self.files.module(file).content_mapped {
                // `applyContentMapperDiagnosticDirectives`
                let mut is_used = vec![false; mapped.directives.len()];
                out.retain(|d| {
                    let mut directives = mapped.directives.iter();
                    let suppressing = directives
                        .position(|it| (it.virtual_start..it.virtual_end).contains(&d.start));
                    if let Some(at) = suppressing {
                        is_used[at] = true;
                    }
                    suppressing.is_none()
                });
                let unused = mapped.directives.iter().zip(is_used);
                let unused = unused
                    .filter(|it| !it.1)
                    .filter_map(|it| it.0.if_unused.as_ref());
                out.extend(unused.map(|d| Reported {
                    end: d.end,
                    ..Reported::external(file, d)
                }));
                // `filterAndSortDiagnostics`: generated code that nobody wrote isn't reported as unused.
                if let Some(span_map) = mapped.transform.span_map() {
                    out.retain(|d| {
                        d.is_external
                            || !reports_unnecessary(d.code)
                            || span_map.virtual_to_original_span(d.start, d.end).fidelity
                                != Fidelity::None
                    });
                }
            }
            out.extend(checked.include);
        }
        // No comment directive suppresses `GetSyntacticDiagnostics` or `GetDeclarationDiagnostics`.
        out.extend(checked.declaration);
        out.extend(checked.syntactic);
        // A diagnostic without an end and arguments duplicates a complete one with the same start and code. It's
        // dropped unless it has related info, which `compactAndMergeRelatedInfos` merges into the complete one.
        let complete: Vec<(u32, u32)> = out
            .iter()
            .filter(|d| !d.was_bare)
            .map(|d| (d.start, d.code))
            .collect();
        let is_duplicate = |d: &Reported| {
            d.was_bare && d.related_information.is_empty() && complete.contains(&(d.start, d.code))
        };
        out.retain(|d| !is_duplicate(d));
        self.sort_and_deduplicate_diagnostics(&mut out);
        out.into_iter().map(Explained::new).collect()
    }
}

/// An expression or a statement that a walk outwards has passed. Loops nested in one another are as deep as a sum is long.
#[derive(Copy, Clone, PartialEq, Eq, Hash)]
pub(super) enum Passed {
    Expr(ExprId),
    Stmt(StmtId),
}

impl Passed {
    #[inline]
    pub(super) fn of(parent: Parent) -> Option<Passed> {
        match parent {
            Parent::Expr(at) => Some(Passed::Expr(at)),
            Parent::Stmt(at) => Some(Passed::Stmt(at)),
            _ => None,
        }
    }
}

/// The result of `getControlFlowContainer`.
#[derive(Copy, Clone, Debug)]
pub(super) enum Container {
    File,
    /// `IsFunctionLike`
    Fn(FnId),
    /// `IsModuleBlock`
    Module(ModuleId),
    /// `IsPropertyDeclaration`
    Member(MemberId),
    /// In a type literal, whose parent isn't stored. It compares unequal to everything, itself included, because no
    /// variable is declared there.
    Other,
}

impl PartialEq for Container {
    fn eq(&self, other: &Container) -> bool {
        match (*self, *other) {
            (Container::File, Container::File) => true,
            (Container::Fn(a), Container::Fn(b)) => a == b,
            (Container::Module(a), Container::Module(b)) => a == b,
            (Container::Member(a), Container::Member(b)) => a == b,
            _ => false,
        }
    }
}

/// See `Checker::module_member_of_alias_declaration`.
#[derive(Copy, Clone)]
pub(super) struct ModuleMember {
    module: Sym,
    name: Atom,
    /// Where the name starts in the file of the declaration: `node.PropertyNameOrName()`.
    start: u32,
    /// The importing file, and the syntax its specifier is emitted as (`getEmitSyntaxForModuleSpecifierExpression`).
    usage: (FileId, ResolutionMode),
    /// The importing file and `GetModeForUsageLocation` of its specifier, for `error_no_module_member_symbol`.
    node: (FileId, Option<ResolutionMode>),
}

/// See `Checker::forget_nodes_of_leaf`.
#[derive(Default)]
pub(super) struct CheckedLeaves {
    /// Checked leaf files whose nodes are still in the memos, indexed by `FileId`.
    files: PositionSet,
    has_files: bool,
    /// Number of entries left in the memos after the last sweep.
    entries_after_sweep: usize,
}

impl Checker<'_, '_> {
    /// Drops this checker's memos that are keyed by a node of `file`, a leaf (`is_leaf`) that has been checked. No
    /// other file refers to it, so none of its nodes is evaluated again. A task checks dozens of such files. The
    /// capacity is kept for the next one.
    ///
    /// A sweep takes time proportional to the memo's size, however few entries it drops, and the number of entries kept
    /// for other files only grows. So one sweep drops the nodes of several files, once the memos have doubled in size.
    /// Until then nothing reads the stale entries, and they use no more memory than the entries that are kept.
    fn forget_nodes_of_leaf(&mut self, file: FileId) {
        if !self.checked_leaves.has_files {
            let files = self.files().modules.len();
            self.checked_leaves.files.reset(files);
            self.checked_leaves.has_files = true;
        }
        self.checked_leaves.files.insert(file.idx());
        if self.entries_by_node() < 2 * self.checked_leaves.entries_after_sweep + 1024 {
            return;
        }
        let leaves = std::mem::take(&mut self.checked_leaves.files);
        let is_kept = |file: FileId| !leaves.contains(file.idx());
        self.discriminated.retain(|key, _| is_kept(key.0));
        self.conditional_roots.retain(|key, _| is_kept(key.0));
        self.rechecked_exprs.retain(|key, _| is_kept(key.0));
        self.rechecked_members.retain(|key, _| is_kept(key.0));
        self.late_bound_members.retain(|key, _| is_kept(key.0.file));
        self.thisless_members.retain(|key, _| is_kept(key.file));
        self.flow_type_skips.retain(|key, _| is_kept(key.0));
        self.permanently_early_bound
            .retain(|key| is_kept(key.0.file));
        self.context_checked_here.retain(|key| is_kept(key.0));
        self.prepared.retain(|key| is_kept(key.0));
        self.circular_before_parameter_symbol
            .retain(|key| is_kept(key.0));
        self.checked_leaves = CheckedLeaves {
            files: leaves,
            has_files: false,
            entries_after_sweep: self.entries_by_node(),
        };
    }

    /// Total number of entries in the memos that `forget_nodes_of_leaf` sweeps.
    fn entries_by_node(&self) -> usize {
        self.discriminated.len()
            + self.conditional_roots.len()
            + self.rechecked_exprs.len()
            + self.rechecked_members.len()
            + self.late_bound_members.len()
            + self.thisless_members.len()
            + self.flow_type_skips.len()
            + self.permanently_early_bound.len()
            + self.context_checked_here.len()
            + self.prepared.len()
            + self.circular_before_parameter_symbol.len()
    }

    /// Begins a visit for questions about a file that another task checks.
    pub fn begin_questions(&mut self, file: FileId) {
        self.begin_visit(file);
        self.is_type_checked = true;
    }

    /// Begins a visit of `file` that only calls `infer_ahead`, while another task checks that file.
    pub fn begin_ahead_of(&mut self, file: FileId) {
        self.begin_stack_of_file();
        self.is_ahead = true;
        self.begin_visit(file);
        self.set_precedence(Precedence::Behind);
        self.set_first_in_round(false);
        self.wait_for_evaluations(true);
    }

    fn begin_visit(&mut self, file: FileId) {
        self.references_of_declared_aliases.clear();
        self.member_types_asked.clear();
        self.known_inferences.clear();
        self.iterations_asked.clear();
        self.generators_compared.clear();
        self.has_ordered_member_types = false;
        self.declarations_that_escape = None;
        if let Some(previous) = self.task.file
            && previous != file
            && self.files().module(previous).is_leaf()
        {
            self.forget_nodes_of_leaf(previous);
        }
        if self.task.file != Some(file) {
            self.flow_memo.let_kept_walks_go();
        }
        self.recent_symbol_types.begin_visit();
        self.task
            .begin_file(file, !self.files().module(file).is_leaf());
        // From here on the task counts as a reader of the file's trees.
        self.look_up_trees(file);
        self.literals_passed_over.clear();
        self.accepted_decorators.clear();
        let is_leaf = self.files().module(file).is_leaf();
        let is_private =
            !self.is_ahead && !self.is_asked_in_any_order() && self.files().exposes_nothing(file);
        self.visited_file_without_exports = is_private.then_some(file);
        self.task.own.notes_every_creation = is_private && !is_leaf;
        // `is_created_after_in_file` can't order a bound type and a published one.
        if self.keeps_bodies_private && !is_leaf && !is_private {
            let trees = self.module_trees(file);
            self.task.own.add_private_bodies(file, trees);
        }
        self.provisional.clear();
        self.forget_rejected();
        self.forget_unwound();
        self.side_effect_free.get_mut().clear();
        self.task.work_trap.set(WORK_TRAP_DISARMED);
        self.limits_in_earlier_files += self.limits;
        self.limits = 0;
        // tsgo never resets it. Once a module body gets 2563, each of its checkers stops reporting anything that needs
        // a reference's type in all later files.
        self.flow_analysis_disabled.clear();
        self.outermost_comparison = None;
        self.checked_type_references.0 = None;
        // What tsgo has stored at a limit stays, so a later file doesn't get to that limit again.
        if self.instantiation_limit_hits == 0 {
            self.skipped_instantiations.clear();
        }
        (self.instantiations_up_to_a_limit).retain(|_, &mut (under, ..)| under == 0);
        (self.mapped_constraints_up_to_a_limit).retain(|_, &mut (under, ..)| under == 0);
        // These point into `provisional_shapes`.
        self.members_up_to_a_limit.clear();
        self.relations_cut_short.clear();
        self.variances_cut_short.clear();
        self.generic_mapped_types_cut_short.clear();
        self.deferred_diagnostics.clear();
        self.signatures_resolved_by_walk = 0;
        self.clones_created.clear();
        self.function_types_resolved_by_walk.clear();
        self.node_check_flags.clear();
        self.never_checked.borrow_mut().clear();
        self.aliases_of_properties.0 = FileId(u32::MAX);
        self.find_left_out_ranges(file);
        self.clear_dead_code_ranges();
        self.aliases_looked_up.clear();
        self.alias_targets_reported.clear();
        self.signatures_resolved_with_errors_discarded.clear();
        self.expressions_cached_with_errors_discarded.clear();
        self.starts_of_discarded_errors.clear();
        self.reported.clear();
        self.release_provisional_shapes();
        self.is_type_checked = false;
        self.reads_types_alone = self.expected == Requested::All && self.files().is_compile_build();
        if self.hir(file).ran_out_of_stack {
            self.ran_out_of_stack.set(true);
        }
    }

    /// Runs every check that queries `file`. Diagnostics it causes in other files, or that other files cause in this
    /// one, go to the sink.
    pub fn check_file(&mut self, file: FileId) -> Checked {
        let path = self.files().module(file).file_name();
        current_work::working_on(current_work::Step::Check, path, || self.run_checks(file))
    }

    fn run_checks(&mut self, file: FileId) -> Checked {
        self.begin_stack_of_file();
        self.begin_visit(file);
        if self.expected == Requested::Declaration {
            self.emit_resolver_links = Default::default();
            let declaration = self.get_declaration_diagnostics(file);
            self.is_type_checked = true;
            return self.checked(Vec::new(), declaration);
        }
        let hir = self.hir(file);
        // `GetSyntacticDiagnostics` and `getBindAndCheckDiagnosticsWithChecker` are separate. Only the second depends
        // on whether the file is checked.
        self.report_hir_diagnostics(file, &[DiagnosticKind::Parse, DiagnosticKind::Js]);
        // `ParseResult` and `parseContentMappedFile` add these to the file's parse errors.
        if let Some(mapped) = self.files().module(file).content_mapped {
            let external = mapped.diagnostics.iter();
            let external = external.map(|d| Reported::external(file, d));
            let failure = mapped.transform.error().into_iter();
            let failure = failure.map(|problem| Reported::at_start_of_file(file, problem));
            self.reported.extend(external.chain(failure));
        }
        // `getContentMapperModuleFormatDiagnostic`. It isn't one of the file's parse errors, so grammar errors are
        // still reported.
        if let Some(problem) = self.files().module_format_problem(file) {
            let problem = Reported::at_start_of_file(file, problem);
            self.reported.push(problem);
        }
        self.get_additional_js_syntactic_diagnostics(file);
        // `getBindAndCheckDiagnostics` doesn't report anything for a JSON file.
        let is_json = hir.kind == FileKind::Json;
        let is_checked = match self.expected {
            #[cfg(feature = "baselines")]
            _ if matches!(
                self.files().options.visits,
                crate::resolve::Visits::WithoutCheck(_)
            ) =>
            {
                self.leave_unchecked();
                false
            }
            Requested::All => true,
            // In such a file the types depend on what was checked earlier, and the lint rules don't query in file
            // order.
            Requested::Types => self.bound(file).has_types_that_depend_on_order(),
            Requested::Syntactic | Requested::EarlyErrors | Requested::Declaration => false,
        };
        if !is_checked || is_json || !self.reports_semantic_errors(file) {
            let syntactic = std::mem::take(&mut self.reported);
            let early_errors = self.early_errors_of_unchecked_file(file);
            let mut declaration = Vec::new();
            if self.expected == Requested::All {
                self.emit_resolver_links = Default::default();
                if !self.files().is_earlier_output(file) {
                    // `emitJSFile` comes before `emitDeclarationFile`, also for a file that isn't checked.
                    if self.emits_first() {
                        // Any other unchecked file is only visited first if no file is checked.
                        if !is_json {
                            self.ask_before_check();
                        }
                        self.run_script_transformers(file);
                        self.reported.clear();
                    }
                    declaration = self.get_declaration_diagnostics(file);
                }
            }
            self.is_type_checked = true;
            let mut checked = self.checked(syntactic, declaration);
            checked.syntactic.extend(early_errors);
            return checked;
        }
        self.compute_dead_code_ranges(file);
        let syntactic = std::mem::take(&mut self.reported);
        // `hasParseDiagnostics`: parse errors suppress `grammarErrorOnNode` and similar, and the binder's
        // `checkContextualIdentifier` and `checkPrivateIdentifier`. They don't suppress errors reported through a plain
        // `c.error`.
        let has_parse_diagnostics = hir.has_parse_diagnostics;
        if !has_parse_diagnostics {
            self.report_hir_diagnostics(file, &[DiagnosticKind::Grammar]);
        }
        self.report_hir_diagnostics(file, &[DiagnosticKind::Checker]);
        self.emit_resolver_links = Default::default();
        self.save_deferred_diagnostics = true;
        let logged = self.task.diagnostics.len();
        self.ask_before_check();
        if self.emits_first() {
            self.run_script_transformers(file);
        }
        self.check_required_global_types(Some(file));
        self.check_source_file(file);
        // The file will be rechecked, so skip the remaining passes.
        if self.task.was_discarded() {
            self.reported.clear();
            self.is_type_checked = true;
            return self.checked(syntactic, Vec::new());
        }
        self.check_unmatched_jsdoc_parameters(file);
        self.check_declare_modifiers(file);
        self.check_modules(file);
        self.report_unresolved_identifiers();
        self.check_property_accesses(file);
        self.check_calls(file);
        self.check_grammar(file);
        self.check_duplicates(file);
        self.check_jsx(file);
        self.check_use_before_declaration(file);
        self.resolve_names_for_arguments(file);
        self.check_iteration(file);
        self.check_names_and_exports(file);
        self.check_declarations(file);
        self.check_misc(file);
        self.check_circularities(file);
        self.check_assignments(file);
        self.check_alias_errors(file);
        // Removes the diagnostics reported for specifiers that are never resolved.
        self.check_module_statements(file);
        self.produce_deferred_diagnostics(file);
        self.check_all_instantiation_expressions(file);
        // These replace messages that were already reported, for assignments and for unresolved names.
        self.check_plain_assignments(file);
        self.check_enums_and_names(file);
        self.report_unresolved_identifiers();
        self.check_external_emit_helpers(file);
        self.resolve_names_in_dead_code(file);
        // `checkUnusedIdentifiers` comes last in `checkSourceFile`: every pass above resolves nodes, which marks symbols.
        self.check_unused(file);
        // Removes the diagnostics reported for misplaced decorators.
        self.report_decorators(file);
        self.check_strict_mode_statements(file);
        let dead_code = self.never_check_dead_code(file);
        // `checkWithStatement`, `checkDecorators`, `checkForOfStatement`: removes diagnostics in the nodes they
        // never check, whichever check reported them.
        self.remove_diagnostics_in_unchecked_ranges(file);
        self.report_assigned_names_never_checked(file);
        self.call_deferred_diagnostics(logged);
        self.report_unresolved_identifiers();
        self.check_holes(file);
        self.check_qualifiers(file);
        self.check_conditions(file);
        self.remove_diagnostics_in_dead_code(file, &dead_code);
        self.report_early_errors(file);
        // `GetDeclarationDiagnostics`: no comment directive suppresses these, and plain JavaScript gets them too. A
        // diagnostic located in another file goes to that file's buffer at the next commit.
        let reported = std::mem::take(&mut self.reported).into_iter();
        let (semantic, in_other_files): (Vec<_>, Vec<_>) = reported.partition(|d| d.file == file);
        self.reported = in_other_files;
        self.log_reported_from(0);
        self.is_type_checked = true;
        let declaration = if self.is_declaration_left(file) {
            Vec::new()
        } else {
            self.is_printing_declarations = true;
            let declaration = self.get_declaration_diagnostics(file);
            self.is_printing_declarations = false;
            declaration
        };
        let mut directives = Directives::default();
        let semantic = semantic.into_iter();
        let mut semantic: Vec<Reported> =
            (semantic.filter_map(|d| self.settled(d, &mut directives))).collect();
        let mut expected_errors = self.expected_errors(file);
        self.remove_expected_errors_in_dead_code(
            file,
            &dead_code,
            &mut directives,
            &mut expected_errors,
        );
        // The file's diagnostics have been collected, so diagnostics from queries first evaluated while processing the
        // directives are dropped.
        self.reported.clear();
        let mut checked = self.checked(syntactic, declaration);
        checked.expected_errors = expected_errors;
        if hir.check_directive != Some(false) {
            // `JSDocDiagnostics` skip the filters of `settled`, but a directive still suppresses them.
            if !self.is_plain_js(file) {
                self.report_hir_diagnostics(file, &[DiagnosticKind::JsDoc]);
                for mut d in std::mem::take(&mut self.reported) {
                    self.resolve_span_end(&mut d);
                    d.directive = directives.preceding(file, hir, d.start);
                    semantic.push(d);
                }
            }
            // `GetIncludeProcessorDiagnostics`: skipped under `SkipTypeChecking`. Its directive filter is a separate
            // pass that doesn't mark directives as used.
            checked.include = self.unsuppressed_include_diagnostics(file, &mut directives);
            for d in &mut checked.include {
                self.resolve_span_end(d);
            }
        }
        checked.semantic = Some(semantic);
        checked
    }

    /// `checkUnmatchedJSDocParameters`
    fn check_unmatched_jsdoc_parameters(&mut self, file: FileId) {
        let hir = self.hir(file);
        for &index in self.bound(file).jsdoc_param_errors.iter() {
            let (func, ref diagnostic) = hir.jsdoc_param_errors[index as usize];
            if diagnostic.code == 8029 {
                let node = hir.jsdoc_type(JsDocTypeOwner::Arguments(func));
                if node.is_some() {
                    let ty = self.type_from_node(file, node);
                    if self.is_array(ty) {
                        continue;
                    }
                }
            }
            self.add_diagnostic(Reported::from_hir(file, diagnostic));
        }
    }

    /// What is printed for `file` depends on files that its imports don't lead to. An incremental check has to know.
    #[cold]
    pub(super) fn note_search_of_program(&self, file: FileId) {
        if !self.discard_if_ahead() {
            self.p.files_that_search_program.lock().insert(file);
        }
    }

    /// The check in progress adds an error to `file`, or takes one away. If that's a later file, its own check may not, so an
    /// incremental check has to check the two together.
    pub(super) fn note_effect_on_errors_of(&self, file: FileId) {
        if let Some(current) = self.task.file
            && current != file
            && file.idx() < self.files().modules.len()
            && self.is_checked_no_later_than(current, file)
            && self.reports_semantic_errors(file)
            && !self.discard_if_ahead()
        {
            self.p
                .files_that_share_errors
                .lock()
                .extend([current, file]);
        }
    }

    /// The checker keeps or uses the type of `e`, which was computed from what a loop in progress had so far. Which type that
    /// is depends on where the walk of the loop started, so the first check in program order that gets there decides. If that
    /// isn't the check of `file`, an incremental check has to check the two together.
    #[cold]
    pub(super) fn note_type_of_unfinished_loop(&mut self, file: FileId, e: ExprId) {
        if self.is_behind_return_type(file, e) || self.discard_if_ahead() {
            return;
        }
        let other = self.task.file.filter(|&current| current != file);
        self.task.discard_unless_first(|| other.is_none());
        if let Some(other) = other
            && !self.task.was_discarded()
        {
            self.p.files_that_share_errors.lock().extend([other, file]);
        }
    }

    /// True if `e` is in the body of a function with a return type annotation. Only the check of `file` itself asks for types
    /// there: the others read the annotation. They can ask about the default of a parameter, which is in front of it.
    fn is_behind_return_type(&mut self, file: FileId, e: ExprId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let mut function = self.enclosing_fn_of_expr(file, e);
        while let Some(f) = function {
            if (hir[f].ret.some()).is_some_and(|ret| hir[ret].pos < hir[e].pos)
                && (!hir.is_js() || self.is_in_body_that_declares_nothing(file, f, hir[e].pos))
            {
                return true;
            }
            function = bound.fns[f.idx()].enclosing.some();
        }
        false
    }

    /// True if `pos` is in the block of `func`, in the JavaScript file that's being checked, and no type that can be named outside
    /// the block comes from it.
    fn is_in_body_that_declares_nothing(&mut self, file: FileId, func: FnId, pos: u32) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let FnBody::Block(body) = hir[func].body else {
            return false;
        };
        let (Some(first), Some(last)) = (hir.ids(body).next(), hir.ids(body).next_back()) else {
            return false;
        };
        let body = hir[first].loc.pos..hir[last].loc.end;
        if !body.contains(&pos)
            || !self.keeps_bodies_private
            || self.task.file != Some(file)
            || bound.has_signature_that_names_a_local
            // Control flow analysis enters a constructor or an immediately invoked function from outside.
            || bound.exit_of(func).is_some()
        {
            return false;
        }
        let declarations = (self.declarations_that_escape)
            .get_or_insert_with(|| declarations_that_escape(hir, bound));
        let rest = &declarations[declarations.partition_point(|it| it.0 < body.start)..];
        let (p, task) = (self.p, &self.task);
        (rest.iter().take_while(|it| it.0 < body.end)).all(|&(_, symbol)| {
            // An object type, like that of a function, can have parts that are resolved later.
            symbol.is_some()
                && (p.symbol_types.get(task, &p.files.sym(file, symbol))).is_some_and(|ty| {
                    [TypeId::NUMBER, TypeId::STRING, TypeId::BOOLEAN].contains(&ty)
                })
        })
    }

    /// The first file that asks whether a disputed module has a default decides for the rest. An incremental check has to check
    /// them together.
    pub(super) fn note_disputed_synthetic_default(&self) {
        if let Some(file) = self.task.file
            && !self.discard_if_ahead()
        {
            let mut sharing = self.p.files_that_share_errors.lock();
            sharing.insert(file);
            sharing.extend(self.files().files_disputing_synthetic_defaults());
        }
    }

    /// An error that `is_reported_once` was reported in `file`, whether a directive suppresses it or not. An incremental check has
    /// to know where such errors go.
    pub(super) fn note_reported_once(&self, code: u32, file: FileId) {
        if crate::check::is_reported_once(code)
            && file.idx() < self.files().modules.len()
            && !self.discard_if_ahead()
        {
            self.p.files_reporting_once.lock().insert(file);
        }
    }

    /// True if `file`'s declaration transformer waits until every file is checked.
    fn is_declaration_left(&self, file: FileId) -> bool {
        let files = self.files();
        // In another order than that of the program, a file is checked before what it imports.
        let imports_later_file =
            !files.is_checked_in_program_order() || files.components.imports_later_file(file);
        if !files.options.emits_declarations || !imports_later_file {
            return false;
        }
        let mut left = self.p.declarations_left.lock();
        let is_left = left.contains(&file);
        // Nothing rechecks what the last round checks.
        if !is_left && self.task.is_trusted() {
            left.push(file);
            return true;
        }
        is_left
    }

    /// Call when the declaration transformer has come around a cycle, whose queries are `stack[from..]`. It runs after every
    /// file is checked in tsgo. A later file that's in the cycle enters it elsewhere, so the visit of the current file is
    /// discarded, and the recheck leaves its transformer to the end.
    #[cold]
    pub(super) fn leave_declaration(&self, from: usize) {
        let (files, Some(file)) = (self.files(), self.task.file) else {
            return;
        };
        let component_of = |it: FileId| files.components.of_file.get(it.idx());
        let is_later = |it: FileId| {
            files.rank_of_file(it) > files.rank_of_file(file)
                && component_of(it) == component_of(file)
        };
        let mut cycle = self.stack[from..].iter();
        if self.task.was_discarded() || !cycle.any(|q| q.syntax().is_some_and(is_later)) {
            return;
        }
        let mut left = self.p.declarations_left.lock();
        if !left.contains(&file) {
            left.push(file);
        }
        self.task.discard_until_recheck();
    }

    fn unsuppressed_include_diagnostics(
        &mut self,
        file: FileId,
        directives: &mut Directives,
    ) -> Vec<Reported> {
        let hir = self.hir(file);
        self.include_processor_diagnostics(file);
        let mut include = std::mem::take(&mut self.reported);
        include.retain(|d| directives.preceding(file, hir, d.start) == NO_DIRECTIVE);
        include
    }

    /// `GetIncludeProcessorDiagnostics` alone: what `check_file` reports about the files that `file` brings into the
    /// program. It computes no type.
    pub fn check_included_files(&mut self, file: FileId) -> Checked {
        self.begin_visit(file);
        let mut include = Vec::new();
        if self.hir(file).kind != FileKind::Json && self.reports_semantic_errors(file) {
            include = self.unsuppressed_include_diagnostics(file, &mut Directives::default());
        }
        self.is_type_checked = true;
        self.checked(include, Vec::new())
    }

    /// `GetDeclarationDiagnostics`. It also runs for files that aren't type-checked. `self.reported` must be empty on
    /// entry.
    fn get_declaration_diagnostics(&mut self, file: FileId) -> Vec<Reported> {
        let options = &self.files().options;
        if options.emits_declarations && options.writes_declaration_files {
            self.declaration_file = self.emit_declaration_file(file);
        } else if options.emits_declarations {
            self.check_declaration_emit(file);
        }
        let mut reported = std::mem::take(&mut self.reported);
        for d in &mut reported {
            d.class = DiagnosticClass::DeclarationFile;
        }
        reported
    }

    fn checked(&mut self, mut syntactic: Vec<Reported>, mut declaration: Vec<Reported>) -> Checked {
        for d in syntactic.iter_mut().chain(&mut declaration) {
            self.resolve_span_end(d);
        }
        let never_checked = self.never_checked.take();
        if self.files.is_compile_build() {
            self.never_checked_in_last_file.clone_from(&never_checked);
        }
        Checked {
            syntactic,
            semantic: None,
            declaration,
            include: Vec::new(),
            expected_errors: Vec::new(),
            never_checked,
            unused_private_members: std::mem::take(&mut self.unused_private_members),
            unused_imports: std::mem::take(&mut self.unused_imports),
            declaration_file: self.declaration_file.take(),
        }
    }

    /// Fills in the fields of `d`, a diagnostic of `getBindAndCheckDiagnostics`, that need its file's HIR: its end, and
    /// the comment directive that suppresses it. Returns `None` if its file doesn't report it. Runs on the task's
    /// thread, before `d` leaves it.
    pub(super) fn settled(&self, mut d: Reported, directives: &mut Directives) -> Option<Reported> {
        if d.file == NOWHERE.0 {
            return Some(d);
        }
        let hir = self.hir(d.file);
        // What a string holds is the run's. The tree may be gone before the build sorts what it reports.
        if hir.is_in_known_evaluation(d.start) || hir.is_in_copied_factory(d.start) {
            return None;
        }
        let is_unconditional = self.is_unconditional_error(&d);
        // `SkipTypeChecking`
        if hir.check_directive == Some(false) && !is_unconditional {
            return None;
        }
        // `bindNamespaceExportDeclaration` reports 1184 whether or not the file parses.
        if hir.has_parse_diagnostics
            && is_grammar_error(d.code)
            && !(d.code == 1184 && is_before_namespace_export(hir, d.start))
        {
            return None;
        }
        if !self.is_plain_js(d.file) {
            d.directive = directives.preceding(d.file, hir, d.start);
        } else if !is_unconditional && errors_js::PLAIN_JS_ERRORS.binary_search(&d.code).is_err() {
            return None;
        }
        if hir.kind == FileKind::Declaration {
            d.class = DiagnosticClass::DeclarationFile;
        }
        self.resolve_span_end(&mut d);
        d.start = super::spans::start_of_error_range(hir, d.start, d.end);
        Some(d)
    }

    /// Reports the HIR diagnostics of `file` whose kind is in `kinds`.
    pub(super) fn report_hir_diagnostics(&mut self, file: FileId, kinds: &[DiagnosticKind]) {
        let diagnostics = self.hir(file).diagnostics.iter();
        let diagnostics = diagnostics.filter(|d| kinds.contains(&d.kind));
        self.reported
            .extend(diagnostics.map(|d| Reported::from_hir(file, d)));
    }

    // ───────────────────────────── modules ─────────────────────────────

    /// `CreateModuleNotFoundChain`: the hint for `spec`, which resolves into `package`, which has no type declarations.
    /// `alternate` is `AlternateResult`.
    fn module_not_found_hint(
        &self,
        spec: &[u8],
        package: &[u8],
        alternate: Option<&[u8]>,
    ) -> super::explain::Line {
        let mangled = crate::resolve::mangle_scoped(package);
        if let Some(types) = alternate {
            let package = if strings::contains(types, b"/node_modules/@types/") {
                cat!(b"@types/", mangled)
            } else {
                package.to_vec()
            };
            return super::explain::Line {
                code: 6278,
                args: held(vec![
                    crate::resolve::displayed_path(types).into_owned(),
                    package,
                ]),
                level: 1,
            };
        }
        // `typesPackageExists`, `packageBundlesTypes`
        let (types_package, atoms) = (cat!(b"@types/", mangled), self.atoms());
        let modules = self.files().modules.iter();
        let (mut has_types_package, mut has_declarations) = (false, false);
        for &(name, is_declaration_file) in modules.flat_map(|it| it.resolved_packages.iter()) {
            let name = atoms.bytes(name);
            has_types_package |= name == &types_package[..];
            has_declarations |= is_declaration_file && name == package;
        }
        let (code, args) = if has_types_package {
            (7040, vec![package.to_vec(), mangled])
        } else if has_declarations {
            (7058, vec![package.to_vec(), spec.to_vec()])
        } else {
            (7035, vec![spec.to_vec(), mangled])
        };
        super::explain::Line {
            code,
            args: held(args),
            level: 1,
        }
    }

    /// The callers of `resolveExternalModule` other than import and export declarations. Also reports 2322 and 2880 for
    /// the options of `import()`.
    fn check_modules(&mut self, file: FileId) {
        let hir = self.hir(file);
        let is_ambient = hir.kind == FileKind::Declaration;
        // `getTypeFromImportTypeNode`. `resolve_import_type` does it for a type that's only resolved on request.
        let unchecked = self.unchecked_jsdoc_types(file);
        for &specifier_use in &hir.specifier_uses {
            if specifier_use.kind == SpecifierKind::ImportType
                && !unchecked.contain(specifier_use.pos)
            {
                let site = SpecifierSite {
                    is_ambient,
                    ..Default::default()
                };
                self.resolve_external_module(file, specifier_use, site);
            }
        }
        let index = self.exprs_by_kind(file);
        // `checkDynamicImportExtensionRewriting`: a specifier that's computed when the program runs can't be rewritten
        // if which mapper reads a file depends on an `include`.
        let options = &self.files().options;
        let reports_computed_specifiers = options.rewrite_relative_import_extensions
            && !options.disable_dynamic_import_extension_rewriting
            && crate::content_mapper::has_filtered_extension_rewrite(
                &options.content_mapper_extension_rewrites,
            );
        let is_computed = |specifier: ExprId| {
            !matches!(hir[specifier].kind, ExprKind::Missing)
                && !is_string_literal_like(hir, specifier)
        };
        // `checkImportCallExpression`
        for &e in index.of(ExprTag::ImportCall) {
            let ExprKind::ImportCall { args, phase } = hir[e].kind else {
                continue;
            };
            if self.bound(file).is_unchecked(e.idx()) || self.is_never_checked(hir[e].pos) {
                continue;
            }
            let argument = hir.id_at(args, 0);
            if reports_computed_specifiers && is_computed(argument) {
                let start = self.start_inside_parentheses(file, e);
                self.error_at(
                    (file, start, self.end_inside_parentheses(file, e)),
                    18133,
                    &[],
                );
            }
            if let Some(options) = hir.ids(args).nth(1) {
                self.check_import_call_options(file, options);
            }
            // `resolveExternalModuleNameWorker`
            if phase != ImportPhase::Source && is_string_literal_like(hir, argument) {
                let specifier_use = SpecifierUse {
                    spec: crate::bind::string_literal_text(hir, argument),
                    pos: hir[argument].pos,
                    kind: SpecifierKind::ImportCall,
                    mode: ResolutionMode::None,
                };
                let site = SpecifierSite {
                    usage: SpecifierUsage::Emittable,
                    is_ambient,
                    import_call_options: hir.ids(args).nth(1),
                };
                self.resolve_external_module(file, specifier_use, site);
            }
        }
        // `checkCallExpression`: the same for `require(path)` in JavaScript.
        if hir.is_js() && reports_computed_specifiers {
            for &call in index.of(ExprTag::Call) {
                let is_computed = crate::bind::require_argument(hir, call).is_some_and(is_computed);
                if is_computed
                    && !self.bound(file).is_unchecked(call.idx())
                    && !self.is_never_checked(hir[call].pos)
                {
                    let start = self.start_inside_parentheses(file, call);
                    let end = self.end_inside_parentheses(file, call);
                    self.error_at((file, start, end), 18133, &[]);
                }
            }
        }
        // `checkAliasSymbol` for the names that `const a = require("m")` declares, and
        // `resolveExternalModuleTypeByLiteral` for every other `require("m")`. JavaScript only. Both report at the
        // string.
        if hir.is_js() {
            let bound = self.bound(file);
            let is_identifier = |pat: PatId| matches!(hir[pat].kind, PatKind::Ident(_));
            for &call in index.of(ExprTag::Call) {
                let Some((argument, spec)) = crate::bind::require_call_argument(hir, call) else {
                    continue;
                };
                // The loader only resolves the specifiers that the binder collected.
                if !bound.specifiers.contains(&spec) {
                    continue;
                }
                // `bindVariableDeclarationOrBindingElement`: the name, or each identifier directly in the binding
                // pattern, is an alias, whatever `require` resolves to.
                let declares_alias = match bound.parent_of_expr(call) {
                    Parent::None => continue,
                    Parent::VarInit(decl)
                        if self.external_module_require_argument(file, decl).is_some() =>
                    {
                        match hir[hir[decl].pat].kind {
                            PatKind::Ident(_) => true,
                            PatKind::Object(props) => {
                                props.iter().any(|p| is_identifier(hir[p].value))
                            }
                            PatKind::Array(elems) => {
                                elems.iter().any(|x| is_identifier(hir[x].pat))
                            }
                            PatKind::Missing => false,
                        }
                    }
                    _ => false,
                };
                if !declares_alias && !self.is_commonjs_require(file, call) {
                    continue;
                }
                self.resolve_required_module(file, argument, spec);
            }
        }
    }

    /// `resolveExternalModuleName` for `argument`, the argument of `require(spec)`. Returns true if the module is
    /// found.
    pub(super) fn resolve_required_module(
        &mut self,
        file: FileId,
        argument: ExprId,
        spec: Atom,
    ) -> bool {
        let specifier_use = SpecifierUse {
            spec,
            pos: self.hir(file)[argument].pos,
            kind: SpecifierKind::RequireCall,
            mode: self.require_resolution_mode(file, spec),
        };
        self.resolve_external_module(file, specifier_use, SpecifierSite::default())
    }

    /// Same as `resolve_required_module`, for the module that initializes the variable declaration or binding element
    /// named `name` (`getTargetOfImportEqualsDeclaration`, `getExternalModuleMember`).
    pub(super) fn resolve_module_required_by(&mut self, file: FileId, name: PatId) -> bool {
        let PatParent::Var(decl) = root_declaration(self.bound(file), name) else {
            return false;
        };
        let Some((argument, spec)) = self.external_module_require_argument(file, decl) else {
            return false;
        };
        // The loader only resolves the specifiers that the binder collected.
        self.bound(file).specifiers.contains(&spec)
            && self.resolve_required_module(file, argument, spec)
    }

    /// The part of `checkImportCallExpression` that handles `options`, the second argument.
    fn check_import_call_options(&mut self, file: FileId, options: ExprId) {
        let hir = self.hir(file);
        let operand_type = self.type_of_expr(file, options);
        let options_type = match hir[options].kind {
            ExprKind::Spread(_) => self.type_of_spread_expression(file, options, operand_type),
            _ => operand_type,
        };
        // `getGlobalImportCallOptionsTypeChecked`
        let name = self.atoms().intern(b"ImportCallOptions");
        if let Some(sym) = self.get_global_type(name, 0) {
            let expected = self.declared_type(sym);
            let expected = self.optional(expected);
            let error_node = self.span_of_parenthesized_expr(file, options);
            self.check_type_assignable_to(options_type, expected, Some(error_node), None);
        }
        if let ExprKind::Object(props) = hir[options].kind
            && !is_parenthesized(hir, options)
            && let Some(prop) = props.iter().map(|p| hir[p]).find(|prop| {
                prop.kind == PropKind::Init
                    && matches!(prop.key, PropKey::Name(name) if self.atoms().bytes(name) == b"assert")
                    // `IsIdentifier(prop.Name())`: `"assert"` and `["assert"]` have the same key.
                    && !matches!(hir.text.get(prop.pos as usize), None | Some(b'"' | b'\'' | b'['))
            })
        {
            self.error_at((file, prop.pos, 0), 2880, &[]);
        }
    }

    /// The errors `getTargetOfAliasDeclaration` reports for `decl`, the declaration in `file` of the alias `sym`, if
    /// its module resolves: `getTargetOfModuleDefault`, `getExternalModuleMember`.
    pub(super) fn check_target_of_alias_declaration(&mut self, file: FileId, sym: Sym, decl: Decl) {
        let files = self.files();
        if files.declaration_of_alias_symbol(sym) != Some((file, decl)) {
            return;
        }
        let Some(member) = self.module_member_of_alias_declaration(file, decl) else {
            return;
        };
        let ModuleMember {
            module,
            name,
            start,
            usage,
            ..
        } = member;
        // This applies in a binding pattern too: `symbolFromModule == nil && nameText == InternalSymbolNameDefault`.
        if name == known::default {
            if self.module_has_default(usage, module) {
                return;
            }
            match decl {
                Decl::ImportDefault(i) => self.report_non_default_export(file, i, module),
                _ => {
                    let target = files.module_value(module);
                    self.error_no_module_member_symbol(module, target, member.node, name, start)
                }
            }
        } else if !matches!(decl, Decl::Require(_))
            && files.is_only_importable_as_default(usage, module)
        {
            let at = self.span_of_token(file, start);
            let module_kind = self.module_options(file).module;
            self.error_at(at, 1544, &[Arg::Bytes(module_kind.name())]);
        } else if files.alias_links(sym).immediate_target.is_none()
            && self.symbol_from_variable(sym).is_none()
        {
            let target = files.module_value(module);
            self.error_no_module_member_symbol(module, target, member.node, name, start);
        }
    }

    /// What `getTargetOfModuleDefault` or `getExternalModuleMember` looks up for `decl`, an alias declaration of
    /// `file`, if its module resolves.
    fn module_member_of_alias_declaration(&self, file: FileId, decl: Decl) -> Option<ModuleMember> {
        let (hir, bound, files) = (self.hir(file), self.bound(file), self.files());
        let member = match decl {
            Decl::ImportDefault(i) => {
                let mode = files.mode_of_import(file, hir[i].mode);
                Some((hir[i].spec, mode, known::default))
            }
            _ => files.external_module_member_of(file, decl),
        };
        let (_, mode, name) = member.filter(|it| it.2.is_some())?;
        let module = files.module_of_alias_declaration(file, decl)?;
        // `node.PropertyNameOrName()`, and the specifier's `getEmitSyntaxForModuleSpecifierExpression`.
        let (start, usage) = match decl {
            Decl::ImportSpec(s) => (hir[s].imported_pos, files.emit_syntax_of_import(file)),
            Decl::ExportSpec(s) => (hir[s].local_pos, files.emit_syntax_of_import(file)),
            Decl::Require(pat) => match bound.pat_parent[pat.idx()] {
                PatParent::Prop(_, p) => (hir[p].key_pos, ResolutionMode::Require),
                PatParent::Elem(..) => (hir[pat].pos, ResolutionMode::Require),
                _ => return None,
            },
            _ => (0, files.emit_syntax_of_import(file)),
        };
        Some(ModuleMember {
            module,
            name,
            start,
            usage: (file, usage),
            // `TryGetModuleSpecifierFromDeclaration(node)`: nil for a binding element.
            node: (file, (!matches!(decl, Decl::Require(_))).then_some(mode)),
        })
    }

    /// What `getExternalModuleMember` looks up for `alias`, which the tables have no target for, if it calls
    /// `errorNoModuleMemberSymbol` and `resolve_exports_for_missing_member` hasn't run for `alias` yet. With the file
    /// of the declaration.
    pub(super) fn missing_module_member_of(&self, alias: Sym) -> Option<(FileId, ModuleMember)> {
        let files = self.files();
        let (file, decl) = files.declaration_of_alias_symbol(alias)?;
        // A leaf's HIR is freed after its task.
        if files.options.no_check
            || matches!(decl, Decl::ImportDefault(_))
            || self.task.file != Some(file) && files.module(file).is_leaf()
            || self.aliases_without_module_member.contains(&alias)
        {
            return None;
        }
        let member = self.module_member_of_alias_declaration(file, decl)?;
        let is_binding_element = matches!(decl, Decl::Require(_));
        // `getTargetOfModuleDefault` looks up a `default` that isn't in a binding pattern, and a module that has only
        // a default gets 1544.
        let is_looked_up = is_binding_element
            || member.name != known::default
                && !files.is_only_importable_as_default(member.usage, member.module);
        is_looked_up.then_some((file, member))
    }

    /// `errorNoModuleMemberSymbol` for `alias`, where `getExternalModuleMember` finds nothing for `member`: the
    /// aliases that it resolves, which is when `resolveAlias(alias)` runs first. `check_target_of_alias_declaration`
    /// reports the error.
    pub(super) fn resolve_exports_for_missing_member(
        &mut self,
        alias: Sym,
        file: FileId,
        member: ModuleMember,
    ) {
        self.aliases_without_module_member.insert(alias);
        let target = self.files().module_value(member.module);
        let (module, name, start) = (member.module, member.name, member.start);
        let _ = self.missing_module_member_error(file, module, target, name, start);
    }

    /// `reportNonDefaultExport`
    fn report_non_default_export(&mut self, file: FileId, import: ImportId, module: Sym) {
        let import = &self.hir(file)[import];
        if self.files().export(module, import.default).is_some() {
            let end = import.clause_end;
            let args = [Arg::Sym(module), Arg::Atom(import.default)];
            self.error_at((file, import.clause_start, end), 2613, &args);
            return;
        }
        let export_star = self.export_star_of_module_with_default(module);
        let related = export_star.map(|at| self.new_diagnostic(at, 1195, &[]));
        let end = self.end_of_identifier_at(file, import.default, import.default_pos);
        self.error_at((file, import.default_pos, end), 1192, &[Arg::Sym(module)])
            .related_information
            .extend(related);
    }

    /// `errorNoModuleMemberSymbol`: `name`, at `start` in `from`, is imported from `module`, which has no such export.
    /// `target` is the value `module` exports with `export =`, or else `module`. `specifier_mode` is
    /// `GetModeForUsageLocation` of `node`'s module specifier.
    fn error_no_module_member_symbol(
        &mut self,
        module: Sym,
        target: Sym,
        (from, specifier_mode): (FileId, Option<ResolutionMode>),
        name: Atom,
        start: u32,
    ) {
        if self.files().options.no_check {
            return;
        }
        let (code, other) = self.missing_module_member_error(from, module, target, name, start);
        self.enclosing_module_specifier = specifier_mode.map(|mode| EnclosingModuleSpecifier {
            mode,
            attributes: None,
        });
        let containing_location = Some(Enclosing::at_scope(from, ScopeId(0)));
        let module_name = fully_qualified_name(self, module, containing_location);
        self.enclosing_module_specifier = None;
        // `DeclarationNameToString`: a string literal name keeps its quotes.
        let name_text = match self.hir(from).text.get(start as usize) {
            Some(b'"' | b'\'') => word_at(self, from, start),
            _ => self.atom_text(name),
        };
        let (module_name, name_text) = (Arg::Bytes(&module_name), Arg::Bytes(&name_text));
        let mut related = Vec::new();
        match (code, other) {
            (2724, Some(suggestion)) => {
                if let Some(declaration_span) = self.span_of_value_declaration(suggestion) {
                    related.push(self.new_diagnostic(
                        declaration_span,
                        2728,
                        &[Arg::Sym(suggestion)],
                    ));
                }
            }
            // `reportNonExportedMember`
            (2459 | 2460, _) => {
                let local = self.files().local_of_module(module, name);
                let declarations = local.map(|local| self.files().decls_of(local));
                for (i, &(of, decl)) in declarations.iter().flat_map(|it| it.iter()).enumerate() {
                    if let Some(declaration_span) = self.error_span_of_declaration(of, decl) {
                        related.push(match i {
                            0 => self.new_diagnostic(declaration_span, 2728, &[name_text]),
                            _ => self.new_diagnostic(declaration_span, 6204, &[]),
                        });
                    }
                }
            }
            _ => {}
        }
        let args: &[Arg<'_>] = match code {
            2460 | 2724 => &[
                module_name,
                name_text,
                other.map_or(Arg::Bytes(b""), Arg::Sym),
            ],
            2595 | 2597 => &[name_text],
            2616 => &[name_text, name_text, module_name],
            _ => &[module_name, name_text],
        };
        let at = self.span_of_token(from, start);
        let subject = self.member_container(module);
        let reported = self.error_at(at, code, args);
        reported.related_information = related;
        reported.subject = subject;
    }

    /// `reportNonDefaultExport`: the first `export *` of `module` that targets a module with a default export, which
    /// `export *` doesn't re-export.
    fn export_star_of_module_with_default(&self, module: Sym) -> Option<(FileId, u32, u32)> {
        let files = self.files();
        for part in files.parts(module) {
            let hir = self.hir(part.file);
            for &decl in files.symbol(part).decls {
                let body = match decl {
                    Decl::File => hir.body,
                    Decl::Module(m) => hir[m].body,
                    _ => continue,
                };
                for s in hir.ids(body) {
                    if let StmtKind::ExportStar { alias, .. } = hir[s].kind
                        && alias.is_none()
                        && let Some(target) = files.module_of_export(part.file, s)
                        && files.export(target, known::default).is_some()
                    {
                        return Some((part.file, hir[s].start, self.end_of_stmt(part.file, s)));
                    }
                }
            }
        }
        None
    }

    /// `getTargetOfModuleDefault`: true if `module` has a default export, which is its export `"module.exports"`, its
    /// own default or a synthetic one. `usage` is the importing file, and the syntax the specifier is emitted as
    /// (`getEmitSyntaxForModuleSpecifierExpression`), regardless of the resolution mode it specifies.
    fn module_has_default(&mut self, usage: (FileId, ResolutionMode), module: Sym) -> bool {
        let files = self.files();
        if files.is_commonjs_import_of_esm_file(usage, module)
            && let Some(module_exports) = files.module_exports_name()
            && self.has_export_by_name(module, module_exports)
        {
            return true;
        }
        files.is_only_importable_as_default(usage, module)
            || self.can_have_synthetic_default(usage, module)
            || self.has_export_by_name(module, known::default)
    }

    /// `resolveExportByName(module, name, ..) != nil`. For a module with `export =`, it looks for a property of the
    /// exported value.
    fn has_export_by_name(&mut self, module: Sym, name: Atom) -> bool {
        let files = self.files();
        match files.export(module, known::export_equals) {
            Some(_) => self.resolve_export_by_name(module, name).is_some(),
            None => files.export(module, name).is_some(),
        }
    }

    /// `errorNoModuleMemberSymbol`, `reportNonExportedMember`, `reportInvalidImportEqualsExportMember`. Takes the same
    /// arguments as `error_no_module_member_symbol`. 2724 comes with the suggested name, 2460 with the name it's
    /// exported as.
    fn missing_module_member_error(
        &mut self,
        from: FileId,
        module: Sym,
        target: Sym,
        name: Atom,
        start: u32,
    ) -> (u32, Option<Sym>) {
        let files = self.files();
        let text = self.atoms().bytes(name);
        // `getSuggestedSymbolForNonexistentModule`: only for an identifier, not a string literal, and only among module
        // members (`SymbolFlagsModuleMember`).
        let is_identifier = !matches!(self.hir(from).text.get(start as usize), Some(b'"' | b'\''));
        let module_member = SymFlags::VARIABLE
            | SymFlags::FUNCTION
            | SymFlags::CLASS
            | SymFlags::INTERFACE
            | SymFlags::ENUM
            | SymFlags::MODULE
            | SymFlags::TYPE_ALIAS
            | SymFlags::ALIAS;
        let exports = if files.flags(target).intersects(SymFlags::MODULE) {
            files.exports_of_module(target).to_vec()
        } else {
            files.exports(target)
        };
        if is_identifier
            && exports.iter().any(|&(other, s)| {
                files.flags(s).intersects(module_member)
                    && is_close(text, self.atoms().bytes(other))
            })
        {
            let candidates = exports
                .iter()
                .filter(|&&(_, s)| files.flags(s).intersects(module_member))
                .map(|&(other, s)| (self.atoms().bytes(other), SpellingSuggestion::Symbol(s)));
            return match get_spelling_suggestion_for_name(files, text, candidates) {
                Some(SpellingSuggestion::Symbol(suggestion)) => (2724, Some(suggestion)),
                _ => (2724, None),
            };
        }
        if files.export(module, known::default).is_some() {
            return (2614, None);
        }
        let Some(local) = files.local_of_module(module, name) else {
            return (2305, None);
        };
        // `getSymbolIfSameReference`
        let is_local = |c: &mut Self, exported: Sym| {
            c.merged_resolved_symbol(exported) == c.merged_resolved_symbol(local)
        };
        let Some(equals) = files.export(module, known::export_equals) else {
            let own = files.exports(module);
            let mut own = own.iter();
            return match own.find(|&&(_, exported)| is_local(self, exported)) {
                Some(&(_, exported)) => (2460, Some(exported)),
                None => (2459, None),
            };
        };
        let code = if !is_local(self, equals) {
            2305
        } else if self.module_options(from).module >= crate::resolve::ModuleKind::Es2015 {
            2595
        } else if self.hir(from).is_js() {
            2597
        } else {
            2616
        };
        (code, None)
    }

    /// `getMergedSymbol(resolveSymbol(getMergedSymbol(symbol)))`, which `getSymbolIfSameReference`
    /// compares.
    pub(super) fn merged_resolved_symbol(&mut self, symbol: Sym) -> AliasTarget {
        let files = self.files();
        match self.resolve_symbol(files.canonical(symbol)) {
            AliasTarget::Symbol(target) => AliasTarget::Symbol(files.canonical(target)),
            target => target,
        }
    }

    /// `errorOnImplicitAnyModule` with `isError`: reports 7016 at `at` for `spec`, which is one of `file`'s
    /// `untyped_imports` in `mode`.
    pub(super) fn error_on_implicit_any_module(
        &mut self,
        file: FileId,
        spec: Atom,
        mode: ResolutionMode,
        at: (FileId, u32, u32),
    ) {
        let module = self.files().module(file);
        let mut untyped = module.untyped_imports.iter();
        let Some(index) = untyped.position(|&u| u == (spec, mode)) else {
            return;
        };
        let (path, package) = module.untyped_import_files[index];
        let atoms = self.atoms();
        let text = atoms.bytes(spec);
        let error_info = package
            .filter(|_| !crate::resolve::is_relative(text))
            .map(|package| {
                let mut alternates = module.untyped_import_alternates.iter();
                let alternate = alternates.find(|a| (a.0, a.1) == (spec, mode));
                let alternate = alternate.map(|a| atoms.bytes(a.2));
                self.note_search_of_program(at.0);
                let hint = self.module_not_found_hint(text, atoms.bytes(package), alternate);
                Reported::new(at, hint.code, hint.args)
            });
        let args = [Arg::Atom(spec), Arg::Path(atoms.bytes(path))];
        let mut diagnostic = self.new_diagnostic_chain(error_info, at, 7016, &args);
        diagnostic.subject = DiagnosticSubject::ModuleSpecifier(spec);
        self.add_diagnostic(diagnostic);
    }

    /// `getModeForUsageLocation` for the argument of `require(spec)`: CommonJS. If the loader didn't resolve `spec` as
    /// CommonJS, falls back to the first mode it did resolve it in, in the order of `Files::module_of_specifier`.
    fn require_resolution_mode(&self, file: FileId, spec: Atom) -> ResolutionMode {
        let module = self.files().module(file);
        [
            ResolutionMode::Require,
            module.default_mode,
            ResolutionMode::Import,
            ResolutionMode::None,
        ]
        .into_iter()
        .find(|&mode| {
            module.imports.contains_key(&(spec, mode))
                || module.untyped_imports.contains(&(spec, mode))
        })
        .unwrap_or(ResolutionMode::Require)
    }

    /// `getExternalModuleRequireArgument`: the argument of `require("m")` and its text, if
    /// `IsVariableDeclarationInitializedToRequire` is true for `decl`: JavaScript, no `export`, no type annotation, and
    /// the initializer is the call itself.
    pub(super) fn external_module_require_argument(
        &self,
        file: FileId,
        decl: VarDeclId,
    ) -> Option<(ExprId, Atom)> {
        let hir = self.hir(file);
        self.bound(file).required_by(hir, hir[decl].pat)?;
        crate::bind::require_call_argument(hir, hir[decl].init)
    }

    // ───────────────────────────── uninitialized variables ─────────────────────────────

    /// `symbol.ValueDeclaration` of the symbol the identifier `e` resolves to, if that's a `var`, `let` or `const` of
    /// this file. Returns the binding name and the declaration that contains it.
    pub(super) fn value_declaration_of_variable(
        &self,
        file: FileId,
        e: ExprId,
    ) -> Option<(PatId, VarDeclId)> {
        let bound = self.bound(file);
        let s = bound.symbols.get(bound.symbol_of_expr(e).idx())?;
        // `isParameter`, `isAlias`
        if !s.flags.intersects(SymFlags::VARIABLE)
            || s.flags.intersects(SymFlags::PARAMETER | SymFlags::ALIAS)
        {
            return None;
        }
        let sym = self.files().sym(file, bound.symbol_of_expr(e));
        let Some((of, Decl::Var(pat))) = self.files().value_declaration(sym) else {
            return None;
        };
        // In an augmentation or another file it's ambient or an outer variable, so it's initialized either way.
        if of != file || self.value_of_other_declaration(file, e).is_some() {
            return None;
        }
        match root_declaration(bound, pat) {
            PatParent::Var(d) => Some((pat, d)),
            _ => None,
        }
    }

    /// True if `stmt` declares the variable of a `for`-`in` or a `for`-`of`.
    pub(super) fn declares_loop_variable(&self, file: FileId, stmt: StmtId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        matches!(bound.parent_of_stmt(stmt), Parent::Stmt(owner)
            if matches!(hir[owner].kind, StmtKind::ForIn { left, .. } | StmtKind::ForOf { left, .. } if left == stmt))
    }

    /// `checkIdentifier`: true if the variable that the identifier `e` reads, whose type is `declared`, is assumed to
    /// be initialized at the start of its control flow container (`assumeInitialized`).
    pub(super) fn assumes_initialized(&self, file: FileId, e: ExprId, declared: TypeId) -> bool {
        let is_automatic = self.is_automatic_type(declared);
        if !is_automatic
            && (!self.reports_null_checks(file)
                || declared == TypeId::UNKNOWN
                || declared == TypeId::VOID
                || self.is_any(declared))
        {
            return true;
        }
        let (hir, bound) = (self.hir(file), self.bound(file));
        let parent = bound.parent_of_expr(e);
        if hir.kind == FileKind::Declaration || matches!(parent, Parent::None) {
            return true;
        }
        let Some((pat, d)) = self.value_declaration_of_variable(file, e) else {
            return true;
        };
        let (decl, stmt) = (&hir[d], bound.var_stmt[d.idx()]);
        // The variable of a `catch` clause is initialized with the thrown value.
        if decl.flags.intersects(Flags::AMBIENT | Flags::DEFINITE)
            || stmt.is_none()
            || !matches!(hir[stmt].kind, StmtKind::Var(_))
        {
            return true;
        }
        // `x!`, but not `(x)!`: only the immediate syntactic parent counts.
        if let Parent::Expr(x) = parent
            && matches!(hir[x].kind, ExprKind::NonNull(_))
            && !is_parenthesized(hir, e)
        {
            return true;
        }
        let is_in_type_query_or_ambient = || {
            !is_automatic
                && (bound.is_in_type_query(e) || hir.is_in_ambient_or_type_node(hir.node(e)))
        };
        // `isSameScopedBindingElement`. FOR SPEED: nodes in the pattern are numbered before the initializer.
        if decl.pat != pat && e.0 < decl.init.0 {
            let binding_element = hir.find_ancestor_kind(hir.node(e), Kind::BindingElement);
            if binding_element.is_some() && hir.get_root_declaration(binding_element) == hir.node(d)
            {
                return true;
            }
        }
        // `isOuterVariable`, which uses the flow container before it's moved out of function expressions.
        let declared_in = bound.parent_of_stmt(stmt);
        if self.get_control_flow_container(file, parent)
            == self.get_control_flow_container(file, declared_in)
        {
            return is_in_type_query_or_ambient();
        }
        // It's an outer variable, so what's been assigned by the time this code runs is unknown, unless it's never
        // assigned.
        !self.is_never_initialized(file, e) || is_in_type_query_or_ambient()
    }

    /// `isNeverInitialized` of `checkIdentifier`, for the identifier `e`.
    fn is_never_initialized(&self, file: FileId, e: ExprId) -> bool {
        self.is_declared_without_initializer(file, e)
            && !self.is_symbol_assigned_definitely(file, self.bound(file).symbol_of_expr(e))
    }

    /// The part of `isNeverInitialized` that comes before `isSymbolAssignedDefinitely`.
    fn is_declared_without_initializer(&self, file: FileId, e: ExprId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let Some((pat, d)) = self.value_declaration_of_variable(file, e) else {
            return false;
        };
        let (decl, stmt) = (&hir[d], bound.var_stmt[d.idx()]);
        decl.pat == pat
            && stmt.is_some()
            && matches!(hir[stmt].kind, StmtKind::Var(_))
            && !self.declares_loop_variable(file, stmt)
            && decl.init.is_none()
            && !decl.flags.contains(Flags::DEFINITE)
            && self.is_mutable_local_variable_declaration(file, d)
    }

    /// `isMutableLocalVariableDeclaration`
    pub(super) fn is_mutable_local_variable_declaration(&self, file: FileId, d: VarDeclId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let stmt = bound.var_stmt[d.idx()];
        hir[d].kind == VarKind::Let
            && !hir[d].flags.contains(Flags::EXPORT)
            // `IsGlobalSourceFile`
            && !(stmt.is_some()
                && matches!(hir[stmt].kind, StmtKind::Var(_))
                && matches!(bound.parent_of_stmt(stmt), Parent::File)
                && !self.files().module(file).is_module())
    }

    /// `checkPropertyInitialization`. Reports 2564: a property that requires a value has no initializer and isn't
    /// definitely assigned in the constructor.
    pub(super) fn check_property_initialization(&mut self, file: FileId, c: ClassId) {
        let hir = self.hir(file);
        let class = &hir[c];
        if !self.reports_null_checks(file)
            || !self.module_options(file).strict_property_initialization
            || hir.kind == FileKind::Declaration
            || class.flags.contains(Flags::AMBIENT)
        {
            return;
        }
        let constructor = class
            .members
            .iter()
            .find(|&m| {
                hir[m].kind == MemberKind::Constructor
                    && !matches!(hir[hir[m].func].body, FnBody::None)
            })
            .map(|m| hir[m].func);
        for m in class.members.iter() {
            let member = &hir[m];
            if member.kind != MemberKind::Property
                || member.init.is_some()
                || member.flags.intersects(
                    Flags::STATIC
                        | Flags::ABSTRACT
                        | Flags::AMBIENT
                        | Flags::DEFINITE
                        | Flags::LITERAL_NAME,
                )
            {
                continue;
            }
            // The symbol's name, and `getTypeOfSymbol` of the declaration: the declared type, with `this`
            // uninstantiated.
            let (name, ty) = match self.declared_member_name(file, member.key) {
                Some(name) => {
                    let sym = self.class_sym(file, c);
                    let instance = self.declared_type(sym);
                    let Some((prop, _)) = self.prop_ref(instance, name) else {
                        continue;
                    };
                    // A symbol's declarations share one type: `m: string = ""; m?: number` has type `string`. A
                    // declaration that `declareSymbolEx` rejected has its own symbol.
                    let own = (self.bound(file).member_symbol[m.idx()].is_some())
                        .then(|| self.symbol_of_member(file, m));
                    let ty = match prop.source {
                        PropSource::Symbol(symbol) if Some(symbol) == own => {
                            Some(self.type_of_prop(prop, MapperId::IDENTITY))
                        }
                        _ => None,
                    };
                    (Some(name), ty)
                }
                // `[k]: T` is checked whatever `k` is.
                None if matches!(member.key, PropKey::Computed(_)) => (None, None),
                None => continue,
            };
            let ty = match ty {
                Some(ty) => ty,
                // The type includes `undefined`, except for an `accessor` field.
                None if member.flags.contains(Flags::OPTIONAL)
                    && !member.flags.contains(Flags::ACCESSOR) =>
                {
                    continue;
                }
                None => self.type_of_member_declaration(file, m),
            };
            if ty == TypeId::UNRESOLVED
                || ty == TypeId::UNKNOWN
                || self.is_any(ty)
                || self.contains_undefined(ty)
            {
                continue;
            }
            // `isPropertyInitializedInConstructor`: the reference is `this.name`, or `this[k]` for the name `[k]`,
            // whatever symbol that declares.
            let is_assigned = constructor.is_some_and(|func| {
                let key = match member.key {
                    PropKey::Computed(k) => self.access_key(file, k),
                    _ => name.map(super::flow::AccessKey::Name),
                };
                key.is_some_and(|key| self.is_assigned_in_constructor(file, func, key, ty))
            });
            if !is_assigned {
                // `DeclarationNameToString`
                let (start, end) = (member.name_pos, self.end_of_member_name(file, m));
                let name = Arg::Bytes(&hir.text[start as usize..end as usize]);
                self.error_at((file, start, end), 2564, &[name]);
            }
        }
    }

    /// `getControlFlowContainer` for a direct child of `parent`.
    pub(super) fn get_control_flow_container(&self, file: FileId, mut parent: Parent) -> Container {
        // As in `enclosing_scope_of_expr`.
        const UNCACHED_STEPS: usize = 32;
        let bound = self.bound(file);
        let mut steps = 0;
        let mut passed = Vec::new();
        let container = loop {
            let func = match parent {
                Parent::FnBody(f) => f,
                Parent::ParamDefault(p) => bound.param_fn[p.idx()],
                Parent::MemberInit(m)
                    if matches!(bound.member_owner[m.idx()], MemberOwner::Class(_)) =>
                {
                    break Container::Member(m);
                }
                Parent::Module(m) => break Container::Module(m),
                Parent::File => break Container::File,
                Parent::None => break Container::Other,
                _ => {
                    if steps >= UNCACHED_STEPS
                        && let Some(at) = Passed::of(parent)
                    {
                        if let Some(&known) = self.containers_inside.borrow().get(&(file, at)) {
                            break known;
                        }
                        passed.push(at);
                    }
                    steps += 1;
                    parent = match parent {
                        Parent::Expr(x) if x.is_some() => bound.parent_of_expr(x),
                        Parent::Stmt(s) if s.is_some() => bound.parent_of_stmt(s),
                        _ => self.parent_of_node(file, parent),
                    };
                    continue;
                }
            };
            match self.immediately_invoked_container(file, func) {
                Some(it) => parent = it,
                None => break Container::Fn(func),
            }
        };
        if !passed.is_empty() {
            let mut known = self.containers_inside.borrow_mut();
            known.extend(passed.into_iter().map(|it| ((file, it), container)));
        }
        container
    }

    /// `node.Parent` of the node that `parent` represents, as far as `Parent` can express it. Patterns are skipped.
    /// Returns `Parent::None` for a member of a type literal and for a function type, whose parents aren't stored.
    pub(super) fn parent_of_node(&self, file: FileId, parent: Parent) -> Parent {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let parent_of_class = |c: ClassId| bound.class_owner[c.idx()].to_parent();
        let parent_of_member = |m: MemberId| match bound.member_owner[m.idx()] {
            MemberOwner::Class(c) => parent_of_class(c),
            MemberOwner::Interface(i) => Parent::Stmt(hir[i].stmt),
            _ => Parent::None,
        };
        let parent_of_fn = |f: FnId| match bound.fns[f.idx()].owner {
            FnOwner::Expr(x) => Parent::Expr(x),
            FnOwner::Stmt(s) => Parent::Stmt(s),
            FnOwner::Member(m) => parent_of_member(m),
            _ => Parent::None,
        };
        let parent_of_pattern = |pat: PatId| match root_declaration(bound, pat) {
            PatParent::Var(d) => Parent::VarInit(d),
            PatParent::Param(p) => Parent::ParamDefault(p),
            _ => Parent::None,
        };
        match parent {
            Parent::None | Parent::File => Parent::None,
            Parent::Expr(x) if x.is_none() => Parent::None,
            Parent::Expr(x) => bound.parent_of_expr(x),
            Parent::Stmt(s) if s.is_none() => Parent::None,
            Parent::Stmt(s) => bound.parent_of_stmt(s),
            Parent::VarInit(d) => Parent::Stmt(bound.var_stmt[d.idx()]),
            Parent::Prop(p) | Parent::PropKey(p) => Parent::Expr(bound.prop_owner[p.idx()]),
            Parent::Case(c) => Parent::Stmt(bound.case_stmt[c.idx()]),
            Parent::FnBody(f) => parent_of_fn(f),
            Parent::ParamDefault(p) => parent_of_fn(bound.param_fn[p.idx()]),
            Parent::MemberInit(m) => parent_of_member(m),
            Parent::PatPropDefault(p) | Parent::PatKey(p) => parent_of_pattern(hir[p].value),
            Parent::PatElemDefault(p) => parent_of_pattern(hir[p].pat),
            // A member's or parameter's name and decorators are its children.
            Parent::MethodKey(p) => match hir[hir[p].value].kind {
                ExprKind::Fn(f) => Parent::FnBody(f),
                _ => Parent::None,
            },
            Parent::MemberKey(m) | Parent::MemberDecorator(m) => {
                if hir[m].func.is_some() {
                    Parent::FnBody(hir[m].func)
                } else {
                    Parent::MemberInit(m)
                }
            }
            Parent::ParamDecorator(p) => Parent::ParamDefault(p),
            Parent::ClassExtends(c) | Parent::ClassDecorator(c) => parent_of_class(c),
            Parent::EnumInit(m) => Parent::Stmt(hir[bound.enum_member_owner[m.idx()]].stmt),
            Parent::Module(m) => Parent::Stmt(hir[m].stmt),
        }
    }

    /// `getControlFlowContainer`: a static block isn't function-like, and an immediately invoked function expression
    /// (`GetImmediatelyInvokedFunctionExpression`), `async` or not, belongs to the enclosing container. Returns the
    /// class or the call if `f` is one of these.
    fn immediately_invoked_container(&self, file: FileId, f: FnId) -> Option<Parent> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        match (hir[f].kind, bound.fns[f.idx()].owner) {
            (FnKind::StaticBlock, FnOwner::Member(m)) => match bound.member_owner[m.idx()] {
                MemberOwner::Class(c) => Some(bound.class_owner[c.idx()].to_parent()),
                _ => None,
            },
            (FnKind::Expr | FnKind::Arrow, FnOwner::Expr(e))
                if self.is_immediately_invoked(file, f) =>
            {
                Some(bound.parent_of_expr(e))
            }
            _ => None,
        }
    }

    // ───────────────────────────── unresolved names ─────────────────────────────

    /// `getResolvedSymbol`, where `resolveName` finds nothing for the identifier `e`. The check of the file that `e` is in
    /// always reports it. TypeScript 7.0 reports it on the first call, and loses it if that's while a type is printed two
    /// messages deep.
    pub(super) fn note_unresolved_identifier(&mut self, file: FileId, e: ExprId, name: Atom) {
        let hir = self.hir(file);
        self.keep_unreached_jsdoc_until_checked(file, hir[e].pos);
        if self.task.file != Some(file) {
            self.note_error_in(file);
            // `checkWithStatement` doesn't check the body, so that file's `check_file` only evaluates `e` if it's told.
            if hir.is_in_with(hir[e].pos) {
                self.note_effect_on_errors_of(file);
                self.note_encounter((file, hir[e].pos, hir[e].end), 0);
                (self.p.deferred_nodes).insert(&self.task, (file, e), (), Stored::new());
            }
        } else if self.serialization_level >= MAX_SERIALIZATION_LEVEL {
            self.note_encounter((file, hir[e].pos, hir[e].end), 0);
        }
        self.unresolved_identifiers.push((file, e, name));
        // Inside two messages, the errors of the aliases would be discarded.
        if self.serialization_level < MAX_SERIALIZATION_LEVEL {
            self.resolve_aliases_in_reach(file, e, name);
            self.resolve_global_aliases_in_reach(file, e, name);
        }
    }

    /// The scope of the identifier `e` of `file`, which `resolveName` finds nothing for, if `onFailedToResolveSymbol`
    /// gets to `getSuggestedSymbolForNonexistentSymbol`, as far as the symbol tables tell.
    fn scope_searched_for_suggestion(
        &self,
        file: FileId,
        e: ExprId,
        name: Atom,
    ) -> Option<ScopeId> {
        let (files, bound) = (self.files(), self.bound(file));
        // `getTargetOfAliasLikeExpression` runs before any types are known. See `report_unresolved_identifier_if`.
        if !files.failed_lookups_of(file, e).is_empty()
            || SUGGESTED_LIBS.contains_key(self.atoms().bytes(name))
        {
            return None;
        }
        let i = bound.free_idents.binary_search_by_key(&e, |ident| ident.0);
        let scope = bound.free_idents[i.ok()?].1;
        // `checkAndReportErrorForUsingNamespaceAsTypeOrValue`, `checkAndReportErrorForUsingTypeAsValue`: there's no
        // suggestion for a name that has another meaning.
        let is_searched = !super::errors_enums_names::is_primitive_type_name(self.atoms().bytes(name))
            && files
                .resolve_name(file, scope, name, SymFlags::all())
                .is_none()
            // `checkAndReportErrorForInvalidInitializer`
            && files
                .resolve(file, scope, name, SymFlags::VALUE, true)
                .is_ok();
        is_searched.then_some(scope)
    }

    /// `getSuggestionForSymbolNameLookup(globals, ..)` for the identifier `e`: `tryResolveAlias` on each alias among
    /// the globals that hasn't the meaning by itself. It gets there if no table before `globals` has a suggestion.
    /// The tables have the targets of all but `Files::global_aliases_resolved_by_types`. The suggestion itself is
    /// for `report_unresolved_identifiers` to find.
    fn resolve_global_aliases_in_reach(&mut self, file: FileId, e: ExprId, name: Atom) {
        let files = self.files();
        let aliases = files.global_aliases_resolved_by_types;
        if aliases.is_empty() {
            return;
        }
        let Some(scope) = self.scope_searched_for_suggestion(file, e, name) else {
            return;
        };
        if self.is_prefix_known_to_be_missing(file, e, name) {
            return;
        }
        let meaning = SymFlags::VALUE | SymFlags::EXPORT_VALUE;
        let suggested = files.suggested_symbol_for_nonexistent_symbol(
            Some((file, scope)),
            (name, self.atoms().bytes(name)),
            meaning,
            &mut &mut *self,
            SuggestionGlobals::Skipped(None),
        );
        if !matches!(suggested, Ok(None)) {
            return;
        }
        for &alias in aliases {
            if !files.flags(alias).intersects(meaning) {
                let _ = self.try_resolve_alias_ex(alias, false);
            }
        }
    }

    /// `getSuggestedSymbolForNonexistentSymbol` resolves the aliases in reach of the identifier `e`, while the query
    /// that checks `e` is in progress. If the target of one of them depends on that query, it's circular.
    fn resolve_aliases_in_reach(&mut self, file: FileId, e: ExprId, name: Atom) {
        let (files, bound) = (self.files(), self.bound(file));
        if self.stack.is_empty() {
            return;
        }
        if self.aliases_of_properties.0 != file {
            let until = self.unresolved_until(file);
            let first_marks = match until {
                0 => Vec::new(),
                _ => self.first_marks_of_missing(file),
            };
            self.aliases_of_properties = (file, until, first_marks);
        }
        let pos = self.hir(file)[e].pos;
        if pos >= self.aliases_of_properties.1 {
            return;
        }
        let Some(scope) = self.scope_searched_for_suggestion(file, e, name) else {
            return;
        };
        // The check of an earlier file resolves the aliases. The file's own check doesn't resolve the ones in reach of a
        // name that it has marked.
        let mut marked = Vec::new();
        match self.task.file {
            Some(visited) if visited == file => {
                let first_marks = self.aliases_of_properties.2.iter();
                marked =
                    (first_marks.filter(|it| pos >= it.1).map(|it| it.0)).collect::<Vec<Sym>>();
                if !marked.is_empty() {
                    self.keep_until_checked();
                    let mut in_reach = self.aliases_of_properties_in_reach(file, scope);
                    if in_reach.all(|(alias, _)| marked.contains(&alias)) {
                        return;
                    }
                }
            }
            Some(visited)
                if !bound.import_equals_scope.is_empty()
                    && !self.is_checked_no_later_than(visited, file) =>
            {
                self.keep_until_checked();
            }
            _ => {}
        }
        let is_in_type_query = bound.is_in_type_query(e);
        // FOR SPEED: the aliases in reach are resolved one after the other, not each from the one before.
        if is_in_type_query
            && (self.reporting_nonexistent.iter())
                .any(|&(file, e, _)| self.bound(file).is_in_type_query(e))
        {
            return;
        }
        if self.is_prefix_known_to_be_missing(file, e, name) {
            return;
        }
        // `links.resolvedSymbol` isn't set yet, so a query that gets to `e` again looks it up again, without the aliases
        // in progress.
        // An access of the identifier has the error type then, too.
        let outer = self.reporting_nonexistent.len();
        let (hir, depth) = (self.hir(file), self.stack.len());
        self.resolving_aliases_in_reach.push(depth);
        self.reporting_nonexistent.push((file, e, depth));
        let mut accessed = e;
        while let Parent::Expr(access) = bound.parent_of_expr(accessed)
            && let ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } = hir[access].kind
            && obj == accessed
        {
            self.reporting_nonexistent.push((file, access, depth));
            accessed = access;
        }
        // `checkVariableLikeDeclaration` and `checkTypeParameter` check a type node before they ask for the type, so none of
        // the queries in progress are.
        let resolution_start = self.resolution_start;
        if is_in_type_query {
            self.resolution_start = depth;
        }
        // The target of a global alias is a module. `try_resolve_alias` returns `None` for an alias in progress.
        let before = (self.cycles, self.taints);
        let is_cacheable = marked.is_empty()
            && self.alias_targets_in_progress.is_empty()
            && !self.is_any_alias_target_in_progress();
        let known = std::mem::take(&mut self.suggestions_among_globals);
        let found = SuggestionsAmongGlobals::default();
        let _ = files.suggested_symbol_for_nonexistent_symbol(
            Some((file, scope)),
            (name, self.atoms().bytes(name)),
            SymFlags::VALUE | SymFlags::EXPORT_VALUE,
            &mut AliasesInReach(self, marked),
            SuggestionGlobals::Skipped(is_cacheable.then_some((&known, &found))),
        );
        // `report_unresolved_identifiers` finds the same, unless something in progress was asked for.
        if (self.cycles, self.taints) == before {
            let found = found.into_inner().among_locals;
            known.borrow_mut().among_locals.extend(found);
        }
        self.suggestions_among_globals = known;
        self.resolution_start = resolution_start;
        self.reporting_nonexistent.truncate(outer);
        self.resolving_aliases_in_reach.pop();
    }

    /// The end of the part of `file` where a name that isn't found can be the first to resolve an alias whose target
    /// isn't in the symbol tables: the first import or export at the top of the file of a name that isn't found, or the
    /// first import from the file itself that resolves such an export. Its check, and whatever asks for the type of the
    /// module, resolves the aliases in reach before anything depends on them.
    fn unresolved_until(&self, file: FileId) -> u32 {
        let (files, hir, bound) = (self.files(), self.hir(file), self.bound(file));
        let aliases = || {
            let symbols = (0..bound.symbols.len()).map(|i| crate::bind::SymbolId(i as u32));
            let symbols = symbols.map(|symbol| files.sym(file, symbol));
            symbols.filter(|&symbol| files.flags(symbol).contains(SymFlags::ALIAS))
        };
        let has_alias_of_property = aliases().any(|alias| {
            !files.flags(alias).intersects(SymFlags::VALUE)
                && (files.resolve_alias(alias).is_none() || files.has_symbol_to_combine(alias))
        });
        if !has_alias_of_property {
            return 0;
        }
        let module = files.sym(file, bound.file_symbol);
        let all = SymFlags::VALUE | SymFlags::TYPE | SymFlags::NAMESPACE;
        // Each one's name as an export of the file, and its start if it's an identifier at the top of the file.
        let missing: Vec<(Option<Atom>, Option<u32>)> = aliases()
            .flat_map(|alias| {
                files
                    .decls_of(alias)
                    .to_vec()
                    .into_iter()
                    .map(move |it| (alias, it))
            })
            .filter_map(|(alias, (of, decl))| {
                let mut is_access = false;
                let (s, scope, name, exported) = match decl {
                    _ if of != file => return None,
                    Decl::ExportSpec(x) if !hir[hir[x].export].has_module_specifier => {
                        let export = hir[x].export;
                        (
                            hir[export].stmt,
                            bound.export_scope[export.idx()],
                            hir[x].local,
                            hir[x].exported,
                        )
                    }
                    Decl::ExportExpr(s) => {
                        let (mut e, exported) = match hir[s].kind {
                            StmtKind::ExportDefault(e) => (e, known::default),
                            StmtKind::ExportAssign(e) => (e, known::export_equals),
                            _ => return None,
                        };
                        while let ExprKind::Dot { obj, .. } = hir[e].kind {
                            (e, is_access) = (obj, true);
                        }
                        let ExprKind::Ident(name) = hir[e].kind else {
                            return None;
                        };
                        let i = bound.free_idents.binary_search_by_key(&e, |it| it.0);
                        (s, bound.free_idents[i.ok()?].1, name, exported)
                    }
                    Decl::ImportEquals(x) => {
                        let ImportEqualsTarget::Entity(names) = hir[x].target else {
                            return None;
                        };
                        let name = (!names.is_empty()).then(|| hir[names.at(0)].text)?;
                        let scope = bound.import_equals_scope[x.idx()];
                        (hir[x].stmt, scope, name, hir[x].name)
                    }
                    _ => return None,
                };
                if scope.is_none() || files.resolve_name(file, scope, name, all).is_some() {
                    return None;
                }
                let is_export = files.export(module, exported) == Some(alias);
                let is_at_top = !is_access && matches!(bound.parent_of_stmt(s), Parent::File);
                Some((
                    is_export.then_some(exported),
                    is_at_top.then(|| hir[s].start),
                ))
            })
            .collect();
        // The target of each of two aliases can depend on the other one.
        let may_depend_on_alias = |&(of, decl): &(FileId, Decl)| match decl {
            Decl::ImportEquals(x) if of == file => match hir[x].target {
                ImportEqualsTarget::Entity(names) if !names.is_empty() => {
                    let (scope, name) = (bound.import_equals_scope[x.idx()], names.at(0));
                    scope.is_none()
                        || files
                            .resolve_name(file, scope, hir[name].text, all)
                            .is_some()
                }
                _ => false,
            },
            _ => false,
        };
        let is_only_alias = || {
            aliases()
                .filter(|&alias| files.decls_of(alias).iter().any(may_depend_on_alias))
                .nth(1)
                .is_none()
        };
        let first = missing.iter().filter_map(|it| it.1).min();
        if first.is_some() {
            let until = files.rank_of_file(file) as usize;
            let mut checked = files.visit_order().iter().take(until.saturating_add(1));
            let is_imported = checked.any(|&other| {
                let importer = files.module(other);
                let may_resolve = match other == file {
                    true => !is_only_alias(),
                    false => !importer.is_leaf(),
                };
                may_resolve
                    && (importer.imports.iter()).any(|(&(spec, mode), &target)| {
                        target == file
                            && files.module_of_specifier_as(other, spec, mode) == Some(module)
                    })
            });
            if is_imported {
                return 0;
            }
        }
        let first = first.unwrap_or(u32::MAX);
        match missing.iter().any(|it| it.0.is_some()) && is_only_alias() {
            true => first.min(self.first_import_of_missing(file, module, &missing)),
            false => first,
        }
    }

    /// Each `import a = b.c` in reach of an assigned name that isn't found, and the first identifier of `file` whose check
    /// calls `markNodeAssignments` where that looks up the name.
    fn first_marks_of_missing(&self, file: FileId) -> Vec<(Sym, u32)> {
        let mut first_marks: Vec<(Sym, u32)> = Vec::new();
        // The check of an earlier file gets to the names of `file` before that file's check marks anything.
        if self.task.file != Some(file) {
            return first_marks;
        }
        let (files, hir, bound) = (self.files(), self.hir(file), self.bound(file));
        if bound.import_equals_scope.is_empty() {
            return first_marks;
        }
        let value = SymFlags::VALUE | SymFlags::EXPORT_VALUE;
        // `true`: the name's lookup asks for the type of a class that the alias depends on, before it resolves the alias.
        let mut missing: Vec<(ExprId, Vec<(Sym, bool)>)> = (bound.free_idents.iter())
            .filter(|&&(e, scope)| {
                let target = || bound.get_assignment_target_kind(hir, e);
                matches!(hir[e].kind, ExprKind::Ident(name)
                    if target() != AssignmentKind::None
                        && files.resolve_name(file, scope, name, value).is_none())
            })
            .map(|&(e, scope)| {
                // `checkAndReportErrorForMissingPrefix` gets the types of the classes around the name first.
                let classes = self.classes_around_this(file, e);
                let depends_on_class = |i: ImportEqualsId| {
                    let ImportEqualsTarget::Entity(names) = hir[i].target else {
                        return false;
                    };
                    let scope = bound.import_equals_scope[i.idx()];
                    !names.is_empty()
                        && scope.is_some()
                        && files
                            .resolve_name(file, scope, hir[names.at(0)].text, SymFlags::all())
                            .is_some_and(|class| classes.contains(&class))
                };
                let aliases = self.aliases_of_properties_in_reach(file, scope);
                let aliases = aliases.map(|(alias, i)| (alias, depends_on_class(i)));
                (e, aliases.collect())
            })
            .filter(|it: &(ExprId, Vec<_>)| !it.1.is_empty())
            .collect();
        if missing.is_empty() {
            return first_marks;
        }
        missing.shared_sort_by_key(|it| hir[it.0].pos);
        for e in (0..hir.exprs.len()).map(|i| ExprId(i as u32)) {
            let symbol = bound.symbol_of_expr(e);
            if !matches!(hir[e].kind, ExprKind::Ident(_))
                || symbol.is_none()
                || bound.get_assignment_target_kind(hir, e) == AssignmentKind::Definite
                || !(self.is_declared_without_initializer(file, e)
                    || self.is_captured_with_outer_flow(file, symbol, e))
            {
                continue;
            }
            let Some(function) = self.function_that_declares(file, symbol) else {
                continue;
            };
            let (marked, pos) = (std::iter::once(function).collect(), hir[e].pos);
            let mut aliases: Vec<(Sym, bool)> = Vec::new();
            for (_, reached) in missing
                .iter()
                .filter(|it| super::flow::is_marked(hir, &marked, hir.node(it.0)))
            {
                for &alias in reached {
                    if !aliases.iter().any(|it| it.0 == alias.0) {
                        aliases.push(alias);
                    }
                }
            }
            aliases.retain(|&(alias, depends_on_class)| {
                !depends_on_class && !first_marks.iter().any(|it| it.0 == alias && it.1 <= pos)
            });
            if aliases.is_empty()
                || bound.is_unchecked(e.idx())
                || self.is_left_out_of_walk(file, e)
                || self.deferral_depth(file, e) != 0
            {
                continue;
            }
            for (alias, _) in aliases {
                match first_marks.iter_mut().find(|it| it.0 == alias) {
                    Some((_, first)) => *first = pos.min(*first),
                    None => first_marks.push((alias, pos)),
                }
            }
        }
        first_marks
    }

    /// The classes whose types `checkAndReportErrorForMissingPrefix` gets for the identifier `e`.
    fn classes_around_this(&self, file: FileId, e: ExprId) -> Vec<Sym> {
        let hir = self.hir(file);
        let mut at = hir.get_this_container(hir.node(e));
        let mut classes = Vec::new();
        while hir.parent(at).is_some() {
            at = hir.parent(at);
            if let Some(class) = hir.class_of(at).some() {
                classes.push(self.class_sym(file, class));
            }
        }
        classes
    }

    /// Each `import a = b.c` among the locals of `scope` and the ones around it whose target isn't in the symbol tables.
    fn aliases_of_properties_in_reach(
        &self,
        file: FileId,
        scope: ScopeId,
    ) -> impl Iterator<Item = (Sym, ImportEqualsId)> {
        let (files, hir, bound) = (self.files(), self.hir(file), self.bound(file));
        std::iter::successors(scope.some(), |at| bound.scopes[at.idx()].parent.some())
            .flat_map(|at| bound.table(bound.scopes[at.idx()].locals).iter())
            .filter_map(move |&(_, id)| match bound.symbol(id).decls.first() {
                Some(&Decl::ImportEquals(i)) => Some((files.sym(file, id), i)),
                _ => None,
            })
            .filter(move |&(alias, i)| {
                matches!(hir[i].target, ImportEqualsTarget::Entity(_))
                    && files.resolve_alias(alias).is_none()
            })
    }

    /// True if `checkSourceFile` doesn't get to the identifier `e`, whatever has been checked so far: it's in the body of
    /// a `with`, a decorator where none is allowed, or a module specifier.
    fn is_left_out_of_walk(&self, file: FileId, e: ExprId) -> bool {
        let (hir, bound, pos) = (self.hir(file), self.bound(file), self.hir(file)[e].pos);
        let is_in = |it: ExprId| {
            it.is_some() && (self.start_of(file, it)..self.end_of_expr(file, it)).contains(&pos)
        };
        let required = hir.import_equals.iter().map(|import| import.expression);
        let mut specifiers = hir.specifier_expressions.iter().copied().chain(required);
        hir.is_in_with(pos)
            || bound.rejected_decorators.iter().any(|&it| is_in(it))
            || (hir.stray_decorators.iter()).any(|&(start, end)| (start..end).contains(&pos))
            || specifiers.any(is_in)
            || self.is_in_left_out_function(pos)
    }

    /// The first import of `file` from itself that resolves one of the exports `missing`.
    fn first_import_of_missing(
        &self,
        file: FileId,
        module: Sym,
        missing: &[(Option<Atom>, Option<u32>)],
    ) -> u32 {
        let (files, hir) = (self.files(), self.hir(file));
        let is_own = |spec: Atom, mode: ResolutionMode| {
            spec.is_some() && files.module_of_specifier_as(file, spec, mode) == Some(module)
        };
        let resolves = |name: Atom| missing.iter().any(|it| it.0 == Some(name));
        let is_name = |name: Atom| name != known::default && name != known::export_equals;
        let resolves_names = || (missing.iter()).any(|it| it.0.is_some_and(is_name));
        let mut first = u32::MAX;
        for import in &hir.imports {
            if !is_own(import.spec, files.mode_of_import(file, import.mode)) {
                continue;
            }
            let is_missing = match (import.default.is_some(), import.namespace.is_some()) {
                (false, true) => true,
                (true, true) => resolves_names() || resolves(known::default),
                (has_default, false) => {
                    let has_names = !import.named.is_empty();
                    (has_default || has_names) && resolves(known::export_equals)
                        || has_default && resolves(known::default)
                        || import.named.iter().any(|it| {
                            let name = hir[it].imported;
                            match files.export(module, name) {
                                Some(_) => resolves(name),
                                // `reportNonExportedMember`
                                None => {
                                    name != known::default
                                        && resolves_names()
                                        && files.export(module, known::default).is_none()
                                }
                            }
                        })
                }
            };
            if is_missing {
                first = first.min(hir[import.stmt].start);
            }
        }
        for export in &hir.exports {
            if is_own(export.spec, files.mode_of_import(file, export.mode))
                && (export.items.iter())
                    .any(|it| resolves(hir[it].local) || resolves(known::export_equals))
            {
                first = first.min(hir[export.stmt].start);
            }
        }
        for import in &hir.import_equals {
            if resolves(known::export_equals)
                && is_own(import.target.spec(), files.mode_of_require(file))
            {
                first = first.min(hir[import.stmt].start);
            }
        }
        for it in &hir.specifier_uses {
            let mode = match it.kind {
                SpecifierKind::ImportType | SpecifierKind::ImportCall => {
                    files.mode_of_import(file, it.mode)
                }
                SpecifierKind::RequireCall => files.mode_of_require(file),
                _ => continue,
            };
            let is_resolved =
                it.kind != SpecifierKind::ImportType || resolves(known::export_equals);
            if is_resolved && is_own(it.spec, mode) {
                first = first.min(it.pos);
            }
        }
        first
    }

    #[cold]
    fn reports_identifier_of_later_file(&self, visited: FileId, file: FileId, e: ExprId) -> bool {
        let hir = self.hir(file);
        hir.is_js()
            && self.is_checked_no_later_than(visited, file)
            && self.unchecked_jsdoc_types(file).contain(hir[e].pos)
            && !self.was_discarded_by_earlier_file((file, hir[e].pos))
    }

    /// True if the check of an earlier file got to the error at this position first, and discarded it.
    #[cold]
    pub(super) fn was_discarded_by_earlier_file(&self, name: (FileId, u32)) -> bool {
        let met = self
            .p
            .errors_met_by_earlier_files
            .lock()
            .get(&name)
            .copied();
        met.or_else(|| self.errors_met_in_later_files.get(&name).copied())
            .is_some_and(|it| it.1)
    }

    /// Records that the check of an earlier file gets to an error at `pos` in `file`. If the first one to get there
    /// discards it, the check of `file` doesn't report it either. See `Program::errors_met_by_earlier_files`.
    #[cold]
    pub(super) fn note_error_met_in_later_file(
        &mut self,
        file: FileId,
        pos: u32,
        is_discarded: bool,
    ) {
        let ranks = |f: FileId| self.p.files.rank_of_file(f);
        let Some(rank) = self.task.file.map(ranks).filter(|&rank| rank < ranks(file)) else {
            return;
        };
        self.note_effect_on_errors_of(file);
        if self.errors_met_in_later_files.contains_key(&(file, pos)) {
            return;
        }
        if is_discarded {
            self.discard_task_unless_first();
        }
        (self.errors_met_in_later_files).insert((file, pos), (rank, is_discarded));
    }

    /// True if `checkAndReportErrorForMissingPrefix` reports an error for the identifier `e`, as far as it can be known
    /// without the types of the classes around it, which may be in progress.
    fn is_prefix_known_to_be_missing(&mut self, file: FileId, e: ExprId, name: Atom) -> bool {
        let (files, hir) = (self.files(), self.hir(file));
        let location = hir.node(e);
        if hir.is_in_type_query(location) {
            return false;
        }
        let container = hir.get_this_container(location);
        let mut is_in_class = false;
        let mut at = container;
        while hir.parent(at).is_some() {
            if let Some(class) = hir.class_of(hir.parent(at)).some() {
                is_in_class = true;
                let class = self.class_sym(file, class);
                let is_instance = at == container && !hir.is_static(at);
                if name == known::prototype
                    || files.export(class, name).is_some()
                    || is_instance && files.member(class, name).is_some()
                {
                    return true;
                }
            }
            at = hir.parent(at);
        }
        // A class has the members of `Function` and `Object`.
        is_in_class
            && [known::Function, known::Object].iter().any(|&global| {
                files
                    .global(global, SymFlags::TYPE)
                    .is_some_and(|global| files.member(global, name).is_some())
            })
    }

    /// `addLazyDiagnostic`, which wraps `onFailedToResolveSymbol` in checker.ts. Choosing the message queries class
    /// members, which would close a cycle with a query in flight. So it's reported when no query is in flight.
    ///
    /// Only for the file being checked. No other task stores an unresolved identifier's entry
    /// (`has_side_effect_for_check_file`), so another file's `check_file` evaluates its own identifiers itself, before
    /// its last call of this function. The exception is an operand of `typeof` in a JSDoc type that `checkSourceFile`
    /// doesn't reach. The type has an entry.
    pub(super) fn report_unresolved_identifiers(&mut self) {
        while !self.unresolved_identifiers.is_empty() {
            let mut unresolved = std::mem::take(&mut self.unresolved_identifiers);
            unresolved.retain(|&(file, e, _)| {
                self.task.file.is_some_and(|visited| {
                    visited == file || self.reports_identifier_of_later_file(visited, file, e)
                })
            });
            unresolved.shared_sort_unstable_by_key(|u| (u.0, u.1));
            unresolved.dedup_by_key(|u| (u.0, u.1));
            for (file, e, name) in unresolved {
                self.report_unresolved_identifier(file, e, name);
            }
        }
    }

    /// `getResolvedSymbol`, where `resolveName` finds nothing: `name`, the identifier `e`, doesn't resolve to a value.
    fn report_unresolved_identifier(&mut self, file: FileId, e: ExprId, name: Atom) {
        if self.task.file == Some(file) && self.is_never_checked(self.hir(file)[e].pos) {
            return;
        }
        let from = self.reported.len();
        self.report_unresolved_identifier_if(file, e, name, true);
        let at = (file, self.hir(file)[e].pos);
        for diagnostic in self.reported.iter_mut().skip(from) {
            diagnostic.is_dropped_by_first = (diagnostic.file, diagnostic.start) == at;
        }
    }

    /// `is_checked` selects which identifiers are reported: those that `checkSourceFile` resolves if true, those that
    /// it doesn't if false.
    pub(super) fn report_unresolved_identifier_if(
        &mut self,
        file: FileId,
        e: ExprId,
        name: Atom,
        is_checked: bool,
    ) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let scope_among = |idents: &[(ExprId, ScopeId)]| {
            let i = idents.binary_search_by_key(&e, |ident| ident.0).ok()?;
            Some(idents[i].1)
        };
        let Some(scope) =
            scope_among(&bound.free_idents).or_else(|| scope_among(&bound.alias_idents))
        else {
            return;
        };
        // `await x` where it isn't allowed: the parser treated the keyword as an identifier and already reported the
        // error.
        if name == known::r#await && hir.has_diagnostic(hir[e].pos, 1308) {
            return;
        }
        let is_resolved_by_check = !bound.is_unchecked(e.idx())
            && !self.is_name_with_object_assignment_initializer(file, e);
        if is_resolved_by_check != is_checked {
            return;
        }
        let location = hir.node(e);
        match self
            .files()
            .resolve(file, scope, name, SymFlags::VALUE, true)
        {
            Err(error) => self.check_and_report_error_for_invalid_initializer(
                file,
                location,
                scope,
                name,
                SymFlags::VALUE,
                error,
            ),
            Ok(_) => {
                let message = self.get_cannot_find_name_diagnostic_for_name(file, location, name);
                let meaning = SymFlags::VALUE | SymFlags::EXPORT_VALUE;
                // `getTargetOfAliasLikeExpression` runs `checkExpressionCached` while aliases are in progress, and a
                // second time if that interrupts the first.
                let lookups = self.files().failed_lookups_of(file, e);
                let runs = lookups.iter().map(|it| it.aliases_in_progress);
                for in_progress in runs.chain(lookups.is_empty().then_some(&[][..])) {
                    let outer = self.alias_targets_in_progress.len();
                    for &alias in in_progress {
                        if !self.is_misplaced_import_alias_unresolved(file, alias) {
                            self.alias_targets_in_progress.push(alias);
                        }
                    }
                    self.on_failed_to_resolve_symbol(file, location, scope, name, meaning, message);
                    self.alias_targets_in_progress.truncate(outer);
                }
            }
        }
    }

    /// `getResolvedSymbol` for the identifiers named `arguments` that aren't expressions. Only
    /// `containsArgumentsReference` resolves them.
    fn resolve_names_for_arguments(&mut self, file: FileId) {
        let name = known::arguments;
        for &(location, scope, local) in self.bound(file).names_resolved_for_arguments.iter() {
            if local.is_some() {
                // `onSuccessfullyResolvedSymbol`
                let result = self.files().sym(file, local);
                self.check_resolved_block_scoped_variable(file, result, location);
                continue;
            }
            match self
                .files()
                .resolve(file, scope, name, SymFlags::VALUE, true)
            {
                Err(error) => self.check_and_report_error_for_invalid_initializer(
                    file,
                    location,
                    scope,
                    name,
                    SymFlags::VALUE,
                    error,
                ),
                Ok(Some(_)) => {}
                Ok(None) => {
                    let message =
                        self.get_cannot_find_name_diagnostic_for_name(file, location, name);
                    let meaning = SymFlags::VALUE | SymFlags::EXPORT_VALUE;
                    self.on_failed_to_resolve_symbol(file, location, scope, name, meaning, message);
                }
            }
        }
    }

    /// True if no query of another type checks the identifier `e`: what it's part of is a statement that's an expression.
    fn is_only_checked_in_its_turn(&self, file: FileId, e: ExprId) -> bool {
        let hir = self.hir(file);
        let mut node = hir.node(e);
        loop {
            let parent = hir.parent(node);
            match hir.kind(parent) {
                Kind::ExpressionStatement => return true,
                Kind::ParenthesizedExpression
                | Kind::PropertyAccessExpression
                | Kind::ElementAccessExpression
                | Kind::NonNullExpression
                | Kind::VoidExpression
                | Kind::TypeOfExpression => node = parent,
                _ => return false,
            }
        }
    }

    /// `markNodeAssignmentsWorker`: `getResolvedSymbol` for every name that's assigned in a function that declares a
    /// variable whose assignments `checkIdentifier` asks for, also in the nodes that are never checked.
    fn report_assigned_names_never_checked(&mut self, file: FileId) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let is_never_checked =
            |c: &Self, e: ExprId| bound.is_unchecked(e.idx()) || c.is_never_checked(hir[e].pos);
        let mut names = Vec::new();
        for &(e, _) in bound.free_idents.iter() {
            if let ExprKind::Ident(name) = hir[e].kind
                && is_never_checked(self, e)
                && bound.get_assignment_target_kind(hir, e) != AssignmentKind::None
                && matches!(self.resolve_identifier(file, e, name, true), Ok(None))
                && !(name == known::arguments && bound.is_arguments_object(e))
            {
                names.push((e, name));
            }
        }
        let mut aliases = Vec::new();
        for &(e, _) in bound.alias_idents.iter() {
            if is_never_checked(self, e)
                && bound.get_assignment_target_kind(hir, e) != AssignmentKind::None
                && !self.modules_is_identifier_checked(file, e)
            {
                aliases.push((e, self.files().sym(file, bound.symbol_of_expr(e))));
            }
        }
        if names.is_empty() && aliases.is_empty() {
            return;
        }
        let (marked, mut may_be_marked) = self.functions_with_marked_assignments(file);
        for (e, name) in names {
            if super::flow::is_marked(hir, &marked, hir.node(e)) {
                self.report_unresolved_identifier_if(file, e, name, !bound.is_unchecked(e.idx()));
            }
        }
        if aliases.is_empty() {
            return;
        }
        let in_flow = self.assignments_in_flow_of_references(file, &mut may_be_marked);
        for (e, alias) in aliases {
            if super::flow::is_marked(hir, &may_be_marked, hir.node(e)) || in_flow.contains(&e) {
                self.check_target_of_alias_symbol(alias);
            }
        }
    }

    /// The targets of the assignments that the control flow analysis of the checked references to variables passes:
    /// `isMatchingReference` calls `getResolvedSymbol` for each. Adds to `marked` the functions that declare a variable for which a
    /// condition on the way calls `isConstantReference`.
    ///
    /// Follows `getTypeAtFlowNode` in this: a walk ends at an assignment to its variable or at the start of a function, which only
    /// that of a constant leaves, and a constant with an initializer and no type annotation is taken as an aliased condition.
    /// Leaves out the types: a loop's back edges are only walked if the variable may be unassigned there, only the first antecedent
    /// of a join is walked if it's assumed to be initialized, and narrowing never matters. References to properties aren't walked.
    fn assignments_in_flow_of_references(
        &mut self,
        file: FileId,
        marked: &mut crate::util::FxHashSet<Node>,
    ) -> crate::util::FxHashSet<ExprId> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let mut references = crate::util::FxHashMap::<_, Vec<FlowId>>::default();
        for e in (0..hir.exprs.len()).map(|i| ExprId(i as u32)) {
            let symbol = bound.symbol_of_expr(e);
            if !matches!(hir[e].kind, ExprKind::Ident(_))
                || symbol.is_none()
                || bound.is_unchecked(e.idx())
                || self.is_never_checked(hir[e].pos)
                || self.name_of_value_declaration(file, symbol).is_none()
            {
                continue;
            }
            let is_constant = bound.symbol(symbol).flags.contains(SymFlags::CONST);
            match bound.get_assignment_target_kind(hir, e) {
                AssignmentKind::None => {}
                AssignmentKind::Compound if !is_constant => {}
                _ => continue,
            }
            let declared = self.type_of_symbol(self.files().sym(file, symbol));
            let assumes_initialized = self.assumes_initialized(file, e, declared);
            let leaves_functions = is_constant && declared != self.auto_array_type;
            references
                .entry((symbol, leaves_functions, assumes_initialized))
                .or_default()
                .push(bound.flow_of_expr(e));
        }
        let mut passed = crate::util::FxHashSet::default();
        for ((symbol, leaves_functions, assumes_initialized), mut open) in references {
            let mut seen = crate::util::FxHashSet::default();
            let mut back_edges = Vec::new();
            let mut may_be_unassigned = false;
            while let Some(flow) = open.pop().or_else(|| {
                let back_edge = back_edges.pop();
                back_edge.filter(|_| may_be_unassigned)
            }) {
                if flow.is_none() || !seen.insert(flow) {
                    continue;
                }
                let node = bound.flow[flow.idx()];
                let antecedents = node.antecedents(&bound.flow_edges);
                let assigned = match node {
                    Flow::Start { .. } if !leaves_functions => {
                        may_be_unassigned |= !assumes_initialized;
                        continue;
                    }
                    // Once an antecedent gives the declared type, the others aren't asked.
                    Flow::Loop { .. } => {
                        open.extend(antecedents.first());
                        back_edges.extend(antecedents.iter().skip(1));
                        continue;
                    }
                    Flow::Label { .. } if assumes_initialized => {
                        open.extend(antecedents.first());
                        continue;
                    }
                    Flow::Cond { expr, .. } => {
                        let condition = bound.symbol_of_expr(expr);
                        if matches!(hir[expr].kind, ExprKind::Ident(_))
                            && condition != symbol
                            && condition.is_some()
                            && bound.symbol(condition).flags.contains(SymFlags::CONST)
                            && let Some(pat) = self.name_of_value_declaration(file, condition)
                            && let PatParent::Var(d) = bound.pat_parent[pat.idx()]
                            && hir[d].ty.is_none()
                            && hir[d].init.is_some()
                            && self.is_parameter_or_mutable_local_variable(file, symbol)
                        {
                            marked.extend(self.function_that_declares(file, symbol));
                        }
                        Default::default()
                    }
                    Flow::Assign { target, .. } => match target {
                        FlowTarget::Var(d) => bound.pat_symbol[hir[d].pat.idx()],
                        FlowTarget::Pat(pat) => bound.pat_symbol[pat.idx()],
                        FlowTarget::Expr(e) => {
                            passed.insert(e);
                            match bound.get_assignment_target_kind(hir, e) {
                                AssignmentKind::Definite => bound.symbol_of_expr(e),
                                _ => Default::default(),
                            }
                        }
                    },
                    _ => Default::default(),
                };
                if assigned != symbol {
                    open.extend(antecedents);
                }
            }
        }
        passed
    }

    /// The functions, and the file, that `markNodeAssignments` is called for because they declare a variable whose
    /// assignments `checkIdentifier` asks for, and those that it may be called for.
    fn functions_with_marked_assignments(
        &self,
        file: FileId,
    ) -> (crate::util::FxHashSet<Node>, crate::util::FxHashSet<Node>) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let is_never_checked =
            |c: &Self, e: ExprId| bound.is_unchecked(e.idx()) || c.is_never_checked(hir[e].pos);
        let mut markers = Vec::new();
        for e in (0..hir.exprs.len()).map(|i| ExprId(i as u32)) {
            let symbol = bound.symbol_of_expr(e);
            if !matches!(hir[e].kind, ExprKind::Ident(_))
                || symbol.is_none()
                || is_never_checked(self, e)
                || bound.get_assignment_target_kind(hir, e) == AssignmentKind::Definite
            {
                continue;
            }
            if self.is_declared_without_initializer(file, e)
                || self.is_captured_with_outer_flow(file, symbol, e)
            {
                let may_come_early = !self.is_only_checked_in_its_turn(file, e);
                let depth = self.deferral_depth(file, e);
                markers.push((depth, hir[e].pos, symbol, may_come_early));
            }
        }
        // In the order of `checkSourceElements` and `checkDeferredNodes`. The query of a type can reach some of them earlier, and
        // can defer a node earlier.
        markers.shared_sort_unstable_by_key(|&(depth, pos, ..)| (depth, pos));
        let mut marked = crate::util::FxHashSet::default();
        let mut may_be_marked: crate::util::FxHashSet<_> = (markers.iter())
            .filter(|it| it.3)
            .filter_map(|it| self.function_that_declares(file, it.2))
            .collect();
        let first_deferred = markers.partition_point(|it| it.0 == 0);
        for (i, &(_, _, symbol, may_come_early)) in markers.iter().enumerate() {
            if i == first_deferred {
                let deferred = markers[i..].iter();
                may_be_marked
                    .extend(deferred.filter_map(|it| self.function_that_declares(file, it.2)));
            }
            let Some(function) = self.function_that_declares(file, symbol) else {
                continue;
            };
            // `lastAssignmentPos` may have been set by the walk of another function.
            let is_assigned_in = |functions: &_| {
                let mut assignments = bound.assignments_to(symbol).iter();
                assignments.any(|&(_, e)| super::flow::is_marked(hir, functions, hir.node(e)))
            };
            if !may_come_early && is_assigned_in(&marked) {
                continue;
            }
            may_be_marked.remove(&function);
            if !is_assigned_in(&may_be_marked) {
                marked.insert(function);
            }
            may_be_marked.insert(function);
        }
        (marked, may_be_marked)
    }

    /// The error `resolveEntityName` reports for `names`, which don't resolve. `meaning` is the meaning required of the
    /// last name.
    pub(super) fn report_unresolved_entity_name(
        &mut self,
        file: FileId,
        scope: ScopeId,
        names: Span<NameId>,
        meaning: SymFlags,
    ) {
        let hir = self.hir(file);
        let Some(first) = names.iter().next() else {
            return;
        };
        let (location, name) = (hir.node(first), hir[first].text);
        let meaning_of_first = if names.len() > 1 {
            SymFlags::NAMESPACE
        } else {
            meaning
        };
        let is_namespace = meaning_of_first == SymFlags::NAMESPACE;
        // `NodeIsMissing(name)`
        if name == known::empty {
            return;
        }
        match self.resolve(file, scope, name, meaning_of_first, true) {
            Ok(Some(_)) if names.len() > 1 => {
                self.check_qualified_name(file, scope, names, meaning)
            }
            Ok(Some(_)) => {}
            Err(error) => self.check_and_report_error_for_invalid_initializer(
                file,
                location,
                scope,
                name,
                meaning_of_first,
                error,
            ),
            Ok(None) => {
                let message = if is_namespace {
                    2503
                } else {
                    self.get_cannot_find_name_diagnostic_for_name(file, location, name)
                };
                self.on_failed_to_resolve_symbol(
                    file,
                    location,
                    scope,
                    name,
                    meaning_of_first,
                    message,
                );
            }
        }
    }

    /// `checkAndReportErrorForInvalidInitializer`: reports 2301 or 2844 if there's a `property`. Without one, reports
    /// `code`, one of the errors `Resolve` reports itself: 2302, 2467, 2562.
    fn check_and_report_error_for_invalid_initializer(
        &mut self,
        file: FileId,
        location: Node,
        scope: ScopeId,
        name: Atom,
        meaning: SymFlags,
        (code, property): (u32, MemberId),
    ) {
        if property.is_none() {
            self.error(file, location, code, &[]);
            return;
        }
        // `result == nil`
        let is_arguments_symbol = name == known::arguments
            && meaning.intersects(SymFlags::VARIABLE)
            && (self.bound(file)).is_in_function_with_arguments(self.hir(file), scope);
        if !is_arguments_symbol
            && self
                .files()
                .resolve_name(file, scope, name, meaning)
                .is_none()
            && self.check_and_report_error_for_missing_prefix(file, location, name)
        {
            return;
        }
        // `DeclarationNameToString`
        let hir = self.hir(file);
        let name_range =
            hir[property].name_pos as usize..self.end_of_member_name(file, property) as usize;
        let args = [
            Arg::Bytes(hir.text.get(name_range).unwrap_or_default()),
            Arg::Atom(name),
        ];
        self.error(file, location, code, &args);
    }

    /// `checkAndReportErrorForMissingPrefix`
    fn check_and_report_error_for_missing_prefix(
        &mut self,
        file: FileId,
        location: Node,
        name: Atom,
    ) -> bool {
        let hir = self.hir(file);
        if hir.kind(location) != Kind::Identifier
            || hir.text(location) != name
            || Self::is_type_reference_identifier(hir, location)
            || hir.is_in_type_query(location)
        {
            return false;
        }
        let container = hir.get_this_container(location);
        let mut at = container;
        while hir.parent(at).is_some() {
            if let Some(class) = hir.class_of(hir.parent(at)).some() {
                let class = self.class_sym(file, class);
                let constructor = self.type_of_symbol(class);
                if self.get_property_of_type(constructor, name).is_some() {
                    self.error(file, location, 2662, &[Arg::Atom(name), Arg::Sym(class)]);
                    return true;
                }
                if at == container && !hir.is_static(at) {
                    let instance = self.declared_type(class);
                    if self.get_property_of_type(instance, name).is_some() {
                        self.error(file, location, 2663, &[Arg::Atom(name)]);
                        return true;
                    }
                }
            }
            at = hir.parent(at);
        }
        false
    }

    /// `isTypeReferenceIdentifier`
    fn is_type_reference_identifier(hir: &hir::File, mut node: Node) -> bool {
        while hir.kind(hir.parent(node)) == Kind::QualifiedName {
            node = hir.parent(node);
        }
        hir.kind(hir.parent(node)) == Kind::TypeReference
    }

    /// `getCannotFindNameDiagnosticForName`
    pub(super) fn get_cannot_find_name_diagnostic_for_name(
        &self,
        file: FileId,
        node: Node,
        name: Atom,
    ) -> u32 {
        let (hir, text) = (self.hir(file), self.atoms().bytes(name));
        if let Some(&(with_all_types, otherwise)) = CANNOT_FIND_NAME_DIAGNOSTICS.get(text) {
            // `UsesWildcardTypes`: in that case there's nothing to add to `types`.
            let types = self.p.files.options.types.as_ref();
            return if types.is_some_and(|t| t.iter().any(|t| t == b"*")) {
                with_all_types
            } else {
                otherwise
            };
        }
        match hir.kind(hir.parent(node)) {
            Kind::CallExpression if text == b"await" => 2311,
            Kind::ShorthandPropertyAssignment => 18004,
            _ => 2304,
        }
    }

    /// `onFailedToResolveSymbol`. `scope` is the scope of `location`.
    pub(super) fn on_failed_to_resolve_symbol(
        &mut self,
        file: FileId,
        location: Node,
        scope: ScopeId,
        name: Atom,
        meaning: SymFlags,
        name_not_found_message: u32,
    ) {
        let (files, hir) = (self.files(), self.hir(file));
        if self.check_and_report_error_for_missing_prefix(file, location, name) {
            return;
        }
        let (start, end) = self.get_error_range_for_node(file, location);
        let at = (file, start, end);
        let (text, reported) = (self.atoms().bytes(name), Arg::Atom(name));
        if let NodeData::Expr(e) = hir.data(location)
            && self.check_and_report_error_for_extending_interface(file, e)
        {
            return;
        }
        let resolve_name = |c: &mut Self, meaning: SymFlags| {
            let found = c.resolve(file, scope, name, meaning, false);
            found.unwrap_or(None)
        };
        // `checkAndReportErrorForUsingTypeAsNamespace`
        if meaning == SymFlags::NAMESPACE
            && let Some(symbol) = resolve_name(self, SymFlags::TYPE.difference(SymFlags::NAMESPACE))
            && let Some(symbol) =
                files.resolve_alias_as_with(symbol, SymFlags::TYPE, &mut &mut *self)
            && files.flags(symbol).intersects(SymFlags::TYPE)
        {
            let parent = hir.parent(location);
            if let (Kind::QualifiedName, NodeData::Name(right)) =
                (hir.kind(parent), hir.data(parent.row()))
            {
                let (declared, right) = (self.declared_type(symbol), hir[right].text);
                if self.get_property_of_type(declared, right).is_some() {
                    self.error(file, parent, 2713, &[reported, Arg::Atom(right)]);
                    return;
                }
            }
            self.error_at(at, 2702, &[reported]);
            return;
        }
        let is_primitive = super::errors_enums_names::is_primitive_type_name(text);
        // `checkAndReportErrorForExportingPrimitiveType`
        if is_primitive && hir.kind(hir.parent(location)) == Kind::ExportSpecifier {
            self.error_at(at, 2661, &[reported]);
            return;
        }
        // `checkAndReportErrorForUsingNamespaceAsTypeOrValue`
        let (namespace, code) = if meaning.intersects(SymFlags::VALUE.difference(SymFlags::TYPE)) {
            (SymFlags::NAMESPACE_MODULE, 2708)
        } else {
            (SymFlags::MODULE, 2709)
        };
        if (code == 2708 || meaning.intersects(SymFlags::TYPE.difference(SymFlags::VALUE)))
            && let Some(symbol) = resolve_name(self, namespace)
            && self.resolved_flags(symbol).intersects(namespace)
        {
            if code == 2709 || !is_export_assignment_expression_name(hir, location) {
                self.error_at(at, code, &[reported]);
            }
            return;
        }
        // `checkAndReportErrorForUsingTypeAsValue`
        if meaning.intersects(SymFlags::VALUE) {
            if is_primitive {
                // `errorLocation.Parent.Parent`
                let clause = hir.parent(hir.parent(location));
                let code = if hir.kind(clause) != Kind::HeritageClause {
                    2693
                } else {
                    match (hir.kind(hir.parent(clause)), clause.part()) {
                        (Kind::InterfaceDeclaration, Some(Part::Extends)) => 2840,
                        (Kind::ClassDeclaration | Kind::ClassExpression, Some(Part::Extends)) => {
                            2863
                        }
                        (Kind::ClassDeclaration | Kind::ClassExpression, _) => 2864,
                        _ => return,
                    }
                };
                self.error_at(at, code, &[reported]);
                return;
            }
            if let Some(symbol) = resolve_name(self, SymFlags::TYPE.difference(SymFlags::VALUE)) {
                let flags = self.resolved_flags(symbol);
                if flags.intersects(SymFlags::TYPE) && !flags.intersects(SymFlags::VALUE) {
                    if is_export_assignment_expression_name(hir, location) {
                        return;
                    }
                    // `isES2015OrLaterConstructorName`
                    if matches!(
                        text,
                        b"Promise" | b"Symbol" | b"Map" | b"WeakMap" | b"Set" | b"WeakSet"
                    ) {
                        self.error_at(at, 2585, &[reported]);
                    } else if self.maybe_mapped_type(file, location, symbol) {
                        let parameter = if text == b"K" { "P" } else { "K" };
                        self.error_at(at, 2690, &[reported, Arg::Text(parameter)]);
                    } else {
                        self.error_at(at, 2693, &[reported]);
                    }
                    return;
                }
            }
        }
        // `checkAndReportErrorForUsingValueAsType`
        if meaning.intersects(SymFlags::TYPE.difference(SymFlags::NAMESPACE)) {
            // `argumentsSymbol`, which isn't in any table, is a property.
            let flags = if name == known::arguments
                && (self.bound(file)).is_in_function_with_arguments(hir, scope)
            {
                Some(SymFlags::PROPERTY)
            } else {
                resolve_name(self, SymFlags::VALUE.difference(SymFlags::TYPE)).and_then(|symbol| {
                    if self.files().flags(symbol).contains(SymFlags::ALIAS) {
                        self.flags_of_alias_target(symbol)
                    } else {
                        Some(self.files().flags(symbol))
                    }
                })
            };
            if flags.is_some_and(|it| it != SymFlags::all() && !it.intersects(SymFlags::NAMESPACE))
            {
                self.error_at(at, 2749, &[reported]);
                return;
            }
        }
        // `DeclarationNameToString`: keeps the escapes as written in the source text.
        let raw_name = hir
            .text
            .get(at.1 as usize..at.2 as usize)
            .filter(|raw_name| {
                bun_core::strings::contains_char(raw_name, b'\\')
                    && hir.kind(location) == Kind::Identifier
                    && hir.text(location) == name
            });
        let declaration_name = raw_name.map_or(reported, Arg::Bytes);
        let diagnostic = self.name_not_found_diagnostic(
            Some((file, scope)),
            at,
            declaration_name,
            name,
            meaning,
            name_not_found_message,
        );
        self.add_diagnostic(diagnostic);
    }

    /// The end of `onFailedToResolveSymbol`, which is all that runs without an `errorLocation`. Reports the missing
    /// library, a spelling suggestion, or `name_not_found_message`. `location` is the file and the scope of
    /// `errorLocation`, and `at` is its error range.
    pub(super) fn name_not_found_diagnostic(
        &mut self,
        location: Option<(FileId, ScopeId)>,
        at: super::related::FileSpan,
        declaration_name: Arg<'_>,
        name: Atom,
        meaning: SymFlags,
        name_not_found_message: u32,
    ) -> Reported {
        // `getSuggestedLibForNonExistentName`
        if let Some(&lib) = SUGGESTED_LIBS.get(self.atoms().bytes(name)) {
            let args = [declaration_name, Arg::Bytes(lib)];
            return self.new_diagnostic(at, name_not_found_message, &args);
        }
        // `getSuggestedSymbolForNonexistentSymbol`
        self.resolving_aliases_in_reach.push(self.stack.len());
        let suggested = spelling_suggestion_in_scope(self, location, name, meaning);
        self.resolving_aliases_in_reach.pop();
        let Some((suggestion, leads_to_export)) = suggested else {
            return self.new_diagnostic(at, name_not_found_message, &[declaration_name]);
        };
        let (suggestion, declared) = match suggestion {
            // `suggestion.ValueDeclaration`, which a symbol that only refers to an export symbol doesn't have.
            SpellingSuggestion::Symbol(sym) if leads_to_export => (Arg::Sym(sym), None),
            SpellingSuggestion::Symbol(sym) => (Arg::Sym(sym), self.span_of_value_declaration(sym)),
            SpellingSuggestion::Word(word) => (Arg::Text(word), None),
        };
        let code = if meaning == SymFlags::NAMESPACE {
            2833
        } else {
            2552
        };
        let mut diagnostic = self.new_diagnostic(at, code, &[declaration_name, suggestion]);
        if let Some(declared) = declared {
            diagnostic.add_related_info(self.new_diagnostic(declared, 2728, &[suggestion]));
        }
        diagnostic
    }

    /// `checkAndReportErrorForExtendingInterface`
    pub(super) fn check_and_report_error_for_extending_interface(
        &mut self,
        file: FileId,
        error_location: ExprId,
    ) -> bool {
        let hir = self.hir(file);
        let Some(expression) = self.get_entity_name_for_extending_interface(file, error_location)
        else {
            return false;
        };
        // `resolveEntityName(expression, SymbolFlagsInterface, ignoreErrors)`
        let (mut names, mut first) = (Vec::new(), expression);
        while let ExprKind::Dot { obj, name, .. } = hir.checked_kind(first) {
            names.push(name);
            first = obj;
        }
        // `NodeIsMissing`
        let ExprKind::Ident(name) = hir[first].kind else {
            return false;
        };
        names.push(name);
        names.reverse();
        let scope = self.enclosing_scope_of_expr(file, first);
        let interface = SymFlags::INTERFACE;
        let found = self.files().resolve_entity(file, scope, &names, interface);
        if found.is_none_or(|found| !self.resolved_flags(found).contains(interface)) {
            return false;
        }
        let range_of = |e: ExprId| (self.start_of(file, e), self.end_of_expr(file, e));
        let ((from, to), (start, end)) = (range_of(expression), range_of(error_location));
        let text = self.source_text(file, from, to);
        self.error_at((file, start, end), 2689, &[Arg::Bytes(&text)]);
        true
    }

    /// `getEntityNameForExtendingInterface`. An `ExpressionWithTypeArguments` is what a class
    /// extends, or an instantiation expression.
    pub(super) fn get_entity_name_for_extending_interface(
        &self,
        file: FileId,
        mut node: ExprId,
    ) -> Option<ExprId> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        loop {
            if !matches!(
                hir.checked_kind(node),
                ExprKind::Ident(_) | ExprKind::Dot { .. }
            ) || is_parenthesized(hir, node)
            {
                return None;
            }
            match bound.parent_of_expr(node) {
                Parent::Expr(parent) if parent.is_some() => match hir.checked_kind(parent) {
                    ExprKind::Dot { .. } => node = parent,
                    ExprKind::Instantiation { .. } => break,
                    _ => return None,
                },
                Parent::ClassExtends(_) => break,
                _ => return None,
            }
        }
        is_entity_name_expression(hir, node).then_some(node)
    }

    /// `getSymbolFlags`. Empty for an alias that doesn't resolve.
    fn resolved_flags(&mut self, sym: Sym) -> SymFlags {
        let flags = self.get_symbol_flags(sym);
        if flags == SymFlags::all() {
            SymFlags::empty()
        } else {
            flags
        }
    }
}

/// `isExportAssignmentExpressionName`: true if `node` is the first name of the entity name that `export =` or
/// `export default` exports.
fn is_export_assignment_expression_name(hir: &hir::File, mut node: Node) -> bool {
    let is_bare = |node| !matches!(hir.data(node), NodeData::Expr(e) if is_parenthesized(hir, e));
    while is_bare(node) && hir.kind(hir.parent(node)) == Kind::PropertyAccessExpression {
        node = hir.parent(node);
    }
    let parent = hir.parent(node);
    is_bare(node) && hir.kind(parent) == Kind::ExportAssignment && hir.expression(parent) == node
}

/// Codes that aren't reported in a file with parse diagnostics (`hasParseDiagnostics`). Only for diagnostics that
/// aren't the parser's own.
fn is_grammar_error(code: u32) -> bool {
    errors_js::GRAMMAR_ERRORS.binary_search(&code).is_ok()
        || matches!(
            code,
            // The parser also reports these codes. The checker reports them through
            // `grammarErrorOnNode` and similar functions.
            1003 | 1005 | 1110 | 1142 | 1206 | 1433 | 1453 | 8038
                // The message reaches `grammarErrorOnNode` and similar functions through a variable
                // or a parameter, or is added under `!hasParseDiagnostics`.
                | 1009 | 1013 | 1025 | 1091 | 1103..=1105 | 1115 | 1116 | 1162 | 1165 | 1166 | 1168..=1170 | 1184 | 1188..=1190
                | 1231..=1235 | 1244 | 1253 | 1255 | 1258 | 1263 | 1264 | 1276 | 1308 | 1309 | 1375 | 1378 | 1431 | 1432 | 1473
                | 1474 | 1497 | 2206 | 2207 | 2404 | 2483 | 2852..=2854 | 17019 | 17020
                // `checkContextualIdentifier`, `checkPrivateIdentifier` (binder)
                | 1212..=1214 | 1262 | 1359 | 18012
        )
}

/// True if an `export as namespace` statement that has modifiers starts at `start`.
fn is_before_namespace_export(hir: &hir::File, start: u32) -> bool {
    hir.modifiers_of_stmts.iter().any(|of| {
        matches!(hir[of.0].kind, StmtKind::ExportAsNamespace(_)) && hir[of.0].start == start
    })
}

bun_core::comptime_string_map! {
    /// `getFeatureMap`: the names that each standard library version introduced, mapped to the library of the name's
    /// first entry.
    static SUGGESTED_LIBS: &'static [u8] = {
        b"Array" => b"es2015",
        b"Iterator" => b"es2015",
        b"IteratorConstructor" => b"es2026",
        b"RawJSON" => b"es2026",
        b"JSON" => b"es2026",
        b"AsyncIterator" => b"es2015",
        b"ArrayBuffer" => b"es2024",
        b"Atomics" => b"es2017",
        b"SharedArrayBuffer" => b"es2017",
        b"AsyncIterable" => b"es2018",
        b"AsyncIterableIterator" => b"es2018",
        b"AsyncGenerator" => b"es2018",
        b"AsyncGeneratorFunction" => b"es2018",
        b"RegExp" => b"es2015",
        b"RegExpConstructor" => b"es2025",
        b"Reflect" => b"es2015",
        b"ArrayConstructor" => b"es2015",
        b"ObjectConstructor" => b"es2015",
        b"NumberConstructor" => b"es2015",
        b"Math" => b"es2015",
        b"Map" => b"es2015",
        b"MapConstructor" => b"es2024",
        b"Set" => b"es2015",
        b"PromiseConstructor" => b"es2015",
        b"Symbol" => b"es2015",
        b"WeakMap" => b"es2015",
        b"WeakSet" => b"es2015",
        b"String" => b"es2015",
        b"StringConstructor" => b"es2015",
        b"DateTimeFormat" => b"es2017",
        b"Promise" => b"es2015",
        b"RegExpMatchArray" => b"es2018",
        b"RegExpExecArray" => b"es2018",
        b"Intl" => b"es2018",
        b"NumberFormat" => b"es2018",
        b"SymbolConstructor" => b"es2020",
        b"DataView" => b"es2020",
        b"BigInt" => b"es2020",
        b"RelativeTimeFormat" => b"es2020",
        b"Int8Array" => b"es2022",
        b"Uint8Array" => b"es2022",
        b"Uint8ClampedArray" => b"es2022",
        b"Int16Array" => b"es2022",
        b"Uint16Array" => b"es2022",
        b"Int32Array" => b"es2022",
        b"Uint32Array" => b"es2022",
        b"Float16Array" => b"es2025",
        b"Float32Array" => b"es2022",
        b"Float64Array" => b"es2022",
        b"BigInt64Array" => b"es2020",
        b"BigUint64Array" => b"es2020",
        b"Error" => b"es2022",
        b"ErrorConstructor" => b"es2026",
        b"Uint8ArrayConstructor" => b"es2026",
        b"DisposableStack" => b"esnext",
        b"AsyncDisposableStack" => b"esnext",
        b"Date" => b"esnext",
    };
}

bun_core::comptime_string_map! {
    /// `getCannotFindNameDiagnosticForName`: the code with `UsesWildcardTypes`, and the code without.
    static CANNOT_FIND_NAME_DIAGNOSTICS: (u32, u32) = {
        b"document" => (2584, 2584),
        b"console" => (2584, 2584),
        b"$" => (2581, 2592),
        b"beforeEach" => (2582, 2593),
        b"describe" => (2582, 2593),
        b"suite" => (2582, 2593),
        b"it" => (2582, 2593),
        b"test" => (2582, 2593),
        b"process" => (2580, 2591),
        b"require" => (2580, 2591),
        b"Buffer" => (2580, 2591),
        b"module" => (2580, 2591),
        b"NodeJS" => (2580, 2591),
        b"Bun" => (2867, 2868),
        b"Map" => (2583, 2583),
        b"Set" => (2583, 2583),
        b"Promise" => (2583, 2583),
        b"Symbol" => (2583, 2583),
        b"WeakMap" => (2583, 2583),
        b"WeakSet" => (2583, 2583),
        b"Iterator" => (2583, 2583),
        b"AsyncIterator" => (2583, 2583),
        b"SharedArrayBuffer" => (2583, 2583),
        b"Atomics" => (2583, 2583),
        b"AsyncIterable" => (2583, 2583),
        b"AsyncIterableIterator" => (2583, 2583),
        b"AsyncGenerator" => (2583, 2583),
        b"AsyncGeneratorFunction" => (2583, 2583),
        b"BigInt" => (2583, 2583),
        b"Reflect" => (2583, 2583),
        b"BigInt64Array" => (2583, 2583),
        b"BigUint64Array" => (2583, 2583),
    };
}

/// True if `GetSpellingSuggestion` would suggest `candidate` for `name` if it were the only candidate.
pub(crate) fn is_close(name: &[u8], candidate: &[u8]) -> bool {
    // FOR SPEED: this is its first test, and most candidates fail it. Every name in scope is tested for every name that
    // isn't found.
    if name.is_ascii() {
        let maximum_length_difference = 2.max((name.len() as f64 * 0.34) as usize);
        if candidate.len().abs_diff(name.len()) > maximum_length_difference {
            return false;
        }
    }
    let only = std::iter::once(candidate);
    get_spelling_suggestion(name, only, get_candidate_name, |a, b| a.cmp(b)).is_some()
}

/// `getCandidateName`: empty for a module's name and for a name that starts with `InternalSymbolNamePrefix`.
fn get_candidate_name(name: &[u8]) -> &[u8] {
    match name {
        [b'"' | 0xFE, ..] => &[],
        name => name,
    }
}

// ───────────────────────────── message arguments ─────────────────────────────

/// `DeclarationNameToString`, `TokenText`: the name or the word at `start`.
fn word_at(c: &Checker<'_, '_>, file: FileId, start: u32) -> Vec<u8> {
    c.source_text(file, start, c.end_of_name_at(file, start))
}

/// A spelling suggestion for an unresolved name.
#[derive(Copy, Clone)]
pub(crate) enum SpellingSuggestion {
    Symbol(Sym),
    /// A suggestion without a declaration: the name of a primitive type, `undefined`, `globalThis`.
    Word(&'static str),
}

/// `compareSymbols`, `compareNodes`: the sort key of `sym`'s first declaration, in the form that
/// `position_in_program_order` returns.
fn sort_key_of_first_declaration(files: &Files, sym: Sym) -> Option<(bool, u32, u32)> {
    let (file, decl) = files.decls_of(sym).first().copied()?;
    let pos = files.start_of_declaration(file, decl);
    Some((
        !files.module(file).is_lib(),
        files.index_in_program(file),
        pos,
    ))
}

/// `getSpellingSuggestionForName`
pub(super) fn get_spelling_suggestion_for_name<'a>(
    files: &Files,
    name: &[u8],
    candidates: impl Iterator<Item = (&'a [u8], SpellingSuggestion)>,
) -> Option<SpellingSuggestion> {
    let sort_key = |suggestion: SpellingSuggestion| match suggestion {
        SpellingSuggestion::Symbol(sym) => sort_key_of_first_declaration(files, sym),
        SpellingSuggestion::Word(_) => None,
    };
    // `compareSymbols`
    let compare = |a: (&'a [u8], SpellingSuggestion), b: (&'a [u8], SpellingSuggestion)| {
        match (sort_key(a.1), sort_key(b.1)) {
            (Some(a), Some(b)) => a.cmp(&b),
            (a, b) => b.is_some().cmp(&a.is_some()),
        }
        .then_with(|| a.0.cmp(b.0))
    };
    get_spelling_suggestion(name, candidates, |c| get_candidate_name(c.0), compare).map(|c| c.1)
}

/// `getSuggestedSymbolForNonexistentSymbol`, plus a flag that's true if the suggestion was found among the locals of
/// the module or namespace block that exports it. `declareModuleMember`: the local there is a symbol that only refers
/// to the export symbol.
fn spelling_suggestion_in_scope(
    c: &mut Checker<'_, '_>,
    location: Option<(FileId, ScopeId)>,
    name: Atom,
    meaning: SymFlags,
) -> Option<(SpellingSuggestion, bool)> {
    let files = c.files();
    let name = (name, c.atoms().bytes(name));
    let among_globals = std::mem::take(&mut c.suggestions_among_globals);
    // `try_resolve_alias` returns `None` for an alias in progress.
    let is_cacheable =
        c.alias_targets_in_progress.is_empty() && !c.is_any_alias_target_in_progress();
    let suggested = files.suggested_symbol_for_nonexistent_symbol(
        location,
        name,
        meaning,
        &mut &mut *c,
        match is_cacheable {
            true => SuggestionGlobals::Cached(&among_globals),
            false => SuggestionGlobals::Searched,
        },
    );
    c.suggestions_among_globals = among_globals;
    // `Resolve` returns nil where the name can't be used.
    suggested.ok().flatten()
}

/// The queries `getSuggestionForSymbolNameLookup` makes about a table's symbols.
pub(crate) trait SuggestionLookup: crate::program::EntityNameLookup {
    /// `tryResolveAlias(candidate).Flags`, or `None` for nil.
    fn try_resolve_alias(&mut self, candidate: Sym) -> Option<SymFlags>;
}

impl SuggestionLookup for &mut Checker<'_, '_> {
    fn try_resolve_alias(&mut self, candidate: Sym) -> Option<SymFlags> {
        self.try_resolve_alias_ex(candidate, false)
    }
}

impl Checker<'_, '_> {
    /// `try_resolve_alias`. `asks_for_type`: request the type of an `import a = b.c` that resolves to nothing, so that a
    /// target that depends on the alias itself is found to be circular.
    fn try_resolve_alias_ex(&mut self, candidate: Sym, asks_for_type: bool) -> Option<SymFlags> {
        let files = self.files();
        // `findResolutionCycleStartIndex(symbol, TypeSystemPropertyNameAliasTarget) >= 0`
        if self.alias_targets_in_progress.contains(&candidate) {
            return None;
        }
        if let Some(i) = self.alias_target_in_progress(candidate) {
            // What's in progress above it would depend on `candidate` if it had been entered from elsewhere.
            self.close_cycle(i);
            return None;
        }
        self.note_name_in_export(candidate);
        // Same as in `get_symbol_flags`: the symbol tables have the target, unless types are needed.
        if let Some(target) = files.resolve_alias(candidate)
            && !files.has_symbol_to_combine(candidate)
        {
            return Some(files.flags(target));
        }
        Some(match self.resolve_alias(candidate) {
            AliasTarget::Symbol(target) => files.flags(target),
            AliasTarget::Property(..) => match self.property_of_alias(candidate) {
                Some(&Prop {
                    source: PropSource::Symbol(member),
                    ..
                }) => files.flags(member),
                _ => SymFlags::PROPERTY,
            },
            AliasTarget::Unknown => {
                let is_import_equals = || match files.decls_of(candidate)[..] {
                    [(_, decl)] => matches!(decl, Decl::ImportEquals(_)),
                    _ => matches!(
                        files.declaration_of_alias_symbol(candidate),
                        Some((_, Decl::ImportEquals(_)))
                    ),
                };
                // The tree of another file may have been freed.
                let is_in_task = self.task.file == Some(candidate.file);
                if is_in_task && self.has_import_equals.0 != candidate.file {
                    let has_any = !self.bound(candidate.file).import_equals_scope.is_empty();
                    self.has_import_equals = (candidate.file, has_any);
                }
                // `tryGetQualifiedNameAsValue` evaluates the members of an enum that doesn't export the name.
                let is_of_enum = || {
                    let (file, bound) = (candidate.file, self.bound(candidate.file));
                    match files.decls_of(candidate)[..] {
                        [(of, Decl::ImportEquals(i))] if of == file => {
                            match self.hir(file)[i].target {
                                ImportEqualsTarget::Entity(names) if !names.is_empty() => {
                                    let scope = bound.import_equals_scope[i.idx()];
                                    let name = self.hir(file)[names.at(0)].text;
                                    let found = (files.resolve_name(
                                        file,
                                        scope,
                                        name,
                                        SymFlags::NAMESPACE,
                                    ))
                                    .filter(|_| scope.is_some());
                                    found.is_some_and(|it| {
                                        files.flags(it).intersects(SymFlags::ENUM)
                                    })
                                }
                                _ => false,
                            }
                        }
                        _ => false,
                    }
                };
                if asks_for_type && is_import_equals()
                    || is_in_task && self.has_import_equals.1 && is_of_enum()
                {
                    let _ = self.type_of_symbol(candidate);
                }
                self.check_target_of_alias_symbol(candidate);
                files.flags(files.unknown_symbol)
            }
        })
    }
}

/// The sorted positions of what another file may evaluate in a JavaScript file, whichever function it's in. See `PrivateBodies`.
///
/// An assignment comes with its symbol if a constructor has given that a literal before. Unless the constructor takes it back, the
/// type comes from there alone, which is certain once it's resolved.
fn declarations_that_escape(hir: &hir::File, bound: &crate::bind::Bound) -> Vec<(u32, SymbolId)> {
    let exceptions = crate::types::PrivateBodies::exceptions(hir);
    let mut found: Vec<_> = exceptions.map(|pos| (pos, SymbolId::NONE)).collect();
    for symbol in (0..bound.symbols.len() as u32).map(SymbolId) {
        let mut initialized = SymbolId::NONE;
        for &decl in bound.symbol(symbol).decls {
            let (Decl::ModuleExports(e)
            | Decl::ExportsProperty(e)
            | Decl::Expando(e)
            | Decl::ThisProperty(e)) = decl
            else {
                continue;
            };
            found.push((hir[e].pos, initialized));
            // Assignments with computed names share a symbol until they are bound late.
            if let (Decl::ThisProperty(_), ExprKind::Assign { target, value, .. }) =
                (decl, hir[e].kind)
                && let ExprKind::Dot { .. } = hir[target].kind
            {
                // `getWidenedTypeForAssignmentDeclaration` stops at the first one with an annotation.
                if hir.jsdoc_type(JsDocTypeOwner::Assign(e)).is_some() {
                    break;
                }
                if let ExprKind::Number(_) | ExprKind::String(_) | ExprKind::True | ExprKind::False =
                    hir[value].kind
                    && hir.kind(hir.get_this_container(hir.node(e))) == Kind::Constructor
                {
                    initialized = symbol;
                }
            }
        }
    }
    found.sort_by_u32(|it| it.0);
    found
}

/// The lookup of `resolve_aliases_in_reach`.
/// - `.1`: the aliases that have been resolved.
struct AliasesInReach<'a, 'p, 's>(&'a mut Checker<'p, 's>, Vec<Sym>);

impl crate::program::EntityNameLookup for AliasesInReach<'_, '_, '_> {
    fn get_symbol(&mut self, table_symbol: Option<Sym>, meaning: SymFlags) -> Option<Sym> {
        self.0.get_symbol(table_symbol, meaning)
    }

    fn resolve_alias(&mut self, alias: Sym) -> Option<Sym> {
        crate::program::EntityNameLookup::resolve_alias(&mut self.0, alias)
    }
}

impl SuggestionLookup for AliasesInReach<'_, '_, '_> {
    fn try_resolve_alias(&mut self, candidate: Sym) -> Option<SymFlags> {
        if self.1.contains(&candidate) {
            return None;
        }
        self.0.try_resolve_alias_ex(candidate, true)
    }
}

/// Caches the results of `getSuggestionForSymbolNameLookup`. A program that lacks its test framework's types looks up
/// the same few names thousands of times, from everywhere in a file.
#[derive(Default)]
pub(crate) struct SuggestionCache {
    /// In `globals`, by `meaning` and by the name's text.
    among_globals: FxHashMap<u32, FxHashMap<Vec<u8>, Option<SpellingSuggestion>>>,
    /// In a scope's locals, by the scope, `meaning` and the name.
    among_locals: FxHashMap<(FileId, ScopeId, u32, Atom), Option<SpellingSuggestion>>,
}

pub(crate) type SuggestionsAmongGlobals = std::cell::RefCell<SuggestionCache>;

/// How `suggested_symbol_for_nonexistent_symbol` looks in `globals`.
#[derive(Copy, Clone)]
pub(crate) enum SuggestionGlobals<'a> {
    /// And caches what it finds, there and in every other table. Only if `try_resolve_alias` is a pure function of its
    /// argument.
    Cached(&'a SuggestionsAmongGlobals),
    Searched,
    /// With what is known of the other tables, and where to add what is found in them.
    Skipped(Option<(&'a SuggestionsAmongGlobals, &'a SuggestionsAmongGlobals)>),
}

impl Files<'_> {
    /// `getSuggestedSymbolForNonexistentSymbol`, plus a flag that's true if the result is among the locals of a block
    /// that exports it.
    /// - `location`: the node's file and scope. `None` is nil, so only `globals` is searched.
    /// - `text`: the text of `name`, which may be a task-local atom.
    /// - `Err`: see `resolve_with`.
    pub(crate) fn suggested_symbol_for_nonexistent_symbol(
        &self,
        location: Option<(FileId, ScopeId)>,
        (name, text): (Atom, &[u8]),
        meaning: SymFlags,
        symbols: &mut dyn SuggestionLookup,
        in_globals: SuggestionGlobals<'_>,
    ) -> Result<Option<(SpellingSuggestion, bool)>, (u32, MemberId)> {
        let files = self;
        let among_globals = match in_globals {
            SuggestionGlobals::Cached(among_globals) => Some(among_globals),
            SuggestionGlobals::Searched | SuggestionGlobals::Skipped(_) => None,
        };
        let among_locals = match in_globals {
            SuggestionGlobals::Cached(among_globals) => Some((among_globals, among_globals)),
            SuggestionGlobals::Searched => None,
            SuggestionGlobals::Skipped(among_locals) => among_locals,
        };
        let (mut word, mut is_among_locals) = (None, false);
        // `getSuggestionForSymbolNameLookup`
        let lookup = &mut |table: SymbolTable, table_entry: Option<Sym>, meaning: SymFlags| {
            is_among_locals = matches!(table, SymbolTable::Locals(..));
            if let Some(found) = symbols.get_symbol(table_entry, meaning) {
                return Some(found);
            }
            // `GetSpellingSuggestion` first gets each candidate's name, then computes its edit distance.
            let is_candidate =
                |&(_, sym): &(Atom, Sym)| files.is_spelling_candidate(sym, meaning, &mut *symbols);
            let named = |(candidate, sym): (Atom, Sym)| {
                (
                    files.atoms.bytes_inline(candidate),
                    SpellingSuggestion::Symbol(sym),
                )
            };
            let suggestion = match table {
                SymbolTable::Locals(file, scope) => {
                    let (hir, bound) = (files.hir(file), files.bound(file));
                    // tsgo doesn't put the name of a function or class expression in any symbol table. `Resolve`
                    // compares it directly.
                    let is_in_table = |&&(_, id): &&(Atom, crate::bind::SymbolId)| match bound
                        .symbol(id)
                        .decls
                        .first()
                    {
                        Some(&Decl::Fn(f)) => hir[f].kind != FnKind::Expr,
                        Some(&Decl::Class(c)) => {
                            !matches!(bound.class_owner[c.idx()], ClassOwner::Expr(_))
                        }
                        _ => true,
                    };
                    let s = &bound.scopes[scope.idx()];
                    // `IsGlobalSourceFile`: a script's declarations are globals.
                    if s.kind == ScopeKind::File && s.symbol.is_none() {
                        return None;
                    }
                    // `KindInferType`: it has no table either. `Resolve` compares the name directly.
                    if s.kind == ScopeKind::InferConstraint {
                        return None;
                    }
                    let key = (file, scope, meaning.bits(), name);
                    let known = among_locals
                        .and_then(|(known, _)| known.borrow().among_locals.get(&key).copied());
                    known.unwrap_or_else(|| {
                        let locals = bound.table(s.locals).iter().filter(is_in_table);
                        let locals =
                            locals.map(|&(candidate, id)| (candidate, files.sym(file, id)));
                        let locals = locals.filter(is_candidate).map(named);
                        let suggestion = get_spelling_suggestion_for_name(files, text, locals);
                        if let Some((_, found)) = among_locals {
                            found.borrow_mut().among_locals.insert(key, suggestion);
                        }
                        suggestion
                    })
                }
                SymbolTable::Exports(container) => get_spelling_suggestion_for_name(
                    files,
                    text,
                    files
                        .each_export_in_table(container)
                        .filter(is_candidate)
                        .map(named),
                ),
                SymbolTable::Globals if let SuggestionGlobals::Skipped(_) = in_globals => None,
                SymbolTable::Globals
                    if let Some(known) = among_globals.and_then(|it| {
                        let known = it.borrow();
                        known.among_globals.get(&meaning.bits())?.get(text).copied()
                    }) =>
                {
                    known
                }
                SymbolTable::Globals => {
                    // `getPrimitiveTypeAliasSuggestions`. `undefinedSymbol` is an entry of `globals`.
                    let primitives: [(&'static str, Atom); 6] = [
                        ("string", known::String),
                        ("number", known::Number),
                        ("boolean", known::Boolean),
                        ("object", known::Object),
                        ("bigint", known::BigInt),
                        ("symbol", known::Symbol),
                    ];
                    let words = primitives
                        .into_iter()
                        .filter(|&(_, wrapper)| {
                            meaning.intersects(SymFlags::TYPE_ALIAS)
                                && files.globals.contains_key(wrapper)
                        })
                        .map(|(primitive, _)| primitive)
                        .chain(
                            meaning
                                .intersects(SymFlags::VARIABLE)
                                .then_some("undefined"),
                        )
                        .map(|word| (word.as_bytes(), SpellingSuggestion::Word(word)));
                    let globals = files.globals.iter().copied();
                    let suggestion = get_spelling_suggestion_for_name(
                        files,
                        text,
                        globals.filter(is_candidate).map(named).chain(words),
                    );
                    if let Some(among_globals) = among_globals {
                        let mut known = among_globals.borrow_mut();
                        let suggestions_for_meaning =
                            known.among_globals.entry(meaning.bits()).or_default();
                        suggestions_for_meaning.insert(text.to_vec(), suggestion);
                    }
                    suggestion
                }
            };
            match suggestion? {
                SpellingSuggestion::Symbol(sym) => Some(sym),
                SpellingSuggestion::Word(suggestion) => {
                    word = Some(suggestion);
                    None
                }
            }
        };
        let found = match location {
            Some((file, scope)) => files.resolve_with(file, scope, name, meaning, false, lookup),
            None => Ok(lookup(
                SymbolTable::Globals,
                files.globals.get(name).copied(),
                meaning,
            )),
        };
        if let Some(word) = word {
            return Ok(Some((SpellingSuggestion::Word(word), false)));
        }
        let Some(sym) = found? else {
            return Ok(None);
        };
        let declared = files.symbol(sym);
        let leads_to_export = is_among_locals
            && declared.export_symbol.is_some()
            && !declared.flags.intersects(SymFlags::VALUE);
        Ok(Some((SpellingSuggestion::Symbol(sym), leads_to_export)))
    }

    /// `getCandidateName` of `getSpellingSuggestionForName`
    fn is_spelling_candidate(
        &self,
        sym: Sym,
        meaning: SymFlags,
        symbols: &mut dyn SuggestionLookup,
    ) -> bool {
        let flags = self.flags(sym);
        flags.intersects(meaning)
            || flags.contains(SymFlags::ALIAS)
                && symbols
                    .try_resolve_alias(sym)
                    .is_some_and(|target| target.intersects(meaning))
    }
}

/// `node.End()` of the `ExpressionWithTypeArguments` that `class` extends, or 0 if unknown.
pub(super) fn end_of_extends(c: &Checker<'_, '_>, file: FileId, class: &Class) -> u32 {
    if class.extends_args.is_empty() {
        return c.end_of_expr(file, class.extends);
    }
    let text = &c.hir(file).text;
    let mut at = skip_trivia(text, c.end_of_type_args(file, class.extends_args) as usize);
    if text.get(at) == Some(&b',') {
        at = skip_trivia(text, at + 1);
    }
    if text.get(at) == Some(&b'>') {
        at as u32 + 1
    } else {
        0
    }
}

/// `entityNameToString`
fn entity_name_text(c: &Checker<'_, '_>, file: FileId, e: ExprId) -> Vec<u8> {
    match c.hir(file).checked_kind(e) {
        ExprKind::Dot { obj, name, .. } => {
            cat!(entity_name_text(c, file, obj), b".", c.atoms().bytes(name))
        }
        ExprKind::Ident(name) => c.atom_text(name),
        ExprKind::This => b"this".to_vec(),
        _ => Vec::new(),
    }
}

/// `TokenToString` of the operator of `a op b`, or of `a op= b`.
pub(super) fn operator_text(op: BinOp, is_assignment: bool) -> Vec<u8> {
    let text: &[u8] = match op {
        BinOp::Add => b"+",
        BinOp::Sub => b"-",
        BinOp::Mul => b"*",
        BinOp::Div => b"/",
        BinOp::Rem => b"%",
        BinOp::Pow => b"**",
        BinOp::Shl => b"<<",
        BinOp::Shr => b">>",
        BinOp::UShr => b">>>",
        BinOp::BitAnd => b"&",
        BinOp::BitOr => b"|",
        BinOp::BitXor => b"^",
        BinOp::Lt => b"<",
        BinOp::Le => b"<=",
        BinOp::Gt => b">",
        BinOp::Ge => b">=",
        BinOp::EqEq => b"==",
        BinOp::NotEq => b"!=",
        BinOp::EqEqEq => b"===",
        BinOp::NotEqEq => b"!==",
        BinOp::In => b"in",
        BinOp::Instanceof => b"instanceof",
        BinOp::And => b"&&",
        BinOp::Or => b"||",
        BinOp::Nullish => b"??",
        BinOp::Comma => b",",
    };
    if is_assignment {
        cat!(text, b"=")
    } else {
        text.to_vec()
    }
}

/// The relation an operator requires between the types of its two operands.
type Related = fn(&mut Checker<'_, '_>, TypeId, TypeId) -> bool;

/// `bothAreBigIntLike`
pub(super) fn both_are_bigint_like(c: &mut Checker<'_, '_>, left: TypeId, right: TypeId) -> bool {
    c.is_assignable(left, TypeId::BIGINT) && c.is_assignable(right, TypeId::BIGINT)
}

/// `closeEnoughKind`: true if `+` plausibly accepts the two operand types.
pub(super) fn may_be_added(c: &mut Checker<'_, '_>, left: TypeId, right: TypeId) -> bool {
    [left, right].into_iter().all(|t| {
        c.is_any(t)
            || t == TypeId::UNKNOWN
            || c.is_assignable(t, TypeId::NUMBER)
            || c.is_assignable(t, TypeId::BIGINT)
            || c.is_assignable(t, TypeId::STRING)
    })
}

/// True if `<`, `<=`, `>` and `>=` accept the two operand types.
pub(super) fn can_be_ordered(c: &mut Checker<'_, '_>, left: TypeId, right: TypeId) -> bool {
    if c.is_any(left) || c.is_any(right) {
        return true;
    }
    let numeric = c.union(&[TypeId::NUMBER, TypeId::BIGINT]);
    let (l, r) = (
        c.is_assignable(left, numeric),
        c.is_assignable(right, numeric),
    );
    l && r || !l && !r && c.are_comparable(left, right)
}

/// `isTypeEqualityComparableTo`, in either direction.
pub(super) fn can_be_equal(c: &mut Checker<'_, '_>, left: TypeId, right: TypeId) -> bool {
    let nullable = |t: TypeId| t.is_null() || t.is_undefined();
    nullable(left) || nullable(right) || c.are_comparable(left, right)
}

// ───────────────────────────── operators ─────────────────────────────

impl Checker<'_, '_> {
    /// `isGlobalNaN`
    fn is_global_nan(&mut self, file: FileId, e: ExprId) -> bool {
        let ExprKind::Ident(name) = self.hir(file)[e].kind else {
            return false;
        };
        self.atoms().bytes(name) == b"NaN" && {
            let global = self.files().global(name, SymFlags::VALUE);
            global.is_some() && self.symbol_of_identifier(file, e, name) == global
        }
    }

    /// The types of the two operands of an operator whose result type doesn't depend on them, checked left to right.
    pub(super) fn check_operands(
        &mut self,
        file: FileId,
        left: ExprId,
        right: ExprId,
    ) -> (TypeId, TypeId) {
        let (l, r) = (
            self.type_of_expr(file, left),
            self.type_of_expr(file, right),
        );
        (l, r)
    }

    /// `checkInExpression`
    pub(super) fn check_in_expression(
        &mut self,
        file: FileId,
        left: ExprId,
        right: ExprId,
        left_type: TypeId,
        right_type: TypeId,
    ) {
        let hir = self.hir(file);
        match hir[left].kind {
            // `#x in v`: the left operand is a name, resolved in the enclosing classes, not a value. A name that none
            // of them declares is reported as missing on the right operand's type, unmodified.
            ExprKind::PrivateIdentifier(name) if !is_parenthesized(hir, left) => {
                if !self.bound(file).private_class.contains_key(&left)
                    && self.enclosing_classes(file, left).next().is_some()
                {
                    let start = hir[left].pos;
                    let is_unchecked_js = self.is_unchecked_js_suggestion(file, left, right_type);
                    let missing = NonexistentProperty {
                        access: left,
                        name,
                        containing: right_type,
                        is_unchecked_js,
                    };
                    if let Some(diagnostic) =
                        self.nonexistent_property_error((file, start), missing)
                    {
                        self.add_diagnostic(diagnostic);
                    }
                    // A frame may drop the diagnostic.
                    self.non_existent_properties.remove(&(file, left));
                }
            }
            _ => {
                let key = self.check_non_null_type(file, left, left_type);
                let expected = self.union(&[TypeId::STRING, TypeId::NUMBER, TypeId::SYMBOL]);
                let at = self.span_of_parenthesized_expr(file, left);
                self.check_type_assignable_to(key, expected, Some(at), None);
            }
        }
        let object = self.check_non_null_type(file, right, right_type);
        let at = self.span_of_parenthesized_expr(file, right);
        if self.check_type_assignable_to(object, TypeId::OBJECT, Some(at), None)
            && has_empty_object_intersection(self, right_type)
        {
            self.error_at(at, 2638, &[Arg::Type(right_type)]);
        }
    }

    /// `getErrorRangeForNode` of `e`, excluding enclosing parentheses.
    pub(super) fn span_of_expr(&self, file: FileId, e: ExprId) -> (FileId, u32, u32) {
        (
            file,
            self.error_start_inside_parentheses(file, e),
            self.error_end_inside_parentheses(file, e),
        )
    }

    /// `getErrorRangeForNode` of `e`, including its enclosing parentheses.
    pub(super) fn span_of_parenthesized_expr(&self, file: FileId, e: ExprId) -> (FileId, u32, u32) {
        (
            file,
            self.error_start_of(file, e),
            self.error_end_of(file, e),
        )
    }

    /// `errorAndMaybeSuggestAwait`
    pub(super) fn error_and_maybe_suggest_await(
        &mut self,
        at: (FileId, u32, u32),
        maybe_missing_await: bool,
        code: u32,
        args: &[Arg<'_>],
    ) {
        let did_you_forget = self.new_diagnostic(at, 2773, &[]);
        let diagnostic = self.error_at(at, code, args);
        if maybe_missing_await {
            diagnostic.add_related_info(did_you_forget);
        }
    }

    /// `reportOperatorErrorUnless`
    pub(super) fn report_operator_error_unless(
        &mut self,
        file: FileId,
        e: ExprId,
        op: BinOp,
        left: TypeId,
        right: TypeId,
        types_are_compatible: Related,
    ) {
        if !types_are_compatible(self, left, right) {
            self.report_operator_error(file, e, op, left, right, Some(types_are_compatible));
        }
    }

    /// `reportOperatorError` for `e`, which is `a op b` or `a op= b`: 2365, 2367. `left` and `right` are the operand
    /// types, and `is_related` is the relation they fail.
    pub(super) fn report_operator_error(
        &mut self,
        file: FileId,
        e: ExprId,
        op: BinOp,
        left: TypeId,
        right: TypeId,
        is_related: Option<Related>,
    ) {
        let (mut effective_left, mut effective_right) = (left, right);
        let mut would_work_with_await = false;
        if let Some(is_related) = is_related {
            would_work_with_await =
                match (self.awaited_no_alias(left), self.awaited_no_alias(right)) {
                    (Some(l), Some(r)) if (l, r) != (left, right) => is_related(self, l, r),
                    _ => false,
                };
            if !would_work_with_await {
                // `getBaseTypesIfUnrelated`
                let (left_base, right_base) =
                    (self.base_of_literal(left), self.base_of_literal(right));
                if !is_related(self, left_base, right_base) {
                    (effective_left, effective_right) = (left_base, right_base);
                }
            }
        }
        let (left, right) = self.type_names_for_error_display(effective_left, effective_right);
        let at = self.span_of_expr(file, e);
        if matches!(
            op,
            BinOp::EqEq | BinOp::NotEq | BinOp::EqEqEq | BinOp::NotEqEq
        ) {
            let args = [Arg::Bytes(&left), Arg::Bytes(&right)];
            self.error_and_maybe_suggest_await(at, would_work_with_await, 2367, &args);
            return;
        }
        let is_assignment = matches!(self.hir(file)[e].kind, ExprKind::Assign { .. });
        let operator = operator_text(op, is_assignment);
        let args = [Arg::Bytes(&operator), Arg::Bytes(&left), Arg::Bytes(&right)];
        self.error_and_maybe_suggest_await(at, would_work_with_await, 2365, &args);
    }

    /// `checkNaNEquality`: 2845.
    pub(super) fn check_nan_equality(
        &mut self,
        file: FileId,
        e: ExprId,
        is_equality: bool,
        left: ExprId,
        right: ExprId,
    ) {
        let (is_left_nan, is_right_nan) = (
            self.is_global_nan(file, left),
            self.is_global_nan(file, right),
        );
        if !is_left_nan && !is_right_nan {
            return;
        }
        let hir = self.hir(file);
        let location = if is_left_nan { right } else { left };
        // `IsEntityNameExpression(SkipParentheses(location))`
        let name = if matches!(hir[location].kind, ExprKind::Ident(_))
            || is_property_access_entity_name_expression(hir, location)
        {
            entity_name_text(self, file, location)
        } else {
            b"...".to_vec()
        };
        let not: &[u8] = if is_equality { b"" } else { b"!" };
        let suggestion = cat!(not, b"Number.isNaN(", name, b")");
        let at = self.span_of_parenthesized_expr(file, location);
        let did_you_mean = self.new_diagnostic(at, 1369, &[Arg::Bytes(&suggestion)]);
        let always = if is_equality { "false" } else { "true" };
        let diagnostic = self.error_at(self.span_of_expr(file, e), 2845, &[Arg::Text(always)]);
        if !(is_left_nan && is_right_nan) {
            diagnostic.add_related_info(did_you_mean);
        }
    }

    /// `getSuggestedBooleanOperator`: 2447 for `&`, `|` or `^` between two booleans. It's reported on the operator. The
    /// HIR doesn't store the operator's position, so it's found as the token before the right operand.
    pub(super) fn report_boolean_operands(
        &mut self,
        file: FileId,
        e: ExprId,
        op: BinOp,
        right: ExprId,
    ) {
        let hir = self.hir(file);
        let operator = operator_text(op, matches!(hir[e].kind, ExprKind::Assign { .. }));
        let suggested = match op {
            BinOp::BitAnd => "&&",
            BinOp::BitOr => "||",
            _ => "!==",
        };
        let found = start_of_token_before(&hir.text, self.start_of(file, right), &operator);
        let at = match found {
            Some(start) => (file, start, start + operator.len() as u32),
            None => self.span_of_token(file, self.start_inside_parentheses(file, e)),
        };
        self.error_at(at, 2447, &[Arg::Bytes(&operator), Arg::Text(suggested)]);
    }

    /// 6807 through `errorOrSuggestion`: an error in an enum member's initializer, a suggestion anywhere else.
    pub(super) fn check_shift_count(
        &mut self,
        file: FileId,
        e: ExprId,
        op: BinOp,
        left: ExprId,
        right: ExprId,
    ) {
        // `evaluateEnumMember` reports its own errors.
        let rhs_eval = self.constant_value(file, right);
        let is_error = matches!(self.bound(file).parent_of_expr(e), Parent::EnumInit(m) if self.hir(file)[m].init == e);
        if (is_error || self.captures_suggestions())
            && let Some(EnumValue::Number(bits)) = rhs_eval
            && f64::from_bits(bits).abs() >= 32.0
        {
            let is_assignment = matches!(self.hir(file)[e].kind, ExprKind::Assign { .. });
            let left_text = self.source_text(
                file,
                self.start_of(file, left),
                self.end_of_expr(file, left),
            );
            let operator = operator_text(op, is_assignment);
            let count = crate::atom::number_to_string(f64::from_bits(bits) % 32.0);
            let args = [
                Arg::Bytes(&left_text),
                Arg::Bytes(&operator),
                Arg::Bytes(&count),
            ];
            let diagnostic = self.new_diagnostic(self.span_of_expr(file, e), 6807, &args);
            self.add_error_or_suggestion(is_error, diagnostic);
        }
    }

    /// `checkForDisallowedESSymbolOperand`: 2469. `e` is `left op right` or `left op= right`.
    pub(super) fn check_for_disallowed_es_symbol_operand(
        &mut self,
        file: FileId,
        e: ExprId,
        op: BinOp,
        left: ExprId,
        right: ExprId,
        l: TypeId,
        r: TypeId,
    ) -> bool {
        let may_be_symbol = |c: &mut Self, t| {
            c.maybe_type_of_kind_considering_base_constraint(t, tf::ES_SYMBOL_LIKE)
        };
        let offending = if may_be_symbol(self, l) {
            left
        } else if may_be_symbol(self, r) {
            right
        } else {
            return true;
        };
        let at = self.span_of_parenthesized_expr(file, offending);
        let is_assignment = matches!(self.hir(file)[e].kind, ExprKind::Assign { .. });
        self.error_at(at, 2469, &[Arg::Bytes(&operator_text(op, is_assignment))]);
        false
    }

    /// `checkArithmeticOperandType`. Returns true if the operand type is valid.
    pub(super) fn check_arithmetic_operand_type(
        &mut self,
        file: FileId,
        operand: ExprId,
        ty: TypeId,
        code: u32,
        is_await_valid: bool,
    ) -> bool {
        // Most operands are numbers.
        if self.is_number_like(ty) {
            return true;
        }
        let numeric = self.union(&[TypeId::NUMBER, TypeId::BIGINT]);
        if self.is_assignable(ty, numeric) {
            return true;
        }
        // `getAwaitedTypeOfPromise`
        let awaited = if is_await_valid {
            self.thenable_value(ty)
                .and_then(|promised| self.awaited_or_none(promised))
        } else {
            None
        };
        let maybe_missing_await =
            awaited.is_some_and(|awaited| self.is_assignable(awaited, numeric));
        let at = self.span_of_parenthesized_expr(file, operand);
        self.error_and_maybe_suggest_await(at, maybe_missing_await, code, &[]);
        false
    }

    /// `checkReferenceExpression`
    pub(super) fn check_reference_expression(
        &mut self,
        file: FileId,
        e: ExprId,
        invalid_reference: u32,
        invalid_optional_chain: u32,
    ) -> bool {
        let hir = self.hir(file);
        let Some(code) = super::errors_operators::invalid_reference_code(
            hir,
            e,
            invalid_reference,
            invalid_optional_chain,
        ) else {
            return true;
        };
        self.early_error_on_node(file, hir.child(e), code, &[]);
        false
    }

    /// `headMessage` of `checkAssignmentOperator`. The property is looked up in the type of the object itself, so an
    /// object that's possibly `undefined` or `null` has no such property. It's looked up by `left.Name().Text()`, which
    /// isn't the name a private member is stored under.
    pub(super) fn exact_optional_head_message(
        &mut self,
        file: FileId,
        left: ExprId,
        right_type: TypeId,
    ) -> Option<u32> {
        let hir = self.hir(file);
        let ExprKind::Dot { obj, name, .. } = hir.checked_kind(left) else {
            return None;
        };
        if !self.p.files.options.exact_optional_property_types
            || is_parenthesized(hir, left)
            || is_private_name_at(hir, hir.name_pos(left))
            || !self.maybe_type_of_kind(right_type, tf::UNDEFINED)
        {
            return None;
        }
        let object = self.type_of_expr(file, obj);
        let target = self.type_of_property_of_type(object, name)?;
        self.is_exact_optional_property_mismatch(right_type, target)
            .then_some(2412)
    }

    /// `checkAssignmentOperator` for `left op= right`: 2364 2779, or 2322 2412 if `right_type` isn't assignable to the
    /// target. `left_type` is `checkExpression(left)`, with `null` and `undefined` removed for an arithmetic operator.
    /// `right_type` is the assigned type, which for such an operator is its result type.
    pub(super) fn check_assignment_operator(
        &mut self,
        file: FileId,
        op: BinOp,
        left: ExprId,
        right: ExprId,
        left_type: TypeId,
        right_type: TypeId,
    ) {
        let hir = self.hir(file);
        // `checkPropertyAccessExpression(left, CheckModeNormal, true /*writeOnly*/)` checks `left` a second time.
        let left_type = match hir.checked_kind(left) {
            ExprKind::Dot { .. } if !is_parenthesized(hir, left) => {
                self.check_expression_again(file, left)
            }
            _ => left_type,
        };
        // A setter may accept a wider type than the getter returns: `checkPropertyAccessExpression` with `writeOnly`,
        // which `(a.b) += c` doesn't reach, and `AccessFlagsWriting`.
        let property = match hir.checked_kind(left) {
            ExprKind::Dot { obj, name, .. } if !is_parenthesized(hir, left) => Some((obj, name)),
            ExprKind::Index { obj, index, .. } => match hir[index].kind {
                ExprKind::String(name) => Some((obj, name)),
                _ => None,
            },
            _ => None,
        };
        let mut expected = left_type;
        if !self.is_error_type(left_type)
            && let Some((obj, name)) = property
        {
            let object = self.type_of_expr(file, obj);
            let object = self.non_null_type(object);
            let (read, write_type) = (
                self.type_of_property(object, name),
                self.write_type_of_property(object, name),
            );
            if let Some(write_type) = write_type
                && read != Some(write_type)
            {
                expected = write_type;
                // `checkPropertyAccessExpression` ends with `getFlowTypeOfAccessExpression`.
                if let ExprKind::Dot { .. } = hir.checked_kind(left) {
                    let prop = self.get_property_of_type(object, name).map(|found| found.0);
                    let right = (file, hir.name_pos(left), hir[left].end);
                    let target = self.target_kind(file, left);
                    expected = self.get_flow_type_of_access_expression(
                        file, left, prop, write_type, right, target,
                    );
                }
            }
        }
        if !self.check_reference_expression(file, left, 2364, 2779) {
            return;
        }
        let head_message = self.exact_optional_head_message(file, left, right_type);
        // `AssignmentKindDefinite` uses the target's declared type. For a target that's read first, a literal type is
        // replaced by its base type: `checkIdentifier`, `getFlowTypeOfAccessExpression`.
        if !matches!(op, BinOp::And | BinOp::Or | BinOp::Nullish) {
            expected = self.base_of_literal(expected);
        }
        let at = self.span_of_parenthesized_expr(file, left);
        self.check_type_assignable_to_and_optionally_elaborate(
            right_type,
            expected,
            Some(at),
            Some((file, right)),
            false,
            head_message,
            None,
        );
    }

    /// `getBaseTypeOfLiteralTypeForComparison`: `1` and `2` are compared as numbers, and an enum member as the string
    /// or number it is, regardless of the enum's other members.
    pub(super) fn base_for_comparison(&mut self, ty: TypeId) -> TypeId {
        self.map_type(ty, |c, m| match c.data(m) {
            TypeData::StringLit { .. }
            | TypeData::Template { .. }
            | TypeData::StringMapping { .. }
            | TypeData::EnumLit {
                value: EnumValue::String(_),
                ..
            } => TypeId::STRING,
            TypeData::NumberLit { .. }
            | TypeData::EnumLit {
                value: EnumValue::Number(_),
                ..
            }
            | TypeData::Enum { .. } => TypeId::NUMBER,
            TypeData::BigIntLit { .. } => TypeId::BIGINT,
            TypeData::BoolLit { .. } => TypeId::BOOLEAN,
            _ => m,
        })
    }

    /// `checkNonNullType`: the type of `node` with `null` and `undefined` removed, which aren't allowed here.
    pub(super) fn check_non_null_type(&mut self, file: FileId, node: ExprId, ty: TypeId) -> TypeId {
        self.check_non_null_type_with_reporter(ty, |c, error| {
            // Without `strictNullChecks` TypeScript still refuses `null` and `undefined` themselves.
            if c.files.options.strict_null_checks && !c.reports_null_checks(file) {
                return;
            }
            let (at, code, name) = c.object_possibly_null_error(file, node, error);
            let args: Vec<Arg> = name.iter().map(|name| Arg::Bytes(name)).collect();
            c.error_at(at, code, &args);
        })
    }

    /// `reportObjectPossiblyNullOrUndefinedError`, and the error `checkNonNullTypeWithReporter` reports for `unknown`.
    /// Returns the span, the code (18050, 18046 to 18049, 2531 to 2533 or 2571), and the name argument.
    fn object_possibly_null_error(
        &self,
        file: FileId,
        node: ExprId,
        error: super::flow::NonNullError,
    ) -> ((FileId, u32, u32), u32, Option<Vec<u8>>) {
        use super::flow::NonNullError;
        let hir = self.hir(file);
        let is_name = self.is_entity_name(file, node);
        let code = match error {
            NonNullError::IsUnknown if is_name => 18046,
            NonNullError::IsUnknown => 2571,
            NonNullError::IsPossibly { undefined, null } => match hir[node].kind {
                // `(null)` and `(undefined)` are parenthesized expressions.
                ExprKind::Null if !is_parenthesized(hir, node) => 18050,
                ExprKind::Ident(known::undefined) if is_name => 18050,
                _ => match (is_name, undefined, null) {
                    (true, true, true) => 18049,
                    (true, true, false) => 18048,
                    (true, false, _) => 18047,
                    (false, true, true) => 2533,
                    (false, true, false) => 2532,
                    (false, false, _) => 2531,
                },
            },
        };
        let name = match code {
            18050 if matches!(hir[node].kind, ExprKind::Null) => Some(b"null".to_vec()),
            18046..=18050 => Some(entity_name_text(self, file, node)),
            _ => None,
        };
        (self.span_of_parenthesized_expr(file, node), code, name)
    }

    /// True for a name short enough to be quoted in the message: `IsEntityNameExpression(node)`,
    /// `len(entityNameToString(node)) < 100`. In a type query `a.b` is a qualified name, which doesn't count, and
    /// `this` is an Identifier.
    fn is_entity_name(&self, file: FileId, e: ExprId) -> bool {
        let hir = self.hir(file);
        let is_name = if self.bound(file).is_in_type_query(e) {
            matches!(hir[e].kind, ExprKind::Ident(_) | ExprKind::This) && !is_parenthesized(hir, e)
        } else {
            is_entity_name_expression(hir, e)
        };
        is_name && entity_name_text(self, file, e).len() < 100
    }

    /// Start of `e` in the source, including its enclosing parentheses.
    pub(super) fn start_of(&self, file: FileId, e: ExprId) -> u32 {
        start_of(self.hir(file), e)
    }

    /// Start of `e`, excluding parentheses that enclose all of it.
    pub(super) fn start_inside_parentheses(&self, file: FileId, e: ExprId) -> u32 {
        start_inside_parentheses(self.hir(file), e)
    }

    /// `GetErrorRangeForNode` for a declaration.
    pub(super) fn error_range_of_declaration(
        &self,
        file: FileId,
        decl: Decl,
    ) -> Option<(u32, u32)> {
        let hir = self.hir(file);
        // The source text of the default library and of JSON isn't stored, so an end can't be computed.
        if hir.text.is_empty() {
            let start = self.declaration_name_start(file, decl)?;
            return Some((start, start));
        }
        let node = hir.node(decl);
        (node.is_some()).then(|| self.get_error_range_for_node(file, node))
    }
}

impl Files<'_> {
    /// `declaration.Loc`, or `None` if the HIR doesn't store it.
    pub(crate) fn loc_of_declaration(&self, file: FileId, decl: Decl) -> Option<hir::TextRange> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        match decl {
            Decl::EnumMember(member) => Some(hir[member].loc),
            Decl::Member(member) => Some(hir[member].loc),
            Decl::ParameterProperty(parameter) => Some(hir[parameter].loc),
            Decl::Var(pat) | Decl::Param(pat) | Decl::Require(pat) => {
                match bound.pat_parent[pat.idx()] {
                    PatParent::Param(parameter) => Some(hir[parameter].loc),
                    PatParent::Var(declaration) => Some(hir[declaration].loc),
                    _ => None,
                }
            }
            _ => Some(hir[self.statement_of_declaration(file, decl)?].loc),
        }
    }

    /// The statement node of `decl`.
    pub(crate) fn statement_of_declaration(&self, file: FileId, decl: Decl) -> Option<StmtId> {
        let hir = self.hir(file);
        match hir.data(hir.node(decl)) {
            NodeData::Stmt(statement) => Some(statement),
            _ => None,
        }
    }

    /// `GetTokenPosOfNode` for a declaration: the position of its first token, including decorators and modifiers.
    pub(crate) fn start_of_declaration(&self, file: FileId, decl: Decl) -> u32 {
        let (hir, bound) = (self.hir(file), self.bound(file));
        match decl {
            Decl::Var(pat) | Decl::Param(pat) | Decl::Require(pat) => {
                match bound.pat_parent[pat.idx()] {
                    PatParent::Param(parameter) => hir[parameter].pos,
                    PatParent::Prop(_, element) => hir[element].pos,
                    PatParent::Elem(_, element) => hir[element].start,
                    PatParent::Var(_) | PatParent::None => hir[pat].pos,
                }
            }
            Decl::Fn(function) => hir[function].start,
            Decl::Class(class) => hir[class].start,
            Decl::Interface(interface) => hir[hir[interface].stmt].start,
            Decl::Alias(alias) => hir[hir[alias].stmt].start,
            Decl::Enum(enumeration) => hir[hir[enumeration].stmt].start,
            Decl::EnumMember(member) => hir[member].pos,
            Decl::Module(module) => hir[hir[module].stmt].start,
            Decl::TypeParam(parameter) => hir[parameter].start,
            Decl::ImportDefault(import) => hir[import].clause_start,
            Decl::ImportNamespace(import) => hir[import].namespace_start,
            Decl::ImportSpec(specifier) => hir[specifier].start,
            Decl::ImportEquals(import) => hir[hir[import].stmt].start,
            Decl::ExportSpec(specifier) => hir[specifier].start,
            Decl::ExportStarAs(statement)
            | Decl::ExportExpr(statement)
            | Decl::UmdGlobal(statement) => match hir[statement].kind {
                StmtKind::ExportStar { star_pos, .. } => star_pos,
                _ => hir[statement].start,
            },
            Decl::ModuleExports(e)
            | Decl::ExportsProperty(e)
            | Decl::Expando(e)
            | Decl::ThisProperty(e)
            | Decl::ObjectLiteral(e) => start_inside_parentheses(hir, e),
            Decl::Member(member) => hir[member].start,
            Decl::ParameterProperty(parameter) => hir[parameter].pos,
            Decl::Property(property) => hir[property].start,
            Decl::TypeLiteral(node) => hir[node].pos,
            Decl::File | Decl::CommonJsVariable => 0,
        }
    }
}

// ───────────────────────────── assignment targets ─────────────────────────────

impl Checker<'_, '_> {
    /// `isAssignmentToReadonlyEntity(expr, symbol, getAssignmentTargetKind(expr))`. `expr` is the access `obj.name` or
    /// `obj[name]`.
    pub(super) fn is_assignment_to_readonly_entity(
        &mut self,
        file: FileId,
        expr: ExprId,
        obj: ExprId,
        symbol: &Prop,
    ) -> bool {
        let (hir, bound, files) = (self.hir(file), self.bound(file), self.files());
        if !self.is_assignment_target(file, expr) {
            return false;
        }
        // `getResolvedSymbol(SkipParentheses(expr.Expression()))`
        let expression_symbol = match hir[obj].kind {
            ExprKind::Ident(name) => self.symbol_of_identifier(file, obj, name),
            _ => None,
        };
        // "CommonJS module.exports is never readonly"
        if expression_symbol.is_some_and(|it| files.flags(it).contains(SymFlags::MODULE_EXPORTS)) {
            return false;
        }
        if self.is_readonly_symbol(symbol) {
            // "Allow assignments to readonly properties within constructors of the same class declaration."
            if let Some(&PropSource::Symbol(property)) = Self::value_declaration(symbol)
                && self
                    .flags_of_property(property)
                    .contains(SymFlags::PROPERTY)
                && matches!(hir[obj].kind, ExprKind::This)
                && !is_parenthesized(hir, obj)
                && let Container::Fn(ctor) =
                    self.get_control_flow_container(file, bound.parent_of_expr(expr))
                && hir[ctor].kind == FnKind::Constructor
                && let FnOwner::Member(constructor) = bound.fns[ctor.idx()].owner
                && let Some((declared_in, value_declaration)) = files.value_declaration(property)
            {
                let class = bound.member_owner[constructor.idx()];
                let is_writeable_symbol = match value_declaration {
                    // `isLocalPropertyDeclaration`
                    Decl::Member(member) => {
                        declared_in == file && bound.member_owner[member.idx()] == class
                    }
                    // `isLocalParameterProperty`
                    Decl::ParameterProperty(parameter) => {
                        declared_in == file && bound.param_fn[parameter.idx()] == ctor
                    }
                    // `isLocalThisPropertyAssignment`. `isLocalThisPropertyAssignmentConstructorFunction` looks for a
                    // symbol whose parent's declaration is a constructor, and there's no such symbol
                    // (`getThisClassAndSymbolTable`).
                    Decl::ThisProperty(_) => {
                        let parent = files.symbol_parent(property);
                        let parent = parent.and_then(|parent| files.value_declaration(parent));
                        matches!(class, MemberOwner::Class(class)
                            if parent == Some((file, Decl::Class(class))))
                    }
                    _ => false,
                };
                return !is_writeable_symbol;
            }
            return true;
        }
        // "references through namespace import should be readonly". `resolvedSymbol` is the local symbol, which a
        // namespace import shares with an exported declaration of the same name.
        let local = match hir[obj].kind {
            ExprKind::Ident(name)
                if !hir.imports.is_empty()
                    && expression_symbol.is_some_and(|it| files.parent_of_symbol(it).is_some()) =>
            {
                files.resolve_name(
                    file,
                    self.enclosing_scope_of_expr(file, obj),
                    name,
                    SymFlags::VALUE | SymFlags::EXPORT_VALUE,
                )
            }
            _ => None,
        };
        local.or(expression_symbol).is_some_and(|it| {
            files.flags(it).contains(SymFlags::ALIAS)
                && matches!(
                    files.declaration_of_alias_symbol(it),
                    Some((_, Decl::ImportNamespace(_)))
                )
        })
    }
}
