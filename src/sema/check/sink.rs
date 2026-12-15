//! `ast.Diagnostic`, and `DiagnosticsCollection` for all the tasks of a program.
//!
//! Every diagnostic belongs either to the task or to a query.
//! - One reported with no query in progress, by a pass of `check_file`, belongs to the task and is
//!   reported.
//! - One reported inside a query belongs to the query. A hit on the query's entry reports nothing,
//!   but several tasks may each have evaluated the query. The first task that commits a diagnostic
//!   under the query reports. Diagnostics that later tasks commit under it are dropped
//!   (`Program::publish_reported`). That's decided for each file it reports in.
//!
//! `add_diagnostic` pushes onto `Checker::reported`. A frame's diagnostics are the suffix from
//! `QueryFrame::reported_from`. `Checker::leave` calls `settle_reported` for them:
//! - If the result is final, they move to `Task::diagnostics`, tagged with the query.
//! - If the result depends on a cycle, a trial or a rejected query (`drops_reported`), they're
//!   dropped. The next evaluation reports them again. Under a frame that drops its own, they stay until that frame is
//!   settled: `keep_type_of_returned_expression_in_cycle` can make it final, and then they're what tsc reports. Those of
//!   a resolution that's resolved again after the cycle don't stay (`cache_provisionally`).
//!   If a loop that's being analyzed is part of the cycle there's no such evaluation, and they stay.
//! - If the result depends on an incomplete flow-loop type (`taint_from`), they stay and belong to
//!   the enclosing frame.
//!
//! A commit moves a task's diagnostics to their files' buffers (`Sink`). `Program::finish_file`
//! reads a file's buffer after the last task has ended.
//!
//! Diagnostics that belong to the task and are located in the file of its `check_file` stay in
//! `reported` until `check_file` ends, then go to `finish_file`.
//!
//! An `addDeferredDiagnostic` callback whose message prints a type is a `Reported` too, with
//! `Reported::deferred` in place of the arguments. So it belongs to the task or to a query, and is
//! dropped with a frame, like a diagnostic. `call_deferred_diagnostics` creates the message.
//!
//! A diagnostic that leaves its task is settled (`Checker::settled`): every field that only its
//! file's HIR can provide has been filled in. The HIR of a file that nothing imports is freed at
//! the end of its task, and `finish_file` doesn't read any HIR.

use super::aot::{DiagnosticClass, DiagnosticSubject};
use super::commit::CommitPoint;
use super::explain::NOWHERE;
use super::related::FileSpan;
use super::*;
use crate::content_mapper::ExternalDiagnostic;
use crate::util::SharedSort;
use crate::verify::Problem;
use bun_threading::Guarded;

/// `args ...any` of `NewDiagnostic` and `reportError`.
#[derive(Copy, Clone)]
pub(super) enum Arg<'a> {
    /// `TypeToString`
    Type(TypeId),
    /// `symbolToString`
    Sym(Sym),
    /// `symbolToString` of a property.
    Prop(&'a Prop<'a>),
    /// `signatureToString`
    Sig(SigId),
    Atom(Atom),
    Number(usize),
    Bytes(&'a [u8]),
    Text(&'a str),
    /// A path in the checker's format, printed with `displayed_path`.
    Path(&'a [u8]),
}

/// A message's arguments, already printed.
pub(super) type Args = Box<[Box<[u8]>]>;

/// For callers that still print the arguments themselves. Remove it with its last caller, since a
/// diagnostic now takes `&[Arg]`.
pub(super) fn held(args: Vec<impl Into<Vec<u8>>>) -> Args {
    (args.into_iter().map(|arg| arg.into().into())).collect()
}

/// A number as printed in a message.
pub(super) fn number_text(number: usize) -> Vec<u8> {
    bun_core::fmt::itoa(&mut bun_core::fmt::ItoaBuf::new(), number).to_vec()
}

/// `maxSerializationLevel`
pub(super) const MAX_SERIALIZATION_LEVEL: u32 = 2;

/// Where the error is reported depends on which file computes a type first: a limit, a cycle, or an awaited union.
pub fn is_reported_once(code: u32) -> bool {
    matches!(
        code,
        1058 | 1062 | 1320..=1322 | 2321 | 2589 | 2590 | 2716 | 2799 | 2800 | 2859 | 5114 | 5115
    ) || is_circularity_error(code)
}

/// True if only a resolution cycle reports `code`.
pub fn is_circularity_error(code: u32) -> bool {
    matches!(
        code,
        2303 | 2310 | 2313 | 2456 | 2502 | 2506 | 2577 | 2615 | 4109 | 4110 | 7022 | 7023 | 7024
    )
}

/// A check has met something that only the first one to get there meets, like an error that `is_reported_once`, whether it's
/// reported or not. The checks of later files find the result.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct Encounter {
    pub visited: FileId,
    /// Where it is.
    pub file: FileId,
    /// Of what it is. An edit to another place in `file` doesn't change it.
    pub hash: u64,
    start: u32,
}

/// `ast.Diagnostic`
#[derive(Clone, PartialEq, Eq, Debug)]
pub(super) struct Reported {
    pub(super) file: FileId,
    pub(super) start: u32,
    /// Until `finish_file`, 0 means the end of the token at `start`. `NO_LENGTH` means an empty
    /// span at `start`.
    pub(super) end: u32,
    pub(super) code: u32,
    pub(super) class: DiagnosticClass,
    pub(super) subject: DiagnosticSubject,
    pub(super) args: Args,
    pub(super) message_chain: Vec<Reported>,
    pub(super) related_information: Vec<Reported>,
    /// `CategorySuggestion`
    pub(super) is_suggestion: bool,
    /// `SkippedOnNoEmit`
    pub(super) skipped_on_no_emit: bool,
    /// Once settled, the start of the `@ts-ignore` or `@ts-expect-error` directive that suppresses
    /// it, or `NO_DIRECTIVE`.
    pub(super) directive: u32,
    /// Once settled, the value of `is_bare` before `end` was filled in.
    pub(super) was_bare: bool,
    /// It was reported by the check of a node other than the one it points at:
    /// `checkUnusedIdentifiers` for the container of a declaration, `resolveAlias` for a reference.
    /// It's kept even in a range that `checkSourceFile` never visits.
    pub(super) by_another_node: bool,
    /// It isn't reported if the check of an earlier file got there first and dropped it. See
    /// `Program::errors_met_by_earlier_files`.
    pub(super) is_dropped_by_first: bool,
    /// Set for an `addDeferredDiagnostic` callback that hasn't been called yet. `args` is then
    /// empty.
    pub(super) deferred: Option<Deferred>,
    /// `Source() != ""`: a content mapper wrote it. `args` are its text and its source, and its span is in the original
    /// text.
    pub(super) is_external: bool,
}

/// What an `addDeferredDiagnostic` callback captures besides the error node.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum Deferred {
    TypeNotIterable(TypeNotIterable),
    NonexistentProperty(NonexistentProperty),
}

/// The arguments the callback of `checkPropertyAccessExpressionOrQualifiedName` passes to
/// `reportNonexistentProperty`. The error node is the name.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) struct NonexistentProperty {
    /// The `a.b`.
    pub(super) access: ExprId,
    pub(super) name: Atom,
    pub(super) containing: TypeId,
    pub(super) is_unchecked_js: bool,
}

/// The arguments a `getIterationTypesOfIterableWorker` callback passes to
/// `reportTypeNotIterableError` along with the error node.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) struct TypeNotIterable {
    pub(super) ty: TypeId,
    pub(super) allows_async: bool,
    /// The error node is the iterated expression of a `for..of`.
    pub(super) is_for_of_expression: bool,
}

/// Why `checkSourceFile` doesn't check an expression that something else has checked.
#[derive(Copy, Clone)]
pub(super) enum CheckedOnce {
    /// `checkExpressionCached` stores the type of an expression around it, or it's in the callee of a resolved call.
    Always,
    /// It's in an argument of this call. `checkDeferredNode` checks the arguments again if no overload fits.
    UnlessCallFails(ExprId),
}

