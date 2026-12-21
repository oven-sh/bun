//! Narrowing: the type of a variable or a property at a location, derived from the tests and
//! assignments on the control flow paths that reach it.

use super::decl::Predicate;
use super::errors::Container;
use super::related::FileSpan;
use super::shape::UntypedProperty;
use super::unions::Growth;
use super::*;
use crate::bind::{
    Decl, Flow, FlowId, FlowTarget, FnOwner, MAX_FLOW_DEPTH, MemberOwner, Parent, PatParent,
    SymbolId, UNREACHABLE, entered_clauses,
};
use crate::check::relate::RelationSide;
use crate::check::services::SignatureKind;
use crate::program::TransientKind;
use crate::util::{FxHashSet, SharedSort};
use bun_sort::{SortByNumber, number_of_pair};
use smallvec::{SmallVec, smallvec};
use std::ops::ControlFlow;
use std::sync::{Arc, OnceLock};

mod dominators;

/// What `getExplicitTypeOfSymbol` is called with.
#[derive(Copy, Clone)]
pub(super) enum SymbolInDottedName<'p> {
    Declared(Sym),
    /// With the mapper of the type that has it. Each instantiation of a member is another symbol.
    Property(&'p Prop<'p>, MapperId),
    ThisParameter(FileId, FnId),
}

/// See `Checker::access_key`.
#[derive(Copy, Clone)]
pub(super) enum AccessKey {
    Name(Atom),
    /// `this[k]`, where `k` has no literal type but is a variable whose value never changes
    /// (`is_constant_key`).
    Variable(Root),
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum Root {
    Symbol(SymbolId),
    /// A name that isn't declared in the file.
    Global(Atom),
    This,
    Super,
    /// `import.meta`
    ImportMeta,
    /// `new.target`, or whatever name follows `new.`
    NewTarget(Atom),
    /// The value a pattern destructures. No expression refers to it. Tests of the variables the
    /// pattern binds narrow it.
    Pattern(PatId),
    /// The argument list of a function whose contextual signature has a single rest parameter that
    /// is a union of tuples. Tests of its parameters narrow it.
    Params(FnId),
    /// Any other expression, like `f()` in `f()["a"]`. `isMatchingReference` never matches it.
    Other,
}

/// `getAccessedPropertyName` of an access in a reference.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
enum AccessedName {
    Some(Atom),
    None,
    /// The name of `[k]`, for this `k`, hasn't been requested yet. Computing it (`literal_key`) may
    /// resolve a type.
    Unresolved(ExprId),
}

impl From<Option<Atom>> for AccessedName {
    fn from(name: Option<Atom>) -> AccessedName {
        name.map_or(AccessedName::None, AccessedName::Some)
    }
}

/// `.name` or `[k]` in a reference.
#[derive(Clone, Debug)]
struct Step {
    /// See `name_of_step`.
    name: std::cell::Cell<AccessedName>,
    /// The variable `k` refers to, if it's an identifier. `isMatchingReference` compares the symbols of two
    /// keys unless both have a name. `Root::Other` matches no key.
    variable: Root,
}

impl Step {
    fn from_name(name: Atom) -> Step {
        Step {
            name: std::cell::Cell::new(AccessedName::Some(name)),
            variable: Root::Other,
        }
    }
}

/// Compares steps the way `writeFlowCacheKey` writes them, which resolves the names.
impl PartialEq for Step {
    fn eq(&self, other: &Self) -> bool {
        match (self.name.get(), other.name.get()) {
            (AccessedName::None, AccessedName::None) => self.variable == other.variable,
            (a, b) => a == b,
        }
    }
}

/// `x`, `this`, `x.a.b`: something whose type can be narrowed.
#[derive(Clone, Debug)]
pub(super) struct Reference {
    file: FileId,
    root: Root,
    /// The file of `Root::Pattern`. It isn't `file` if the pattern declares globals or exports of a
    /// merged namespace.
    pattern_file: FileId,
    path: SmallVec<[Step; 4]>,
    /// How many names in `path` are `AccessedName::Unresolved`.
    unresolved: std::cell::Cell<u32>,
    /// Its expression, if it has one. Two references that differ only in position are equal.
    at: ExprId,
    /// Without an expression: the pattern, function or name it is, or the parent of the node
    /// synthesized for it.
    node: Node,
    /// How many steps of `path` are inside the outermost comma, `satisfies` or assignment in the
    /// reference, which is where `writeFlowCacheKey` fails. `usize::MAX` if there's none.
    unkeyed: usize,
    /// The same for the outermost `satisfies`: 0 for `(o satisfies T).y`. `isMatchingReference`
    /// only looks through one in its source.
    satisfies: usize,
    /// The same for the outermost assignment: 1 for `(o.x = v).y`. `isMatchingReference` only looks
    /// through one in its target.
    assigned: usize,
    /// How many consecutive access expressions there are from the outermost one inwards, with no
    /// `!` or parentheses in between. `containsMatchingReference` stops there. 0 for the qualified
    /// name `a.b` in `typeof a.b`.
    accesses: usize,
    /// `getFlowTypeInConstructor` synthesized it to infer the type of a property declaration.
    infers_property: bool,
}

impl Reference {
    /// True if `writeFlowCacheKey` reaches its root and has a key for it. It has none for `super`,
    /// `import.meta` or `new.target`. See `has_flow_reference_key`.
    fn has_key(&self) -> bool {
        self.unkeyed == usize::MAX
            && !matches!(
                self.root,
                Root::Super | Root::ImportMeta | Root::NewTarget(_) | Root::Other
            )
    }

    /// A hash of `path` that agrees with `==`.
    fn path_key(&self) -> u64 {
        self.path.iter().fold(0, |key: u64, step| {
            let part = match step.name.get() {
                AccessedName::Some(name) => u64::from(name.0) << 2 | 1,
                AccessedName::None => u64::from(root_key(step.variable)) << 2 | 2,
                AccessedName::Unresolved(at) => u64::from(at.0) << 2 | 3,
            };
            (key.rotate_left(5) ^ part).wrapping_mul(0x517c_c1b7_2722_0a95)
        })
    }

    /// `x`, `this`, `x.a.b`: two of them that are equal match the same expressions.
    fn is_plain_chain(&self) -> bool {
        matches!(self.root, Root::Symbol(_) | Root::This)
            && self.unresolved.get() == 0
            && (self.unkeyed, self.satisfies, self.assigned) == (usize::MAX, usize::MAX, usize::MAX)
            && self.accesses == self.path.len()
            && (self.path.iter()).all(|step| matches!(step.name.get(), AccessedName::Some(_)))
    }

    /// True if the reference is `symbol`, or an access chain on it that `containsMatchingReference`
    /// follows to that name. Only then is the name compared with a declaration.
    fn is_rooted_at(&self, symbol: SymbolId) -> bool {
        self.root == Root::Symbol(symbol)
            && self.accesses == self.path.len()
            && self.assigned == usize::MAX
    }

    /// A reference that isn't an expression in the source: `root`, or `root.a.b`.
    fn synthetic(file: FileId, root: Root, path: SmallVec<[Step; 4]>, node: Node) -> Reference {
        Reference {
            file,
            root,
            pattern_file: file,
            accesses: path.len(),
            path,
            unresolved: std::cell::Cell::new(0),
            at: ExprId::NONE,
            node,
            unkeyed: usize::MAX,
            satisfies: usize::MAX,
            assigned: usize::MAX,
            infers_property: false,
        }
    }
}

impl PartialEq for Reference {
    fn eq(&self, other: &Self) -> bool {
        self.file == other.file
            && self.root == other.root
            && self.pattern_file == other.pattern_file
            && self.path == other.path
    }
}

/// Flow analysis memo tables that aren't keyed by just a node. They belong to the checker, so
/// they're dropped at the end of the task. The tables keyed by a node are fields of `Program`.
/// Those are stored with `rewrite`, because tsgo assigns the link when the computation ends,
/// overwriting what a nested computation for the same node assigned.
#[derive(Default)]
pub(super) struct FlowMemo {
    /// The file that `index_narrowing_subjects` built the next two fields for.
    narrowing_index_file: Option<FileId>,
    narrowing: Arc<NarrowingIndex>,
    /// `Checker::calls_before`, indexed by `Paths` and by flow node: `unsettled`, with every bit inverted, and
    /// `asserted`. So zeros mean not computed, and the list of a large file needs no memory where nobody asks. An
    /// entry whose call has been settled since is stale and gets recomputed.
    calls_before: [Vec<(u32, u64)>; 2],
    /// The flow nodes that each `Checker::calls_before` in progress has passed, the outermost one's first. For each:
    /// what the assertion there is about.
    passed: Vec<(FlowId, SubjectSet)>,
    /// The subjects that the bits of `CallsBefore::asserted` in `calls_before` stand for: those of every assertion
    /// that `calls_before` has passed in the file. See `AssertedSubjects`.
    asserted: FxHashSet<(u32, u32)>,
    /// For a test: `is_never_narrowed` answers false, so every reference is walked.
    #[cfg(any(test, feature = "test_support"))]
    walks_every_reference: bool,
    /// While the checker reads types alone. For a function, or for the file outside of them: the position of the first
    /// reference whose walk went too deep. A check of the file has the analysis off for the rest of that body. A question
    /// begins with it on, so each reference behind that one would walk as deep again.
    too_deep_since: FxHashMap<(FileId, Option<FnId>), u32>,
    /// In a check: a walk of this file that took `skip_to_dominator` or leapt over antecedents below a dominator got too
    /// deep by what those add, and an exact walk had to decide. The walks after it do without the two.
    far_short_cuts_get_too_deep_in: Option<FileId>,
    /// The functions whose `type_predicates_from_body` is being computed
    /// (`sig.resolvedTypePredicate = c.noTypePredicate`), and the length of `Checker::stack` at that point.
    pub(super) type_predicates_in_progress: FxHashMap<(FileId, FnId), usize>,
    /// `flowNodePostSuper`
    flow_node_post_super: FxHashMap<(FileId, FlowId), bool>,
    /// The shared nodes that the call of `is_reachable` in progress found unreachable with the labels that are reduced right
    /// now, unless they're in `Program::flow_node_reachable`.
    unreachable_in_this_walk: crate::util::FxHashSet<FlowId>,
    /// How often a walk has taken its answer from there for a node whose visit wasn't memoizable.
    unsettled_answers_used: u64,
    /// `finalArrayType` of an evolving array type whose element type is a union.
    final_array_types: FxHashMap<TypeId, TypeId>,
    /// Not in tsgo. Keyed by a flow node, which is an array mutation or shared, and the `root_key`
    /// and the `path_key` of a reference. See `evolved_array_at`.
    evolved_arrays: FxHashMap<(FileId, FlowId, u32, u64), EvolvedArray>,
    starts_of_long_walks: (Option<FileId>, Vec<u64>),
    after_finally_blocks: FxHashMap<(FileId, u32, u64, AfterFinallyBlock), KnownAfterFinallyBlock>,
    /// The references with a path that those two have entries for.
    references_of_kept_walks: Vec<Reference>,
    evolving_elements: Vec<EvolvingElements>,
    /// Two bits per flow node of the file `settled_calls_of`. The first marks a `Flow::Call` node
    /// whose call has an entry in `effects_signatures` (settled). The second marks one whose entry
    /// is `None` (idle).
    settled_calls: Vec<(u64, u64)>,
    settled_calls_of: Option<FileId>,
    /// Indexed by flow node of the same file, or empty. For a call from which a walk passed a long
    /// run of idle calls: the node where the run ended, and how many calls it passed. See
    /// `before_idle_calls`.
    idle_runs: Vec<[u32; 2]>,
    /// Indexed by flow node of the file `reachable_like_of`. See `is_reachable_worker`.
    reachable_like: Vec<FlowId>,
    reachable_like_of: Option<FileId>,
    rows: Rows,
    /// The subjects of each test in the file `tests_of`, indexed by the test's flow node. `NarrowingIndex::tests` has those of the
    /// file `narrowing_index_file`.
    tests: Vec<TestSubjects>,
    tests_of: Option<FileId>,
    /// `getTypeWithFacts`, keyed by the type and the facts, and `getAdjustedTypeWithFacts`, keyed
    /// by the type and the facts with `ADJUSTED` set.
    types_with_facts: instantiate::Recent,
    /// `getNarrowedType`, keyed by type, candidate, `assumeTrue` and `checkDerived`.
    narrowed_types: FxHashMap<(TypeId, TypeId, bool, bool), TypeId>,
    /// `getAssignmentReducedType`, keyed by the declared and the assigned type. Cleared when the result of a comparison
    /// is replaced.
    pub(super) assignment_reduced_types: FxHashMap<(TypeId, TypeId), TypeId>,
    /// `narrowTypeByEquality`, keyed by the type, the unmodified type of the other operand, whether
    /// the operator is `==`, and whether the operands are equal.
    equal_types: FxHashMap<(TypeId, TypeId, bool, bool), TypeId>,
    switch_values: FxHashMap<(FileId, StmtId, u32, u32, TypeId), TypeId>,
    unknown_union_type: Option<TypeId>,
    /// `flowLoopCache`, keyed by the loop label and `getFlowReferenceKey`: the declared and the
    /// initial type, then the reference, as an index into `flow_loop_references`.
    flow_loop_cache: FxHashMap<FlowLoopKey, SmallVec<[(u32, TypeId); 1]>>,
    /// A walk leaves its reference at every loop that it passes.
    flow_loop_references: Vec<Reference>,
    /// `Checker::work` when it got its latest entry.
    flow_loop_cached_at: u64,
    /// Not in tsgo. These three are for unions of `Growth::MIN_MEMBERS` or more, so that one that has grown by a member is
    /// only asked about that member. `getTypeFacts`, by the union and the mask.
    facts_of_unions: FxHashMap<(TypeId, u32), u32>,
    /// `getTypeWithFacts`, by the union and the facts.
    unions_with_facts: FxHashMap<(TypeId, u32), TypeId>,
    /// The unions in which no member may be `undefined` or `null`, so `getAdjustedTypeWithFacts` leaves them as they are.
    unions_of_non_nullable_members: FxHashSet<TypeId>,
    /// `switchStatementLinks`
    switch_statement_links: FxHashMap<(FileId, StmtId), SwitchStatementLinks>,
    /// How many times one of `Program::context_free_types_in_loops` was read.
    reads_of_types_in_loops: u64,
    /// How many times `getNarrowableTypeForReference` may have returned another type than it was given.
    narrowable_types_not_as_given: u64,
    /// How many times `isConstantReference` looked at where a reference with a path stands.
    chains_asked_where_they_stand: u64,
    /// The depth of `stack` when each `ExhaustiveState::Computing` was set, the innermost last.
    exhaustive_states_computing: SmallVec<[usize; 2]>,
    /// `last_assignment_pos`
    last_assignment_positions: std::cell::RefCell<FxHashMap<(FileId, SymbolId), u32>>,
    /// The expressions whose stored type follows from a walk that ended with an incomplete type.
    /// See `check_expression_again`.
    checked_with_incomplete_walk: crate::util::FxHashSet<(FileId, ExprId)>,
    /// `c.flowTypeCache` outside of every `checkExpressionCached` and every back edge, which lives as long as the
    /// checker. Only what a second check could compute differently is in it.
    pub(super) flow_types_outside_resolutions: FxHashMap<(FileId, ExprId), TypeId>,
    /// How many walks have ended with an incomplete type.
    incomplete_walks: u64,
    runs: FlowRuns,
    dominators: dominators::FlowDominators,
    /// Instead of `FAR_WALK`, for a test.
    far_walk: Option<u32>,
    /// How many steps the long walks of the file have taken. See `steps_before_far_skip`.
    steps_of_long_walks: (Option<FileId>, u64),
    /// See `parent_of_whole_expression`.
    pub(super) parents_of_long_expressions: FxHashMap<(FileId, Node), Node>,
    /// See `check_testing_known_truthy_left_operand`.
    pub(super) parents_of_logical_chains: FxHashMap<(FileId, ExprId), Parent>,
    pub(super) instance_types_of_constructor_functions: FxHashMap<(FileId, FnId), Option<TypeId>>,
}

/// Not in tsgo. The rows of a file's flow graph. A row is a chain of assignments, declarations,
/// array mutations and call statements, each the first such successor of the one before it. A walk
/// steps through a row without a new `getTypeAtFlowNode` invocation, and only a few of the nodes
/// can affect it. See `Checker::skip_unaffected_row`.
#[derive(Default)]
struct Rows {
    file: Option<FileId>,
    /// Indexed by flow node: the first node of its row, or `NONE` if it's in none.
    row_of: Vec<FlowId>,
    /// Sorted.
    assignments: Vec<RowAssignment>,
    /// Sorted.
    calls: Vec<RowCall>,
    /// For each entry `i` of `calls` that's idle: the entries from this index up to `i` are idle.
    idle_from: Vec<u32>,
}

/// An assignment or a declaration in a row, and the references it can affect.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct RowAssignment {
    row: u32,
    /// The `root_key` of the target's root, or 0 for every root.
    root: u32,
    /// A hash of the names in the target (`with_name`), or `ANY_ACCESS`.
    path: u32,
    node: u32,
}

impl RowAssignment {
    /// The target is the root.
    const NO_PATH: u32 = 0;
    /// `root[i]`: compared with every access, but never with just a name or `this`.
    const ANY_ACCESS: u32 = u32::MAX;
    /// Not an assignment: a node whose type a walk keeps in `sharedFlows`.
    const SHARED: u32 = u32::MAX - 1;

    /// `path` for a target with one more name. Two paths may get the same value.
    fn with_name(path: u32, name: Atom) -> u32 {
        let hash = (path ^ name.0).wrapping_mul(0x9e37_79b1).rotate_left(15);
        hash.clamp(1, RowAssignment::SHARED - 1)
    }
}

#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct RowCall {
    row: u32,
    node: u32,
}

impl Rows {
    /// The last node of `row` up to `node` with this `root` and `path`.
    fn last_assignment(&self, upto: RowAssignment) -> Option<u32> {
        let after = self.assignments.partition_point(|a| *a <= upto);
        let last = self.assignments[..after].last()?;
        ((last.row, last.root, last.path) == (upto.row, upto.root, upto.path)).then_some(last.node)
    }
}

/// What `index_narrowing_subjects` finds out about a file.
#[derive(Default)]
pub(super) struct NarrowingIndex {
    /// Indexed by flow node.
    subjects_before: Vec<SubjectsBefore>,
    /// Some backward path through the graph may take `MAX_FLOW_DEPTH` invocations.
    some_walk_may_go_too_deep: bool,
    /// For each `Flow::Reduce`: the label at the start of the `finally` block, and the node itself.
    /// The nodes of the block have the numbers in between.
    finally_blocks: Vec<(u32, u32)>,
    /// The last node of each `finally` block, in ascending order. See `flow_type_after_finally_block`.
    finally_block_ends: Vec<u32>,
    /// Indexed by flow node: an upper bound on the node numbers reachable through its antecedents.
    /// (Only the back edge of a loop leads to a higher one.)
    max_antecedent: Vec<u32>,
    /// The subjects of each test, indexed by the test's flow node.
    tests: Vec<TestSubjects>,
    /// Indexed by flow node: the start node of its function. 0, which is `Flow::Unreachable`, for a node that only
    /// that one reaches: code behind a `return` or a call that never returns, in whatever function.
    start_of: Vec<u32>,
    /// By a subject, as `NarrowingSubjects::add` is given it, and the `start_of` of a node: the lowest such node that
    /// is about the subject, and the lowest one that isn't the target of an assignment expression. See
    /// `IndexedSubjects`. A subject with the root 0 stands for every subject, from a node that `start_of` gives two
    /// functions on.
    named: FxHashMap<(u32, u32, u32), [u32; 2]>,
    /// One bit per flow node: a way back from it to the start of its function passes a loop label.
    behind_loop: Vec<u64>,
}

/// The set of `SubjectsBefore` that a reference is compared with.
#[derive(Copy, Clone, PartialEq, Eq)]
enum SubjectScope {
    InFunction,
    WithOuterFunctions,
    WithoutAssignments,
}

impl NarrowingIndex {
    #[inline]
    fn is_behind_loop(&self, flow: FlowId) -> bool {
        self.behind_loop[flow.idx() / 64] >> (flow.0 % 64) & 1 != 0
    }

    /// A bit of a `SubjectSet` may be that of another subject. Returns false if that is the case for the subject and
    /// the set of `flow` that `scope` selects. A set only has the subjects of nodes that aren't higher than its own,
    /// in its function and, but for `in_function`, in those around it, up to where each is evaluated.
    fn may_name_before(
        &self,
        nodes: &[Flow],
        flow: FlowId,
        scope: SubjectScope,
        (root, first): (u32, u32),
    ) -> bool {
        let column = usize::from(scope == SubjectScope::WithoutAssignments);
        let mut at = flow.0;
        loop {
            let start = self.start_of[at as usize];
            let is_named = |root: u32, first: u32, start: u32| {
                let lowest = self.named.get(&(root, first, start));
                lowest.is_some_and(|lowest| lowest[column] <= at)
            };
            // Unreachable code can meet the nodes of any function, and its rows have the start 0.
            if is_named(root, first, start) || is_named(root, first, 0) || is_named(0, 0, start) {
                return true;
            }
            at = match nodes[start as usize] {
                Flow::Start { outer, .. } | Flow::StartInvoked { outer, .. }
                    if scope != SubjectScope::InFunction && outer.is_some() && outer.0 < start =>
                {
                    outer.0
                }
                _ => return false,
            };
        }
    }
}

/// Indexes of one file that its checkers share.
#[derive(Default)]
pub(super) struct FlowIndexes {
    narrowing: OnceLock<Arc<NarrowingIndex>>,
    runs: OnceLock<Arc<FlowRunsIndex>>,
    dominators: OnceLock<Arc<dominators::DominatorIndex>>,
}

impl FlowIndexes {
    /// With those that `memo` has of `file`.
    pub(super) fn of(memo: &FlowMemo, file: FileId) -> FlowIndexes {
        let indexes = FlowIndexes::default();
        if memo.narrowing_index_file == Some(file) {
            let _ = indexes.narrowing.set(Arc::clone(&memo.narrowing));
        }
        if memo.runs.file == Some(file) {
            let _ = indexes.runs.set(Arc::clone(&memo.runs.index));
        }
        if memo.dominators.file == Some(file) {
            let _ = indexes.dominators.set(Arc::clone(&memo.dominators.index));
        }
        indexes
    }
}

#[derive(Default)]
struct FlowRuns {
    file: Option<FileId>,
    index: Arc<FlowRunsIndex>,
    /// How many of the first n keys are left without the settled ones at their end. Keys only become settled, so an entry
    /// only moves down.
    unsettled_keys: Vec<u32>,
    /// Indexed like `FlowRunsIndex::nodes`: the last node at or before this one in its run that can be a call
    /// that isn't idle, or `u32::MAX`, each combined with its own index by an exclusive or, so that the list begins with zeros.
    /// Calls only become idle, so an entry only moves down.
    last_busy_call: Vec<u32>,
}

impl std::ops::Deref for FlowRuns {
    type Target = FlowRunsIndex;
    #[inline]
    fn deref(&self) -> &FlowRunsIndex {
        &self.index
    }
}

/// Not in tsgo. The runs of a file's flow graph: assignments, call statements and array mutations,
/// each the antecedent of the next. Most of them leave a given reference alone. See
/// `skip_unrelated_nodes`.
#[derive(Default)]
pub(super) struct FlowRunsIndex {
    /// Indexed by flow node: its index in `nodes`, or `u32::MAX`.
    position: Vec<u32>,
    /// The runs, one after another. Node numbers ascend within a run.
    nodes: Vec<RunNode>,
    /// For each assignment and declaration: the `root_key` of its target, the target's first
    /// property as in `TestSubjects::chains`, and the node. Sorted.
    assignments: Vec<(u32, u32, u32)>,
    /// The assignments to `x.a.b` and longer, written with names and constant keys alone: `path_with_step`
    /// of the root and every step, and the node. Sorted. They are not in `assignments`: such a target is the
    /// reference or a prefix of it only if the reference begins with the same path. Without
    /// this, n assignments `F.prototype.m = ..` take n * n steps.
    deep_assignments: Vec<(u64, u32)>,
    /// Indexed like `assignments`. For `x += 1` or `x++`: the first of the assignments like it that
    /// lead up to it in its run, with nothing else that concerns `x` in between, calls aside. For
    /// any other entry: the entry itself. See `skip_compound_assignments`.
    first_compound_assignment: Vec<u32>,
    /// The assignments at which a walk for an access resolves the name of a key, in ascending
    /// order, and the key.
    computed_key_nodes: Vec<(u32, ExprId)>,
    /// The array mutations, sorted: the `root_key` of the array, or 0 if that doesn't tell whose it
    /// is, and the node. A walk for a reference of an automatic type may have something to do at
    /// each with its root, and at each with 0.
    array_mutations: Vec<(u32, u32)>,
    /// Indexed like `Bound::flow_edges`: where the stretch of edges from this one on ends, in which
    /// each edge is a later node of the same run than the edge before it.
    ascending_edges_end: Vec<u32>,
}

impl FlowMemo {
    #[inline]
    fn is_start_of_long_walk(&self, file: FileId, flow: FlowId) -> bool {
        let (of, starts) = &self.starts_of_long_walks;
        *of == Some(file) && starts[flow.idx() / 64] >> (flow.idx() % 64) & 1 != 0
    }

    fn note_start_of_long_walk(&mut self, file: FileId, flow: FlowId, nodes: usize) {
        let (of, starts) = &mut self.starts_of_long_walks;
        if *of != Some(file) {
            *of = Some(file);
            starts.clear();
            starts.resize(nodes / 64 + 1, 0);
        }
        starts[flow.idx() / 64] |= 1 << (flow.idx() % 64);
    }
}

impl FlowRunsIndex {
    fn last_mutation_about(&self, root: u32, up_to: u32) -> u32 {
        let last = |root: u32| {
            let mutations = &self.array_mutations;
            let after = mutations.partition_point(|&it| it <= (root, up_to));
            match mutations[..after].last() {
                Some(&(its_root, node)) if its_root == root => node,
                _ => 0,
            }
        };
        last(root).max(last(0))
    }

    /// The last node up to `flow` and the first node after it at which a walk for `reference` has
    /// something to do, calls and `keys_around` aside. 0 and `u32::MAX` if there is none.
    fn nodes_about(&self, root: u32, reference: &Reference, flow: FlowId) -> (u32, u32) {
        let (mut last, mut next) = (0, u32::MAX);
        let mut look_at = |first: u32| {
            let after = (self.assignments).partition_point(|&it| it <= (root, first, flow.0));
            if let Some(&(its_root, its_first, node)) = self.assignments[..after].last()
                && (its_root, its_first) == (root, first)
            {
                last = last.max(node);
            }
            if let Some(&(its_root, its_first, node)) = self.assignments.get(after)
                && (its_root, its_first) == (root, first)
            {
                next = next.min(node);
            }
        };
        look_at(TestSubjects::NO_PROPERTY);
        look_at(0);
        if !reference.path.is_empty() {
            look_at(TestSubjects::UNWRITTEN_KEY);
        }
        if let Some(AccessedName::Some(name)) = reference.path.first().map(|step| step.name.get()) {
            look_at(name.0.wrapping_add(1));
        }
        let mut path = u64::from(root);
        for (index, step) in reference.path.iter().enumerate() {
            let key = match step.name.get() {
                AccessedName::Some(name) => Some(key_of_name(name)),
                AccessedName::None => key_of_variable(step.variable),
                AccessedName::Unresolved(_) => None,
            };
            let Some(key) = key else {
                break;
            };
            path = path_with_step(path, key);
            if index == 0 {
                continue;
            }
            let deep = &self.deep_assignments;
            let after = deep.partition_point(|&it| it <= (path, flow.0));
            if let Some(&(its_path, node)) = deep[..after].last()
                && its_path == path
            {
                last = last.max(node);
            }
            if let Some(&(its_path, node)) = deep.get(after)
                && its_path == path
            {
                next = next.min(node);
            }
        }
        (last, next)
    }

    /// The last assignment up to `flow` and the first one after it at which a walk for `reference` has a key to name.
    /// 0 and `u32::MAX` if there is none.
    fn keys_around(&self, reference: &Reference, flow: FlowId) -> (u32, u32) {
        if reference.path.is_empty() {
            return (0, u32::MAX);
        }
        let keys = &self.computed_key_nodes;
        let after = keys.partition_point(|key| key.0 <= flow.0);
        let last = keys[..after].last().map_or(0, |key| key.0);
        let next = keys.get(after).map_or(u32::MAX, |key| key.0);
        (last, next)
    }
}

#[derive(Copy, Clone)]
struct RunNode {
    flow: u32,
    /// The index of the run's first node.
    run_start: u32,
    /// The index of the first shared node at or after this one in the run, or `u32::MAX`.
    next_shared: u32,
}

#[derive(Copy, Clone)]
struct KnownAfterFinallyBlock {
    declared: TypeId,
    initial: TypeId,
    reference: u32,
    found: FlowType,
    invocations: u32,
    furthest: u32,
}

/// What a walk that has `Walk::marks` finds at a flow node, if every walk for the reference finds
/// the same there. See `Walk::is_unshareable`.
#[derive(Copy, Clone)]
struct EvolvedArray {
    /// The declared type of the name and `initial_of`.
    declared: TypeId,
    initial: TypeId,
    /// The reference, if it has a path, as an index into `FlowMemo::references_of_kept_walks`.
    reference: u32,
    /// The type at the node. With `unmade`, the type that those elements are added to.
    ty: TypeId,
    unmade: Option<ElementsSoFar>,
    /// How many `getTypeAtFlowNode` invocations the walk nests from the node on, and how many
    /// steps it takes after it.
    invocations: u32,
    steps: u32,
    /// One of the nodes after it is shared or has several antecedents.
    passes_shared_node: bool,
    /// `invocations` may be too high. See `Walk::may_be_too_deep`.
    may_be_too_deep: bool,
    /// See `Walk::has_left_finally_block`.
    follows_finally_block: bool,
}

/// Not in tsgo. The types that one mutation after another adds to the element type of an evolving
/// array. Their union is made when something asks for it. `a.push(x)` only asks whether `a` is an
/// evolving array.
struct EvolvingElements {
    /// The evolving array type they're added to.
    base: TypeId,
    added: Vec<TypeId>,
    /// The members of `base`'s element type, and `added`.
    members: FxHashSet<TypeId>,
    /// The evolving array types made so far, each with how many of `added` it has, in ascending
    /// order.
    made: Vec<(u32, TypeId)>,
}

/// The first `count` of `FlowMemo::evolving_elements[list].added`.
#[derive(Copy, Clone)]
struct ElementsSoFar {
    list: u32,
    count: u32,
}

/// `FlowLoopKey`, with the `root_key` and the `path_key` of the reference in its place. Without them, n names in n nested loops
/// take n * n * n comparisons, and so do `a[0]` to `a[n]` behind n loops.
type FlowLoopKey = (FileId, FlowId, TypeId, TypeId, u32, u64);

/// `SwitchStatementLinks`. tsgo assigns both unconditionally, so they keep the first computation's
/// result even if it saw a loop's incomplete types.
#[derive(Default)]
struct SwitchStatementLinks {
    exhaustive_state: ExhaustiveState,
    /// `None` until `switchTypesComputed`.
    switch_types: Option<std::rc::Rc<[TypeId]>>,
}

/// `ExhaustiveState`
#[derive(Copy, Clone, PartialEq, Eq, Default)]
enum ExhaustiveState {
    #[default]
    Unknown,
    Computing,
    False,
    True,
}

/// How much of the type of a `switch` expression the cases cover.
#[derive(Copy, Clone)]
enum SwitchCoverage {
    Partial,
    Exhaustive,
    /// A query was rejected, which never happens in tsgo.
    Unresolved,
}

impl SwitchCoverage {
    fn exhaustive_if(is_exhaustive: bool) -> SwitchCoverage {
        match is_exhaustive {
            true => SwitchCoverage::Exhaustive,
            false => SwitchCoverage::Partial,
        }
    }
}

impl FlowMemo {
    #[inline]
    fn is_idle_call(&self, file: FileId, flow: FlowId) -> bool {
        self.settled_calls_of == Some(file)
            && self.settled_calls[flow.idx() / 64].1 & 1 << (flow.idx() % 64) != 0
    }

    #[inline]
    fn is_settled_call(&self, file: FileId, flow: FlowId) -> bool {
        self.settled_calls_of == Some(file)
            && self.settled_calls[flow.idx() / 64].0 & 1 << (flow.idx() % 64) != 0
    }

    /// True if `known`, the `unsettled` of an entry of `calls_before`, is still valid.
    #[inline]
    fn is_up_to_date(&self, file: FileId, known: u32) -> bool {
        known == 0
            || known == NEVER_RETURNS
            || known != u32::MAX && !self.is_settled_call(file, FlowId(known))
    }

    #[inline]
    fn known_calls_before(&self, flow: FlowId, paths: Paths) -> CallsBefore {
        let (unsettled, asserted) = self.calls_before[paths as usize][flow.idx()];
        CallsBefore {
            unsettled: !unsettled,
            asserted: SubjectSet(asserted),
        }
    }

    #[inline]
    fn note_calls_before(&mut self, flow: FlowId, paths: Paths, found: CallsBefore) {
        self.calls_before[paths as usize][flow.idx()] = (!found.unsettled, found.asserted.0);
    }

    /// False if a bit of a `CallsBefore::asserted` is that of another subject than this one.
    fn may_be_asserted(&self, subject: (u32, u32)) -> bool {
        self.asserted.contains(&subject)
    }

    /// True if the loop label `flow` is inside a `finally` block. A walk that passes it then leaves
    /// a type in `flowLoopCache` that a walk starting after the block wouldn't compute itself,
    /// because for that walk the block has fewer antecedents.
    #[inline]
    fn is_in_finally_block(&self, flow: FlowId) -> bool {
        let mut blocks = self.narrowing.finally_blocks.iter();
        blocks.any(|&(label, reduce)| label < flow.0 && flow.0 < reduce)
    }

    /// The last call of a row, up to a node, that isn't idle.
    fn last_active_call(&mut self, file: FileId, upto: RowCall) -> Option<u32> {
        let after = self.rows.calls.partition_point(|call| *call <= upto);
        let mut at = after;
        let found = loop {
            let call = match self.rows.calls[..at].last() {
                Some(call) if call.row == upto.row => call.node,
                _ => break None,
            };
            if !self.is_idle_call(file, FlowId(call)) {
                break Some(call);
            }
            at = self.rows.idle_from[at - 1] as usize;
        };
        let mut passed = after;
        while passed > at {
            passed = std::mem::replace(&mut self.rows.idle_from[passed - 1], at as u32) as usize;
        }
        found
    }

    fn cached_flow_loop_type(&self, key: &FlowLoopKey, reference: &Reference) -> Option<TypeId> {
        let cached = self.flow_loop_cache.get(key)?;
        let is_same = |c: &&(u32, TypeId)| self.flow_loop_references[c.0 as usize] == *reference;
        cached.iter().find(is_same).map(|c| c.1)
    }

    fn keep_reference(&mut self, reference: &Reference) -> u32 {
        if self.flow_loop_references.last() != Some(reference) {
            self.flow_loop_references.push(reference.clone());
        }
        (self.flow_loop_references.len() - 1) as u32
    }

    fn keep_reference_of_walk(&mut self, reference: &Reference) -> u32 {
        if self.references_of_kept_walks.last() != Some(reference) {
            self.references_of_kept_walks.push(reference.clone());
        }
        (self.references_of_kept_walks.len() - 1) as u32
    }

    /// Only walks in the file that is being checked or lowered find what earlier walks have left.
    pub(super) fn let_kept_walks_go(&mut self) {
        const ROOM_KEPT: usize = 4096;
        if self.evolved_arrays.capacity() > ROOM_KEPT {
            self.evolved_arrays = Default::default();
        }
        if self.references_of_kept_walks.capacity() > ROOM_KEPT {
            self.references_of_kept_walks = Vec::new();
        }
        self.evolved_arrays.clear();
        self.after_finally_blocks.clear();
        self.references_of_kept_walks.clear();
    }

    /// Overwrites what a walk in the meantime has stored.
    fn cache_flow_loop_type(&mut self, key: FlowLoopKey, reference: &Reference, ty: TypeId) {
        let references = &self.flow_loop_references;
        let cached = self.flow_loop_cache.entry(key).or_default();
        let is_same = |c: &&mut (u32, TypeId)| references[c.0 as usize] == *reference;
        if let Some(cached) = cached.iter_mut().find(is_same) {
            cached.1 = ty;
            return;
        }
        let index = self.keep_reference(reference);
        self.flow_loop_cache
            .entry(key)
            .or_default()
            .push((index, ty));
    }
}

/// `getNarrowedType`'s `checkDerived`. `Yes` means the test is `instanceof` or `#x in`, which uses
/// the declared `extends` relations. `No` means it's a type guard, which uses the subtype relation.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum CheckDerived {
    No,
    Yes,
}

/// How far narrowing from outside a function stays valid inside it.
#[derive(Copy, Clone)]
enum Crossing {
    No,
    /// `flowContainer` is nil.
    Yes,
    /// `flowContainer` is this many functions out from that of the reference.
    Times(u32),
    /// The expression reads a constant, so narrowing is valid up to `declarationContainer`. That's
    /// evaluated when a walk reaches the start of a function.
    UpToDeclaration(SymbolId, ExprId),
    /// The same, if the variable is no longer assigned after the expression is reached.
    PastLastAssignment(SymbolId, ExprId),
}

/// `FlowType`
#[derive(Copy, Clone)]
struct FlowType {
    ty: TypeId,
    /// It depends on the types collected so far by a loop whose analysis is in progress.
    incomplete: bool,
}

impl FlowType {
    /// `newFlowType`
    #[inline]
    fn new(ty: TypeId, incomplete: bool) -> FlowType {
        FlowType {
            ty: if incomplete && ty.is_never() {
                TypeId::SILENT_NEVER
            } else {
                ty
            },
            incomplete,
        }
    }
}

/// `sharedFlows[sharedFlowStart:]`
struct SharedFlows {
    /// The first entries. Only the first `count` are in use. Each has `EvolvedArray::invocations`
    /// too.
    first_entries: [(FlowId, FlowType, u32); 8],
    count: usize,
    /// The entries added once `first_entries` was full: a table with open addressing, at most half full. Its length is
    /// zero or a power of two. A free slot has no node.
    overflow_entries: Vec<(FlowId, FlowType, u32)>,
    overflow_count: usize,
}

impl Default for SharedFlows {
    fn default() -> Self {
        SharedFlows {
            first_entries: [(FlowId::NONE, FlowType::new(TypeId::NEVER, false), 0); 8],
            count: 0,
            overflow_entries: Vec::new(),
            overflow_count: 0,
        }
    }
}

impl SharedFlows {
    #[inline]
    fn get(&self, flow: FlowId) -> Option<(FlowType, u32)> {
        let first_entries = &self.first_entries[..self.count];
        match first_entries.iter().find(|known| known.0 == flow) {
            Some(known) => Some((known.1, known.2)),
            None if self.overflow_entries.is_empty() => None,
            None => self.get_overflow(flow),
        }
    }

    #[inline(never)]
    fn get_overflow(&self, flow: FlowId) -> Option<(FlowType, u32)> {
        let known = self.overflow_entries[self.overflow_slot(flow)];
        known.0.is_some().then_some((known.1, known.2))
    }

    /// Where `flow` is in `overflow_entries`, which isn't empty, or the free slot where it belongs.
    #[inline]
    fn overflow_slot(&self, flow: FlowId) -> usize {
        let entries = &self.overflow_entries[..];
        let mask = entries.len() - 1;
        let mut at =
            (flow.0.wrapping_mul(0x9E37_79B1) >> (32 - entries.len().trailing_zeros())) as usize;
        loop {
            let node = entries[at & mask].0;
            if node == flow || node.is_none() {
                return at & mask;
            }
            at += 1;
        }
    }

    #[cold]
    fn grow_overflow(&mut self) {
        let free = (FlowId::NONE, FlowType::new(TypeId::NEVER, false), 0);
        let len = (self.overflow_entries.len() * 4).max(64);
        for known in std::mem::replace(&mut self.overflow_entries, vec![free; len]) {
            if known.0.is_some() {
                let at = self.overflow_slot(known.0);
                self.overflow_entries[at] = known;
            }
        }
    }

    #[inline]
    fn push(&mut self, flow: FlowId, ty: FlowType, invocations: u32) {
        if let Some(free) = self.first_entries.get_mut(self.count) {
            *free = (flow, ty, invocations);
            self.count += 1;
            return;
        }
        self.push_overflow(flow, ty, invocations);
    }

    /// In tsgo, a node that's visited again while its type is computed gets two entries, and the
    /// search finds the first. So a second entry is dropped here.
    #[inline(never)]
    fn push_overflow(&mut self, flow: FlowId, ty: FlowType, invocations: u32) {
        if self.overflow_count * 2 >= self.overflow_entries.len() {
            self.grow_overflow();
        }
        let at = self.overflow_slot(flow);
        if self.overflow_entries[at].0.is_none() {
            self.overflow_entries[at] = (flow, ty, invocations);
            self.overflow_count += 1;
        }
    }
}

/// The union reduction that `getUnionOrEvolvingArrayType` uses.
#[derive(Copy, Clone)]
enum Join {
    /// `UnionReductionLiteral`
    Literal,
    /// `UnionReductionSubtype`
    Subtype,
}

/// The operation a `getTypeAtFlowNode` invocation applies to the type at `flow.Antecedent`.
enum Pending {
    Cond(ExprId, bool),
    Switch(StmtId, u32),
    Assert(ExprId),
    /// `a.push(x)`, `a[i] = x`, its flow node, and `Walk::steps` at that node.
    Mutation(ExprId, FlowId, u32),
    /// `x += 1`, `x++`
    Compound,
    /// `for (const k in x)`: `x` isn't null or undefined.
    NonNull,
    Nothing,
}

/// `getTypeAtFlowAssignment`'s result.
enum AtAssignment {
    Type(TypeId),
    /// The type at `flow.Antecedent`, with this operation applied.
    Antecedent(Pending),
    /// "Assignment doesn't affect reference"
    Unaffected,
}

/// How far the initial type of a walk has been determined.
#[derive(Copy, Clone, PartialEq, Eq)]
enum Start {
    /// From `Walk::initial`.
    Known,
    /// `Walk::initial` if `assumes_initialized`, which hasn't been evaluated yet, and `declared |
    /// undefined` otherwise.
    Unsettled,
    /// `declared | undefined`, which differs from `declared` and hasn't been created yet.
    Unassigned,
}

/// The last node of a `finally` block, and the `ReducedLabels` that a walk can reach from it.
type AfterFinallyBlock = (FlowId, ReducedLabels);

#[derive(Copy, Clone, Default, PartialEq, Eq, Hash)]
struct ReducedLabels(u64, u64);

impl ReducedLabels {
    fn of(label: FlowId, instead: FlowId) -> ReducedLabels {
        let mix = |mut word: u64| {
            word = (word ^ (word >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
            word = (word ^ (word >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
            word ^ (word >> 31)
        };
        let pair = u64::from(label.0) << 32 | u64::from(instead.0);
        ReducedLabels(
            mix(pair.wrapping_add(0x9e37_79b9_7f4a_7c15)),
            mix(pair.wrapping_mul(0xd1b5_4a32_d192_ed03).wrapping_add(1)),
        )
    }

    fn with(self, other: ReducedLabels) -> ReducedLabels {
        ReducedLabels(self.0.wrapping_add(other.0), self.1.wrapping_add(other.1))
    }

    fn without(self, other: ReducedLabels) -> ReducedLabels {
        ReducedLabels(self.0.wrapping_sub(other.0), self.1.wrapping_sub(other.1))
    }
}

struct Walk {
    reference: Reference,
    /// `refKey != nonDottedNameCacheKey`. `None` until a loop label needs it.
    has_reference_key: Option<bool>,
    declared: TypeId,
    /// The type of the reference where the walk ends without reaching an assignment. See
    /// `initial_of`.
    initial: TypeId,
    start: Start,
    crossing: Crossing,
    /// How many function starts the path to the current flow node has crossed. Each antecedent of a
    /// label reaches its function's start on its own path.
    crossed: u32,
    shared_flows: SharedFlows,
    furthest_from_shared_flows: u32,
    furthest_left_unpushed: u32,
    /// What `skip_to_dominator` has passed in a check and the walk has not yet counted. See
    /// `count_invocations_passed_by_skip`.
    invocations_passed_by_skip: (u32, u32),
    /// The highest `depth` since a mark that `flow_type` sets at an antecedent of a label, with what
    /// the walk has found in `sharedFlows` taken as found. tsgo has found it there too.
    reached: u32,
    first_label_reduced: u32,
    /// `reduceLabels`: the start of each `finally` block being traversed backwards, and the label
    /// whose antecedents are used instead.
    reduced: Vec<(FlowId, FlowId)>,
    /// How many entries of `reduced` have a label that isn't lower than the one below them. Without
    /// a loop there are none: the walk goes back through an outer block first.
    reduced_out_of_order: u32,
    instead_of: FxHashMap<FlowId, FlowId>,
    reduced_labels: ReducedLabels,
    highest_reduced: u32,
    /// See `flow_type_after_finally_block`.
    after_finally_blocks: FxHashMap<AfterFinallyBlock, (FlowType, u32)>,
    /// How many back edges of loops are being followed.
    back_edges: u32,
    /// It has passed a node with several antecedents, so it can reach a node a second time.
    has_passed_join: bool,
    steps: u32,
    /// The walk tries to skip once `steps` is past this. See `skip_unrelated_nodes`.
    next_skip: u32,
    /// How many steps the walk takes before it tries again, after a try that passed few nodes.
    steps_between_skips: u32,
    /// The same two for `skip_to_dominator`.
    next_far_skip: u32,
    steps_between_far_skips: u32,
    far_skipped: (u32, u32),
    /// How many of `steps` are in `FlowMemo::steps_of_long_walks`.
    steps_counted: u32,
    /// The number of nested `getTypeAtFlowNode` invocations that would be in progress.
    depth: u32,
    /// The depth reached `MAX_FLOW_DEPTH` (`flowAnalysisDisabled`), so the result is errorType.
    too_deep: bool,
    /// What is to be added to the evolving array type that the walk returned.
    unmade: Option<ElementsSoFar>,
    /// The highest `depth` since the invocation in progress began. Unless the walk `is_exact`, as
    /// if it had found nothing in `sharedFlows`.
    deepest: u32,
    /// `marks_of_walk` when the walk began, if it's for a name of an automatic type or, while the
    /// checker reads types alone, for a plain chain. While they stay the same, what it has found is
    /// final.
    marks: Option<((u64, u64), (u64, u64, u64), (u64, u64), (u64, u32))>,
    /// What the walk has found isn't final, or depends on where its reference is, other than
    /// through `initial_of`.
    is_unshareable: bool,
    /// The walk has gone back through a `finally` block. `sharedFlows` then has what it found in the
    /// block with the antecedents it had at the time, and an invocation that goes through the block
    /// with other antecedents ends there. So what is found from now on depends on what the walk
    /// has visited, except in a walk that begins with it.
    has_left_finally_block: bool,
    /// The walk only takes from `FlowMemo::evolved_arrays` what leaves `depth` as it is in tsgo.
    is_exact: bool,
    /// The walk has taken something else from there, so it may get deeper than in tsgo, where an
    /// invocation ends at a shared node that an earlier one has visited. It never gets less deep.
    /// If it gets too deep, an exact walk decides.
    may_be_too_deep: bool,
}

const MAX_STEPS: u32 = 2_000_000;
/// See `flow_type_after_finally_block`.
const LONG_EXACT_WALK: u32 = 10_000;
/// A walk that has taken this many steps starts to skip. See `skip_unrelated_nodes`.
const LONG_WALK: u32 = 32;
/// A walk that has taken this many steps pays for the index of `skip_to_dominator`.
const FAR_WALK: u32 = 1024;
/// So do the long walks of a file together, once they have taken this many steps for each of its nodes.
const STEPS_A_NODE_FOR_INDEX: u64 = 8;
/// A try of `skip_to_dominator` costs about as much as this many steps.
const WORTHWHILE_FAR_SKIP: u32 = 64;
/// A try to skip costs about as much as this many steps.
const WORTHWHILE_SKIP: u32 = 8;
/// A walk that has this many antecedents of a label ahead of it is long. See
/// `count_antecedents_with_type_of`.
const MANY_ANTECEDENTS: usize = 16;

/// After this many steps through a row, a walk looks in `Rows` for where to continue.
const LONG_ROW: u32 = 32;
/// After this many, it builds `Rows` for the file.
const ROW_WORTH_INDEXING: u32 = 512;

/// A key for a name or for `this`, not necessarily unique. 0 for any other root of a reference.
#[inline]
fn root_key(root: Root) -> u32 {
    match root {
        Root::Symbol(symbol) => symbol.0 << 2 | 1,
        Root::Global(name) => name.0 << 2 | 2,
        Root::This => 3,
        Root::Super
        | Root::ImportMeta
        | Root::NewTarget(_)
        | Root::Pattern(_)
        | Root::Params(_)
        | Root::Other => 0,
    }
}

fn key_of_name(name: Atom) -> u64 {
    u64::from(name.0) + 1
}

fn key_of_variable(variable: Root) -> Option<u64> {
    match root_key(variable) {
        0 => None,
        key => Some(1 << 32 | u64::from(key)),
    }
}

fn path_with_step(path: u64, step: u64) -> u64 {
    (path ^ step)
        .wrapping_mul(0x9E37_79B9_7F4A_7C15)
        .rotate_left(29)
}

enum PlainChain {
    No,
    MatchesNothing,
    Path(u64),
}

fn refilled<T: Copy>(list: &mut Vec<T>, len: usize, value: T) -> Vec<T> {
    let mut list = emptied(list);
    if list.capacity() < len {
        drop(list);
        list = Vec::with_capacity(len);
    }
    list.resize(len, value);
    list
}

/// Memory that is asked for anew stays with the system until it is written to.
fn fill_with_zeros(list: &mut Vec<(u32, u64)>, len: usize) {
    const FEW: usize = 1 << 16;
    if list.capacity() < len || len > FEW {
        *list = Vec::new();
    }
    if len > FEW {
        *list = vec![(0, 0); len];
        return;
    }
    list.clear();
    list.resize(len, (0, 0));
}

fn emptied<T>(list: &mut Vec<T>) -> Vec<T> {
    let mut list = std::mem::take(list);
    list.clear();
    list
}

/// The references a test can narrow.
#[derive(Copy, Clone, Default)]
struct TestSubjects {
    /// 0 means the test hasn't been analyzed.
    state: u32,
    /// The expressions `narrow` compares a reference with. For each: its root's `root_key`, and its
    /// first property's atom number plus one (`NO_PROPERTY` if it has no property, 0 if that's unknown or
    /// irrelevant).
    chains: [(u32, u32); 3],
}

/// The sink that `note_test` and `note_chain` report a test's subjects to.
trait NarrowingSubjects {
    fn add(&mut self, root: u32, first: u32);
    /// No further subjects need to be reported.
    fn is_full(&self) -> bool {
        false
    }
    /// Called for a key whose name can only be resolved by a query (`is_computed_key`). A walk
    /// resolves it only if its reference is an access: `isMatchingReference` compares the names of
    /// two accesses before their objects. Returns true to bail out.
    fn bails_on_computed_key(&mut self, key: ExprId) -> bool;
    /// Called when the test has a `&&` or `||`, for which `narrow` returns the union of two types
    /// narrowed from its input. For a reference that isn't a subject, that's
    /// `getUnionType([t, t])`, which is errorType if `t` is a name's error type and neverType if
    /// it's another `never`.
    fn add_union(&mut self);
}

impl NarrowingSubjects for TestSubjects {
    fn add(&mut self, root: u32, first: u32) {
        for chain in &mut self.chains {
            if chain.0 == 0 {
                *chain = (root, first);
                return;
            }
            if chain.0 == root && (chain.1 == first || chain.1 == 0) {
                return;
            }
        }
        self.state |= TestSubjects::ANYTHING;
    }

    fn is_full(&self) -> bool {
        self.state & TestSubjects::ANYTHING != 0
    }

    fn bails_on_computed_key(&mut self, _: ExprId) -> bool {
        self.state |= TestSubjects::ANYTHING;
        true
    }

    fn add_union(&mut self) {
        self.state |= TestSubjects::ANYTHING;
    }
}

/// A set of narrowing subjects that may claim to contain more than was added to it: one bit per
/// subject, chosen by a hash.
#[derive(Copy, Clone, Default)]
struct SubjectSet(u64);

impl SubjectSet {
    const EVERYTHING: SubjectSet = SubjectSet(u64::MAX);
    /// The bit that only `EVERYTHING` has.
    const EVERY_REFERENCE: u64 = 1 << 63;
    /// A key whose name a walk resolves if its reference is an access.
    const KEY_FOR_ACCESS: u64 = 1 << 62;
    /// In place of a first property: a subject with this root, whatever follows.
    const ANY_PROPERTY: u32 = u32::MAX - 1;

    #[inline]
    fn bit(root: u32, first: u32) -> u64 {
        let hash = (root ^ first.wrapping_mul(0x9e37_79b1)).wrapping_mul(0x85eb_ca6b);
        1 << ((u64::from(hash) * 62) >> 32)
    }

    #[inline]
    fn extend(&mut self, other: SubjectSet) {
        self.0 |= other.0;
    }
}

/// What the tests, `switch`es and assignments on the backward paths from a flow node are about,
/// without the back edges of loops.
#[derive(Copy, Clone, Default)]
struct SubjectsBefore {
    /// Up to the start of the function.
    in_function: SubjectSet,
    /// Also from where each function expression on the way is evaluated.
    with_outer_functions: SubjectSet,
    /// `with_outer_functions` without the targets of assignment expressions.
    without_assignments: SubjectSet,
}

/// What a flow node is about. A bit of `subjects` can be that of another subject, so whoever collects them keeps
/// each subject too: `IndexedSubjects` and `AssertedSubjects`.
#[derive(Copy, Clone, Default)]
struct NodeSubjects {
    subjects: SubjectSet,
    /// `add_union` was called.
    has_union: bool,
}

impl NodeSubjects {
    #[inline]
    fn add(&mut self, root: u32, first: u32) {
        self.subjects.0 |=
            SubjectSet::bit(root, first) | SubjectSet::bit(root, SubjectSet::ANY_PROPERTY);
    }

    fn bails_on_computed_key(&mut self, _: ExprId) -> bool {
        self.subjects.0 |= SubjectSet::KEY_FOR_ACCESS;
        false
    }
}

/// Collects what a node of a `NarrowingIndex` is about, and writes the rows of `NarrowingIndex::named` for it.
struct IndexedSubjects<'a> {
    about: NodeSubjects,
    named: &'a mut FxHashMap<(u32, u32, u32), [u32; 2]>,
    node: u32,
    /// `NarrowingIndex::start_of` of the node.
    start: u32,
    /// The node is the target of an assignment expression.
    is_assignment: bool,
    /// The root of the last subject. Its row for any property is written.
    last_root: u32,
}

impl IndexedSubjects<'_> {
    fn name(&mut self, root: u32, first: u32) {
        // Nodes come in ascending order, so the first one stays.
        let lowest = (self.named.entry((root, first, self.start))).or_insert([u32::MAX; 2]);
        lowest[0] = lowest[0].min(self.node);
        if !self.is_assignment {
            lowest[1] = lowest[1].min(self.node);
        }
    }
}

impl NarrowingSubjects for IndexedSubjects<'_> {
    fn add(&mut self, root: u32, first: u32) {
        self.about.add(root, first);
        self.name(root, first);
        // A test of many properties of one object names the object once.
        if root != self.last_root {
            self.last_root = root;
            self.name(root, SubjectSet::ANY_PROPERTY);
        }
    }

    fn bails_on_computed_key(&mut self, key: ExprId) -> bool {
        self.about.bails_on_computed_key(key)
    }

    fn add_union(&mut self) {
        self.about.has_union = true;
    }
}

/// Collects what an assertion is about, and keeps each subject in `FlowMemo::asserted`.
struct AssertedSubjects<'a> {
    about: NodeSubjects,
    asserted: &'a mut FxHashSet<(u32, u32)>,
}

impl NarrowingSubjects for AssertedSubjects<'_> {
    fn add(&mut self, root: u32, first: u32) {
        self.about.add(root, first);
        self.asserted.insert((root, first));
        self.asserted.insert((root, SubjectSet::ANY_PROPERTY));
    }

    fn bails_on_computed_key(&mut self, key: ExprId) -> bool {
        self.about.bails_on_computed_key(key)
    }

    fn add_union(&mut self) {
        self.about.has_union = true;
    }
}

/// Collects `FlowMemo::tests` for a test along with what its node is about.
struct NodeAndTestSubjects<'a, 'b>(&'a mut IndexedSubjects<'b>, TestSubjects);

impl NarrowingSubjects for NodeAndTestSubjects<'_, '_> {
    fn add(&mut self, root: u32, first: u32) {
        self.0.add(root, first);
        self.1.add(root, first);
    }

    fn bails_on_computed_key(&mut self, key: ExprId) -> bool {
        self.1.bails_on_computed_key(key);
        self.0.bails_on_computed_key(key)
    }

    fn add_union(&mut self) {
        self.0.add_union();
        self.1.add_union();
    }
}

/// The antecedents that a walk takes at a join, if nothing narrows or assigns its reference.
#[derive(Copy, Clone, PartialEq, Eq)]
enum Paths {
    /// It starts with the declared type, so it stops at the first antecedent that's reachable.
    First,
    /// All. It ends at the declaration of a name, from where `isReachableFlowNode` continues.
    ToDeclaration,
}

/// What `Checker::calls_before` found.
#[derive(Copy, Clone)]
struct CallsBefore {
    /// The result. `u32::MAX` means not computed.
    unsettled: u32,
    /// What the assertions passed on the way are about.
    asserted: SubjectSet,
}

impl CallsBefore {
    const UNKNOWN: CallsBefore = CallsBefore {
        unsettled: u32::MAX,
        asserted: SubjectSet(0),
    };
}

/// Collects `FlowRuns::assignments` for one node.
struct AssignmentSubjects<'a> {
    node: u32,
    assignments: &'a mut Vec<(u32, u32, u32)>,
    /// The node concerns the root whatever the reference's first property is.
    ignores_property: bool,
    keys: &'a mut Vec<(u32, ExprId)>,
}

impl NarrowingSubjects for AssignmentSubjects<'_> {
    fn add(&mut self, root: u32, first: u32) {
        if root != 0 {
            let first = match first {
                _ if self.ignores_property => 0,
                0 => TestSubjects::UNWRITTEN_KEY,
                first => first,
            };
            self.assignments.push((root, first, self.node));
        }
    }

    fn bails_on_computed_key(&mut self, key: ExprId) -> bool {
        self.keys.push((self.node, key));
        false
    }

    fn add_union(&mut self) {}
}

struct MutationSubjects<'a> {
    node: u32,
    mutations: &'a mut Vec<(u32, u32)>,
    concerns_anything: bool,
}

impl NarrowingSubjects for MutationSubjects<'_> {
    fn add(&mut self, root: u32, _: u32) {
        match root {
            0 => self.concerns_anything = true,
            _ => self.mutations.push((root, self.node)),
        }
    }

    fn bails_on_computed_key(&mut self, _: ExprId) -> bool {
        self.concerns_anything = true;
        true
    }

    fn add_union(&mut self) {}
}

impl TestSubjects {
    const NO_PROPERTY: u32 = u32::MAX;
    const UNWRITTEN_KEY: u32 = u32::MAX - 1;
    const KNOWN: u32 = 1;
    /// There are more subjects than `chains` can hold, a key whose name can only be resolved by a
    /// query, or a union (`add_union`).
    const ANYTHING: u32 = 2;

    /// True if one of `chains` can be `reference`, have it as a prefix, or be the object of its
    /// last property.
    #[inline]
    fn concerns(&self, reference: &Reference) -> bool {
        let root = root_key(reference.root);
        if root == 0 || self.state & TestSubjects::ANYTHING != 0 {
            return true;
        }
        let Some(first) = reference.path.first() else {
            return self.chains.iter().any(|chain| chain.0 == root);
        };
        let first = match first.name.get() {
            AccessedName::Some(name) => name.0.wrapping_add(1),
            AccessedName::None | AccessedName::Unresolved(_) => 0,
        };
        self.chains
            .iter()
            .any(|chain| chain.0 == root && (chain.1 == 0 || chain.1 == first))
    }
}

/// See `Checker::calls_before`.
const NEVER_RETURNS: u32 = u32::MAX - 1;

/// Key bit for `getAdjustedTypeWithFacts`. No constant in `facts` uses it.
const ADJUSTED: u32 = 1 << 31;
/// Sentinel in `FlowMemo::types_with_facts`. The answer can't be cached, so later calls compute it
/// without trying to cache it.
const NOT_CACHEABLE: u32 = u32::MAX;

/// The error `checkNonNullTypeWithReporter` reports.
#[derive(Copy, Clone)]
pub(super) enum NonNullError {
    /// 18046, 2571
    IsUnknown,
    /// `TypeFactsIsUndefined`, `TypeFactsIsNull`
    IsPossibly { undefined: bool, null: bool },
}

/// `TypeFacts`: the tests that are true for some value of a type.
pub(super) mod facts {
    pub(super) const TYPEOF_EQ_STRING: u32 = 1 << 0;
    pub(super) const TYPEOF_EQ_NUMBER: u32 = 1 << 1;
    pub(super) const TYPEOF_EQ_BIGINT: u32 = 1 << 2;
    pub(super) const TYPEOF_EQ_BOOLEAN: u32 = 1 << 3;
    pub(super) const TYPEOF_EQ_SYMBOL: u32 = 1 << 4;
    pub(super) const TYPEOF_EQ_OBJECT: u32 = 1 << 5;
    pub(super) const TYPEOF_EQ_FUNCTION: u32 = 1 << 6;
    pub(super) const TYPEOF_EQ_HOST_OBJECT: u32 = 1 << 7;
    pub(super) const TYPEOF_NE_STRING: u32 = 1 << 8;
    pub(super) const TYPEOF_NE_NUMBER: u32 = 1 << 9;
    pub(super) const TYPEOF_NE_BIGINT: u32 = 1 << 10;
    pub(super) const TYPEOF_NE_BOOLEAN: u32 = 1 << 11;
    pub(super) const TYPEOF_NE_SYMBOL: u32 = 1 << 12;
    pub(super) const TYPEOF_NE_OBJECT: u32 = 1 << 13;
    pub(super) const TYPEOF_NE_FUNCTION: u32 = 1 << 14;
    pub(super) const TYPEOF_NE_HOST_OBJECT: u32 = 1 << 15;
    pub(super) const EQ_UNDEFINED: u32 = 1 << 16;
    pub(super) const EQ_NULL: u32 = 1 << 17;
    pub(in crate::check) const EQ_UNDEFINED_OR_NULL: u32 = 1 << 18;
    pub(super) const NE_UNDEFINED: u32 = 1 << 19;
    pub(super) const NE_NULL: u32 = 1 << 20;
    pub(super) const NE_UNDEFINED_OR_NULL: u32 = 1 << 21;
    pub(in crate::check) const TRUTHY: u32 = 1 << 22;
    pub(in crate::check) const FALSY: u32 = 1 << 23;
    pub(in crate::check) const IS_UNDEFINED: u32 = 1 << 24;
    pub(in crate::check) const IS_NULL: u32 = 1 << 25;
    pub(super) const ALL: u32 = (1 << 27) - 1;

    /// All eight of `TYPEOF_NE_*`.
    const TYPEOF_NE: u32 = 0xff << 8;
    const NON_NULLISH: u32 = NE_UNDEFINED | NE_NULL | NE_UNDEFINED_OR_NULL;
    /// The extra facts that every type except `undefined`, `null` and `void` has without
    /// strictNullChecks. `StringFacts` is `StringStrictFacts` plus these.
    pub(super) const LOOSE: u32 = EQ_UNDEFINED | EQ_NULL | EQ_UNDEFINED_OR_NULL | FALSY;
    /// `BaseStringStrictFacts` and similar. For symbols, objects and functions: `SymbolStrictFacts`
    /// and similar, without `Truthy`.
    pub(super) const OF_STRING: u32 =
        TYPEOF_EQ_STRING | TYPEOF_NE & !TYPEOF_NE_STRING | NON_NULLISH;
    pub(super) const OF_NUMBER: u32 =
        TYPEOF_EQ_NUMBER | TYPEOF_NE & !TYPEOF_NE_NUMBER | NON_NULLISH;
    pub(super) const OF_BIGINT: u32 =
        TYPEOF_EQ_BIGINT | TYPEOF_NE & !TYPEOF_NE_BIGINT | NON_NULLISH;
    pub(super) const OF_BOOLEAN: u32 =
        TYPEOF_EQ_BOOLEAN | TYPEOF_NE & !TYPEOF_NE_BOOLEAN | NON_NULLISH;
    pub(super) const OF_SYMBOL: u32 =
        TYPEOF_EQ_SYMBOL | TYPEOF_NE & !TYPEOF_NE_SYMBOL | NON_NULLISH;
    pub(super) const OF_OBJECT: u32 = TYPEOF_EQ_OBJECT
        | TYPEOF_EQ_HOST_OBJECT
        | TYPEOF_NE & !(TYPEOF_NE_OBJECT | TYPEOF_NE_HOST_OBJECT)
        | NON_NULLISH;
    pub(super) const OF_FUNCTION: u32 = TYPEOF_EQ_FUNCTION
        | TYPEOF_EQ_HOST_OBJECT
        | TYPEOF_NE & !(TYPEOF_NE_FUNCTION | TYPEOF_NE_HOST_OBJECT)
        | NON_NULLISH;
    /// `VoidFacts`, `UndefinedFacts`, `NullFacts`
    pub(super) const OF_VOID: u32 =
        TYPEOF_NE | EQ_UNDEFINED | EQ_UNDEFINED_OR_NULL | NE_NULL | FALSY;
    pub(super) const OF_UNDEFINED: u32 = OF_VOID | IS_UNDEFINED;
    pub(super) const OF_NULL: u32 = TYPEOF_EQ_OBJECT
        | TYPEOF_NE & !TYPEOF_NE_OBJECT
        | EQ_NULL
        | EQ_UNDEFINED_OR_NULL
        | NE_UNDEFINED
        | FALSY
        | IS_NULL;
    /// `UnknownFacts`, which is `EmptyObjectFacts` too
    pub(super) const OF_UNKNOWN: u32 = ALL & !(IS_UNDEFINED | IS_NULL);
    pub(super) const OF_EMPTY_OBJECT_STRICT: u32 =
        OF_UNKNOWN & !(EQ_UNDEFINED | EQ_NULL | EQ_UNDEFINED_OR_NULL);
    /// `AllTypeofNE`
    pub(super) const ALL_TYPEOF_NE: u32 = TYPEOF_NE & !TYPEOF_NE_HOST_OBJECT | NE_UNDEFINED;
    /// `OrFactsMask`: the facts an intersection has if any of its members has them. It has the
    /// other facts only if all members have them.
    pub(super) const OR_MASK: u32 = TYPEOF_EQ_FUNCTION | TYPEOF_NE_OBJECT;
}

/// `typeofNEFacts`
fn typeof_ne_facts(name: Atom) -> u32 {
    match name {
        known::string => facts::TYPEOF_NE_STRING,
        known::number => facts::TYPEOF_NE_NUMBER,
        known::bigint => facts::TYPEOF_NE_BIGINT,
        known::boolean => facts::TYPEOF_NE_BOOLEAN,
        known::symbol => facts::TYPEOF_NE_SYMBOL,
        known::undefined => facts::NE_UNDEFINED,
        known::object => facts::TYPEOF_NE_OBJECT,
        known::function => facts::TYPEOF_NE_FUNCTION,
        _ => facts::TYPEOF_NE_HOST_OBJECT,
    }
}

/// `getNotEqualFactsFromTypeofSwitch`. Returns the facts that hold when none of the clauses outside
/// `from..to` was entered.
fn not_equal_facts_from_typeof_switch(witnesses: &[Atom], from: usize, to: usize) -> u32 {
    witnesses
        .iter()
        .enumerate()
        .filter(|&(i, name)| !(from..to).contains(&i) && name.is_some())
        .fold(0, |all, (_, &name)| all | typeof_ne_facts(name))
}

/// `getBranchLabelAntecedents`
fn branch_label_antecedents<'b>(
    bound: &'b Bound,
    flow: FlowId,
    reduced: &[(FlowId, FlowId)],
) -> &'b [FlowId] {
    let (start, len) = branch_label_edges(bound, flow, reduced);
    bound.edges(start, len)
}

/// `branch_label_antecedents` as a range of `Bound::flow_edges`: its start and length.
#[inline]
fn branch_label_edges(bound: &Bound, flow: FlowId, reduced: &[(FlowId, FlowId)]) -> (u32, u32) {
    let reduced = reduced.iter().rev().find(|r| r.0 == flow);
    match bound.flow[reduced.map_or(flow, |r| r.1).idx()] {
        Flow::Label { start, len } => (start, len),
        _ => (0, 0),
    }
}

#[derive(Copy, Clone)]
struct Trees<'p, 's> {
    file: FileId,
    hir: &'p File<'s>,
    bound: &'p Bound<'s>,
}

impl Walk {
    fn new(reference: Reference, declared: TypeId, initial: TypeId, crossing: Crossing) -> Walk {
        Walk {
            reference,
            has_reference_key: None,
            declared,
            initial,
            start: Start::Known,
            crossing,
            crossed: 0,
            shared_flows: SharedFlows::default(),
            furthest_from_shared_flows: 0,
            furthest_left_unpushed: 0,
            invocations_passed_by_skip: (0, 0),
            reached: 0,
            first_label_reduced: u32::MAX,
            reduced: Vec::new(),
            reduced_out_of_order: 0,
            instead_of: FxHashMap::default(),
            reduced_labels: ReducedLabels::default(),
            highest_reduced: 0,
            after_finally_blocks: FxHashMap::default(),
            back_edges: 0,
            has_passed_join: false,
            steps: 0,
            next_skip: LONG_WALK,
            next_far_skip: 0,
            steps_between_far_skips: 0,
            far_skipped: (0, 0),
            steps_counted: 0,
            steps_between_skips: 0,
            depth: 0,
            too_deep: false,
            unmade: None,
            deepest: 0,
            marks: None,
            is_unshareable: false,
            has_left_finally_block: false,
            is_exact: false,
            may_be_too_deep: false,
        }
    }

    #[inline]
    fn has_far_skipped(&self, flow: FlowId) -> bool {
        self.far_skipped.0 < flow.0 && flow.0 <= self.far_skipped.1
    }

    #[inline]
    fn furthest(&self) -> u32 {
        self.furthest_from_shared_flows
            .max(self.furthest_left_unpushed)
    }

    /// Starts over, as an exact walk if `is_exact`.
    fn start_over(&mut self, is_exact: bool) {
        let reference = self.reference.clone();
        let fresh = Walk::new(reference, self.declared, self.initial, self.crossing);
        *self = Walk {
            has_reference_key: self.has_reference_key,
            start: self.start,
            marks: self.marks,
            is_exact,
            ..fresh
        };
    }
}

/// `getBindingElementPropertyName`
fn binding_element_property_name(hir: &File, prop: PatPropId) -> PropKey {
    match (hir[prop].key, hir[hir[prop].value].kind) {
        (PropKey::None, PatKind::Ident(name)) => PropKey::Name(name),
        (key, _) => key,
    }
}

/// `x.name`, where `x` is what is being narrowed.
#[derive(Copy, Clone)]
struct Access {
    name: Atom,
    /// `x?.name`
    optional: bool,
    /// `x!.name`
    non_null: bool,
}

/// The constant or enum member that `tryGetNameFromEntityNameExpression` takes a name from.
#[derive(Copy, Clone)]
struct KeyConstant {
    sym: Sym,
    /// `symbol.ValueDeclaration` and its file.
    file: FileId,
    declaration: Node,
    /// The name of a variable declaration.
    variable: Option<PatId>,
    /// `declaration.Type()`
    annotation: TypeNodeId,
    initializer: ExprId,
    /// The name of an enum member.
    member_name: Atom,
}

/// `IsFunctionOrSourceFile`
pub(super) fn is_function_or_source_file(kind: Kind) -> bool {
    kind.is_function_like() || kind == Kind::SourceFile
}

/// `FindAncestor(node, IsFunctionOrSourceFile)`
fn function_or_source_file_of(hir: &File, node: Node) -> Node {
    hir.find_ancestor(node, |n| is_function_or_source_file(hir.kind(n)))
}

/// True for the nodes at which `markNodeAssignmentsWorker` returns without visiting the children.
fn is_skipped_by_mark_node_assignments(kind: Kind) -> bool {
    kind.is_type_node()
        || matches!(
            kind,
            Kind::InterfaceDeclaration
                | Kind::TypeAliasDeclaration
                | Kind::JSTypeAliasDeclaration
                | Kind::EnumDeclaration
        )
}

/// What a walk for an access has at a flow node as long as nothing has narrowed the access.
#[derive(Copy, Clone, PartialEq, Eq)]
enum Unnarrowed {
    /// The declared type.
    Declared,
    /// `unreachableNeverType`, or the `never` of a join that no path reaches.
    Never,
    /// The error type of a walk that got too deep.
    Error,
}

/// A walk for an element access that looks for where `getTypeAtFlowNode` resolves its key. See
/// `Checker::resolves_key_of_access`.
struct KeyWalk {
    reference: Reference,
    /// The type of the access, if it's known. That's the declared type as long as nothing has
    /// narrowed the access.
    declared: Option<TypeId>,
    /// `FlowState.reduceLabels`
    reduced: Vec<(FlowId, FlowId)>,
    /// `sharedFlows`
    shared: FxHashMap<FlowId, Unnarrowed>,
    /// `FlowState.depth`
    depth: u32,
}

/// True if `isMatchingReference(access, target)` gets the name of `access`: `target` is an access
/// too, under `!`, as the left side of an assignment or the right side of a comma.
fn is_access_target(hir: &File, mut target: ExprId) -> bool {
    loop {
        target = match hir[target].kind {
            ExprKind::Dot { .. } | ExprKind::Index { .. } => return true,
            ExprKind::NonNull(operand) => operand,
            ExprKind::Assign { target, .. } => target,
            ExprKind::Binary {
                op: BinOp::Comma,
                right,
                ..
            } => right,
            _ => return false,
        };
    }
}

/// What `optionalChainContainsReference(e, ..)` compares with the reference: the expression that
/// each link of the optional chain `e` is applied to, from the last link to the first.
fn optional_chain_links(hir: &File, e: ExprId) -> impl Iterator<Item = ExprId> {
    let mut source = Some(e);
    // `IsOptionalChain`: the parser gives `x!` `NodeFlagsOptionalChain` when it finds a link
    // without `?.` after it (`tryReparseOptionalChain`).
    let mut is_before_link = false;
    std::iter::from_fn(move || {
        let (expression, chain) = match hir.checked_kind(source?) {
            ExprKind::Dot { obj, chain, .. } | ExprKind::Index { obj, chain, .. } => (obj, chain),
            ExprKind::Call(c) => (hir[c].callee, hir[c].chain),
            ExprKind::NonNull(x) if is_before_link => (x, Chain::Continue),
            _ => return None,
        };
        if chain == Chain::No {
            return None;
        }
        is_before_link = chain == Chain::Continue;
        // A parenthesized expression isn't a chain.
        source = (!is_parenthesized(hir, expression)).then_some(expression);
        Some(expression)
    })
}

/// True if `e` is the `a` of `a?.b`, `a ?? b` or `a ??= b`, which `narrowType` tests for being
/// non-nullish, not for truthiness.
fn is_tested_for_presence(hir: &File, bound: &Bound, e: ExprId) -> bool {
    let Parent::Expr(parent) = bound.parent_of_expr(e) else {
        return false;
    };
    match hir.checked_kind(parent) {
        ExprKind::Dot {
            obj,
            chain: Chain::Start,
            ..
        }
        | ExprKind::Index {
            obj,
            chain: Chain::Start,
            ..
        } => obj == e,
        ExprKind::Call(c) => hir[c].chain == Chain::Start && hir[c].callee == e,
        ExprKind::Binary {
            op: BinOp::Nullish,
            left,
            ..
        } => left == e,
        ExprKind::Assign {
            op: Some(BinOp::Nullish),
            target,
            ..
        } => target == e,
        _ => false,
    }
}

/// "A matching dotted name might also be an expando property on a function *expression*": true if
/// `target` declares a constant, or a variable of a JavaScript file, whose initializer is a function
/// expression or an arrow function. A walk for a property of that name goes on to what's before it.
fn declares_function_expression(hir: &File, target: FlowTarget) -> bool {
    let FlowTarget::Var(d) = target else {
        return false;
    };
    let (declaration, init) = (&hir[d], hir[d].init);
    init.is_some()
        && (hir.is_js()
            || matches!(
                declaration.kind,
                VarKind::Const | VarKind::Using | VarKind::AwaitUsing
            ))
        && matches!(hir[init].kind, ExprKind::Fn(f) if matches!(hir[f].kind, FnKind::Expr | FnKind::Arrow))
        && !is_parenthesized(hir, init)
}

/// True for `x = y`, `x ??= y` and the like, and `(x = y)!`.
fn is_assignment(hir: &File, mut e: ExprId) -> bool {
    while let ExprKind::NonNull(operand) = hir[e].kind {
        e = operand;
    }
    matches!(hir[e].kind, ExprKind::Assign { .. })
}

/// True if `markNodeAssignments` reaches the identifier `node` from one of the functions in `marked`.
pub(super) fn is_marked(hir: &File, marked: &crate::util::FxHashSet<Node>, node: Node) -> bool {
    let mut is_marked = false;
    hir.find_ancestor(hir.parent(node), |n| {
        is_marked = marked.contains(&n);
        is_marked || is_skipped_by_mark_node_assignments(hir.kind(n))
    });
    is_marked
}

/// `markNodeAssignmentsWorker`'s `referencingFunction != declaringFunction` for `node`, an identifier
/// that assigns to a variable of `declaring_function`. Returns `None` if the walk of
/// `declaring_function` doesn't reach `node`.
fn is_marked_in_nested_function(hir: &File, declaring_function: Node, node: Node) -> Option<bool> {
    let mut referencing_function = Node::NONE;
    let mut is_marked = false;
    hir.find_ancestor(hir.parent(node), |n| {
        let kind = hir.kind(n);
        if is_skipped_by_mark_node_assignments(kind) {
            return true;
        }
        if referencing_function.is_none() && is_function_or_source_file(kind) {
            referencing_function = n;
        }
        is_marked = n == declaring_function;
        is_marked
    });
    is_marked.then_some(referencing_function != declaring_function)
}

/// See `Checker::begin_memoizable`.
struct Memoizable {
    scope: Scope,
    /// The enclosing values of `Checker::relation_too_complex` and `Checker::reliability`.
    too_complex: bool,
    reliability: u8,
}

impl<'p, 's> Checker<'p, 's> {
    /// Returns `work`'s result, plus a `Stored` if it may go in a memo table. That requires the
    /// result to be final, and that recomputing it wouldn't raise any of the flags that relations,
    /// unions and intersections raise for their callers.
    fn run_memoizable<T>(&mut self, work: impl FnOnce(&mut Self) -> T) -> (T, Option<Stored>) {
        let begun = self.begin_memoizable();
        let result = work(self);
        (result, self.end_memoizable(begun))
    }

    /// `run_memoizable` for work whose result tsgo doesn't cache. It also requires that nothing `work` read was only
    /// valid for the queries in progress, or depended on how deep they are.
    pub(super) fn run_undisturbed<T>(
        &mut self,
        work: impl FnOnce(&mut Self) -> T,
    ) -> (T, Option<Stored>) {
        let marks = |c: &Self| {
            let cuts = (
                c.constraint_cuts.get(),
                c.comparisons_of_deeply_nested_types,
            );
            (
                c.taints,
                c.untainting_events.get(),
                c.in_progress_variance_reads,
                c.interruptions(),
                cuts,
            )
        };
        let before = marks(self);
        let (result, stored) = self.run_memoizable(work);
        let is_undisturbed = marks(self) == before && !self.is_innermost_tainted();
        (result, stored.filter(|_| is_undisturbed))
    }

    /// `run_memoizable` split in two, for work that isn't a single call. Pairs can nest.
    fn begin_memoizable(&mut self) -> Memoizable {
        Memoizable {
            scope: self.begin_scope(),
            too_complex: std::mem::take(&mut self.relation_too_complex),
            reliability: std::mem::take(&mut self.reliability),
        }
    }

    fn end_memoizable(&mut self, begun: Memoizable) -> Option<Stored> {
        let raises_no_flag = !self.relation_too_complex && self.reliability == 0;
        self.relation_too_complex |= begun.too_complex;
        self.reliability |= begun.reliability;
        let stored = self.end_scope_by_counters(begun.scope).ok();
        stored.filter(|_| raises_no_flag)
    }

    // ───────────────────────────── truthiness ─────────────────────────────

    /// True for the types `getDefinitelyFalsyPartOfType` returns unchanged, except `any` and
    /// `unknown`. `NaN` isn't one of them.
    fn is_definitely_falsy(&self, ty: TypeId) -> bool {
        match *self.data(ty) {
            // `void`, and `undefined` and `null` of any kind.
            _ if self.is_nullish(ty) => true,
            TypeData::BoolLit { value, .. } => !value,
            TypeData::StringLit { value, .. }
            | TypeData::EnumLit {
                value: EnumValue::String(value),
                ..
            } => value == known::empty,
            TypeData::NumberLit { bits, .. }
            | TypeData::EnumLit {
                value: EnumValue::Number(bits),
                ..
            } => f64::from_bits(bits) == 0.0,
            TypeData::BigIntLit { text, .. } => self
                .atoms()
                .bytes(text)
                .iter()
                .all(|&c| c == b'0' || c == b'n'),
            _ => false,
        }
    }

    /// `hasTypeFacts(ty, TypeFactsFalsy)`. `never` has no facts. Without strictNullChecks every
    /// other type has this fact.
    pub fn can_be_falsy(&mut self, ty: TypeId) -> bool {
        self.has_type_facts(ty, facts::FALSY)
    }

    /// `hasTypeFacts(ty, TypeFactsTruthy)`
    pub fn can_be_truthy(&mut self, ty: TypeId) -> bool {
        self.has_type_facts(ty, facts::TRUTHY)
    }

    /// `hasTypeFacts(ty, TypeFactsEQUndefinedOrNull)`
    pub fn can_be_nullish(&mut self, ty: TypeId) -> bool {
        self.has_type_facts(ty, facts::EQ_UNDEFINED_OR_NULL)
    }

    /// `hasTypeFacts(ty, TypeFactsIsUndefined)`
    pub(super) fn is_possibly_undefined(&mut self, ty: TypeId) -> bool {
        self.has_type_facts(ty, facts::IS_UNDEFINED)
    }

    /// `hasTypeFacts(ty, TypeFactsEQUndefined)`
    pub(super) fn can_equal_undefined(&mut self, ty: TypeId) -> bool {
        self.has_type_facts(ty, facts::EQ_UNDEFINED)
    }

    /// `getTypeWithFacts(ty, TypeFactsNEUndefined)`
    pub(super) fn type_with_ne_undefined(&mut self, ty: TypeId) -> TypeId {
        self.type_with_facts(ty, facts::NE_UNDEFINED)
    }

    /// `extractDefinitelyFalsyTypes`. Returns `ty`'s falsy values: `""` for `string`, nothing for
    /// an object or a type parameter.
    pub fn definitely_falsy_part(&mut self, ty: TypeId) -> TypeId {
        self.map_type(ty, |c, m| match c.data(m) {
            TypeData::Intrinsic(Intrinsic::String) => c.string_literal(known::empty, false),
            TypeData::Intrinsic(Intrinsic::Number) => c.number_literal(0.0, false),
            TypeData::Intrinsic(Intrinsic::BigInt) => {
                let zero = c.atoms().intern(b"0");
                c.intern(TypeData::BigIntLit {
                    text: zero,
                    negative: false,
                    fresh: false,
                })
            }
            TypeData::Intrinsic(
                Intrinsic::Any
                | Intrinsic::Error
                | Intrinsic::Auto
                | Intrinsic::IntrinsicMarker
                | Intrinsic::NonInferrableAny
                | Intrinsic::Unknown
                | Intrinsic::Unresolved,
            )
            | TypeData::UnresolvedName { .. } => m,
            _ if c.is_definitely_falsy(m) => m,
            _ => TypeId::NEVER,
        })
    }

    /// `removeDefinitelyFalsyTypes`
    pub fn remove_definitely_falsy(&mut self, ty: TypeId) -> TypeId {
        self.type_with_facts(ty, facts::TRUTHY)
    }

    // ───────────────────────────── facts ─────────────────────────────

    /// `getTypeFacts`. Returns the facts in `mask` that `ty` has.
    fn type_facts(&mut self, ty: TypeId, mask: u32) -> u32 {
        self.type_facts_worker(ty, mask) & mask
    }

    /// `hasTypeFacts`
    pub(super) fn has_type_facts(&mut self, ty: TypeId, mask: u32) -> bool {
        self.type_facts(ty, mask) != 0
    }

    /// `getTypeFactsWorker`. Only the facts in `mask` have to be correct.
    fn type_facts_worker(&mut self, ty: TypeId, mask: u32) -> u32 {
        use facts::*;
        // Its constraint is circular.
        if self.is_stack_low() {
            return OF_UNKNOWN;
        }
        let strict = self.p.files.options.strict_null_checks;
        // A deferred type uses its constraint, and so does an intersection. A template literal type
        // that references no type parameter is its own constraint.
        let ty = if self.is_deferred(ty)
            || self.is_intersection(ty)
            || self.is_instantiable(ty) && self.has_type_variables(ty)
        {
            self.base_constraint_of(ty).unwrap_or(TypeId::UNKNOWN)
        } else {
            ty
        };
        let facts_for = |base: u32, truthy: bool, falsy: bool| {
            let truthy = if truthy { TRUTHY } else { 0 };
            let falsy = if !strict {
                LOOSE
            } else if falsy {
                FALSY
            } else {
                0
            };
            base | truthy | falsy
        };
        match self.data(ty) {
            TypeData::Intrinsic(Intrinsic::String) | TypeData::StringMapping { .. } => {
                facts_for(OF_STRING, true, true)
            }
            TypeData::StringLit { value, .. }
            | TypeData::EnumLit {
                value: EnumValue::String(value),
                ..
            } => {
                let is_empty = *value == known::empty;
                facts_for(OF_STRING, !is_empty, is_empty)
            }
            TypeData::Template { .. } => facts_for(OF_STRING, true, false),
            TypeData::Intrinsic(Intrinsic::Number) | TypeData::Enum { .. } => {
                facts_for(OF_NUMBER, true, true)
            }
            TypeData::NumberLit { bits, .. }
            | TypeData::EnumLit {
                value: EnumValue::Number(bits),
                ..
            } => {
                let is_zero = f64::from_bits(*bits) == 0.0;
                facts_for(OF_NUMBER, !is_zero, is_zero)
            }
            TypeData::Intrinsic(Intrinsic::BigInt) => facts_for(OF_BIGINT, true, true),
            TypeData::BigIntLit { .. } => {
                let is_zero = self.is_definitely_falsy(ty);
                facts_for(OF_BIGINT, !is_zero, is_zero)
            }
            TypeData::BoolLit { value, .. } => facts_for(OF_BOOLEAN, *value, !*value),
            TypeData::Intrinsic(Intrinsic::Void) => OF_VOID,
            TypeData::Intrinsic(
                Intrinsic::Undefined | Intrinsic::Missing | Intrinsic::UndefinedWidening,
            ) => OF_UNDEFINED,
            TypeData::Intrinsic(Intrinsic::Null | Intrinsic::NullWidening) => OF_NULL,
            TypeData::Intrinsic(Intrinsic::Symbol) | TypeData::UniqueSymbol { .. } => {
                facts_for(OF_SYMBOL, true, false)
            }
            TypeData::Intrinsic(Intrinsic::Object) | TypeData::EvolvingArray(_) => {
                facts_for(OF_OBJECT, true, false)
            }
            TypeData::Intrinsic(
                Intrinsic::Never
                | Intrinsic::SilentNever
                | Intrinsic::UnreachableNever
                | Intrinsic::ImplicitNever
                | Intrinsic::UniqueLiteral,
            ) => 0,
            TypeData::Union(parts) => self.facts_of_union(ty, parts, mask),
            // `getIntersectionTypeFacts`: next to a primitive, object types are tags.
            TypeData::Intersection(parts) => {
                let ignore_objects = self.maybe_type_of_kind(ty, tf::PRIMITIVE);
                let (mut ored, mut anded) = (0, ALL);
                for &p in parts.iter() {
                    if !(ignore_objects && self.is_object_type(p)) {
                        let f = self.type_facts_worker(p, mask);
                        ored |= f;
                        anded &= f;
                    }
                }
                ored & OR_MASK | anded & !OR_MASK
            }
            _ if self.is_object_type(ty) => {
                let (function, object) = (
                    facts_for(OF_FUNCTION, true, false),
                    facts_for(OF_OBJECT, true, false),
                );
                let empty = if strict {
                    OF_EMPTY_OBJECT_STRICT
                } else {
                    OF_UNKNOWN
                };
                // Its members are resolved for any of these facts, even the ones all three sets
                // share, because resolving them resolves its base types.
                if mask & (empty | function | object) == 0 {
                    0
                } else if self.is_anonymous_object_type(ty) && self.is_empty_object_type(ty) {
                    empty
                } else if self.is_function_object_type(ty) {
                    function
                } else {
                    object
                }
            }
            _ => OF_UNKNOWN,
        }
    }

    fn facts_of_union(&mut self, union: TypeId, parts: &[TypeId], mask: u32) -> u32 {
        let mut facts = 0;
        let mut rest = parts;
        let before = self.marks_of_facts();
        if parts.len() >= Growth::MIN_MEMBERS {
            if let Some(&known) = self.flow_memo.facts_of_unions.get(&(union, mask)) {
                return known;
            }
            if let Some(growth) = self.grown_unions.get(&union)
                && let Some(&known) = self.flow_memo.facts_of_unions.get(&(growth.from, mask))
            {
                (facts, rest) = (known, std::slice::from_ref(&parts[growth.at]));
            }
        }
        for &part in rest {
            facts |= self.type_facts_worker(part, mask);
        }
        if parts.len() >= Growth::MIN_MEMBERS && before == self.marks_of_facts() {
            self.flow_memo.facts_of_unions.insert((union, mask), facts);
        }
        facts
    }

    /// While they stay the same, the facts that were found are final.
    fn marks_of_facts(&self) -> ((u64, u64), u64) {
        (self.non_cacheable_mark(), self.times_cut_short.get())
    }

    /// `isFunctionObjectType`
    fn is_function_object_type(&mut self, ty: TypeId) -> bool {
        let Some(members) = self.members(ty) else {
            return false;
        };
        if members.has_signatures() {
            return true;
        }
        if members.resolved.prop(known::bind).is_none() {
            return false;
        }
        let function = self.global_ref(known::Function, &[]);
        self.is_subtype(ty, function)
    }

    /// `getTypeWithFacts`
    fn type_with_facts(&mut self, ty: TypeId, include: u32) -> TypeId {
        self.cached_type_with_facts(ty, include, |c| c.members_with_facts(ty, include))
    }

    fn members_with_facts(&mut self, ty: TypeId, include: u32) -> TypeId {
        if self.parts(ty).len() < Growth::MIN_MEMBERS {
            return self.filter(ty, |c, m| c.has_type_facts(m, include));
        }
        let before = self.marks_of_facts();
        let kept = match self.members_of_grown_union_with_facts(ty, include) {
            Some(kept) => kept,
            None => self.filter(ty, |c, m| c.has_type_facts(m, include)),
        };
        if before == self.marks_of_facts() {
            (self.flow_memo.unions_with_facts).insert((ty, include), kept);
        }
        kept
    }

    fn members_of_grown_union_with_facts(&mut self, ty: TypeId, include: u32) -> Option<TypeId> {
        let growth = self.growth_of(ty)?;
        let key = (growth.from, include);
        let so_far = *self.flow_memo.unions_with_facts.get(&key)?;
        let keeps_added = self.has_type_facts(growth.added, include);
        self.filter_grown_union(ty, growth, so_far, keeps_added)
    }

    /// FOR SPEED: returns the result of `compute` for `ty`, cached in `FlowMemo::types_with_facts`
    /// under `ty` and `key`. A file's tests for truthiness, `undefined` and `null` involve only a
    /// few types, and so do its `x!` and `x?.y` expressions.
    ///
    /// A result is cached only if computing it didn't change `Traces`. It didn't run a query,
    /// create a type, report an error or instantiate anything. So every lookup it made was a hit in
    /// a table that never drops entries, and the next computation would do the same. That excludes
    /// the first computation for a type whose members it resolves. It also excludes every
    /// computation that makes `NonNullable<T>` for a member, because `type_alias_instantiation`
    /// increments `instantiation_count` every time.
    fn cached_type_with_facts(
        &mut self,
        ty: TypeId,
        key: u32,
        compute: impl Fn(&mut Self) -> TypeId,
    ) -> TypeId {
        if !self.can_cache_type_facts() {
            return compute(self);
        }
        if let Some(known) = self.flow_memo.types_with_facts.get(ty.0, key) {
            if known == NOT_CACHEABLE {
                return compute(self);
            }

            return TypeId(known);
        }
        let counter_snapshot = |c: &Self| (c.counter_snapshot(), c.times_cut_short.get(), c.taints);
        let resolved = |c: &Self| (c.work, c.types().first_new_type_id());
        let (before, resolved_before) = (counter_snapshot(self), resolved(self));
        let (narrowed, stored) = self.run_memoizable(&compute);
        // `types_with_facts` can evict the answer, so this scope isn't counted. See
        // `Checker::scopes_begun`.
        self.scopes_begun -= 1;
        if stored.is_some() && counter_snapshot(self) == before {
            let facts_cache = &mut self.flow_memo.types_with_facts;
            facts_cache.put(ty.0, key, narrowed.0);
        } else if stored.is_some() && resolved(self) == resolved_before {
            // Nothing was resolved, so the next computation would change `Traces` the same way.
            let facts_cache = &mut self.flow_memo.types_with_facts;
            facts_cache.put(ty.0, key, NOT_CACHEABLE);
        }
        narrowed
    }

    /// True if the checker's current state can't change the result or the side effects of a
    /// `cached_type_with_facts` computation in a way that `Traces` doesn't show. False in two states:
    /// - An instantiation is in progress. While a mapper is active, `instantiate` with that mapper
    ///   counts only once per type. Also, `instantiate` checks `index_infos_in_instantiation` before it
    ///   looks in a table.
    /// - The checker is idle. Every comparison then starts with `instantiation_count` at 0.
    fn can_cache_type_facts(&self) -> bool {
        let is_idle = self.stack.is_empty()
            && self.current_source_element.is_none()
            && self.outermost_comparison.is_none();
        !is_idle && self.instantiation_depth == 0 && self.index_infos_in_instantiation.is_empty()
    }

    /// `getAdjustedTypeWithFacts`
    fn adjusted_type_with_facts(&mut self, ty: TypeId, include: u32) -> TypeId {
        use facts::*;
        if self.is_any(ty) {
            // `any` has every fact. Intersecting with `{}` below turns an error type into
            // `errorType` and `autoType` into `anyType`.
            let is_intersected = self.p.files.options.strict_null_checks
                && matches!(
                    include,
                    NE_UNDEFINED | NE_NULL | NE_UNDEFINED_OR_NULL | TRUTHY
                );
            return if is_intersected && self.is_error_type(ty) {
                TypeId::ERROR
            } else if is_intersected && ty == TypeId::AUTO {
                TypeId::ANY
            } else {
                ty
            };
        }
        self.cached_type_with_facts(ty, include | ADJUSTED, |c| {
            c.adjusted_type_with_facts_uncached(ty, include)
        })
    }

    fn adjusted_type_with_facts_uncached(&mut self, ty: TypeId, include: u32) -> TypeId {
        use facts::*;
        let strict = self.p.files.options.strict_null_checks;
        if !strict {
            return self.type_with_facts(ty, include);
        }
        let reduced = if ty == TypeId::UNKNOWN {
            let everything = self.unknown_union_type();
            let rest = self.type_with_facts(everything, include);
            self.recombine_unknown_type(rest)
        } else {
            self.type_with_facts(ty, include)
        };
        match include {
            NE_UNDEFINED => self.remove_nullable_by_intersection(
                reduced,
                EQ_UNDEFINED,
                EQ_NULL,
                IS_NULL,
                TypeId::NULL,
            ),
            NE_NULL => self.remove_nullable_by_intersection(
                reduced,
                EQ_NULL,
                EQ_UNDEFINED,
                IS_UNDEFINED,
                TypeId::UNDEFINED,
            ),
            NE_UNDEFINED_OR_NULL | TRUTHY => self.with_non_nullable_members(reduced),
            _ => reduced,
        }
    }

    fn with_non_nullable_members(&mut self, ty: TypeId) -> TypeId {
        let is_long = self.parts(ty).len() >= Growth::MIN_MEMBERS;
        let before = self.marks_of_facts();
        let growth = self.grown_unions.get(&ty).copied().filter(|_| is_long);
        let is_as_it_is = growth.is_some_and(|growth| {
            let so_far = &self.flow_memo.unions_of_non_nullable_members;
            so_far.contains(&growth.from)
                && !self.has_type_facts(growth.added, facts::EQ_UNDEFINED_OR_NULL)
        });
        if !is_as_it_is {
            let mapped = self.map_type(ty, |c, m| {
                if c.has_type_facts(m, facts::EQ_UNDEFINED_OR_NULL) {
                    c.global_non_nullable_type_instantiation(m)
                } else {
                    m
                }
            });
            if mapped != ty {
                return mapped;
            }
        }
        if is_long && before == self.marks_of_facts() {
            (self.flow_memo.unions_of_non_nullable_members).insert(ty);
        }
        ty
    }

    /// `unknownUnionType`: `unknown` as `{} | null | undefined`.
    fn unknown_union_type(&mut self) -> TypeId {
        if !self.p.files.options.strict_null_checks {
            return TypeId::UNKNOWN;
        }
        if let Some(known) = self.flow_memo.unknown_union_type {
            return known;
        }
        let union = self.union(&[
            TypeId::UNDEFINED,
            TypeId::NULL,
            TypeId::UNKNOWN_EMPTY_OBJECT,
        ]);
        self.flow_memo.unknown_union_type = Some(union);
        union
    }

    /// `recombineUnknownType`
    fn recombine_unknown_type(&mut self, ty: TypeId) -> TypeId {
        if ty == self.unknown_union_type() {
            TypeId::UNKNOWN
        } else {
            ty
        }
    }

    /// `getGlobalNonNullableTypeInstantiation`
    fn global_non_nullable_type_instantiation(&mut self, ty: TypeId) -> TypeId {
        match self.get_global_type_alias_symbol(known::NonNullable, 1, false) {
            Some(alias) => self.type_reference(alias, &[ty]),
            None => self.intersection(&[ty, TypeId::EMPTY_OBJECT]),
        }
    }

    /// `removeNullableByIntersection`: a member that may still be the excluded type (`target`) is
    /// intersected with `{}`, or with `{} | other_ty` if it may be the other nullable type and `ty`
    /// doesn't already include that type.
    fn remove_nullable_by_intersection(
        &mut self,
        ty: TypeId,
        target: u32,
        other: u32,
        other_includes: u32,
        other_ty: TypeId,
    ) -> TypeId {
        use facts::*;
        let whole = self.type_facts(ty, EQ_UNDEFINED | EQ_NULL | IS_UNDEFINED | IS_NULL);
        if whole & target == 0 {
            return ty;
        }
        let empty_and_other = self.union(&[TypeId::EMPTY_OBJECT, other_ty]);
        self.map_type(ty, |c, m| {
            if !c.has_type_facts(m, target) {
                m
            } else if whole & other_includes == 0 && c.has_type_facts(m, other) {
                c.intersection(&[m, empty_and_other])
            } else {
                c.intersection(&[m, TypeId::EMPTY_OBJECT])
            }
        })
    }

    /// `narrowTypeByTypeFacts`
    fn narrow_type_by_type_facts(&mut self, ty: TypeId, implied: TypeId, include: u32) -> TypeId {
        self.map_type(ty, |c, m| {
            if c.is_strict_subtype(m, implied) {
                if c.has_type_facts(m, include) {
                    m
                } else {
                    TypeId::NEVER
                }
            } else if c.is_subtype(implied, m) {
                implied
            } else if c.has_type_facts(m, include) {
                c.intersection(&[m, implied])
            } else {
                TypeId::NEVER
            }
        })
    }

    // ───────────────────────────── references ─────────────────────────────

    /// Returns what the identifier `e` refers to, as the root of a reference or as a key.
    #[inline(always)]
    fn root_of_identifier(&self, file: FileId, e: ExprId, name: Atom) -> Root {
        let symbol = self.bound(file).symbol_of_expr(e);
        if symbol.is_none() {
            Root::Global(name)
        } else {
            Root::Symbol(symbol)
        }
    }

    /// `reference_of(e)`'s root and first step, if `e` is `a.b`, `this.b.c` and so on.
    fn root_and_first_name(&self, file: FileId, e: ExprId) -> Option<(Root, Step)> {
        let hir = self.hir(file);
        let ExprKind::Dot {
            mut obj, mut name, ..
        } = hir.checked_kind(e)
        else {
            return None;
        };
        loop {
            match hir.checked_kind(obj) {
                ExprKind::Dot {
                    obj: inner,
                    name: first,
                    ..
                } => (obj, name) = (inner, first),
                ExprKind::Ident(root) => {
                    let root = self.root_of_identifier(file, obj, root);
                    return Some((root, Step::from_name(name)));
                }
                ExprKind::This => return Some((Root::This, Step::from_name(name))),
                _ => return None,
            }
        }
    }

    /// Returns `e` as a walk's reference. `isNarrowableReference` gives a flow node to more than
    /// what can be narrowed. The walk for `f()["a"]` or `(o.x = v).y` still evaluates what it
    /// passes.
    pub(super) fn reference_of(&mut self, file: FileId, e: ExprId) -> Reference {
        let hir = self.hir(file);
        if let ExprKind::Ident(name) = hir[e].kind {
            return Reference {
                file,
                root: self.root_of_identifier(file, e, name),
                pattern_file: file,
                path: SmallVec::new(),
                unresolved: std::cell::Cell::new(0),
                at: e,
                node: Node::NONE,
                unkeyed: usize::MAX,
                satisfies: usize::MAX,
                assigned: usize::MAX,
                accesses: 0,
                infers_property: false,
            };
        }
        let mut path: SmallVec<[Step; 4]> = SmallVec::new();
        let mut at = e;
        let (mut accesses, mut is_access) = (0, true);
        let mut unresolved = 0;
        // The number of steps outside the outermost assignment, outside the outermost `satisfies`,
        // and outside the outermost of these and the commas.
        let (mut unassigned, mut unsatisfied, mut keyed) = (usize::MAX, usize::MAX, usize::MAX);
        let root = loop {
            is_access = is_access
                && matches!(
                    hir.checked_kind(at),
                    ExprKind::Dot { .. } | ExprKind::Index { .. }
                )
                && (at == e || !is_parenthesized(hir, at));
            accesses += is_access as usize;
            match hir.checked_kind(at) {
                ExprKind::Ident(name) => break self.root_of_identifier(file, at, name),
                ExprKind::This => break Root::This,
                ExprKind::Super => break Root::Super,
                ExprKind::ImportMeta => break Root::ImportMeta,
                ExprKind::NewTarget(name) => break Root::NewTarget(name),
                ExprKind::Dot { obj, name, .. } => {
                    path.push(Step::from_name(name));
                    at = obj;
                }
                ExprKind::Index { obj, index, .. } => {
                    let step = self.step_of_element_access(file, index);
                    unresolved += u32::from(matches!(step.name.get(), AccessedName::Unresolved(_)));
                    path.push(step);
                    at = obj;
                }
                ExprKind::NonNull(x) => at = x,
                // `isMatchingReference` looks through these when they occur in the narrowed
                // reference. `writeFlowCacheKey` handles none of them.
                ExprKind::Satisfies { expr: x, .. } => {
                    unsatisfied = unsatisfied.min(path.len());
                    keyed = keyed.min(path.len());
                    at = x;
                }
                ExprKind::Binary {
                    op: BinOp::Comma,
                    right: x,
                    ..
                } => {
                    keyed = keyed.min(path.len());
                    at = x;
                }
                ExprKind::Assign { target, .. } => {
                    unassigned = unassigned.min(path.len());
                    keyed = keyed.min(path.len());
                    at = target;
                }
                _ => break Root::Other,
            }
        };
        path.reverse();
        let inside = |outside: usize| path.len().checked_sub(outside).unwrap_or(usize::MAX);
        let (unkeyed, satisfies, assigned) =
            (inside(keyed), inside(unsatisfied), inside(unassigned));
        Reference {
            file,
            root,
            pattern_file: file,
            path,
            unresolved: std::cell::Cell::new(unresolved),
            at: e,
            node: Node::NONE,
            unkeyed,
            satisfies,
            assigned,
            accesses,
            infers_property: false,
        }
    }

    /// `Step::variable` of `[index]`.
    fn variable_of_key(&self, file: FileId, index: ExprId) -> Root {
        let hir = self.hir(file);
        match hir[index].kind {
            ExprKind::Ident(name) if !is_parenthesized(hir, index) => {
                self.root_of_identifier(file, index, name)
            }
            _ => Root::Other,
        }
    }

    /// `[index]` as a step of a reference.
    fn step_of_element_access(&mut self, file: FileId, index: ExprId) -> Step {
        let hir = self.hir(file);
        let is_entity_name = matches!(
            hir.checked_kind(index),
            ExprKind::Ident(_) | ExprKind::Dot { .. }
        ) && !is_parenthesized(hir, index);
        let name: AccessedName = if !is_entity_name {
            self.literal_key(file, index).into()
        } else {
            match self.key_constant(file, index) {
                None => AccessedName::None,
                // FOR SPEED: a name that can be found without resolving a type is computed
                // immediately.
                Some(constant) if self.is_name_of_key_constant_settled(&constant) => {
                    self.name_of_key_constant(file, index, &constant).into()
                }
                Some(_) => AccessedName::Unresolved(index),
            }
        };
        let mut variable = self.variable_of_key(file, index);
        // FOR SPEED: check once, here, whether `[k]`'s variable is constant. `isMatchingReference`
        // and `writeFlowCacheKey` check each time they reach it.
        if name == AccessedName::None && !self.is_constant_key(file, variable) {
            variable = Root::Other;
        }
        Step {
            name: std::cell::Cell::new(name),
            variable,
        }
    }

    /// `getAccessedPropertyName` of the access `reference.path[step]`.
    #[inline]
    fn name_of_step(&mut self, reference: &Reference, step: usize) -> Option<Atom> {
        match reference.path[step].name.get() {
            AccessedName::Some(name) => Some(name),
            AccessedName::None => None,
            AccessedName::Unresolved(index) => self.resolve_name_of_step(reference, step, index),
        }
    }

    #[cold]
    fn resolve_name_of_step(
        &mut self,
        reference: &Reference,
        step: usize,
        index: ExprId,
    ) -> Option<Atom> {
        let name = self.literal_key(reference.file, index);
        reference.path[step].name.set(name.into());
        let unresolved = reference.unresolved.get();
        reference.unresolved.set(unresolved.saturating_sub(1));
        name
    }

    /// `tryGetElementAccessExpressionName`. Returns the property that `a[index]` accesses, if the
    /// syntax determines it or `index` is a constant that represents a single name. Returns `None`
    /// for a parenthesized key.
    pub(super) fn literal_key(&mut self, file: FileId, index: ExprId) -> Option<Atom> {
        let hir = self.hir(file);
        if is_parenthesized(hir, index) {
            return None;
        }
        match hir.checked_kind(index) {
            ExprKind::String(s) => Some(s),
            ExprKind::Number(n) => Some(self.number_name(hir.numbers[n as usize])),
            ExprKind::Template { exprs } if exprs.is_empty() => {
                Some(hir.id_at(hir.template_texts(exprs), 0))
            }
            ExprKind::Ident(_) | ExprKind::Dot { .. } => {
                self.name_from_entity_name_expression(file, index)
            }
            _ => None,
        }
    }

    /// `tryGetNameFromEntityNameExpression`
    fn name_from_entity_name_expression(&mut self, file: FileId, node: ExprId) -> Option<Atom> {
        let constant = self.key_constant(file, node)?;
        self.name_of_key_constant(file, node, &constant)
    }

    /// The part of `tryGetNameFromEntityNameExpression` that doesn't resolve a type.
    fn key_constant(&self, file: FileId, node: ExprId) -> Option<KeyConstant> {
        let sym = self.resolve_entity_name_expression(file, node, SymFlags::VALUE)?;
        let files = self.files();
        let flags = files.flags(sym);
        if !flags.intersects(SymFlags::CONST | SymFlags::ENUM_MEMBER) {
            return None;
        }
        // `ValueDeclaration`: a type of the same name may be declared first.
        let is_value = |d: &Decl| matches!(d, Decl::Var(_) | Decl::EnumMember(_));
        let (decl_file, decl) = if flags.contains(SymFlags::MERGED) {
            files.decls_of(sym).into_iter().find(|(_, d)| is_value(d))?
        } else {
            (
                sym.file,
                *files.symbol(sym).decls.iter().find(|&d| is_value(d))?,
            )
        };
        let hir = self.hir(decl_file);
        match decl {
            Decl::EnumMember(m) => Some(KeyConstant {
                sym,
                file: decl_file,
                declaration: hir.node(m),
                variable: None,
                annotation: TypeNodeId::NONE,
                initializer: hir[m].init,
                member_name: hir[m].name,
            }),
            Decl::Var(pat) => {
                // Not a variable bound by a pattern.
                let PatParent::Var(d) = self.bound(decl_file).pat_parent[pat.idx()] else {
                    return None;
                };
                Some(KeyConstant {
                    sym,
                    file: decl_file,
                    declaration: hir.node(d),
                    variable: Some(pat),
                    annotation: hir[d].ty,
                    initializer: hir[d].init,
                    member_name: Atom::NONE,
                })
            }
            _ => None,
        }
    }

    /// Not in tsgo. True if every type `name_of_key_constant` requests is already cached.
    fn is_name_of_key_constant_settled(&mut self, constant: &KeyConstant) -> bool {
        let (decl_file, initializer) = (constant.file, constant.initializer);
        let annotation = (decl_file, constant.annotation);
        let is_resolved = match constant.variable {
            Some(_) if constant.annotation.is_some() => self
                .p
                .type_node_types
                .get(&self.task, &annotation)
                .is_some(),
            Some(pat) => self
                .p
                .pat_types
                .get(&self.task, &(decl_file, pat))
                .is_some(),
            None => true,
        };
        is_resolved
            && (initializer.is_none()
                || matches!(
                    self.hir(decl_file)[initializer].kind,
                    ExprKind::String(_) | ExprKind::Number(_)
                )
                || constant.annotation.is_none()
                    && constant.variable.is_some()
                    && self.is_symbol_or_symbol_for_call(decl_file, initializer)
                || self.cached_type_of_expr(decl_file, initializer).is_some())
    }

    /// Not in tsgo. True if `literal_key` of `index` resolves nothing.
    fn is_name_of_key_settled(&mut self, file: FileId, index: ExprId) -> bool {
        is_parenthesized(self.hir(file), index)
            || (self.key_constant(file, index))
                .is_none_or(|constant| self.is_name_of_key_constant_settled(&constant))
    }

    /// The rest of `tryGetNameFromEntityNameExpression`.
    fn name_of_key_constant(
        &mut self,
        file: FileId,
        node: ExprId,
        constant: &KeyConstant,
    ) -> Option<Atom> {
        let (decl_file, initializer) = (constant.file, constant.initializer);
        // `tryGetTypeFromTypeNode(declaration)`, which doesn't push a resolution for the constant.
        if constant.annotation.is_some() {
            let ty = self.type_from_node(decl_file, constant.annotation);
            if let Some(name) = self.property_name_of_type(ty) {
                return Some(name);
            }
        }
        // A declaration in another file counts as declared.
        if decl_file == file {
            let usage = self.hir(file).node(node);
            if !self.is_block_scoped_name_declared_before_use(file, constant.declaration, usage) {
                return None;
            }
        }
        if initializer.is_none() {
            // An enum member yields its name, not its assigned number.
            return (constant.member_name.is_some()).then_some(constant.member_name);
        }
        // `getTypeOfExpression` of the initializer, even if there's an annotation that doesn't
        // resolve. It doesn't push a resolution for the constant, and the type isn't widened. The
        // declaration creates `Symbol()`'s unique symbol type from just the syntax
        // (`getESSymbolLikeTypeForNode`).
        let ty = if constant.variable.is_some()
            && constant.annotation.is_none()
            && self.is_symbol_or_symbol_for_call(decl_file, initializer)
        {
            self.type_of_symbol(constant.sym)
        } else {
            self.get_type_of_expression(decl_file, initializer)
        };
        self.property_name_of_type(ty)
    }

    /// `isConstantVariable` for a name that isn't declared in the file: a constant from another
    /// script or the library.
    fn is_global_constant(&self, name: Atom) -> bool {
        let files = self.files();
        files
            .global(name, SymFlags::VALUE)
            .is_some_and(|sym| files.flags(sym).contains(SymFlags::CONST))
    }

    /// From `isMatchingReference` and `writeFlowCacheKey`. True if `variable`, a `Step::variable`,
    /// is a constant, or a parameter, `catch` binding or local `let` that's never assigned.
    fn is_constant_key(&self, file: FileId, variable: Root) -> bool {
        match variable {
            Root::Symbol(symbol) => {
                self.name_of_value_declaration(file, symbol).is_some()
                    && self.is_constant_name(file, symbol)
            }
            Root::Global(name) => self.is_global_constant(name),
            _ => false,
        }
    }

    /// Returns the key that distinguishes `this[index]` from `this[other]`, for
    /// `is_assigned_in_constructor`.
    pub(super) fn access_key(&mut self, file: FileId, index: ExprId) -> Option<AccessKey> {
        if let Some(name) = self.literal_key(file, index) {
            return Some(AccessKey::Name(name));
        }
        let variable = self.variable_of_key(file, index);
        (self.is_constant_key(file, variable)).then_some(AccessKey::Variable(variable))
    }

    /// `getFlowReferenceKey(f) != nonDottedNameCacheKey`
    fn has_flow_reference_key(&mut self, reference: &Reference) -> bool {
        let unkeyed = match reference.unkeyed {
            usize::MAX => 0,
            unkeyed => unkeyed,
        };
        // `writeFlowCacheKey` handles `[k]` before it moves on to the object.
        for step in (unkeyed..reference.path.len()).rev() {
            if self.name_of_step(reference, step).is_none()
                && !self.is_constant_key(reference.file, reference.path[step].variable)
            {
                return false;
            }
        }
        reference.has_key()
    }

    /// `isMatchingReference` of `e` and the first `len` steps of `reference`. `side` is that of `e`.
    fn matches_prefix(
        &mut self,
        reference: &Reference,
        len: usize,
        e: ExprId,
        side: RelationSide,
    ) -> bool {
        let file = reference.file;
        let hir = self.hir(file);
        let (mut at, mut remaining) = (e, len);
        loop {
            // At this point the reference is an assignment, which is only looked through in the
            // target.
            if side == RelationSide::Target && remaining == reference.assigned {
                return false;
            }
            // At this point it's an access, not a `satisfies`, which is only looked through in the
            // source.
            let is_access = remaining != 0
                && !(side == RelationSide::Source && remaining == reference.satisfies);
            match hir.checked_kind(at) {
                ExprKind::NonNull(x) => at = x,
                ExprKind::Assign { target, .. } if side == RelationSide::Target => at = target,
                ExprKind::Satisfies { expr, .. } if side == RelationSide::Source => at = expr,
                ExprKind::Binary {
                    op: BinOp::Comma,
                    right,
                    ..
                } => at = right,
                ExprKind::Binary { .. } | ExprKind::Assign { .. } => return false,
                ExprKind::Dot { obj, name, .. } => {
                    if !is_access || self.name_of_step(reference, remaining - 1) != Some(name) {
                        return false;
                    }
                    remaining -= 1;
                    at = obj;
                }
                ExprKind::Index { obj, index, .. } => {
                    // A target that isn't an access is rejected before any name is resolved. The
                    // source's name is resolved first, and the target's only if the source has one.
                    if !is_access {
                        return false;
                    }
                    let source = match side {
                        RelationSide::Source => self.literal_key(file, index),
                        RelationSide::Target => self.name_of_step(reference, remaining - 1),
                    };
                    let target = match source {
                        None => None,
                        Some(_) if side == RelationSide::Source => {
                            self.name_of_step(reference, remaining - 1)
                        }
                        Some(_) => self.literal_key(file, index),
                    };
                    let is_same_key = if target.is_some() {
                        source == target
                    } else {
                        // Check for the same variable first, then whether it's constant.
                        let variable = reference.path[remaining - 1].variable;
                        variable != Root::Other
                            && variable == self.variable_of_key(file, index)
                            && self.is_constant_key(file, variable)
                    };
                    if !is_same_key {
                        return false;
                    }
                    remaining -= 1;
                    at = obj;
                }
                _ if remaining != 0 => return false,
                _ if side == RelationSide::Source && reference.satisfies == 0 => return false,
                ExprKind::Ident(name) => {
                    return reference.root == self.root_of_identifier(file, at, name);
                }
                ExprKind::This => return reference.root == Root::This,
                ExprKind::Super => return reference.root == Root::Super,
                ExprKind::ImportMeta => return reference.root == Root::ImportMeta,
                ExprKind::NewTarget(name) => return reference.root == Root::NewTarget(name),
                _ => return false,
            }
        }
    }

    /// `isMatchingReference(reference, e)`
    pub(super) fn matches(&mut self, reference: &Reference, e: ExprId) -> bool {
        self.matches_prefix(reference, reference.path.len(), e, RelationSide::Target)
    }

    /// True if an entry of `flow_loops` pushed when `stack` had `depth` frames is on
    /// `flowLoopStack` now. `checkExpressionCached` empties `flowLoopStack`, and it computes what a
    /// resolution caches, so a resolution entered since the push hides the entry. There are two
    /// exceptions: while `checkDeclarationInitializer` gets the type from
    /// `getQuickTypeOfExpression`, which checks the callee uncached, and in the resolution of a
    /// `...rest`, for which it checks the initializer uncached (`CheckModeRestBindingElement`).
    pub(super) fn is_flow_loop_visible(&self, depth: usize) -> bool {
        self.is_flow_loop_visible_below(self.stack.len(), depth)
    }

    /// The same for what asks from `stack[..below]`.
    pub(super) fn is_flow_loop_visible_below(&self, mut below: usize, depth: usize) -> bool {
        let mut quick = self.quick_initializers.iter().rev().peekable();
        loop {
            let height = self.height_of_nearest_resolution(below);
            if height <= depth {
                return true;
            }
            while quick.next_if(|&&(from, _)| from >= height).is_some() {}
            // They're in the order of their ends.
            let is_quick = quick.peek().is_some_and(|&&(_, to)| height <= to);
            if !is_quick {
                return false;
            }
            below = height - 1;
        }
    }

    /// True if `stack[at]` is in one of `quick_initializers`.
    pub(super) fn is_in_quick_initializer(&self, at: usize) -> bool {
        let quick = &self.quick_initializers;
        let mut end_above = quick[quick.partition_point(|&(_, to)| to <= at)..].iter();
        let first = end_above.find(|&&(from, to)| from < to);
        first.is_some_and(|&(from, _)| from <= at)
    }

    /// The resolutions in the last of `quick_initializers` may stay on `stack`, and from now on `taint_from` taints them like
    /// any other.
    #[inline]
    pub(super) fn pop_quick_initializer(&mut self) {
        let Some((from, to)) = self.quick_initializers.pop() else {
            return;
        };
        let may_leave_out = self.fully_marked.may_leave_out_from(from);
        if from < to && may_leave_out {
            cold_path();
            // The others have nothing above the end of the last one that isn't empty.
            let mut others = self.quick_initializers.iter().rev();
            let last = others.find(|&&(from, to)| from < to);
            let end = last.map_or(0, |&(_, to)| to);
            self.fully_marked.end_leaving_out_from(&self.frames, end);
        }
    }

    /// Returns the `quick_initializers` entry for a declaration whose resolutions are right below
    /// `stack[to]`.
    pub(super) fn resolutions_below(&self, to: usize) -> (usize, usize) {
        // A declaration whose name is a pattern has no symbol and so no resolution. The binding
        // element's resolutions are below the frames of the enclosing patterns.
        let is_pattern = |q: &&Query| matches!(**q, Query::Pat(..)) && !self.is_resolution(**q);
        let patterns = self.stack[..to].iter().rev().take_while(is_pattern).count();
        let mut below = self.stack[..to - patterns].iter();
        let from = below
            .rposition(|&q| !self.is_resolution(q))
            .map_or(0, |i| i + 1);
        (from, to)
    }

    /// True if `flowLoopStack` isn't empty, so a reference's types are the ones a loop has
    /// collected so far.
    pub(super) fn is_in_flow_loop(&self) -> bool {
        self.flow_loop_pushed_at().is_some()
    }

    /// Returns `stack`'s depth when the pass over the innermost loop of `flowLoopStack` began.
    pub(super) fn flow_loop_pushed_at(&self) -> Option<usize> {
        (self.flow_loops.last().map(|pushed| pushed.5))
            .filter(|&pushed_at| self.is_flow_loop_visible(pushed_at))
    }

    /// The same for the outermost loop of `flowLoopStack`.
    pub(super) fn first_flow_loop_pushed_at(&self) -> Option<usize> {
        let mut pushed = self.flow_loops.iter().map(|pushed| pushed.5);
        pushed.find(|&pushed_at| self.is_flow_loop_visible(pushed_at))
    }

    /// Returns `stack`'s depth when the top of `flowLoopStack` was pushed, if that was after
    /// `stack[since]` was entered. Otherwise its depth when `isExhaustiveSwitchStatement` set the
    /// innermost `ExhaustiveStateComputing`. That function continues with an empty `flowLoopStack`
    /// (`checkExpressionCached`), and a recheck from `stack[since]` stops at that state.
    pub(super) fn flow_loop_pushed_since(&self, since: usize) -> Option<usize> {
        let pushed = self.flow_loops.last().map(|pushed| pushed.5);
        let computing = self.flow_memo.exhaustive_states_computing.last();
        pushed
            .filter(|&depth| depth > since && self.is_flow_loop_visible(depth))
            .or_else(|| computing.copied().filter(|&depth| depth > since))
    }

    /// True if `flowLoopCache` has gained an entry since the frame with serial number `serial` was
    /// pushed.
    pub(super) fn is_flow_loop_cached_since(&self, serial: u64) -> bool {
        self.flow_memo.flow_loop_cached_at >= serial
    }

    /// True if `flow_loop_pushed_since` may return a depth.
    #[inline]
    pub(super) fn is_flow_loop_or_exhaustive_state_in_progress(&self) -> bool {
        !self.flow_loops.is_empty() || !self.flow_memo.exhaustive_states_computing.is_empty()
    }

    /// `containsMatchingReference(reference, e)`: `e` is `x.a` or `x` for `x.a.b`.
    #[inline]
    fn contains_matching_reference(&mut self, reference: &Reference, e: ExprId) -> bool {
        let mut len = reference.path.len();
        let shortest = len - reference.accesses;
        while len > shortest {
            len -= 1;
            if self.matches_prefix(reference, len, e, RelationSide::Target) {
                return true;
            }
        }
        false
    }

    /// `isOrContainsMatchingReference(reference, e)`
    fn is_or_contains_matching_reference(&mut self, reference: &Reference, e: ExprId) -> bool {
        self.matches(reference, e) || self.contains_matching_reference(reference, e)
    }

    /// `optionalChainContainsReference(source, reference)`, where `source` is `e` without its
    /// parentheses. True if `e` is `reference?.a.b`, so if `e` has a value, so does the reference.
    fn optional_chain_contains(&mut self, reference: &Reference, e: ExprId) -> bool {
        optional_chain_links(self.hir(reference.file), e).any(|link| {
            self.matches_prefix(reference, reference.path.len(), link, RelationSide::Source)
        })
    }

    /// Returns `e` as an access to a discriminant property of the reference, if it is one.
    fn discriminant_access(
        &mut self,
        reference: &Reference,
        e: ExprId,
        ty: TypeId,
    ) -> Option<Access> {
        if !matches!(
            self.hir(reference.file)[e].kind,
            ExprKind::Ident(_) | ExprKind::Dot { .. } | ExprKind::Index { .. }
        ) {
            return None;
        }
        let declared = self.walk_declared;
        let is_declared_union = self.is_union(declared);
        if !is_declared_union && !self.is_union(ty) {
            return None;
        }
        let access = self.candidate_discriminant_access(reference, e)?;
        // Using the declared type keeps a property a discriminant after the members that made it
        // one have been narrowed away.
        let is_subset =
            is_declared_union && (ty == declared || self.is_type_subset_of_union(ty, declared));
        let tested_type = if is_subset { declared } else { ty };
        self.is_discriminant_property(tested_type, access.name)
            .then_some(access)
    }

    /// `isTypeSubsetOfUnion` without its enum rule. True if each member of `source` is a member of
    /// the union `target`. It runs for every condition that every reference passes, so a search per
    /// member makes n tests of a union of n members cost n^4.
    fn is_type_subset_of_union(&mut self, source: TypeId, target: TypeId) -> bool {
        let is_large = self.has_many_members(target);
        if is_large && let Some(&known) = self.subsets_of_unions.get(&(source, target)) {
            return known;
        }
        // Both are in `compare_types` order, so one pass finds a subset's members.
        let mut rest = self.parts(target).iter();
        let is_subset = (self.parts(source).iter()).all(|member| rest.any(|it| it == member));
        if is_large {
            self.subsets_of_unions.insert((source, target), is_subset);
        }
        is_subset
    }

    fn have_same_members(&mut self, union: TypeId, other: TypeId) -> bool {
        let (TypeData::Union(members), TypeData::Union(others)) =
            (self.data(union), self.data(other))
        else {
            return false;
        };
        if members.len() != others.len() {
            return false;
        }
        if members.len() < unions::MANY_MEMBERS {
            return members == others;
        }
        *(self.have_same_members.entry((union, other))).or_insert_with(|| members == others)
    }

    /// `isDiscriminantProperty`
    pub(super) fn is_discriminant_property(&mut self, ty: TypeId, name: Atom) -> bool {
        let both = PropFlags::HAS_NON_UNIFORM_TYPE | PropFlags::HAS_LITERAL_TYPE;
        self.is_union(ty)
            && self.union_property(ty, name).is_some_and(|prop| {
                prop.flags.contains(both) && {
                    let ty = self.type_of_prop(prop, MapperId::IDENTITY);
                    !self.is_generic(ty)
                }
            })
    }

    /// `getCandidateDiscriminantPropertyAccess`: `x.kind`, `x["kind"]` or a name that aliases one.
    /// `x.kind!` doesn't count.
    fn candidate_discriminant_access(
        &mut self,
        reference: &Reference,
        e: ExprId,
    ) -> Option<Access> {
        let hir = self.hir(reference.file);
        if let ExprKind::Ident(_) = hir[e].kind {
            return self.discriminant_alias(reference, e);
        }
        if matches!(reference.root, Root::Pattern(_) | Root::Params(_)) {
            return None;
        }
        let (obj, chain) = match hir.checked_kind(e) {
            ExprKind::Dot { obj, chain, .. } | ExprKind::Index { obj, chain, .. } => (obj, chain),
            _ => return None,
        };
        if !self.matches(reference, obj) {
            return None;
        }
        // `getDiscriminantPropertyAccess` calls `getAccessedPropertyName` only for a candidate,
        // because resolving a constant key's name resolves a type.
        let name = match hir.checked_kind(e) {
            ExprKind::Dot { name, .. } => name,
            ExprKind::Index { index, .. } => self.literal_key(reference.file, index)?,
            _ => return None,
        };
        Some(Access {
            name,
            optional: chain != Chain::No,
            // `isNonNullAccess`
            non_null: matches!(hir[obj].kind, ExprKind::NonNull(_)) && !is_parenthesized(hir, obj),
        })
    }

    /// Returns the name of `symbol.ValueDeclaration`, if that's a variable declaration, parameter
    /// or binding element in `file`.
    #[inline(always)]
    pub(super) fn name_of_value_declaration(
        &self,
        file: FileId,
        symbol: SymbolId,
    ) -> Option<PatId> {
        self.name_of_value_declaration_in(self.bound(file), file, symbol)
    }

    #[inline]
    fn name_of_value_declaration_in(
        &self,
        bound: &Bound,
        file: FileId,
        symbol: SymbolId,
    ) -> Option<PatId> {
        let declared = bound.symbol(symbol);
        if declared.flags.contains(SymFlags::MERGED) {
            return self.name_of_merged_value_declaration(file, symbol);
        }
        match declared.decls.get(declared.value_declaration as usize) {
            Some(&(Decl::Var(pat) | Decl::Param(pat))) => Some(pat),
            _ => None,
        }
    }

    #[cold]
    #[inline(never)]
    fn name_of_merged_value_declaration(&self, file: FileId, symbol: SymbolId) -> Option<PatId> {
        let files = self.files();
        match files.value_declaration(files.sym(file, symbol)) {
            Some((decl_file, Decl::Var(pat) | Decl::Param(pat))) if decl_file == file => Some(pat),
            _ => None,
        }
    }

    /// Returns the variable `e` as an alias of one of the reference's properties:
    /// `const k = x.kind`, `const { kind: k } = x`, a variable bound by the pattern that is the
    /// reference, or a parameter of the function that is the reference.
    fn discriminant_alias(&mut self, reference: &Reference, e: ExprId) -> Option<Access> {
        let mut file = reference.file;
        let symbol = self.bound(file).symbol_of_expr(e);
        let pat = if symbol.is_some() {
            self.name_of_value_declaration(file, symbol)?
        } else {
            // `getResolvedSymbol`, for a pattern: one of its variables can be a global or an export
            // of a merged namespace. An alias of a property isn't found this way, see `note_chain`.
            let ExprKind::Ident(name) = self.hir(file)[e].kind else {
                return None;
            };
            if !matches!(reference.root, Root::Pattern(_)) {
                return None;
            }
            let resolved = self.symbol_of_identifier(file, e, name)?;
            match self.files().value_declaration(resolved) {
                Some((decl_file, Decl::Var(pat))) => {
                    file = decl_file;
                    pat
                }
                _ => return None,
            }
        };
        if file != reference.pattern_file {
            return None;
        }
        let (hir, bound) = (self.hir(file), self.bound(file));
        let plain = |name| {
            Some(Access {
                name,
                optional: false,
                non_null: false,
            })
        };
        let parent = bound.pat_parent[pat.idx()];
        if let Root::Pattern(target) = reference.root {
            return match parent {
                PatParent::Prop(parent_pat, prop)
                    if parent_pat == target
                        && hir[prop].default.is_none()
                        && !hir[prop].is_rest =>
                {
                    plain(self.literal_property_name_text(
                        file,
                        hir[prop].key,
                        hir[prop].key_pos,
                    )?)
                }
                PatParent::Elem(parent_pat, elem)
                    if parent_pat == target
                        && hir[elem].default.is_none()
                        && !hir[elem].is_rest =>
                {
                    let PatKind::Array(elems) = hir[parent_pat].kind else {
                        return None;
                    };
                    plain(self.number_name((elem.0 - elems.start) as f64))
                }
                _ => None,
            };
        }
        if let Root::Params(func) = reference.root {
            return match parent {
                // `getAccessedPropertyName`: its index among the parameters, which include a `this`
                // parameter, although the tuples have no element for it.
                PatParent::Param(p)
                    if bound.param_fn[p.idx()] == func
                        && hir[p].default.is_none()
                        && !hir[p].flags.contains(Flags::REST) =>
                {
                    let param_index =
                        p.0 - hir[func].params.start + hir[func].this_param.is_some() as u32;
                    plain(self.number_name(param_index as f64))
                }
                _ => None,
            };
        }
        if !bound.symbol(symbol).flags.contains(SymFlags::CONST)
            || !self.is_constant_name(file, symbol)
        {
            return None;
        }
        match parent {
            PatParent::Var(d) if hir[d].ty.is_none() && hir[d].init.is_some() => {
                let init = hir[d].init;
                match hir.checked_kind(init) {
                    ExprKind::Dot { .. } | ExprKind::Index { .. } => {
                        self.candidate_discriminant_access(reference, init)
                    }
                    _ => None,
                }
            }
            // `const { kind: k } = x`, `const [k] = x`
            PatParent::Prop(parent_pat, _) | PatParent::Elem(parent_pat, _) => {
                let has_default = parent.initializer(hir).is_some();
                let PatParent::Var(d) = bound.pat_parent[parent_pat.idx()] else {
                    return None;
                };
                let init = hir[d].init;
                if has_default
                    || hir[d].ty.is_some()
                    || init.is_none()
                    || !matches!(
                        hir[init].kind,
                        ExprKind::Ident(_) | ExprKind::Dot { .. } | ExprKind::Index { .. }
                    )
                    || !self.matches(reference, init)
                {
                    return None;
                }
                // `getDestructuringPropertyName`
                match (parent, hir[parent_pat].kind) {
                    (PatParent::Prop(_, prop), _) => {
                        let name = binding_element_property_name(hir, prop);
                        plain(self.literal_property_name_text(file, name, hir[prop].key_pos)?)
                    }
                    (PatParent::Elem(_, elem), PatKind::Array(elems)) => {
                        plain(self.number_name((elem.0 - elems.start) as f64))
                    }
                    _ => None,
                }
            }
            _ => None,
        }
    }

    /// `getLiteralPropertyNameText` of the name `name` at `pos`.
    fn literal_property_name_text(
        &mut self,
        file: FileId,
        name: PropKey,
        pos: u32,
    ) -> Option<Atom> {
        let text = self.try_get_name_from_property_name(file, name, pos)?;
        (!self.atoms().is_symbol_name(text)).then_some(text)
    }

    /// `tryGetNameFromType` of `getLiteralTypeFromPropertyName` of the name `name` at `pos`.
    pub(super) fn try_get_name_from_property_name(
        &mut self,
        file: FileId,
        name: PropKey,
        pos: u32,
    ) -> Option<Atom> {
        match name {
            PropKey::Private(_) => None,
            PropKey::None => {
                let kind = NameKind::Identifier;
                let ty = self.literal_type_from_property_name(file, name, kind, pos)?;
                self.property_name_of_type(ty)
            }
            _ => self.member_name(file, name),
        }
    }

    /// `isSomeSymbolAssignedWorker`
    fn any_binding_assigned(&self, file: FileId, pat: PatId) -> bool {
        let hir = self.hir(file);
        match hir[pat].kind {
            PatKind::Missing => false,
            PatKind::Ident(_) => {
                let symbol = self.bound(file).pat_symbol[pat.idx()];
                symbol.is_some() && self.is_symbol_assigned(file, symbol)
            }
            PatKind::Object(props) => props
                .iter()
                .any(|p| self.any_binding_assigned(file, hir[p].value)),
            PatKind::Array(elems) => elems
                .iter()
                .any(|x| self.any_binding_assigned(file, hir[x].pat)),
        }
    }

    /// `isConstantReference` for the binding pattern `pat`. True if it belongs to a `const`, or to
    /// a parameter or `catch` clause none of whose names is assigned.
    fn is_constant_pattern(&self, file: FileId, pat: PatId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let root = root_pattern(bound, pat);
        match bound.pat_parent[root.idx()] {
            PatParent::Param(_) => !self.any_binding_assigned(file, root),
            PatParent::Var(d) => {
                let stmt = bound.var_stmt[d.idx()];
                if stmt.is_some() && matches!(hir[stmt].kind, StmtKind::Try { .. }) {
                    !self.any_binding_assigned(file, root)
                } else {
                    matches!(
                        hir[d].kind,
                        VarKind::Const | VarKind::Using | VarKind::AwaitUsing
                    )
                }
            }
            _ => false,
        }
    }

    /// `isConstantReference`. True if the reference's value can't have changed since a test of it
    /// was stored in a constant.
    pub(super) fn is_constant_reference(&mut self, reference: &Reference) -> bool {
        let file = reference.file;
        let hir = self.hir(file);
        if !reference.path.is_empty() {
            self.flow_memo.chains_asked_where_they_stand += 1;
            if reference.at.is_none() {
                return false;
            }
            // Only this exact syntax leads to the name. `a!.b`, `(a).b` and `(f(), a).b` aren't
            // recognized.
            let mut at = reference.at;
            for _ in &reference.path {
                let (ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. }) =
                    hir.checked_kind(at)
                else {
                    return false;
                };
                if is_parenthesized(hir, obj) {
                    return false;
                }
                at = obj;
            }
            if !matches!(hir[at].kind, ExprKind::Ident(_) | ExprKind::This) {
                return false;
            }
        }
        let is_constant_root = match reference.root {
            Root::This => true,
            Root::Symbol(s) => self.is_constant_name(file, s),
            Root::Global(name) => self.is_global_constant(name),
            Root::Pattern(p) => self.is_constant_pattern(reference.pattern_file, p),
            Root::Super | Root::ImportMeta | Root::NewTarget(_) | Root::Params(_) | Root::Other => {
                false
            }
        };
        let steps = (0..reference.path.len()).rev();
        if !is_constant_root
            || (steps.clone()).any(|step| self.resolved_name_of_step(reference, step).is_none())
        {
            return false;
        }
        // For `a.b.c`, neither `b` in `a` nor `c` in `a.b` can be assigned.
        let mut at = reference.at;
        for step in steps {
            let (ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. }) = hir.checked_kind(at)
            else {
                return false;
            };
            let Some(name) = self.resolved_name_of_step(reference, step) else {
                return false;
            };
            let object = self.type_of_expr(file, obj);
            let object = self.non_nullable(object);
            let object = self.apparent_type(object);
            if !self.is_readonly_property(object, name) {
                return false;
            }
            at = obj;
        }
        true
    }

    /// The name of the property that the check of the access `reference.path[step]` found
    /// (`resolvedSymbol`). `isConstantReference` reads that and calls no
    /// `getAccessedPropertyName`: a key whose name isn't resolved yet names what its type names.
    fn resolved_name_of_step(&mut self, reference: &Reference, step: usize) -> Option<Atom> {
        match reference.path[step].name.get() {
            AccessedName::Some(name) => Some(name),
            AccessedName::None => None,
            AccessedName::Unresolved(index) => {
                let key = self.cached_type_of_expr(reference.file, index)?;
                self.property_name_of_type(key)
            }
        }
    }

    /// `GetRootDeclaration(symbol.ValueDeclaration)` for a variable or a parameter. `None` for
    /// anything else.
    fn root_declaration(&self, file: FileId, symbol: SymbolId) -> PatParent {
        let bound = self.bound(file);
        match self.name_of_value_declaration_in(bound, file, symbol) {
            Some(pat) => super::errors_names_and_exports::root_declaration(bound, pat),
            None => PatParent::None,
        }
    }

    /// `isParameterOrMutableLocalVariable`
    pub(super) fn is_parameter_or_mutable_local_variable(
        &self,
        file: FileId,
        symbol: SymbolId,
    ) -> bool {
        self.is_parameter_or_mutable_local_declaration(file, self.root_declaration(file, symbol))
    }

    fn is_parameter_or_mutable_local_declaration(&self, file: FileId, root: PatParent) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        match root {
            PatParent::Param(_) => true,
            PatParent::Var(d) => {
                let stmt = bound.var_stmt[d.idx()];
                // `IsCatchClause(declaration.Parent)`
                stmt.is_some() && matches!(hir[stmt].kind, StmtKind::Try { .. })
                    || self.is_mutable_local_variable_declaration(file, d)
            }
            _ => false,
        }
    }

    /// `isSymbolAssigned`
    fn is_symbol_assigned(&self, file: FileId, symbol: SymbolId) -> bool {
        self.last_assignment_pos(file, symbol) != 0
    }

    /// `isConstantReference` for a name. A declaration with an `export` modifier isn't constant,
    /// because the name resolves to the export symbol, which isn't followed.
    fn is_constant_name(&self, file: FileId, symbol: SymbolId) -> bool {
        let hir = self.hir(file);
        let root = self.root_declaration(file, symbol);
        match root {
            PatParent::Var(d) if hir[d].flags.contains(Flags::EXPORT) => false,
            _ if self.is_parameter_or_mutable_local_declaration(file, root) => {
                !self.is_symbol_assigned(file, symbol)
            }
            // `isConstantVariable`
            PatParent::Var(d) => matches!(
                hir[d].kind,
                VarKind::Const | VarKind::Using | VarKind::AwaitUsing
            ),
            _ => matches!(
                self.bound(file).symbol(symbol).decls.first(),
                Some(&Decl::Fn(f)) if hir[f].kind == FnKind::Expr
            ),
        }
    }

    /// `isReadonlySymbol(getPropertyOfType(object, name))`
    fn is_readonly_property(&mut self, object: TypeId, name: Atom) -> bool {
        self.get_property_of_type(object, name)
            .is_some_and(|(prop, _)| self.is_readonly_symbol(prop))
    }

    /// `getNarrowedTypeOfSymbol`. Returns the type at `e` of a variable bound by a pattern that
    /// destructures a union. Tests of the pattern's other variables determine which member of the
    /// union was destructured.
    pub(super) fn narrow_binding(
        &mut self,
        at: FileId,
        e: ExprId,
        symbol: Sym,
        declared: TypeId,
    ) -> TypeId {
        let Some((file, Decl::Var(pat) | Decl::Param(pat))) =
            self.files().value_declaration(symbol)
        else {
            return declared;
        };
        let hir = self.hir(file);
        let bound = self.bound(file);
        let (parent, len) = match bound.pat_parent[pat.idx()] {
            PatParent::Param(p) => return self.narrow_dependent_parameter(file, e, p, declared),
            PatParent::Prop(parent, prop) if hir[prop].default.is_none() && !hir[prop].is_rest => {
                match hir[parent].kind {
                    PatKind::Object(props) => (parent, props.len()),
                    _ => return declared,
                }
            }
            PatParent::Elem(parent, elem) if hir[elem].default.is_none() && !hir[elem].is_rest => {
                match hir[parent].kind {
                    PatKind::Array(elems) => (parent, elems.len()),
                    _ => return declared,
                }
            }
            _ => return declared,
        };
        if len < 2 {
            return declared;
        }
        let root = root_pattern(bound, parent);
        // "Avoid declaration circularity without blocking binding defaults or nested callbacks."
        let root_initializer = bound.pat_parent[root.idx()].initializer(hir);
        if root_initializer.is_some()
            && at == file
            && self.is_node_descendant_of(file, e, root_initializer)
            && self.declaration_container(file, bound.pat_symbol[pat.idx()])
                == Some(self.get_control_flow_container(file, bound.parent_of_expr(e)))
        {
            return declared;
        }
        let is_parameter = match bound.pat_parent[root.idx()] {
            PatParent::Param(_) => true,
            // `NodeFlagsConstant`
            PatParent::Var(d)
                if matches!(
                    hir[d].kind,
                    VarKind::Const | VarKind::Using | VarKind::AwaitUsing
                ) =>
            {
                false
            }
            _ => return declared,
        };
        // `NodeCheckFlagsInCheckIdentifier`
        if self.in_check_identifier.contains(&(file, parent)) {
            return declared;
        }
        self.in_check_identifier.push((file, parent));
        let parent_ty = self.type_for_binding_element_parent(file, pat, parent);
        let parent_ty = self.map_type(parent_ty, Self::base_constraint_or_type);
        // "Guard parent-type resolution only; flow analysis should allow re-entrant narrowing"
        self.in_check_identifier.pop();
        if !self.is_union(parent_ty) || is_parameter && self.any_binding_assigned(file, root) {
            return declared;
        }
        let node = hir.node(parent);
        let reference = Reference {
            pattern_file: file,
            ..Reference::synthetic(at, Root::Pattern(parent), SmallVec::new(), node)
        };
        let mut walk = Walk::new(reference, parent_ty, parent_ty, Crossing::Yes);
        let flow = self.bound(at).flow_of_expr(e);
        let narrowed = self.get_flow_type_of_reference(&mut walk, flow);
        if narrowed.is_never() {
            return TypeId::NEVER;
        }
        self.type_of_binding_element(file, pat, narrowed, true)
    }

    /// `getNarrowedTypeOfSymbol` for the parameter `p` at `e`. If it has no type annotation and the
    /// contextual signature of the function has a single rest parameter that is a union of tuples,
    /// tests of the other parameters determine which tuple was passed.
    fn narrow_dependent_parameter(
        &mut self,
        file: FileId,
        e: ExprId,
        p: ParamId,
        declared: TypeId,
    ) -> TypeId {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let param = &hir[p];
        if param.ty.is_some() || param.default.is_some() || param.flags.contains(Flags::REST) {
            return declared;
        }
        let func = bound.param_fn[p.idx()];
        let params = hir[func].params;
        // A `this` parameter is one of the parameters that are counted.
        let count = params.len() + hir[func].this_param.is_some() as usize;
        let flow = bound.flow_of_expr(e);
        // `isContextSensitiveFunctionOrObjectLiteralMethod`: a function with its own type
        // parameters takes nothing from its context.
        if count < 2
            || !matches!(
                hir[func].kind,
                FnKind::Expr | FnKind::Arrow | FnKind::Method
            )
            || !hir[func].type_params.is_empty()
        {
            return declared;
        }
        let Some(sig) = self.contextual_signature(file, func) else {
            return declared;
        };
        let sig_params = self.sig_params(sig);
        let [rest] = &sig_params[..] else {
            return declared;
        };
        if !rest.is_rest() {
            return declared;
        }
        let declared_rest = rest.ty;
        let instantiated = self
            .takes_context(file, func)
            .and_then(|owner| self.get_inference_context(file, owner))
            .and_then(|level| {
                self.with_inference_context(level, |c, context| {
                    let mapper = c.non_fixing_mapper(context, declared_rest);
                    c.instantiate(declared_rest, mapper)
                })
            })
            .unwrap_or(declared_rest);
        // `getReducedApparentType`
        let rest_ty = self.reduced_apparent_type(instantiated);
        if !self.is_union(rest_ty)
            || !self.every_type(rest_ty, |c, m| c.is_tuple(m))
            || (params.iter()).any(|q| self.any_binding_assigned(file, hir[q].pat))
        {
            return declared;
        }
        let (root, node) = (Root::Params(func), hir.node(func));
        let reference = Reference::synthetic(file, root, SmallVec::new(), node);
        let mut walk = Walk::new(reference, rest_ty, rest_ty, Crossing::Yes);
        let narrowed = self.get_flow_type_of_reference(&mut walk, flow);
        // This is the result whether or not anything was narrowed, so a parameter declared `x?`
        // doesn't get `undefined` added.
        let index = self.number_literal((p.0 - params.start) as f64, false);
        self.indexed_access(narrowed, index)
    }

    /// `container != f.flowContainer` at the start of a function. The part that depends on the
    /// variable is evaluated once per walk.
    fn settle_crossing(&mut self, walk: &mut Walk) -> bool {
        walk.crossing = self.settled_crossing(walk.reference.file, walk.crossing);
        match walk.crossing {
            Crossing::Times(times) if walk.crossed < times => {
                walk.crossed += 1;
                true
            }
            Crossing::Yes => true,
            _ => false,
        }
    }

    /// True if every reference to the same thing in the same function crosses as many starts of functions.
    fn crosses_wherever_it_is(&self, walk: &Walk) -> bool {
        match walk.crossing {
            Crossing::PastLastAssignment(symbol, e) => {
                self.flow_containers_up_to_declaration(walk.reference.file, symbol, e) == 0
            }
            _ => true,
        }
    }

    /// Returns `crossing` with the part that depends on the variable evaluated.
    fn settled_crossing(&mut self, file: FileId, crossing: Crossing) -> Crossing {
        let times = match crossing {
            Crossing::No | Crossing::Yes | Crossing::Times(_) => return crossing,
            Crossing::UpToDeclaration(symbol, e) => {
                self.flow_containers_up_to_declaration(file, symbol, e)
            }
            Crossing::PastLastAssignment(symbol, e) => {
                if self.is_past_last_assignment(file, symbol, e) {
                    self.flow_containers_up_to_declaration(file, symbol, e)
                } else {
                    0
                }
            }
        };
        match times {
            0 => Crossing::No,
            u32::MAX => Crossing::Yes,
            _ => Crossing::Times(times),
        }
    }

    /// Returns `f`'s parent if `f` is `IsFunctionExpressionOrArrowFunction` or
    /// `IsObjectLiteralOrClassExpressionMethodOrAccessor`. Only those have a start node with
    /// `outer`.
    fn parent_of_function_with_outer_flow(&self, file: FileId, f: FnId) -> Option<Parent> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        match (hir[f].kind, bound.fns[f.idx()].owner) {
            (
                FnKind::Expr | FnKind::Arrow | FnKind::Method | FnKind::Getter | FnKind::Setter,
                FnOwner::Expr(x),
            ) => Some(bound.parent_of_expr(x)),
            (FnKind::Method | FnKind::Getter | FnKind::Setter, FnOwner::Member(m)) => {
                match bound.member_owner[m.idx()] {
                    MemberOwner::Class(c) => match bound.class_owner[c.idx()] {
                        crate::bind::ClassOwner::Expr(x) => Some(Parent::Expr(x)),
                        crate::bind::ClassOwner::Stmt(_) => None,
                    },
                    _ => None,
                }
            }
            _ => None,
        }
    }

    /// True if `variable` is declared in the function that has the innermost loop in progress.
    pub(super) fn is_in_function_of_innermost_loop(
        &self,
        file: FileId,
        variable: VarDeclId,
    ) -> bool {
        let Some(reference) = self.flow_loops.last().map(|pushed| &pushed.1) else {
            return false;
        };
        let bound = self.bound(file);
        let statement = bound.var_stmt[variable.idx()];
        reference.file == file
            && reference.at.is_some()
            && statement.is_some()
            && self.enclosing_fn_of_expr(file, reference.at)
                == self.enclosing_fn(file, bound.parent_of_stmt(statement))
    }

    /// True if no function contains the declaration of `variable`.
    pub(super) fn is_outside_of_functions(&self, file: FileId, variable: VarDeclId) -> bool {
        let bound = self.bound(file);
        let statement = bound.var_stmt[variable.idx()];
        statement.is_some()
            && self
                .enclosing_fn(file, bound.parent_of_stmt(statement))
                .is_none()
    }

    /// `checkIdentifier`'s `declarationContainer`, for a variable or parameter in `file`.
    fn declaration_container(&self, file: FileId, symbol: SymbolId) -> Option<Container> {
        let bound = self.bound(file);
        let declared_in = match self.root_declaration(file, symbol) {
            PatParent::Param(p) => Parent::ParamDefault(p),
            PatParent::Var(d) if bound.var_stmt[d.idx()].is_some() => {
                bound.parent_of_stmt(bound.var_stmt[d.idx()])
            }
            _ => return None,
        };
        Some(self.get_control_flow_container(file, declared_in))
    }

    /// The node whose assignments `markNodeAssignments` marks for the variable `symbol`.
    pub(super) fn function_that_declares(&self, file: FileId, symbol: SymbolId) -> Option<Node> {
        let hir = self.hir(file);
        let pat = self.name_of_value_declaration(file, symbol)?;
        Some(function_or_source_file_of(hir, hir.node(pat)))
    }

    /// How many of the nodes around `e` are given to `checkNodeDeferred`.
    pub(super) fn deferral_depth(&self, file: FileId, e: ExprId) -> usize {
        let hir = self.hir(file);
        let mut depth = 0;
        hir.find_ancestor(hir.parent(hir.node(e)), |n| {
            depth += usize::from(match hir.kind(n) {
                Kind::FunctionExpression | Kind::ArrowFunction | Kind::ClassExpression => true,
                Kind::MethodDeclaration | Kind::GetAccessor | Kind::SetAccessor => {
                    hir.kind(hir.parent(n)) == Kind::ObjectLiteralExpression
                }
                _ => false,
            });
            false
        });
        depth
    }

    /// True if `checkIdentifier` asks `isPastLastAssignment` for the parameter or mutable local variable `symbol` at `e`.
    pub(super) fn is_captured_with_outer_flow(
        &self,
        file: FileId,
        symbol: SymbolId,
        e: ExprId,
    ) -> bool {
        if !self.is_parameter_or_mutable_local_variable(file, symbol) {
            return false;
        }
        let container = self.get_control_flow_container(file, self.bound(file).parent_of_expr(e));
        self.declaration_container(file, symbol)
            .is_some_and(|declared_in| declared_in != container)
            && matches!(container, Container::Fn(f) if self.parent_of_function_with_outer_flow(file, f).is_some())
    }

    /// From `checkIdentifier`. Returns how many times `flowContainer` moves to the enclosing
    /// container, starting from `e`'s, until it's `declarationContainer`. Returns `u32::MAX` if no
    /// walk can leave `declarationContainer` or a container isn't known.
    fn flow_containers_up_to_declaration(&self, file: FileId, symbol: SymbolId, e: ExprId) -> u32 {
        let bound = self.bound(file);
        let enclosing_parent = |f: FnId| self.parent_of_function_with_outer_flow(file, f);
        let Some(declaration_container) = self.declaration_container(file, symbol) else {
            return u32::MAX;
        };
        if !matches!(declaration_container, Container::Fn(f) if enclosing_parent(f).is_some()) {
            return u32::MAX;
        }
        let mut flow_container = self.get_control_flow_container(file, bound.parent_of_expr(e));
        let mut times = 0;
        while flow_container != declaration_container {
            let parent = match flow_container {
                Container::Fn(f) => enclosing_parent(f),
                Container::Other => return u32::MAX,
                _ => None,
            };
            let Some(parent) = parent else { break };
            times += 1;
            flow_container = self.get_control_flow_container(file, parent);
        }
        times
    }

    /// `initialType` without `assumeInitialized`: `undefined` for `autoType` and `autoArrayType`,
    /// else `declared | undefined`.
    fn start_unassigned(&mut self, walk: &mut Walk) {
        let declared = walk.declared;
        if self.is_automatic_type(declared) {
            walk.initial = TypeId::UNDEFINED;
            walk.start = Start::Known;
        } else if self.p.files.options.strict_null_checks
            && !self.is_any(declared)
            && declared != TypeId::UNKNOWN
            && !self.parts(declared).contains(&TypeId::UNDEFINED)
        {
            walk.start = Start::Unassigned;
        } else {
            walk.initial = self.optional(declared);
            walk.start = Start::Known;
        }
    }

    fn settle_start(&mut self, walk: &mut Walk) {
        let reference = &walk.reference;
        if self.assumes_initialized(reference.file, reference.at, walk.declared) {
            walk.start = Start::Known;
        } else {
            self.start_unassigned(walk);
        }
    }

    /// Returns the reference's type where `walk` ends without reaching an assignment.
    fn initial_of(&mut self, walk: &mut Walk) -> TypeId {
        if walk.start == Start::Unsettled {
            self.settle_start(walk);
        }
        if walk.start == Start::Unassigned {
            walk.initial = self.optional(walk.declared);
            walk.start = Start::Known;
        }
        walk.initial
    }

    /// True if `initial_of` is the declared type.
    fn starts_as_declared(&mut self, walk: &mut Walk) -> bool {
        if walk.start == Start::Unsettled {
            self.settle_start(walk);
        }
        walk.start == Start::Known && walk.initial == walk.declared
    }

    /// `narrowTypeByDiscriminant`
    fn narrow_by_discriminant(
        &mut self,
        ty: TypeId,
        access: Access,
        narrow: impl FnOnce(&mut Self, TypeId) -> TypeId,
    ) -> TypeId {
        let Some((prop, has_never)) = self.type_of_discriminant(ty, access) else {
            return ty;
        };
        let narrowed = narrow(self, prop);
        // The property type of every member overlaps the union of all of them, unless it is
        // `never`.
        if narrowed == prop && !has_never {
            return ty;
        }
        self.members_with_discriminant(ty, access.name, narrowed)
    }

    /// Returns the type that the property `access` reads has in `ty`, and whether it's `never` in
    /// some member. `None` means the property is ignored.
    fn type_of_discriminant(&mut self, ty: TypeId, access: Access) -> Option<(TypeId, bool)> {
        let remove_nullable = self.p.files.options.strict_null_checks
            && (access.optional || access.non_null)
            && self.maybe_type_of_kind(ty, tf::NULLABLE);
        let base = if remove_nullable {
            self.type_with_facts(ty, facts::NE_UNDEFINED_OR_NULL)
        } else {
            ty
        };
        let mut prop = self.type_of_property_of_type(base, access.name)?;
        if prop == TypeId::UNRESOLVED {
            return None;
        }
        let has_never = prop.is_never()
            || (self.parts(base).iter()).any(|&m| {
                self.type_of_property_or_index_signature_of_type(m, access.name)
                    .is_some_and(|t| t.is_never())
            });
        if remove_nullable && access.optional {
            prop = self.optional(prop);
        }
        Some((prop, has_never))
    }

    /// Returns the members of `ty` whose property `name` overlaps `narrowed`.
    fn members_with_discriminant(&mut self, ty: TypeId, name: Atom, narrowed: TypeId) -> TypeId {
        self.filter(ty, |c, m| {
            let discriminant = c
                .type_of_property_or_index_signature_of_type(m, name)
                .unwrap_or(TypeId::UNKNOWN);
            !discriminant.is_never()
                && !narrowed.is_never()
                && c.are_comparable(narrowed, discriminant)
        })
    }

    // ───────────────────────────── tests ─────────────────────────────

    /// True if `narrow` may narrow `reference` by `expr`, the flow node `flow`'s test. If false,
    /// `narrow` wouldn't run a query and would return its input type.
    fn is_test_about(&mut self, reference: &Reference, flow: FlowId, expr: ExprId) -> bool {
        let file = reference.file;
        // A comparison with an access resolves the name of the reference's outermost key.
        if reference.unresolved.get() != 0 {
            cold_path();
            return true;
        }
        let memo = &self.flow_memo;
        let tests = match memo.narrowing_index_file == Some(file) {
            true => &memo.narrowing.tests[..],
            false if memo.tests_of == Some(file) => &memo.tests[..],
            false => &[],
        };
        if let Some(test) = tests.get(flow.idx())
            && test.state != 0
        {
            return test.concerns(reference);
        }
        self.analyze_test(file, flow, expr).concerns(reference)
    }

    #[inline(never)]
    fn analyze_test(&mut self, file: FileId, flow: FlowId, expr: ExprId) -> TestSubjects {
        let mut about = TestSubjects {
            state: TestSubjects::KNOWN,
            ..TestSubjects::default()
        };
        self.note_test(file, expr, 0, &mut about);
        let nodes = self.bound(file).flow.len();
        let memo = &mut self.flow_memo;
        // Nearly all walks are in the file being checked.
        if self.task.file == Some(file)
            && memo.tests_of != Some(file)
            && memo.narrowing_index_file != Some(file)
        {
            memo.tests_of = Some(file);
            memo.tests.clear();
            memo.tests.resize(nodes, TestSubjects::default());
        }
        if memo.tests_of == Some(file) {
            memo.tests[flow.idx()] = about;
        }
        about
    }

    /// Adds to `about` every expression `narrow` compares a reference with for the test `e`.
    /// `level` counts the constants holding a test that have been followed so far.
    fn note_test(&self, file: FileId, e: ExprId, level: u32, about: &mut impl NarrowingSubjects) {
        self.note_test_in(self.trees(file), e, level, about);
    }

    #[inline]
    fn trees(&self, file: FileId) -> Trees<'p, 's> {
        Trees {
            file,
            hir: self.hir(file),
            bound: self.bound(file),
        }
    }

    fn note_test_in(
        &self,
        trees: Trees<'p, 's>,
        e: ExprId,
        level: u32,
        about: &mut impl NarrowingSubjects,
    ) {
        if about.is_full() || self.is_stack_low() {
            return;
        }
        let Trees { file, hir, bound } = trees;
        self.note_chain(trees, e, true, TestSubjects::NO_PROPERTY, about);
        match hir[e].kind {
            // `const ok = test; if (ok)`
            ExprKind::Ident(_) if level < 5 => {
                let symbol = bound.symbol_of_expr(e);
                if symbol.is_some()
                    && bound.symbol(symbol).flags.contains(SymFlags::CONST)
                    && let Some(pat) = self.name_of_value_declaration_in(bound, file, symbol)
                    && let PatParent::Var(d) = bound.pat_parent[pat.idx()]
                    && hir[d].ty.is_none()
                    && hir[d].init.is_some()
                {
                    self.note_test_in(trees, hir[d].init, level + 1, about);
                }
            }
            ExprKind::Call(c) => {
                let call = &hir[c];
                // `hasMatchingArgument`: for `x.a`, an argument or a receiver `x` is enough to
                // resolve the effects signature of the call.
                for argument in hir.ids(call.args) {
                    self.note_chain(trees, argument, true, 0, about);
                }
                if let ExprKind::Dot { obj, .. } = hir.checked_kind(call.callee) {
                    self.note_chain(trees, obj, false, 0, about);
                }
            }
            ExprKind::NonNull(x) | ExprKind::Satisfies { expr: x, .. } => {
                self.note_test_in(trees, x, level, about);
            }
            ExprKind::Unary {
                op: UnOp::Not,
                operand,
            } => self.note_test_in(trees, operand, level, about),
            ExprKind::Assign { value, .. } => self.note_test_in(trees, value, level, about),
            ExprKind::Binary { op, left, right } => match op {
                BinOp::EqEq | BinOp::NotEq | BinOp::EqEqEq | BinOp::NotEqEq => {
                    let (l, r) = (
                        Self::reference_candidate_in(hir, left),
                        Self::reference_candidate_in(hir, right),
                    );
                    for (side, other) in [(l, r), (r, l)] {
                        match hir[side].kind {
                            ExprKind::Unary {
                                op: UnOp::Typeof,
                                operand,
                            } => self.note_chain(
                                trees,
                                operand,
                                true,
                                TestSubjects::NO_PROPERTY,
                                about,
                            ),
                            // `test(x) === true`
                            _ if matches!(hir[other].kind, ExprKind::True | ExprKind::False) => {
                                self.note_test_in(trees, side, level, about);
                            }
                            _ => {
                                self.note_chain(trees, side, true, TestSubjects::NO_PROPERTY, about)
                            }
                        }
                    }
                }
                BinOp::Instanceof => {
                    self.note_chain(trees, left, false, TestSubjects::NO_PROPERTY, about)
                }
                // `"a" in x` narrows `x.a`.
                BinOp::In => self.note_chain(trees, right, false, 0, about),
                BinOp::Comma => self.note_test_in(trees, right, level, about),
                BinOp::And | BinOp::Or => {
                    about.add_union();
                    self.note_test_in(trees, left, level, about);
                    self.note_test_in(trees, right, level, about);
                }
                _ => {}
            },
            _ => {}
        }
    }

    /// `note_test` for `narrow_by_asserted`, which doesn't build a union for a `&&`.
    fn note_asserted(&self, trees: Trees<'p, 's>, e: ExprId, about: &mut impl NarrowingSubjects) {
        if self.is_stack_low() {
            return;
        }
        match trees.hir[e].kind {
            ExprKind::Binary {
                op: BinOp::And,
                left,
                right,
            } => {
                self.note_asserted(trees, left, about);
                self.note_asserted(trees, right, about);
            }
            _ => self.note_test_in(trees, e, 0, about),
        }
    }

    /// True if `literal_key` may resolve a type to get the key `index`'s name, which requires an
    /// entity name. False if that name is a variable in the file that isn't a constant, is bound by
    /// a pattern, or has neither an annotation nor an initializer, like a `for of` constant.
    fn is_computed_key(trees: Trees<'p, 's>, index: ExprId) -> bool {
        let (hir, bound) = (trees.hir, trees.bound);
        match hir.checked_kind(index) {
            ExprKind::Dot { .. } => true,
            ExprKind::Ident(_) => {
                let symbol = bound.symbol_of_expr(index);
                if symbol.is_none() {
                    return true;
                }
                let symbol = bound.symbol(symbol);
                if !symbol.flags.intersects(SymFlags::VARIABLE) {
                    return true;
                }
                symbol.flags.contains(SymFlags::CONST)
                    && match symbol.decls[..] {
                        [Decl::Var(pat)] => match bound.pat_parent[pat.idx()] {
                            PatParent::Var(d) => hir[d].ty.is_some() || hir[d].init.is_some(),
                            _ => false,
                        },
                        _ => true,
                    }
            }
            _ => false,
        }
    }

    /// Returns the initializer that can make the constant `symbol` a `discriminant_alias`: `x.kind`
    /// in `const k = x.kind`, `x` in `const { kind: k } = x`.
    fn initializer_of_discriminant_alias(
        &self,
        trees: Trees<'p, 's>,
        symbol: SymbolId,
    ) -> Option<ExprId> {
        let Trees { file, hir, bound } = trees;
        if !bound.symbol(symbol).flags.contains(SymFlags::CONST) {
            return None;
        }
        let pat = self.name_of_value_declaration_in(bound, file, symbol)?;
        let (declaration, is_element) = match bound.pat_parent[pat.idx()] {
            PatParent::Prop(parent_pat, _) | PatParent::Elem(parent_pat, _) => {
                (bound.pat_parent[parent_pat.idx()], true)
            }
            parent => (parent, false),
        };
        let PatParent::Var(d) = declaration else {
            return None;
        };
        let init = hir[d].init;
        let is_candidate = init.is_some()
            && match hir.checked_kind(init) {
                ExprKind::Dot { .. } | ExprKind::Index { .. } => true,
                ExprKind::Ident(_) => is_element,
                _ => false,
            };
        is_candidate.then_some(init)
    }

    /// For `x.a.b`, `this.a[0].c`, `x[k].a` with a constant `k`: the path as in `deep_assignments`. `No` for
    /// anything but names, written keys and variables, and for fewer than two steps.
    fn path_of_plain_chain(&self, trees: Trees<'p, 's>, file: FileId, e: ExprId) -> PlainChain {
        let (hir, bound) = (trees.hir, trees.bound);
        let mut at = e;
        let mut steps: SmallVec<[u64; 4]> = SmallVec::new();
        let mut matches_nothing = false;
        let root = loop {
            match hir.checked_kind(at) {
                ExprKind::Dot {
                    obj,
                    name,
                    chain: Chain::No,
                    ..
                } => {
                    steps.push(key_of_name(name));
                    at = obj;
                }
                ExprKind::Index {
                    obj,
                    index,
                    chain: Chain::No,
                } => {
                    if let Some(name) = self.written_key(hir, index) {
                        steps.push(key_of_name(name));
                    } else if Self::is_computed_key(trees, index) {
                        return PlainChain::No;
                    } else {
                        let variable = self.variable_of_key(file, index);
                        match key_of_variable(variable) {
                            Some(key) if self.is_constant_key(file, variable) => steps.push(key),
                            _ => matches_nothing = true,
                        }
                    }
                    at = obj;
                }
                ExprKind::Ident(name) => {
                    let symbol = bound.symbol_of_expr(at);
                    break match symbol.is_none() {
                        true => Root::Global(name),
                        false => Root::Symbol(symbol),
                    };
                }
                ExprKind::This => break Root::This,
                _ => return PlainChain::No,
            }
        };
        if matches_nothing {
            return PlainChain::MatchesNothing;
        }
        if steps.len() < 2 {
            return PlainChain::No;
        }
        let path = u64::from(root_key(root));
        PlainChain::Path(
            steps
                .iter()
                .rev()
                .fold(path, |path, &step| path_with_step(path, step)),
        )
    }

    fn written_key(&self, hir: &File<'s>, index: ExprId) -> Option<Atom> {
        if is_parenthesized(hir, index) {
            return None;
        }
        match hir.checked_kind(index) {
            ExprKind::String(text) => Some(text),
            ExprKind::Number(number) => Some(self.number_name(hir.numbers[number as usize])),
            ExprKind::Template { exprs } if exprs.is_empty() => {
                Some(hir.id_at(hir.template_texts(exprs), 0))
            }
            _ => None,
        }
    }

    /// Adds to `about` the root of `e`, an expression that a reference is compared with, along with
    /// everything `matches_prefix` and `optional_chain_contains` visit on their way in. `is_whole`
    /// means `e` is tested as a `discriminant_access`, which a constant can alias:
    /// `const k = x.kind`, `const { kind: k } = x`. `first` is the value to record for the first
    /// property if there is none.
    fn note_chain(
        &self,
        trees: Trees<'p, 's>,
        e: ExprId,
        mut is_whole: bool,
        mut first: u32,
        about: &mut impl NarrowingSubjects,
    ) {
        let (hir, bound) = (trees.hir, trees.bound);
        let mut at = e;
        // `at` is the `a` of `a?.b` or of a later link of an optional chain.
        let mut is_link = false;
        loop {
            at = match hir.checked_kind(at) {
                ExprKind::Ident(name) => {
                    // `x?.a` is a test of `x` too.
                    if is_link {
                        first = 0;
                    }
                    let symbol = bound.symbol_of_expr(at);
                    if symbol.is_none() {
                        about.add(root_key(Root::Global(name)), first);
                        return;
                    }
                    about.add(root_key(Root::Symbol(symbol)), first);
                    if is_whole
                        && let Some(init) = self.initializer_of_discriminant_alias(trees, symbol)
                    {
                        self.note_chain(trees, init, false, TestSubjects::NO_PROPERTY, about);
                    }
                    return;
                }
                ExprKind::This => {
                    about.add(root_key(Root::This), if is_link { 0 } else { first });
                    return;
                }
                ExprKind::Dot {
                    obj, name, chain, ..
                } => {
                    is_whole = false;
                    // `x.constructor === C` narrows `x`.
                    first = if name == known::constructor {
                        0
                    } else {
                        name.0.wrapping_add(1)
                    };
                    is_link = chain != Chain::No;
                    obj
                }
                ExprKind::Index { obj, index, chain } => {
                    if Self::is_computed_key(trees, index) && about.bails_on_computed_key(index) {
                        return;
                    }
                    is_whole = false;
                    // `x["constructor"] === C` narrows `x`.
                    first = match self.written_key(hir, index) {
                        Some(name) if name != known::constructor => name.0.wrapping_add(1),
                        _ => 0,
                    };
                    is_link = chain != Chain::No;
                    obj
                }
                ExprKind::Call(c) if hir[c].chain != Chain::No => {
                    is_whole = false;
                    is_link = true;
                    hir[c].callee
                }
                ExprKind::NonNull(x) | ExprKind::Satisfies { expr: x, .. } => {
                    is_whole = false;
                    x
                }
                ExprKind::Assign { target, .. } => target,
                ExprKind::Binary {
                    op: BinOp::Comma,
                    right,
                    ..
                } => right,
                _ => return,
            };
        }
    }

    fn narrow(&mut self, reference: &Reference, ty: TypeId, e: ExprId, sense: bool) -> TypeId {
        if self.is_stack_low() {
            return ty;
        }
        let file = reference.file;
        let hir = self.hir(file);
        if is_tested_for_presence(hir, self.bound(file), e) {
            return self.narrow_by_optionality(reference, ty, e, sense);
        }
        match hir.checked_kind(e) {
            ExprKind::Ident(_) | ExprKind::This | ExprKind::Dot { .. } | ExprKind::Index { .. } => {
                // `const ok = test; if (ok)`
                if let ExprKind::Ident(_) = hir[e].kind
                    && self.inline_level < 5
                    && !self.matches(reference, e)
                    && let Some(test) = self.aliased_condition(file, e)
                    && self.is_constant_reference(reference)
                {
                    self.inline_level += 1;
                    let result = self.narrow(reference, ty, test, sense);
                    self.inline_level -= 1;
                    return result;
                }
                self.narrow_by_truthiness(reference, ty, e, false, sense)
            }
            ExprKind::Call(_) => self.narrow_by_call(reference, ty, e, sense),
            ExprKind::NonNull(x) | ExprKind::Satisfies { expr: x, .. } => {
                self.narrow(reference, ty, x, sense)
            }
            ExprKind::Unary {
                op: UnOp::Not,
                operand,
            } => self.narrow(reference, ty, operand, !sense),
            ExprKind::Assign { op, target, value } => match op {
                None | Some(BinOp::Or | BinOp::And | BinOp::Nullish) => {
                    let ty = self.narrow(reference, ty, value, sense);
                    let in_parentheses = is_parenthesized(hir, target);
                    self.narrow_by_truthiness(reference, ty, target, in_parentheses, sense)
                }
                _ => ty,
            },
            ExprKind::Binary { op, left, right } => match op {
                BinOp::EqEq | BinOp::NotEq | BinOp::EqEqEq | BinOp::NotEqEq => {
                    self.narrow_by_comparison(reference, ty, op, left, right, sense)
                }
                BinOp::Instanceof => {
                    self.narrow_by_instanceof(reference, ty, e, left, right, sense)
                }
                BinOp::In => self.narrow_by_in(reference, ty, left, right, sense),
                BinOp::Comma => self.narrow(reference, ty, right, sense),
                BinOp::And | BinOp::Or => {
                    if sense == (op == BinOp::And) {
                        let ty = self.narrow(reference, ty, left, sense);
                        self.narrow(reference, ty, right, sense)
                    } else {
                        let a = self.narrow(reference, ty, left, sense);
                        let b = self.narrow(reference, ty, right, sense);
                        self.union(&[a, b])
                    }
                }
                _ => ty,
            },
            _ => ty,
        }
    }

    /// The initializer of the constant that `e` names, if it is declared without a type annotation.
    /// `narrowType` tests a constant reference by that in place of the name.
    fn aliased_condition(&self, file: FileId, e: ExprId) -> Option<ExprId> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let symbol = bound.symbol_of_expr(e);
        if symbol.is_some()
            && bound.symbol(symbol).flags.contains(SymFlags::CONST)
            && self.is_constant_name(file, symbol)
            && let Some(pat) = self.name_of_value_declaration(file, symbol)
            && let PatParent::Var(d) = bound.pat_parent[pat.idx()]
            && hir[d].ty.is_none()
            && hir[d].init.is_some()
        {
            return Some(hir[d].init);
        }
        None
    }

    /// `narrowTypeByOptionality`
    fn narrow_by_optionality(
        &mut self,
        reference: &Reference,
        ty: TypeId,
        e: ExprId,
        is_present: bool,
    ) -> TypeId {
        let include = if is_present {
            facts::NE_UNDEFINED_OR_NULL
        } else {
            facts::EQ_UNDEFINED_OR_NULL
        };
        if self.matches(reference, e) {
            return self.adjusted_type_with_facts(ty, include);
        }
        // `narrowType` passes the operand as written, and a parenthesized operand isn't an access.
        if is_parenthesized(self.hir(reference.file), e) {
            return ty;
        }
        if let Some(name) = self.discriminant_access(reference, e, ty) {
            return self.narrow_by_discriminant(ty, name, |c, t| c.type_with_facts(t, include));
        }
        ty
    }

    /// `narrowTypeByTruthiness`. `in_parentheses` means it's called for the
    /// `ParenthesizedExpression` around `e`, which is neither an optional chain nor an access.
    fn narrow_by_truthiness(
        &mut self,
        reference: &Reference,
        ty: TypeId,
        e: ExprId,
        in_parentheses: bool,
        sense: bool,
    ) -> TypeId {
        let include = if sense { facts::TRUTHY } else { facts::FALSY };
        if self.matches(reference, e) {
            return self.adjusted_type_with_facts(ty, include);
        }
        if in_parentheses {
            return ty;
        }
        let mut ty = ty;
        if self.p.files.options.strict_null_checks
            && sense
            && self.optional_chain_contains(reference, e)
        {
            ty = self.non_nullable(ty);
        }
        if let Some(name) = self.discriminant_access(reference, e, ty) {
            return self.narrow_by_discriminant(ty, name, |c, t| c.type_with_facts(t, include));
        }
        ty
    }

    /// `getReferenceCandidate`: the candidate of `x = v`, `x ||= v` and similar is `x`, and that of
    /// `a, x` is `x`. `x!` isn't looked through.
    fn reference_candidate(&self, file: FileId, e: ExprId) -> ExprId {
        Self::reference_candidate_in(self.hir(file), e)
    }

    #[inline]
    fn reference_candidate_in(hir: &File, mut e: ExprId) -> ExprId {
        loop {
            e = match hir[e].kind {
                ExprKind::Assign {
                    op: None | Some(BinOp::Or | BinOp::And | BinOp::Nullish),
                    target,
                    ..
                } => target,
                ExprKind::Binary {
                    op: BinOp::Comma,
                    right,
                    ..
                } => right,
                _ => return e,
            };
        }
    }

    fn narrow_by_comparison(
        &mut self,
        reference: &Reference,
        ty: TypeId,
        op: BinOp,
        left: ExprId,
        right: ExprId,
        sense: bool,
    ) -> TypeId {
        let file = reference.file;
        let hir = self.hir(file);
        let (l, r) = (
            Self::reference_candidate_in(hir, left),
            Self::reference_candidate_in(hir, right),
        );
        if let (
            ExprKind::Unary {
                op: UnOp::Typeof,
                operand,
            },
            ExprKind::String(name),
        )
        | (
            ExprKind::String(name),
            ExprKind::Unary {
                op: UnOp::Typeof,
                operand,
            },
        ) = (hir[l].kind, hir[r].kind)
        {
            return self.narrow_by_typeof(reference, ty, operand, op, name, sense);
        }
        if self.matches(reference, l) {
            return self.narrow_by_equality(file, ty, op, r, sense);
        }
        if self.matches(reference, r) {
            return self.narrow_by_equality(file, ty, op, l, sense);
        }
        let mut ty = ty;
        if self.p.files.options.strict_null_checks {
            if self.optional_chain_contains(reference, l) {
                ty = self.narrow_by_optional_chain_containment(file, ty, op, r, sense);
            } else if self.optional_chain_contains(reference, r) {
                ty = self.narrow_by_optional_chain_containment(file, ty, op, l, sense);
            }
        }
        if let Some(access) = self.discriminant_access(reference, l, ty) {
            return self.narrow_by_discriminant_property(file, ty, access, op, r, sense);
        }
        if let Some(access) = self.discriminant_access(reference, r, ty) {
            return self.narrow_by_discriminant_property(file, ty, access, op, l, sense);
        }
        if self.is_matching_constructor_reference(reference, l) {
            return self.narrow_by_constructor(file, ty, op, r, sense);
        }
        if self.is_matching_constructor_reference(reference, r) {
            return self.narrow_by_constructor(file, ty, op, l, sense);
        }
        // `narrowTypeByBooleanComparison`: `test(x) === true`, `true === test(x)`
        for (test, literal) in [(l, r), (r, l)] {
            if matches!(hir[literal].kind, ExprKind::True | ExprKind::False)
                && !matches!(
                    hir[test].kind,
                    ExprKind::Dot { .. } | ExprKind::Index { .. }
                )
            {
                let is_true = matches!(hir[literal].kind, ExprKind::True);
                let is_equal = matches!(op, BinOp::EqEq | BinOp::EqEqEq);
                return self.narrow(reference, ty, test, (is_true == is_equal) == sense);
            }
        }
        ty
    }

    /// `narrowTypeByOptionalChainContainment`: `x?.a === v` implies that `x` isn't nullish if `v`
    /// isn't `undefined`, and so does `x?.a !== undefined`.
    fn narrow_by_optional_chain_containment(
        &mut self,
        file: FileId,
        ty: TypeId,
        op: BinOp,
        value: ExprId,
        sense: bool,
    ) -> TypeId {
        let equals_operator = matches!(op, BinOp::EqEq | BinOp::EqEqEq);
        let is_loose = matches!(op, BinOp::EqEq | BinOp::NotEq);
        let nullable = match is_loose {
            true => tf::NULLABLE,
            false => tf::UNDEFINED,
        };
        let value_type = self.get_type_of_expression(file, value);
        let remove_nullable = if equals_operator == sense {
            !self.is_some_type_of_kind(value_type, tf::ANY | tf::UNKNOWN | nullable)
        } else {
            self.is_every_type_of_kind(value_type, nullable)
        };
        if remove_nullable {
            self.adjusted_type_with_facts(ty, facts::NE_UNDEFINED_OR_NULL)
        } else {
            ty
        }
    }

    /// `narrowTypeByDiscriminantProperty`
    fn narrow_by_discriminant_property(
        &mut self,
        file: FileId,
        ty: TypeId,
        access: Access,
        op: BinOp,
        value: ExprId,
        sense: bool,
    ) -> TypeId {
        if matches!(op, BinOp::EqEqEq | BinOp::NotEqEq)
            && let Some((name, constituents)) = self.key_property(ty)
            && *name == access.name
        {
            let key = self.get_type_of_expression(file, value);
            let key = self.regular(key);
            // `getConstituentTypeForKeyType`
            if let Some(&candidate) = constituents.get(&key)
                && candidate != TypeId::UNKNOWN
            {
                if sense == matches!(op, BinOp::EqEqEq) {
                    return candidate;
                }
                let is_unit = self
                    .type_of_property(candidate, access.name)
                    .is_some_and(|p| self.is_unit(p));
                if !is_unit {
                    return ty;
                }
                if let Some(&left) = self.unions_without_member.get(&(ty, candidate)) {
                    return left;
                }
                let left = self.filter(ty, |_, m| m != candidate);
                self.unions_without_member.insert((ty, candidate), left);
                if let Some(at) = self.parts(ty).iter().position(|&m| m == candidate) {
                    let (from, name) = (ty, access.name);
                    let loss = unions::Loss {
                        from,
                        at,
                        name,
                        key,
                    };
                    self.unions_less_a_member.insert(left, loss);
                }
                return left;
            }
        }
        self.narrow_by_discriminant(ty, access, |c, t| {
            c.narrow_by_equality(file, t, op, value, sense)
        })
    }

    /// `getKeyPropertyName` and its map (`computeKeyPropertyNameAndMap`). Returns the discriminant
    /// property of the union `ty`'s members, and the member each of its values maps to (UNKNOWN for
    /// a value shared by several members). Returns `None` unless `ty` has at least ten object
    /// types.
    pub(super) fn key_property(
        &mut self,
        ty: TypeId,
    ) -> Option<&'p (Atom, FxHashMap<TypeId, TypeId>)> {
        if !self.is_union(ty) || self.parts(ty).len() < 10 {
            return None;
        }
        let key_property_table = &self.p.key_properties;
        if let Some(known) = key_property_table.get_ref(&self.task, &ty) {
            return known.as_ref();
        }
        let (found, stored) = self.run_memoizable(|c| c.compute_key_property_name_and_map(ty));
        // An incomplete result isn't used. The caller compares with every member of the union
        // instead.
        key_property_table
            .insert_ref(&self.task, ty, found, stored?)
            .1
            .as_ref()
    }

    /// `computeKeyPropertyNameAndMap`
    fn compute_key_property_name_and_map(
        &mut self,
        ty: TypeId,
    ) -> Option<(Atom, FxHashMap<TypeId, TypeId>)> {
        let parts = self.parts(ty);
        let counted = (parts.iter()).filter(|&&m| self.is_object_or_instantiable_non_primitive(m));
        if parts.len() < 10 || counted.count() < 10 {
            return None;
        }
        let name = self.get_key_property_candidate_name(parts)?;
        if let Some(loss) = self.unions_less_a_member.get(&ty).copied()
            && loss.name == name
            && let Some(Some((its_name, so_far))) =
                (self.p.key_properties.get_ref(&self.task, &loss.from)).map(|known| known.as_ref())
            && *its_name == name
            && self.parts(loss.from).len() == parts.len() + 1
            && so_far.get(&loss.key) == self.parts(loss.from).get(loss.at)
            && so_far.values().all(|&member| member != TypeId::UNKNOWN)
        {
            let mut constituents = so_far.clone();
            constituents.remove(&loss.key);
            let count = (parts.iter())
                .filter(|&&m| {
                    self.is_object_or_instantiable_non_primitive(m) || self.is_intersection(m)
                })
                .count();
            return (count >= 10 && count * 2 >= parts.len()).then_some((name, constituents));
        }
        // `mapTypesByKeyProperty`
        let mut constituents = FxHashMap::with_capacity_and_hasher(parts.len(), Default::default());
        let mut count = 0;
        for &m in parts {
            if !(self.is_object_or_instantiable_non_primitive(m) || self.is_intersection(m)) {
                continue;
            }
            let discriminant = self.type_of_property(m, name)?;
            // `isLiteralType`
            if !self.is_every_type_unit(discriminant) {
                return None;
            }
            let mut is_duplicate = false;
            for &d in self.parts(discriminant) {
                let key = self.regular(d);
                match constituents.get(&key).copied() {
                    None => {
                        constituents.insert(key, m);
                    }
                    Some(TypeId::UNKNOWN) => {}
                    Some(_) => {
                        constituents.insert(key, TypeId::UNKNOWN);
                        is_duplicate = true;
                    }
                }
            }
            if !is_duplicate {
                count += 1;
            }
        }
        (count >= 10 && count * 2 >= parts.len()).then_some((name, constituents))
    }

    /// `isObjectOrInstantiableNonPrimitive`
    fn is_object_or_instantiable_non_primitive(&self, ty: TypeId) -> bool {
        self.is_object_type(ty) || self.flags(ty) & tf::INSTANTIABLE_NON_PRIMITIVE != 0
    }

    /// `getKeyPropertyCandidateName`: the first property whose type is a unit type. It resolves the
    /// type of every property before that one.
    fn get_key_property_candidate_name(&mut self, types: &[TypeId]) -> Option<Atom> {
        for &t in types {
            if !self.is_object_or_instantiable_non_primitive(t) {
                continue;
            }
            let apparent = self.apparent_type(t);
            let Some(members) = self.members(apparent) else {
                continue;
            };
            for prop in &members.shape().props {
                let member_type = self.type_of_prop(prop, members.mapper);
                if self.is_unit(member_type) {
                    return Some(prop.name);
                }
            }
        }
        None
    }

    /// `isMatchingConstructorReference`. TypeScript 7.0 resolves the key of `a[k]` before it compares `a` with the
    /// reference. Resolving a constant key's name resolves a type, so in a loop it reports a cycle (7022) through
    /// a key of an unrelated object, which TypeScript 6 accepts. Here the object comes first.
    fn is_matching_constructor_reference(&mut self, reference: &Reference, e: ExprId) -> bool {
        let hir = self.hir(reference.file);
        let (obj, name) = match hir.checked_kind(e) {
            ExprKind::Dot { obj, name, .. } => (obj, name),
            // `IsStringLiteralLike`
            ExprKind::Index { obj, index, .. } if !is_parenthesized(hir, index) => {
                match hir[index].kind {
                    ExprKind::String(name) => (obj, name),
                    ExprKind::Template { exprs } if exprs.is_empty() => {
                        (obj, hir.id_at(hir.template_texts(exprs), 0))
                    }
                    _ => return false,
                }
            }
            _ => return false,
        };
        name == known::constructor && self.matches(reference, obj)
    }

    /// `narrowTypeByConstructor`
    fn narrow_by_constructor(
        &mut self,
        file: FileId,
        ty: TypeId,
        op: BinOp,
        identifier: ExprId,
        sense: bool,
    ) -> TypeId {
        // Not being equal to the constructor narrows nothing.
        if ty == TypeId::UNRESOLVED || sense != matches!(op, BinOp::EqEq | BinOp::EqEqEq) {
            return ty;
        }
        let constructor = self.get_type_of_expression(file, identifier);
        // `isFunctionType`, `isConstructorType`
        let is_function = self.is_object_type(constructor)
            && !self.signatures(constructor, SignatureKind::Call).is_empty();
        if !is_function
            && self
                .signatures(constructor, SignatureKind::Construct)
                .is_empty()
        {
            return ty;
        }
        let Some(candidate) = self.type_of_property(constructor, known::prototype) else {
            return ty;
        };
        let (object, function) = (
            self.global_ref(known::Object, &[]),
            self.global_ref(known::Function, &[]),
        );
        if self.is_any(candidate) || candidate == object || candidate == function {
            return ty;
        }
        if self.has_any_flag(ty) {
            return candidate;
        }
        self.filter(ty, |c, m| c.is_constructed_by(m, candidate))
    }

    /// `isConstructedBy`: classes are compared nominally, not structurally.
    fn is_constructed_by(&mut self, source: TypeId, target: TypeId) -> bool {
        if self.is_declared_class_type(source) || self.is_declared_class_type(target) {
            return self.symbol_of_type(source) == self.symbol_of_type(target);
        }
        self.is_subtype(source, target)
    }

    /// `ObjectFlagsClass`: a class's declared type. An instantiation with other type arguments
    /// doesn't count, because `C<any>` is a reference to it.
    fn is_declared_class_type(&mut self, ty: TypeId) -> bool {
        let TypeData::Ref { target, .. } = *self.data(ty) else {
            return false;
        };
        self.files().flags(target).contains(SymFlags::CLASS) && self.declared_type(target) == ty
    }

    /// `narrowTypeByEquality`
    fn narrow_by_equality(
        &mut self,
        file: FileId,
        ty: TypeId,
        op: BinOp,
        value: ExprId,
        sense: bool,
    ) -> TypeId {
        if self.is_any(ty) {
            return ty;
        }
        let sense = if matches!(op, BinOp::NotEq | BinOp::NotEqEq) {
            !sense
        } else {
            sense
        };
        let loose = matches!(op, BinOp::EqEq | BinOp::NotEq);
        let operand_type = self.get_type_of_expression(file, value);
        let value_ty = self.regular(operand_type);
        if value_ty == TypeId::UNRESOLVED {
            return ty;
        }
        let key = (ty, operand_type, loose, sense);
        if let Some(&known) = self.flow_memo.equal_types.get(&key) {
            return known;
        }
        let (narrowed, stored) = self
            .run_memoizable(|c| c.narrow_by_equal_type(ty, operand_type, value_ty, loose, sense));
        if stored.is_some() && !self.is_stack_low() {
            self.flow_memo.equal_types.insert(key, narrowed);
        }
        narrowed
    }

    /// Narrows `ty` given whether it's equal (`sense`) to a value of type `operand_type`.
    /// `value_ty` is the same type as an annotation would denote it. `loose` means `==` semantics.
    fn narrow_by_equal_type(
        &mut self,
        ty: TypeId,
        operand_type: TypeId,
        value_ty: TypeId,
        loose: bool,
        sense: bool,
    ) -> TypeId {
        if value_ty.is_null() || value_ty.is_undefined() {
            if !self.p.files.options.strict_null_checks {
                return ty;
            }
            let include = match (loose, value_ty.is_null(), sense) {
                (true, _, true) => facts::EQ_UNDEFINED_OR_NULL,
                (true, _, false) => facts::NE_UNDEFINED_OR_NULL,
                (false, true, true) => facts::EQ_NULL,
                (false, true, false) => facts::NE_NULL,
                (false, false, true) => facts::EQ_UNDEFINED,
                (false, false, false) => facts::NE_UNDEFINED,
            };
            return self.adjusted_type_with_facts(ty, include);
        }
        if sense {
            // `unknown` and `{}` narrow to the type they compared equal to.
            if !loose
                && (ty == TypeId::UNKNOWN
                    || self
                        .parts(ty)
                        .iter()
                        .any(|&m| self.is_empty_anonymous_object_type(m)))
            {
                if self.has_primitive_flag(value_ty)
                    || value_ty == TypeId::OBJECT
                    || self.is_empty_anonymous_object_type(value_ty)
                {
                    return operand_type;
                }
                if self.is_object_type(value_ty) {
                    return TypeId::OBJECT;
                }
            }
            // `unionContainsType` without `matchSymbol`. A `number` narrowed to `1` this way doesn't
            // widen to `number` again.
            if !loose
                && self.has_primitive_flag(value_ty)
                && self.flags(value_ty) & tf::UNIQUE_ES_SYMBOL == 0
                && self.is_uniform_union_type(ty)
                && self.union_contains_type(ty, value_ty)
            {
                return value_ty;
            }
            // `isCoercibleUnderDoubleEquals`
            let coerces = loose
                && (matches!(value_ty, TypeId::NUMBER | TypeId::STRING)
                    || self.is_boolean(value_ty));
            let filtered = self.filter(ty, |c, m| {
                c.are_comparable(m, value_ty)
                    || coerces
                        && (m == TypeId::NUMBER || m == TypeId::STRING || c.is_boolean_like(m))
            });
            // Keeps the freshness of the source literal: a `string` narrowed to `"a"` widens to
            // `string` again where it is stored.
            return self.replace_primitives_with_literals(filtered, operand_type);
        }
        if self.is_unit(value_ty) {
            let is_plain = Self::is_literal_outside_enum(self.flags(value_ty));
            // FOR SPEED: a union of such literals alone, none of them fresh, holds the value itself or nothing that is equal to it. The type of `x.kind`
            // behind n tests of it no longer holds what they compared it with, and every reference passes all of them.
            let literals = tf::STRING_LITERAL | tf::NUMBER_LITERAL | tf::BIGINT_LITERAL;
            if is_plain
                && let TypeData::Union(members) = self.data(ty)
                && self.types().member_flags(ty) & !literals == 0
                && !self.types().has_fresh_literal(ty)
                && !self.contains_type(members, value_ty)
            {
                return ty;
            }
            return self.filter(ty, |c, m| {
                if is_plain && Self::is_literal_outside_enum(c.flags(m)) {
                    return c.with_freshness(m, false) != value_ty;
                }
                !(c.is_unit_like(m) && c.are_comparable(m, value_ty))
            });
        }
        ty
    }

    /// `isUniformUnionType`: a union of primitive types in which no two literal types are
    /// comparable.
    fn is_uniform_union_type(&self, ty: TypeId) -> bool {
        if !self.is_primitive_union(ty) {
            return false;
        }
        let (mut enum_symbol, mut has_string_or_number_literal) = (None, false);
        for &t in self.parts(ty) {
            match *self.data(t) {
                TypeData::EnumLit { member: symbol, .. } | TypeData::Enum { symbol, .. } => {
                    let parent = self.files().parent_of_symbol(symbol);
                    if has_string_or_number_literal
                        || enum_symbol.is_some_and(|it| Some(it) != parent)
                    {
                        return false;
                    }
                    enum_symbol = enum_symbol.or(parent);
                }
                // `CompareTypes` puts them before the enum members.
                TypeData::StringLit { .. } | TypeData::NumberLit { .. } => {
                    has_string_or_number_literal = true;
                }
                _ => {}
            }
        }
        true
    }

    /// FOR SPEED: true for a string, number or bigint literal type that isn't an enum member. No
    /// rule of `isSimpleTypeRelatedTo` relates two of them, so they're comparable only if their
    /// regular types are the same. `x.kind !== "a"` tests every member of the type of `x.kind`.
    #[inline]
    fn is_literal_outside_enum(flags: u32) -> bool {
        flags & (tf::STRING_LITERAL | tf::NUMBER_LITERAL | tf::BIGINT_LITERAL) != 0
            && flags & tf::ENUM_LITERAL == 0
    }

    /// `isUnitLikeType`: a tagged literal type also qualifies.
    fn is_unit_like(&mut self, ty: TypeId) -> bool {
        let ty = self.base_constraint_of(ty).unwrap_or(ty);
        match self.data(ty) {
            TypeData::Intersection(parts) => parts.iter().any(|&p| self.is_unit(p)),
            _ => self.is_unit(ty),
        }
    }

    /// `extractUnitType`
    fn extract_unit(&self, ty: TypeId) -> TypeId {
        match self.data(ty) {
            TypeData::Intersection(parts) => parts
                .iter()
                .copied()
                .find(|&p| self.is_unit(p))
                .unwrap_or(ty),
            _ => ty,
        }
    }

    /// `replacePrimitivesWithLiterals`: `string` that compared equal to `"a"` becomes `"a"`.
    fn replace_primitives_with_literals(&mut self, ty: TypeId, literals: TypeId) -> TypeId {
        let pattern = tf::TEMPLATE_LITERAL | tf::STRING_MAPPING;
        let primitives = tf::STRING | tf::NUMBER | tf::BIGINT | tf::TEMPLATE_LITERAL;
        let replacements = tf::STRING_LITERAL | tf::NUMBER_LITERAL | tf::BIGINT_LITERAL | pattern;
        if !self.maybe_type_of_kind(ty, primitives)
            || !self.maybe_type_of_kind(literals, replacements)
        {
            return ty;
        }
        let has_wide_strings = self.maybe_type_of_kind(literals, tf::STRING | pattern);
        self.map_type(ty, |c, m| {
            if m == TypeId::STRING {
                c.filter(literals, |k, x| k.is_string_like(x))
            } else if !has_wide_strings && c.is_pattern_literal(m) {
                c.filter(literals, |k, x| k.is_string_like(x) && k.is_literal(x))
            } else if m == TypeId::NUMBER {
                c.filter(literals, |k, x| {
                    k.is_number_like(x) && !matches!(k.data(x), TypeData::Enum { .. })
                })
            } else if m == TypeId::BIGINT {
                c.filter(literals, |k, x| k.is_bigint_like(x))
            } else {
                m
            }
        })
    }

    fn narrow_by_typeof(
        &mut self,
        reference: &Reference,
        ty: TypeId,
        operand: ExprId,
        op: BinOp,
        name: Atom,
        sense: bool,
    ) -> TypeId {
        let sense = if matches!(op, BinOp::NotEq | BinOp::NotEqEq) {
            !sense
        } else {
            sense
        };
        let operand = self.reference_candidate(reference.file, operand);
        if !self.matches(reference, operand) {
            let mut ty = ty;
            if self.p.files.options.strict_null_checks
                && self.optional_chain_contains(reference, operand)
                && sense == (name != known::undefined)
            {
                ty = self.non_nullable(ty);
            }
            if let Some(prop) = self.discriminant_access(reference, operand, ty) {
                return self.narrow_by_discriminant(ty, prop, |c, t| {
                    c.narrow_type_by_typeof_name(t, name, sense)
                });
            }
            return ty;
        }
        self.narrow_type_by_typeof_name(ty, name, sense)
    }

    /// `narrowTypeByLiteralExpression`
    fn narrow_type_by_typeof_name(&mut self, ty: TypeId, name: Atom, sense: bool) -> TypeId {
        use facts::*;
        if ty == TypeId::UNRESOLVED {
            return ty;
        }
        if !sense {
            return self.adjusted_type_with_facts(ty, typeof_ne_facts(name));
        }
        // `narrowTypeByTypeName`
        match name {
            known::string => self.narrow_type_by_type_facts(ty, TypeId::STRING, TYPEOF_EQ_STRING),
            known::number => self.narrow_type_by_type_facts(ty, TypeId::NUMBER, TYPEOF_EQ_NUMBER),
            known::bigint => self.narrow_type_by_type_facts(ty, TypeId::BIGINT, TYPEOF_EQ_BIGINT),
            known::boolean => {
                self.narrow_type_by_type_facts(ty, TypeId::BOOLEAN, TYPEOF_EQ_BOOLEAN)
            }
            known::symbol => self.narrow_type_by_type_facts(ty, TypeId::SYMBOL, TYPEOF_EQ_SYMBOL),
            known::undefined => self.narrow_type_by_type_facts(ty, TypeId::UNDEFINED, EQ_UNDEFINED),
            known::object => {
                if self.has_any_flag(ty) {
                    return ty;
                }
                let object = self.narrow_type_by_type_facts(ty, TypeId::OBJECT, TYPEOF_EQ_OBJECT);
                let null = self.narrow_type_by_type_facts(ty, TypeId::NULL, EQ_NULL);
                self.union(&[object, null])
            }
            known::function => {
                if self.has_any_flag(ty) {
                    return ty;
                }
                let function = self.global_ref(known::Function, &[]);
                self.narrow_type_by_type_facts(ty, function, TYPEOF_EQ_FUNCTION)
            }
            _ => self.narrow_type_by_type_facts(ty, TypeId::OBJECT, TYPEOF_EQ_HOST_OBJECT),
        }
    }

    /// `getEffectsSignature` for `e`, which is `left instanceof right`. `right_type` is `right`'s
    /// type, which only the first evaluation reads.
    pub(super) fn effects_signature_of_instanceof(
        &mut self,
        file: FileId,
        e: ExprId,
        right_type: TypeId,
    ) -> Option<SigId> {
        if let Some(known) = self.p.effects_signatures.get(&self.task, &(file, e)) {
            return known;
        }
        let begun = self.begin_effects_signature();
        let mut required_resolution = false;
        let sig = match self.symbol_has_instance_method_of_object_type(right_type) {
            Some(method) => {
                self.effects_signature_of_function_type(file, e, method, &mut required_resolution)
            }
            None => None,
        };
        self.assign_effects_signature(file, e, sig, begun, required_resolution);
        sig
    }

    fn narrow_by_instanceof(
        &mut self,
        reference: &Reference,
        ty: TypeId,
        e: ExprId,
        left: ExprId,
        right: ExprId,
        sense: bool,
    ) -> TypeId {
        let file = reference.file;
        let left = self.reference_candidate(file, left);
        if !self.matches(reference, left) {
            if sense
                && self.p.files.options.strict_null_checks
                && self.optional_chain_contains(reference, left)
            {
                return self.non_nullable(ty);
            }
            return ty;
        }
        let constructor = self.get_type_of_expression(file, right);
        // Nothing says what an undeclared class makes.
        if sense && constructor == TypeId::ANY && self.lacks_bun_types() {
            return TypeId::ANY;
        }
        let object = self.global_ref(known::Object, &[]);
        if !self.is_type_derived_from(constructor, object) {
            return ty;
        }
        // A `[Symbol.hasInstance]` that is a type guard takes precedence.
        if let Some(sig) = self.effects_signature_of_instanceof(file, e, constructor)
            && let Some(Predicate {
                param: Some(0),
                ty: Some(guarded),
                asserts: false,
                ..
            }) = self.sig_predicate(sig)
        {
            return self.narrowed_to(ty, guarded, sense, CheckDerived::Yes);
        }
        let function = self.global_ref(known::Function, &[]);
        if !self.is_type_derived_from(constructor, function) {
            return ty;
        }
        let instance = self.map_type(constructor, |c, m| c.instance_type(file, m));
        // `any` isn't narrowed to `Object` or `Function`. The false branch narrows only if the
        // instance type is a non-empty object type.
        if self.is_any(ty) && (instance == object || instance == function)
            || !sense
                && !(self.is_object_type(instance)
                    && !self.is_empty_anonymous_object_type(instance))
        {
            return ty;
        }
        self.narrowed_to(ty, instance, sense, CheckDerived::Yes)
    }

    /// `getInstanceType`
    fn instance_type(&mut self, file: FileId, constructor: TypeId) -> TypeId {
        if let Some(instance) = self.instance_type_of_constructor_function(file, constructor) {
            return instance;
        }
        if let Some(prototype) = self.type_of_property_of_type(constructor, known::prototype)
            && !self.is_any(prototype)
        {
            return prototype;
        }
        let returns: Vec<TypeId> = self
            .signatures(constructor, SignatureKind::Construct)
            .into_iter()
            .map(|s| {
                let s = self.erased_sig(s);
                self.sig_return(s)
            })
            .collect();
        // Nothing is known about the type it constructs.
        if returns.is_empty() {
            TypeId::EMPTY_OBJECT
        } else {
            self.union(&returns)
        }
    }

    /// `isTypeDerivedFrom`: uses the declared `extends` relations, not the structure.
    pub(super) fn is_type_derived_from(&mut self, source: TypeId, target: TypeId) -> bool {
        if let TypeData::Union(parts) = self.data(source) {
            return parts.iter().all(|&s| self.is_type_derived_from(s, target));
        }
        if let TypeData::Union(parts) = self.data(target) {
            return parts.iter().any(|&t| self.is_type_derived_from(source, t));
        }
        if let TypeData::Intersection(parts) = self.data(source) {
            return parts.iter().any(|&s| self.is_type_derived_from(s, target));
        }
        if self.is_instantiable_non_primitive(source) {
            let constraint = self.base_constraint(source);
            return constraint != source && self.is_type_derived_from(constraint, target);
        }
        let is_object = self.is_object_type(source) || source == TypeId::OBJECT;
        if self.is_empty_anonymous_object_type(target) {
            return is_object;
        }
        if self.is_reference_to_global(target, known::Object, 0) {
            return is_object && !self.is_empty_anonymous_object_type(source);
        }
        if self.is_reference_to_global(target, known::Function, 0) {
            return self.is_object_type(source) && self.is_function_object_type(source);
        }
        let base = match *self.data(target) {
            TypeData::Ref { target: base, .. } => base,
            TypeData::Tuple { .. } => return self.has_tuple_base(source, target),
            TypeData::Synth(ref shape) if shape.constructed_by().0.is_some() => {
                return source == target;
            }
            _ => return false,
        };
        if self.has_base(source, base) {
            return true;
        }
        if self.is_reference_to_global(target, known::Array, 1) {
            let readonly = self.readonly_array_of(TypeId::ANY);
            return self.is_type_derived_from(source, readonly);
        }
        false
    }

    /// `hasBaseType(ty, getTargetType(tuple))`. The tuple types with the same element flags, labels
    /// and `readonly` share a target (`getTupleTargetType`). The base type of a tuple target is an
    /// array type, which has no tuple type as a base type.
    fn has_tuple_base(&mut self, ty: TypeId, tuple: TypeId) -> bool {
        match (self.data(ty), self.data(tuple)) {
            (TypeData::Ref { target, .. }, _) => self
                .base_types(*target)
                .iter()
                .any(|&base| self.has_tuple_base(base, tuple)),
            (
                TypeData::Tuple {
                    flags, readonly, ..
                },
                TypeData::Tuple {
                    flags: check_flags,
                    readonly: check_readonly,
                    ..
                },
            ) => flags[..] == check_flags[..] && readonly == check_readonly,
            (TypeData::Intersection(parts), _) => {
                parts.iter().any(|&part| self.has_tuple_base(part, tuple))
            }
            _ => false,
        }
    }

    /// `getNarrowedType`. Narrows `ty`, knowing that the value is (or isn't) a `candidate`.
    pub(super) fn narrowed_to(
        &mut self,
        ty: TypeId,
        candidate: TypeId,
        sense: bool,
        check_derived: CheckDerived,
    ) -> TypeId {
        if !self.is_union(ty) {
            return self.narrowed_plain_type_to(ty, candidate, sense, check_derived);
        }
        let key = (ty, candidate, sense, check_derived == CheckDerived::Yes);
        if let Some(&known) = self.flow_memo.narrowed_types.get(&key) {
            return known;
        }
        let (narrowed, stored) =
            self.run_memoizable(|c| c.narrowed_to_uncached(ty, candidate, sense, check_derived));
        if stored.is_some() {
            self.flow_memo.narrowed_types.insert(key, narrowed);
        }
        narrowed
    }

    fn narrowed_plain_type_to(
        &mut self,
        ty: TypeId,
        candidate: TypeId,
        sense: bool,
        check_derived: CheckDerived,
    ) -> TypeId {
        if ty == candidate
            || ty == TypeId::UNKNOWN
            || ty == TypeId::UNRESOLVED
            || self.is_any(ty)
            || !self.can_cache_type_facts()
        {
            return self.narrowed_to_uncached(ty, candidate, sense, check_derived);
        }
        let key = (ty, candidate, sense, check_derived == CheckDerived::Yes);
        if let Some(&known) = self.flow_memo.narrowed_types.get(&key) {
            return known;
        }
        let counter_snapshot = |c: &Self| (c.counter_snapshot(), c.times_cut_short.get(), c.taints);
        let before = counter_snapshot(self);
        let (narrowed, stored) =
            self.run_memoizable(|c| c.narrowed_to_uncached(ty, candidate, sense, check_derived));
        self.scopes_begun -= 1;
        if stored.is_some() && counter_snapshot(self) == before {
            self.flow_memo.narrowed_types.insert(key, narrowed);
        }
        narrowed
    }

    /// `getNarrowedTypeWorker`
    fn narrowed_to_uncached(
        &mut self,
        ty: TypeId,
        candidate: TypeId,
        sense: bool,
        check_derived: CheckDerived,
    ) -> TypeId {
        if ty == TypeId::UNRESOLVED {
            return ty;
        }
        let check_derived = check_derived == CheckDerived::Yes;
        if !sense {
            if ty == candidate {
                return TypeId::NEVER;
            }
            if check_derived {
                return self.filter(ty, |c, m| !c.is_type_derived_from(m, candidate));
            }
            let ty = if ty == TypeId::UNKNOWN {
                self.unknown_union_type()
            } else {
                ty
            };
            let true_branch_type = self.narrowed_to(ty, candidate, true, CheckDerived::No);
            let rest = self.filter(ty, |c, m| {
                !(m == true_branch_type || c.parts(true_branch_type).contains(&m))
            });
            return self.recombine_unknown_type(rest);
        }
        if self.is_any(ty) || ty == TypeId::UNKNOWN || ty == candidate {
            return candidate;
        }
        let maybe_instantiable = self.maybe_type_of_kind(ty, tf::INSTANTIABLE);
        let narrowed = self.map_type(candidate, |c, n| {
            // A union with a key property is reduced to the constituent that has the key of `n`.
            let union = ty;
            let matching = c
                .matching_union_constituent_for_type(union, n)
                .unwrap_or(ty);
            // Of two related types, pick the more specific one. If each is related to the other,
            // pick the candidate for a type guard and the original type for `instanceof`, since a
            // prototype carries no type arguments.
            let directly_related = c.map_type(matching, |c, t| {
                if check_derived {
                    if c.is_type_derived_from(t, n) {
                        t
                    } else if c.is_type_derived_from(n, t) {
                        n
                    } else {
                        TypeId::NEVER
                    }
                } else if c.are_different_literals(t, n) {
                    TypeId::NEVER
                } else if c.is_strict_subtype(t, n) {
                    t
                } else if c.is_strict_subtype(n, t) {
                    n
                } else if c.is_subtype(t, n) {
                    t
                } else if c.is_subtype(n, t) {
                    n
                } else {
                    TypeId::NEVER
                }
            });
            if !directly_related.is_never() || !maybe_instantiable {
                return directly_related;
            }
            // Otherwise, the generic members that may turn out to be a candidate once instantiated.
            // A member without a constraint has the constraint `unknown`, which every type is a
            // subtype of and no type is derived from.
            c.map_type(ty, |c, t| {
                if c.maybe_type_of_kind(t, tf::INSTANTIABLE) {
                    let constraint = c.base_constraint_of(t).unwrap_or(TypeId::UNKNOWN);
                    let related = if check_derived {
                        c.is_type_derived_from(n, constraint)
                    } else {
                        c.is_subtype(n, constraint)
                    };
                    if related {
                        return c.intersection(&[t, n]);
                    }
                }
                TypeId::NEVER
            })
        });
        if !narrowed.is_never() {
            narrowed
        } else if self.is_subtype(candidate, ty) {
            candidate
        } else if self.is_assignable(ty, candidate) {
            ty
        } else if self.is_assignable(candidate, ty) {
            candidate
        } else {
            self.intersection(&[ty, candidate])
        }
    }

    /// `narrowTypeByBinaryExpression` for `left in right`.
    fn narrow_by_in(
        &mut self,
        reference: &Reference,
        ty: TypeId,
        left: ExprId,
        right: ExprId,
        sense: bool,
    ) -> TypeId {
        let file = reference.file;
        let hir = self.hir(file);
        let right = self.reference_candidate(file, right);
        // `narrowTypeByPrivateIdentifierInInExpression`: `#x in v` tests whether `v` is an instance
        // of the class that declares `#x`.
        if let ExprKind::PrivateIdentifier(name) = hir[left].kind
            && !is_parenthesized(hir, left)
        {
            let Some(&class) = self.bound(file).private_class.get(&left) else {
                return ty;
            };
            if !self.matches(reference, right) {
                return ty;
            }
            // `lookupSymbolForPrivateIdentifierDeclaration`: searches the instance members of the
            // class before its statics.
            let is_static = !hir[class].members.iter().any(|m| {
                hir[m].key == PropKey::Private(name) && !hir[m].flags.contains(Flags::STATIC)
            });
            let sym = self.class_sym(file, class);
            let target = if is_static {
                self.type_of_symbol(sym)
            } else {
                self.declared_type(sym)
            };
            return self.narrowed_to(ty, target, sense, CheckDerived::Yes);
        }
        // `"a" in x` narrows `x.a` by presence if its type includes the missing type
        // (`containsMissingType`).
        if reference.accesses != 0
            && self.contains_missing_type(ty)
            && self.matches_prefix(
                reference,
                reference.path.len() - 1,
                right,
                RelationSide::Target,
            )
        {
            let key = self.get_type_of_expression(file, left);
            if let Some(key) = self.property_name_of_type(key)
                && self.name_of_step(reference, reference.path.len() - 1) == Some(key)
            {
                return self.type_with_facts(
                    ty,
                    if sense {
                        facts::NE_UNDEFINED
                    } else {
                        facts::EQ_UNDEFINED
                    },
                );
            }
        }
        if !self.matches(reference, right) {
            return ty;
        }
        let key = self.get_type_of_expression(file, left);
        let Some(name) = self.property_name_of_type(key) else {
            return ty;
        };
        if self.is_any(ty) {
            // `any` declares no properties, so the result is the intersection with
            // `Record<K, unknown>` below, which is `errorType` for an error type and `anyType` for
            // `autoType`.
            let is_intersected = sense
                && self
                    .get_global_type_alias_symbol(known::Record, 2, true)
                    .is_some();
            return if is_intersected && self.is_error_type(ty) {
                TypeId::ERROR
            } else if is_intersected && ty == TypeId::AUTO {
                TypeId::ANY
            } else {
                ty
            };
        }
        if (self.parts(ty).iter()).any(|&m| self.is_type_presence_possible(m, name, true)) {
            return self.filter(ty, |c, m| c.is_type_presence_possible(m, name, sense));
        }
        // No member declares the property. In the true branch, all we know is that it's present.
        if sense && let Some(record) = self.get_global_type_alias_symbol(known::Record, 2, true) {
            let key = self.regular(key);
            let record = self.type_reference(record, &[key, TypeId::UNKNOWN]);
            return self.intersection(&[ty, record]);
        }
        ty
    }

    /// `isTypePresencePossible`
    fn is_type_presence_possible(&mut self, ty: TypeId, name: Atom, assume_true: bool) -> bool {
        if let Some((prop, _)) = self.get_property_of_type(ty, name) {
            let partial = PropFlags::READ_PARTIAL | PropFlags::WRITE_PARTIAL;
            return prop.flags.intersects(PropFlags::OPTIONAL | partial) || assume_true;
        }
        // `getApplicableIndexInfoForName`
        let is_indexed = match self.members_for_index_infos(ty) {
            Some(members) => self
                .applicable_index_info_for_name(&members, name)
                .is_some(),
            None => false,
        };
        is_indexed || !assume_true
    }

    /// `narrowTypeByCallExpression`
    fn narrow_by_call(
        &mut self,
        reference: &Reference,
        ty: TypeId,
        call: ExprId,
        sense: bool,
    ) -> TypeId {
        if let Some(narrowed) = self.narrow_by_type_guard(reference, ty, call, sense) {
            return narrowed;
        }
        // `x.hasOwnProperty("a")` narrows `x.a` like `"a" in x`.
        let file = reference.file;
        let hir = self.hir(file);
        if reference.accesses != 0
            && self.contains_missing_type(ty)
            && let ExprKind::Call(c) = hir[call].kind
            && let ExprKind::Dot { obj, name, .. } = hir.checked_kind(hir[c].callee)
            && !is_parenthesized(hir, hir[c].callee)
        {
            let obj = self.reference_candidate(file, obj);
            if self.matches_prefix(
                reference,
                reference.path.len() - 1,
                obj,
                RelationSide::Target,
            ) && self.atoms().bytes(name) == b"hasOwnProperty"
                && hir[c].args.len() == 1
                && let Some(last) = self.name_of_step(reference, reference.path.len() - 1)
                && let ExprKind::String(text) = hir[hir.id_at(hir[c].args, 0)].kind
                && !is_parenthesized(hir, hir.id_at(hir[c].args, 0))
                && text == last
            {
                return self.type_with_facts(
                    ty,
                    if sense {
                        facts::NE_UNDEFINED
                    } else {
                        facts::EQ_UNDEFINED
                    },
                );
            }
        }
        ty
    }

    /// Narrows the reference by `call` if the callee is a type guard that applies to it. Returns
    /// `None` otherwise.
    fn narrow_by_type_guard(
        &mut self,
        reference: &Reference,
        ty: TypeId,
        call: ExprId,
        sense: bool,
    ) -> Option<TypeId> {
        let file = reference.file;
        let hir = self.hir(file);
        let ExprKind::Call(c) = hir[call].kind else {
            return None;
        };
        let data = &hir[c];
        // `x?.isFoo(y)` may be falsy because `x` is nullish.
        if !self.has_matching_argument(reference, c) || !sense && data.chain != Chain::No {
            return None;
        }
        let sig = match hir.checked_kind(data.callee) {
            // `checkPropertyAccessExpression` of a member of the reference being narrowed: the type
            // of the object is already available here, and querying it would re-enter. If it's the
            // type being inferred, that's an error (7022). And the type of `x = y` is that of `y`,
            // even if `x` stays `any`.
            ExprKind::Dot {
                obj, name, chain, ..
            } if !reference.infers_property
                && self.matches(reference, obj)
                && !(self.is_any(ty) && is_assignment(hir, obj)) =>
            {
                // `links.effectsSignature`: only the first evaluation takes the type of this walk.
                let known = self.p.effects_signatures.get(&self.task, &(file, call));
                match known {
                    Some(known) => known?,
                    None => {
                        let begun = self.begin_effects_signature();
                        let mut required_resolution = false;
                        let receiver = self.type_of_narrowed_receiver(reference, ty, obj, chain);
                        let receiver = self.non_nullable(receiver);
                        let declared = self.type_of_property(receiver, name);
                        let sig = match declared {
                            Some(declared) if !self.is_any(declared) => {
                                let prop = self
                                    .get_property_of_type(receiver, name)
                                    .map(|found| found.0);
                                let right = (file, hir.name_pos(data.callee), hir[data.callee].end);
                                let target = self.target_kind(file, data.callee);
                                let mut callee = self.get_flow_type_of_access_expression(
                                    file,
                                    data.callee,
                                    prop,
                                    declared,
                                    right,
                                    target,
                                );
                                // `getOptionalExpressionType`
                                if data.chain == Chain::Start {
                                    callee = self.non_nullable(callee);
                                }
                                let callee = self.check_non_null_type(file, data.callee, callee);
                                self.effects_signature_of_function_type(
                                    file,
                                    call,
                                    callee,
                                    &mut required_resolution,
                                )
                            }
                            _ => None,
                        };
                        self.assign_effects_signature(file, call, sig, begun, required_resolution);
                        sig?
                    }
                }
            }
            _ => self.effects_signature(file, call)?,
        };
        let predicate = self.sig_predicate(sig)?;
        if predicate.asserts {
            return None;
        }
        Some(self.apply_predicate(reference, ty, sig, predicate, c, sense))
    }

    /// `checkExpression(receiver)`, where `receiver` is the reference that's being narrowed and `ty` is the type narrowed so
    /// far. A variable without a type annotation is checked again: in a loop its type may not be known yet, which is an
    /// error, and so is `undefined`, even if the type turns out to be `any`.
    fn type_of_narrowed_receiver(
        &mut self,
        reference: &Reference,
        ty: TypeId,
        mut receiver: ExprId,
        chain: Chain,
    ) -> TypeId {
        let file = reference.file;
        let hir = self.hir(file);
        let mut is_checked = chain == Chain::No;
        while let ExprKind::NonNull(operand) = hir[receiver].kind {
            is_checked = false;
            receiver = operand;
        }
        let Root::Symbol(symbol) = reference.root else {
            return ty;
        };
        if !reference.path.is_empty() || !matches!(hir[receiver].kind, ExprKind::Ident(_)) {
            return ty;
        }
        let sym = self.files().sym(file, symbol);
        let declared = self.type_of_symbol(sym);
        if !self.is_automatic_type(declared) {
            return ty;
        }
        let narrowed = self.narrow_reference(file, receiver, sym, declared);
        match is_checked {
            true => self.check_non_null_type(file, receiver, narrowed),
            false => narrowed,
        }
    }

    /// `hasMatchingArgument`
    fn has_matching_argument(&mut self, reference: &Reference, c: CallId) -> bool {
        let hir = self.hir(reference.file);
        for argument in hir.ids(hir[c].args) {
            if self.is_or_contains_matching_reference(reference, argument)
                || !is_parenthesized(hir, argument)
                    && self.optional_chain_contains(reference, argument)
            {
                return true;
            }
        }
        let callee = hir[c].callee;
        matches!(hir.checked_kind(callee), ExprKind::Dot { obj, .. }
            if !is_parenthesized(hir, callee)
                && self.is_or_contains_matching_reference(reference, obj))
    }

    /// `getTypePredicateArgument`
    fn get_type_predicate_argument(
        &self,
        file: FileId,
        predicate: Predicate,
        c: CallId,
    ) -> Option<ExprId> {
        let hir = self.hir(file);
        match predicate.param {
            Some(i) => hir.ids(hir[c].args).nth(i),
            None => match hir[hir[c].callee].kind {
                ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => Some(obj),
                _ => None,
            },
        }
    }

    /// `sig` is the signature that has `predicate`.
    fn apply_predicate(
        &mut self,
        reference: &Reference,
        ty: TypeId,
        sig: SigId,
        predicate: Predicate,
        c: CallId,
        sense: bool,
    ) -> TypeId {
        let Some(subject) = self.get_type_predicate_argument(reference.file, predicate, c) else {
            return ty;
        };
        match predicate.ty {
            // TypeScript takes `value is any` to be true of every value: it leaves the type as it is where the answer is yes,
            // and `never` where it is no. This one tells that the value is an object of a class nobody declares, or nothing.
            Some(_) if self.is_predicate_of_undeclared_class(sig, predicate, reference.file, c) => {
                if !sense {
                    return ty;
                }
                if self.matches(reference, subject) {
                    return TypeId::ANY;
                }
                let is_taken_as_written = predicate.param.is_some()
                    && is_parenthesized(self.hir(reference.file), subject);
                if self.p.files.options.strict_null_checks
                    && !is_taken_as_written
                    && self.optional_chain_contains(reference, subject)
                {
                    return self.adjusted_type_with_facts(ty, facts::NE_UNDEFINED_OR_NULL);
                }
                ty
            }
            // `narrowTypeByTypePredicate`
            Some(target) => {
                // `any` isn't narrowed to exactly `Object` or `Function`.
                if self.is_any(ty)
                    && (self.is_reference_to_global(target, known::Object, 0)
                        || self.is_reference_to_global(target, known::Function, 0))
                {
                    return ty;
                }
                if self.matches(reference, subject) {
                    let narrowed = self.narrowed_to(ty, target, sense, CheckDerived::No);
                    if sense && narrowed == ty && self.holds_undeclared_class_where(target, ty) {
                        return target;
                    }
                    return narrowed;
                }
                // The receiver is taken without its parentheses, but an argument is taken as
                // written, and a parenthesized argument is neither an optional chain nor an access.
                if predicate.param.is_some() && is_parenthesized(self.hir(reference.file), subject)
                {
                    return ty;
                }
                // A short-circuited chain yields `undefined`. This one completed if its result is
                // of a type that excludes `undefined`, or isn't of a type that consists only of
                // `undefined` and `null`.
                let mut ty = ty;
                if self.p.files.options.strict_null_checks
                    && self.optional_chain_contains(reference, subject)
                    && if sense {
                        !self.has_type_facts(target, facts::EQ_UNDEFINED)
                    } else {
                        self.is_every_type_nullable(target)
                    }
                {
                    ty = self.adjusted_type_with_facts(ty, facts::NE_UNDEFINED_OR_NULL);
                }
                if let Some(name) = self.discriminant_access(reference, subject, ty) {
                    return self.narrow_by_discriminant(ty, name, |c, t| {
                        c.narrowed_to(t, target, sense, CheckDerived::No)
                    });
                }
                ty
            }
            // `getTypeAtFlowCall`: `asserts x`. `asserts this` narrows nothing.
            None if predicate.param.is_some() => self.narrow_by_asserted(reference, ty, subject),
            None => ty,
        }
    }

    /// `Options::declarations_of_last_resort` has `any` for a class of the run time, so `value is Buffer` says
    /// `value is any`, and is written so in that file. A program that writes `any` itself means what TypeScript makes of it.
    fn is_predicate_of_undeclared_class(
        &mut self,
        sig: SigId,
        predicate: Predicate,
        file_of_call: FileId,
        c: CallId,
    ) -> bool {
        if !self.lacks_bun_types() {
            return false;
        }
        let Some((file, func, _)) = self.sig_decl(sig) else {
            return false;
        };
        let hir = self.hir(file);
        let ret = hir[func].ret;
        let says_any = !predicate.asserts && predicate.ty == Some(TypeId::ANY);
        // `x => x instanceof Buffer`: only `check_if_expression_refines_any_parameter` finds `x is any`, for such a class.
        if ret.is_none() {
            return says_any;
        }
        let TypeNodeKind::Predicate { ty, .. } = hir[ret].kind else {
            return false;
        };
        if ty.is_none() {
            return false;
        }
        let is_keyword = matches!(hir[ty].kind, TypeNodeKind::Keyword(Keyword::Any));
        if is_keyword && !self.files().is_of_last_resort(file) {
            return false;
        }
        let written = self.type_from_node(file, ty);
        if self.is_any(written) {
            return true;
        }
        // `isA<Buffer>(x, Buffer)` of `isA<T>(x, kind: new () => T): x is T`. A call that writes `<any>` means what TypeScript makes of it.
        if predicate.asserts || !self.is_type_param(written) {
            return false;
        }
        let hir = self.hir(file_of_call);
        let type_arguments = hir.list_at(hir[c].type_args);
        if says_any {
            return !(hir.ids(type_arguments))
                .any(|node| matches!(hir[node].kind, TypeNodeKind::Keyword(Keyword::Any)));
        }
        // `isA(x, Buffer)`: nothing is inferred from `any`, so T is `unknown`.
        predicate.ty == Some(TypeId::UNKNOWN)
            && type_arguments.is_empty()
            && (hir.ids(hir[c].args))
                .any(|argument| self.get_type_of_expression(file_of_call, argument) == TypeId::ANY)
    }

    /// `holder is Holder & { held: Buffer }` says `Holder & { held: any }` where nobody declares the class, and `narrowed_to` keeps `Holder`:
    /// each is assignable to the other. The candidate has every member of `ty`, so taking it refuses nothing that `ty` allows.
    fn holds_undeclared_class_where(&mut self, candidate: TypeId, ty: TypeId) -> bool {
        if !self.lacks_bun_types() || candidate == ty || !self.is_assignable(candidate, ty) {
            return false;
        }
        self.properties_of_type(candidate).iter().any(|property| {
            let name = property.name;
            self.type_of_property_of_type(candidate, name) == Some(TypeId::ANY)
                && (self.type_of_property_of_type(ty, name)).is_some_and(|it| it != TypeId::ANY)
        })
    }

    /// `narrowTypeByAssertion`: `e` is the asserted expression. Code after `assert(false)` is
    /// unreachable.
    fn narrow_by_asserted(&mut self, reference: &Reference, ty: TypeId, e: ExprId) -> TypeId {
        if self.is_stack_low() {
            return ty;
        }
        match self.hir(reference.file)[e].kind {
            ExprKind::False => TypeId::UNREACHABLE_NEVER,
            ExprKind::Binary {
                op: BinOp::And,
                left,
                right,
            } => {
                let ty = self.narrow_by_asserted(reference, ty, left);
                self.narrow_by_asserted(reference, ty, right)
            }
            ExprKind::Binary {
                op: BinOp::Or,
                left,
                right,
            } => {
                let (a, b) = (
                    self.narrow_by_asserted(reference, ty, left),
                    self.narrow_by_asserted(reference, ty, right),
                );
                self.union(&[a, b])
            }
            _ => self.narrow(reference, ty, e, true),
        }
    }

    /// True if `call`, whose effects signature is `sig`, is like `assert(false)`: no code after it
    /// is reachable, and `narrowTypeByAssertion` gives every reference a `never` type.
    fn asserts_false_expression(&mut self, file: FileId, call: ExprId, sig: SigId) -> bool {
        let hir = self.hir(file);
        if let Some(Predicate {
            param: Some(i),
            ty: None,
            asserts: true,
            ..
        }) = self.sig_predicate(sig)
            && let ExprKind::Call(c) = hir[call].kind
            && let Some(asserted) = hir.ids(hir[c].args).nth(i)
        {
            return self.is_false_expression(file, asserted);
        }
        false
    }

    /// `isFalseExpression`
    fn is_false_expression(&self, file: FileId, e: ExprId) -> bool {
        if self.is_stack_low() {
            return false;
        }
        match self.hir(file)[e].kind {
            ExprKind::False => true,
            ExprKind::Binary {
                op: BinOp::And,
                left,
                right,
            } => self.is_false_expression(file, left) || self.is_false_expression(file, right),
            ExprKind::Binary {
                op: BinOp::Or,
                left,
                right,
            } => self.is_false_expression(file, left) && self.is_false_expression(file, right),
            _ => false,
        }
    }

    /// `everyType(ty, IsNullableType)`
    fn is_every_type_nullable(&mut self, ty: TypeId) -> bool {
        !ty.is_never()
            && self
                .parts(ty)
                .iter()
                .all(|&m| self.has_type_facts(m, facts::IS_UNDEFINED | facts::IS_NULL))
    }

    // ───────────────────────────── switch ─────────────────────────────

    /// `getTypeAtSwitchClause`
    fn narrow_by_switch(
        &mut self,
        reference: &Reference,
        ty: TypeId,
        stmt: StmtId,
        from: u32,
    ) -> TypeId {
        let file = reference.file;
        let hir = self.hir(file);
        let StmtKind::Switch {
            expr: subject,
            cases,
        } = hir[stmt].kind
        else {
            return ty;
        };
        let (from, to) = entered_clauses(hir, cases, from);
        if self.matches(reference, subject) {
            return self.narrow_by_switch_values(file, ty, stmt, from, to);
        }
        let strict = self.p.files.options.strict_null_checks;
        if let ExprKind::Unary {
            op: UnOp::Typeof,
            operand,
        } = hir[subject].kind
        {
            if self.matches(reference, operand) {
                return self.narrow_by_switch_typeof(file, ty, cases, from, to);
            }
            // `typeof x?.a` is `"undefined"` if the chain short-circuits. A parenthesized chain
            // isn't a chain.
            if strict
                && !is_parenthesized(hir, operand)
                && self.optional_chain_contains(reference, operand)
            {
                return self.narrow_by_switch_optional_chain_containment(file, ty, stmt, from, to, |c, t| {
                    let is_undefined = matches!(
                        *c.data(t),
                        TypeData::StringLit { value, .. } | TypeData::EnumLit { value: EnumValue::String(value), .. } if value == known::undefined
                    );
                    !t.is_never() && !is_undefined
                });
            }
            return ty;
        }
        if matches!(hir[subject].kind, ExprKind::True) {
            return self.narrow_by_switch_on_true(reference, ty, cases, from, to);
        }
        let mut ty = ty;
        if strict && self.optional_chain_contains(reference, subject) {
            ty = self.narrow_by_switch_optional_chain_containment(
                file,
                ty,
                stmt,
                from,
                to,
                |_, t| !t.is_undefined() && !t.is_never(),
            );
        }
        if let Some(access) = self.discriminant_access(reference, subject, ty) {
            return self
                .narrow_by_switch_on_discriminant_property(file, ty, access, stmt, from, to);
        }
        ty
    }

    /// `narrowTypeBySwitchOnTrue`: `switch (true) { case test: }`
    fn narrow_by_switch_on_true(
        &mut self,
        reference: &Reference,
        ty: TypeId,
        cases: Span<CaseId>,
        from: usize,
        to: usize,
    ) -> TypeId {
        let hir = self.hir(reference.file);
        // None of the preceding case tests matched.
        let mut result = ty;
        for i in 0..from {
            let test = hir[cases.at(i)].test;
            if test.is_some() {
                result = self.narrow(reference, result, test, false);
            }
        }
        // If `default` is among the clauses, none of the following tests matched either. The
        // clauses grouped with it narrow nothing: control can arrive by other paths.
        if from == to || (from..to).any(|i| hir[cases.at(i)].test.is_none()) {
            for i in to..cases.len() {
                let test = hir[cases.at(i)].test;
                if test.is_some() {
                    result = self.narrow(reference, result, test, false);
                }
            }
            return result;
        }
        let mut entered = Vec::with_capacity(to - from);
        for i in from..to {
            entered.push(self.narrow(reference, result, hir[cases.at(i)].test, true));
        }
        self.union(&entered)
    }

    /// `narrowTypeBySwitchOptionalChainContainment`: the optional chain in the `switch` expression
    /// completed if the type of every clause in `from..to` passes `check`. The type of `default` is
    /// `never`.
    fn narrow_by_switch_optional_chain_containment(
        &mut self,
        file: FileId,
        ty: TypeId,
        stmt: StmtId,
        from: usize,
        to: usize,
        check: impl Fn(&Self, TypeId) -> bool,
    ) -> TypeId {
        if from == to {
            return ty;
        }
        let switch_types = self.get_switch_clause_types(file, stmt);
        if !switch_types[from..to].iter().all(|&t| check(self, t)) {
            return ty;
        }
        self.type_with_facts(ty, facts::NE_UNDEFINED_OR_NULL)
    }

    /// `narrowTypeBySwitchOnDiscriminantProperty`
    fn narrow_by_switch_on_discriminant_property(
        &mut self,
        file: FileId,
        ty: TypeId,
        access: Access,
        stmt: StmtId,
        from: usize,
        to: usize,
    ) -> TypeId {
        if from < to
            && let Some((name, constituents)) = self.key_property(ty)
            && *name == access.name
        {
            let switch_types = self.get_switch_clause_types(file, stmt);
            let mut candidates = Vec::with_capacity(to - from);
            // `default` maps to no member, and neither does a value shared by several members, so
            // fall back to the general path.
            for key in &switch_types[from..to] {
                match constituents.get(key) {
                    Some(&candidate) if candidate != TypeId::UNKNOWN => candidates.push(candidate),
                    _ => break,
                }
            }
            if candidates.len() == to - from {
                return self.union(&candidates);
            }
        }
        self.narrow_by_discriminant(ty, access, |c, t| {
            c.narrow_by_switch_values(file, t, stmt, from, to)
        })
    }

    /// `narrowTypeBySwitchOnDiscriminant`
    fn narrow_by_switch_values(
        &mut self,
        file: FileId,
        ty: TypeId,
        stmt: StmtId,
        from: usize,
        to: usize,
    ) -> TypeId {
        if !self.can_cache_type_facts() {
            return self.narrow_by_switch_values_uncached(file, ty, stmt, from, to);
        }
        let key = (file, stmt, from as u32, to as u32, ty);
        if let Some(&known) = self.flow_memo.switch_values.get(&key) {
            return known;
        }
        let counter_snapshot = |c: &Self| (c.counter_snapshot(), c.times_cut_short.get(), c.taints);
        let before = counter_snapshot(self);
        let (narrowed, stored) =
            self.run_memoizable(|c| c.narrow_by_switch_values_uncached(file, ty, stmt, from, to));
        self.scopes_begun -= 1;
        if stored.is_some() && counter_snapshot(self) == before {
            self.flow_memo.switch_values.insert(key, narrowed);
        }
        narrowed
    }

    fn narrow_by_switch_values_uncached(
        &mut self,
        file: FileId,
        ty: TypeId,
        stmt: StmtId,
        from: usize,
        to: usize,
    ) -> TypeId {
        let switch_types = self.get_switch_clause_types(file, stmt);
        if switch_types.is_empty() {
            return ty;
        }
        let clause_types = &switch_types[from..to];
        let has_default = from == to || clause_types.contains(&TypeId::NEVER);
        if ty == TypeId::UNKNOWN && !has_default {
            // An object type among the cases only shows that the value is an object, not which one.
            let mut ground = Vec::with_capacity(clause_types.len());
            for &t in clause_types {
                if self.has_primitive_flag(t) || t == TypeId::OBJECT {
                    ground.push(t);
                } else if self.is_object_type(t) {
                    ground.push(TypeId::OBJECT);
                } else {
                    return ty;
                }
            }
            return self.union(&ground);
        }
        let discriminant = self.union(clause_types);
        let case_type = if discriminant.is_never() {
            TypeId::NEVER
        } else {
            let filtered = self.filter(ty, |c, m| c.are_comparable(discriminant, m));
            self.replace_primitives_with_literals(filtered, discriminant)
        };
        if !has_default {
            return case_type;
        }
        // A unit type is removed if a case may have that value: `"a"` for `case E.a`, if `E.a` has
        // that value.
        let default_type = self.filter(ty, |c, m| {
            if !c.is_unit_like(m) {
                return true;
            }
            let unit = if m.is_undefined() {
                TypeId::UNDEFINED
            } else {
                let unit = c.extract_unit(m);
                c.regular(unit)
            };
            !(c.is_unit(unit) && switch_types.contains(&unit)
                || switch_types
                    .iter()
                    .any(|&t| c.is_unit(t) && c.are_comparable(t, unit)))
        });
        if case_type.is_never() {
            return default_type;
        }
        self.union(&[case_type, default_type])
    }

    /// `getSwitchClauseTypes`: `getTypeOfSwitchClause` of every clause, which is `never` for
    /// `default`.
    fn get_switch_clause_types(&mut self, file: FileId, stmt: StmtId) -> std::rc::Rc<[TypeId]> {
        let links = self.flow_memo.switch_statement_links.get(&(file, stmt));
        if let Some(switch_types) = links.and_then(|links| links.switch_types.as_ref()) {
            return std::rc::Rc::clone(switch_types);
        }
        let hir = self.hir(file);
        let StmtKind::Switch { cases, .. } = hir[stmt].kind else {
            return std::rc::Rc::default();
        };
        let mut types = Vec::with_capacity(cases.len());
        for clause in cases.iter() {
            let test = hir[clause].test;
            types.push(if test.is_none() {
                TypeId::NEVER
            } else {
                let ty = self.get_type_of_expression(file, test);
                self.regular(ty)
            });
        }
        let types: std::rc::Rc<[TypeId]> = types.into();
        // `UNRESOLVED` means a query was rejected, which never happens in tsgo.
        if !types.contains(&TypeId::UNRESOLVED) {
            let links = self.flow_memo.switch_statement_links.entry((file, stmt));
            links.or_default().switch_types = Some(std::rc::Rc::clone(&types));
        }
        types
    }

    /// `getSwitchClauseTypeOfWitnesses`. Returns the `typeof` name each clause tests for, with
    /// `Atom::NONE` for `default`, for `""` and for a name an earlier clause already has. Returns
    /// `None` if some clause's expression isn't a string literal, or is a parenthesized one.
    fn switch_typeof_witnesses(&self, file: FileId, cases: Span<CaseId>) -> Option<Vec<Atom>> {
        let hir = self.hir(file);
        let mut witnesses = vec![Atom::NONE; cases.len()];
        for (i, c) in cases.iter().enumerate() {
            let test = hir[c].test;
            if test.is_none() {
                continue;
            }
            let ExprKind::String(name) = hir[test].kind else {
                return None;
            };
            if is_parenthesized(hir, test) {
                return None;
            }
            if name != known::empty && !witnesses.contains(&name) {
                witnesses[i] = name;
            }
        }
        Some(witnesses)
    }

    /// `narrowTypeBySwitchOnTypeOf`
    fn narrow_by_switch_typeof(
        &mut self,
        file: FileId,
        ty: TypeId,
        cases: Span<CaseId>,
        from: usize,
        to: usize,
    ) -> TypeId {
        let Some(witnesses) = self.switch_typeof_witnesses(file, cases) else {
            return ty;
        };
        let hir = self.hir(file);
        if from == to || (from..to).any(|i| hir[cases.at(i)].test.is_none()) {
            // Keep whatever no other clause matches.
            let not_equal = not_equal_facts_from_typeof_switch(&witnesses, from, to);
            return self.filter(ty, |c, m| c.type_facts(m, not_equal) == not_equal);
        }
        let mut entered = Vec::with_capacity(to - from);
        for &name in &witnesses[from..to] {
            entered.push(if name.is_some() {
                self.narrow_type_by_typeof_name(ty, name, true)
            } else {
                TypeId::NEVER
            });
        }
        self.union(&entered)
    }

    // ───────────────────────────── walking back ─────────────────────────────

    /// `isGenericTypeWithUnionConstraint`: a generic type, including a template literal type, whose
    /// constraint is a union, `undefined` or `null`.
    fn is_generic_with_union_constraint(&mut self, ty: TypeId) -> bool {
        if let TypeData::Intersection(parts) = self.data(ty) {
            return parts
                .iter()
                .any(|&p| self.is_generic_with_union_constraint(p));
        }
        if !self.is_instantiable(ty) {
            return false;
        }
        let constraint = self.base_constraint(ty);
        self.is_union(constraint) || constraint.is_undefined() || constraint.is_null()
    }

    /// `isGenericTypeWithoutNullableConstraint`
    fn is_generic_without_nullable_constraint(&mut self, ty: TypeId) -> bool {
        if let TypeData::Intersection(parts) = self.data(ty) {
            return parts
                .iter()
                .any(|&p| self.is_generic_without_nullable_constraint(p));
        }
        if !self.is_instantiable(ty) {
            return false;
        }
        let constraint = self.base_constraint(ty);
        !self.maybe_type_of_kind(constraint, tf::NULLABLE)
    }

    /// `isConstraintPosition`. True if `e` is in a position where its type's constraint is what
    /// matters: `e.x`, `e[x]`, `e()`, `new e()`. In `(e).x`, `e`'s parent is the parenthesized
    /// expression.
    fn is_constraint_position(&mut self, file: FileId, e: ExprId, ty: TypeId) -> bool {
        let hir = self.hir(file);
        let Parent::Expr(parent) = self.bound(file).parent_of_expr(e) else {
            return false;
        };
        if is_parenthesized(hir, e) {
            return false;
        }
        match hir.checked_kind(parent) {
            ExprKind::Dot { obj, .. } => obj == e,
            ExprKind::Call(c) | ExprKind::New(c) => hir[c].callee == e,
            // `t[k]` with `t` of type `T` and `k` of type `K` must have type `T[K]`.
            ExprKind::Index { obj, index, .. } if obj == e => {
                if !self
                    .parts(ty)
                    .iter()
                    .any(|&m| self.is_generic_without_nullable_constraint(m))
                {
                    return true;
                }
                let index = self.get_type_of_expression(file, index);
                !self.is_generic_index_type(index)
            }
            _ => false,
        }
    }

    /// `getNarrowableTypeForReference`
    #[inline]
    fn get_narrowable_type_for_reference(
        &mut self,
        file: FileId,
        e: ExprId,
        declared: TypeId,
        check_mode: CheckMode,
    ) -> TypeId {
        match self.maybe_type_of_kind(declared, tf::INSTANTIABLE) {
            true => self.narrowable_type_of_instantiable(file, e, declared, check_mode),
            false => declared,
        }
    }

    #[inline(never)]
    fn narrowable_type_of_instantiable(
        &mut self,
        file: FileId,
        e: ExprId,
        declared: TypeId,
        check_mode: CheckMode,
    ) -> TypeId {
        let declared = match *self.data(declared) {
            TypeData::Substitution {
                base,
                constraint: TypeId::UNKNOWN,
            } => {
                cold_path();
                self.flow_memo.narrowable_types_not_as_given += 1;
                base
            }
            _ => declared,
        };
        if check_mode.contains(CheckMode::INFERENTIAL)
            || !self.has_type_variables(declared)
            || !self
                .parts(declared)
                .iter()
                .any(|&m| self.is_generic_with_union_constraint(m))
        {
            return declared;
        }
        cold_path();
        if let Some(frame) = self.frames.last_mut() {
            frame.may_substitute_constraints = true;
        }
        self.flow_memo.narrowable_types_not_as_given += 1;
        if !self.is_constraint_position(file, e, declared) {
            // `hasContextualTypeWithNoGenericTypes`
            let context_flags = if check_mode.contains(CheckMode::REST_BINDING_ELEMENT) {
                ContextFlags::SKIP_BINDING_PATTERNS
            } else {
                ContextFlags::empty()
            };
            match self.contextual_type(file, e, context_flags) {
                Some(expected) if !self.is_generic(expected) => {}
                _ => return declared,
            }
        }
        self.map_type(declared, |c, m| c.base_constraint_or_type(m))
    }

    /// The end of `checkIdentifier`, from `getNarrowableTypeForReference` on. Reports 7034, 7005
    /// and 2454. `sym` is the symbol `e` resolves to.
    pub(super) fn narrow_reference(
        &mut self,
        file: FileId,
        e: ExprId,
        sym: Sym,
        declared: TypeId,
    ) -> TypeId {
        if declared == TypeId::UNRESOLVED {
            return declared;
        }
        let declared = self.get_narrowable_type_for_reference(file, e, declared, self.check_mode());
        let crossing = self.crossing_of_identifier(file, e, sym, declared);
        // FOR SPEED: `assumeInitialized` is evaluated when the walk needs it.
        let ty = self.flow_type_of(file, e, declared, Start::Unsettled, crossing);
        let hir = self.hir(file);
        if self.is_automatic_type(declared) && !self.is_evolving_array_operation_target(file, e) {
            cold_path();
            // These types only occur under `noImplicitAny`. `checkWithStatement` doesn't check the
            // body.
            if self.is_automatic_type(ty)
                && !hir.is_in_with(hir[e].pos)
                && self.module_options(file).no_implicit_any
            {
                let args = [Arg::Sym(sym), Arg::Type(ty)];
                if let Some(name) = self.span_of_symbol(sym) {
                    self.error_at(name, 7034, &args);
                }
                self.error_at(self.span_of_token(file, hir[e].pos), 7005, &args);
            }
            return self.convert_auto_to_any(ty);
        }
        if ty != declared
            && self.contains_undefined(ty)
            && !self.contains_undefined(declared)
            && !self.assumes_initialized(file, e, declared)
        {
            cold_path();
            self.error_at(self.span_of_token(file, hir[e].pos), 2454, &[Arg::Sym(sym)]);
            // "Return the declared type to reduce follow-on errors"
            return declared;
        }
        ty
    }

    /// `getFlowTypeOfReference(e, declared)`
    pub(super) fn flow_type_of_reference(
        &mut self,
        file: FileId,
        e: ExprId,
        declared: TypeId,
    ) -> TypeId {
        if declared == TypeId::UNRESOLVED || declared.is_never() {
            return declared;
        }
        self.flow_type_of(file, e, declared, Start::Known, Crossing::No)
    }

    /// `getFlowTypeOfAccessExpression`, except for a property whose type is `autoType`. `prop` is
    /// `None` for an access resolved through an index signature. `error_node` is the name or the
    /// index. `target` is `e`'s `target_kind`.
    pub(super) fn get_flow_type_of_access_expression(
        &mut self,
        file: FileId,
        e: ExprId,
        prop: Option<&Prop>,
        prop_type: TypeId,
        error_node: FileSpan,
        target: AssignmentKind,
    ) -> TypeId {
        if target == AssignmentKind::Definite {
            cold_path();
            let is_optional = prop.is_some_and(|prop| prop.flags.contains(PropFlags::OPTIONAL));
            return self.remove_missing_type(prop_type, is_optional);
        }
        if let Some(prop) = prop
            && !self.is_variable_property_or_accessor(prop)
            && !(prop.flags.contains(PropFlags::METHOD) && self.is_union(prop_type))
        {
            return prop_type;
        }
        if prop_type == TypeId::UNRESOLVED {
            return prop_type;
        }
        let prop_type =
            self.get_narrowable_type_for_reference(file, e, prop_type, self.check_mode());
        let uninitialized = prop.filter(|prop| self.assumes_uninitialized(file, e, prop));
        let start = match uninitialized {
            Some(_) => Start::Unassigned,
            None => Start::Known,
        };
        let flow_type = self.flow_type_of(file, e, prop_type, start, Crossing::No);
        if let Some(prop) = uninitialized
            && !self.contains_undefined(prop_type)
            && self.contains_undefined(flow_type)
        {
            let name = self.prop_to_string(prop);
            self.error_at(error_node, 2565, &[Arg::Bytes(&name)]);
            // "Return the declared type to reduce follow-on errors"
            return prop_type;
        }
        if target != AssignmentKind::None {
            self.base_of_literal(flow_type)
        } else {
            flow_type
        }
    }

    /// `prop.Flags&(SymbolFlagsVariable|SymbolFlagsProperty|SymbolFlagsAccessor) != 0`
    pub(super) fn is_variable_property_or_accessor(&self, prop: &Prop) -> bool {
        let symbol = match &prop.source {
            PropSource::Symbol(sym) => Some(*sym),
            // The symbol itself (`getSpreadSymbol`), or one with its flags (`createSymbolWithType`).
            // So `{ ...namespace }` has the alias that `export { a as b }` declares, which is none
            // of the three. A recreated symbol is a property, even if the original isn't.
            PropSource::Copy(_, parts, true) => match &parts[..] {
                [only] => match only.source {
                    PropSource::Symbol(sym) => Some(sym),
                    _ => None,
                },
                _ => None,
            },
            _ => None,
        };
        match symbol {
            Some(sym) => {
                let flags = self.files().flags(sym);
                flags.intersects(SymFlags::VARIABLE | SymFlags::PROPERTY | SymFlags::ACCESSOR)
            }
            None => !prop.flags.contains(PropFlags::METHOD),
        }
    }

    /// `getFlowTypeOfAccessExpression`'s `assumeUninitialized`, for the access `e` to `prop`.
    fn assumes_uninitialized(&self, file: FileId, e: ExprId, prop: &Prop) -> bool {
        let options = self.module_options(file);
        if !self.reports_null_checks(file) {
            return false;
        }
        let (hir, bound) = (self.hir(file), self.bound(file));
        // Every property access reaches this point. `prop.ValueDeclaration` matters for `this.x`
        // and for a property declared by an assignment.
        let by_assignment = SymFlags::ASSIGNMENT | SymFlags::FUNCTION_SCOPED_VARIABLE;
        if !matches!(hir.checked_kind(e), ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. }
                if matches!(hir[obj].kind, ExprKind::This))
            && !matches!(Self::value_declaration(prop), Some(&PropSource::Symbol(sym))
                if self.files().flags(sym).intersects(by_assignment))
        {
            return false;
        }
        let container_of =
            |x: ExprId| self.get_control_flow_container(file, bound.parent_of_expr(x));
        let is_checked_as_member = options.strict_property_initialization
            // `IsAccessExpression`: `typeof this.x` in a type is a qualified name.
            && !bound.is_in_type_query(e)
            && matches!(hir[e].kind, ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. }
                if matches!(hir[obj].kind, ExprKind::This) && !is_parenthesized(hir, obj));
        // `prop.ValueDeclaration`, if it is an assignment.
        let (decl_file, assignment) = match self.value_declaration_of_prop(prop) {
            Some((decl_file, Decl::Member(m))) => {
                let MemberOwner::Class(class) = self.bound(decl_file).member_owner[m.idx()] else {
                    return false;
                };
                let member = &self.hir(decl_file)[m];
                return is_checked_as_member
                    && decl_file == file
                    // `isPropertyWithoutInitializer`
                    && member.kind == MemberKind::Property
                    && member.init.is_none()
                    && !member.flags.intersects(
                        Flags::ABSTRACT | Flags::DEFINITE | Flags::STATIC | Flags::AMBIENT,
                    )
                    && !hir[class].flags.contains(Flags::AMBIENT)
                    && matches!(container_of(e), Container::Fn(f)
                        if hir[f].kind == FnKind::Constructor
                            && matches!(bound.fns[f.idx()].owner, FnOwner::Member(constructor)
                                if bound.member_owner[constructor.idx()] == MemberOwner::Class(class)));
            }
            // `exports.name = value` declares a variable. An alias declaration isn't a value
            // declaration; `Object.defineProperty(exports, "name", descriptor)` is one.
            Some((
                decl_file,
                Decl::Expando(first) | Decl::ThisProperty(first) | Decl::ExportsProperty(first),
            )) => (decl_file, first),
            _ => return false,
        };
        !is_checked_as_member
            && decl_file == file
            // The left side of `f[key] = value` isn't a property access.
            && matches!(hir[assignment].kind, ExprKind::Assign { target, .. }
                if matches!(hir.checked_kind(target), ExprKind::Dot { .. }))
            && container_of(e) == container_of(assignment)
    }

    /// `checkDeclarationInitializer(declaration, CheckModeRestBindingElement,
    /// nil)`, before it pads the type. `e` is the initializer of a variable or parameter declared
    /// by a binding pattern without a type annotation, and the type is for the pattern's `...rest`.
    /// Under that mode `checkExpressionCachedEx` doesn't assign `links.resolvedType` or touch
    /// `flowLoopStack`. Also returns whether `e` itself was checked, which its quick type doesn't need.
    pub(super) fn check_declaration_initializer_for_rest(
        &mut self,
        file: FileId,
        e: ExprId,
    ) -> (TypeId, bool) {
        if !self.provisional.is_empty() {
            self.forget_provisional_types_within(file, e);
        }
        match self.quick_type_of_expr(file, e) {
            Some(quick) => (quick, false),
            None => {
                let mode = CheckMode::REST_BINDING_ELEMENT;
                (self.check_expression_cached_ex(file, e, mode), true)
            }
        }
    }

    /// `checkExpression` stores no type. So if `e` depends on a cycle, checking it again leads around that cycle again, from the
    /// calls in it.
    #[cold]
    #[inline(never)]
    fn forget_provisional_types_within(&mut self, file: FileId, e: ExprId) {
        let hir = self.hir(file);
        let mut pending: SmallVec<[Node; 8]> = SmallVec::from_slice(&[hir.node(e)]);
        while let Some(at) = pending.pop() {
            if let NodeData::Expr(inner) = hir.data(at) {
                self.provisional.remove(&Query::Expr(file, inner));
                // `resolvedSignature` and `resolvedReturnType` are stored.
                if matches!(
                    hir[inner].kind,
                    ExprKind::Call(_)
                        | ExprKind::New(_)
                        | ExprKind::TaggedTemplate(_)
                        | ExprKind::Fn(_)
                        | ExprKind::Class(_)
                ) {
                    continue;
                }
            }
            hir.for_each_child(at, &mut |child| {
                pending.push(child);
                false
            });
        }
    }

    /// True if `e` is the `x` in `x!`. `(x)!` doesn't count, because only the direct syntactic
    /// parent does.
    #[inline(always)]
    fn is_operand_of_non_null(&self, file: FileId, e: ExprId) -> bool {
        let hir = self.hir(file);
        matches!(self.bound(file).parent_of_expr(e), Parent::Expr(parent) if matches!(hir[parent].kind, ExprKind::NonNull(_)))
            && !is_parenthesized(hir, e)
    }

    /// `parameterInitializerContainsUndefined`
    fn parameter_initializer_contains_undefined(
        &mut self,
        file: FileId,
        p: ParamId,
        pat: PatId,
    ) -> bool {
        // `NodeCheckFlagsInitializerIsUndefinedComputed`
        if let Some(cached) = self.p.initializer_is_undefined.get(&self.task, &(file, p)) {
            return cached;
        }
        let q = Query::InitializerIsUndefined(file, p);
        if let Some(raw) = self.provisional(q) {
            return raw != 0;
        }
        if !self.enter(q) {
            return true;
        }
        // `checkDeclarationInitializer`. The initializer may be the expression being checked, which
        // `type_of_declaration_initializer` would enter again before it requests the quick type.
        let initializer = self.hir(file)[p].default;
        let default = self
            .quick_type_of_expr(file, initializer)
            .unwrap_or_else(|| self.type_of_expr(file, initializer));
        // `any` doesn't have the fact. An `UNRESOLVED` type might.
        let contains =
            default == TypeId::UNRESOLVED || self.has_type_facts(default, facts::IS_UNDEFINED);
        let left = self.leave(q);
        if self.left_a_cycle {
            let stored = self.cycle_result();
            (self.p.circular_initializers).insert(&self.task, (file, pat), (), stored);
            self.report_circularity_error_of_pat(q, file, pat);
            return true;
        }
        match left {
            Ok(stored) => {
                (self.p.initializer_is_undefined).insert(&self.task, (file, p), contains, stored);
            }
            Err(open) => self.cache_provisionally(q, u64::from(contains), open),
        }
        contains
    }

    /// `FindAncestor(e, IsFunctionOrModuleBlock)`
    pub(super) fn function_or_module_block_of(&self, file: FileId, e: ExprId) -> Node {
        self.function_or_module_block_of_node(file, self.hir(file).node(e))
    }

    /// `FindAncestor(node, IsFunctionOrModuleBlock)`
    fn function_or_module_block_of_node(&self, file: FileId, node: Node) -> Node {
        let hir = self.hir(file);
        hir.find_ancestor(node, |n| match hir.kind(n) {
            Kind::SourceFile | Kind::ModuleBlock => true,
            Kind::Block => hir.kind(hir.parent(n)).is_function_like(),
            _ => false,
        })
    }

    /// `reportFlowControlError(f.reference)`. `check_flow_too_deep` reports 2563 from the tables.
    fn report_flow_control_error(&self, reference: &Reference) {
        match reference.at.some() {
            Some(e) => {
                let at = (reference.file, e);
                (self.p.flows_too_deep).insert(&self.task, at, (), Stored::new())
            }
            None => {
                let file = reference.pattern_file;
                let block = self.function_or_module_block_of_node(file, reference.node);
                let blocks = &self.p.blocks_too_large_for_flow_analysis;
                blocks.insert(&self.task, (file, block), (), Stored::new());
            }
        }
    }

    /// Not in tsgo. Collects what the nodes of `file`'s flow graph are about: a condition
    /// (`note_test`, as for `is_test_about`), a `switch`, an assignment target, a `for in`
    /// expression. Nothing else can change the type of a reference rooted at a name or `this`,
    /// except an assertion call (see `CallsBefore::asserted`). A check of the file doesn't use the
    /// index if some backward path through the graph may take `MAX_FLOW_DEPTH` invocations, because
    /// the walk that detects that has to report it.
    #[inline(never)]
    fn index_narrowing_subjects(&mut self, file: FileId) {
        let memo = &mut self.flow_memo;
        memo.narrowing_index_file = None;
        memo.tests_of = None;
        let before = std::mem::take(&mut memo.narrowing);
        let narrowing = match self.indexes_of_parts(file) {
            Some(indexes) => Arc::clone(self.shared_narrowing_index(file, &indexes.flow)),
            None => {
                let room = Arc::into_inner(before).unwrap_or_default();
                Arc::new(self.create_narrowing_index(file, room))
            }
        };
        let nodes = self.bound(file).flow.len();
        let memo = &mut self.flow_memo;
        memo.narrowing_index_file = Some(file);
        for calls in &mut memo.calls_before {
            fill_with_zeros(calls, nodes);
        }
        memo.asserted.clear();
        memo.narrowing = narrowing;
    }

    pub(super) fn shared_narrowing_index<'i>(
        &self,
        file: FileId,
        indexes: &'i FlowIndexes,
    ) -> &'i Arc<NarrowingIndex> {
        let create = || Arc::new(self.create_narrowing_index(file, NarrowingIndex::default()));
        indexes.narrowing.get_or_init(create)
    }

    /// `room`: whose memory is used again.
    fn create_narrowing_index(&self, file: FileId, mut room: NarrowingIndex) -> NarrowingIndex {
        let trees = self.trees(file);
        let (hir, bound) = (trees.hir, trees.bound);
        let nodes = bound.flow.len();
        let memo = &mut room;
        let mut tests = refilled(&mut memo.tests, nodes, TestSubjects::default());
        let mut subjects = refilled(&mut memo.subjects_before, nodes, SubjectsBefore::default());
        let mut lengths = vec![0u32; nodes];
        let mut highest = refilled(&mut memo.max_antecedent, nodes, 0u32);
        let mut finally_blocks = emptied(&mut memo.finally_blocks);
        let mut finally_block_ends = emptied(&mut memo.finally_block_ends);
        let mut starts = refilled(&mut memo.start_of, nodes, 0u32);
        let mut behind_loop = refilled(&mut memo.behind_loop, nodes.div_ceil(64), 0u64);
        let mut named = std::mem::take(&mut memo.named);
        named.clear();
        // What a `switch` is about, by the `start_of` of its nodes.
        let mut noted_switches: FxHashMap<(StmtId, u32), NodeSubjects> = FxHashMap::default();
        let mut longest = 0;
        for (i, &node) in bound.flow.iter().enumerate() {
            let before = node.antecedents(&bound.flow_edges);
            // A function start and a declaration (except a `for in`'s) don't add a
            // `getTypeAtFlowNode` invocation, because its loop just continues to the antecedent.
            let invocations = match node {
                Flow::Start { .. } | Flow::StartInvoked { .. } => 0,
                Flow::Assign {
                    target: FlowTarget::Pat(_),
                    ..
                } => 0,
                Flow::Assign {
                    target: FlowTarget::Var(d),
                    ..
                } => {
                    let stmt = bound.var_stmt[d.idx()];
                    let is_of_for_in = stmt.is_some()
                        && matches!(bound.parent_of_stmt(stmt), Parent::Stmt(owner)
                            if matches!(hir[owner].kind, StmtKind::ForIn { .. }));
                    u32::from(is_of_for_in)
                }
                // Only `x += 1` and `x++` ask for the type at the antecedent.
                Flow::Assign {
                    target: FlowTarget::Expr(e),
                    ..
                } => {
                    u32::from(bound.get_assignment_target_kind(hir, e) == AssignmentKind::Compound)
                }
                _ => 1,
            };
            let (mut high, mut length) = (i as u32, 1);
            let is_start = matches!(node, Flow::Start { .. } | Flow::StartInvoked { .. });
            let mut before_node = SubjectsBefore::default();
            // `start_of`, and whether `in_function` gets the subjects of another function's nodes.
            let (mut start, mut joins_functions) = (None, false);
            let mut is_behind_loop = matches!(node, Flow::Loop { .. });
            for &before in before {
                if before.is_none() {
                    continue;
                }
                if before.idx() == i {
                    length += invocations;
                    continue;
                }
                high = high.max(before.0).max(highest[before.idx()]);
                // The back edge of a loop has a higher number.
                if before.idx() < i {
                    if !is_start {
                        is_behind_loop |=
                            behind_loop[before.idx() / 64] >> (before.0 % 64) & 1 != 0;
                        let of_before = starts[before.idx()];
                        match start {
                            // Unreachable code is in the function whose nodes it meets.
                            None | Some(0) => start = Some(of_before),
                            Some(start) => joins_functions |= of_before != 0 && of_before != start,
                        }
                    }
                    let before = subjects[before.idx()];
                    (before_node.with_outer_functions).extend(before.with_outer_functions);
                    (before_node.without_assignments).extend(before.without_assignments);
                    if !is_start {
                        before_node.in_function.extend(before.in_function);
                    }
                }
                length = length.max(lengths[before.idx()] + invocations);
            }
            let start = start.unwrap_or(i as u32);
            starts[i] = start;
            behind_loop[i / 64] |= u64::from(is_behind_loop) << (i % 64);
            (highest[i], lengths[i]) = (high, length);
            longest = longest.max(length);
            let is_assignment = matches!(
                node,
                Flow::Assign {
                    target: FlowTarget::Expr(_),
                    ..
                }
            );
            let about = &mut IndexedSubjects {
                about: NodeSubjects::default(),
                named: &mut named,
                node: i as u32,
                start,
                is_assignment,
                last_root: 0,
            };
            match node {
                Flow::Cond { expr, .. } => {
                    let test = TestSubjects {
                        state: TestSubjects::KNOWN,
                        ..TestSubjects::default()
                    };
                    let both = &mut NodeAndTestSubjects(about, test);
                    self.note_test_in(trees, expr, 0, both);
                    tests[i] = both.1;
                }
                Flow::Switch { stmt, from, .. } => {
                    if let StmtKind::Switch { expr, cases } = hir[stmt].kind {
                        // Every node of a `switch` has the same subjects. Its first node is its lowest, and the rows
                        // are written for that one alone: each of n clauses would write the rows of all n again.
                        let of_switch = match noted_switches.get(&(stmt, start)) {
                            Some(&of_switch) => {
                                about.about.subjects.extend(of_switch.subjects);
                                of_switch
                            }
                            None => {
                                // `switch (x)`, `switch (x.kind)`, `switch (typeof x)`, and `switch (true) { case test: }`
                                self.note_test_in(trees, expr, 0, about);
                                if let ExprKind::Unary { operand, .. } = hir[expr].kind {
                                    self.note_test_in(trees, operand, 0, about);
                                }
                                for case in cases.iter() {
                                    if hir[case].test.is_some() {
                                        self.note_test_in(trees, hir[case].test, 0, about);
                                    }
                                }
                                noted_switches.insert((stmt, start), about.about);
                                about.about
                            }
                        };
                        // `narrowTypeBySwitchOnTrue` returns the union of its clauses' results.
                        if matches!(hir[expr].kind, ExprKind::True) && {
                            let (from, to) = entered_clauses(hir, cases, from);
                            of_switch.has_union || to - from > 1
                        } {
                            about.about.subjects = SubjectSet::EVERYTHING;
                        }
                    }
                }
                Flow::Assign { target, .. } => match target {
                    // An assignment to `a` resets `a.b`.
                    FlowTarget::Expr(e) => self.note_chain(trees, e, false, 0, about),
                    FlowTarget::Var(d) => {
                        let stmt = bound.var_stmt[d.idx()];
                        if stmt.is_some()
                            && let Parent::Stmt(owner) = bound.parent_of_stmt(stmt)
                            && let StmtKind::ForIn { left, expr, .. } = hir[owner].kind
                            && left == stmt
                        {
                            self.note_chain(trees, expr, false, TestSubjects::NO_PROPERTY, about);
                        }
                    }
                    FlowTarget::Pat(_) => {}
                },
                Flow::Reduce { before, label, .. } => {
                    finally_blocks.push((label.0, i as u32));
                    finally_block_ends.push(before.0);
                }
                _ => {}
            }
            let about = about.about;
            before_node.in_function.extend(about.subjects);
            (before_node.with_outer_functions).extend(about.subjects);
            let mut tested = about.subjects;
            if is_assignment {
                tested.0 &= SubjectSet::KEY_FOR_ACCESS;
            }
            before_node.without_assignments.extend(tested);
            subjects[i] = before_node;
            if joins_functions {
                // The rows of one function alone no longer answer for what is behind this node.
                named.entry((0, 0, start)).or_insert([i as u32; 2]);
            }
        }
        finally_block_ends.sort_numbers();
        finally_block_ends.dedup();
        NarrowingIndex {
            subjects_before: subjects,
            some_walk_may_go_too_deep: longest >= MAX_FLOW_DEPTH,
            finally_blocks,
            finally_block_ends,
            max_antecedent: highest,
            tests,
            start_of: starts,
            named,
            behind_loop,
        }
    }

    /// What the call statement `call` can narrow, given the `asserts` predicate of its signature. Each subject is
    /// kept in `FlowMemo::asserted`.
    ///
    /// Not inlined: `calls_before` calls itself at every join, and what this needs stays out of its frame.
    #[inline(never)]
    fn subjects_of_assertion(
        &mut self,
        file: FileId,
        call: ExprId,
        predicate: Predicate,
    ) -> SubjectSet {
        let ExprKind::Call(c) = self.hir(file)[call].kind else {
            return SubjectSet::default();
        };
        let Some(subject) = self.get_type_predicate_argument(file, predicate, c) else {
            return SubjectSet::default();
        };
        let trees = self.trees(file);
        let mut asserted = std::mem::take(&mut self.flow_memo.asserted);
        let about = &mut AssertedSubjects {
            about: NodeSubjects::default(),
            asserted: &mut asserted,
        };
        match predicate.ty {
            Some(_) => self.note_chain(trees, subject, true, TestSubjects::NO_PROPERTY, about),
            // After `assert(false)` every reference has a `never` type.
            None if predicate.param.is_some() && self.is_false_expression(file, subject) => {
                about.about.has_union = true;
            }
            None if predicate.param.is_some() => self.note_asserted(trees, subject, about),
            None => {}
        }
        let about = about.about;
        self.flow_memo.asserted = asserted;
        if about.has_union {
            SubjectSet::EVERYTHING
        } else {
            about.subjects
        }
    }

    /// Not in tsgo. Looks for a node at which a walk back from `flow` evaluates something, given
    /// that its reference is never narrowed or assigned. That's either a call statement with no
    /// entry in `effects_signatures`, where the walk evaluates `getEffectsSignature` and so resolves
    /// types, or a node past which this function doesn't follow the walk. `unsettled` is 0 if
    /// there's no such node, `NEVER_RETURNS` if there's none and every path ends at a call that
    /// never returns, and `u32::MAX` if it isn't known.
    fn calls_before(&mut self, file: FileId, flow: FlowId, paths: Paths) -> CallsBefore {
        let first = self.flow_memo.passed.len();
        let found = self.calls_before_passing(file, flow, paths, first);
        self.flow_memo.passed.truncate(first);
        found
    }

    /// `calls_before`, which adds the nodes that it passes to `FlowMemo::passed`, where its own begin at `first`. It
    /// recurses at every join, so a list of its own would take most of its stack frame.
    #[inline(always)]
    fn calls_before_passing(
        &mut self,
        file: FileId,
        flow: FlowId,
        paths: Paths,
        first: usize,
    ) -> CallsBefore {
        let bound = self.bound(file);
        let at_node = |unsettled: u32| CallsBefore {
            unsettled,
            asserted: SubjectSet::default(),
        };
        // The index in `FlowMemo::passed` of the last loop label with a back edge.
        let mut last_loop = None;
        let mut at = flow;
        let mut found = loop {
            let known = self.flow_memo.known_calls_before(at, paths);
            if self.flow_memo.is_up_to_date(file, known.unsettled) {
                break known;
            }
            self.flow_memo.passed.push((at, SubjectSet::default()));
            at = match bound.flow[at.idx()] {
                // The walk has the declared type there, but a declaration isn't reachable from it.
                Flow::Unreachable if paths == Paths::ToDeclaration => {
                    break at_node(NEVER_RETURNS);
                }
                Flow::Unreachable => break at_node(0),
                Flow::Call { .. } if !self.flow_memo.is_settled_call(file, at) => {
                    break at_node(at.0);
                }
                Flow::Call { before, call } => {
                    // `getTypeAtFlowCall`
                    if !self.flow_memo.is_idle_call(file, at)
                        && let Some(sig) = self.effects_signature(file, call)
                    {
                        match self.sig_predicate(sig) {
                            Some(predicate) if predicate.asserts => {
                                let asserted = self.subjects_of_assertion(file, call, predicate);
                                if let Some(passed) = self.flow_memo.passed.last_mut() {
                                    passed.1 = asserted;
                                }
                            }
                            _ if self.sig_return(sig).is_never() => break at_node(NEVER_RETURNS),
                            _ => {}
                        }
                    }
                    before
                }
                // `isReachableFlowNode` checks whether the `switch` is exhaustive.
                Flow::Switch { .. }
                    if paths == Paths::ToDeclaration && bound.flow[at.idx()].enters_no_clause() =>
                {
                    break at_node(at.0);
                }
                Flow::Start { outer: before, .. }
                | Flow::StartInvoked { outer: before, .. }
                | Flow::ArrayMutation { before, .. }
                | Flow::Cond { before, .. }
                | Flow::Switch { before, .. }
                | Flow::Assign { before, .. } => before,
                Flow::Reduce { .. } => break at_node(at.0),
                Flow::Loop { .. } if self.flow_memo.is_in_finally_block(at) => break at_node(at.0),
                // If the type at the entry is the declared type, no back edge is followed.
                Flow::Loop { start, len } => match *bound.edges(start, len) {
                    [] => break at_node(0),
                    [entry] => entry,
                    [entry, ..] => {
                        last_loop = Some(self.flow_memo.passed.len() - 1);
                        entry
                    }
                },
                Flow::Label { start, len } => {
                    if self.is_stack_low() {
                        return CallsBefore::UNKNOWN;
                    }
                    let (mut joined, mut is_reached, mut bypass) = (at_node(0), false, None);
                    for &edge in bound.edges(start, len) {
                        if bypass.is_none()
                            && let Flow::Switch {
                                before,
                                from: Flow::NO_CLAUSE,
                                ..
                            } = bound.flow[edge.idx()]
                        {
                            bypass = Some(before);
                            continue;
                        }
                        let on_edge = self.calls_before(file, edge, paths);
                        joined.asserted.extend(on_edge.asserted);
                        match on_edge.unsettled {
                            u32::MAX => return on_edge,
                            NEVER_RETURNS => continue,
                            found => joined.unsettled = joined.unsettled.max(found),
                        }
                        is_reached = true;
                        if paths == Paths::First {
                            break;
                        }
                    }
                    match bypass {
                        // The walk checks whether the `switch` is exhaustive.
                        Some(_) if !is_reached => joined.unsettled = at.0,
                        None if !is_reached => joined.unsettled = NEVER_RETURNS,
                        Some(before) if paths == Paths::ToDeclaration => {
                            let on_edge = self.calls_before(file, before, paths);
                            joined.asserted.extend(on_edge.asserted);
                            match on_edge.unsettled {
                                u32::MAX => return on_edge,
                                NEVER_RETURNS => {}
                                found => joined.unsettled = joined.unsettled.max(found),
                            }
                        }
                        _ => {}
                    }
                    break joined;
                }
            };
            if at.is_none() {
                break at_node(0);
            }
        };
        for i in (first..self.flow_memo.passed.len()).rev() {
            let (at, asserted) = self.flow_memo.passed[i];
            // A loop whose entry is unreachable has neverType, not `unreachableNeverType`.
            if found.unsettled == NEVER_RETURNS && last_loop == Some(i) {
                found.unsettled = at.0;
            }
            found.asserted.extend(asserted);
            self.flow_memo.note_calls_before(at, paths, found);
        }
        found
    }

    fn has_step_that_matches_nothing(&mut self, reference: &Reference) -> bool {
        (0..reference.path.len()).any(|step| {
            self.name_of_step(reference, step).is_none()
                && !self.is_constant_key(reference.file, reference.path[step].variable)
        })
    }

    /// Not in tsgo. True if `getFlowTypeOfReference` can only return `declared` for the expression
    /// `e`, a reference with this root and path, and resolves nothing along the way. See
    /// `index_narrowing_subjects` and `calls_before`. Such a walk has the declared type
    /// at the entry of each loop, so it follows no back edge.
    fn is_never_narrowed(
        &mut self,
        file: FileId,
        e: ExprId,
        root: Root,
        path: &[Step],
        declared: TypeId,
        start: Start,
    ) -> bool {
        let key = root_key(root);
        if key == 0 && root != Root::Other
            || self.task.file != Some(file)
            || self.is_automatic_type(declared)
            // See `NarrowingSubjects::add_union`.
            || self.is_unresolved_name(declared)
        {
            return false;
        }
        #[cfg(any(test, feature = "test_support"))]
        if self.flow_memo.walks_every_reference {
            return false;
        }
        if self.flow_memo.narrowing_index_file != Some(file) {
            cold_path();
            self.index_narrowing_subjects(file);
        }
        let (hir, bound) = (self.hir(file), self.bound(file));
        let memo = &self.flow_memo;
        if !self.reads_types_alone && memo.narrowing.some_walk_may_go_too_deep {
            return false;
        }
        let flow = bound.flow_of_expr(e);
        // Nothing matches `f()["a"]` or `a[i]`. An assignment to `a` ends the walk for `a[i]`.
        let matches_nothing =
            |step: &Step| step.name.get() == AccessedName::None && step.variable == Root::Other;
        // The bits of the subjects that the reference can be, and the first property of each of those subjects.
        let (about, firsts) = match path.first() {
            _ if key == 0 => (SubjectSet::KEY_FOR_ACCESS, [0; 2]),
            _ if path.last().is_some_and(matches_nothing) => {
                (SubjectSet::KEY_FOR_ACCESS | SubjectSet::bit(key, 0), [0; 2])
            }
            // A test of `x.kind` narrows `x` only if it's a union.
            None if self.is_union(declared) => (
                SubjectSet::bit(key, SubjectSet::ANY_PROPERTY),
                [SubjectSet::ANY_PROPERTY; 2],
            ),
            None => (
                SubjectSet::bit(key, TestSubjects::NO_PROPERTY) | SubjectSet::bit(key, 0),
                [TestSubjects::NO_PROPERTY, 0],
            ),
            Some(first) => {
                let first = match first.name.get() {
                    AccessedName::Some(name) => name.0.wrapping_add(1),
                    AccessedName::None | AccessedName::Unresolved(_) => 0,
                };
                (
                    SubjectSet::KEY_FOR_ACCESS
                        | SubjectSet::bit(key, first)
                        | SubjectSet::bit(key, 0),
                    [first, 0],
                )
            }
        };
        let about = SubjectSet(about | SubjectSet::EVERY_REFERENCE);
        // A bit of a set that is also one of these is the key's, or that of every reference. Another one may be that of
        // another subject.
        let keys = SubjectSet::EVERY_REFERENCE | SubjectSet::KEY_FOR_ACCESS;
        let is_hit = |hit: u64, first: &u32| hit & SubjectSet::bit(key, *first) != 0;
        // `getTypeAtFlowAssignment` returns any declared type but a union as it is, and `x += 1` the base of a type
        // that is the declared one.
        let primitives = tf::NUMBER | tf::STRING | tf::BIGINT;
        let is_assigned_primitive = path.is_empty()
            && matches!(root, Root::Symbol(s) if bound.symbol(s).flags.contains(SymFlags::ASSIGNED))
            && self.flags(declared) & primitives != 0;
        // Only the walk for an access expression ends at the start of its function. But at a loop label it takes what
        // `flowLoopCache` has for the reference, and leaves there what it finds. The walk for a type query of the same
        // access does so too, and that one goes on into the functions around it.
        let before = memo.narrowing.subjects_before[flow.idx()];
        let is_access = !path.is_empty() && !bound.is_in_type_query(e);
        let (before, scope) = if is_assigned_primitive {
            (before.without_assignments, SubjectScope::WithoutAssignments)
        } else if is_access && !memo.narrowing.is_behind_loop(flow) {
            (before.in_function, SubjectScope::InFunction)
        } else {
            (
                before.with_outer_functions,
                SubjectScope::WithOuterFunctions,
            )
        };
        let hit = before.0 & about.0;
        if hit != 0 {
            let index = &memo.narrowing;
            let is_named = |first: &u32| {
                is_hit(hit, first) && index.may_name_before(&bound.flow, flow, scope, (key, *first))
            };
            // The walk of an assigned number or string goes through every assignment, so there the subject is always
            // asked for. A name or an access is asked for in a check. While types are read alone it is walked on a
            // bit, as it was without the table: a walk that gets too deep there ends the analysis of its body, and
            // with fewer such walks a build analyzes more bodies to the end.
            let is_exact = scope == SubjectScope::WithoutAssignments || !self.reads_types_alone;
            if hit & keys != 0 || !is_exact || firsts.iter().any(is_named) {
                return false;
            }
        }
        // The walk ends at the declaration of the name, where `isReachableFlowNode` continues.
        let mut ends_at_declaration = false;
        // Every path ends at a start, with `initialType`.
        let starts_as_declared = |c: &Self| {
            start == Start::Known
                || start == Start::Unsettled && c.assumes_initialized(file, e, declared)
        };
        let is_plain = if !path.is_empty() {
            ends_at_declaration = matches!(root, Root::Symbol(s)
                if bound.symbol(s).decls.iter().any(|d| matches!(d, Decl::Var(_))));
            start == Start::Known
        } else if let Root::Symbol(s) = root {
            match bound.symbol(s).decls[..] {
                // `isAlias`: assumed to be initialized at the start of the file.
                [
                    Decl::ImportDefault(_)
                    | Decl::ImportNamespace(_)
                    | Decl::ImportSpec(_)
                    | Decl::ImportEquals(_),
                ] => true,
                [Decl::Param(pat)] => {
                    matches!(bound.pat_parent[pat.idx()], PatParent::Param(p) if hir[p].default.is_none())
                }
                [Decl::Var(_)] => match self.root_declaration(file, s) {
                    PatParent::Var(d) => {
                        let stmt = bound.var_stmt[d.idx()];
                        let parent = match stmt.some() {
                            Some(stmt) => bound.parent_of_stmt(stmt),
                            None => Parent::None,
                        };
                        // What `e` has to come after for every backward path to reach the
                        // declaration: the initializer of a `let`, `const` or `using` in a
                        // statement list (not in a `case`, nor `if (a) const b = 1`, which is an
                        // error but parses), or what a loop iterates over.
                        let after = match parent {
                            Parent::Stmt(owner) => match hir[owner].kind {
                                StmtKind::Block(_) | StmtKind::With { .. } => hir[d].init,
                                StmtKind::ForIn { left, expr, .. }
                                | StmtKind::ForOf { left, expr, .. }
                                    if left == stmt =>
                                {
                                    expr
                                }
                                _ => ExprId::NONE,
                            },
                            Parent::FnBody(_) | Parent::File | Parent::Module(_) => hir[d].init,
                            _ => ExprId::NONE,
                        };
                        if after.is_none() {
                            // `declare const x: T`, `let x: T`, `catch (x)`: no node declares it.
                            hir[d].init.is_none() && starts_as_declared(self)
                        } else {
                            // The assigned type narrows a union, unless it is the declared type.
                            ends_at_declaration = hir[d].kind != VarKind::Var
                                && e.0 > after.0
                                && (!self.is_union(declared)
                                    || after == hir[d].init
                                        && bound.pat_symbol[hir[d].pat.idx()] == s
                                        && self.cached_type_of_expr(file, after) == Some(declared));
                            ends_at_declaration
                        }
                    }
                    _ => false,
                },
                _ => false,
            }
        } else {
            starts_as_declared(self)
        };
        if !is_plain || is_assigned_primitive && !ends_at_declaration {
            return false;
        }
        let paths = if ends_at_declaration {
            Paths::ToDeclaration
        } else {
            Paths::First
        };
        let known = self.flow_memo.known_calls_before(flow, paths);
        let calls = match self.flow_memo.is_up_to_date(file, known.unsettled) {
            true => known,
            false => self.calls_before(file, flow, paths),
        };
        if !matches!(calls.unsettled, 0 | NEVER_RETURNS) {
            return false;
        }
        let hit = calls.asserted.0 & about.0;
        let memo = &self.flow_memo;
        let is_asserted = |first: &u32| is_hit(hit, first) && memo.may_be_asserted((key, *first));
        hit == 0 || hit & keys == 0 && !firsts.iter().any(is_asserted)
    }

    /// The `checkIdentifier` loop that moves `flowContainer` out of the functions that close over
    /// the variable `e` refers to.
    fn crossing_of_identifier(
        &mut self,
        file: FileId,
        e: ExprId,
        sym: Sym,
        declared: TypeId,
    ) -> Crossing {
        let bound = self.bound(file);
        let s = bound.symbol_of_expr(e);
        if s.is_none() {
            // `isConstantVariable(localOrExportSymbol)`: nothing in the file binds the name, so
            // `declarationContainer` is none of the containers of `e`.
            let flags = self.files().flags(sym);
            let is_constant_variable =
                flags.intersects(SymFlags::VARIABLE) && flags.contains(SymFlags::CONST);
            if is_constant_variable && declared != self.auto_array_type {
                return Crossing::Yes;
            }
            // `isParameterOrMutableLocalVariable(symbol) && isPastLastAssignment(symbol, e)`: the
            // assignments are those of the file that declares it, and their position is compared
            // with that of `e` in this file.
            if let Some((decl_file, Decl::Var(pat))) = self.files().value_declaration(sym) {
                let symbol = self.bound(decl_file).pat_symbol[pat.idx()];
                if symbol.is_some()
                    && self.is_parameter_or_mutable_local_variable(decl_file, symbol)
                {
                    let last = self.last_assignment_pos_of_global(decl_file, symbol, pat);
                    let pos = self.end_of_token_before(file, self.hir(file)[e].pos);
                    if last == 0 || last < pos {
                        return Crossing::Yes;
                    }
                }
            }
            return Crossing::No;
        }
        let flags = bound.symbol(s).flags;
        if flags.contains(SymFlags::CONST) && declared != self.auto_array_type {
            Crossing::UpToDeclaration(s, e)
        } else if !flags.intersects(SymFlags::VARIABLE) {
            Crossing::No
        } else {
            // FOR SPEED: evaluated when a walk reaches the start of a function.
            Crossing::PastLastAssignment(s, e)
        }
    }

    /// `lastAssignmentPos` of a `let` in a `declare global { }` in `declaring`.
    /// `markNodeAssignments` resolves each assigned name, so it also finds the file's assignments
    /// that the binder left without a symbol.
    fn last_assignment_pos_of_global(
        &self,
        declaring: FileId,
        symbol: SymbolId,
        pat: PatId,
    ) -> u32 {
        let (hir, bound) = (self.hir(declaring), self.bound(declaring));
        let name = bound.symbol(symbol).name;
        let declaring_function = function_or_source_file_of(hir, hir.node(pat));
        let mut last = self.last_assignment_pos(declaring, symbol);
        for &(target, _) in bound.free_idents.iter() {
            if matches!(hir[target].kind, ExprKind::Ident(it) if it == name)
                && bound.get_assignment_target_kind(hir, target) != AssignmentKind::None
            {
                let referencing_function = function_or_source_file_of(hir, hir.node(target));
                last = last.max(if referencing_function == declaring_function {
                    self.extend_assignment_position(declaring, target, hir[pat].pos)
                } else {
                    u32::MAX
                });
            }
        }
        last
    }

    /// `start` describes `initialType`, and `Known` means `declared`. `name_crossing` describes
    /// `flowContainer`, if `e` is a name.
    fn flow_type_of(
        &mut self,
        file: FileId,
        e: ExprId,
        declared: TypeId,
        start: Start,
        name_crossing: Crossing,
    ) -> TypeId {
        if !self.flow_analysis_disabled.is_empty() && self.flow_analysis_disabled.contains(&file) {
            cold_path();
            return TypeId::ERROR;
        }
        if !self.flow_memo.too_deep_since.is_empty() {
            cold_path();
            let body = (file, self.enclosing_fn_of_expr(file, e));
            let first = self.flow_memo.too_deep_since.get(&body);
            if first.is_some_and(|&first| first <= self.hir(file)[e].pos) {
                self.disable_flow_analysis(file);
                return TypeId::ERROR;
            }
        }
        let bound = self.bound(file);
        let flow = bound.flow_of_expr(e);
        // `getTypeAtFlowNode`: an unreachable flow node has `convertAutoToAny(declaredType)`.
        if flow == UNREACHABLE {
            cold_path();
            return self.convert_auto_to_any(declared);
        }
        // FOR SPEED: a name or `this` only becomes a `Reference` if it's walked.
        let root = match self.hir(file)[e].kind {
            ExprKind::Ident(name) => self.root_of_identifier(file, e, name),
            ExprKind::This => Root::This,
            _ => Root::Other,
        };
        if root != Root::Other && self.is_never_narrowed(file, e, root, &[], declared, start) {
            return declared;
        }
        // So does `a.b.c`. Of a path of names, `is_never_narrowed` reads only the first.
        let dotted = self.root_and_first_name(file, e);
        if let Some((root, first)) = &dotted
            && self.is_never_narrowed(file, e, *root, std::slice::from_ref(first), declared, start)
        {
            return declared;
        }
        let mut reference = self.reference_of(file, e);
        if self.reads_types_alone
            && start == Start::Known
            && !self.is_automatic_type(declared)
            && self.has_step_that_matches_nothing(&reference)
        {
            return declared;
        }
        if root == Root::Other
            && dotted.is_none()
            && reference.unresolved.get() == 0
            && self.is_never_narrowed(file, e, reference.root, &reference.path, declared, start)
        {
            return declared;
        }
        let is_automatic = self.is_automatic_type(declared);
        let crossing = if !reference.path.is_empty() {
            // `getTypeAtFlowNode` stops at the start of a function for a property or element access
            // expression. `a.b` in `typeof a.b` is a qualified name, and continues.
            if bound.is_in_type_query(e) {
                reference.accesses = 0;
                Crossing::Yes
            } else {
                Crossing::No
            }
        } else {
            name_crossing
        };
        let mut initial = declared;
        // `removeOptionalityFromDeclaredType`: `(x: T | undefined = d)` starts without `undefined`.
        if self.p.files.options.strict_null_checks
            && reference.path.is_empty()
            && let Root::Symbol(s) = reference.root
            && bound.symbol(s).flags.contains(SymFlags::PARAMETER)
            && let Some(pat) = self.name_of_value_declaration(file, s)
            && let PatParent::Param(p) = bound.pat_parent[pat.idx()]
            && self.hir(file)[p].default.is_some()
            && self.has_type_facts(declared, facts::IS_UNDEFINED)
            && !self.parameter_initializer_contains_undefined(file, p, pat)
        {
            initial = self.type_with_facts(declared, facts::NE_UNDEFINED);
        }
        let mut walk = Walk::new(reference, declared, initial, crossing);
        // `isAutomaticTypeInNonNull`
        if start == Start::Unassigned || is_automatic && self.is_operand_of_non_null(file, e) {
            self.start_unassigned(&mut walk);
        } else {
            walk.start = start;
        }
        let ty = self.get_flow_type_of_reference(&mut walk, flow);
        // `checkIdentifier`, `isAutomaticTypeInNonNull`
        if is_automatic && self.is_operand_of_non_null(file, e) {
            return self.non_nullable(ty);
        }
        ty
    }

    /// `c.flowAnalysisDisabled = true`, for the references in `file`.
    pub(crate) fn disable_flow_analysis(&mut self, file: FileId) {
        if !self.flow_analysis_disabled.contains(&file) {
            self.flow_analysis_disabled.push(file);
        }
    }

    /// `getFlowTypeOfReferenceEx`, once the `FlowState` is set up.
    fn get_flow_type_of_reference(&mut self, walk: &mut Walk, flow: FlowId) -> TypeId {
        let (file, e, declared) = (walk.reference.file, walk.reference.at, walk.declared);
        if !self.flow_analysis_disabled.is_empty() && self.flow_analysis_disabled.contains(&file) {
            cold_path();
            return TypeId::ERROR;
        }
        self.flow_invocation_count += 1;
        let outer = std::mem::replace(&mut self.walk_declared, declared);
        let is_name = walk.reference.path.is_empty() && walk.reference.has_key();
        let begun = (is_name && self.is_automatic_type(declared)).then(|| self.begin_memoizable());
        let is_kept = self.reads_types_alone
            && self.flow_memo.far_walk != Some(u32::MAX)
            && walk.reference.is_plain_chain();
        if begun.is_some() || is_kept {
            walk.marks = Some(self.marks_of_walk());
        }
        let mut evolved = self.flow_type(walk, flow);
        if walk.too_deep && walk.may_be_too_deep {
            cold_path();
            if !self.reads_types_alone {
                self.flow_memo.far_short_cuts_get_too_deep_in = Some(file);
            }
            walk.start_over(true);
            evolved = self.flow_type(walk, flow);
        }
        if evolved.incomplete && !walk.too_deep && walk.steps < MAX_STEPS {
            evolved = self.retry_incomplete_flow_type(walk, flow, evolved);
        }
        if let Some(begun) = begun {
            self.end_memoizable(begun);
        }
        self.walk_declared = outer;
        // The walk that completes a loop continues with the entries its back edges left in
        // `sharedFlows`. The next walk finds the loop in `flowLoopCache` and may compute a
        // different type. Results derived from this walk's type stay in `flowTypeCache`, or are
        // stored for the check in progress only.
        let depth = self.flow_type_cache.depth;
        self.flow_memo.incomplete_walks += u64::from(evolved.incomplete);
        if evolved.incomplete && (depth == usize::MAX || !self.is_flow_loop_visible(depth)) {
            for at in (0..self.stack.len()).rev() {
                match self.stack[at] {
                    Query::Expr(file, e) => self.note_checked_with_incomplete_walk(file, e),
                    // `checkObjectLiteral` checks every member each time.
                    Query::LiteralProp(..) => {}
                    _ => break,
                }
            }
        } else if evolved.incomplete {
            self.taint_from(depth);
        }
        let evolved = evolved.ty;
        // errorType, and `reportFlowControlError`
        if walk.too_deep {
            cold_path();
            self.disable_flow_analysis(file);
            self.report_flow_control_error(&walk.reference);
            if self.reads_types_alone && e.is_some() {
                let (body, at) = (
                    (file, self.enclosing_fn_of_expr(file, e)),
                    self.hir(file)[e].pos,
                );
                let first = self.flow_memo.too_deep_since.entry(body).or_insert(at);
                *first = at.min(*first);
            }
            return evolved;
        }
        if walk.steps >= MAX_STEPS {
            cold_path();
            return declared;
        }
        // An operation that adds elements to an evolving array sees `autoArrayType`, whatever its
        // element type is at that point.
        let result = if matches!(self.data(evolved), TypeData::EvolvingArray(_))
            && e.is_some()
            && self.is_evolving_array_operation_target(file, e)
        {
            self.auto_array_type
        } else {
            let evolved = match walk.unmade {
                Some(elements) => self.evolving_array_with(elements),
                None => evolved,
            };
            self.finalize_evolving_array(evolved)
        };
        // `x!` where `x` has been narrowed to only the types that `!` removes.
        if result == TypeId::UNREACHABLE_NEVER
            || e.is_some()
                && !result.is_never()
                && self.is_operand_of_non_null(file, e)
                && self
                    .type_with_facts(result, facts::NE_UNDEFINED_OR_NULL)
                    .is_never()
        {
            return declared;
        }
        result
    }

    /// `walk` found the incomplete type `found` at `flow`. If no loop is in progress, the walk reached some node on two paths,
    /// and the second one got the type that `sharedFlows` recorded for the node while the walk followed a loop's back edge.
    /// That loop is in `flowLoopCache` now, so the next walk doesn't follow its back edges and may get another type.
    #[cold]
    #[inline(never)]
    fn retry_incomplete_flow_type(
        &mut self,
        walk: &mut Walk,
        flow: FlowId,
        found: FlowType,
    ) -> FlowType {
        let file = walk.reference.file;
        if !self.answers_lowering && self.task.file.is_none_or(|it| it == file) {
            return found;
        }
        let innermost = self.flow_loops.last().map(|pushed| pushed.5);
        if innermost.is_some_and(|depth| self.is_flow_loop_visible(depth)) {
            return found;
        }
        let is_checked_first = self.task.commits()
            && !self.task.was_discarded()
            && (self.task.file)
                .is_some_and(|it| it != file && self.is_checked_no_later_than(file, it));
        if !self.answers_lowering && !is_checked_first {
            return found;
        }
        walk.start_over(walk.is_exact);
        let again = self.flow_type(walk, flow);
        if self.answers_lowering || self.task.is_trusted_about_every_cycle() || walk.too_deep {
            return again;
        }
        // The check of `file` gets the type of the next walk, unless it requests this reference's type before it gets to the loop.
        let made = match walk.unmade {
            Some(elements) => self.evolving_array_with(elements),
            None => again.ty,
        };
        if made != found.ty {
            self.task.discard_unless_first(|| false);
        }
        again
    }

    /// `getFlowTypeOfDestructuring` for a binding pattern element that isn't a rest element.
    /// `const { a } = o.p`: `a` has the narrowed type of `o.p.a` at that point. A rest element
    /// above it contributes its name or index like any other element
    /// (`getDestructuringPropertyName`).
    pub(super) fn narrow_destructured(
        &mut self,
        file: FileId,
        pat: PatId,
        declared: TypeId,
    ) -> TypeId {
        let (hir, bound) = (self.hir(file), self.bound(file));
        // Innermost first.
        let mut names: SmallVec<[Atom; 4]> = SmallVec::new();
        let mut at = pat;
        let init = loop {
            let name = match bound.pat_parent[at.idx()] {
                PatParent::Prop(parent, p) => {
                    at = parent;
                    self.literal_property_name_text(file, hir[p].key, hir[p].key_pos)
                }
                PatParent::Elem(parent, e) => {
                    let PatKind::Array(elems) = hir[parent].kind else {
                        return declared;
                    };
                    at = parent;
                    Some(self.number_name((e.0 - elems.start) as f64))
                }
                PatParent::Var(d) => break hir[d].init,
                _ => return declared,
            };
            let Some(name) = name else { return declared };
            names.push(name);
        };
        self.with_flow_loops_visible(|c| c.narrow_path_of(file, init, &names, declared))
    }

    /// `getFlowTypeOfDestructuring` for `e`, an element of an array literal or a property value of
    /// an object literal that is an assignment target, including its default. `({ a } = o.p)`: `a`
    /// is assigned the narrowed type of `o.p.a` at that point.
    pub(super) fn narrow_destructured_assignment(
        &mut self,
        file: FileId,
        e: ExprId,
        mut index_in_list: Option<usize>,
        declared: TypeId,
    ) -> TypeId {
        let (hir, bound) = (self.hir(file), self.bound(file));
        // Innermost first.
        let mut names: SmallVec<[Atom; 4]> = SmallVec::new();
        let mut at = e;
        // `getParentElementAccess`. It uses a literal's direct syntactic parent, so a parenthesized
        // literal has no parent it recognizes.
        let init = loop {
            if !names.is_empty() && is_parenthesized(hir, at) {
                return declared;
            }
            let name = match bound.parent_of_expr(at) {
                Parent::Prop(p) if hir[p].kind != PropKind::Spread => {
                    at = bound.prop_owner[p.idx()];
                    self.literal_property_name_text(file, hir[p].key, hir[p].pos)
                }
                Parent::Expr(x) => match hir[x].kind {
                    ExprKind::Array(items) => {
                        let known = index_in_list.take();
                        let Some(index) =
                            known.or_else(|| hir.ids(items).position(|item| item == at))
                        else {
                            return declared;
                        };
                        at = x;
                        Some(self.number_name(index as f64))
                    }
                    // The outermost literal: the right-hand side of its assignment, which may be
                    // the default of an element.
                    ExprKind::Assign {
                        op: None,
                        target,
                        value,
                    } if !names.is_empty() && target == at => break value,
                    _ => return declared,
                },
                _ => return declared,
            };
            let Some(name) = name else { return declared };
            names.push(name);
        };
        self.narrow_path_of(file, init, &names, declared)
    }

    /// `getSyntheticElementAccess`, then `getFlowTypeOfReference` of the result. Returns the
    /// narrowed type of `init.a.b`, declared as `declared`, at `init`'s position. `names` is `b`,
    /// `a`: innermost first.
    fn narrow_path_of(
        &mut self,
        file: FileId,
        init: ExprId,
        names: &[Atom],
        declared: TypeId,
    ) -> TypeId {
        // A parenthesized expression has no flow node, and neither does a call or a comma
        // expression.
        if init.is_none()
            || is_parenthesized(self.hir(file), init)
            || declared == TypeId::UNRESOLVED
        {
            return declared;
        }
        let flow = self.bound(file).flow_of_expr(init);
        if flow == UNREACHABLE {
            return declared;
        }
        let mut reference = self.reference_of(file, init);
        let steps = names.iter().rev().map(|&name| Step::from_name(name));
        reference.path.extend(steps);
        reference.accesses += names.len();
        // It doesn't occur in the source. Its parent is in the declaration or the assignment that
        // `init` is in.
        (reference.at, reference.node) = (ExprId::NONE, self.hir(file).node(init));
        let mut walk = Walk::new(reference, declared, declared, Crossing::No);
        self.get_flow_type_of_reference(&mut walk, flow)
    }

    /// True if `this.name` or `this[k]`, declared as `declared`, has been assigned by the end of
    /// the constructor `func`.
    pub(super) fn is_assigned_in_constructor(
        &mut self,
        file: FileId,
        func: FnId,
        key: AccessKey,
        declared: TypeId,
    ) -> bool {
        let exit = self.bound(file).exit_of(func);
        if exit.is_none() {
            return false;
        }
        if exit == UNREACHABLE {
            return true;
        }
        let initial = self.optional(declared);
        let path = smallvec![match key {
            AccessKey::Name(name) => Step::from_name(name),
            AccessKey::Variable(variable) => Step {
                name: std::cell::Cell::new(AccessedName::None),
                variable,
            },
        }];
        let constructor = self.hir(file).node(func);
        let reference = Reference::synthetic(file, Root::This, path, constructor);
        let mut walk = Walk::new(reference, declared, initial, Crossing::No);
        let ty = self.get_flow_type_of_reference(&mut walk, exit);
        !self.contains_undefined(ty)
    }

    /// `getFlowTypeInConstructor`, and one iteration of `getFlowTypeInStaticBlocks`'s loop. Returns
    /// the type assigned to the untyped property `name` by the end of the constructor or static
    /// block `func`, or `None` if that isn't a usable type. `initial` is the type
    /// `getFlowTypeOfProperty` starts from: the property's type in the base class, else
    /// `undefined`. `value_declaration` is `symbol.ValueDeclaration`.
    pub(super) fn flow_type_in_constructor_from(
        &mut self,
        file: FileId,
        func: FnId,
        name: Atom,
        initial: TypeId,
        value_declaration: UntypedProperty,
    ) -> Option<TypeId> {
        let exit = self.bound(file).exit_of(func);
        if exit.is_none() {
            return None;
        }
        let (path, parent) = (smallvec![Step::from_name(name)], self.hir(file).node(func));
        let mut reference = Reference::synthetic(file, Root::This, path, parent);
        reference.infers_property = matches!(value_declaration, UntypedProperty::Member(_));
        let mut walk = Walk::new(reference, TypeId::AUTO, initial, Crossing::No);
        let ty = self.get_flow_type_of_reference(&mut walk, exit);
        if self.module_options(file).no_implicit_any && self.is_automatic_type(ty) {
            let at = self.span_of_untyped_property(file, value_declaration);
            // `symbolToString`
            let symbol_text = match value_declaration {
                UntypedProperty::Member(_) => self.source_text(file, at.1, at.2),
                UntypedProperty::Assignment(_) => self.atom_text(name),
            };
            self.error_at(at, 7008, &[Arg::Bytes(&symbol_text), Arg::Type(ty)]);
        }
        if self.is_every_type_nullable(ty) {
            return None;
        }
        Some(self.convert_auto_to_any(ty))
    }

    /// `getFlowTypeOfProperty`. Returns the flow type of `e`, an access to a property whose
    /// declared type is `autoType` in the constructor enclosing `e`. `initial` is the property's
    /// type in the base class, else `undefined`.
    pub(super) fn flow_type_of_property(
        &mut self,
        file: FileId,
        e: ExprId,
        initial: TypeId,
    ) -> TypeId {
        let flow = self.bound(file).flow_of_expr(e);
        // `getFlowNodeOfNode(reference) == nil`: `declaredType`. `expr_flow` has the unreachable
        // node for that too.
        if flow == UNREACHABLE
            && !self.flow_analysis_disabled.contains(&file)
            && !is_narrowable_reference(self.hir(file), e)
        {
            return TypeId::AUTO;
        }
        let reference = self.reference_of(file, e);
        let mut walk = Walk::new(reference, TypeId::AUTO, initial, Crossing::No);
        self.get_flow_type_of_reference(&mut walk, flow)
    }

    /// `t == c.autoType || t == c.autoArrayType`
    pub(super) fn is_automatic_type(&self, ty: TypeId) -> bool {
        ty == TypeId::AUTO || ty == self.auto_array_type
    }

    /// `convertAutoToAny`
    pub(super) fn convert_auto_to_any(&mut self, ty: TypeId) -> TypeId {
        if ty == TypeId::AUTO {
            TypeId::ANY
        } else if ty == self.auto_array_type {
            self.array_of(TypeId::ANY)
        } else {
            ty
        }
    }

    /// `markNodeAssignmentsWorker`: a symbol named by `export { x }` may be assigned at any time,
    /// as far as this file can tell.
    fn is_marked_by_export_specifier(&self, file: FileId, symbol: SymbolId) -> bool {
        let (hir, bound, files) = (self.hir(file), self.bound(file), self.files());
        let name = bound.symbol(symbol).name;
        hir.exports.iter().enumerate().any(|(i, export)| {
            !export.has_module_specifier
                && !export.type_only
                && (export.items.iter()).any(|s| hir[s].local == name && !hir[s].type_only)
                && files.resolve_name(file, bound.export_scope[i], name, SymFlags::VALUE)
                    == Some(files.sym(file, symbol))
        })
    }

    /// `lastAssignmentPos` of a parameter or mutable local variable, as `markNodeAssignments` leaves
    /// it when it walks the function that declares the variable. 0 means the walk finds no
    /// assignment. `u32::MAX` is `math.MaxInt32`.
    ///
    /// tsc also walks a function below a node that no walk enters, such as the function in
    /// `enum E { A = (function () {})() }`, if it gets there before it has walked an enclosing
    /// function. That depends on the order of the checks, and isn't done here.
    fn last_assignment_pos(&self, file: FileId, symbol: SymbolId) -> u32 {
        let known = &self.flow_memo.last_assignment_positions;
        if let Some(&known) = known.borrow().get(&(file, symbol)) {
            return known;
        }
        let position = self.find_last_assignment_pos(file, symbol);
        known.borrow_mut().insert((file, symbol), position);
        position
    }

    /// Computes `last_assignment_pos`.
    fn find_last_assignment_pos(&self, file: FileId, symbol: SymbolId) -> u32 {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let Some(pat) = self.name_of_value_declaration(file, symbol) else {
            return 0;
        };
        if self.is_marked_by_export_specifier(file, symbol) {
            return u32::MAX;
        }
        let assignments = bound.assignments_to(symbol);
        if assignments.is_empty() {
            return 0;
        }
        let declaring_function = function_or_source_file_of(hir, hir.node(pat));
        let mut last = ExprId::NONE;
        for &(_, assignment) in assignments {
            let node = hir.node(assignment);
            match is_marked_in_nested_function(hir, declaring_function, node) {
                None => {}
                Some(true) => return u32::MAX,
                Some(false) => last = assignment,
            }
        }
        (last.some()).map_or(0, |last| {
            self.extend_assignment_position(file, last, hir[pat].pos)
        })
    }

    /// `isSymbolAssignedDefinitely`. `+=` and `++` modify a value. They don't initialize one.
    pub(super) fn is_symbol_assigned_definitely(&self, file: FileId, symbol: SymbolId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let Some(pat) = self.name_of_value_declaration(file, symbol) else {
            return false;
        };
        let assignments = bound.assignments_to(symbol);
        if assignments.is_empty() {
            return false;
        }
        let declaring_function = function_or_source_file_of(hir, hir.node(pat));
        assignments.iter().any(|&(_, assignment)| {
            let node = hir.node(assignment);
            bound.get_assignment_target_kind(hir, assignment) == AssignmentKind::Definite
                && is_marked_in_nested_function(hir, declaring_function, node).is_some()
        })
    }

    /// `isParameterOrMutableLocalVariable(symbol) && isPastLastAssignment(symbol, e)`
    pub(super) fn is_past_last_assignment(
        &mut self,
        file: FileId,
        symbol: SymbolId,
        e: ExprId,
    ) -> bool {
        if !self.is_parameter_or_mutable_local_variable(file, symbol) {
            return false;
        }
        let last = self.last_assignment_pos(file, symbol);
        let hir = self.hir(file);
        let pos = match hir.is_in_copied_factory(last) {
            true => hir[e].pos,
            false => hir.position_of_evaluation(hir[e].pos),
        };
        last == 0 || last < self.end_of_token_before(file, pos)
    }

    /// `extendAssignmentPosition`. Only a statement moves the position, and the first statement
    /// around the function that declares the variable ends the climb.
    fn extend_assignment_position(&self, file: FileId, node: ExprId, declaration: u32) -> u32 {
        let hir = self.hir(file);
        // `node.Pos()`: 0 for the first token of the file.
        let mut pos = self.end_of_token_before(file, hir[node].pos);
        let mut at = hir.parent(hir.node(node));
        while at.is_some() {
            if let NodeData::Stmt(stmt) = hir.data(at) {
                if hir[stmt].start <= declaration {
                    return pos;
                }
                if matches!(
                    hir.kind(at),
                    Kind::VariableStatement
                        | Kind::ExpressionStatement
                        | Kind::IfStatement
                        | Kind::DoStatement
                        | Kind::WhileStatement
                        | Kind::ForStatement
                        | Kind::ForInStatement
                        | Kind::ForOfStatement
                        | Kind::WithStatement
                        | Kind::SwitchStatement
                        | Kind::TryStatement
                        | Kind::ClassDeclaration
                ) {
                    pos = hir[stmt].loc.end;
                }
            }
            at = hir.parent(at);
        }
        pos
    }

    fn evolving_array(&mut self, element: TypeId) -> TypeId {
        self.intern(TypeData::EvolvingArray(element))
    }

    /// `finalizeEvolvingArrayType`, `createFinalArrayType`
    #[inline(always)]
    fn finalize_evolving_array(&mut self, ty: TypeId) -> TypeId {
        match *self.data(ty) {
            TypeData::EvolvingArray(element) => self.final_array_type(ty, element),
            _ => ty,
        }
    }

    /// `createFinalArrayType` for the evolving array type `ty`, whose element type is `element`.
    #[inline(never)]
    fn final_array_type(&mut self, ty: TypeId, element: TypeId) -> TypeId {
        if element.is_never() {
            return self.auto_array_type;
        }
        if !self.is_union(element) {
            return self.array_of(element);
        }
        if let Some(&known) = self.flow_memo.final_array_types.get(&ty) {
            return known;
        }
        let scope = self.begin_scope();
        let parts = self.parts(element);
        let element = self.union_reduced(parts);
        let result = self.array_of(element);
        if self.end_scope_by_counters(scope).is_ok() {
            self.flow_memo.final_array_types.insert(ty, result);
        }
        result
    }

    /// Returns the type at a join of control flow paths. Evolving arrays stay evolving if all the
    /// types are evolving arrays. A type that isn't part of the reference's initial type was
    /// introduced by `instanceof`, `in` or a type guard, and is removed again where it joins a type
    /// it's a subtype of.
    fn union_or_evolving(&mut self, types: &[TypeId], walk: &mut Walk) -> TypeId {
        if types.len() < 2 {
            return self.union_or_evolving_with(types, Join::Literal);
        }
        let initial = self.initial_of(walk);
        let are_subsets = types.iter().all(|&t| {
            t == initial
                || t.is_never()
                || self.is_union(initial) && self.is_type_subset_of_union(t, initial)
        });
        match are_subsets {
            true => self.union_or_evolving_with(types, Join::Literal),
            false => self.union_or_evolving_with(types, Join::Subtype),
        }
    }

    /// `getUnionOrEvolvingArrayType`
    fn union_or_evolving_with(&mut self, types: &[TypeId], join: Join) -> TypeId {
        if let [only] = *types
            && !matches!(
                self.data(only),
                TypeData::Union(_) | TypeData::EvolvingArray(_)
            )
        {
            return only;
        }
        if !types
            .iter()
            .any(|&t| matches!(self.data(t), TypeData::EvolvingArray(_)))
        {
            let union = match join {
                Join::Literal => self.union(types),
                Join::Subtype => self.union_reduced(types),
            };
            let union = self.recombine_unknown_type(union);
            // The union of all the members of the declared type is the declared type. A fresh
            // `true` or `false` that an assignment left isn't a member of it.
            if union != self.walk_declared && self.have_same_members(union, self.walk_declared) {
                return self.walk_declared;
            }
            return union;
        }
        let mut elements = Vec::with_capacity(types.len());
        for &t in types {
            match *self.data(t) {
                TypeData::EvolvingArray(element) => elements.push(element),
                _ if t.is_never() => {}
                // Not `isEvolvingArrayTypeList`: the union of the finalized types.
                _ => {
                    let types: Vec<TypeId> = types
                        .iter()
                        .map(|&t| self.finalize_evolving_array(t))
                        .collect();
                    return self.union_or_evolving_with(&types, join);
                }
            }
        }
        let element = self.union(&elements);
        self.evolving_array(element)
    }

    /// `isEvolvingArrayOperationTarget`: `x` in `x.length`, `x.push(v)`, `x.unshift(v)`, `x[n] = v`.
    fn is_evolving_array_operation_target(&mut self, file: FileId, e: ExprId) -> bool {
        let hir = self.hir(file);
        let bound = self.bound(file);
        // `getReferenceRoot`: `(x = [], x).push(v)`
        let mut root = e;
        let parent = loop {
            let Parent::Expr(parent) = bound.parent_of_expr(root) else {
                return false;
            };
            match hir[parent].kind {
                ExprKind::Assign {
                    op: None, target, ..
                } if target == root => root = parent,
                ExprKind::Binary {
                    op: BinOp::Comma,
                    right,
                    ..
                } if right == root => root = parent,
                _ => break parent,
            }
        };
        // Only the direct syntactic parent of `x.push` and `x[n]` counts. `(x.push)(v)` and
        // `(x[n]) = v` don't qualify.
        match hir.checked_kind(parent) {
            ExprKind::Dot { obj, name, .. } if obj == root => {
                name == known::length
                    || (name == known::push || name == known::unshift)
                        && !is_parenthesized(hir, parent)
                        // A call that contains it, even as an argument.
                        && matches!(bound.parent_of_expr(parent), Parent::Expr(call) if matches!(hir[call].kind, ExprKind::Call(_)))
            }
            ExprKind::Index { obj, index, .. } if obj == root => {
                let Parent::Expr(assign) = bound.parent_of_expr(parent) else {
                    return false;
                };
                if is_parenthesized(hir, parent)
                    || !matches!(hir[assign].kind, ExprKind::Assign { op: None, target, .. } if target == parent)
                    || self.is_definite_assignment_target(file, assign)
                {
                    return false;
                }
                // `isTypeAssignableToKind(.., NumberLike)`
                let index = self.get_type_of_expression(file, index);
                self.is_assignable(index, TypeId::NUMBER)
            }
            _ => false,
        }
    }

    /// Returns what `getContextFreeTypeOfExpression` returns for the call `e` if nothing has
    /// resolved the call, or the calls inside it, before. (`e`'s contextual type also applies to a
    /// call in its arguments if a type parameter carries it there.) A tool that asks before it
    /// checks the file gets that answer. Here the file is checked first, so the stored signatures
    /// were inferred with the call's contextual type. None of this computation is cached.
    pub(super) fn context_free_type_of_freshly_resolved_call(
        &mut self,
        file: FileId,
        e: ExprId,
    ) -> TypeId {
        self.check_afresh(file, e, |c| {
            let mode = CheckMode::SKIP_CONTEXT_SENSITIVE;
            c.check_expression_with_contextual_type(file, e, TypeId::ANY, None, mode)
        })
    }

    /// The type that `e` would have in a place where `contextual_type` is expected, computed as if nothing had resolved
    /// the calls in `e`. None of it is cached. A function in `e` keeps the parameter types that it already has.
    pub(super) fn type_of_expression_in_context(
        &mut self,
        file: FileId,
        e: ExprId,
        contextual_type: Option<TypeId>,
    ) -> TypeId {
        self.check_afresh(file, e, |c| {
            c.push_contextual_type(file, e, contextual_type, false);
            let expected = contextual_type.unwrap_or(TypeId::ANY);
            let mode = CheckMode::empty();
            let ty = c.check_with_inference_context(file, e, expected, None, mode, |c, mode| {
                c.check_expression_ex(file, e, mode)
            });
            c.pop_contextual_type();
            ty
        })
    }

    fn check_afresh(
        &mut self,
        file: FileId,
        e: ExprId,
        check: impl FnOnce(&mut Self) -> TypeId,
    ) -> TypeId {
        let reported = self.reported.len();
        let level = self.inference_contexts.len() + 1;
        let outer = std::mem::replace(&mut self.context_free_level, level);
        let range = (file, self.hir(file)[e].pos, self.end_of_expr(file, e));
        let outer_range = self.calls_to_resolve_afresh.replace(range);
        let outer_resolved = std::mem::take(&mut self.calls_resolved_afresh);
        let (ty, _) = self.run_memoizable(check);
        self.calls_to_resolve_afresh = outer_range;
        self.calls_resolved_afresh = outer_resolved;
        self.context_free_level = outer;
        self.reported.truncate(reported);
        ty
    }

    /// `getContextFreeTypeOfExpression`. tsgo caches the first result, even one that depends on a
    /// loop's incomplete type (`Program::context_free_types_in_loops`).
    pub(super) fn context_free_type_of_expression(&mut self, file: FileId, e: ExprId) -> TypeId {
        if let Some(cached_type) = self.p.context_free_expr_types.get(&self.task, &(file, e)) {
            return cached_type;
        }
        let node = (file, self.hir(file).node(e));
        if let Some(cached_type) = self.p.context_free_types_in_loops.get(&self.task, &node) {
            self.flow_memo.reads_of_types_in_loops += 1;
            self.note_type_of_unfinished_loop(file, e);
            return cached_type;
        }
        let depth = self.flow_type_cache.depth;
        let is_in_back_edge = depth != usize::MAX && self.is_flow_loop_visible(depth);
        let level = self.inference_contexts.len() + 1;
        let outer = std::mem::replace(&mut self.context_free_level, level);
        let (ty, stored) = self.with_check_in_flow_loop(file, e, |c| {
            c.run_memoizable(|c| {
                let mode = CheckMode::SKIP_CONTEXT_SENSITIVE;
                c.check_expression_with_contextual_type(file, e, TypeId::ANY, None, mode)
            })
        });
        self.context_free_level = outer;
        if let Some(stored) = stored
            && !self.is_stack_low()
        {
            (self.p.context_free_expr_types).rewrite(&self.task, (file, e), ty, stored);
        } else if is_in_back_edge && ty != TypeId::UNRESOLVED {
            let in_loops = &self.p.context_free_types_in_loops;
            in_loops.rewrite(&self.task, node, ty, Stored::new());
            self.note_type_of_unfinished_loop(file, e);
        }
        ty
    }

    /// `addEvolvingArrayElementType`. Returns the evolving array `ty` after `value` is added to it.
    /// `unmade` is to be added to `ty` before, and to the result afterwards. It stays `None` unless
    /// `delays_union`.
    fn add_evolving_element(
        &mut self,
        file: FileId,
        mut ty: TypeId,
        value: ExprId,
        unmade: &mut Option<ElementsSoFar>,
        delays_union: bool,
    ) -> TypeId {
        if !matches!(self.data(ty), TypeData::EvolvingArray(_)) {
            return ty;
        }
        let hir = self.hir(file);
        let added = match hir[value].kind {
            ExprKind::Spread(inner) => {
                let spread = self.context_free_type_of_expression(file, inner);
                self.iterated_type_of_spread(spread)
            }
            _ => self.context_free_type_of_expression(file, value),
        };
        let added = self.base_of_literal(added);
        let added = self.regular_type_of_object_literal(added);
        let parts = self.parts(added);
        let can_wait = delays_union && self.is_union_of_its_members_alone(added);
        if let Some(so_far) = unmade.take() {
            let list = &mut self.flow_memo.evolving_elements[so_far.list as usize];
            let is_last = so_far.count as usize == list.added.len();
            if is_last && (can_wait || parts.iter().all(|part| list.members.contains(part))) {
                let members = &mut list.members;
                (list.added).extend(parts.iter().filter(|&&part| members.insert(part)));
                let count = list.added.len() as u32;
                *unmade = Some(ElementsSoFar { count, ..so_far });
                return ty;
            }
            ty = self.evolving_array_with(so_far);
        }
        let TypeData::EvolvingArray(element) = *self.data(ty) else {
            return ty;
        };
        let members = self.parts(element);
        if parts.iter().all(|part| members.contains(part)) {
            return ty;
        }
        if can_wait && self.is_union_of_its_members_alone(element) {
            let mut members: FxHashSet<TypeId> = members.iter().copied().collect();
            let added: Vec<TypeId> = (parts.iter().copied())
                .filter(|&part| members.insert(part))
                .collect();
            let lists = &mut self.flow_memo.evolving_elements;
            *unmade = Some(ElementsSoFar {
                list: lists.len() as u32,
                count: added.len() as u32,
            });
            lists.push(EvolvingElements {
                base: ty,
                added,
                members,
                made: Vec::new(),
            });
            return ty;
        }
        let element = self.union(&[element, added]);
        self.evolving_array(element)
    }

    /// The references that the assignment or declaration of `target` can affect: `root` and `path`
    /// of a `RowAssignment`. An assignment to `a.b` affects `a.b` and `a.b.c`. For any other
    /// reference whose accesses all have a name, `type_at_assignment` returns `Unaffected` and
    /// resolves nothing.
    fn subject_of_assignment(&self, file: FileId, target: FlowTarget) -> Option<(u32, u32)> {
        let trees = self.trees(file);
        let (hir, bound) = (trees.hir, trees.bound);
        let declared = |pat: PatId| {
            let symbol = bound.pat_symbol[pat.idx()].some()?;
            Some((root_key(Root::Symbol(symbol)), RowAssignment::NO_PATH))
        };
        let mut at = match target {
            FlowTarget::Var(d) => {
                // See `is_for_in_over`.
                let is_of_for_in = matches!(bound.var_stmt[d.idx()].some(), Some(stmt)
                    if matches!(bound.parent_of_stmt(stmt), Parent::Stmt(owner)
                        if matches!(hir[owner].kind, StmtKind::ForIn { .. })));
                if is_of_for_in {
                    return Some((0, RowAssignment::NO_PATH));
                }
                return declared(hir[d].pat);
            }
            FlowTarget::Pat(pat) => return declared(pat),
            FlowTarget::Expr(e) => e,
        };
        // Outermost first.
        let mut names: SmallVec<[Atom; 4]> = SmallVec::new();
        let mut has_names = true;
        let root = loop {
            at = match hir.checked_kind(at) {
                ExprKind::Dot { obj, name, .. } => {
                    names.push(name);
                    obj
                }
                // `isMatchingReference` compares the names of two accesses before their objects.
                ExprKind::Index { index, .. } if Self::is_computed_key(trees, index) => {
                    return Some((0, RowAssignment::ANY_ACCESS));
                }
                ExprKind::Index { obj, index, .. } => {
                    match hir[index].kind {
                        _ if is_parenthesized(hir, index) => has_names = false,
                        ExprKind::String(name) => names.push(name),
                        ExprKind::Number(n) => {
                            names.push(self.number_name(hir.numbers[n as usize]))
                        }
                        _ => has_names = false,
                    }
                    obj
                }
                ExprKind::Ident(name) => break self.root_of_identifier(file, at, name),
                ExprKind::This => break Root::This,
                _ => return Some((0, RowAssignment::NO_PATH)),
            };
        };
        let path = if has_names {
            (names.iter().rev()).fold(RowAssignment::NO_PATH, |path, &name| {
                RowAssignment::with_name(path, name)
            })
        } else {
            RowAssignment::ANY_ACCESS
        };
        Some((root_key(root), path))
    }

    #[inline(never)]
    fn index_rows(&mut self, file: FileId) {
        let bound = self.bound(file);
        let mut rows = Rows {
            file: Some(file),
            row_of: vec![FlowId::NONE; bound.flow.len()],
            ..Rows::default()
        };
        let mut has_successor = vec![false; bound.flow.len()];
        // Plus one at the first node of each loop, minus one after the last.
        let mut nesting_changes = vec![0i32; bound.flow.len() + 1];
        for (i, &node) in bound.flow.iter().enumerate() {
            if let Flow::Loop { start, len } = node
                && let Some(last) = (bound.edges(start, len).iter().skip(1)).max_by_key(|e| e.0)
                && last.idx() > i
            {
                nesting_changes[i] += 1;
                nesting_changes[last.idx() + 1] -= 1;
            }
        }
        let mut nesting = 0;
        for (i, &node) in bound.flow.iter().enumerate() {
            nesting += nesting_changes[i];
            let at = FlowId(i as u32);
            let (Flow::Assign { before, .. }
            | Flow::ArrayMutation { before, .. }
            | Flow::Call { before, .. }) = node
            else {
                continue;
            };
            let row = match rows.row_of.get(before.idx()) {
                Some(&row)
                    if row.is_some()
                        && before.idx() < i
                        && !std::mem::replace(&mut has_successor[before.idx()], true) =>
                {
                    row
                }
                _ => at,
            };
            rows.row_of[i] = row;
            let (row, node_number) = (row.0, at.0);
            if bound.is_shared(at) {
                rows.assignments.push(RowAssignment {
                    row,
                    root: 0,
                    // A walk that starts in a loop can come back to a node it passed before the
                    // first join.
                    path: if nesting > 0 {
                        RowAssignment::NO_PATH
                    } else {
                        RowAssignment::SHARED
                    },
                    node: node_number,
                });
            }
            match node {
                Flow::Call { .. } => rows.calls.push(RowCall {
                    row,
                    node: node_number,
                }),
                Flow::Assign { target, .. } => {
                    if let Some((root, path)) = self.subject_of_assignment(file, target) {
                        rows.assignments.push(RowAssignment {
                            row,
                            root,
                            path,
                            node: node_number,
                        });
                    }
                }
                _ => {}
            }
        }
        rows.assignments.shared_sort_unstable();
        rows.calls.shared_sort_unstable();
        rows.idle_from = (0..rows.calls.len() as u32).collect();
        self.flow_memo.rows = rows;
    }

    /// FOR SPEED. Returns the nearest node at or before `flow` in its row that can affect the walk
    /// or at which the walk evaluates something, or else the node before the row. Each reference in
    /// n consecutive statements like `o.a = 1` or `list.push(x)` walks back through the ones before
    /// it. This keeps that from taking n * n steps.
    #[inline(never)]
    fn skip_unaffected_row(&mut self, walk: &Walk, flow: FlowId) -> FlowId {
        let reference = &walk.reference;
        let (file, root) = (reference.file, root_key(reference.root));
        let has_names =
            (reference.path.iter()).all(|step| matches!(step.name.get(), AccessedName::Some(_)));
        // Calls are only known to be idle in the task's file. An array mutation affects an evolving
        // array.
        if root == 0
            || !has_names
            || self.task.file != Some(file)
            || self.is_automatic_type(walk.declared)
        {
            return flow;
        }
        if self.flow_memo.rows.file != Some(file) {
            self.index_rows(file);
        }
        let Some(row) = self.flow_memo.rows.row_of[flow.idx()].some() else {
            return flow;
        };
        let (row_number, node) = (row.0, flow.0);
        let upto = RowCall {
            row: row_number,
            node,
        };
        let mut last = self.flow_memo.last_active_call(file, upto);
        let mut subjects: SmallVec<[(u32, u32); 8]> =
            smallvec![(0, RowAssignment::NO_PATH), (root, RowAssignment::NO_PATH)];
        // The second time a walk reaches a node, it uses the type in `sharedFlows`. What it would
        // find by walking on can differ: it has filled `flowLoopCache` since.
        if walk.has_passed_join || !self.flow_loops.is_empty() {
            subjects.push((0, RowAssignment::SHARED));
        }
        if !reference.path.is_empty() {
            subjects.push((0, RowAssignment::ANY_ACCESS));
            subjects.push((root, RowAssignment::ANY_ACCESS));
        }
        let mut path = RowAssignment::NO_PATH;
        for step in &reference.path {
            if let AccessedName::Some(name) = step.name.get() {
                path = RowAssignment::with_name(path, name);
                subjects.push((root, path));
            }
        }
        for (root, path) in subjects {
            last = last.max(self.flow_memo.rows.last_assignment(RowAssignment {
                row: row_number,
                root,
                path,
                node,
            }));
        }
        match (last, self.bound(file).flow[row.idx()]) {
            (Some(last), _) => FlowId(last),
            (
                None,
                Flow::Assign { before, .. }
                | Flow::ArrayMutation { before, .. }
                | Flow::Call { before, .. },
            ) => before,
            _ => flow,
        }
    }

    /// True if a union with `ty` has `ty`'s members whatever else it has, and nothing but its
    /// members depends on `ty`. Then it makes no difference whether `ty` is added to a union by
    /// itself or together with others.
    fn is_union_of_its_members_alone(&self, ty: TypeId) -> bool {
        let kinds = tf::OBJECT | tf::STRING | tf::NUMBER | tf::BIGINT | tf::ES_SYMBOL;
        (self.parts(ty).iter()).all(|&part| self.flags(part) & kinds != 0)
            && !self.has_named_unions(ty)
    }

    /// Returns the evolving array type whose element type has `elements`.
    fn evolving_array_with(&mut self, elements: ElementsSoFar) -> TypeId {
        let list = &self.flow_memo.evolving_elements[elements.list as usize];
        let after = list.made.partition_point(|made| made.0 <= elements.count);
        let (count, ty) = match after.checked_sub(1) {
            Some(last) => list.made[last],
            None => (0, list.base),
        };
        let TypeData::EvolvingArray(element) = *self.data(ty) else {
            return ty;
        };
        if count == elements.count {
            return ty;
        }
        let mut types = vec![element];
        types.extend_from_slice(&list.added[count as usize..elements.count as usize]);
        let element = self.union(&types);
        let ty = self.evolving_array(element);
        let list = &mut self.flow_memo.evolving_elements[elements.list as usize];
        list.made.insert(after, (elements.count, ty));
        ty
    }

    /// FOR SPEED. `flow_type`, for a node that may be the last one of a `finally` block. Three nodes
    /// follow that one: the block is left in the normal way, by an exception, or in the middle. It
    /// isn't shared, so in tsgo each of them walks through the block, and through the three ends of
    /// each block nested in its `try` block: 3 to the power of n walks for n blocks. What a walk
    /// finds there only depends on the labels that stand for others at the time, so it's kept for
    /// each set of those that it can reach.
    #[inline]
    fn flow_type_after_finally_block(&mut self, walk: &mut Walk, flow: FlowId) -> FlowType {
        let memo = &self.flow_memo;
        if memo.narrowing_index_file == Some(walk.reference.file)
            && !matches!(
                (memo.narrowing.finally_block_ends.first(), memo.narrowing.finally_block_ends.last()),
                (Some(&first), Some(&last)) if first <= flow.0 && flow.0 <= last
            )
        {
            return self.flow_type(walk, flow);
        }
        self.flow_type_after_listed_finally_block(walk, flow)
    }

    #[inline(never)]
    fn flow_type_after_listed_finally_block(&mut self, walk: &mut Walk, flow: FlowId) -> FlowType {
        let file = walk.reference.file;
        if walk.too_deep || self.task.file != Some(file) {
            return self.flow_type(walk, flow);
        }
        if self.flow_memo.narrowing_index_file != Some(file) {
            cold_path();
            self.index_narrowing_subjects(file);
        }
        let memo = &self.flow_memo;
        if memo
            .narrowing
            .finally_block_ends
            .binary_search(&flow.0)
            .is_err()
        {
            return self.flow_type(walk, flow);
        }
        let highest = memo.narrowing.max_antecedent[flow.idx()];
        let mut reduced = ReducedLabels::default();
        if walk.highest_reduced <= highest {
            reduced = walk.reduced_labels;
        } else if walk.reduced_out_of_order == 0 {
            for &(label, instead) in walk.reduced.iter().rev() {
                if label.0 > highest {
                    break;
                }
                reduced = reduced.with(ReducedLabels::of(label, instead));
            }
        } else {
            for (&label, &instead) in &walk.instead_of {
                if label.0 <= highest {
                    reduced = reduced.with(ReducedLabels::of(label, instead));
                }
            }
        }
        let key = (flow, reduced);
        // An invocation in tsgo may get less deep the second time, because it finds more in
        // `sharedFlows`. An exact walk only relies on the first time once tsgo would take too long.
        if (!walk.is_exact || walk.steps >= LONG_EXACT_WALK)
            && let Some(&(known, invocations)) = walk.after_finally_blocks.get(&key)
        {
            walk.may_be_too_deep = true;
            walk.deepest = walk.deepest.max(walk.depth + invocations);
            walk.reached = walk.reached.max(walk.depth + invocations);
            if walk.depth + invocations > MAX_FLOW_DEPTH {
                cold_path();
                walk.too_deep = true;
                return FlowType::new(TypeId::ERROR, false);
            }
            return known;
        }
        let root = root_key(walk.reference.root);
        let kept_key = (self.reads_types_alone
            && walk.marks.is_some()
            && !walk.is_exact
            && root != 0
            && walk.back_edges == 0
            && walk.first_label_reduced > walk.furthest())
        .then(|| (file, root, walk.reference.path_key(), key));
        if let Some(kept_key) = &kept_key
            && let Some(&known) = self.flow_memo.after_finally_blocks.get(kept_key)
            && known.declared == walk.declared
            && (self
                .flow_memo
                .references_of_kept_walks
                .get(known.reference as usize))
            .is_none_or(|kept| *kept == walk.reference)
            && self.initial_of(walk) == known.initial
        {
            walk.may_be_too_deep = true;
            walk.has_left_finally_block = true;
            walk.furthest_left_unpushed = walk.furthest_left_unpushed.max(known.furthest);
            walk.deepest = walk.deepest.max(walk.depth + known.invocations);
            walk.reached = walk.reached.max(walk.depth + known.invocations);
            if walk.depth + known.invocations > MAX_FLOW_DEPTH {
                cold_path();
                walk.too_deep = true;
                return FlowType::new(TypeId::ERROR, false);
            }
            return known.found;
        }
        let deepest_before = std::mem::take(&mut walk.deepest);
        let found = self.flow_type(walk, flow);
        let invocations = walk.deepest.saturating_sub(walk.depth);
        walk.deepest = walk.deepest.max(deepest_before);
        if !walk.too_deep && walk.steps < MAX_STEPS && !found.incomplete && walk.unmade.is_none() {
            if let Some(kept_key) = kept_key
                && !walk.is_unshareable
                && walk.back_edges == 0
                && walk.first_label_reduced > walk.furthest()
                && self.is_final_so_far(walk)
            {
                let known = KnownAfterFinallyBlock {
                    declared: walk.declared,
                    initial: self.initial_of(walk),
                    reference: match walk.reference.path.is_empty() {
                        true => u32::MAX,
                        false => self.flow_memo.keep_reference_of_walk(&walk.reference),
                    },
                    found,
                    invocations,
                    furthest: walk.furthest(),
                };
                self.flow_memo.after_finally_blocks.insert(kept_key, known);
            }
            walk.after_finally_blocks.insert(key, (found, invocations));
        }
        found
    }

    #[inline]
    fn furthest_from(&self, file: FileId, flow: FlowId) -> u32 {
        match self.flow_memo.narrowing_index_file == Some(file) {
            true => self.flow_memo.narrowing.max_antecedent[flow.idx()],
            false => u32::MAX,
        }
    }

    /// `getTypeAtFlowNode`
    fn flow_type(&mut self, walk: &mut Walk, start: FlowId) -> FlowType {
        if walk.too_deep {
            cold_path();
            return FlowType::new(TypeId::ERROR, false);
        }
        let file = walk.reference.file;
        let (hir, bound) = (self.hir(file), self.bound(file));
        // The invocations waiting for the type at their antecedent, outermost first, each with its
        // `sharedFlow`. They resume afterwards, innermost first.
        let mut pending: SmallVec<[(Pending, FlowId); 8]> = SmallVec::new();
        // Number of invocations that have no `sharedFlow` and return their input unchanged: for a
        // condition that doesn't apply to the reference, or for a compound assignment that a later
        // one follows.
        let mut passed = 0;
        let mut flow = start;
        // `sharedFlow` of the innermost invocation.
        let mut shared_flow = FlowId::NONE;
        let (depth, crossed) = (walk.depth, walk.crossed);
        let mut incomplete = false;
        // How many assignments, array mutations and calls in a row didn't affect the walk.
        let mut unaffected = 0;
        let mut long_row = LONG_ROW;
        let deepest_before = std::mem::take(&mut walk.deepest);
        // How many of `pending`, and of the node where the loop ends, were followed by a shared node
        // or one with several antecedents.
        let mut above_shared_node = 0;
        let mut is_known = false;
        // What is to be added to `ty`. Only the outermost invocation of a walk leaves it for later:
        // nothing looks up what that one adds to `sharedFlows`. See `skip_compound_assignments`.
        let mut unmade: Option<ElementsSoFar> = None;
        let mut ty = loop {
            walk.steps += 1;
            if walk.steps >= MAX_STEPS {
                cold_path();
                break walk.declared;
            }
            walk.depth = depth + 1 + pending.len() as u32 + passed;
            walk.deepest = walk.deepest.max(walk.depth);
            if walk.depth > MAX_FLOW_DEPTH {
                cold_path();
                walk.too_deep = true;
                break TypeId::ERROR;
            }
            if unaffected >= long_row
                && (unaffected >= ROW_WORTH_INDEXING || self.flow_memo.rows.file == Some(file))
            {
                cold_path();
                unaffected = 0;
                let nearest = self.skip_unaffected_row(walk, flow);
                // Where every node has to be visited, looking for the next one is a waste.
                if nearest == flow {
                    long_row *= 2;
                }
                flow = nearest;
            }
            if (walk.steps > walk.next_skip || walk.has_far_skipped(flow))
                && let Some((arrived_at, last_shared)) = self.try_to_skip(walk, flow)
            {
                let (in_a_row, in_a_turn) = std::mem::take(&mut walk.invocations_passed_by_skip);
                if in_a_row + in_a_turn != 0 {
                    passed += in_a_row;
                    walk.may_be_too_deep = true;
                    let most = walk.depth + in_a_row + in_a_turn;
                    walk.deepest = walk.deepest.max(most);
                    walk.reached = walk.reached.max(most);
                    if most > MAX_FLOW_DEPTH {
                        cold_path();
                        walk.too_deep = true;
                        break TypeId::ERROR;
                    }
                }
                if last_shared.is_some() {
                    above_shared_node = pending.len();
                    if let Some((known, invocations)) = walk.shared_flows.get(last_shared) {
                        if !walk.is_exact {
                            walk.deepest = walk.deepest.max(walk.depth + invocations);
                        }
                        incomplete = known.incomplete;
                        shared_flow = FlowId::NONE;
                        break known.ty;
                    }
                    shared_flow = last_shared;
                }
                flow = arrived_at;
                continue;
            }
            if bound.is_shared(flow) {
                above_shared_node = pending.len();
                if let Some((known, invocations)) = walk.shared_flows.get(flow) {
                    if !walk.is_exact {
                        walk.deepest = walk.deepest.max(walk.depth + invocations);
                    }
                    incomplete = known.incomplete;
                    shared_flow = FlowId::NONE;
                    break known.ty;
                }
                shared_flow = flow;
            }
            if walk.marks.is_some()
                && (shared_flow == flow
                    || matches!(bound.flow[flow.idx()], Flow::ArrayMutation { .. })
                    || self.flow_memo.is_start_of_long_walk(file, flow))
                && let Some(known) = self.evolved_array_at(walk, flow, depth == 0)
            {
                if known.passes_shared_node && self.reads_types_alone && !walk.is_exact {
                    let furthest = self.furthest_from(file, flow);
                    walk.furthest_left_unpushed = walk.furthest_left_unpushed.max(furthest);
                    walk.may_be_too_deep = true;
                }
                walk.depth += known.invocations;
                walk.deepest = walk.deepest.max(walk.depth);
                if walk.depth > MAX_FLOW_DEPTH {
                    cold_path();
                    walk.too_deep = true;
                    break TypeId::ERROR;
                }
                if known.passes_shared_node {
                    above_shared_node = pending.len() + 1;
                }
                is_known = true;
                match known.unmade {
                    Some(elements) if depth != 0 => break self.evolving_array_with(elements),
                    elements => unmade = elements,
                }
                break known.ty;
            }
            match bound.flow[flow.idx()] {
                // "Simply return the non-auto declared type to reduce follow-on errors."
                Flow::Unreachable => break self.convert_auto_to_any(walk.declared),
                Flow::Start { outer, arrow } => {
                    // An arrow function has no `this` of its own.
                    let is_this = arrow
                        && walk.reference.root == Root::This
                        && walk.reference.path.is_empty();
                    walk.is_unshareable |= outer.is_some()
                        && !(self.reads_types_alone && self.crosses_wherever_it_is(walk));
                    if outer.is_some() && (is_this || self.settle_crossing(walk)) {
                        flow = outer;
                        continue;
                    }
                    break self.initial_of(walk);
                }
                Flow::StartInvoked { outer, arrow } => {
                    let continues = walk.reference.path.is_empty()
                        && match walk.reference.root {
                            Root::Symbol(_) | Root::Global(_) => true,
                            Root::This => arrow,
                            // Never walked without a path, or walked with `Crossing::Yes`.
                            Root::Super
                            | Root::ImportMeta
                            | Root::NewTarget(_)
                            | Root::Pattern(_)
                            | Root::Params(_)
                            | Root::Other => false,
                        };
                    walk.is_unshareable |= !continues;
                    if continues || self.settle_crossing(walk) {
                        flow = outer;
                        continue;
                    }
                    break self.initial_of(walk);
                }
                Flow::Assign { before, target } => {
                    let not_as_given = self.flow_memo.narrowable_types_not_as_given;
                    match self.type_at_assignment(walk, hir, bound, flow, target) {
                        AtAssignment::Type(t) => {
                            // Any other type went through `getNarrowableTypeForReference`, which looks at where the
                            // reference is before it returns another type.
                            let is_as_given = walk.reference.at.is_some()
                                && not_as_given == self.flow_memo.narrowable_types_not_as_given;
                            walk.is_unshareable |= !is_as_given
                                && t != TypeId::UNREACHABLE_NEVER
                                && !matches!(self.data(t), TypeData::EvolvingArray(_));
                            break t;
                        }
                        AtAssignment::Antecedent(then) => {
                            let is_compound = matches!(then, Pending::Compound);
                            pending.push((then, std::mem::take(&mut shared_flow)));
                            if is_compound
                                && walk.steps > LONG_WALK
                                && let Some((arrived_at, assignments, nodes)) =
                                    self.skip_compound_assignments(walk, flow, depth == 0)
                                && walk.steps.saturating_add(nodes) < MAX_STEPS
                            {
                                passed += assignments;
                                walk.steps += nodes;
                                flow = arrived_at;
                                continue;
                            }
                        }
                        AtAssignment::Unaffected => unaffected += 1,
                    }
                    flow = before;
                }
                Flow::ArrayMutation { before, expr } => {
                    // `getTypeAtFlowArrayMutation`: a mutation of a different reference is skipped.
                    if self.is_automatic_type(walk.declared)
                        && self.is_mutation_of(&walk.reference, expr)
                    {
                        let then = Pending::Mutation(expr, flow, walk.steps);
                        pending.push((then, std::mem::take(&mut shared_flow)));
                    }
                    unaffected += 1;
                    flow = before;
                }
                Flow::Cond {
                    before,
                    expr,
                    sense,
                } => {
                    // Every condition is applied to an evolving array.
                    if self.is_automatic_type(walk.declared)
                        || self.is_test_about(&walk.reference, flow, expr)
                    {
                        let then = Pending::Cond(expr, sense);
                        pending.push((then, std::mem::take(&mut shared_flow)));
                    } else if shared_flow.is_some() {
                        pending.push((Pending::Nothing, std::mem::take(&mut shared_flow)));
                    } else {
                        passed += 1;
                    }
                    flow = before;
                }
                Flow::Switch { before, stmt, from } => {
                    let then = Pending::Switch(stmt, from);
                    pending.push((then, std::mem::take(&mut shared_flow)));
                    flow = before;
                }
                Flow::Call { before, call } => {
                    if self.flow_memo.is_idle_call(file, flow) {
                        let (arrived_at, passed) = self.before_idle_calls(file, flow, before);
                        walk.steps = walk.steps.saturating_add(passed);
                        unaffected += 1;
                        flow = arrived_at;
                        continue;
                    }
                    // `getTypeAtFlowCall`
                    let (sig, is_cached) = self.effects_signature_and_is_cached(file, call);
                    if is_cached {
                        self.note_settled_call(file, flow, sig.is_none());
                    } else {
                        walk.is_unshareable = true;
                    }
                    if let Some(sig) = sig {
                        match self.sig_predicate(sig) {
                            Some(predicate) if predicate.asserts => {
                                let then = Pending::Assert(call);
                                pending.push((then, std::mem::take(&mut shared_flow)));
                            }
                            _ if self.sig_return(sig).is_never() => {
                                break TypeId::UNREACHABLE_NEVER;
                            }
                            _ => {}
                        }
                    }
                    unaffected += 1;
                    flow = before;
                }
                Flow::Reduce {
                    before,
                    label,
                    instead,
                } => {
                    walk.has_passed_join = true;
                    above_shared_node = pending.len() + 1;
                    walk.has_left_finally_block = true;
                    let is_out_of_order = walk.reduced.last().is_some_and(|top| top.0 <= label);
                    walk.reduced_out_of_order += u32::from(is_out_of_order);
                    if label.0 <= walk.furthest_left_unpushed {
                        cold_path();
                        walk.too_deep = true;
                        break TypeId::ERROR;
                    }
                    walk.reduced.push((label, instead));
                    walk.first_label_reduced = walk.first_label_reduced.min(label.0);
                    let (labels, highest) = (walk.reduced_labels, walk.highest_reduced);
                    let earlier = walk.instead_of.insert(label, instead);
                    let others = match earlier {
                        Some(earlier) => labels.without(ReducedLabels::of(label, earlier)),
                        None => labels,
                    };
                    walk.reduced_labels = others.with(ReducedLabels::of(label, instead));
                    walk.highest_reduced = highest.max(label.0);
                    let t = self.flow_type_after_finally_block(walk, before);
                    match earlier {
                        Some(earlier) => walk.instead_of.insert(label, earlier),
                        None => walk.instead_of.remove(&label),
                    };
                    (walk.reduced_labels, walk.highest_reduced) = (labels, highest);
                    walk.reduced.pop();
                    walk.reduced_out_of_order -= u32::from(is_out_of_order);
                    incomplete = t.incomplete;
                    break t.ty;
                }
                Flow::Label { .. } => {
                    // It may stand for another label in another walk.
                    above_shared_node = pending.len();
                    let instead = match walk.instead_of.is_empty() {
                        true => flow,
                        false => walk.instead_of.get(&flow).copied().unwrap_or(flow),
                    };
                    let (first_edge, len) = branch_label_edges(bound, instead, &[]);
                    let antecedents = bound.edges(first_edge, len);
                    if let [only] = *antecedents {
                        flow = only;
                        continue;
                    }
                    above_shared_node = pending.len() + 1;
                    // `getTypeAtFlowBranchLabel`
                    walk.has_passed_join = true;
                    let mut types: SmallVec<[TypeId; 4]> = SmallVec::new();
                    // Each of n `if (x === <a number of its own>) break;` comes with a type of its own.
                    let mut types_listed = FxHashSet::default();
                    // The path that bypasses a `switch` when no case matched. It doesn't exist if
                    // the `switch` is exhaustive. That's only computed when it would change the
                    // result, because the computation can re-enter here.
                    let mut bypass = None;
                    let mut settled = false;
                    let mut next = 0;
                    while let Some(&edge) = antecedents.get(next) {
                        next += 1;
                        if bypass.is_none()
                            && let Flow::Switch {
                                stmt,
                                from: Flow::NO_CLAUSE,
                                ..
                            } = bound.flow[edge.idx()]
                        {
                            bypass = Some((edge, stmt));
                            continue;
                        }
                        let reached_so_far = std::mem::take(&mut walk.reached);
                        let t = self.flow_type_after_finally_block(walk, edge);
                        let reached_from_edge = walk.reached;
                        walk.reached = reached_from_edge.max(reached_so_far);
                        if t.ty == walk.declared && self.starts_as_declared(walk) {
                            types.clear();
                            types.push(t.ty);
                            incomplete = false;
                            settled = true;
                            break;
                        }
                        if !crate::util::is_listed(&types, &mut types_listed, t.ty) {
                            types.push(t.ty);
                        }
                        incomplete |= t.incomplete;
                        if antecedents.len() - next >= MANY_ANTECEDENTS {
                            let (at, end) = (first_edge + next as u32 - 1, first_edge + len);
                            let in_run = self.count_antecedents_with_type_of(walk, at, end);
                            // A check pays for the index where a walk is long, as for `skip_to_dominator`.
                            let leaps = self.takes_far_short_cuts(walk)
                                && (self.reads_types_alone
                                    || walk.steps > self.steps_before_far_skip(walk));
                            let (below, deeper) = match leaps {
                                true => self
                                    .count_antecedents_below_dominator_with_type_of(walk, at, end),
                                false => (0, 0),
                            };
                            let deepest = reached_from_edge + deeper;
                            next += match below > in_run {
                                true if self.reads_types_alone => below,
                                true if deepest <= MAX_FLOW_DEPTH => {
                                    walk.may_be_too_deep = true;
                                    walk.deepest = walk.deepest.max(deepest);
                                    walk.reached = walk.reached.max(deepest);
                                    below
                                }
                                _ => in_run,
                            };
                        }
                    }
                    if !settled && let Some((edge, stmt)) = bypass {
                        let t = self.flow_type(walk, edge);
                        if !t.ty.is_never()
                            && !crate::util::is_listed(&types, &mut types_listed, t.ty)
                            && !self.is_exhaustive_switch(file, stmt)
                        {
                            incomplete |= t.incomplete;
                            if t.ty == walk.declared && self.starts_as_declared(walk) {
                                types.clear();
                                incomplete = false;
                            }
                            types.push(t.ty);
                        }
                    }
                    break FlowType::new(self.union_or_evolving(&types, walk), incomplete).ty;
                }
                Flow::Loop { start, len } => {
                    let (entry_edge, back_edges) = match *bound.edges(start, len) {
                        // A loop label without antecedents: it follows `while (true) {}`.
                        [] => break self.convert_auto_to_any(walk.declared),
                        [only] => {
                            flow = only;
                            continue;
                        }
                        [ref first, ref others @ ..] => (first, others),
                    };
                    walk.has_passed_join = true;
                    // `getTypeAtFlowLoopLabel`: a reference without a key has its declared type at
                    // a loop label.
                    let has_key = match walk.has_reference_key {
                        Some(has_key) => has_key,
                        None => {
                            let has_key = self.has_flow_reference_key(&walk.reference);

                            walk.has_reference_key = Some(has_key);
                            has_key
                        }
                    };
                    if !has_key {
                        break walk.declared;
                    }
                    // The next walk finds the loop in `flowLoopCache` and goes no deeper.
                    let deepest_at_label = walk.deepest;
                    above_shared_node = pending.len() + 1;
                    let initial = self.initial_of(walk);
                    let key = (
                        file,
                        flow,
                        walk.declared,
                        initial,
                        root_key(walk.reference.root),
                        walk.reference.path_key(),
                    );
                    if let Some(cached) =
                        self.flow_memo.cached_flow_loop_type(&key, &walk.reference)
                    {
                        // An analysis of this loop that's in progress overwrites the entry when it
                        // ends.
                        if let Some(pushed_at) = self.flow_loop_pushed_at() {
                            self.taint_from(pushed_at);
                        }
                        break cached;
                    }
                    // `flowLoopStack` belongs to the checker. A walk with the same key, started
                    // while another walk follows a back edge of this loop, gets the union of the
                    // antecedent types found so far, marked incomplete.
                    if let Some(i) = self.flow_loops.iter().rposition(|l| {
                        l.0 == flow
                            && l.1 == walk.reference
                            && l.2 == walk.declared
                            && l.3 == initial
                    }) {
                        let (so_far, depth) = (self.flow_loops[i].4, self.flow_loops[i].5);
                        if self.is_flow_loop_visible(depth) {
                            // Nothing computed from an incomplete type is cached.
                            self.taint_from(depth);
                            walk.is_unshareable = true;
                            incomplete = true;
                            break FlowType::new(so_far, true).ty;
                        }
                    }
                    let entry = self.flow_type(walk, *entry_edge);
                    // The result is incomplete only if the first antecedent is.
                    incomplete = entry.incomplete;
                    let entry = entry.ty;
                    let mut types: SmallVec<[TypeId; 4]> = smallvec![entry];
                    // tsgo never makes a walk in which a cycle is left unmarked because of `eager`,
                    // or in which a query is rejected because of its depth or at a limit tsgo
                    // doesn't have. In such a walk the value assigned on a back edge is missing, so
                    // none of its results go in `flowLoopCache`, which outlives the enclosing
                    // frames.
                    let interruptions_before = self.interruptions();
                    // Once the type is the declared type, only subtypes could be added. Unlike at a
                    // branch label, the initial type isn't considered.
                    if entry != walk.declared {
                        // One pass: each back edge sees the types of the antecedents before it.
                        walk.back_edges += 1;
                        self.flow_loops.push((
                            flow,
                            walk.reference.clone(),
                            walk.declared,
                            initial,
                            entry,
                            self.stack.len(),
                        ));
                        let mut restarted = None;
                        for &edge in back_edges {
                            let cache = FlowTypeCache::empty(self.stack.len());
                            let cache = std::mem::replace(&mut self.flow_type_cache, cache);
                            let t = self.flow_type(walk, edge).ty;
                            self.flow_type_cache = cache;
                            // "Control flow analysis was restarted and completed by checkExpressionCached."
                            restarted = (self.flow_memo)
                                .cached_flow_loop_type(&key, &walk.reference)
                                .filter(|_| interruptions_before == self.interruptions());
                            if restarted.is_some() {
                                break;
                            }
                            if t == walk.declared {
                                types.push(t);
                                break;
                            }
                            if !types.contains(&t) {
                                types.push(t);
                                let so_far = self.union_or_evolving_with(&types, Join::Literal);
                                if let Some(shared) = self.flow_loops.last_mut() {
                                    shared.4 = so_far;
                                }
                            }
                        }
                        self.flow_loops.pop();
                        walk.back_edges -= 1;
                        if let Some(cached) = restarted {
                            incomplete = false;
                            walk.deepest = deepest_at_label;
                            break cached;
                        }
                    }
                    let result = FlowType::new(self.union_or_evolving(&types, walk), incomplete);
                    // A result that depends on a speculative evaluation, a provisional type or a
                    // walk that bailed out isn't cached.
                    if !incomplete
                        && !walk.too_deep
                        && walk.steps < MAX_STEPS
                        && interruptions_before == self.interruptions()
                    {
                        self.flow_memo
                            .cache_flow_loop_type(key, &walk.reference, result.ty);
                        self.flow_memo.flow_loop_cached_at = self.work;
                        walk.deepest = deepest_at_label;
                    } else {
                        walk.is_unshareable = true;
                    }
                    break result.ty;
                }
            }
        };
        // It only rose in the loop.
        walk.reached = walk.reached.max(walk.depth);
        (walk.depth, walk.crossed) = (depth, crossed);
        let (deepest, steps) = (walk.deepest, walk.steps);
        walk.deepest = deepest.max(deepest_before);
        if walk.too_deep {
            cold_path();
            if depth != 0 || walk.may_be_too_deep || self.reads_types_alone {
                return FlowType::new(TypeId::ERROR, false);
            }
            // The conditions between the limit and the reference narrow `errorType`.
            self.disable_flow_analysis(file);
            (ty, unmade, walk.is_unshareable) = (TypeId::ERROR, None, true);
        }
        // True while what has been found goes in `FlowMemo::evolved_arrays`.
        let mut records = !incomplete
            && passed == 0
            && !walk.is_unshareable
            && steps < MAX_STEPS
            && self.is_final_so_far(walk);
        let initial = match records {
            true => self.initial_of(walk),
            false => TypeId::NEVER,
        };
        let reference = &walk.reference;
        // Records `ty` and `unmade` as what the walk finds at `node`, the one of `pending[at]` or,
        // if there's no such element, the one where the loop ended.
        let records_start = depth == 0
            && self.reads_types_alone
            && !walk.is_exact
            && steps > LONG_WALK
            && !bound.is_shared(start)
            && !self.is_automatic_type(walk.declared);
        let record = |c: &mut Self, node: FlowId, at: usize, ty, unmade, steps_before| {
            let passes_shared_node = at < above_shared_node || records_start && node == start;
            let is_as_in_tsgo = depth == 0 || !passes_shared_node;
            if !is_as_in_tsgo && (walk.is_exact || walk.has_left_finally_block) {
                return;
            }
            let known = EvolvedArray {
                declared: walk.declared,
                initial,
                reference: match reference.path.is_empty() {
                    true => u32::MAX,
                    false => c.flow_memo.keep_reference_of_walk(reference),
                },
                ty,
                unmade,
                invocations: deepest - (depth + 1 + at as u32),
                steps: steps - steps_before,
                passes_shared_node,
                may_be_too_deep: !walk.is_exact,
                follows_finally_block: walk.has_left_finally_block,
            };
            let key = (file, node, root_key(reference.root), reference.path_key());
            c.flow_memo.evolved_arrays.insert(key, known);
        };
        if shared_flow.is_some() {
            let at = pending.len();
            if unmade.is_none() && depth != 0 {
                let invocations = deepest - (depth + 1 + at as u32);
                let found = FlowType { ty, incomplete };
                walk.shared_flows.push(shared_flow, found, invocations);
                let furthest = self.furthest_from(file, shared_flow);
                walk.furthest_from_shared_flows = walk.furthest_from_shared_flows.max(furthest);
            }
            if records && !is_known && !walk.is_exact {
                record(self, shared_flow, at, ty, unmade, steps);
            }
        }
        while let Some((then, shared_flow)) = pending.pop() {
            if !(records && matches!(then, Pending::Mutation(..)))
                && let Some(elements) = unmade.take()
            {
                ty = self.evolving_array_with(elements);
            }
            // A condition is applied to the finalized array type. If it narrows nothing, the array
            // stays evolving. `getTypeAtFlowArrayMutation` doesn't finalize it.
            let seen = match then {
                Pending::Mutation(..) | Pending::Nothing => ty,
                _ => self.finalize_evolving_array(ty),
            };
            let narrowed = match then {
                // Applied to the finalized array type, so the array stops evolving.
                Pending::NonNull => {
                    incomplete = false;
                    ty = seen;
                    self.non_nullable_type_if_needed(seen)
                }
                Pending::Nothing => seen,
                // Only `getTypeAtFlowCondition` returns `never` as is.
                Pending::Cond(..) if ty.is_never() => seen,
                Pending::Cond(expr, sense) => self.narrow(reference, seen, expr, sense),
                Pending::Switch(stmt, from) => self.narrow_by_switch(reference, seen, stmt, from),
                Pending::Assert(call) => self.narrow_by_assertion(reference, seen, call),
                Pending::Compound => self.base_of_literal(seen),
                Pending::Mutation(expr, ..) => {
                    let delays_union = records && depth == 0;
                    ty = self.after_array_mutation(file, ty, expr, &mut unmade, delays_union);
                    seen
                }
            };
            if narrowed != seen {
                ty = FlowType::new(narrowed, incomplete).ty;
            }
            records = records && self.is_final_so_far(walk);
            let at = pending.len();
            match then {
                Pending::Mutation(_, mutation, steps_before) if records => {
                    record(self, mutation, at, ty, unmade, steps_before);
                }
                _ if records && shared_flow.is_some() && !walk.is_exact => {
                    record(self, shared_flow, at, ty, unmade, steps);
                }
                _ => {}
            }
            if shared_flow.is_some() && unmade.is_none() && depth != 0 {
                let invocations = deepest - (depth + 1 + at as u32);
                let found = FlowType { ty, incomplete };
                walk.shared_flows.push(shared_flow, found, invocations);
                let furthest = self.furthest_from(file, shared_flow);
                walk.furthest_from_shared_flows = walk.furthest_from_shared_flows.max(furthest);
            }
        }
        if records_start && records {
            record(self, start, 0, ty, unmade, 0);
            self.flow_memo
                .note_start_of_long_walk(file, start, bound.flow.len());
        }
        walk.unmade = unmade;
        FlowType { ty, incomplete }
    }

    /// `checkNonNullTypeWithReporter`. Returns `ty` without `null` and `undefined`, for a position
    /// where neither is allowed. Calls `report` with `ty`'s problem, if it has one.
    pub(super) fn check_non_null_type_with_reporter(
        &mut self,
        ty: TypeId,
        report: impl FnOnce(&mut Self, NonNullError),
    ) -> TypeId {
        // Most types have neither fact, and their kind is enough to tell.
        let kinds = tf::UNKNOWN | tf::NULLABLE | tf::INSTANTIABLE_NON_PRIMITIVE | tf::INDEX;
        // `may_be_reduced` is true if `ty` is an intersection or has one as a member.
        if !self.may_be_reduced(ty) && !self.is_some_type_of_kind(ty, kinds) {
            return ty;
        }
        // The constraint of a `this` type is its class or interface.
        if matches!(self.data(ty), TypeData::ThisParam(_)) {
            return ty;
        }
        let strict = self.p.files.options.strict_null_checks;
        if strict && ty == TypeId::UNKNOWN {
            report(self, NonNullError::IsUnknown);
            return TypeId::ERROR;
        }
        let found = self.type_facts(ty, facts::IS_UNDEFINED | facts::IS_NULL);
        if found == 0 {
            return ty;
        }
        report(
            self,
            NonNullError::IsPossibly {
                undefined: found & facts::IS_UNDEFINED != 0,
                null: found & facts::IS_NULL != 0,
            },
        );
        let non_nullable = self.non_nullable(ty);
        if non_nullable.is_never() || non_nullable.is_null() || non_nullable.is_undefined() {
            TypeId::ERROR
        } else {
            non_nullable
        }
    }

    /// `checkNonNullType`, without its diagnostics.
    pub(super) fn non_null_type(&mut self, ty: TypeId) -> TypeId {
        self.check_non_null_type_with_reporter(ty, |_, _| {})
    }

    /// `getNonNullableTypeIfNeeded`
    pub(super) fn non_nullable_type_if_needed(&mut self, ty: TypeId) -> TypeId {
        if self.has_type_facts(ty, facts::IS_UNDEFINED | facts::IS_NULL) {
            self.non_nullable(ty)
        } else {
            ty
        }
    }

    /// `GetNonNullableType`
    pub fn non_nullable(&mut self, ty: TypeId) -> TypeId {
        if self.p.files.options.strict_null_checks {
            self.adjusted_type_with_facts(ty, facts::NE_UNDEFINED_OR_NULL)
        } else {
            ty
        }
    }

    /// `getAssignmentReducedType`
    pub(super) fn assignment_reduced_type(&mut self, declared: TypeId, assigned: TypeId) -> TypeId {
        if declared == assigned {
            return declared;
        }
        if self.is_any(assigned) {
            return declared;
        }
        if assigned.is_never() {
            return assigned;
        }
        // A small union isn't worth the memory.
        const MIN_MEMBERS: usize = 8;
        if self.parts(declared).len() < MIN_MEMBERS || self.in_variance_computation {
            return self.assignment_reduced_type_uncached(declared, assigned);
        }
        let key = (declared, assigned);
        if let Some(&known) = self.flow_memo.assignment_reduced_types.get(&key) {
            return known;
        }
        let (reduced, stored) =
            self.run_undisturbed(|c| c.assignment_reduced_type_uncached(declared, assigned));
        if stored.is_some() && self.is_all_settled() && self.has_no_partial_types() {
            self.flow_memo.assignment_reduced_types.insert(key, reduced);
        }
        reduced
    }

    /// `getAssignmentReducedTypeWorker`
    fn assignment_reduced_type_uncached(&mut self, declared: TypeId, assigned: TypeId) -> TypeId {
        // A fresh `true` or `false` narrows to fresh types: `var n = s` then widens it.
        let is_fresh_boolean =
            matches!(*self.data(assigned), TypeData::BoolLit { fresh: true, .. });
        let assigned = self.regular(assigned);
        let reduced = match self.only_assignable_member(declared, assigned) {
            Some(member) if self.is_assignable(assigned, member) => member,
            Some(_) => TypeId::NEVER,
            None => {
                // FOR SPEED. Two unions with the same members list them in the same order, or in the opposite order.
                let mut next = 0usize;
                self.filter(declared, |c, m| {
                    let parts = c.parts(assigned);
                    let mut places = (0..parts.len())
                        .flat_map(|distance| {
                            [Some(next + distance), next.checked_sub(distance + 1)]
                        })
                        .flatten()
                        .filter(|&place| place < parts.len());
                    let found = places.find(|&place| c.is_assignable(parts[place], m));
                    next = found.map_or(next, |place| place + 1);
                    found.is_some()
                })
            }
        };
        if !self.is_assignable(assigned, reduced) {
            return declared;
        }
        if is_fresh_boolean {
            self.map_type(reduced, |c, m| c.fresh(m))
        } else {
            reduced
        }
    }

    /// FOR SPEED. The only member of the union `declared` that the object type `assigned` may be assignable to: the one
    /// that has its string literal as the key property. Such a literal is assignable to no other unit type.
    fn only_assignable_member(&mut self, declared: TypeId, assigned: TypeId) -> Option<TypeId> {
        // `object` has no place in the map of keys.
        if !self.is_object_type(assigned)
            || self.types().member_flags(declared) & tf::NON_PRIMITIVE != 0
        {
            return None;
        }
        let (name, members) = self.key_property(declared)?;
        let key = self.type_of_property(assigned, *name)?;
        let key = self.regular(key);
        if self.flags(key) & (tf::STRING_LITERAL | tf::ENUM_LITERAL) != tf::STRING_LITERAL {
            return None;
        }
        members
            .get(&key)
            .copied()
            .filter(|&member| member != TypeId::UNKNOWN)
    }

    /// `getTypeAtFlowAssignment`
    fn type_at_assignment(
        &mut self,
        walk: &Walk,
        hir: &File,
        bound: &Bound,
        flow: FlowId,
        target: FlowTarget,
    ) -> AtAssignment {
        let (reference, declared) = (&walk.reference, walk.declared);
        let file = reference.file;
        if let FlowTarget::Expr(e) = target
            && let ExprKind::Ident(name) = hir[e].kind
            && reference.assigned == usize::MAX
        {
            let symbol = bound.symbol_of_expr(e);
            let root = match symbol.is_none() {
                true => Root::Global(name),
                false => Root::Symbol(symbol),
            };
            if reference.accesses != reference.path.len() || reference.root != root {
                return AtAssignment::Unaffected;
            }
        }
        let declares = |pat: PatId| reference.is_rooted_at(bound.pat_symbol[pat.idx()]);
        // `isMatchingReference(f.reference, node)`, or else `containsMatchingReference(f.reference, node)`
        let is_matching = match target {
            FlowTarget::Var(d) if declares(hir[d].pat) => reference.path.is_empty(),
            FlowTarget::Pat(p) if declares(p) => reference.path.is_empty(),
            FlowTarget::Expr(e) if self.matches(reference, e) => true,
            FlowTarget::Expr(e) if self.contains_matching_reference(reference, e) => false,
            _ if self.is_for_in_over(hir, bound, reference, target) => {
                return AtAssignment::Antecedent(Pending::NonNull);
            }
            _ => return AtAssignment::Unaffected,
        };
        if !self.is_reachable(file, flow) {
            return AtAssignment::Type(TypeId::UNREACHABLE_NEVER);
        }
        if !is_matching {
            if declares_function_expression(hir, target) {
                return AtAssignment::Antecedent(Pending::Nothing);
            }
            return AtAssignment::Type(declared);
        }
        if let FlowTarget::Expr(e) = target
            && bound.get_assignment_target_kind(hir, e) == AssignmentKind::Compound
        {
            return AtAssignment::Antecedent(Pending::Compound);
        }
        if self.is_automatic_type(declared) {
            // `isEmptyArrayAssignment`
            let value = match target {
                FlowTarget::Var(d) => hir[d].init,
                FlowTarget::Expr(e) => match bound.parent_of_expr(e) {
                    Parent::Expr(parent) => match hir[parent].kind {
                        // `{ x = [] }` is a `ShorthandPropertyAssignment`, not a `BinaryExpression`.
                        ExprKind::Assign { value, .. }
                            if !bound.is_shorthand_property_assignment(hir, parent) =>
                        {
                            value
                        }
                        _ => ExprId::NONE,
                    },
                    _ => ExprId::NONE,
                },
                FlowTarget::Pat(_) => ExprId::NONE,
            };
            if value.is_some()
                && matches!(hir[value].kind, ExprKind::Array(items) if items.is_empty())
                && !is_parenthesized(hir, value)
            {
                return AtAssignment::Type(self.evolving_array(TypeId::NEVER));
            }
            let assigned = self.initial_or_assigned_type(walk, target);
            let assigned = self.widen_literal(assigned);
            return AtAssignment::Type(if self.is_assignable(assigned, declared) {
                assigned
            } else {
                self.array_of(TypeId::ANY)
            });
        }
        let declared = match target {
            FlowTarget::Expr(e) if self.is_in_compound_like_assignment(file, e) => {
                self.base_of_literal(declared)
            }
            _ => declared,
        };
        // "we only need to evaluate the assigned type if the declared type is a union type"
        if !self.is_union(declared) {
            return AtAssignment::Type(declared);
        }
        let assigned = self.initial_or_assigned_type(walk, target);
        AtAssignment::Type(self.assignment_reduced_type(declared, assigned))
    }

    /// `getTypeOfExpression`. `flowTypeCache` holds what the shared expression cache doesn't store
    /// (`taint_from`).
    pub(super) fn get_type_of_expression(&mut self, file: FileId, e: ExprId) -> TypeId {
        let depth = self.flow_type_cache.depth;
        // `checkExpressionCached` computes with an empty cache, so a type resolution entered since
        // the traversal began hides this one.
        if depth == usize::MAX || !self.is_flow_loop_visible(depth) {
            return self.get_type_of_expression_outside_loops(file, e);
        }
        if let Some(&cached) = self.flow_type_cache.types.get(&(file, e)) {
            // The entry was computed from an incomplete loop type.
            self.flow_memo.reads_of_types_in_loops += 1;
            self.taint_from(self.flow_type_cache.taints_from);
            return cached;
        }
        let start = self.flow_invocation_count;
        let ty = self.type_of_declaration_initializer_ex(file, e, Some(CheckMode::TYPE_ONLY));
        if self.flow_invocation_count != start && self.cached_type_of_expr(file, e).is_none() {
            self.flow_type_cache.types.insert((file, e), ty);
        }
        ty
    }

    /// `getTypeOfExpression` where no loop that's being analyzed is visible. The check of `e`'s statement checks `e`
    /// again, but until the `checkExpressionCached` around this call ends, which is where the innermost resolution
    /// ends, the next call finds the type in `flowTypeCache`. Without one around it, every later call does. It makes no
    /// second walk, which would fill `flowLoopCache` with more than tsc has there, and could end with another type.
    fn get_type_of_expression_outside_loops(&mut self, file: FileId, e: ExprId) -> TypeId {
        let kept = &self.flow_memo.flow_types_outside_resolutions;
        if !kept.is_empty()
            && let Some(&cached) = kept.get(&(file, e))
            && self.is_outside_resolutions_and_loops()
        {
            return cached;
        }
        let mut cache = FlowTypeCache::empty(self.stack.len());
        if !self.flow_type_caches_of_resolutions.is_empty()
            && !self.is_outside_resolutions_and_loops()
        {
            cold_path();
            let owner = self.innermost_resolution();
            self.drop_flow_type_caches_from(owner.map_or(0, |owner| owner.at + 1));
            if let Some(last) = self
                .flow_type_caches_of_resolutions
                .pop_if(|it| Some(it.owner) == owner)
            {
                cache.taints_from = last.owner.at + 1;
                if let Some(&cached) = last.types.get(&(file, e)) {
                    self.taint_from(cache.taints_from);
                    self.flow_type_caches_of_resolutions.push(last);
                    return cached;
                }
                cache.types = last.types;
            }
        }
        let outer = std::mem::replace(&mut self.flow_type_cache, cache);
        let loops = std::mem::take(&mut self.flow_loops);
        let start = self.flow_invocation_count;
        let incomplete_walks = self.flow_memo.incomplete_walks;
        let ty = self.type_of_declaration_initializer_ex(file, e, Some(CheckMode::TYPE_ONLY));
        self.flow_loops = loops;
        let mut types = std::mem::replace(&mut self.flow_type_cache, outer).types;
        if self.flow_invocation_count != start
            && (self.cached_type_of_expr(file, e).is_none()
                || self.is_checked_with_incomplete_walk(file, e))
        {
            types.insert((file, e), ty);
        }
        if !types.is_empty() {
            cold_path();
            if self.is_outside_resolutions_and_loops() {
                // What a cycle left without a type is checked again, and that check reports its errors.
                if self.flow_memo.incomplete_walks != incomplete_walks {
                    (self.flow_memo.flow_types_outside_resolutions).extend(types);
                }
            } else if let Some(owner) = self.innermost_resolution() {
                self.drop_flow_type_caches_from(owner.at);
                let cache = FlowTypeCacheOfResolution { owner, types };
                self.flow_type_caches_of_resolutions.push(cache);
            }
        }
        ty
    }

    /// Drops the caches of the resolutions that have ended, and of those at `stack[at]` or above.
    fn drop_flow_type_caches_from(&mut self, at: usize) {
        let frames = &self.frames;
        let is_over = |it: &mut FlowTypeCacheOfResolution| {
            let frame = frames.get(it.owner.at).filter(|_| it.owner.at < at);
            frame.is_none_or(|frame| frame.serial != it.owner.serial)
        };
        while (self.flow_type_caches_of_resolutions.pop_if(is_over)).is_some() {}
    }

    /// True if neither a `checkExpressionCached` nor the traversal of a back edge is in progress. A resolution has called
    /// `checkExpressionCached` if an expression's check is in progress above it. A function's contextual signature, for
    /// one, is requested before that.
    fn is_outside_resolutions_and_loops(&self) -> bool {
        let is_expression = |q: &Query| matches!(q, Query::Expr(..));
        let cached = self.stack.iter().rposition(is_expression).unwrap_or(0);
        let mut below = self.stack[..cached].iter();
        self.flow_loops.is_empty() && !below.any(|&q| self.is_resolution(q))
    }

    /// The innermost frame that `is_resolution`.
    fn innermost_resolution(&self) -> Option<FrameId> {
        let at = self.stack.iter().rposition(|&q| self.is_resolution(q))?;
        let serial = self.frames[at].serial;
        Some(FrameId { at, serial })
    }

    /// `getInitialOrAssignedType`
    fn initial_or_assigned_type(&mut self, walk: &Walk, target: FlowTarget) -> TypeId {
        let file = walk.reference.file;
        let ty = match target {
            FlowTarget::Var(d) => self.get_initial_type_of_variable_declaration(file, d),
            FlowTarget::Pat(p) => self.get_initial_type(file, p),
            FlowTarget::Expr(e) => self.get_assigned_type(file, e, walk.back_edges != 0),
        };
        match walk.reference.at.some() {
            Some(at) => self.get_narrowable_type_for_reference(file, at, ty, CheckMode::empty()),
            None => ty,
        }
    }

    /// `getTypeOfExpression(node.Right)`. `getTypeOfExpression` rechecks an expression that's
    /// already being checked, and terminates at the loop (`recheck_in_flow_loop`). Past a type
    /// resolution, which hides the loop, `enter` fails, and the cycle is an error (`loop_values`).
    fn type_of_assigned_value(&mut self, file: FileId, value: ExprId, in_loop: bool) -> TypeId {
        if in_loop {
            self.eager.push(self.stack.len());
            self.loop_values.push(self.stack.len());
        }
        let ty = self.get_type_of_expression(file, value);
        if in_loop {
            self.loop_values.pop();
            self.eager.pop();
        }
        ty
    }

    /// `getInitialType` of the variable declaration or the binding element whose name is `pat`.
    fn get_initial_type(&mut self, file: FileId, pat: PatId) -> TypeId {
        match self.bound(file).pat_parent[pat.idx()] {
            PatParent::Var(d) => self.get_initial_type_of_variable_declaration(file, d),
            PatParent::Prop(..) | PatParent::Elem(..) => {
                self.get_initial_type_of_binding_element(file, pat)
            }
            PatParent::Param(_) | PatParent::None => TypeId::ERROR,
        }
    }

    /// `getTypeOfInitializer`, which is `getTypeOfExpression` if `checkExpressionCached` hasn't
    /// assigned `links.resolvedType`. It doesn't touch `flowLoopStack`, so the requesting
    /// resolutions don't hide any loop from the initializer.
    pub(super) fn get_type_of_initializer(&mut self, file: FileId, init: ExprId) -> TypeId {
        // Neither a recheck nor `check_expression_again` looks at `links.resolvedType` by itself.
        if (self.is_rechecking() || self.is_checked_with_incomplete_walk(file, init))
            && let Some(known) = self.cached_type_of_expr(file, init)
        {
            return known;
        }
        self.with_flow_loops_visible(|c| c.get_type_of_expression(file, init))
    }

    /// `getInitialTypeOfVariableDeclaration`
    fn get_initial_type_of_variable_declaration(&mut self, file: FileId, d: VarDeclId) -> TypeId {
        let init = self.hir(file)[d].init;
        if init.is_some() {
            return self.get_type_of_initializer(file, init);
        }
        let head = self.bound(file).var_stmt[d.idx()];
        self.initial_type_of_for_head(file, head)
            .unwrap_or(TypeId::ERROR)
    }

    /// `getInitialTypeOfBindingElement`
    fn get_initial_type_of_binding_element(&mut self, file: FileId, pat: PatId) -> TypeId {
        let hir = self.hir(file);
        let (ty, default) = match self.bound(file).pat_parent[pat.idx()] {
            PatParent::Prop(pattern, prop) => {
                let parent_type = self.get_initial_type(file, pattern);
                let name = binding_element_property_name(hir, prop);
                let pos = hir[prop].key_pos;
                (
                    self.get_type_of_destructured_property(file, parent_type, name, pos),
                    hir[prop].default,
                )
            }
            PatParent::Elem(pattern, elem) => {
                let parent_type = self.get_initial_type(file, pattern);
                let PatKind::Array(elems) = hir[pattern].kind else {
                    return TypeId::ERROR;
                };
                let ty = if hir[elem].is_rest {
                    self.get_type_of_destructured_spread_expression(parent_type)
                } else {
                    let index = (elem.0 - elems.start) as usize;
                    self.get_type_of_destructured_array_element(file, parent_type, index)
                };
                (ty, hir[elem].default)
            }
            _ => return TypeId::ERROR,
        };
        self.get_type_with_default(file, ty, default, false)
    }

    /// `getAssignedType`. `in_loop` means `node` belongs to an assignment on the back edge of a
    /// loop in progress.
    fn get_assigned_type(&mut self, file: FileId, node: ExprId, in_loop: bool) -> TypeId {
        let (hir, bound) = (self.hir(file), self.bound(file));
        match bound.parent_of_expr(node) {
            Parent::Stmt(head) => {
                // `checkRightHandSideOfForOf`, behind the barrier of `type_of_assigned_value`.
                if in_loop {
                    self.eager.push(self.stack.len());
                    self.loop_values.push(self.stack.len());
                }
                let ty = self.initial_type_of_for_head(file, head);
                if in_loop {
                    self.loop_values.pop();
                    self.eager.pop();
                }
                ty.unwrap_or(TypeId::ERROR)
            }
            Parent::Expr(parent) => match hir[parent].kind {
                // `{ x = d }` is a `ShorthandPropertyAssignment` with an
                // `ObjectAssignmentInitializer`.
                ExprKind::Assign { value, .. } => match bound.parent_of_expr(parent) {
                    Parent::Prop(prop) if hir[prop].kind == PropKind::Shorthand => {
                        let ty = self.get_assigned_type_of_property_assignment(file, prop, in_loop);
                        self.get_type_with_default(file, ty, value, in_loop)
                    }
                    _ => self.get_assigned_type_of_binary_expression(file, parent, in_loop),
                },
                ExprKind::Binary { .. } => {
                    self.get_assigned_type_of_binary_expression(file, parent, in_loop)
                }
                ExprKind::Unary {
                    op: UnOp::Delete, ..
                } => TypeId::UNDEFINED,
                // `getAssignedTypeOfArrayLiteralElement`
                ExprKind::Array(elements) => {
                    let ty = self.get_assigned_type(file, parent, in_loop);
                    match hir.ids(elements).position(|element| element == node) {
                        Some(index) => self.get_type_of_destructured_array_element(file, ty, index),
                        None => TypeId::ERROR,
                    }
                }
                // `getAssignedTypeOfSpreadExpression`
                ExprKind::Spread(_) => match bound.parent_of_expr(parent) {
                    Parent::Expr(list) => {
                        let ty = self.get_assigned_type(file, list, in_loop);
                        self.get_type_of_destructured_spread_expression(ty)
                    }
                    _ => TypeId::ERROR,
                },
                _ => TypeId::ERROR,
            },
            Parent::Prop(prop)
                if matches!(hir[prop].kind, PropKind::Init | PropKind::Shorthand) =>
            {
                self.get_assigned_type_of_property_assignment(file, prop, in_loop)
            }
            _ => TypeId::ERROR,
        }
    }

    /// `getAssignedTypeOfBinaryExpression`
    fn get_assigned_type_of_binary_expression(
        &mut self,
        file: FileId,
        node: ExprId,
        in_loop: bool,
    ) -> TypeId {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let (ExprKind::Assign { value: right, .. } | ExprKind::Binary { right, .. }) =
            hir[node].kind
        else {
            return TypeId::ERROR;
        };
        let is_destructuring_default_assignment = !is_parenthesized(hir, node)
            && match bound.parent_of_expr(node) {
                Parent::Expr(parent) => {
                    matches!(hir[parent].kind, ExprKind::Array(_))
                        && self.is_destructuring_assignment_target(file, parent)
                }
                Parent::Prop(prop) => {
                    hir[prop].kind == PropKind::Init
                        && self
                            .is_destructuring_assignment_target(file, bound.prop_owner[prop.idx()])
                }
                _ => false,
            };
        if is_destructuring_default_assignment {
            let ty = self.get_assigned_type(file, node, in_loop);
            return self.get_type_with_default(file, ty, right, in_loop);
        }
        self.type_of_assigned_value(file, right, in_loop)
    }

    /// `getTypeOfDestructuredArrayElement`
    fn get_type_of_destructured_array_element(
        &mut self,
        file: FileId,
        ty: TypeId,
        index: usize,
    ) -> TypeId {
        if self.parts(ty).iter().all(|&t| self.is_tuple_like(t))
            && let Some(element_type) = self.get_tuple_element_type(file, ty, index)
        {
            return element_type;
        }
        let element_type = self.iterated_type_of_destructuring_in_flow(ty);
        self.include_undefined_in_index_signature(file, element_type)
    }

    /// `getTupleElementType`
    fn get_tuple_element_type(&mut self, file: FileId, ty: TypeId, index: usize) -> Option<TypeId> {
        let name = self.number_name(index as f64);
        if let Some(prop_type) = self.type_of_property_of_type(ty, name) {
            return Some(prop_type);
        }
        if !self.every_type(ty, |c, t| c.is_tuple(t)) {
            return None;
        }
        let undefined_like_type =
            (self.module_options(file).no_unchecked_indexed_access).then_some(TypeId::UNDEFINED);
        Some(self.get_tuple_element_type_out_of_start_count(ty, index, undefined_like_type))
    }

    /// `getTupleElementTypeOutOfStartCount`
    fn get_tuple_element_type_out_of_start_count(
        &mut self,
        ty: TypeId,
        index: usize,
        undefined_like_type: Option<TypeId>,
    ) -> TypeId {
        self.map_type(ty, |c, t| {
            let TypeData::Tuple { flags, .. } = c.data(t) else {
                return t;
            };
            // `getRestTypeOfTupleType`
            let (elems, fixed) = (c.type_arguments(t), Self::fixed_length(flags));
            if fixed == flags.len() {
                return TypeId::UNDEFINED;
            }
            let rest_type = c.tuple_element_union(&elems[fixed..], &flags[fixed..]);
            match undefined_like_type {
                Some(undefined_like_type) if index >= Self::total_fixed_element_count(flags) => {
                    c.union(&[rest_type, undefined_like_type])
                }
                _ => rest_type,
            }
        })
    }

    /// `includeUndefinedInIndexSignature`
    fn include_undefined_in_index_signature(&mut self, file: FileId, ty: TypeId) -> TypeId {
        if self.module_options(file).no_unchecked_indexed_access {
            self.with_missing(ty)
        } else {
            ty
        }
    }

    /// `getTypeOfDestructuredSpreadExpression`
    fn get_type_of_destructured_spread_expression(&mut self, ty: TypeId) -> TypeId {
        let element_type = self.iterated_type_of_destructuring_in_flow(ty);
        self.array_of(element_type)
    }

    /// `getAssignedTypeOfPropertyAssignment`
    fn get_assigned_type_of_property_assignment(
        &mut self,
        file: FileId,
        prop: PropId,
        in_loop: bool,
    ) -> TypeId {
        let owner = self.bound(file).prop_owner[prop.idx()];
        let ty = self.get_assigned_type(file, owner, in_loop);
        let prop_node = &self.hir(file)[prop];
        self.get_type_of_destructured_property(file, ty, prop_node.key, prop_node.pos)
    }

    /// `getTypeOfDestructuredProperty`, for the name `name` at `pos`.
    fn get_type_of_destructured_property(
        &mut self,
        file: FileId,
        ty: TypeId,
        name: PropKey,
        pos: u32,
    ) -> TypeId {
        let Some(text) = self.try_get_name_from_property_name(file, name, pos) else {
            return TypeId::ERROR;
        };
        if let Some(prop_type) = self.type_of_property_of_type(ty, text) {
            return prop_type;
        }
        let index_info = self
            .members_for_index_infos(ty)
            .and_then(|members| self.applicable_index_info_for_name(&members, text));
        match index_info {
            Some(info) => self.include_undefined_in_index_signature(file, info.value),
            None => TypeId::ERROR,
        }
    }

    /// `isDestructuringAssignmentTarget`
    fn is_destructuring_assignment_target(&self, file: FileId, parent: ExprId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        !is_parenthesized(hir, parent)
            && match bound.parent_of_expr(parent) {
                Parent::Expr(above) => matches!(
                    hir[above].kind,
                    ExprKind::Assign { target: left, .. } | ExprKind::Binary { left, .. }
                        if left == parent
                ),
                Parent::Stmt(head) => matches!(bound.parent_of_stmt(head), Parent::Stmt(owner)
                    if matches!(hir[owner].kind, StmtKind::ForOf { left, .. } if left == head)),
                _ => false,
            }
    }

    /// `getTypeWithDefault`
    pub(super) fn get_type_with_default(
        &mut self,
        file: FileId,
        ty: TypeId,
        default: ExprId,
        in_loop: bool,
    ) -> TypeId {
        if default.is_none() {
            return ty;
        }
        let (ty, default) = (
            self.non_undefined_type(ty),
            self.type_of_assigned_value(file, default, in_loop),
        );
        self.union(&[ty, default])
    }

    /// From `getInitialTypeOfVariableDeclaration` and `getAssignedType`. Returns the type assigned
    /// to `left`, the head of `for (x in o)` or `for (x of xs)`.
    fn initial_type_of_for_head(&mut self, file: FileId, left: StmtId) -> Option<TypeId> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let Parent::Stmt(owner) = bound.parent_of_stmt(left.some()?) else {
            return None;
        };
        match hir[owner.some()?].kind {
            StmtKind::ForIn { left: head, .. } if head == left => Some(TypeId::STRING),
            // `checkRightHandSideOfForOf`: the iterated expression is assumed to be non-nullish
            // (`checkNonNullExpression`).
            StmtKind::ForOf {
                left: head,
                expr,
                is_await,
                ..
            } if head == left => {
                let iterable =
                    self.with_check_in_flow_loop(file, expr, |c| c.type_of_expr(file, expr));
                let iterable = self.non_nullable_type_if_needed(iterable);
                Some(self.iterated_type(iterable, is_await))
            }
            _ => None,
        }
    }

    /// True if `target` is the `k` in `for (const k in x)`, where `x` is the reference or an access
    /// chain that contains it.
    fn is_for_in_over(
        &mut self,
        hir: &File,
        bound: &Bound,
        reference: &Reference,
        target: FlowTarget,
    ) -> bool {
        let FlowTarget::Var(d) = target else {
            return false;
        };
        let stmt = bound.var_stmt[d.idx()];
        if stmt.is_some()
            && let Parent::Stmt(owner) = bound.parent_of_stmt(stmt)
            && let StmtKind::ForIn { left, expr, .. } = hir[owner].kind
            && left == stmt
        {
            return self.matches(reference, expr)
                || !is_parenthesized(hir, expr) && self.optional_chain_contains(reference, expr);
        }
        false
    }

    /// True if `expr`, which is `a.push(x)` or `a[i] = x`, mutates the reference. `(a.push)(x)` and
    /// `(a[i]) = x` aren't array mutations (`bindCallExpressionFlow`, `bindBinaryExpressionFlow`).
    fn is_mutation_of(&mut self, reference: &Reference, expr: ExprId) -> bool {
        match Self::array_of_mutation(self.hir(reference.file), expr) {
            Some(array) => self.matches(reference, array),
            None => false,
        }
    }

    fn array_of_mutation(hir: &File, expr: ExprId) -> Option<ExprId> {
        match hir[expr].kind {
            ExprKind::Call(c) => match hir.checked_kind(hir[c].callee) {
                ExprKind::Dot { obj, .. } if !is_parenthesized(hir, hir[c].callee) => Some(obj),
                _ => None,
            },
            ExprKind::Assign { target, .. } => match hir.checked_kind(target) {
                ExprKind::Index { obj, .. } if !is_parenthesized(hir, target) => Some(obj),
                _ => None,
            },
            _ => None,
        }
    }

    /// `getTypeAtFlowArrayMutation`. Returns the array `ty` after the mutation `expr`. See
    /// `add_evolving_element`.
    #[inline(never)]
    fn after_array_mutation(
        &mut self,
        file: FileId,
        ty: TypeId,
        expr: ExprId,
        unmade: &mut Option<ElementsSoFar>,
        delays_union: bool,
    ) -> TypeId {
        if !matches!(self.data(ty), TypeData::EvolvingArray(_)) {
            return ty;
        }
        if self.task.commits()
            && let Some(current) = self.task.file.filter(|&current| current != file)
            && self.is_checked_no_later_than(file, current)
        {
            // The check of `file` resolves what is added in its own context before it asks for the array.
            if self.task.was_discarded() {
                return ty;
            }
            let is_resolved = !self.task.is_trusted_about_every_cycle()
                || self.is_resolving_array_mutation && self.has_added_before(file, expr);
            // In a loop, the check of `a.push(x)` asks for `a` first, and the walk of `a` gets back to `x`.
            let depth = self.flow_type_cache.depth;
            let is_added_first = !is_resolved
                && depth != usize::MAX
                && self.is_flow_loop_visible(depth)
                && (adds_only_variables(self.hir(file), expr)
                    || self.adds_only_other_names(file, expr));
            if !is_resolved && !is_added_first {
                self.resolve_array_mutation(file, expr);
            }
            let before = self.type_arguments_from_any;
            let ty = self.add_mutation(file, ty, expr, unmade, delays_union);
            if is_added_first {
                self.resolve_array_mutation(file, expr);
            }
            if self.type_arguments_from_any != before {
                self.task.discard_unless_first(|| false);
            }
            return ty;
        }
        self.add_mutation(file, ty, expr, unmade, delays_union)
    }

    /// True if the values that the array mutation `expr` adds name neither the array nor a function around it. One that does
    /// may ask for the array again, so it's resolved first. The key in `{ [rows.length]: value }` doesn't count.
    #[cold]
    #[inline(never)]
    fn adds_only_other_names(&self, file: FileId, expr: ExprId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let array = Self::array_of_mutation(hir, expr).map(|array| hir[array].kind);
        let Some(ExprKind::Ident(array)) = array else {
            return false;
        };
        let mut names: SmallVec<[Atom; 4]> = smallvec![array];
        let mut function = self.enclosing_fn_of_expr(file, expr);
        while let Some(f) = function {
            names.extend(self.atom_of_function_name(file, f));
            function = bound.fns[f.idx()].enclosing.some();
        }
        let mut pending: SmallVec<[Node; 8]> = match hir[expr].kind {
            ExprKind::Call(c) => hir.ids(hir[c].args).map(|arg| hir.node(arg)).collect(),
            ExprKind::Assign { value, .. } => smallvec![hir.node(value)],
            _ => return false,
        };
        let name_of = |e: ExprId| match hir[e].kind {
            ExprKind::Ident(name) | ExprKind::Dot { name, .. } => Some(name),
            _ => None,
        };
        while let Some(at) = pending.pop() {
            let name = match hir.data(at) {
                NodeData::Expr(e) => name_of(e),
                NodeData::Prop(p) if hir[p].kind == PropKind::Shorthand => name_of(hir[p].value),
                _ => None,
            };
            if name.is_some_and(|name| names.contains(&name)) {
                return false;
            }
            let is_property = matches!(hir.data(at), NodeData::Prop(_));
            hir.for_each_child(at, &mut |child| {
                if !(is_property && matches!(hir.data(child), NodeData::Part(Part::Name, _))) {
                    pending.push(child);
                }
                false
            });
        }
        true
    }

    #[cold]
    #[inline(never)]
    fn resolve_array_mutation(&mut self, file: FileId, expr: ExprId) {
        let hir = self.hir(file);
        let is_for_another = std::mem::replace(&mut self.is_resolving_array_mutation, true);
        match hir[expr].kind {
            ExprKind::Call(_) if !self.is_in_flight(Query::Call(file, expr)) => {
                self.resolved_signature(file, expr);
            }
            ExprKind::Assign { value, .. } if !self.is_in_flight(Query::Expr(file, value)) => {
                self.type_of_expr(file, value);
            }
            _ => {}
        }
        self.is_resolving_array_mutation = is_for_another;
    }

    /// True if `add_mutation` has added the values of `expr` before, and finds their types in `contextFreeTypes`.
    ///
    /// Nothing that's resolved in a loop is stored, and resolving `a.push(x)` asks for `a`, which asks for every mutation of
    /// it in the loop. A mutation that has been added before isn't resolved again for another one. It's still resolved for
    /// its own sake: that decides what comes first when `x` has a function that calls the one around the loop.
    fn has_added_before(&self, file: FileId, expr: ExprId) -> bool {
        let hir = self.hir(file);
        let has_type = |value: ExprId| {
            let value = match hir[value].kind {
                ExprKind::Spread(inner) => inner,
                _ => value,
            };
            (self.p.context_free_types_in_loops)
                .get(&self.task, &(file, hir.node(value)))
                .is_some()
                || (self.p.context_free_expr_types)
                    .get(&self.task, &(file, value))
                    .is_some()
        };
        match hir[expr].kind {
            ExprKind::Call(c) => hir.ids(hir[c].args).all(has_type),
            ExprKind::Assign { value, .. } => has_type(value),
            _ => true,
        }
    }

    fn add_mutation(
        &mut self,
        file: FileId,
        ty: TypeId,
        expr: ExprId,
        unmade: &mut Option<ElementsSoFar>,
        delays_union: bool,
    ) -> TypeId {
        let hir = self.hir(file);
        match hir[expr].kind {
            ExprKind::Call(c) => {
                let mut ty = ty;
                for arg in hir.ids(hir[c].args) {
                    ty = self.add_evolving_element(file, ty, arg, unmade, delays_union);
                }
                ty
            }
            ExprKind::Assign { target, value, .. } => {
                let ExprKind::Index { index, .. } = hir.checked_kind(target) else {
                    return ty;
                };
                let index = self.context_free_type_of_expression(file, index);
                if self.is_assignable(index, TypeId::NUMBER) {
                    self.add_evolving_element(file, ty, value, unmade, delays_union)
                } else {
                    ty
                }
            }
            _ => ty,
        }
    }

    // ───────────────────────────── calls that assert or never return ─────────────────────────────

    /// `getTypeOfDottedName`. Returns `e`'s type as determined by annotations only, without
    /// inference.
    pub(super) fn explicit_type(
        &mut self,
        file: FileId,
        e: ExprId,
        mut diagnostic: Option<&mut Reported>,
    ) -> Option<TypeId> {
        let hir = self.hir(file);
        if hir.is_in_with(hir[e].pos) {
            return None;
        }
        match hir.checked_kind(e) {
            ExprKind::Ident(name) => {
                let sym = self.symbol_of_identifier(file, e, name)?;
                self.explicit_type_of_symbol(sym, diagnostic)
            }
            ExprKind::This => self.explicit_this_type(file, e),
            // `checkSuperExpression`
            ExprKind::Super => Some(self.type_of_expr(file, e)),
            ExprKind::Dot { obj, name, .. } => {
                let obj = self.explicit_type(file, obj, diagnostic.as_deref_mut())?;
                let name = if is_private_name_at(hir, hir.name_pos(e)) {
                    self.private_name_in_symbol_of_type(obj, name)?
                } else {
                    name
                };
                self.explicit_type_of_property(obj, name, diagnostic)
            }
            // `Buffer["isBuffer"]`: TypeScript follows no brackets here. Nor does it need to: it knows what `Buffer` is.
            ExprKind::Index { obj, index, .. }
                if self.lacks_bun_types() && is_string_literal_like(hir, index) =>
            {
                let obj = self.explicit_type(file, obj, diagnostic.as_deref_mut())?;
                let key = self.type_of_expr(file, index);
                let name = self.property_name_of_type(key)?;
                self.explicit_type_of_property(obj, name, diagnostic)
            }
            _ => None,
        }
    }

    /// `GetSymbolNameForPrivateIdentifier(t.symbol, name.Text())`, which isn't the `#name` that's
    /// in scope. Returns `None` if `t.symbol` isn't a class that declares a `#name`, so no type has
    /// a property of that name.
    fn private_name_in_symbol_of_type(&self, t: TypeId, name: Atom) -> Option<Atom> {
        let Some(super::errors_small::SymbolAtLocation::Symbol(symbol)) = self.symbol_of_type(t)
        else {
            return None;
        };
        let private_text = self.written_name(name);
        let declarations = self.files().decls_of(symbol);
        declarations.iter().find_map(|&(file, declaration)| {
            let Decl::Class(class) = declaration else {
                return None;
            };
            let hir = self.hir(file);
            hir[class].members.iter().find_map(|m| match hir[m].key {
                PropKey::Private(key) if self.written_name(key) == private_text => Some(key),
                _ => None,
            })
        })
    }

    /// `getExplicitTypeOfSymbol(getPropertyOfType(obj, name), diagnostic)`
    fn explicit_type_of_property(
        &mut self,
        obj: TypeId,
        name: Atom,
        diagnostic: Option<&mut Reported>,
    ) -> Option<TypeId> {
        let (prop, mapper) = self.get_property_of_type(obj, name)?;
        // `createDefaultPropertyWrapperForModule` makes it an alias of the module.
        if name == known::default
            && let TypeData::Anon { origin, .. } = *self.data(obj)
            && let Origin::Namespace {
                module,
                default: SyntheticDefault::Overrides | SyntheticDefault::Only,
                ..
            } = origin
        {
            return self.explicit_type_of_symbol(module, diagnostic);
        }
        if let PropSource::Symbol(sym) = prop.source
            && let Some(listed) = self.members_that_narrow_of_any(sym)
        {
            return Some(listed);
        }
        self.explicit_type_of_prop(prop, mapper, diagnostic)
    }

    /// `getExplicitTypeOfSymbol` for a property of a type whose members have `mapper`.
    fn explicit_type_of_prop(
        &mut self,
        prop: &'p Prop<'p>,
        mapper: MapperId,
        diagnostic: Option<&mut Reported>,
    ) -> Option<TypeId> {
        self.resolve_explicit_type(SymbolInDottedName::Property(prop, mapper), |c| {
            (c.has_explicit_type(prop, diagnostic)).then(|| c.type_of_prop(prop, mapper))
        })
    }

    /// `resolvingExplicitTypeOfSymbol`: `symbol` has no explicit type while `resolve` runs, and that isn't an error.
    #[inline]
    fn resolve_explicit_type(
        &mut self,
        symbol: SymbolInDottedName<'p>,
        resolve: impl FnOnce(&mut Self) -> Option<TypeId>,
    ) -> Option<TypeId> {
        if !self.explicit_types_in_progress.is_empty() && self.is_resolving_explicit_type(symbol) {
            return None;
        }
        (self.explicit_types_in_progress).push((symbol, self.stack.len()));
        let ty = resolve(self);
        self.explicit_types_in_progress.pop();
        ty
    }

    #[inline(never)]
    fn is_resolving_explicit_type(&mut self, symbol: SymbolInDottedName<'p>) -> bool {
        use SymbolInDottedName::{Declared, Property, ThisParameter};
        for i in 0..self.explicit_types_in_progress.len() {
            let (resolving, height) = self.explicit_types_in_progress[i];
            let is_same = match (resolving, symbol) {
                (Declared(a), Declared(b)) => a == b,
                (Property(a, of_a), Property(b, of_b)) => {
                    a.name == b.name && self.is_same_property_symbol((a, of_a), (b, of_b))
                }
                (ThisParameter(of_a, a), ThisParameter(of_b, b)) => (of_a, a) == (of_b, b),
                _ => false,
            };
            if is_same {
                self.close_cycle_above(height);
                return true;
            }
        }
        false
    }

    /// `Options::declarations_of_last_resort` has `any` for a variable. `any & { .. }` is `any` too, and what stands behind
    /// the `&` lists the members that never return, that assert or that say what their argument is.
    fn members_that_narrow_of_any(&mut self, sym: Sym) -> Option<TypeId> {
        let files = self.files();
        if !files.flags(sym).intersects(SymFlags::VARIABLE) {
            return None;
        }
        let (file, Decl::Var(pat)) = files.value_declaration(sym)? else {
            return None;
        };
        if !files.is_of_last_resort(file) {
            return None;
        }
        let (hir, annotation) = (self.hir(file), self.type_annotation_of_pat(file, pat));
        if annotation.is_none() {
            return None;
        }
        let TypeNodeKind::Intersection(parts) = hir[annotation].kind else {
            return None;
        };
        Some(self.type_from_node(file, hir.id_at(parts, 1)))
    }

    /// `e` is a member of a value of type `any`. A function that `members_that_narrow_of_any` lists and that says what its
    /// argument is, says so wherever it goes: `list.filter(Buffer.isBuffer)`. One that never returns or that asserts does so
    /// only where it is called by its declared name, so it stays `any`.
    pub(super) fn type_predicate_listed_for_any(
        &mut self,
        file: FileId,
        e: ExprId,
    ) -> Option<TypeId> {
        if !self.lacks_bun_types() {
            return None;
        }
        let listed = self.explicit_type(file, e, None)?;
        self.says_what_its_argument_is(listed).then_some(listed)
    }

    fn says_what_its_argument_is(&mut self, function: TypeId) -> bool {
        let [only] = self.signatures(function, SignatureKind::Call)[..] else {
            return false;
        };
        (self.sig_predicate(only)).is_some_and(|predicate| !predicate.asserts)
    }

    /// `const { isBuffer } = Buffer`: `pat` is an element of a pattern that takes a value of type `any` apart.
    pub(super) fn type_predicate_listed_for_element_of_any(
        &mut self,
        file: FileId,
        pat: PatId,
    ) -> Option<TypeId> {
        if !self.lacks_bun_types() {
            return None;
        }
        let PatParent::Prop(pattern, prop) = self.bound(file).pat_parent[pat.idx()] else {
            return None;
        };
        let hir = self.hir(file);
        let key = binding_element_property_name(hir, prop);
        let (PropKey::Name(name), false) = (key, hir[prop].is_rest) else {
            return None;
        };
        let PatParent::Var(declaration) = self.bound(file).pat_parent[pattern.idx()] else {
            return None;
        };
        let taken_apart = hir[declaration].init;
        if taken_apart.is_none() {
            return None;
        }
        let object = self.explicit_type(file, taken_apart, None)?;
        let listed = self.explicit_type_of_property(object, name, None)?;
        self.says_what_its_argument_is(listed).then_some(listed)
    }

    /// True if `getExplicitTypeOfSymbol` returns `prop`'s type.
    fn has_explicit_type(&mut self, prop: &Prop, diagnostic: Option<&mut Reported>) -> bool {
        if prop.flags.contains(PropFlags::ACCESSOR) {
            return false;
        }
        let is_annotated = match &prop.source {
            // `Arg::Prop` prints the name of a member.
            PropSource::Symbol(sym) if self.is_member_symbol(*sym) => {
                let sym = self.files().canonical(*sym);
                self.explicit_type_of_resolved_symbol(sym, None).is_some()
            }
            PropSource::Symbol(sym) => {
                return self.explicit_type_of_symbol(*sym, diagnostic).is_some();
            }
            // `SymbolFlagsMethod`. No other member has a type annotation.
            PropSource::Literal(f, p) => self.hir(*f)[*p].kind == PropKind::Method,
            // No `ValueDeclaration`.
            PropSource::Mapped(mapped_type, ..) => {
                let origin = self.synthetic_origin(*mapped_type, prop);
                return origin.is_some_and(|(origin, mapper)| {
                    (self.explicit_type_of_prop(origin, mapper, diagnostic)).is_some()
                });
            }
            // It has the first one's `ValueDeclaration` and flags.
            PropSource::Copy(_, copied, true) => {
                let first = copied.first();
                return first.is_some_and(|first| self.has_explicit_type(first, diagnostic));
            }
            PropSource::Intersected(_, parts) => {
                // `createUnionOrIntersectionProperty`, `isInstantiation`: instantiations of one
                // property that have the same type are that property.
                let (single, others) = (&parts[0], &parts[1..]);
                if others.iter().all(|other| other.source == single.source) {
                    let ty = self.type_of_prop(single, MapperId::IDENTITY);
                    if (others.iter())
                        .all(|other| self.type_of_prop(other, MapperId::IDENTITY) == ty)
                    {
                        return self.has_explicit_type(single, diagnostic);
                    }
                }
                // `SymbolFlagsProperty`, even if all are methods.
                (self.value_declaration_of_prop(prop)).is_some_and(|(f, declaration)| {
                    self.is_declaration_with_explicit_type_annotation(f, declaration)
                })
            }
            // No `ValueDeclaration`.
            PropSource::Type(_) | PropSource::Copy(_, _, false) | PropSource::ReverseMapped(..) => {
                return false;
            }
        };
        if !is_annotated
            && let Some(diagnostic) = diagnostic
            && let Some((f, declaration)) = self.value_declaration_of_prop(prop)
            && let Some(at) = self.error_span_of_declaration(f, declaration)
        {
            diagnostic.add_related_info(self.new_diagnostic(at, 2782, &[Arg::Prop(prop)]));
        }
        is_annotated
    }

    /// `isDeclarationWithExplicitTypeAnnotation`
    fn is_declaration_with_explicit_type_annotation(&self, f: FileId, declaration: Decl) -> bool {
        let (hir, bound) = (self.hir(f), self.bound(f));
        match declaration {
            Decl::Var(pat) | Decl::Param(pat) => {
                bound.pat_parent[pat.idx()].has_type_annotation(hir)
            }
            Decl::ParameterProperty(p) => hir[p].ty.is_some(),
            Decl::Member(m) => hir[m].kind == MemberKind::Property && hir[m].ty.is_some(),
            // `isExpandoPropertyFunctionWithReturnTypeAnnotation`
            Decl::Expando(assignment)
            | Decl::ThisProperty(assignment)
            | Decl::ModuleExports(assignment)
            | Decl::ExportsProperty(assignment) => {
                matches!(hir[assignment].kind, ExprKind::Assign { value, .. }
                    if !is_parenthesized(hir, value) && matches!(hir[value].kind, ExprKind::Fn(func) if hir[func].ret.is_some()))
            }
            _ => false,
        }
    }

    /// `getExplicitTypeOfSymbol`. `has_explicit_type` handles the properties that have no `Sym`.
    fn explicit_type_of_symbol(
        &mut self,
        sym: Sym,
        diagnostic: Option<&mut Reported>,
    ) -> Option<TypeId> {
        // `for (var b of a); for (var c of b); ..`
        if self.is_stack_low() {
            return None;
        }
        let sym = match self.resolve_symbol(sym) {
            AliasTarget::Symbol(target) => self.files().canonical(target),
            // `cloneTypeAsModuleType` of a property has that property's flags and declaration.
            AliasTarget::Property(TypeId::NEVER, _, Some(ty))
                if let TypeData::Anon { origin, .. } = *self.data(ty)
                    && let Origin::Namespace { module, .. } = origin =>
            {
                return self.explicit_type_of_symbol(module, diagnostic).map(|_| ty);
            }
            AliasTarget::Property(obj, name, _) => {
                return self.explicit_type_of_property(obj, name, diagnostic);
            }
            AliasTarget::Unknown => return None,
        };
        // `combineValueAndTypeSymbols`: the value is a property.
        if let Some((alias, TransientKind::Combined)) = self.files().alias_of_transient_symbol(sym)
            && let Some((obj, name)) = self.symbol_from_variable(alias)
        {
            return self.explicit_type_of_property(obj, name, diagnostic);
        }
        self.resolve_explicit_type(SymbolInDottedName::Declared(sym), |c| {
            c.explicit_type_of_resolved_symbol(sym, diagnostic)
        })
    }

    /// The rest of `getExplicitTypeOfSymbol`, for `sym` or an instantiation of it.
    fn explicit_type_of_resolved_symbol(
        &mut self,
        sym: Sym,
        diagnostic: Option<&mut Reported>,
    ) -> Option<TypeId> {
        if let Some(listed) = self.members_that_narrow_of_any(sym) {
            return Some(listed);
        }
        let flags = self.files().flags(sym);
        let declares_its_type =
            SymFlags::FUNCTION | SymFlags::METHOD | SymFlags::CLASS | SymFlags::VALUE_MODULE;
        if flags.intersects(declares_its_type) {
            return Some(self.type_of_symbol(sym));
        }
        if !flags.intersects(SymFlags::VARIABLE | SymFlags::PROPERTY) {
            return None;
        }
        let (f, declaration) = self.files().value_declaration(sym)?;
        // The result is the variable's type, so an optional parameter may be `undefined`.
        if self.is_declaration_with_explicit_type_annotation(f, declaration) {
            return Some(self.type_of_symbol(sym));
        }
        // The variable in `for (const f of fs)` has `fs`'s element type, as far as annotations
        // determine the type of `fs`.
        let (hir, bound) = (self.hir(f), self.bound(f));
        if let Decl::Var(pat) = declaration
            && let PatParent::Var(d) = bound.pat_parent[pat.idx()]
        {
            let stmt = bound.var_stmt[d.idx()];
            if stmt.is_some()
                && let Parent::Stmt(owner) = bound.parent_of_stmt(stmt)
                && let StmtKind::ForOf {
                    left,
                    expr,
                    is_await,
                    ..
                } = hir[owner].kind
                && left == stmt
                && let Some(iterable) = self.explicit_type(f, expr, None)
            {
                let usage = if is_await {
                    super::symbols::IterationUse::ForAwaitOfInFlow
                } else {
                    super::symbols::IterationUse::ForOfInFlow
                };
                let element =
                    self.iterated_type_or_element_type(usage, iterable, TypeId::UNDEFINED, None);
                return Some(element.unwrap_or(TypeId::ANY));
            }
        }
        if let Some(diagnostic) = diagnostic
            && let Some(at) = self.error_span_of_declaration(f, declaration)
        {
            diagnostic.add_related_info(self.new_diagnostic(at, 2782, &[Arg::Sym(sym)]));
        }
        None
    }

    /// `getExplicitThisType`: the declared type of `this`. Nothing is narrowed.
    fn explicit_this_type(&mut self, file: FileId, e: ExprId) -> Option<TypeId> {
        if let Some(function) = self.function_directly_around(file, e)
            && let Some(this) = self.instance_this_type_in(file, function)
        {
            return Some(this);
        }
        let (class, side) = match self.this_container(file, e)? {
            Err(class_container) => class_container,
            Ok(func) => {
                let this_ty = self.hir(file)[func].this_ty(self.hir(file));
                if this_ty.is_some() {
                    let this = SymbolInDottedName::ThisParameter(file, func);
                    return self.resolve_explicit_type(this, |c| {
                        Some(c.type_of_this_parameter(file, func))
                    });
                }
                // `getExplicitTypeOfSymbol(signature.thisParameter)`: a `this` parameter without a
                // type annotation has no explicit type, and the class isn't consulted.
                if self.hir(file)[func].this_param.is_some() {
                    return None;
                }
                // `assignContextualParameterTypes` gives a function without a `this` parameter a
                // copy of its contextual signature's, which has the original's declaration:
                // `this: T`.
                if let FnOwner::Expr(owner) = self.bound(file).fns[func.idx()].owner
                    && self.is_context_sensitive_function_or_method(file, func, owner)
                    && let Some(sig) = self.adopted_signature(file, func)
                    && let Some(this) = self.sig_this_type(sig)
                {
                    return Some(this);
                }
                let FnOwner::Member(m) = self.bound(file).fns[func.idx()].owner else {
                    return None;
                };
                let MemberOwner::Class(class) = self.bound(file).member_owner[m.idx()] else {
                    return None;
                };
                (class, ClassSide::of(self.hir(file)[m].flags))
            }
        };
        let sym = self.class_sym(file, class);
        Some(match side {
            ClassSide::Static => self.type_of_symbol(sym),
            ClassSide::Instance => self.intern(TypeData::ThisParam(sym)),
        })
    }

    /// The `getResolvedSignature` branch of `getEffectsSignature`. tsgo caches the result
    /// unconditionally, including resolutions made during the analysis of a flow loop or inside a
    /// cycle, where the resolved signature itself isn't cached. Without this cache every visit of a
    /// condition or call node resolves the call again, which is exponential in the number of guard
    /// and assertion calls.
    fn resolved_effects_signature(&mut self, file: FileId, call: ExprId) -> Option<SigId> {
        if let Some(cached) = (self.p.resolved_effects_signatures).get(&self.task, &(file, call)) {
            return cached;
        }
        let (reported, interruptions) = (self.reported.len(), self.interruptions());
        let resolved = self.resolved_signature(file, call);
        // The call isn't resolved from these types of the loop again. What's still here wasn't stored with the
        // signature, and a frame in progress that's checked again would drop it.
        if self.reported.len() != reported
            && self.is_in_flow_loop()
            && interruptions == self.interruptions()
        {
            self.log_reported_in_flow_loop(reported, file, call);
        }
        // `UNRESOLVED` means the query hit the depth or stack limit.
        if resolved.ret != TypeId::UNRESOLVED {
            let (key, stored) = ((file, call), Stored::new());
            (self.p.resolved_effects_signatures).rewrite(&self.task, key, resolved.sig, stored);
        }
        resolved.sig
    }

    /// `getEffectsSignature` for the call of a `Flow::Call` node.
    pub(super) fn effects_signature(&mut self, file: FileId, call: ExprId) -> Option<SigId> {
        self.effects_signature_and_is_cached(file, call).0
    }

    /// `effects_signature`, plus whether the result is cached in `effects_signatures`.
    fn effects_signature_and_is_cached(
        &mut self,
        file: FileId,
        call: ExprId,
    ) -> (Option<SigId>, bool) {
        if let Some(known) = self.p.effects_signatures.get(&self.task, &(file, call)) {
            return (known, true);
        }
        let begun = self.begin_effects_signature();
        let mut required_resolution = false;
        let (sig, _) = self
            .run_memoizable(|c| c.effects_signature_uncached(file, call, &mut required_resolution));
        let is_cached = self.assign_effects_signature(file, call, sig, begun, required_resolution);
        (sig, is_cached)
    }

    /// Starts an evaluation of `getEffectsSignature`. Returns the state `assign_effects_signature`
    /// needs: `work`, `cycles`, `limits`, and whether a query of the task had re-entered itself.
    /// That last flag is cleared so the evaluation records its own.
    fn begin_effects_signature(&mut self) -> (u64, u64, u64, bool) {
        let closed_a_cycle = std::mem::take(&mut self.task.closed_a_cycle);
        (self.work, self.cycles, self.limits, closed_a_cycle)
    }

    /// `links.effectsSignature = signature` in `getEffectsSignature`. It's assigned even from a
    /// loop's incomplete type, and it overwrites what a nested evaluation assigned. Returns false
    /// and stores nothing if a query was rejected where tsgo has a result.
    fn assign_effects_signature(
        &mut self,
        file: FileId,
        node: ExprId,
        sig: Option<SigId>,
        (work, cycles, limits, closed_a_cycle): (u64, u64, u64, bool),
        required_resolution: bool,
    ) -> bool {
        let is_circular = self.task.closed_a_cycle;
        self.task.closed_a_cycle |= closed_a_cycle;
        // Native stack or query depth ran out, a limit was hit that is reported from elsewhere,
        // or the resolution of the call has no result.
        let is_cut_short = self.rejected_at >= work && self.cycles != cycles
            || self.limits != limits
            || required_resolution
                && (self.p.resolved_effects_signatures)
                    .get(&self.task, &(file, node))
                    .is_none();
        if is_circular || is_cut_short || self.is_stack_low() {
            return false;
        }
        (self.p.effects_signatures).rewrite(&self.task, (file, node), sig, Stored::new());
        true
    }

    /// Whether the walk may take `skip_to_dominator` and leap over antecedents below a dominator.
    #[inline]
    fn takes_far_short_cuts(&self, walk: &Walk) -> bool {
        self.reads_types_alone
            || !walk.is_exact
                && self.flow_memo.far_short_cuts_get_too_deep_in != Some(walk.reference.file)
    }

    /// Waits twice as long after each try in a row that passed few nodes, so that a walk through
    /// nodes that can't be skipped doesn't pay for a search at each of them. The steps it takes in
    /// between are at most as many as it had to take before.
    fn try_to_skip(&mut self, walk: &mut Walk, flow: FlowId) -> Option<(FlowId, FlowId)> {
        let steps = walk.steps;
        let has_far_skipped = walk.has_far_skipped(flow);
        if self.takes_far_short_cuts(walk)
            && (has_far_skipped || steps > walk.next_far_skip.max(self.steps_before_far_skip(walk)))
        {
            let skipped = self.skip_to_dominator(walk, flow);
            walk.far_skipped = match skipped {
                Some((arrived_at, _)) if arrived_at.0 == walk.far_skipped.0 => {
                    (arrived_at.0, flow.0.max(walk.far_skipped.1))
                }
                Some((arrived_at, _)) => (arrived_at.0, flow.0),
                None if has_far_skipped => (0, 0),
                None => walk.far_skipped,
            };
            walk.steps_between_far_skips = match skipped {
                Some((_, passed)) if passed >= WORTHWHILE_FAR_SKIP => 0,
                Some(_) if has_far_skipped => walk.steps_between_far_skips,
                _ => (walk.steps_between_far_skips.saturating_mul(2)).max(WORTHWHILE_FAR_SKIP),
            };
            walk.next_far_skip = steps.saturating_add(walk.steps_between_far_skips);
            if let Some((arrived_at, _)) = skipped {
                if !self.reads_types_alone {
                    walk.invocations_passed_by_skip =
                        self.count_invocations_passed_by_skip(flow, arrived_at);
                }
                // The stretch may have shared nodes in it, and nobody knows which.
                walk.is_unshareable |= self.is_automatic_type(walk.declared);
                return Some((arrived_at, FlowId::NONE));
            }
        }
        let skipped = self.skip_unrelated_nodes(walk, flow);
        walk.steps_between_skips = if walk.steps - steps >= WORTHWHILE_SKIP {
            0
        } else {
            walk.steps_between_skips.saturating_mul(2).max(1)
        };
        walk.next_skip = walk.steps.saturating_add(walk.steps_between_skips);
        skipped
    }

    /// How many steps a walk takes before it tries `skip_to_dominator`. Where the index is there, as many as a try costs.
    /// Otherwise n names behind n loops take `FAR_WALK` steps each, or n where that is less.
    fn steps_before_far_skip(&mut self, walk: &mut Walk) -> u32 {
        if let Some(for_test) = self.flow_memo.far_walk {
            return for_test;
        }
        let file = walk.reference.file;
        if self.flow_memo.dominators.file == Some(file) {
            return WORTHWHILE_FAR_SKIP;
        }
        let nodes = self.bound(file).flow.len() as u64;
        let taken = &mut self.flow_memo.steps_of_long_walks;
        if taken.0 != Some(file) {
            *taken = (Some(file), 0);
        }
        taken.1 += u64::from(walk.steps - walk.steps_counted);
        walk.steps_counted = walk.steps;
        match taken.1 > nodes * STEPS_A_NODE_FOR_INDEX {
            true => WORTHWHILE_FAR_SKIP,
            false => FAR_WALK,
        }
    }

    /// FOR SPEED. Follows a walk from `flow` through the nodes of its run that leave the reference
    /// alone: idle calls, array mutations, and assignments to something else. Returns where it ends
    /// up and the last shared node it passed. Only that one can have an entry in `sharedFlows`,
    /// because every walk for the reference that enters these nodes leaves them at the same place.
    /// Without this, n references after n assignments take n * n steps.
    #[inline(never)]
    fn skip_unrelated_nodes(&mut self, walk: &mut Walk, flow: FlowId) -> Option<(FlowId, FlowId)> {
        let reference = &walk.reference;
        let file = reference.file;
        let bound = self.bound(file);
        let antecedent = |flow: u32| match bound.flow[flow as usize] {
            Flow::Assign { before, .. }
            | Flow::Call { before, .. }
            | Flow::ArrayMutation { before, .. } => Some(before),
            _ => None,
        };
        antecedent(flow.0)?;
        let root = root_key(reference.root);
        if root == 0 || reference.unresolved.get() != 0 || self.task.file != Some(file) {
            return None;
        }
        let is_automatic = self.is_automatic_type(walk.declared);
        if self.flow_memo.runs.file != Some(file) {
            self.index_flow_runs(file);
        }
        let runs = &self.flow_memo.runs;
        let (mut last_related, _) = runs.nodes_about(root, reference, flow);
        if is_automatic {
            last_related = last_related.max(runs.last_mutation_about(root, flow.0));
        }
        if !reference.path.is_empty() {
            last_related = last_related.max(self.find_last_unsettled_key(file, flow.0));
        }
        let runs = &self.flow_memo.runs;
        let position = runs.position[flow.idx()];
        let start = runs.nodes[position as usize].run_start;
        let up_to_here = &runs.nodes[start as usize..=position as usize];
        let mut first_passed =
            start + up_to_here.partition_point(|node| node.flow <= last_related) as u32;
        if first_passed > position {
            return None;
        }
        if let Some(call) = self.find_last_busy_call(file, start, position) {
            first_passed = first_passed.max(call + 1);
            if first_passed > position {
                return None;
            }
        }
        let runs = &self.flow_memo.runs;
        let first = runs.nodes[first_passed as usize];
        let last_shared = match runs.nodes.get(first.next_shared as usize) {
            Some(shared) if first.next_shared <= position => FlowId(shared.flow),
            _ => FlowId::NONE,
        };
        walk.steps = walk.steps.saturating_add(position - first_passed);
        Some((antecedent(first.flow)?, last_shared))
    }

    /// FOR SPEED. Follows a walk for a name from `flow`, a compound assignment to it, through the
    /// earlier ones in its run and what leaves the name alone in between. Returns where it ends up,
    /// how many compound assignments it passed, and how many nodes. Each of them takes the base
    /// type of a literal type, as the one at `flow` does afterwards, so only the depth of the walk
    /// depends on them. Without this, n references between n assignments `x += 1` take n * n steps.
    ///
    /// The outermost invocation of a walk passes shared nodes too, which every assignment in a
    /// `try` block is: `sharedFlows` has no entry until an invocation returns, and the outermost one
    /// returns last, so nothing looks up what it adds.
    #[inline(never)]
    fn skip_compound_assignments(
        &mut self,
        walk: &Walk,
        flow: FlowId,
        is_outermost: bool,
    ) -> Option<(FlowId, u32, u32)> {
        let reference = &walk.reference;
        let file = reference.file;
        let root = root_key(reference.root);
        if root == 0
            || !reference.path.is_empty()
            || reference.unkeyed != usize::MAX
            || self.task.file != Some(file)
            || self.is_automatic_type(walk.declared)
        {
            return None;
        }
        if self.flow_memo.runs.file != Some(file) {
            self.index_flow_runs(file);
        }
        let runs = &self.flow_memo.runs;
        let here = (root, TestSubjects::NO_PROPERTY, flow.0);
        let here = runs.assignments.binary_search(&here).ok()?;
        let mut first = runs.first_compound_assignment[here] as usize;
        if first == here {
            return None;
        }
        let position = runs.position[flow.idx()];
        if !is_outermost {
            first += runs.assignments[first..here].partition_point(|it| {
                runs.nodes[runs.position[it.2 as usize] as usize].next_shared < position
            });
            if first == here {
                return None;
            }
        }
        let start = runs.nodes[position as usize].run_start;
        let busy_call = self.find_last_busy_call(file, start, position);
        let runs = &self.flow_memo.runs;
        if let Some(call) = busy_call {
            let call = runs.nodes[call as usize].flow;
            first += runs.assignments[first..here].partition_point(|it| it.2 < call);
        }
        let first_passed = runs.assignments[first].2;
        match self.bound(file).flow[first_passed as usize] {
            Flow::Assign { before, .. } if first < here => Some((
                before,
                (here - first) as u32,
                position - runs.position[first_passed as usize],
            )),
            _ => None,
        }
    }

    /// FOR SPEED. Returns what an earlier walk for the same reference found at `flow`. Only the depth
    /// of the walk depends on the nodes that this one doesn't visit. Without this, n references
    /// between n calls `a.push(x)` take n * n steps, and each step builds a union. So do n
    /// references behind n tests of what they refer to.
    ///
    /// An invocation that isn't the outermost one of its walk may find a shared node in
    /// `sharedFlows` and end there, at a lower depth and after fewer steps. See
    /// `skip_compound_assignments` and `Walk::may_be_too_deep`.
    fn evolved_array_at(
        &mut self,
        walk: &mut Walk,
        flow: FlowId,
        is_outermost: bool,
    ) -> Option<EvolvedArray> {
        let reference = &walk.reference;
        let (root, path) = (root_key(reference.root), reference.path_key());
        let key = (reference.file, flow, root, path);
        let known = *self.flow_memo.evolved_arrays.get(&key)?;
        let references = &self.flow_memo.references_of_kept_walks;
        if (references.get(known.reference as usize)).is_some_and(|kept| kept != reference) {
            return None;
        }
        let ends_as_in_tsgo = is_outermost || !known.passes_shared_node;
        let is_exact = ends_as_in_tsgo && !known.may_be_too_deep;
        let steps = if ends_as_in_tsgo { known.steps } else { 0 };
        let applies = known.declared == walk.declared
            && (is_exact || !walk.is_exact)
            && (ends_as_in_tsgo || !known.follows_finally_block && !walk.has_left_finally_block)
            && walk.steps.saturating_add(steps) < MAX_STEPS;
        if !applies || self.initial_of(walk) != known.initial {
            return None;
        }
        walk.steps += steps;
        walk.has_left_finally_block |= known.follows_finally_block;
        walk.may_be_too_deep |= !is_exact;
        Some(known)
    }

    /// True if `walk` has `marks` and what it has found is final.
    fn is_final_so_far(&self, walk: &Walk) -> bool {
        walk.marks == Some(self.marks_of_walk())
            && !self.relation_too_complex
            && self.reliability == 0
            && self.inline_level == 0
            && self.flow_memo.type_predicates_in_progress.is_empty()
            && self.flow_analysis_disabled.is_empty()
    }

    fn marks_of_walk(&self) -> ((u64, u64), (u64, u64, u64), (u64, u64), (u64, u32)) {
        let memo = &self.flow_memo;
        let reads = (
            memo.reads_of_types_in_loops,
            memo.chains_asked_where_they_stand,
        );
        let stand_ins = (self.taints, self.any_signature_reads);
        (
            self.non_cacheable_mark(),
            self.interruptions(),
            reads,
            stand_ins,
        )
    }

    /// FOR SPEED. `at..end` are antecedents of one label, as indices of `Bound::flow_edges`. Returns
    /// how many of those after the first are reached from it through nodes that leave the reference
    /// alone, so the reference has the same type at them. Each statement of a `try` block is an
    /// antecedent of the handler's label. Without this, n references in the handler of n statements
    /// take n * n steps.
    #[inline(never)]
    fn count_antecedents_with_type_of(&mut self, walk: &Walk, at: u32, end: u32) -> usize {
        let reference = &walk.reference;
        let file = reference.file;
        let root = root_key(reference.root);
        if root == 0
            || reference.unresolved.get() != 0
            || self.task.file != Some(file)
            || self.is_automatic_type(walk.declared)
        {
            return 0;
        }
        if self.flow_memo.runs.file != Some(file) {
            self.index_flow_runs(file);
        }
        let runs = &self.flow_memo.runs;
        let end = runs.ascending_edges_end[at as usize].min(end);
        let Some((&edge, later @ [_, ..])) = self.bound(file).edges(at, end - at).split_first()
        else {
            return 0;
        };
        let (_, next_related) = runs.nodes_about(root, reference, edge);
        let next_related = next_related.min(runs.keys_around(reference, edge).1);
        let mut count = later.partition_point(|later| later.0 < next_related);
        let position = runs.position[edge.idx()];
        let start = runs.nodes[position as usize].run_start;
        // No call between `edge` and the last one counted may be busy.
        let is_clear = |c: &mut Self, count: usize| {
            let last = c.flow_memo.runs.position[later[count - 1].idx()];
            (c.find_last_busy_call(file, start, last)).is_none_or(|call| call <= position)
        };
        if count > 0 && !is_clear(self, count) {
            let (mut clear, mut blocked) = (0, count);
            while blocked - clear > 1 {
                let middle = clear + (blocked - clear) / 2;
                if is_clear(self, middle) {
                    clear = middle;
                } else {
                    blocked = middle;
                }
            }
            count = clear;
        }
        count
    }

    /// Returns the index of the last node in `start..=position` of `FlowRuns::nodes`, which are in
    /// one run, that is a call not known to be idle.
    fn find_last_busy_call(&mut self, file: FileId, start: u32, position: u32) -> Option<u32> {
        let bound = self.bound(file);
        let memo = &mut self.flow_memo;
        let mut at = position;
        let found = loop {
            let known = memo.runs.last_busy_call[at as usize] ^ at;
            if known != at {
                if known == u32::MAX {
                    break known;
                }
                at = known;
                continue;
            }
            let flow = FlowId(memo.runs.nodes[at as usize].flow);
            if matches!(bound.flow[flow.idx()], Flow::Call { .. }) && !memo.is_idle_call(file, flow)
            {
                break at;
            }
            if at == start {
                break u32::MAX;
            }
            at -= 1;
        };
        let mut at = position;
        while at != found {
            let last = &mut memo.runs.last_busy_call[at as usize];
            let known = std::mem::replace(last, found ^ at) ^ at;
            if known == u32::MAX || known == at && at == start {
                break;
            }
            at = if known == at { at - 1 } else { known };
        }
        (found != u32::MAX).then_some(found)
    }

    /// FOR SPEED. Returns the last assignment up to `up_to` at which a walk for an access has a key to name whose name isn't
    /// settled, or 0. Where it is settled, only the walks that `FlowRunsIndex::nodes_about` finds have something to do.
    /// Without this, n assignments `F.prototype[k] = ..` take n * n steps.
    fn find_last_unsettled_key(&mut self, file: FileId, up_to: u32) -> u32 {
        let keys = &self.flow_memo.runs.computed_key_nodes;
        let count = keys.partition_point(|key| key.0 <= up_to);
        let mut left = count;
        let found = loop {
            let runs = &self.flow_memo.runs;
            let known = runs.unsettled_keys[left] as usize;
            if known != left {
                left = known;
                continue;
            }
            let Some(last) = left.checked_sub(1) else {
                break 0;
            };
            let (node, key) = runs.computed_key_nodes[last];
            if !self.is_name_of_key_settled(file, key) {
                break node;
            }
            self.flow_memo.runs.unsettled_keys[left] = last as u32;
        };
        let mut at = count;
        while at != left {
            let known = &mut self.flow_memo.runs.unsettled_keys[at];
            at = std::mem::replace(known, left as u32) as usize;
        }
        found
    }

    #[inline(never)]
    fn index_flow_runs(&mut self, file: FileId) {
        let index = match self.indexes_of_parts(file) {
            Some(indexes) => Arc::clone(self.shared_index_of_runs(file, &indexes.flow)),
            None => Arc::new(self.create_index_of_runs(file)),
        };
        self.flow_memo.runs = FlowRuns {
            file: Some(file),
            last_busy_call: vec![0; index.nodes.len()],
            unsettled_keys: (0..=index.computed_key_nodes.len() as u32).collect(),
            index,
        };
    }

    pub(super) fn shared_index_of_runs<'i>(
        &self,
        file: FileId,
        indexes: &'i FlowIndexes,
    ) -> &'i Arc<FlowRunsIndex> {
        let create = || Arc::new(self.create_index_of_runs(file));
        indexes.runs.get_or_init(create)
    }

    fn create_index_of_runs(&self, file: FileId) -> FlowRunsIndex {
        let trees = self.trees(file);
        let (hir, bound) = (trees.hir, trees.bound);
        // The run of each node at first, then its index in `nodes`.
        let mut position = vec![u32::MAX; bound.flow.len()];
        let mut is_continued = vec![false; bound.flow.len()];
        let mut lengths: Vec<u32> = Vec::new();
        let mut assignments = Vec::new();
        let mut deep_assignments = Vec::new();
        let mut computed_key_nodes = Vec::new();
        let mut array_mutations = Vec::new();
        for (i, &node) in bound.flow.iter().enumerate() {
            let (Flow::Assign { before, .. }
            | Flow::Call { before, .. }
            | Flow::ArrayMutation { before, .. }) = node
            else {
                continue;
            };
            // A node that two nodes follow continues in the first one's run.
            let continues = before.idx() < i
                && position[before.idx()] != u32::MAX
                && !std::mem::replace(&mut is_continued[before.idx()], true);
            if !continues {
                lengths.push(0);
            }
            let run = if continues {
                position[before.idx()]
            } else {
                lengths.len() as u32 - 1
            };
            position[i] = run;
            lengths[run as usize] += 1;
            if let Flow::ArrayMutation { expr, .. } = node
                && let Some(array) = Self::array_of_mutation(hir, expr)
            {
                let about = &mut MutationSubjects {
                    node: i as u32,
                    mutations: &mut array_mutations,
                    concerns_anything: false,
                };
                self.note_chain(trees, array, false, TestSubjects::NO_PROPERTY, about);
                if about.concerns_anything {
                    about.mutations.push((0, i as u32));
                }
            }
            let Flow::Assign { target, .. } = node else {
                continue;
            };
            if let FlowTarget::Expr(e) = target {
                match self.path_of_plain_chain(trees, file, e) {
                    PlainChain::Path(path) => {
                        deep_assignments.push((path, i as u32));
                        continue;
                    }
                    PlainChain::MatchesNothing => continue,
                    PlainChain::No => {}
                }
            }
            let about = &mut AssignmentSubjects {
                node: i as u32,
                assignments: &mut assignments,
                ignores_property: false,
                keys: &mut computed_key_nodes,
            };
            let declared = match target {
                FlowTarget::Expr(e) => {
                    self.note_chain(trees, e, false, TestSubjects::NO_PROPERTY, about);
                    PatId::NONE
                }
                FlowTarget::Var(d) => hir[d].pat,
                FlowTarget::Pat(p) => p,
            };
            if let Some(&symbol) = bound.pat_symbol.get(declared.idx())
                && symbol.is_some()
            {
                about.add(root_key(Root::Symbol(symbol)), TestSubjects::NO_PROPERTY);
            }
            // `for (const k in x?.a)` concerns `x`.
            if let FlowTarget::Var(d) = target
                && let stmt = bound.var_stmt[d.idx()]
                && stmt.is_some()
                && let Parent::Stmt(owner) = bound.parent_of_stmt(stmt)
                && let StmtKind::ForIn { left, expr, .. } = hir[owner].kind
                && left == stmt
            {
                about.ignores_property = true;
                self.note_chain(trees, expr, false, TestSubjects::NO_PROPERTY, about);
            }
        }
        assignments.sort_by_u64(|&(root, first, _)| number_of_pair(root, first));
        deep_assignments.shared_sort_unstable();
        array_mutations.shared_sort_unstable();
        let mut end = 0;
        let starts: Vec<u32> = (lengths.iter())
            .map(|&length| {
                end += length;
                end - length
            })
            .collect();
        let mut next_free = starts.clone();
        let unset = RunNode {
            flow: 0,
            run_start: 0,
            next_shared: u32::MAX,
        };
        let mut nodes = vec![unset; end as usize];
        for (i, position) in position.iter_mut().enumerate() {
            if let Some(free) = next_free.get_mut(*position as usize) {
                nodes[*free as usize].flow = i as u32;
                nodes[*free as usize].run_start = starts[*position as usize];
                *position = std::mem::replace(free, *free + 1);
            }
        }
        for at in (0..nodes.len()).rev() {
            nodes[at].next_shared = if bound.is_shared(FlowId(nodes[at].flow)) {
                at as u32
            } else {
                match nodes.get(at + 1) {
                    Some(next) if next.run_start == nodes[at].run_start => next.next_shared,
                    _ => u32::MAX,
                }
            };
        }
        let mut first_compound_assignment: Vec<u32> = (0..assignments.len() as u32).collect();
        let mut follows_compound_assignment = false;
        for at in 0..assignments.len() {
            let (root, first, node) = assignments[at];
            let is_compound = first == TestSubjects::NO_PROPERTY
                && matches!(
                    bound.flow[node as usize],
                    Flow::Assign { target: FlowTarget::Expr(e), .. }
                        if matches!(hir[e].kind, ExprKind::Ident(_))
                            && bound.get_assignment_target_kind(hir, e) == AssignmentKind::Compound
                );
            if is_compound && follows_compound_assignment {
                let earlier = assignments[at - 1];
                let (from, to) = (position[earlier.2 as usize], position[node as usize]);
                let count_up_to = |node| assignments.partition_point(|&it| it <= (root, 0, node));
                let count_keys_up_to = |node| computed_key_nodes.partition_point(|it| it.0 <= node);
                if earlier.0 == root
                    && from < to
                    && nodes[from as usize].run_start == nodes[to as usize].run_start
                    && count_up_to(earlier.2) == count_up_to(node)
                    && count_keys_up_to(earlier.2) == count_keys_up_to(node)
                {
                    first_compound_assignment[at] = first_compound_assignment[at - 1];
                }
            }
            follows_compound_assignment = is_compound;
        }
        let edges = &bound.flow_edges;
        let mut ascending_edges_end = vec![0; edges.len()];
        for at in (0..edges.len()).rev() {
            let here = position[edges[at].idx()];
            ascending_edges_end[at] = match edges.get(at + 1).map(|next| position[next.idx()]) {
                Some(next)
                    if here < next
                        && next != u32::MAX
                        && nodes[here as usize].run_start == nodes[next as usize].run_start =>
                {
                    ascending_edges_end[at + 1]
                }
                _ => at as u32 + 1,
            };
        }
        FlowRunsIndex {
            position,
            ascending_edges_end,
            nodes,
            assignments,
            deep_assignments,
            first_compound_assignment,
            computed_key_nodes,
            array_mutations,
        }
    }

    /// FOR SPEED. Follows a walk from `before`, the antecedent of the idle call `flow`, through the
    /// idle calls that only one node follows. Returns where it ends up and how many calls it
    /// passed. Idle calls don't affect any walk. Each reference in n consecutive call statements
    /// walks back through the ones before it. To keep that from taking n * n steps, the result is
    /// cached at the call where a long run was entered, and the next walk enters right after that
    /// call.
    fn before_idle_calls(&mut self, file: FileId, flow: FlowId, before: FlowId) -> (FlowId, u32) {
        const LONG: u32 = 32;
        let bound = self.bound(file);
        let memo = &mut self.flow_memo;
        let (mut at, mut passed) = (before, 0u32);
        while let Flow::Call { before, .. } = bound.flow[at.idx()]
            && memo.is_idle_call(file, at)
            && !bound.is_shared(at)
        {
            // An idle call may have appeared since at the node where a cached run ended.
            (at, passed) = match memo.idle_runs.get(at.idx()) {
                Some(&[arrived_at, more]) if more != 0 => (FlowId(arrived_at), passed + 1 + more),
                _ => (before, passed + 1),
            };
        }
        if passed > LONG {
            if memo.idle_runs.is_empty() {
                memo.idle_runs = vec![[0; 2]; bound.flow.len()];
            }
            memo.idle_runs[flow.idx()] = [at.0, passed];
        }
        (at, passed)
    }

    /// Records that `effects_signatures` has an entry for the flow node `flow`'s call. `is_idle`
    /// means the entry is `None`.
    #[inline(never)]
    fn note_settled_call(&mut self, file: FileId, flow: FlowId, is_idle: bool) {
        // Nearly all walks are in the task's file.
        if self.task.file != Some(file) {
            return;
        }
        let words = self.bound(file).flow.len() / 64 + 1;
        let memo = &mut self.flow_memo;
        if memo.settled_calls_of != Some(file) {
            memo.settled_calls_of = Some(file);
            memo.settled_calls.clear();
            memo.settled_calls.resize(words, (0, 0));
            memo.idle_runs.clear();
            memo.runs.file = None;
            memo.dominators.file = None;
        }
        let (word, bit) = (flow.idx() / 64, 1 << (flow.idx() % 64));
        memo.settled_calls[word].0 |= bit;
        if is_idle {
            memo.settled_calls[word].1 |= bit;
        }
    }

    /// `required_resolution` is set if the result is only as cacheable as the call's resolution,
    /// which tracks that itself.
    fn effects_signature_uncached(
        &mut self,
        file: FileId,
        call: ExprId,
        required_resolution: &mut bool,
    ) -> Option<SigId> {
        let hir = self.hir(file);
        let ExprKind::Call(c) = hir[call].kind else {
            return None;
        };
        let callee = hir[c].callee;
        // "A call expression parented by an expression statement is a potential assertion. Other
        // call expressions are potential type predicate function calls."
        let func_type = if self.is_expression_statement(file, call) {
            self.explicit_type(file, callee, None)?
        } else if matches!(hir[callee].kind, ExprKind::Super) {
            return None;
        } else {
            // `checkNonNullType(getOptionalExpressionType(..))`, `checkNonNullExpression`
            let ty = match (self.check_expression_again(file, callee), hir[c].chain) {
                (ty, Chain::No) => ty,
                (_, chain) => self.chain_receiver(file, callee, chain).0,
            };
            self.check_non_null_type(file, callee, ty)
        };
        self.effects_signature_of_function_type(file, call, func_type, required_resolution)
    }

    /// `node.Parent.Kind == KindExpressionStatement`
    fn is_expression_statement(&self, file: FileId, e: ExprId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let statement = match bound.parent_of_expr(e) {
            Parent::Stmt(statement) => statement,
            Parent::None => {
                return hir.kind(hir.parent(hir.node(e))) == Kind::ExpressionStatement;
            }
            _ => StmtId::NONE,
        };
        statement.is_some()
            && !is_parenthesized(hir, e)
            && matches!(hir[statement].kind, StmtKind::Expr(_))
            && !bound.is_head_of_for(hir, statement)
    }

    /// The end of `getEffectsSignature`, once it has `funcType`.
    fn effects_signature_of_function_type(
        &mut self,
        file: FileId,
        call: ExprId,
        func_type: TypeId,
        required_resolution: &mut bool,
    ) -> Option<SigId> {
        let sigs = self.signatures(func_type, SignatureKind::Call);
        let sig = match sigs[..] {
            [only] if self.sig_type_params(only).is_empty() => only,
            _ => {
                if !(sigs.iter()).any(|&s| self.has_type_predicate_or_never_return_type(s)) {
                    return None;
                }
                *required_resolution = true;
                self.resolved_effects_signature(file, call)?
            }
        };
        self.has_type_predicate_or_never_return_type(sig)
            .then_some(sig)
    }

    /// `hasTypePredicateOrNeverReturnType`
    fn has_type_predicate_or_never_return_type(&mut self, sig: SigId) -> bool {
        if self.sig_predicate(sig).is_some() {
            return true;
        }
        // A signature made of several has the first one's declaration.
        let mut declared = sig;
        while let SigData::Synth(several) = *self.types().sig(declared)
            && let Some(&first) = several.of.first()
        {
            declared = first;
        }
        let Some((file, func, _)) = self.sig_decl(declared) else {
            return false;
        };
        // `getReturnTypeFromAnnotation`
        let ret = self.hir(file)[func].ret;
        ret.is_some()
            && match self.hir(file)[ret].kind {
                TypeNodeKind::Predicate { .. } => false,
                TypeNodeKind::Keyword(keyword) => keyword == Keyword::Never,
                _ => self.type_from_node(file, ret).is_never(),
            }
    }

    fn narrow_by_assertion(&mut self, reference: &Reference, ty: TypeId, call: ExprId) -> TypeId {
        let file = reference.file;
        let Some(sig) = self.effects_signature(file, call) else {
            return ty;
        };
        let hir = self.hir(file);
        let ExprKind::Call(c) = hir[call].kind else {
            return ty;
        };
        match self.sig_predicate(sig) {
            Some(predicate) if predicate.asserts => {
                // A generic assertion has to be resolved to know what it asserts.
                let predicate = if self.sig_type_params(sig).is_empty() {
                    predicate
                } else {
                    match self
                        .resolved_effects_signature(file, call)
                        .and_then(|s| self.sig_predicate(s))
                    {
                        Some(p) => p,
                        None => return ty,
                    }
                };
                self.apply_predicate(reference, ty, sig, predicate, c, true)
            }
            _ => ty,
        }
    }

    /// `isReachableFlowNode`
    pub(super) fn is_reachable(&mut self, file: FileId, flow: FlowId) -> bool {
        let outer = std::mem::take(&mut self.flow_memo.unreachable_in_this_walk);
        let reachable = self.is_reachable_worker(file, flow, &mut Vec::new());
        self.flow_memo.unreachable_in_this_walk = outer;
        self.last_flow_node = (file, flow, reachable);
        reachable
    }

    /// `isReachableFlowNodeWorker`
    fn is_reachable_worker(
        &mut self,
        file: FileId,
        mut flow: FlowId,
        reduced: &mut Vec<(FlowId, FlowId)>,
    ) -> bool {
        let bound = self.bound(file);
        // TypeScript calls itself at a shared node and stores the result. A function with 30,000
        // statements has that many in a row, so here these invocations wait in a list, outermost
        // first.
        // `None` if a label is reduced. The number is `unsettled_answers_used` when the visit began.
        let mut shared: SmallVec<[(FlowId, Option<(Memoizable, u64)>); 2]> = SmallVec::new();
        // FOR SPEED. Assignments, conditions and idle calls are as reachable as the node before
        // them. `lastFlowNode` only ends the walk for a statement at the statement before it until
        // a reference in between asks about its declaration. To keep n statements from taking
        // n * n steps, some nodes of a long row of such nodes remember where the row ends.
        const LONG: u32 = 32;
        let mut row: SmallVec<[FlowId; 4]> = SmallVec::new();
        let mut row_len = 0u32;
        // The type at a compound assignment asks at each assignment on its way back: each walk starts one node in front of the last one and passes the same nodes again: the cube of their number, all told.
        const LONG_WALK: u32 = 256;
        let first_label = match bound.flow_depth >= LONG_WALK {
            true => reduced.iter().map(|it| it.0.0).min().unwrap_or(u32::MAX),
            false => 0,
        };
        let reachable = loop {
            if (file, flow) == (self.last_flow_node.0, self.last_flow_node.1) {
                break self.last_flow_node.2;
            }
            let is_in_row = !bound.is_shared(flow)
                && match bound.flow[flow.idx()] {
                    Flow::Assign { .. } | Flow::Cond { .. } | Flow::ArrayMutation { .. } => true,
                    Flow::Call { .. } => self.flow_memo.is_idle_call(file, flow),
                    _ => false,
                };
            if !is_in_row {
                self.note_reachable_like(file, &mut row, flow);
                row_len = 0;
            } else if self.flow_memo.reachable_like_of == Some(file)
                && let end = self.flow_memo.reachable_like[flow.idx()]
                && end.is_some()
            {
                flow = end;
                continue;
            } else {
                if row_len.is_multiple_of(LONG) {
                    row.push(flow);
                }
                row_len += 1;
            }
            // With a label reduced, the answer isn't the one for the node by itself.
            if flow.0 < first_label || bound.is_shared(flow) && reduced.is_empty() {
                if let Some(cached_reachable) =
                    self.p.flow_node_reachable.get(&self.task, &(file, flow))
                {
                    break cached_reachable;
                }
                if self.flow_memo.unreachable_in_this_walk.contains(&flow) {
                    self.flow_memo.unsettled_answers_used += 1;
                    break false;
                }
                let before = self.flow_memo.unsettled_answers_used;
                shared.push((flow, Some((self.begin_memoizable(), before))));
            } else if bound.is_shared(flow) {
                if self.flow_memo.unreachable_in_this_walk.contains(&flow) {
                    break false;
                }
                shared.push((flow, None));
            }
            match bound.flow[flow.idx()] {
                Flow::Unreachable => break false,
                Flow::Start { .. } | Flow::StartInvoked { .. } => break true,
                Flow::Assign { before, .. }
                | Flow::Cond { before, .. }
                | Flow::ArrayMutation { before, .. } => flow = before,
                Flow::Call { before, call } => {
                    let sig = if self.flow_memo.is_idle_call(file, flow) {
                        None
                    } else {
                        let (sig, is_cached) = self.effects_signature_and_is_cached(file, call);
                        if is_cached {
                            self.note_settled_call(file, flow, sig.is_none());
                        }
                        sig
                    };
                    if let Some(sig) = sig
                        && (self.asserts_false_expression(file, call, sig)
                            || self.sig_return(sig).is_never())
                    {
                        break false;
                    }
                    flow = before;
                }
                Flow::Switch { before, stmt, from } => {
                    if from == Flow::NO_CLAUSE && self.is_exhaustive_switch(file, stmt) {
                        break false;
                    }
                    flow = before;
                }
                Flow::Reduce {
                    before,
                    label,
                    instead,
                } => {
                    if self.is_stack_low() {
                        break true;
                    }
                    // "Cache is unreliable once we start adjusting labels"
                    self.last_flow_node.1 = FlowId::NONE;
                    reduced.push((label, instead));
                    let outer = std::mem::take(&mut self.flow_memo.unreachable_in_this_walk);
                    let reachable = self.is_reachable_worker(file, before, reduced);
                    self.flow_memo.unreachable_in_this_walk = outer;
                    reduced.pop();
                    break reachable;
                }
                Flow::Label { .. } => {
                    // One native frame per label. With `allowUnreachableCode: true` no earlier
                    // statement has filled the cache.
                    if self.is_stack_low() {
                        break true;
                    }
                    break branch_label_antecedents(bound, flow, reduced)
                        .iter()
                        .any(|&edge| self.is_reachable_worker(file, edge, reduced));
                }
                Flow::Loop { start, len } => match bound.edges(start, len).first() {
                    Some(&entry) => flow = entry,
                    None => break false,
                },
            }
        };
        self.note_reachable_like(file, &mut row, flow);
        while let Some((flow, begun)) = shared.pop() {
            let is_memoizable = begun.is_some_and(|(begun, before)| {
                self.end_memoizable(begun).is_some()
                    && self.flow_memo.unsettled_answers_used == before
            });
            if is_memoizable {
                (self.p.flow_node_reachable).rewrite(&mut self.task, (file, flow), reachable);
            } else if !reachable {
                self.flow_memo.unreachable_in_this_walk.insert(flow);
            }
        }
        reachable
    }

    /// Records that the nodes in `row` are as reachable as `end`, and empties `row`. The last one
    /// is fewer than `LONG` steps from `end`.
    fn note_reachable_like(&mut self, file: FileId, row: &mut SmallVec<[FlowId; 4]>, end: FlowId) {
        // Calls are only known to be idle in the task's file.
        if row.len() > 1 && self.task.file == Some(file) {
            cold_path();
            let nodes = self.bound(file).flow.len();
            let memo = &mut self.flow_memo;
            if memo.reachable_like_of != Some(file) {
                memo.reachable_like_of = Some(file);
                memo.reachable_like.clear();
                memo.reachable_like.resize(nodes, FlowId::NONE);
            }
            for &flow in &row[..row.len() - 1] {
                memo.reachable_like[flow.idx()] = end;
            }
        }
        row.clear();
    }

    /// `isPostSuperFlowNode`
    pub(super) fn is_post_super(
        &mut self,
        file: FileId,
        mut flow: FlowId,
        reduced: &mut Vec<(FlowId, FlowId)>,
    ) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        // The shared nodes passed so far, which get the result stored. See `is_reachable_worker`.
        let mut shared: SmallVec<[FlowId; 8]> = SmallVec::new();
        let is_post_super = loop {
            if bound.is_shared(flow) {
                if let Some(&cached_post_super) =
                    self.flow_memo.flow_node_post_super.get(&(file, flow))
                {
                    break cached_post_super;
                }
                shared.push(flow);
            }
            match bound.flow[flow.idx()] {
                // Unreachable nodes are skipped.
                Flow::Unreachable => break true,
                Flow::Start { .. } | Flow::StartInvoked { .. } => break false,
                Flow::Assign { before, .. }
                | Flow::Cond { before, .. }
                | Flow::ArrayMutation { before, .. }
                | Flow::Switch { before, .. } => {
                    flow = before;
                }
                Flow::Call { before, call } => {
                    if matches!(hir[call].kind, ExprKind::Call(c) if matches!(hir[hir[c].callee].kind, ExprKind::Super))
                    {
                        break true;
                    }
                    flow = before;
                }
                // One native frame per label from here on.
                Flow::Reduce { .. } | Flow::Label { .. } if self.is_stack_low() => break true,
                Flow::Reduce {
                    before,
                    label,
                    instead,
                } => {
                    reduced.push((label, instead));
                    let is_post_super = self.is_post_super(file, before, reduced);
                    reduced.pop();
                    break is_post_super;
                }
                Flow::Label { .. } => {
                    break branch_label_antecedents(bound, flow, reduced)
                        .iter()
                        .all(|&edge| self.is_post_super(file, edge, reduced));
                }
                Flow::Loop { start, len } => match bound.edges(start, len).first() {
                    Some(&entry) => flow = entry,
                    None => break true,
                },
            }
        };
        for flow in shared {
            let post_super_cache = &mut self.flow_memo.flow_node_post_super;
            post_super_cache.insert((file, flow), is_post_super);
        }
        is_post_super
    }

    /// `checkExpressionCached`. Returns `e`'s type, computed with an empty `flowLoopStack` and an
    /// empty `flowTypeCache`. Only its callers read `links.resolvedType`, each once.
    /// `checkExpression` computes the type again.
    fn type_of_expr_outside_loops(&mut self, file: FileId, e: ExprId) -> TypeId {
        self.outside_flow_loops(|c| c.check_expression_again(file, e))
    }

    pub(super) fn note_checked_with_incomplete_walk(&mut self, file: FileId, e: ExprId) {
        let checked = &mut self.flow_memo.checked_with_incomplete_walk;
        // The next check may report an error, and a task that finds the stored type doesn't know that there's one.
        if checked.insert((file, e)) && self.task.file != Some(file) {
            self.note_error_in(file);
        }
    }

    pub(super) fn is_checked_with_incomplete_walk(&self, file: FileId, e: ExprId) -> bool {
        (self.flow_memo.checked_with_incomplete_walk).contains(&(file, e))
    }

    /// `checkExpression(e)` from somewhere else than the check of `e`'s parent, which may have
    /// checked `e` before. `checkExpression` stores nothing, so every reference in `e` is walked
    /// again, and what the second check finds is reported too. The result only differs from the
    /// stored type after a walk that ended with an incomplete type.
    pub(super) fn check_expression_again(&mut self, file: FileId, e: ExprId) -> TypeId {
        if !self.is_checked_with_incomplete_walk(file, e) {
            return self.type_of_expr(file, e);
        }
        self.check_expression_anew(file, e)
    }

    /// `checkExpression(e)` without any of the types that are stored or kept for the time being, and
    /// what it finds is reported.
    pub(super) fn check_expression_anew(&mut self, file: FileId, e: ExprId) -> TypeId {
        cold_path();
        let found_outside = self.set_rechecked_aside();
        let level = self.inference_contexts.len();
        let level = std::mem::replace(&mut self.context_free_level, level);
        let depth = self.flow_type_cache.depth;
        if self.flow_loops.is_empty() {
            self.flow_type_cache.depth = usize::MAX;
        }
        let outer = self.begin_recheck();
        let ty = self.check_expression_ex(file, e, CheckMode::empty());
        self.check_expression(file, e);
        self.end_recheck(outer);
        self.flow_type_cache.depth = depth;
        self.context_free_level = level;
        self.restore_rechecked(found_outside);
        ty
    }

    /// Runs `compute` with an empty `flowLoopStack` and an empty `flowTypeCache`, as in
    /// `checkExpressionCached`.
    pub(super) fn outside_flow_loops<R>(&mut self, compute: impl FnOnce(&mut Self) -> R) -> R {
        let loops = std::mem::take(&mut self.flow_loops);
        let cache = FlowTypeCache::empty(self.stack.len());
        let cache = std::mem::replace(&mut self.flow_type_cache, cache);
        let result = compute(self);
        self.flow_type_cache = cache;
        self.flow_loops = loops;
        result
    }

    /// `isExhaustiveSwitchStatement`
    fn is_exhaustive_switch(&mut self, file: FileId, stmt: StmtId) -> bool {
        let links = self.flow_memo.switch_statement_links.entry((file, stmt));
        let links = links.or_default();
        match links.exhaustive_state {
            ExhaustiveState::Unknown => links.exhaustive_state = ExhaustiveState::Computing,
            // "Resolve circularity to false"
            ExhaustiveState::Computing => {
                links.exhaustive_state = ExhaustiveState::False;
                return false;
            }
            state => return state == ExhaustiveState::True,
        }
        let depth = self.stack.len();
        self.flow_memo.exhaustive_states_computing.push(depth);
        let coverage = self.compute_exhaustive_switch_statement(file, stmt);
        self.flow_memo.exhaustive_states_computing.pop();
        let links = self.flow_memo.switch_statement_links.entry((file, stmt));
        let links = links.or_default();
        if links.exhaustive_state == ExhaustiveState::Computing {
            links.exhaustive_state = match coverage {
                SwitchCoverage::Exhaustive => ExhaustiveState::True,
                SwitchCoverage::Partial => ExhaustiveState::False,
                SwitchCoverage::Unresolved => ExhaustiveState::Unknown,
            };
        }
        links.exhaustive_state == ExhaustiveState::True
    }

    /// `computeExhaustiveSwitchStatement`
    fn compute_exhaustive_switch_statement(
        &mut self,
        file: FileId,
        stmt: StmtId,
    ) -> SwitchCoverage {
        let hir = self.hir(file);
        let StmtKind::Switch { expr, cases } = hir[stmt].kind else {
            return SwitchCoverage::Partial;
        };
        if let ExprKind::Unary {
            op: UnOp::Typeof,
            operand,
        } = hir[expr].kind
            && !is_parenthesized(hir, expr)
        {
            let Some(witnesses) = self.switch_typeof_witnesses(file, cases) else {
                return SwitchCoverage::Partial;
            };
            let ty = self.type_of_expr_outside_loops(file, operand);
            let ty = self.base_constraint_of(ty).unwrap_or(ty);
            if ty == TypeId::UNRESOLVED {
                return SwitchCoverage::Unresolved;
            }
            let not_equal = not_equal_facts_from_typeof_switch(&witnesses, 0, 0);
            // A type that can be anything is covered by all possible `typeof` results.
            if self.has_any_flag(ty) || ty == TypeId::UNKNOWN {
                return SwitchCoverage::exhaustive_if(
                    facts::ALL_TYPEOF_NE & not_equal == facts::ALL_TYPEOF_NE,
                );
            }
            // `someType` tests `never` itself, which has no facts: the condition holds vacuously.
            if ty.is_never() {
                return SwitchCoverage::exhaustive_if(not_equal != 0);
            }
            let parts = self.parts(ty);
            return SwitchCoverage::exhaustive_if(
                !(parts.iter()).any(|&m| self.type_facts(m, not_equal) == not_equal),
            );
        }
        let ty = self.type_of_expr_outside_loops(file, expr);
        if ty == TypeId::UNRESOLVED {
            return SwitchCoverage::Unresolved;
        }
        let ty = self.base_constraint_of(ty).unwrap_or(ty);
        // `isLiteralType`
        if !self.is_every_type_unit(ty) {
            return SwitchCoverage::Partial;
        }
        let switch_types = self.get_switch_clause_types(file, stmt);
        if switch_types.contains(&TypeId::UNRESOLVED) {
            return SwitchCoverage::Unresolved;
        }
        let is_neither_unit_type_nor_never = |&t: &TypeId| !self.is_unit(t) && !t.is_never();
        if switch_types.is_empty() || switch_types.iter().any(is_neither_unit_type_nor_never) {
            return SwitchCoverage::Partial;
        }
        // `eachTypeContainedIn`: by type identity, not by comparability.
        if switch_types.len() < 16 {
            return SwitchCoverage::exhaustive_if(self.every_type(ty, |c, m| {
                switch_types.contains(&c.with_freshness(m, false))
            }));
        }
        let switch_types: crate::util::FxHashSet<TypeId> = switch_types.iter().copied().collect();
        SwitchCoverage::exhaustive_if(self.every_type(ty, |c, m| {
            switch_types.contains(&c.with_freshness(m, false))
        }))
    }

    // ───────────────────────────── keys that a walk resolves ─────────────────────────────

    /// Not in tsgo. True if `getFlowTypeOfReference` for the element access `e` gets the name of
    /// `e` (`getAccessedPropertyName`), which resolves a key `a.b` as an entity name. It does so
    /// where it compares `e` with another access (`isMatchingReference`) and at a loop
    /// (`getFlowReferenceKey`). Nothing narrows `e` before that, so the walk is followed with the
    /// declared type, which is the type of `e` if the walk never gets there. The walk for another
    /// access that is compared with `e` gets the name too, and isn't followed.
    pub(super) fn resolves_key_of_access(&mut self, file: FileId, e: ExprId) -> bool {
        let mut walk = KeyWalk {
            reference: self.reference_of(file, e),
            declared: self.cached_type_of_expr(file, e),
            reduced: Vec::new(),
            shared: FxHashMap::default(),
            depth: 0,
        };
        let flow = self.bound(file).flow_of_expr(e);
        self.unnarrowed_type_at(&mut walk, flow).is_break()
    }

    /// `getTypeAtFlowNode` for `walk`. Breaks where it resolves the key.
    fn unnarrowed_type_at(
        &mut self,
        walk: &mut KeyWalk,
        mut flow: FlowId,
    ) -> ControlFlow<(), Unnarrowed> {
        let depth = walk.depth;
        if depth == MAX_FLOW_DEPTH || self.is_stack_low() {
            return ControlFlow::Continue(Unnarrowed::Error);
        }
        walk.depth += 1;
        let file = walk.reference.file;
        let (hir, bound) = (self.hir(file), self.bound(file));
        // The shared nodes that this invocation, and the ones that it stands for, have passed.
        let mut shared: SmallVec<[FlowId; 2]> = SmallVec::new();
        let found = loop {
            if bound.is_shared(flow) {
                if let Some(&known) = walk.shared.get(&flow) {
                    break known;
                }
                shared.push(flow);
            }
            // Where tsgo asks for the type at the antecedent first and then finds nothing to
            // narrow, the walk goes on here, one invocation deeper.
            let (before, is_nested) = match bound.flow[flow.idx()] {
                // A walk for an access ends at the start of its function.
                Flow::Unreachable | Flow::Start { .. } | Flow::StartInvoked { .. } => {
                    break Unnarrowed::Declared;
                }
                // `getTypeAtFlowAssignment`
                Flow::Assign { before, target } => {
                    let reference = &walk.reference;
                    // `isMatchingReference(f.reference, node)`, or else
                    // `containsMatchingReference(f.reference, node)`
                    let assigns_object = match target {
                        FlowTarget::Expr(e) if is_access_target(hir, e) => {
                            return ControlFlow::Break(());
                        }
                        FlowTarget::Expr(e) => self.contains_matching_reference(reference, e),
                        FlowTarget::Var(d) => {
                            reference.is_rooted_at(bound.pat_symbol[hir[d].pat.idx()])
                        }
                        FlowTarget::Pat(p) => reference.is_rooted_at(bound.pat_symbol[p.idx()]),
                    };
                    if !assigns_object {
                        if self.for_in_resolves_key(file, target) {
                            return ControlFlow::Break(());
                        }
                        (before, false)
                    } else if !self.is_reachable(file, flow) {
                        break Unnarrowed::Never;
                    } else if declares_function_expression(hir, target) {
                        (before, true)
                    } else {
                        break Unnarrowed::Declared;
                    }
                }
                // `getTypeAtFlowCall`
                Flow::Call { before, call } => match self.effects_signature(file, call) {
                    Some(sig) if self.sig_predicate(sig).is_some_and(|it| it.asserts) => {
                        if self.assertion_resolves_key(walk, call, sig) {
                            return ControlFlow::Break(());
                        }
                        if self.asserts_false_expression(file, call, sig) {
                            self.unnarrowed_type_at(walk, before)?;
                            break Unnarrowed::Never;
                        }
                        (before, true)
                    }
                    Some(sig) if self.sig_return(sig).is_never() => break Unnarrowed::Never,
                    _ => (before, false),
                },
                // `getTypeAtFlowCondition` narrows nothing that no path reaches.
                Flow::Cond {
                    before,
                    expr,
                    sense,
                } => {
                    if self.test_resolves_key(walk, expr, sense, 0) {
                        match self.unnarrowed_type_at(walk, before)? {
                            Unnarrowed::Never => break Unnarrowed::Never,
                            Unnarrowed::Declared | Unnarrowed::Error => {
                                return ControlFlow::Break(());
                            }
                        }
                    }
                    (before, true)
                }
                Flow::Switch { before, stmt, from } => {
                    if self.switch_resolves_key(walk, stmt, from) {
                        return ControlFlow::Break(());
                    }
                    (before, true)
                }
                Flow::Reduce {
                    before,
                    label,
                    instead,
                } => {
                    walk.reduced.push((label, instead));
                    let found = self.unnarrowed_type_at(walk, before);
                    walk.reduced.pop();
                    break found?;
                }
                Flow::Label { .. } => match *branch_label_antecedents(bound, flow, &walk.reduced) {
                    [only] => (only, false),
                    ref antecedents => break self.unnarrowed_type_at_join(walk, antecedents)?,
                },
                Flow::Loop { start, len } => match *bound.edges(start, len) {
                    [] => break Unnarrowed::Declared,
                    [only] => (only, false),
                    // `getFlowReferenceKey`
                    _ => return ControlFlow::Break(()),
                },
                Flow::ArrayMutation { before, .. } => (before, false),
            };
            if is_nested {
                if walk.depth == MAX_FLOW_DEPTH {
                    break Unnarrowed::Error;
                }
                walk.depth += 1;
            }
            flow = before;
        };
        walk.depth = depth;
        for passed in shared {
            walk.shared.insert(passed, found);
        }
        ControlFlow::Continue(found)
    }

    /// `getTypeAtFlowBranchLabel`: the first antecedent that has the declared type ends the walk.
    fn unnarrowed_type_at_join(
        &mut self,
        walk: &mut KeyWalk,
        antecedents: &[FlowId],
    ) -> ControlFlow<(), Unnarrowed> {
        let file = walk.reference.file;
        let bound = self.bound(file);
        let mut joined = Unnarrowed::Never;
        // The path that bypasses a `switch` comes last, and only counts if the `switch` isn't
        // exhaustive.
        let mut bypass = None;
        for &antecedent in antecedents {
            if bypass.is_none()
                && let Flow::Switch {
                    stmt,
                    from: Flow::NO_CLAUSE,
                    ..
                } = bound.flow[antecedent.idx()]
            {
                bypass = Some((antecedent, stmt));
                continue;
            }
            match self.unnarrowed_type_at(walk, antecedent)? {
                Unnarrowed::Declared => return ControlFlow::Continue(Unnarrowed::Declared),
                Unnarrowed::Never => {}
                Unnarrowed::Error => joined = Unnarrowed::Error,
            }
        }
        if let Some((antecedent, stmt)) = bypass {
            let found = self.unnarrowed_type_at(walk, antecedent)?;
            if found != Unnarrowed::Never && !self.is_exhaustive_switch(file, stmt) {
                joined = found;
            }
        }
        ControlFlow::Continue(joined)
    }

    /// "for (const _ in ref) acts as a nonnull on ref": true if `target` is the `k` of
    /// `for (const k in x)` and the access is compared with `x`, or with a link of its chain.
    fn for_in_resolves_key(&mut self, file: FileId, target: FlowTarget) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        if let FlowTarget::Var(d) = target
            && let stmt = bound.var_stmt[d.idx()]
            && stmt.is_some()
            && let Parent::Stmt(owner) = bound.parent_of_stmt(stmt)
            && let StmtKind::ForIn { left, expr, .. } = hir[owner].kind
            && left == stmt
        {
            return is_access_target(hir, expr)
                || !is_parenthesized(hir, expr) && self.has_named_link(file, expr);
        }
        false
    }

    /// True if one of the links of the optional chain `e` is an access with a name.
    /// `optionalChainContainsReference(e, access)` gets that name, and then the name of `access`.
    fn has_named_link(&mut self, file: FileId, e: ExprId) -> bool {
        let hir = self.hir(file);
        optional_chain_links(hir, e).any(|link| {
            let mut source = link;
            loop {
                source = match hir.checked_kind(source) {
                    ExprKind::Dot { .. } => return true,
                    ExprKind::Index { index, .. } => {
                        return self.literal_key(file, index).is_some();
                    }
                    ExprKind::NonNull(x)
                    | ExprKind::Satisfies { expr: x, .. }
                    | ExprKind::Binary {
                        op: BinOp::Comma,
                        right: x,
                        ..
                    } => x,
                    _ => return false,
                };
            }
        })
    }

    /// `getDiscriminantPropertyAccess` for the name `e`: true if the access has a union type and
    /// `e` is a constant that holds a property of another access, `const k = x.y.kind` or
    /// `const { kind: k } = x.y`. The two accesses are compared.
    fn alias_resolves_key(&mut self, walk: &KeyWalk, e: ExprId) -> bool {
        let file = walk.reference.file;
        let (hir, bound) = (self.hir(file), self.bound(file));
        let symbol = bound.symbol_of_expr(e);
        if !matches!(hir[e].kind, ExprKind::Ident(_))
            || !walk
                .declared
                .is_some_and(|declared| self.is_union(declared))
            || symbol.is_none()
            || !bound.symbol(symbol).flags.contains(SymFlags::CONST)
            || !self.is_constant_name(file, symbol)
        {
            return false;
        }
        let Some(pat) = self.name_of_value_declaration(file, symbol) else {
            return false;
        };
        let is_candidate = |d: VarDeclId| hir[d].ty.is_none() && hir[d].init.is_some();
        match bound.pat_parent[pat.idx()] {
            PatParent::Var(d) if is_candidate(d) => matches!(
                hir.checked_kind(hir[d].init),
                ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } if is_access_target(hir, obj)
            ),
            element @ (PatParent::Prop(pattern, _) | PatParent::Elem(pattern, _)) => {
                matches!(bound.pat_parent[pattern.idx()], PatParent::Var(d)
                    if is_candidate(d)
                        && element.initializer(hir).is_none()
                        && matches!(hir[hir[d].init].kind, ExprKind::Dot { .. } | ExprKind::Index { .. }))
            }
            _ => false,
        }
    }

    /// `isConstantReference` for the element access `reference`. It goes by the property that the
    /// check of the access found (`resolvedSymbol`), which the type of the key names: a key that
    /// is worth resolving has no name of its own.
    fn is_constant_access(&mut self, reference: &Reference) -> bool {
        let file = reference.file;
        let hir = self.hir(file);
        let ExprKind::Index { obj, index, .. } = hir.checked_kind(reference.at) else {
            return false;
        };
        let is_reference = matches!(
            hir[obj].kind,
            ExprKind::Ident(_) | ExprKind::This | ExprKind::Dot { .. } | ExprKind::Index { .. }
        );
        if !is_reference || is_parenthesized(hir, obj) {
            return false;
        }
        let object = self.reference_of(file, obj);
        if !self.is_constant_reference(&object) {
            return false;
        }
        let (Some(object), Some(key)) = (
            self.cached_type_of_expr(file, obj),
            self.cached_type_of_expr(file, index),
        ) else {
            return false;
        };
        let Some(name) = self.property_name_of_type(key) else {
            return false;
        };
        let object = self.non_nullable(object);
        let object = self.apparent_type(object);
        self.is_readonly_property(object, name)
    }

    /// True if `in` or `hasOwnProperty` gets the name of the access to tell whether the test is
    /// about it: its type has the missing type, and `object` is its object.
    fn presence_test_resolves_key(&mut self, walk: &KeyWalk, object: ExprId) -> bool {
        let reference = &walk.reference;
        reference.accesses != 0
            && walk
                .declared
                .is_some_and(|declared| self.contains_missing_type(declared))
            && self.matches_prefix(
                reference,
                reference.path.len() - 1,
                object,
                RelationSide::Target,
            )
    }

    /// `narrowType` by the test `e` for the access of `walk`, which nothing has narrowed: true if
    /// it gets the name of the access. `level` counts the constants followed so far.
    fn test_resolves_key(&mut self, walk: &KeyWalk, e: ExprId, sense: bool, level: u32) -> bool {
        if self.is_stack_low() {
            return false;
        }
        let file = walk.reference.file;
        let hir = self.hir(file);
        // `narrowTypeByOptionality`. A parenthesized operand is no name.
        if is_tested_for_presence(hir, self.bound(file), e) {
            return is_access_target(hir, e)
                || !is_parenthesized(hir, e) && self.alias_resolves_key(walk, e);
        }
        let strict = self.p.files.options.strict_null_checks;
        match hir.checked_kind(e) {
            // `narrowTypeByTruthiness`
            ExprKind::Dot { .. } | ExprKind::Index { .. } => true,
            ExprKind::Ident(_) => {
                // `const ok = test; if (ok)`
                if level < 5
                    && let Some(test) = self.aliased_condition(file, e)
                    && self.is_constant_access(&walk.reference)
                {
                    return self.test_resolves_key(walk, test, sense, level + 1);
                }
                self.alias_resolves_key(walk, e)
            }
            ExprKind::Call(c) => self.call_resolves_key(walk, e, c, sense),
            ExprKind::NonNull(x) | ExprKind::Satisfies { expr: x, .. } => {
                self.test_resolves_key(walk, x, sense, level)
            }
            ExprKind::Unary {
                op: UnOp::Not,
                operand,
            } => self.test_resolves_key(walk, operand, !sense, level),
            ExprKind::Assign {
                op: None | Some(BinOp::Or | BinOp::And | BinOp::Nullish),
                target,
                value,
            } => self.test_resolves_key(walk, value, sense, level) || is_access_target(hir, target),
            ExprKind::Binary { op, left, right } => match op {
                BinOp::EqEq | BinOp::NotEq | BinOp::EqEqEq | BinOp::NotEqEq => {
                    self.comparison_resolves_key(walk, op, left, right, sense, level)
                }
                // `narrowTypeByInstanceof`
                BinOp::Instanceof => {
                    let left = Self::reference_candidate_in(hir, left);
                    is_access_target(hir, left)
                        || sense && strict && self.has_named_link(file, left)
                }
                BinOp::In => {
                    let right = Self::reference_candidate_in(hir, right);
                    let is_name = !matches!(hir[left].kind, ExprKind::PrivateIdentifier(_))
                        || is_parenthesized(hir, left);
                    // `"a" in x` narrows `x.a` by presence.
                    is_name
                        && self.presence_test_resolves_key(walk, right)
                        && (self.cached_type_of_expr(file, left))
                            .is_some_and(|key| self.property_name_of_type(key).is_some())
                        || is_access_target(hir, right)
                }
                BinOp::Comma => self.test_resolves_key(walk, right, sense, level),
                BinOp::And | BinOp::Or => {
                    self.test_resolves_key(walk, left, sense, level)
                        || self.test_resolves_key(walk, right, sense, level)
                }
                _ => false,
            },
            _ => false,
        }
    }

    /// `narrowTypeByBinaryExpression` for `left == right` and the like.
    fn comparison_resolves_key(
        &mut self,
        walk: &KeyWalk,
        op: BinOp,
        left: ExprId,
        right: ExprId,
        sense: bool,
        level: u32,
    ) -> bool {
        let file = walk.reference.file;
        let hir = self.hir(file);
        let strict = self.p.files.options.strict_null_checks;
        let (l, r) = (
            Self::reference_candidate_in(hir, left),
            Self::reference_candidate_in(hir, right),
        );
        // `narrowTypeByTypeof`
        if let (
            ExprKind::Unary {
                op: UnOp::Typeof,
                operand,
            },
            ExprKind::String(_),
        )
        | (
            ExprKind::String(_),
            ExprKind::Unary {
                op: UnOp::Typeof,
                operand,
            },
        ) = (hir[l].kind, hir[r].kind)
        {
            let operand = Self::reference_candidate_in(hir, operand);
            return is_access_target(hir, operand)
                || strict && self.has_named_link(file, operand)
                || self.alias_resolves_key(walk, operand);
        }
        if is_access_target(hir, l)
            || is_access_target(hir, r)
            || strict && (self.has_named_link(file, l) || self.has_named_link(file, r))
            || self.alias_resolves_key(walk, l)
            || self.alias_resolves_key(walk, r)
        {
            return true;
        }
        // `narrowTypeByBooleanComparison`: `test(x) === true`, `true === test(x)`
        for (test, literal) in [(l, r), (r, l)] {
            if matches!(hir[literal].kind, ExprKind::True | ExprKind::False) {
                let is_true = matches!(hir[literal].kind, ExprKind::True);
                let is_equal = matches!(op, BinOp::EqEq | BinOp::EqEqEq);
                return self.test_resolves_key(walk, test, (is_true == is_equal) == sense, level);
            }
        }
        false
    }

    /// `narrowTypeByCallExpression`
    fn call_resolves_key(&mut self, walk: &KeyWalk, call: ExprId, c: CallId, sense: bool) -> bool {
        let reference = &walk.reference;
        let file = reference.file;
        let hir = self.hir(file);
        let data = &hir[c];
        // `hasMatchingArgument`: true for an argument or a receiver that is the object of the
        // access, and it looks no further.
        let mut has_object = false;
        for argument in hir.ids(data.args) {
            if is_access_target(hir, argument) {
                return true;
            }
            if self.contains_matching_reference(reference, argument) {
                has_object = true;
                break;
            }
            if !is_parenthesized(hir, argument) && self.has_named_link(file, argument) {
                return true;
            }
        }
        let receiver = match hir.checked_kind(data.callee) {
            ExprKind::Dot { obj, name, .. } if !is_parenthesized(hir, data.callee) => {
                Some((obj, name))
            }
            _ => None,
        };
        if !has_object && let Some((obj, _)) = receiver {
            if is_access_target(hir, obj) {
                return true;
            }
            has_object = self.contains_matching_reference(reference, obj);
        }
        // `x?.isFoo(y)` may be falsy because `x` is nullish.
        if has_object
            && (sense || data.chain == Chain::No)
            && let Some(sig) = self.effects_signature(file, call)
            && let Some(predicate) = self.sig_predicate(sig)
            && !predicate.asserts
        {
            return self.predicate_resolves_key(walk, predicate, c);
        }
        // `x.hasOwnProperty("a")` narrows `x.a` like `"a" in x`.
        matches!(receiver, Some((obj, name))
            if self.atoms().bytes(name) == b"hasOwnProperty"
                && data.args.len() == 1
                && self.presence_test_resolves_key(walk, Self::reference_candidate_in(hir, obj)))
    }

    /// `narrowTypeByTypePredicate`
    fn predicate_resolves_key(&mut self, walk: &KeyWalk, predicate: Predicate, c: CallId) -> bool {
        let file = walk.reference.file;
        let hir = self.hir(file);
        let Some(subject) = self.get_type_predicate_argument(file, predicate, c) else {
            return false;
        };
        // The receiver is taken without its parentheses, but an argument is taken as written, and a
        // parenthesized argument is neither an optional chain nor a name.
        is_access_target(hir, subject)
            || !(predicate.param.is_some() && is_parenthesized(hir, subject))
                && (self.p.files.options.strict_null_checks && self.has_named_link(file, subject)
                    || self.alias_resolves_key(walk, subject))
    }

    /// `getTypeAtFlowCall` for `call`, whose effects signature `sig` asserts something.
    fn assertion_resolves_key(&mut self, walk: &KeyWalk, call: ExprId, sig: SigId) -> bool {
        let file = walk.reference.file;
        let (ExprKind::Call(c), Some(predicate)) =
            (self.hir(file)[call].kind, self.sig_predicate(sig))
        else {
            return false;
        };
        match predicate.ty {
            Some(_) => self.predicate_resolves_key(walk, predicate, c),
            // `narrowTypeByAssertion`: `asserts x`. `asserts this` narrows nothing.
            None if predicate.param.is_some() => self
                .get_type_predicate_argument(file, predicate, c)
                .is_some_and(|asserted| self.test_resolves_key(walk, asserted, true, 0)),
            None => false,
        }
    }

    /// `getTypeAtSwitchClause`
    fn switch_resolves_key(&mut self, walk: &KeyWalk, stmt: StmtId, from: u32) -> bool {
        let file = walk.reference.file;
        let hir = self.hir(file);
        let StmtKind::Switch {
            expr: subject,
            cases,
        } = hir[stmt].kind
        else {
            return false;
        };
        if is_access_target(hir, subject) {
            return true;
        }
        let strict = self.p.files.options.strict_null_checks;
        match hir[subject].kind {
            // A parenthesized chain isn't a chain.
            ExprKind::Unary {
                op: UnOp::Typeof,
                operand,
            } => {
                is_access_target(hir, operand)
                    || strict
                        && !is_parenthesized(hir, operand)
                        && self.has_named_link(file, operand)
            }
            // `narrowTypeBySwitchOnTrue`: the tests before the clauses entered are false. With
            // `default` among those, so are the tests after them. Otherwise one of theirs is true.
            ExprKind::True => {
                let (from, to) = entered_clauses(hir, cases, from);
                let has_default = from == to || (from..to).any(|i| hir[cases.at(i)].test.is_none());
                let (rest, sense) = match has_default {
                    true => (to..cases.len(), false),
                    false => (from..to, true),
                };
                let tests = (0..from)
                    .map(|i| (i, false))
                    .chain(rest.map(|i| (i, sense)));
                tests
                    .map(|(i, sense)| (hir[cases.at(i)].test, sense))
                    .any(|(test, sense)| {
                        test.is_some() && self.test_resolves_key(walk, test, sense, 0)
                    })
            }
            _ => {
                strict && self.has_named_link(file, subject)
                    || self.alias_resolves_key(walk, subject)
            }
        }
    }

    // ───────────────────────────── the rest ─────────────────────────────

    /// `isInCompoundLikeAssignment`: `x = x + 1` is `x += 1` expanded, and a `0` isn't assumed to
    /// keep its literal type.
    pub(super) fn is_in_compound_like_assignment(&self, file: FileId, target: ExprId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        // `IsAssignmentExpression(target, excludeCompoundAssignment)`
        if !matches!(
            bound.get_assignment_target(hir, target),
            Some(AssignmentTarget::Assign(None))
        ) {
            return false;
        }
        let mut left = target;
        while let ControlFlow::Continue(pattern) =
            bound.get_assignment_target_or_pattern_around(hir, left)
        {
            left = pattern;
        }
        let Parent::Expr(assignment) = bound.parent_of_expr(left) else {
            return false;
        };
        // `isCompoundLikeAssignment`, `isShiftOperatorOrHigher`
        matches!(hir[assignment].kind, ExprKind::Assign { value, .. }
        if matches!(
            hir[value].kind,
            ExprKind::Binary {
                op: BinOp::Add
                    | BinOp::Sub
                    | BinOp::Mul
                    | BinOp::Div
                    | BinOp::Rem
                    | BinOp::Pow
                    | BinOp::Shl
                    | BinOp::Shr
                    | BinOp::UShr,
                ..
            }
        ))
    }

    /// `getTypePredicateFromBody`: `x => x.kind === "a"` is a type guard without declaring one.
    pub(super) fn inferred_predicate(&mut self, file: FileId, func: FnId) -> Option<Predicate> {
        let written = &self.hir(file)[func];
        if written.flags.intersects(Flags::ASYNC | Flags::GENERATOR) || written.params.is_empty() {
            return None;
        }
        if let Some(cached_predicate) = self
            .p
            .type_predicates_from_body
            .get(&self.task, &(file, func))
        {
            return cached_predicate;
        }
        let (body, before) = self.returned_expression_of_type_guard(file, func)?;
        // `getTypePredicateOfSignature` tests `sig.resolvedReturnType`. In a file that's checked later, another task may have
        // resolved it.
        let current = self.task.file;
        if let Some((known, _)) = self.p.fn_return_types.get(&self.task, &(file, func))
            && !self.is_boolean(known)
            && current.is_some_and(|current| self.is_checked_no_later_than(file, current))
        {
            return None;
        }
        // `sig.resolvedTypePredicate = c.noTypePredicate // avoid infinite loop`. A condition
        // evaluated below may call this function. A resolution in between would have been circular
        // if the checker had started there.
        let in_progress = &self.flow_memo.type_predicates_in_progress;
        if let Some(&height) = in_progress.get(&(file, func)) {
            self.close_cycle_above(height);
            return None;
        }
        if let Some(at) = self.innermost_in_flight(Query::Return(file, func))
            && (at < self.resolution_start || self.is_below_stale_resolution(at))
        {
            cold_path();
            self.checked_for_predicates.insert((file, func));
        }
        self.resolve_return_type_before_predicate(file, func);
        let height = self.stack.len();
        (self.flow_memo.type_predicates_in_progress).insert((file, func), height);
        self.predicate_floors.push(height);
        let (predicate, stored) = self.run_memoizable(|c| {
            c.check_if_expression_refines_any_parameter(file, func, body, before)
        });
        self.predicate_floors.pop();
        (self.flow_memo.type_predicates_in_progress).remove(&(file, func));
        if let Some(stored) = stored {
            (self.p.type_predicates_from_body).insert(&self.task, (file, func), predicate, stored);
        }
        predicate
    }

    #[inline]
    fn resolve_return_type_before_predicate(&mut self, file: FileId, func: FnId) {
        if self.is_half_of_stack_of_rings_in_use()
            && self.takes_context(file, func).is_none()
            && !self.is_in_flight(Query::Return(file, func))
        {
            cold_path();
            if self.lacks_stack_of_rings {
                self.return_type_of_fn(file, func);
                return;
            }
            self.returns_before_predicates.push(self.stack.len());
            self.return_type_of_fn(file, func);
            self.returns_before_predicates.pop();
        }
    }

    /// True if every later `inferred_predicate` call for `func` returns the same result without
    /// computing anything.
    pub(super) fn is_inferred_predicate_settled(&self, file: FileId, func: FnId) -> bool {
        let written = &self.hir(file)[func];
        if written.flags.intersects(Flags::ASYNC | Flags::GENERATOR) || written.params.is_empty() {
            return true;
        }
        let is_stored = (self.p.type_predicates_from_body)
            .get(&self.task, &(file, func))
            .is_some();
        match is_stored {
            true => !self.is_inferring_predicate(file, func),
            false => self.returned_expression_of_type_guard(file, func).is_none(),
        }
    }

    fn is_inferring_predicate(&self, file: FileId, func: FnId) -> bool {
        (self.flow_memo.type_predicates_in_progress).contains_key(&(file, func))
    }

    /// True if repeating the path from `stack[i]` ends before it reaches a resolution, at a function whose type
    /// predicate is being inferred. The next request gets `noTypePredicate`.
    pub(super) fn ends_at_type_predicate_in_progress(&self, i: usize) -> bool {
        let in_progress = &self.flow_memo.type_predicates_in_progress;
        if in_progress.is_empty() {
            return false;
        }
        let resolution = self.first_resolution_from(i);
        (in_progress.values()).any(|&from| from > i && from <= resolution)
    }

    /// Runs the syntax checks at the start of `getTypePredicateFromBody`. Returns the only
    /// expression that `func` returns and the flow node at that point, which is `NONE` for the
    /// start of the function. Returns `None` if the syntax rules out a type predicate.
    pub(super) fn returned_expression_of_type_guard(
        &self,
        file: FileId,
        func: FnId,
    ) -> Option<(ExprId, FlowId)> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let f = &hir[func];
        if f.flags.intersects(Flags::ASYNC | Flags::GENERATOR) || f.params.is_empty() {
            return None;
        }
        if !matches!(
            f.kind,
            FnKind::Arrow | FnKind::Expr | FnKind::Decl | FnKind::Method
        ) {
            return None;
        }
        let info = bound.fns[func.idx()];
        Some(match f.body {
            FnBody::Expr(e) => (e, FlowId::NONE),
            FnBody::Block(_) => {
                let mut returns = bound.ids(info.returns);
                let (Some(only), None) = (returns.next(), returns.next()) else {
                    return None;
                };
                let StmtKind::Return(e) = hir[only].kind else {
                    return None;
                };
                if e.is_none() {
                    return None;
                }
                // `checkIfExpressionRefinesParameter`: the flow node of the `return` applies to its
                // direct operand. A parenthesized condition is treated as if nothing preceded it.
                let lacks_flow_node =
                    is_parenthesized(hir, e) && bound.flow_of_expr(e) == UNREACHABLE;
                (
                    e,
                    if lacks_flow_node {
                        FlowId::NONE
                    } else {
                        bound.flow_of_stmt(only)
                    },
                )
            }
            FnBody::None => return None,
        })
    }

    /// `checkExpressionCached(e)`, where `e` may be the body that `getReturnTypeFromBody` is
    /// checking for `contextuallyCheckFunctionExpressionOrObjectLiteralMethod`, which doesn't push
    /// a type resolution. `checkExpression` has no re-entrancy guard, so `e` is checked again, and
    /// the first in-progress resolution it reaches closes the cycle. From then on
    /// `links.resolvedType` has the result, for `getReturnTypeOfSignature` too, while the first
    /// check is still in progress.
    fn check_expression_cached_again(&mut self, file: FileId, e: ExprId) -> TypeId {
        let q = Query::Expr(file, e);
        let from = self.resolution_start.min(self.stack.len());
        let Some(first) = self.innermost_in_flight(q).filter(|&first| first >= from) else {
            return self.type_of_expr(file, e);
        };
        if let Some(raw) = self.provisional(q) {
            return TypeId(raw as u32);
        }
        let height = self.stack.len();
        let rechecks_at = std::mem::replace(&mut self.rechecks_at, height);
        let ty = self.check_expression_ex(file, e, CheckMode::empty());
        self.rechecks_at = rechecks_at;
        // Valid until the first check ends. A hit taints what computing it again would.
        let entry = Provisional {
            raw: u64::from(ty.0),
            depth: first as u32,
            from: first as u32 + 1,
            height: height as u32,
            event_bits: 1,
            flow_loops: 0,
            serial: self.frames[first].serial,
            own_serial: self.work,
            hidden_under: 0,
        };
        self.provisional.insert(q, entry);
        ty
    }

    /// `checkIfExpressionRefinesAnyParameter`, and `functionHasImplicitReturn` before it.
    fn check_if_expression_refines_any_parameter(
        &mut self,
        file: FileId,
        func: FnId,
        body: ExprId,
        before: FlowId,
    ) -> Option<Predicate> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let (f, info) = (&hir[func], bound.fns[func.idx()]);
        if info.end.is_some() && info.end != UNREACHABLE && self.is_reachable(file, info.end) {
            return None;
        }
        let returned = self.outside_flow_loops(|c| c.check_expression_cached_again(file, body));
        if !self.is_boolean(returned) {
            return None;
        }
        // `fn.Parameters()` includes a `this` parameter. `signature.parameters` and a call's
        // arguments don't, but `parameterIndex` counts it anyway.
        let this = f.this_param.some();
        for (i, p) in this.into_iter().chain(f.params.iter()).enumerate() {
            let param = &hir[p];
            let declared = if p == f.this_param {
                self.type_of_this_parameter(file, func)
            } else {
                self.type_of_param(file, p)
            };
            let PatKind::Ident(name) = hir[param.pat].kind else {
                continue;
            };
            let symbol = bound.pat_symbol[param.pat.idx()];
            // `x is true` isn't useful.
            if self.is_boolean(declared)
                || self.is_symbol_assigned(file, symbol)
                || param.flags.contains(Flags::REST)
            {
                continue;
            }
            // `checkIfExpressionRefinesParameter`
            let (root, node) = (Root::Symbol(symbol), hir.node(param.pat));
            let reference = Reference::synthetic(file, root, SmallVec::new(), node);
            let outer = std::mem::replace(&mut self.walk_declared, declared);
            let when_true =
                self.param_type_after_test(&reference, declared, declared, before, body, true);
            // It has to be "if and only if": nothing of the narrowed type may fail the test.
            let leftover = if when_true == declared {
                when_true
            } else {
                let left = self
                    .param_type_after_test(&reference, declared, when_true, before, body, false);
                self.reduced(left)
            };
            self.walk_declared = outer;
            // Nothing says what an undeclared class makes, so nothing says what is left without it.
            let is_of_undeclared_class = when_true == TypeId::ANY && self.lacks_bun_types();
            // `x is never` is a type guard like any other, unless the empty result depends on an
            // unresolved type.
            if when_true == declared || !(leftover.is_never() || is_of_undeclared_class) {
                continue;
            }
            return Some(Predicate {
                param: Some(i),
                name,
                ty: Some(when_true),
                asserts: false,
            });
        }
        None
    }

    /// `getFlowTypeOfReference` for a parameter declared as `declared` whose type is `initial` at
    /// the start of its function, after the condition `test`, which is evaluated at `before`
    /// (`NONE` means the start of the function) with the outcome `sense`.
    fn param_type_after_test(
        &mut self,
        reference: &Reference,
        declared: TypeId,
        initial: TypeId,
        before: FlowId,
        test: ExprId,
        sense: bool,
    ) -> TypeId {
        if self.flow_analysis_disabled.contains(&reference.file) {
            return TypeId::ERROR;
        }
        self.flow_invocation_count += 1;
        let start = if before.is_none() {
            initial
        } else {
            let mut walk = Walk::new(reference.clone(), declared, initial, Crossing::No);
            // The invocation of `getTypeAtFlowNode` for the synthesized condition is in progress.
            walk.depth = 1;
            walk.is_exact = true;
            let ty = self.flow_type(&mut walk, before).ty;
            if walk.too_deep {
                self.disable_flow_analysis(reference.file);
                self.report_flow_control_error(reference);
                return TypeId::ERROR;
            }
            if walk.steps >= MAX_STEPS {
                declared
            } else {
                ty
            }
        };
        // `getTypeAtFlowCondition`, and the end of `getFlowTypeOfReferenceEx`
        if start == TypeId::UNREACHABLE_NEVER {
            declared
        } else if start.is_never() {
            start
        } else {
            self.narrow(reference, start, test, sense)
        }
    }
}

/// True if the values that the array mutation `expr` adds are made of variables and literals, and the array isn't one of
/// them. A function or call may ask for the array again, or for the function around the loop, so it's resolved first.
fn adds_only_variables(hir: &File, expr: ExprId) -> bool {
    let array = Checker::array_of_mutation(hir, expr).map(|array| hir[array].kind);
    let Some(ExprKind::Ident(array)) = array else {
        return false;
    };
    match hir[expr].kind {
        ExprKind::Call(c) => hir
            .ids(hir[c].args)
            .all(|arg| is_made_of_variables(hir, arg, array)),
        ExprKind::Assign { value, .. } => is_made_of_variables(hir, value, array),
        _ => false,
    }
}

fn is_made_of_variables(hir: &File, value: ExprId, array: Atom) -> bool {
    let is_part = |value: ExprId| is_made_of_variables(hir, value, array);
    match hir[value].kind {
        ExprKind::Ident(name) => name != array,
        ExprKind::Null
        | ExprKind::True
        | ExprKind::False
        | ExprKind::Number(_)
        | ExprKind::String(_)
        | ExprKind::BigInt(_) => true,
        ExprKind::Spread(it) | ExprKind::NonNull(it) | ExprKind::AsConst(it) => is_part(it),
        ExprKind::As { expr, .. } | ExprKind::Satisfies { expr, .. } => is_part(expr),
        ExprKind::Unary { operand, .. } => is_part(operand),
        ExprKind::Binary { left, right, .. } => is_part(left) && is_part(right),
        ExprKind::Cond { test, branches } => {
            let branches = hir.branches(branches);
            is_part(test) && is_part(branches.yes) && is_part(branches.no)
        }
        ExprKind::Template { exprs } => hir.ids(exprs).all(is_part),
        ExprKind::Array(elements) => hir.ids(elements).all(is_part),
        ExprKind::Object(props) => props.iter().all(|it| {
            let prop = &hir[it];
            matches!(
                prop.kind,
                PropKind::Init | PropKind::Shorthand | PropKind::Spread
            ) && is_part(prop.value)
        }),
        _ => false,
    }
}