pub(super) const NO_DIRECTIVE: u32 = u32::MAX;

impl Reported {
    /// `NewDiagnostic` for a message without arguments.
    pub(super) fn bare(at: (FileId, u32, u32), code: u32) -> Reported {
        Reported::new(at, code, Args::default())
    }

    /// `NewDiagnostic` with already printed arguments.
    pub(super) fn new(at: (FileId, u32, u32), code: u32, args: Args) -> Reported {
        Reported {
            file: at.0,
            start: at.1,
            end: at.2,
            code,
            class: DiagnosticClass::of_code(code),
            subject: DiagnosticSubject::None,
            args,
            message_chain: Vec::new(),
            related_information: Vec::new(),
            is_suggestion: false,
            skipped_on_no_emit: false,
            directive: NO_DIRECTIVE,
            was_bare: false,
            by_another_node: false,
            is_dropped_by_first: false,
            deferred: None,
            is_external: false,
        }
    }

    /// `NewExternalDiagnostic`
    pub(super) fn external(file: FileId, d: &ExternalDiagnostic) -> Reported {
        let end = match d.end > d.start {
            true => d.end,
            false => hir::Diagnostic::NO_LENGTH,
        };
        let args = [&d.text[..], &d.source].map(Box::from);
        Reported {
            is_external: true,
            ..Reported::new((file, d.start, end), d.code as u32, args.into())
        }
    }

    /// Converts `problem`, which is about the file as a whole, to a diagnostic at the start of `file`.
    pub(super) fn at_start_of_file(file: FileId, problem: &Problem) -> Reported {
        let held = |args: &[Vec<u8>]| args.iter().map(|arg| arg.as_slice().into()).collect();
        let at = (file, 0, hir::Diagnostic::NO_LENGTH);
        let mut reported = Reported::new(at, problem.code, held(&problem.args));
        for (level, code, args) in &problem.chain {
            let mut under = &mut reported.message_chain;
            for _ in 1..*level {
                match under.is_empty() {
                    true => break,
                    false => under = &mut under.last_mut().unwrap().message_chain,
                }
            }
            under.push(Reported::new(NOWHERE, *code, held(args)));
        }
        reported
    }

    /// Converts a diagnostic stored in `file`'s HIR.
    pub(super) fn from_hir(file: FileId, d: &hir::Diagnostic) -> Reported {
        let related = d
            .related
            .iter()
            .map(|related| Reported::from_hir(file, related));
        Reported {
            class: d.class,
            related_information: related.collect(),
            ..Reported::new((file, d.start, d.end), d.code, d.args.clone())
        }
    }

    pub(super) fn with_class(mut self, class: DiagnosticClass) -> Reported {
        self.class = class;
        self
    }

    /// Placeholder left in `Task::diagnostics` for a diagnostic that a commit took out while a file was being checked.
    /// The list can't shrink, because `check_file` remembers indexes into it.
    pub(super) fn placeholder() -> Reported {
        Reported::bare(NOWHERE, 0)
    }

    pub(super) fn is_placeholder(&self) -> bool {
        self.code == 0
    }

    /// True if it has only a start and a code: no end, arguments or chain.
    pub(super) fn is_bare(&self) -> bool {
        self.end == 0 && self.args.is_empty() && self.message_chain.is_empty()
    }

    /// `AddRelatedInfo`
    #[cold]
    #[inline(never)]
    pub(super) fn add_related_info(&mut self, related: Reported) -> &mut Self {
        self.related_information.push(related);
        self
    }
}

/// `compareMessageChainSize`: longer chains sort first.
fn compare_message_chain_size(a: &[Reported], b: &[Reported]) -> std::cmp::Ordering {
    a.iter()
        .zip(b)
        .fold(b.len().cmp(&a.len()), |order, (a, b)| {
            order.then_with(|| compare_message_chain_size(&a.message_chain, &b.message_chain))
        })
}

/// `compareMessageChainContent` for two chains of equal size.
fn compare_message_chain_content(a: &[Reported], b: &[Reported]) -> std::cmp::Ordering {
    a.iter()
        .zip(b)
        .fold(std::cmp::Ordering::Equal, |order, (a, b)| {
            order
                .then_with(|| a.args.cmp(&b.args))
                .then_with(|| compare_message_chain_content(&a.message_chain, &b.message_chain))
        })
}

/// `EqualDiagnostics`
fn equal_diagnostics(a: &Reported, b: &Reported) -> bool {
    let (related_to_a, related_to_b) = (&a.related_information, &b.related_information);
    equal_diagnostics_no_related_info(a, b)
        && related_to_a.len() == related_to_b.len()
        && (related_to_a.iter().zip(related_to_b)).all(|(a, b)| equal_diagnostics(a, b))
}

/// `EqualDiagnosticsNoRelatedInfo`
fn equal_diagnostics_no_related_info(a: &Reported, b: &Reported) -> bool {
    (a.file, a.start, a.end, a.code) == (b.file, b.start, b.end, b.code)
        && a.args == b.args
        && equal_message_chains(&a.message_chain, &b.message_chain)
}

/// `slices.EqualFunc(a, b, equalMessageChain)`
fn equal_message_chains(a: &[Reported], b: &[Reported]) -> bool {
    a.len() == b.len()
        && a.iter().zip(b).all(|(a, b)| {
            a.code == b.code
                && a.args == b.args
                && equal_message_chains(&a.message_chain, &b.message_chain)
        })
}

/// Diagnostics with their owners, as stored in `Task::diagnostics`.
pub(super) type Logged = Vec<(Option<Query>, Reported)>;

pub(super) struct Sink<'s> {
    /// The diagnostics reported in each file. A `Reported` owns regular heap memory, which
    /// `release` frees.
    by_file: ArenaVec<'s, Guarded<Vec<Reported>>>,
    /// The queries under which a task has reported, each with the `Task::number` of the first task that did. Any thread
    /// can add to it, so it's on the regular heap too.
    owners: Guarded<FxHashMap<(Query, FileId), u64>>,
}

impl<'s> Sink<'s> {
    pub(super) fn new_in(files: usize, arena: &'s Arena) -> Sink<'s> {
        Sink {
            by_file: vec_from_iter_in((0..files).map(|_| Guarded::default()), arena),
            owners: Guarded::default(),
        }
    }

    /// See `Program::release`.
    pub(super) fn release(&mut self) {
        for reported in &mut self.by_file {
            *reported.get_mut() = Vec::new();
        }
        *self.owners.get_mut() = FxHashMap::default();
    }
}

/// True if `q` is the same key in every task, because it's made of a file and a node, or of a
/// symbol. A type, signature or mapper id can be task-local.
fn is_task_independent(q: Query) -> bool {
    match q {
        Query::Symbol(_)
        | Query::Declared(_)
        | Query::Bases(_)
        | Query::BaseConstructor(_)
        | Query::Return(..)
        | Query::ReturnAtFirstLook(..)
        | Query::Pat(..)
        | Query::ParameterSymbol(..)
        | Query::LiteralProp(..)
        | Query::TypeNode(..)
        | Query::Enum(..)
        | Query::Expr(..)
        | Query::ExprInFlowLoop(..)
        | Query::Call(..)
        | Query::InitializerIsUndefined(..)
        | Query::AliasTarget(_)
        | Query::WriteType(..)
        | Query::Comparison(_)
        | Query::Variances(_) => true,
        Query::ReturnOfSignature(_)
        | Query::Shape(_)
        | Query::Properties(_)
        | Query::Constraint(_)
        | Query::InferredConstraint(_)
        | Query::MappedProp(..)
        | Query::Cond(..)
        | Query::TypeArguments(_) => false,
    }
}

/// `is_task_independent` for tasks that publish their records when they create them (`Sharing::Publishes`). For them an
/// id without `LOCAL` is also the same in every task.
fn is_same_in_every_task(q: Query) -> bool {
    let is_shared = |number: u32| !crate::local::is_local_number(number);
    match q {
        Query::ReturnOfSignature(signature) => is_shared(signature.0),
        Query::Shape(ty)
        | Query::Properties(ty)
        | Query::Constraint(ty)
        | Query::InferredConstraint(ty)
        | Query::TypeArguments(ty) => is_shared(ty.0),
        Query::MappedProp(ty, name) => is_shared(ty.0) && is_shared(name.0),
        Query::Cond(_, _, mapper) => is_shared(mapper.0),
        q => is_task_independent(q),
    }
}

impl super::Program<'_> {
    /// Moves a task's diagnostics to their files' buffers. Called in a commit. `task` is `Task::number`.
    pub(super) fn publish_reported(&self, task: u64, reported: Logged) {
        let mut owners = self.sink.owners.lock();
        for (owner, diagnostic) in reported {
            // Per file: a task for a later file doesn't report the diagnostics in an earlier one. That file's task does.
            let file = diagnostic.file;
            if owner.is_some_and(|q| *owners.entry((q, file)).or_insert(task) != task) {
                continue;
            }
            self.push_diagnostic(diagnostic);
        }
    }

    /// The number of the commit that stored `q`'s entry. `None` if there's no such entry, `q` isn't about syntax, or
    /// `q` doesn't store one.
    fn commit_of_entry(&self, q: Query) -> Option<u32> {
        match q {
            Query::Expr(file, e) => self.expr_types.commit_of((file, e)),
            Query::Call(file, e) => self.calls.commit_of((file, e)),
            Query::Symbol(symbol) => self.symbol_types.commit_of(symbol),
            Query::Declared(symbol) => self.declared_types.commit_of(symbol),
            Query::Bases(symbol) => self.base_types.commit_of(symbol),
            Query::BaseConstructor(symbol) => self.base_constructor_types.commit_of(symbol),
            Query::Return(file, func) | Query::ReturnAtFirstLook(file, func) => {
                self.fn_return_types.commit_of((file, func))
            }
            Query::Pat(file, pat) | Query::ParameterSymbol(file, pat) => {
                self.pat_types.commit_of((file, pat))
            }
            Query::LiteralProp(file, prop) => self.literal_prop_types.commit_of((file, prop)),
            Query::TypeNode(file, node) => self.type_node_types.commit_of((file, node)),
            _ => None,
        }
    }

    /// Called at a commit, under its mutex, before it stores anything. Diagnostics reported while a query was evaluated
    /// belong to the entry the query stores. If another task already stored that entry, this task's entry loses the
    /// race. Every reader uses the winner's entry, so the diagnostics that count are the ones the winner's task
    /// reported. `is_own` returns true for a commit of this task.
    ///
    /// Applies only to a diagnostic in the file the query is about. A task for that file or an earlier one logs such a
    /// diagnostic, so a winner like that has logged it if there was anything to log. A task for a later file doesn't.
    pub(super) fn drop_diagnostics_of_losers(
        &self,
        reported: &mut Logged,
        is_own: impl Fn(u32) -> bool,
    ) {
        reported.retain(|(owner, diagnostic)| {
            !owner.is_some_and(|q| {
                let winner = self.commit_of_entry(q);
                // A task for a later file hasn't logged it.
                let has_logged_it = |commit: u32| {
                    let rank = self.commits.rank_of(commit);
                    rank <= Some(self.files.rank_of_file(diagnostic.file))
                };
                q.syntax() == Some(diagnostic.file)
                    && winner.is_some_and(|commit| !is_own(commit) && has_logged_it(commit))
            })
        });
    }

    /// Pushes to the file's buffer, or to `global_errors` if the diagnostic has no file (`c.error(nil, ..)`).
    fn push_diagnostic(&self, diagnostic: Reported) {
        if diagnostic.file != NOWHERE.0 {
            return self.sink.by_file[diagnostic.file.idx()]
                .lock()
                .push(diagnostic);
        }
        let args = diagnostic.args.iter();
        let args = args.map(|arg| arg.to_vec());
        (self.global_errors.lock()).insert((diagnostic.code, args.collect()));
    }

    /// True if a task has reported a diagnostic in `file` that `finish_file` hasn't taken yet.
    pub fn has_buffered_diagnostics(&self, file: FileId) -> bool {
        !self.sink.by_file[file.idx()].lock().is_empty()
    }

    /// Takes the diagnostics the tasks have reported in `file`.
    pub(super) fn take_buffer(&self, file: FileId) -> Vec<Reported> {
        std::mem::take(&mut *self.sink.by_file[file.idx()].lock())
    }

    /// `CompareDiagnostics`
    pub(super) fn compare_diagnostics(&self, a: &Reported, b: &Reported) -> std::cmp::Ordering {
        // `getDiagnosticPath`
        let path = |file: FileId| match file {
            crate::program::IN_CONFIGURATION => Some(&self.files.options.config_path[..]),
            file => self.files.modules.get(file.idx()).map(|m| m.file_name()),
        };
        let path = |file: FileId| path(file).map(crate::resolve::typescript_path);
        // The two are nearly always in the same file.
        let by_path = match a.file == b.file {
            true => std::cmp::Ordering::Equal,
            false => path(a.file).cmp(&path(b.file)),
        };
        by_path
            .then_with(|| (a.start, a.end, a.code, &a.args).cmp(&(b.start, b.end, b.code, &b.args)))
            .then_with(|| compare_message_chain_size(&a.message_chain, &b.message_chain))
            .then_with(|| compare_message_chain_content(&a.message_chain, &b.message_chain))
            // `compareRelatedInfo`
            .then_with(|| {
                let (a, b) = (&a.related_information, &b.related_information);
                let by_length = b.len().cmp(&a.len());
                a.iter().zip(b).fold(by_length, |order, (a, b)| {
                    order.then_with(|| self.compare_diagnostics(a, b))
                })
            })
    }

    /// `SortAndDeduplicateDiagnostics`
    pub(super) fn sort_and_deduplicate_diagnostics(&self, reported: &mut Vec<Reported>) {
        reported.shared_sort_by_as_go(|a, b| self.compare_diagnostics(a, b));
        // `compactAndMergeRelatedInfos`: diagnostics that differ only in their related information
        // are merged into one that has all of it, sorted.
        reported.dedup_by(|next, first| {
            let is_same = equal_diagnostics_no_related_info(next, first);
            if is_same {
                first.class = first.class.stricter(next.class);
                first.subject = first.subject.or(next.subject);
                let related = &mut first.related_information;
                related.append(&mut next.related_information);
                related.shared_sort_by_as_go(|a, b| self.compare_diagnostics(a, b));
                related.dedup_by(|next, first| equal_diagnostics(next, first));
            }
            is_same
        });
    }
}

impl Checker<'_, '_> {
    /// `StringifyArgs`. Prints eagerly, as tsgo does, because printing runs queries.
    pub(super) fn stringify_args(&mut self, args: &[Arg<'_>]) -> Args {
        args.iter()
            .map(|arg| {
                let mut out = Vec::new();
                match *arg {
                    Arg::Type(ty) => out.append(&mut self.type_to_string(ty)),
                    Arg::Sym(symbol) => out.append(&mut self.symbol_to_string(symbol)),
                    Arg::Prop(prop) => out.append(&mut self.prop_to_string(prop)),
                    Arg::Sig(signature) => self.write_signature(&mut out, signature),
                    Arg::Atom(name) => out.extend_from_slice(self.atoms().bytes(name)),
                    Arg::Number(number) => out.extend_from_slice(bun_core::fmt::itoa(
                        &mut bun_core::fmt::ItoaBuf::new(),
                        number,
                    )),
                    Arg::Bytes(bytes) => out.extend_from_slice(bytes),
                    Arg::Text(text) => out.extend_from_slice(text.as_bytes()),
                    Arg::Path(path) => {
                        out.extend_from_slice(&crate::resolve::displayed_path(path));
                    }
                }
                out.into_boxed_slice()
            })
            .collect()
    }

    /// `NewDiagnosticForNode`
    #[cold]
    #[inline(never)]
    pub(super) fn new_diagnostic(
        &mut self,
        at: (FileId, u32, u32),
        code: u32,
        args: &[Arg<'_>],
    ) -> Reported {
        Reported::new(at, code, self.stringify_args(args))
    }

    /// `NewDiagnosticChainForNode`
    #[cold]
    pub(super) fn new_diagnostic_chain(
        &mut self,
        chain: Option<Reported>,
        at: (FileId, u32, u32),
        code: u32,
        args: &[Arg<'_>],
    ) -> Reported {
        let Some(mut chain) = chain else {
            return self.new_diagnostic(at, code, args);
        };
        // `NewDiagnosticChain`
        let mut diagnostic = self.new_diagnostic((chain.file, chain.start, chain.end), code, args);
        diagnostic.related_information = std::mem::take(&mut chain.related_information);
        diagnostic.subject = diagnostic.subject.or(chain.subject);
        diagnostic.message_chain.push(chain);
        diagnostic
    }

    /// `c.error`
    #[cold]
    pub(super) fn error(
        &mut self,
        file: FileId,
        node: impl ToNode,
        code: u32,
        args: &[Arg<'_>],
    ) -> &mut Reported {
        let (start, end) = self.get_error_range_for_node(file, self.hir(file).node(node));
        self.error_at((file, start, end), code, args)
    }

    /// `c.error`, for callers that have no node to report on.
    #[cold]
    pub(super) fn error_at(
        &mut self,
        at: (FileId, u32, u32),
        code: u32,
        args: &[Arg<'_>],
    ) -> &mut Reported {
        let diagnostic = self.new_diagnostic(at, code, args);
        self.add_diagnostic(diagnostic)
    }

    /// `grammarErrorAtPos`. Returns false without reporting if the file has parse errors.
    #[cold]
    pub(super) fn grammar_error_at(
        &mut self,
        at: (FileId, u32, u32),
        code: u32,
        args: &[Arg<'_>],
    ) -> bool {
        if has_parse_diagnostics(self.hir(at.0)) {
            return false;
        }
        self.error_at(at, code, args).class = DiagnosticClass::of_grammar_code(code);
        true
    }

    /// `addErrorOrSuggestion`
    pub(super) fn add_error_or_suggestion(&mut self, is_error: bool, mut diagnostic: Reported) {
        diagnostic.is_suggestion = !is_error;
        if is_error || self.captures_suggestions() {
            self.add_diagnostic(diagnostic);
        }
    }

    /// Records the files about which the tasks of earlier files must evaluate whatever led to an error in `file`: `file`
    /// itself, and the files the queries in progress are about. See `View::hides`.
    #[cold]
    pub(super) fn note_error_in(&mut self, file: FileId) {
        self.files_with_errors.insert(file);
        let mut last = file;
        for (q, frame) in self.stack.iter().zip(&self.frames).rev() {
            // The last error was found under this one too.
            if frame.serial <= self.work_at_last_error {
                break;
            }
            if let Some(about) = q.syntax()
                && about != last
            {
                self.files_with_errors.insert(about);
                last = about;
            }
        }
        self.work_at_last_error = self.work;
    }

    /// Call for an error at `pos` in `file`. `checkSourceFile` doesn't reach `unchecked_jsdoc_types`, so a task that finds a
    /// result that follows from such a type doesn't report its errors.
    /// Returns true if `pos` is in such a type.
    pub(super) fn keep_unreached_jsdoc_until_checked(&mut self, file: FileId, pos: u32) -> bool {
        if file == NOWHERE.0 || !self.hir(file).is_js() || !self.reports_semantic_errors(file) {
            return false;
        }
        let is_in_file = |q: &Query| matches!(q, Query::TypeNode(of, _) if *of == file);
        if !self.stack.iter().any(is_in_file) || !self.unchecked_jsdoc_types(file).contain(pos) {
            return false;
        }
        self.task.commit_only_between_files();
        let is_late = |visited: FileId| !self.is_checked_no_later_than(visited, file);
        if self.task.file.is_some_and(is_late)
            && !self.task.is_trusted_about_every_cycle()
            && !self.is_reported_for_good(file)
        {
            self.task.discard_until_imports_are_checked();
        }
        // The check of an earlier file finds what's stored under a record, and then it doesn't get here.
        if self.stack.iter().any(|q| q.file_that_names_it().is_none()) {
            self.discard_task_unless_first();
        }
        true
    }

    /// True if this task doesn't report an error in `file` because it checks a later file. tsc never collects such an
    /// error, since it's reported after `file` was checked. If the check of `file` or of an earlier file also reaches
    /// the error, that file's own task reports it.
    /// - An entry under a record is shared no matter which task stores it, so its errors go with it. Not if the record
    ///   is in a cycle that `Task::close_cycle` got: no earlier file reaches that cycle, or the task is discarded. The
    ///   other exception is the return type of a signature: `close_cycle` keeps a circular one from the checks of
    ///   earlier files.
    /// - tsc's check of a file resolves every alias the file declares. Here that happens on demand, so the first task
    ///   to resolve the alias reports.
    fn defers_to_earlier_file(&self, owner: Option<Query>, diagnostic: &Reported) -> bool {
        let file = diagnostic.file;
        let is_late = |visited: FileId| !self.is_checked_no_later_than(visited, file);
        self.task.file.is_some_and(is_late)
            && match owner {
                Some(Query::AliasTarget(alias)) => is_late(alias.file),
                // The check of `file` may never request these type arguments.
                Some(Query::TypeArguments(_)) if matches!(diagnostic.code, 4109 | 4110) => true,
                Some(Query::ReturnOfSignature(_)) => true,
                Some(q) if q.syntax().is_none() => {
                    self.task.has_closed_cycle_with(crate::util::fx_hash(&q))
                        || !self.is_reported_in_time(owner, file)
                }
                _ => true,
            }
    }

    /// `c.addDiagnostic`
    pub(super) fn add_diagnostic(&mut self, mut diagnostic: Reported) -> &mut Reported {
        self.note_reported_once(diagnostic.code, diagnostic.file);
        self.note_error_in(diagnostic.file);
        if self.keep_unreached_jsdoc_until_checked(diagnostic.file, diagnostic.start) {
            diagnostic.is_dropped_by_first = true;
            let is_discarded = self.serialization_level >= MAX_SERIALIZATION_LEVEL;
            self.note_error_met_in_later_file(diagnostic.file, diagnostic.start, is_discarded);
        }
        // "Discard diagnostics created while at the maximum number of recursive TypeToString invocations."
        if self.serialization_level >= MAX_SERIALIZATION_LEVEL {
            // For a diagnostic in another file, tsgo's result depends on file order. Mark the innermost query non-cacheable so that
            // the owning file recomputes it during its own check and reports the diagnostic there.
            if self.task.file != Some(diagnostic.file) {
                self.mark_tainted_from(self.frames.len().saturating_sub(1));
            } else {
                self.note_encounter_of_error(&diagnostic);
                self.starts_of_discarded_errors.push(diagnostic.start);
                if let Some(from) = self.expressions_checked_again() {
                    self.mark_tainted_from(from);
                } else if self.is_parameter_without_argument() {
                    self.mark_tainted_from(self.frames.len() - 1);
                }
            }
            return self.discarded.insert(diagnostic);
        }
        if self.is_reported_too_late(None, (diagnostic.file, diagnostic.start)) {
            self.store_nothing_in_progress();
            return self.discarded.insert(diagnostic);
        }
        if self.serialization_level != 0 {
            self.discard_task_unless_first();
            self.keep_errors_of_visit_for_own_message();
        }
        self.note_reported();
        self.reported.push_mut(diagnostic)
    }

    /// Printing the message of an expression's error can check that expression again. tsc reports what both visits find,
    /// and an evaluation after the cycle only stands for the outer one.
    #[cold]
    fn keep_errors_of_visit_for_own_message(&mut self) {
        if let Some(&floor) = self.printing_floors.last()
            && let Some(([.., outer], [.., inner])) = self.stack.split_at_checked(floor)
            && outer == inner
            && self.eager.is_empty()
            && let Some(frame) = self.frames.last_mut()
        {
            frame.keeps_reported = true;
        }
    }

    /// Call when `serialization_level` decides whether an error is reported. The check of an earlier file may get there in
    /// another number of messages, but not if it finds what this task has stored.
    #[cold]
    pub(super) fn discard_task_unless_first(&self) {
        self.discard_task_unless_first_at(self.stack.len().saturating_sub(1));
    }

    /// `discard_task_unless_first`, for the queries in `stack[from..]`.
    pub(super) fn discard_task_unless_first_at(&self, from: usize) {
        self.task
            .discard_unless_first(|| self.is_left_to_importers(from));
    }

    /// True if no check of an earlier file can still get to the queries in `stack[from..]`.
    pub(super) fn is_task_first_at(&self, from: usize) -> bool {
        self.task.is_first(|| self.is_left_to_importers(from))
    }

    /// True if only the visited file and the files that import it can get to the queries in `stack[from..]`.
    fn is_left_to_importers(&self, from: usize) -> bool {
        (self.task.file).is_some_and(|file| self.files().module(file).is_closed())
            && self.is_reachable_only_by_importers(from..self.stack.len())
    }

    /// Call when something is reported that belongs to the innermost query.
    #[inline]
    pub(super) fn note_reported(&mut self) {
        if let Some(frame) = self.frames.last_mut() {
            frame.has_reported = true;
        }
    }

    /// `checkExpression` doesn't store its result, so running it again recreates a discarded
    /// diagnostic. Looks at the run of expressions at the top of `stack` that check one another,
    /// ending at the innermost query, and returns the index of the outermost one if
    /// `checkSourceFile` checks it again.
    /// - `getReturnTypeFromBody` checks a `return` statement's expression, without its parentheses,
    ///   with `checkExpressionCached`, and `checkReturnStatement` checks it with them. An
    ///   expression body and the operand of a `yield` are checked again with `checkExpression`.
    /// - `getTypeOfExpression`, for the assigned type of a reference, stores nothing that
    ///   `checkExpression` reads.
    /// - `checkObjectLiteral` checks every member. Here the first reader of a member checks it.
    fn expressions_checked_again(&self) -> Option<usize> {
        use crate::bind::Parent;
        let floor = self.printing_floors.last().copied().unwrap_or(0);
        let is_check = |q: &&Query| matches!(q, Query::Expr(..) | Query::LiteralProp(..));
        let checks = self.stack.get(floor..)?.iter().rev().take_while(is_check);
        let lowest = self.stack.len() - checks.count();
        let from = (lowest + 1..self.stack.len())
            .rev()
            .find(|&i| !self.is_part_of(self.stack[i], self.stack[i - 1]))
            .unwrap_or(lowest);
        let requested_by = (from > floor).then(|| self.stack[from - 1]);
        // `getTypeOfAccessors` of a getter of an object literal calls `getReturnTypeFromBody` itself.
        let is_return_type_from_body = match requested_by {
            Some(Query::Return(..) | Query::ReturnAtFirstLook(..)) => true,
            Some(Query::LiteralProp(file, p)) => self.hir(file)[p].kind == PropKind::Getter,
            _ => false,
        };
        // The walk checks a parenthesized `return` expression and an expression body with `checkExpression`, no matter
        // what evaluated them first.
        let is_body = |file: FileId, e: ExprId| match self.bound(file).parent_of_expr(e) {
            Parent::Stmt(s) => {
                let hir = self.hir(file);
                matches!(hir[s].kind, StmtKind::Return(_)) && is_parenthesized(hir, e)
            }
            Parent::FnBody(_) => true,
            _ => false,
        };
        let is_checked_again = match (*self.stack.get(from)?, requested_by) {
            (Query::Expr(file, e), _) if is_return_type_from_body || is_body(file, e) => {
                let hir = self.hir(file);
                is_parenthesized(hir, e)
                    || matches!(requested_by, Some(Query::ReturnAtFirstLook(file, func))
                        if self.infers_return_type_with_check_mode(file, func))
                    || !matches!(self.bound(file).parent_of_expr(e),
                        Parent::Stmt(s) if matches!(hir[s].kind, StmtKind::Return(_)))
            }
            (Query::Expr(file, e), Some(Query::Expr(..) | Query::LiteralProp(..))) => {
                let hir = self.hir(file);
                match self.bound(file).parent_of_expr(e) {
                    Parent::Expr(parent) if parent.is_some() => {
                        matches!(hir[parent].kind, ExprKind::Assign { value, .. } if value == e)
                    }
                    Parent::Stmt(s) => {
                        matches!(hir[s].kind, StmtKind::ForOf { expr, .. } if expr == e)
                    }
                    _ => false,
                }
            }
            (Query::LiteralProp(file, p), _) => self.is_member_checked_again(file, p),
            _ => false,
        };
        is_checked_again.then_some(from)
    }

    /// True if the innermost query is for the type of an optional parameter that the call below it has no argument for.
    /// TypeScript doesn't call `getTypeAtPosition` for it then, unless it's a rest parameter.
    fn is_parameter_without_argument(&self) -> bool {
        let [.., Query::Call(caller, call), Query::Pat(file, pat)] = self.stack[..] else {
            return false;
        };
        let (hir, bound) = (self.hir(file), self.bound(file));
        let crate::bind::PatParent::Param(p) = bound.pat_parent[pat.idx()] else {
            return false;
        };
        let arguments = match self.hir(caller)[call].kind {
            ExprKind::Call(c) | ExprKind::New(c) => self.hir(caller)[c].args,
            _ => return false,
        };
        let index = p.0 - hir[bound.param_fn[p.idx()]].params.start;
        let is_spread = |e: ExprId| matches!(self.hir(caller)[e].kind, ExprKind::Spread(_));
        (hir.is_js() || hir[p].flags.contains(Flags::OPTIONAL))
            && !hir[p].flags.contains(Flags::REST)
            && index as usize >= arguments.len()
            && !self.hir(caller).ids(arguments).any(is_spread)
    }

    /// True if checking `whole` checks `part`, going only through expressions and object literal
    /// members.
    pub(super) fn is_part_of(&self, part: Query, whole: Query) -> bool {
        use crate::bind::Parent;
        let (file, mut parent) = match part {
            Query::Expr(file, e) => (file, self.bound(file).parent_of_expr(e)),
            Query::LiteralProp(file, p) => {
                (file, Parent::Expr(self.bound(file).prop_owner[p.idx()]))
            }
            _ => return false,
        };
        let bound = self.bound(file);
        loop {
            parent = match parent {
                Parent::Expr(e) if e.is_some() => {
                    if whole == Query::Expr(file, e) {
                        return true;
                    }
                    bound.parent_of_expr(e)
                }
                Parent::Prop(p) => {
                    if whole == Query::LiteralProp(file, p) {
                        return true;
                    }
                    Parent::Expr(bound.prop_owner[p.idx()])
                }
                _ => return false,
            };
        }
    }

    /// True if `checkSourceFile` checks object literal member `p` again no matter what checked the
    /// literal before, because no enclosing expression has a stored type or a resolved signature.
    fn is_member_checked_again(&self, file: FileId, p: PropId) -> bool {
        use crate::bind::Parent;
        let (hir, bound) = (self.hir(file), self.bound(file));
        let mut e = bound.prop_owner[p.idx()];
        loop {
            // A JSX element's attributes are checked with its signature.
            if e.is_none() || matches!(hir[e].kind, ExprKind::Jsx(_)) {
                return false;
            }
            e = match bound.parent_of_expr(e) {
                Parent::FnBody(_) => return true,
                Parent::Stmt(s) => {
                    return match hir[s].kind {
                        StmtKind::Return(_) => {
                            is_parenthesized(hir, e) || matches!(hir[e].kind, ExprKind::Await(_))
                        }
                        StmtKind::ExportDefault(_) | StmtKind::ExportAssign(_) => false,
                        _ => true,
                    };
                }
                Parent::Prop(member) => bound.prop_owner[member.idx()],
                Parent::Expr(parent) if parent.is_some() => match hir[parent].kind {
                    ExprKind::Yield { .. } => return true,
                    ExprKind::Call(_) | ExprKind::New(_) | ExprKind::TaggedTemplate(_) => {
                        return false;
                    }
                    _ => parent,
                },
                _ => return false,
            };
        }
    }

    /// For the expression that's being checked. `None` if `checkSourceFile` may check it again.
    fn checked_once(&self) -> Option<CheckedOnce> {
        use crate::bind::Parent;
        let &Query::Expr(file, mut e) = self.stack.last()? else {
            return None;
        };
        if self.is_in_flow_loop() || !self.eager.is_empty() {
            return None;
        }
        let (hir, bound) = (self.hir(file), self.bound(file));
        for &q in self.stack.iter().rev().skip(1) {
            let part = Query::Expr(file, e);
            match q {
                Query::Expr(of, whole) | Query::Call(of, whole)
                    if self.is_part_of(part, Query::Expr(of, whole)) =>
                {
                    if let ExprKind::Call(c) | ExprKind::New(c) | ExprKind::TaggedTemplate(c) =
                        hir[whole].kind
                    {
                        return Some(match hir[c].callee == e {
                            true => CheckedOnce::Always,
                            false => CheckedOnce::UnlessCallFails(whole),
                        });
                    }
                    e = whole;
                }
                Query::LiteralProp(..) if self.is_part_of(part, q) => {}
                _ => {
                    let is_cached = match (bound.parent_of_expr(e), q) {
                        (
                            Parent::VarInit(_) | Parent::MemberInit(_),
                            Query::Pat(..) | Query::Symbol(_),
                        ) => true,
                        (Parent::Stmt(s), _) => match hir[s].kind {
                            StmtKind::Return(_) => self.expressions_checked_again().is_none(),
                            StmtKind::ExportDefault(_) | StmtKind::ExportAssign(_) => true,
                            _ => false,
                        },
                        _ => false,
                    };
                    return is_cached.then_some(CheckedOnce::Always);
                }
            }
        }
        None
    }

    fn note_callback_of_only_checker(&mut self, file: FileId, start: u32) {
        if !self.is_producing_deferred_diagnostics {
            self.note_error_met_in_later_file(file, start, false);
        } else if (self.task.file).is_some_and(|visited| self.reports_semantic_errors(visited))
            && let Some(once) = self.checked_once()
        {
            self.lost_callbacks.push((file, start, once));
        }
    }

    /// `c.addDeferredDiagnostic`. For `callback`, see `Reported::deferred`.
    pub(super) fn add_deferred_diagnostic(&mut self, callback: Reported) {
        if self.save_deferred_diagnostics {
            if self.files().options.has_one_checker {
                self.note_callback_of_only_checker(callback.file, callback.start);
            }
            self.reported.push(callback);
        } else if self.is_type_checked
            && self.task.file != Some(callback.file)
            && self.reports_semantic_errors(callback.file)
            && self.is_error_still_reported_in(callback.file)
        {
            // `Emit` runs after every file's check. Here it runs after that of the task's file, and the check of
            // `callback.file` may still come. Nothing is stored, so it evaluates this itself and calls the callback.
            self.store_nothing_in_progress();
        }
    }

    /// Nothing that's in progress is stored, and no loop that's being analyzed gets into `flowLoopCache`.
    pub(super) fn store_nothing_in_progress(&mut self) {
        if !self.are_type_errors_read() {
            return;
        }
        self.mark_tainted_from(0);
        self.rejected_at = self.work;
    }

    /// A build requests `Types` for some of its files only.
    pub(super) fn are_type_errors_read(&self) -> bool {
        self.expected != Requested::Types || self.files().is_compile_build()
    }

    /// Takes the diagnostics reported from index `from` on, for a caller that stores or rewrites
    /// them. `addDeferredDiagnostic` callbacks stay.
    pub(super) fn take_reported_from(&mut self, from: usize) -> Vec<Reported> {
        let drained = (self.reported.split_off(from.min(self.reported.len()))).into_iter();
        let (callbacks, reported): (Vec<_>, Vec<_>) = drained.partition(|d| d.deferred.is_some());
        self.reported.extend(callbacks);
        reported
    }

    /// Settles the diagnostics of `frame`, `q`'s frame, which `leave` has just popped. See the
    /// module docs.
    #[cold]
    pub(super) fn settle_reported(&mut self, frame: QueryFrame, q: Query) {
        let from = frame.reported_from as usize;
        if frame.keeps_reported && frame.marks.tainted() {
            return self.log_reported_from(from);
        }
        // Nothing is checked again with the types that a loop has collected so far. A cycle that doesn't go through the loop
        // has nothing to do with them. An argument is checked several times, and each time the calls in it are resolved again
        // and report, because `getResolvedSignature` stores nothing then.
        if frame.marks.drops_reported()
            && let Some(loop_at) = self.flow_loop_pushed_at()
            && (matches!(q, Query::Expr(..)) || self.lowest_taint_since(frame.serial) <= loop_at)
        {
            return;
        }
        // What follows from the types that a loop has collected so far isn't reported again.
        let drops_reported =
            frame.marks.drops_reported() && !(frame.incomplete_flow && self.is_in_flow_loop());
        if drops_reported {
            // A frame that drops its own drops these too, unless it turns out to be final after all.
            // Not those of a query that TypeScript wouldn't have made here.
            if !self
                .frames
                .last()
                .is_some_and(|outer| outer.marks.drops_reported())
                || self.is_requested_eagerly(self.frames.len())
            {
                self.reported.truncate(from);
            }
        } else if !frame.marks.tainted() {
            for diagnostic in self.reported.split_off(from) {
                self.log_diagnostic(Some(q), diagnostic);
            }
        } else {
            return;
        }
        let requests = &self.reported_iteration_requests;
        let since_entered = requests.partition_point(|request| request.0 < frame.serial);
        self.settle_iteration_requests(since_entered, drops_reported);
    }

    /// Call where the result of `q`, which `leave` has just returned `Err` for, is stored with the permission of
    /// `stored_in_cycle`. Nothing computes it again, so `reported_in_cycle` belongs to it.
    #[cold]
    #[inline(never)]
    pub(super) fn log_reported_in_cycle(&mut self, q: Query) {
        let (serial, reported) = std::mem::take(&mut self.reported_in_cycle);
        let Some(frame) = &self.left_frame else {
            return;
        };
        let is_of_frame = frame.serial == serial;
        self.reported.truncate(frame.reported_from as usize);
        for diagnostic in reported.into_iter().filter(|_| is_of_frame) {
            self.log_diagnostic(Some(q), diagnostic);
        }
    }

    /// `settle_reported` for an innermost frame that stores nothing under its query, like an
    /// evaluation repeated only to report, or an uncached check. Call it before `leave`. Every task
    /// that gets there evaluates the query, so only the file's own `check_file` reports. The
    /// diagnostics don't move to the enclosing frame, which may drop its own.
    pub(super) fn settle_reported_without_entry(&mut self) {
        if let Some(frame) = self.frames.last()
            && !frame.marks.tainted()
            && !frame.marks.drops_reported()
        {
            for diagnostic in self.reported.split_off(frame.reported_from as usize) {
                if self.task.file == Some(diagnostic.file) {
                    self.log_diagnostic(None, diagnostic);
                }
            }
        }
    }

    /// `add_diagnostic` with an owner other than the innermost frame. The frames in progress don't
    /// drop it.
    /// - `Some(q)` is for the result of a resolution cycle, reported after the `leave` that found
    ///   it (`!popTypeResolution()`) or while `q` is still in progress further down the stack. It
    ///   belongs to the entry that `q` stores. tsgo caches that result regardless of the enclosing
    ///   resolutions.
    /// - `None` means it belongs to the task. Used for a limit, after which no query in progress is
    ///   cacheable, and for a cycle that has no query.
    pub(super) fn add_diagnostic_of(&mut self, owner: Option<Query>, mut diagnostic: Reported) {
        self.locate_global_diagnostic(owner, &mut diagnostic);
        // As in `add_diagnostic`. A cycle's error is discarded in every file, because the check of its file doesn't find
        // the cycle again. Any other error in another file stays with the entry, which is already stored.
        if self.serialization_level >= MAX_SERIALIZATION_LEVEL
            && (self.task.file == Some(diagnostic.file) || is_circularity_error(diagnostic.code))
        {
            self.note_encounter_of_error(&diagnostic);
            return self.discard_task_unless_first();
        }
        // Only the check of that file or an earlier one reports a cycle, and to do that it has to go around the cycle
        // itself. So it must not find what this task stored along the way. And if the check of an earlier file resolves
        // the type arguments first, there may be no cycle.
        if let Some(q) = owner
            && is_circularity_error(diagnostic.code)
            && diagnostic.file != NOWHERE.0
            && self.reports_semantic_errors(diagnostic.file)
            && (matches!(q, Query::TypeArguments(_))
                || self.defers_to_earlier_file(owner, &diagnostic)
                    // A record's cycle is closed already, and that took into account which files can reach it. The
                    // return type of a signature is left to an earlier file without such a cycle too, and is
                    // closed here.
                    && (q.syntax().is_some()
                        || matches!(q, Query::AliasTarget(_))
                        || matches!(q, Query::ReturnOfSignature(_))
                            && !self.task.has_closed_cycle_with(crate::util::fx_hash(&q))))
        {
            let members = std::iter::once(crate::util::fx_hash(&q));
            self.task.close_cycle(|| false, members);
        }
        self.log_diagnostic(owner, diagnostic);
    }

    /// True if the last logged diagnostic belongs to the task and has the position, code and arguments of `new`. It's
    /// still in the log, so whatever reported it wasn't discarded.
    pub(super) fn is_last_diagnostic_of_task(&self, new: &Reported) -> bool {
        (self.task.diagnostics.last()).is_some_and(|(owner, last)| {
            owner.is_none()
                && last.code == new.code
                && (last.file, last.start, last.end) == (new.file, new.start, new.end)
                && last.args == new.args
        })
    }

    /// Keeps the diagnostics reported from index `from` on if `object` only has its early-bound members. A later check
    /// finds all of them. The diagnostics belong to the innermost query that doesn't drop its own.
    #[cold]
    #[inline(never)]
    pub(super) fn keep_reported_about_early_members(&mut self, object: TypeId, from: usize) {
        let mut frames = self.frames.iter();
        let keeps = frames.rposition(|frame| !frame.marks.drops_reported());
        if keeps.is_some_and(|at| at + 1 == self.frames.len()) || !self.is_late_binding(object) {
            return;
        }
        let owner = keeps.map(|at| self.stack[at]);
        for diagnostic in self.reported.split_off(from) {
            self.add_diagnostic_of(owner, diagnostic);
        }
    }

    /// Logs the diagnostics reported from index `from` on as belonging to the task.
    pub(super) fn log_reported_from(&mut self, from: usize) {
        for diagnostic in self.reported.split_off(from) {
            self.log_diagnostic(None, diagnostic);
        }
    }

    /// Logs the errors of the innermost query that only the first look at the return type of a function reports.
    #[cold]
    pub(super) fn log_errors_of_first_look_only(&mut self) {
        let Some(frame) = self.frames.last() else {
            return;
        };
        for diagnostic in self.reported.split_off(frame.reported_from as usize) {
            // `reportErrorsFromWidening` reports while the call around the function is inferred: a cycle may end that.
            let is_of_widening = matches!(diagnostic.code, 7010 | 7011 | 7018 | 7025 | 7055);
            // `checkAwaitedType` reports once: the next computation finds the awaited type of the union.
            let is_of_awaited_type = matches!(diagnostic.code, 1058 | 1062 | 1320 | 1321 | 1322);
            if is_of_widening || is_of_awaited_type {
                self.log_diagnostic(None, diagnostic);
            } else {
                self.reported.push(diagnostic);
            }
        }
    }

    /// Logs the diagnostics reported from index `from` on, so they survive whatever the frames in progress do with
    /// theirs. See `Query::ExprInFlowLoop`.
    pub(super) fn log_reported_in_flow_loop(&mut self, from: usize, file: FileId, e: ExprId) {
        self.log_reported_of(Query::ExprInFlowLoop(file, e), from);
    }

    /// Logs the diagnostics reported from index `from` on as belonging to the entry that `owner` stores.
    pub(super) fn log_reported_of(&mut self, owner: Query, from: usize) {
        for diagnostic in self.reported.split_off(from) {
            self.log_diagnostic(Some(owner), diagnostic);
        }
    }

    /// The start of the text at the span and `kind` tell it from the others in its file.
    #[cold]
    pub(super) fn note_encounter(&mut self, (file, start, end): FileSpan, kind: u64) {
        if file.idx() < self.files().modules.len() && !self.discard_if_ahead() {
            // A call can contain whole functions.
            const MOST_BYTES: u32 = 256;
            let end = end.min(start.saturating_add(MOST_BYTES));
            let text = self.hir(file).text.get(start as usize..end as usize);
            self.encounters.push(Encounter {
                visited: self.task.file.unwrap_or(file),
                file,
                hash: crate::util::fx_hash(&(kind, text)),
                start,
            });
        }
    }

    #[cold]
    fn note_encounter_of_error(&mut self, error: &Reported) {
        // The arguments name the declaration, and the span can be in its body.
        let end = match is_circularity_error(error.code) {
            true => error.start,
            false => error.end,
        };
        let kind = crate::util::fx_hash(&(error.code, &error.args));
        self.note_encounter((error.file, error.start, end), kind);
    }

    /// `owner` is the query whose entry the diagnostic belongs to, or `None` if it belongs to the
    /// task.
    pub(super) fn log_diagnostic(&mut self, owner: Option<Query>, diagnostic: Reported) {
        // A query that runs after a file's `checkSourceFile` reports nothing in that file, because its diagnostics have
        // already been collected. A baseline writer can still be the first to evaluate another file's entry, and then
        // this task owns what that evaluation reports.
        if self.is_type_checked && self.task.file == Some(diagnostic.file) {
            return;
        }
        if is_reported_once(diagnostic.code) {
            self.note_encounter_of_error(&diagnostic);
        }
        // `GetGlobalDiagnostics` runs after the last `checkSourceFile` and before `Emit` or a baseline writer. Whatever
        // those two are the first to evaluate isn't stored, so the check of a later file that needs it evaluates it
        // again and reports.
        if self.is_type_checked && diagnostic.file == NOWHERE.0
            || self.is_reported_too_late(owner, (diagnostic.file, diagnostic.start))
        {
            return self.store_nothing_in_progress();
        }
        if diagnostic.file != NOWHERE.0 && self.defers_to_earlier_file(owner, &diagnostic) {
            // Not every error goes through `add_diagnostic`.
            return self.note_error_in(diagnostic.file);
        }
        self.note_effect_on_errors_of(diagnostic.file);
        self.note_reported_once(diagnostic.code, diagnostic.file);
        if self.task.is_planned() {
            self.task.diagnostics.push((owner, diagnostic));
        } else if let Some(diagnostic) = self.settled(diagnostic, &mut Default::default()) {
            // A checker without a task shares no entries, so no other task reports under its queries.
            self.p.push_diagnostic(diagnostic);
        }
    }

    /// `getBindAndCheckDiagnosticsWithChecker`: a file's diagnostics are the ones the checker has for it right after
    /// `checkSourceFile`. Returns true if a diagnostic reported now for `file` would be reported by then. Other tasks
    /// run before this one in no particular order.
    ///
    /// A file's check runs the queries about its own syntax. So a diagnostic reported now is reported no later than the
    /// check of the earliest of these files: the task's file, and the files whose syntax `owner` and the queries in
    /// progress are about. Any file can be the first to run a query about a type. No check requests the type of a
    /// symbol that `is_resolved_on_request`, or the type its pattern implies except for a name in the pattern, and a
    /// declaration's check requests its inferred return type only if `is_inferred_return_type_requested`.
    pub(super) fn is_reported_in_time(&self, owner: Option<Query>, file: FileId) -> bool {
        self.is_reported_in_time_under(owner, &self.stack, file)
    }

    /// `is_reported_in_time` for a diagnostic the innermost query reports, when no check requests
    /// that query.
    pub(super) fn is_reported_in_time_on_request(&self, file: FileId) -> bool {
        let below = self.stack.len().saturating_sub(1);
        self.is_reported_in_time_under(None, &self.stack[..below], file)
    }

    /// `is_reported_in_time` for a diagnostic that follows from the state of `stack[height]`, a
    /// resolution in progress. A check that starts at a query above it doesn't see that state.
    pub(super) fn is_reported_in_time_under_resolution(&self, height: usize, file: FileId) -> bool {
        self.is_reported_in_time_under(None, &self.stack[..height], file)
    }

    /// `in_progress` lists the queries in progress that count.
    fn is_reported_in_time_under(
        &self,
        owner: Option<Query>,
        in_progress: &[Query],
        file: FileId,
    ) -> bool {
        (self.task.file).is_none_or(|current| self.is_checked_no_later_than(current, file))
            || self.is_requested_by_check_in_time(owner, in_progress, file)
    }

    /// `is_reported_in_time_under`, ignoring the task's file.
    fn is_requested_by_check_in_time(
        &self,
        owner: Option<Query>,
        in_progress: &[Query],
        file: FileId,
    ) -> bool {
        let is_in_time = |visited: FileId| self.is_checked_no_later_than(visited, file);
        let is_requested_by_check = |q: Query| match q {
            Query::ParameterSymbol(of, name) => !matches!(
                self.bound(of).pat_parent[name.idx()],
                crate::bind::PatParent::Param(p) if self.is_resolved_on_request(of, p)
            ),
            // `getTypeForBindingElementParent`, for an element of the pattern.
            Query::Pat(of, pattern) => !matches!(
                self.bound(of).pat_parent[pattern.idx()],
                crate::bind::PatParent::Param(p) if self.is_resolved_on_request(of, p)
                    && self.returns_before_type_of_every_name(of, pattern)
            ),
            Query::Return(of, func) => {
                self.hir(of)[func].ret.is_some() || self.is_inferred_return_type_requested(of, func)
            }
            _ => true,
        };
        (owner.iter().chain(in_progress))
            .any(|&q| is_requested_by_check(q) && q.syntax().is_none_or(is_in_time))
    }

    /// True if `checkVariableLikeDeclaration` `returns_before_type_of_symbol` for every name
    /// `pattern` binds, so it never requests the type that `pattern` destructures.
    fn returns_before_type_of_every_name(&self, file: FileId, pattern: PatId) -> bool {
        let mut names = Vec::new();
        names_bound_by(self.hir(file), pattern, &mut names);
        (names.iter()).all(|&(_, name)| self.returns_before_type_of_symbol(file, name))
    }

    /// `GetDiagnosticsOfAnyProgram`: `Emit`, like a baseline writer, runs after every file's
    /// diagnostics are collected. Here it runs after those of the task's file. Returns true if only
    /// `Emit` or a baseline writer causes a diagnostic at `start` in `file`, another checked file, because no
    /// check requests `owner` or a query in progress in time. The caller then stores no result, so
    /// the check of a later file that does request it evaluates it and reports.
    pub(super) fn is_reported_too_late(
        &self,
        owner: Option<Query>,
        (file, start): (FileId, u32),
    ) -> bool {
        self.is_type_checked
            && file != NOWHERE.0
            && self.task.file != Some(file)
            && self.reports_semantic_errors(file)
            && (self.bound(file).is_resolved_on_demand(start)
                || !self.is_requested_by_check_in_time(owner, &self.stack, file))
    }

    /// Takes the diagnostics that a commit publishes. A query's diagnostics go with the query's entry, which the commit
    /// stores. The task's own diagnostics go once the file has been checked to the end (`CommitPoint::BetweenFiles`).
    /// If the task is discarded before that, the task that rechecks the file reports them.
    ///
    /// Returns `None` if the commit has to wait:
    /// - One of them is a callback that hasn't been called yet. `check_file` calls it at the end of the file.
    /// - Or one of them belongs to a query about the file being checked, so it waits for the end of the file. If the
    ///   query reported it because it re-entered itself, a commit now would publish what the query computed on the way.
    ///   If the task is discarded later, the task that rechecks the file finds those results, doesn't re-enter the
    ///   query, and doesn't report the error.
    ///
    /// The first list has the diagnostics that belong to a query about a shared record and were logged while the task
    /// wrote immediately. Such a query's entry is already visible to every task, so they're reported even if the commit
    /// fails or the task is discarded: the recheck hits the cached entry and never reports them.
    pub(super) fn take_diagnostics_for_commit(
        &mut self,
        point: CommitPoint,
    ) -> Option<[Logged; 2]> {
        let while_writing_immediately = self.task.logged_while_writing_immediately();
        let logged = &mut self.task.diagnostics;
        // See `withhold_until_the_file_ends`.
        let uncommitted = &self.task.uncommitted_files;
        let is_withheld = |q: Query| {
            !matches!(q, Query::Cond(..))
                && q.syntax().is_some_and(|file| uncommitted.contains(&file))
        };
        let must_wait = |it: &(Option<Query>, Reported)| {
            it.1.deferred.is_some() || it.0.is_some_and(is_withheld)
        };
        if point == CommitPoint::WithinFile && logged.iter().any(must_wait) {
            return None;
        }
        let mut to_publish: Vec<(usize, (Option<Query>, Reported))> = Vec::new();
        for (at, it) in logged.iter_mut().enumerate() {
            if point == CommitPoint::BetweenFiles
                || it
                    .0
                    .is_some_and(|q| is_same_in_every_task(q) && !is_withheld(q))
            {
                to_publish.push((at, std::mem::replace(it, (None, Reported::placeholder()))));
            }
        }
        if point == CommitPoint::BetweenFiles {
            logged.clear();
        }
        let mut directives = Default::default();
        let [mut for_visible_entries, mut others] = [Vec::new(), Vec::new()];
        for (at, (owner, diagnostic)) in to_publish {
            if diagnostic.is_placeholder() {
                continue;
            }
            let Some(diagnostic) = self.settled(diagnostic, &mut directives) else {
                continue;
            };
            let owner = owner.filter(|&q| is_same_in_every_task(q));
            match at < while_writing_immediately && owner.is_some_and(|q| !is_task_independent(q)) {
                true => for_visible_entries.push((owner, diagnostic)),
                false => others.push((owner, diagnostic)),
            }
        }
        Some([for_visible_entries, others])
    }
}
