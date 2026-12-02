use core::cmp::Reverse;
use core::iter::repeat_n;
use core::mem::{replace, take};
use core::ops::Range;

use bun_core::strings;
use bun_sema::atom::{Atom, known};
use bun_sema::bind::{AssignmentTarget, Decl, FnOwner, Parent, PatParent};
use bun_sema::hir::{
    BinOp, CallId, Chain, ExprId, ExprKind, Flags, FnId, PatKind, StmtId, StmtKind, UnOp,
};
use bun_sema::util::SharedSort;
use rustc_hash::{FxHashMap, FxHashSet};
use smallvec::{SmallVec, smallvec};

use super::readings::{Items, MAX_CALLERS_FOLLOWED, Reading, SourceKind};
use super::touches::ChangedFields;
use super::tree::{Node, Tree, Way};
use super::values::{ELEMENT, Key, Read, Source, Tracer, Value, is_arithmetic};
use super::{Outline, Region, RegionKind, Runner, Scope, last_token};
use crate::builtins::table::{self, BuiltinId};
use crate::report::blocks::sort_by_offset;

/// `maxVersionedLoopSize` of the engine, which counts the values and the blocks of the IR.
const MAX_SIZE_OF_SIMPLE_LOOP: usize = 100;
const BYTES_IN_CHUNK: u32 = 64;
const MAX_SUMS_LOOKED_INTO: u32 = 4;
const MAX_LOOPS_LOOKED_AT: usize = 8;
const MAX_DEPTH_OF_TEST: u32 = 8;
const MAX_STATEMENTS_LOOKED_AT: usize = 32;

/// A test, and the result that leads to a place.
type Condition = (ExprId, bool);

type Addends = SmallVec<[ExprId; 4]>;

/// A scope and a block in it, or its body, and the end of the first `if` there that tends to skip the rest.
type LikelySkips = FxHashMap<(u32, Option<Node>), u32>;

/// The engine tends to compile these once more, for the values that it expects.
pub(super) struct SimpleLoops<'t, 'a, 's> {
    tree: &'t Tree<'a, 's>,
    outline: &'t Outline,
    /// An offset for each unit of size.
    units: Vec<u32>,
    /// A block, and the end of the first `if` in it that skips the rest on some iterations.
    first_skips: FxHashMap<Node, u32>,
    reading_at_counter: FxHashSet<u32>,
    /// The path of a field, and the loop.
    read_fields: FxHashSet<(u64, u32)>,
    written_fields: FxHashSet<(u64, u32)>,
}

impl<'t, 'a, 's> SimpleLoops<'t, 'a, 's> {
    pub(super) fn new(tracer: &mut Tracer<'t, 'a, 's>) -> Self {
        let (tree, outline) = (tracer.tree, tracer.outline);
        let (hir, mut units) = (tree.hir, Vec::new());
        let chunk_of = |offset: u32| (offset / BYTES_IN_CHUNK) as usize;
        let mut has_loop = Vec::new();
        for region in (outline.regions.iter()).filter(|it| it.kind == RegionKind::Loop) {
            if has_loop.len() <= chunk_of(region.range.end) {
                has_loop.resize(chunk_of(region.range.start).max(has_loop.len()), false);
                has_loop.resize(chunk_of(region.range.end) + 1, true);
            }
        }
        let is_near_loop = |offset| has_loop.get(chunk_of(offset)) == Some(&true);
        for it in tree.expressions().filter(|&it| is_near_loop(hir[it].pos)) {
            units.extend(repeat_n(hir[it].pos, tree.size_of_expression(it)));
        }
        let statements = tree.statements().filter(|&it| is_near_loop(hir[it].start));
        for it in statements.clone() {
            units.extend(repeat_n(hir[it].start, tree.size_of_statement(it)));
        }
        sort_by_offset(&mut units, |&it| it);
        let mut loops = SimpleLoops {
            tree,
            outline,
            units,
            first_skips: FxHashMap::default(),
            reading_at_counter: FxHashSet::default(),
            read_fields: FxHashSet::default(),
            written_fields: FxHashSet::default(),
        };
        for it in statements {
            if let Some(condition) = tree.condition_to_get_past(it)
                && let Some(region) = loops.around(hir[it].start)
                && !tracer.is_settled(condition, region, 0)
                && let Some((block, _)) = tree.above(Node::Stmt(it))
            {
                let first = loops.first_skips.entry(block).or_insert(u32::MAX);
                *first = hir[it].loc.end.min(*first);
            }
        }
        loops
    }

    fn contains(&self, region: u32) -> bool {
        let region = &self.outline.regions[region as usize];
        let first = self.units.partition_point(|&it| it < region.range.start);
        (self.units.get(first + MAX_SIZE_OF_SIMPLE_LOOP)).is_none_or(|&it| it >= region.range.end)
            && !region.has_try
            && !region.is_in_try_block
    }

    /// Unless it's sure to start only once.
    fn around(&self, at: u32) -> Option<u32> {
        let region = self.outline.loop_directly_around(at)?;
        let outer = self.outline.regions[region as usize].outer_scope;
        (outer.is_some() && self.contains(region)).then_some(region)
    }

    /// `isAfterInvariantBranches` of the engine.
    fn is_worth_second_loop(
        &self,
        read: Node,
        region: u32,
        tracer: &mut Tracer<'_, '_, '_>,
    ) -> bool {
        let (tree, mut below) = (self.tree, read);
        let at = tree.range_of_node(read).start;
        for (above, way) in tree.ways_above(read) {
            let is_open = match way {
                Way::Repeatedly => return true,
                _ if self.first_skips.get(&above).is_some_and(|&end| end <= at) => false,
                Way::Branch(it) if tree.is_fallen_into(above, it) => true,
                _ => tracer.is_open((above, way), below, region),
            };
            if !is_open {
                return false;
            }
            below = above;
        }
        false
    }

    /// `list[i]` or `list[i + 1]`
    pub(super) fn add_element(&mut self, element: ExprId, index: ExprId, key: &Value, at: u32) {
        if let Some(region) = self.outline.loop_directly_around(at)
            && key.loops.contains(&region)
            && self.tree.is_near_counter(index)
            && !self.tree.is_only_written(element)
        {
            self.reading_at_counter.insert(region);
        }
    }

    pub(super) fn mark(&self, reading: &mut Reading) {
        if reading.part.is_of_same_object()
            && let Some(region) = self.outline.loop_directly_around(reading.reported_at)
        {
            let field = (reading.path, region);
            if self.written_fields.contains(&field) && self.read_fields.contains(&field) {
                reading.part = Part::ChangingField;
            } else if self.reading_at_counter.contains(&region) {
                reading.part = Part::SameInLoop;
            }
        }
    }

    /// `field` is what `read` gets.
    pub(super) fn part_of_field(
        &mut self,
        field: &Value,
        (at, read): (u32, Node),
        tracer: &mut Tracer<'_, '_, '_>,
    ) -> Part {
        // What the runtime holds tends to be behind a getter.
        if field.is_unknown() || matches!(field.source, Source::Global(_)) {
            return Part::Other;
        }
        let Some(region) = self.around(at).filter(|it| !field.loops.contains(it)) else {
            return Part::Other;
        };
        let target = match read {
            Node::Expr(it) => (self.tree.bound).get_assignment_target(self.tree.hir, it),
            Node::Stmt(_) => None,
        };
        if target.is_some() {
            self.written_fields.insert((field.path, region));
        }
        if !matches!(target, Some(AssignmentTarget::Assign(None))) {
            self.read_fields.insert((field.path, region));
        }
        match self.is_worth_second_loop(read, region, tracer) {
            true => Part::SameInLoop,
            false => Part::SameBehindCondition,
        }
    }
}

/// What a read does for the loop around it.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(in crate::report) enum Part {
    Other,
    /// In the head of a `for...of`.
    NextElement,
    ElementAtIndex,
    /// It gets the list that a loop steps through, what holds it or its length.
    List,
    /// The same, but it's another list on each iteration of an outer loop.
    ListOfInnerLoop,
    /// And the loop may start many times.
    SameInLoop,
    /// The same, but the engine needs another reason to compile the loop once more.
    SameBehindCondition,
    /// The same, but only the object stays.
    ChangingField,
}

impl Part {
    pub(in crate::report) fn is_of_same_object(self) -> bool {
        use Part::{ChangingField, SameBehindCondition, SameInLoop};
        matches!(self, ChangingField | SameBehindCondition | SameInLoop)
    }
}

/// The loop around a read whose iterations get different values.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum Change {
    None,
    InOuterLoop,
    InOwnLoop,
}

/// What loops step through.
#[derive(Default)]
pub(super) struct Lists {
    /// Of the lists and of the objects that hold them.
    elements_by_path: FxHashMap<u64, u64>,
    elements_by_path_of_length: FxHashMap<u64, u64>,
    /// With the loop that steps.
    paths_in_loops: FxHashSet<(u64, u32)>,
    /// With that loop and those that run it.
    paths_under_loops: FxHashSet<(u64, u32)>,
    objects: FxHashSet<u64>,
    inner_lists: FxHashSet<u64>,
}

impl Lists {
    pub(super) fn add(&mut self, list: ExprId, step_at: u32, tracer: &mut Tracer<'_, '_, '_>) {
        let Some(region) = tracer.outline.loop_directly_around(step_at) else {
            return;
        };
        let value = tracer.trace(list, 0);
        let mut path = value.path;
        let elements = value.clone().step(ELEMENT).path;
        let length = value.step(known::length.0.into()).path;
        if self.paths_in_loops.contains(&(path, region)) {
            return;
        }
        let loops = tracer.outline.loops_that_run(step_at);
        self.elements_by_path_of_length.insert(length, elements);
        (self.paths_under_loops).extend(loops.iter().map(|it| (length, it.0)));
        let mut held = list;
        while self.paths_in_loops.insert((path, region)) {
            self.elements_by_path.insert(path, elements);
            (self.paths_under_loops).extend(loops.iter().map(|it| (path, it.0)));
            match tracer.tree.named_member(held) {
                Some((holder, [_, ..])) => (held, path) = (holder, tracer.trace(holder, 0).path),
                _ => break,
            }
        }
    }

    pub(super) fn add_inner_list(&mut self, list: &Value) {
        if list.is_item {
            self.inner_lists.insert(list.path);
        }
    }

    /// `name` is empty if it's computed, and for a pattern.
    pub(super) fn add_member(&mut self, object: &Value, name: &[u8]) {
        let is_of_primitive = || {
            table::find_name(name).is_some_and(|name| {
                table::own_member(BuiltinId::NumberPrototype, name).is_some()
                    || table::own_member(BuiltinId::StringPrototype, name).is_some()
            })
        };
        if object.is_element()
            && !self.objects.contains(&object.path)
            && name != b"length"
            && !is_of_primitive()
        {
            self.objects.insert(object.path);
        }
    }

    pub(super) fn mark(&self, reading: &mut Reading, outline: &Outline) {
        let is_among = |paths: &FxHashSet<_>| {
            let region = outline.loop_directly_around(reading.reported_at);
            region.is_some_and(|it| paths.contains(&(reading.path, it)))
        };
        let of_list = self.elements_by_path.get(&reading.path);
        let of_length = self.elements_by_path_of_length.get(&reading.path);
        let (part, elements) = match (of_list, of_length, reading.change) {
            (None, None, _) => (reading.part, reading.path),
            _ if !is_among(&self.paths_under_loops) => (reading.part, reading.path),
            (Some(_), _, Change::InOwnLoop) if is_among(&self.paths_in_loops) => {
                (reading.part, reading.path)
            }
            (Some(&elements), _, Change::None) => (Part::List, elements),
            (Some(&elements), ..) => (Part::ListOfInnerLoop, elements),
            (None, Some(&elements), _) => (Part::List, elements),
        };
        reading.part = part;
        reading.items = match part {
            _ if part == Part::Other || part.is_of_same_object() => Items::Plain,
            _ if self.objects.contains(&elements) => Items::Objects,
            _ if self.inner_lists.contains(&elements) => Items::Lists,
            _ if self.inner_lists.contains(&reading.path) => Items::Lists,
            _ => reading.items,
        };
    }
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(in crate::report) enum Role {
    /// Of the list that a `for...of` steps through.
    Element {
        is_in_simple_loop: bool,
    },
    /// A loop around the operator reads it there.
    ElementAt(u32),
    FieldAt(u32),
    /// The call is in the same loop or function.
    ResultOfCallAt(u32),
    /// A field that gets the sum.
    Target,
    Text,
    Other,
}

/// A value that an operator in a loop gets, unless it's a constant.
pub(in crate::report) struct Operand {
    pub(super) reported_at: u32,
    pub written_at: u32,
    pub source: Range<u32>,
    pub source_kind: SourceKind,
    /// If nothing unusual happens.
    pub is_number: bool,
    pub is_date: bool,
    pub is_item_of_inner_list: bool,
    /// From one iteration to the next.
    pub stays: bool,
    /// For the head of a loop, its start.
    pub read_at: Option<u32>,
    last_field: Option<Atom>,
    pub is_field: bool,
    /// It's in a field that gets other values.
    pub is_overwritten: bool,
    /// It's an element that `get()`, `pop()` or the like returns.
    pub is_fetched: bool,
    /// Of `&`, `<<` or the like.
    pub is_for_bits: bool,
    pub key: Option<Key>,
    pub role: Role,
}

/// What a part of a loop or of a function ends with or comes after.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Exit {
    Exception,
    FromLoop,
}

/// What an operation does with BigInts, or has its result used for.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub(in crate::report) enum WorkOnBigInts {
    Comparison,
    /// That makes a new one.
    Arithmetic,
}

/// How often the code at a place may run.
pub(in crate::report) struct Reach {
    /// The one with unknown callers that runs it. Without one, it all starts once.
    pub function: Option<Scope>,
    /// From there to the place.
    pub loops: u32,
}

/// Of two at one place, the last kind counts.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub(in crate::report) enum Addition {
    Other,
    /// `total += value`, where the value may be text and nothing says that it is.
    ToSum,
    /// One value is a number but no 32-bit integer, and another one may be anything.
    OfFloat,
    OfTexts,
}

impl Operand {
    fn without_source(reported_at: u32, role: Role) -> Operand {
        Operand {
            reported_at,
            written_at: reported_at,
            source: 0..0,
            source_kind: SourceKind::Unknown,
            is_number: false,
            is_date: false,
            is_item_of_inner_list: false,
            stays: false,
            read_at: None,
            last_field: None,
            is_field: false,
            is_overwritten: false,
            is_fetched: false,
            is_for_bits: false,
            key: None,
            role,
        }
    }

    pub(super) fn distrust_fields(&mut self, changed: &ChangedFields) {
        if self.last_field.is_some_and(|it| changed.contains(it)) {
            (self.is_overwritten, self.stays) = (true, false);
        }
    }
}

fn is_operator(op: BinOp) -> bool {
    use BinOp::{And, Comma, In, Instanceof, Nullish, Or};
    !matches!(op, And | Comma | In | Instanceof | Nullish | Or)
}

impl Tree<'_, '_> {
    /// Without its operands.
    fn size_of_expression(&self, expression: ExprId) -> usize {
        use UnOp::{PostDec, PostInc, PreDec, PreInc};
        match self.kind(expression) {
            _ if self.bound.parent_of_expr(expression) == Parent::None => 0,
            ExprKind::Ident(_) => usize::from(self.symbol_of(expression).is_none()),
            ExprKind::This | ExprKind::NonNull(_) | ExprKind::AsConst(_) => 0,
            ExprKind::Missing | ExprKind::Satisfies { .. } => 0,
            ExprKind::Cond { .. } => 3,
            ExprKind::Binary {
                op: BinOp::And | BinOp::Or | BinOp::Nullish,
                ..
            } => 3,
            ExprKind::Assign { op: Some(_), .. } => 2,
            ExprKind::Assign { target, .. } => usize::from(self.member(target).is_none()),
            ExprKind::Unary {
                op: PostDec | PostInc | PreDec | PreInc,
                ..
            } => 2,
            ExprKind::Call(site) if self.member(self.callee(site)).is_some() => 2,
            _ => 1,
        }
    }

    /// Without what it holds.
    fn size_of_statement(&self, statement: StmtId) -> usize {
        match self.hir[statement].kind {
            StmtKind::If { no, .. } => 2 + usize::from(no.is_some()),
            StmtKind::For { .. } | StmtKind::While { .. } | StmtKind::DoWhile { .. } => 3,
            StmtKind::ForIn { .. } | StmtKind::ForOf { .. } => 8,
            StmtKind::Switch { cases, .. } => 2 * cases.len(),
            _ => 0,
        }
    }

    fn loop_continued_by(&self, jump: StmtId) -> Option<Node> {
        let mut target = self.target_of_jump(jump)?;
        while let Node::Stmt(it) = target
            && let StmtKind::Labeled { body, .. } = self.hir[it].kind
        {
            target = Node::Stmt(body);
        }
        Some(target)
    }

    /// The loops around it that start there or later.
    fn start_of_loops_left_by(&self, jump: StmtId) -> Option<u32> {
        Some(match self.hir[jump].kind {
            StmtKind::Return(_) => 0,
            StmtKind::Break(_) => self.range_of_node(self.target_of_jump(jump)?).start,
            StmtKind::Continue(label) if label.is_some() => {
                self.range_of_node(self.loop_continued_by(jump)?).start + 1
            }
            _ => return None,
        })
    }

    /// It ends with a jump that stays in the loop.
    fn skips_rest(&self, branch: StmtId) -> Option<bool> {
        let jump = self.last_statement_from(branch.some())?;
        let target = match self.hir[jump].kind {
            StmtKind::Break(label) if label.is_some() => self.target_of_jump(jump)?,
            StmtKind::Continue(_) => self.loop_continued_by(jump)?,
            _ => return None,
        };
        let mut ways = self.ways_above(Node::Stmt(jump));
        Some(ways.find(|it| it.0 == target || it.1 == Way::Repeatedly)?.0 == target)
    }

    fn condition_to_get_past(&self, statement: StmtId) -> Option<Condition> {
        let StmtKind::If { test, yes, no } = self.hir[statement].kind else {
            return None;
        };
        let skips = |branch| self.skips_rest(branch) == Some(true);
        (skips(yes) || skips(no)).then(|| (test, !skips(yes)))
    }

    /// By a jump in front of it that stays in the loop.
    fn may_be_skipped(&self, node: Node) -> bool {
        let at = self.range_of_node(node).start;
        let mut last = Way::Always;
        let ways =
            (self.ways_above(node)).take_while(|it| replace(&mut last, it.1) != Way::Repeatedly);
        let mut blocks = ways.filter_map(|it| match it.0 {
            Node::Stmt(it) if let StmtKind::Block(body) = self.hir[it].kind => Some(body),
            _ => None,
        });
        blocks.any(|body| {
            let before = self
                .hir
                .ids(body)
                .take_while(|&it| self.hir[it].loc.end <= at);
            (before.take(MAX_STATEMENTS_LOOKED_AT))
                .any(|it| self.condition_to_get_past(it).is_some())
        })
    }

    fn ends_with_return(&self, branch: StmtId) -> bool {
        let last = self.last_statement_from(branch.some());
        matches!(last.map(|it| self.hir[it].kind), Some(StmtKind::Return(_)))
    }

    /// Two values tend to differ.
    fn is_likely(&self, (test, result): Condition, depth: u32) -> bool {
        use BinOp::{And, EqEq, EqEqEq, NotEq, NotEqEq, Or, Rem};
        let test = self.hir.skip_type_assertions(test);
        match self.kind(test) {
            _ if depth == MAX_DEPTH_OF_TEST => false,
            ExprKind::Unary {
                op: UnOp::Not,
                operand,
            } => self.is_likely((operand, !result), depth + 1),
            ExprKind::Binary { op, left, right } => match op {
                And | Or => {
                    let mut likely = [left, right].into_iter();
                    let is_likely = |it| self.is_likely((it, result), depth + 1);
                    match result == (op == Or) {
                        true => likely.any(is_likely),
                        false => likely.all(is_likely),
                    }
                }
                EqEq | EqEqEq => !result && self.tested_by(test) == test,
                NotEq | NotEqEq => result && self.tested_by(test) == test,
                _ => result && op == Rem,
            },
            _ => false,
        }
    }

    fn condition_of(&self, above: Node, way: Way) -> Option<Condition> {
        let is_yes = way == Way::Branch(1);
        match above {
            Node::Expr(it) => match self.kind(it) {
                ExprKind::Binary { op, left, .. } => Some((left, op == BinOp::And)),
                ExprKind::Cond { test, .. } => Some((test, is_yes)),
                _ => None,
            },
            Node::Stmt(it) => match self.hir[it].kind {
                StmtKind::If { test, .. } => Some((test, is_yes)),
                _ => None,
            },
        }
    }

    /// The `a` of `a == null`, `typeof a === "b"` and `"b" in a`.
    fn tested_by(&self, test: ExprId) -> ExprId {
        use BinOp::{EqEq, EqEqEq, In, NotEq, NotEqEq};
        let ExprKind::Binary { op, left, right } = self.kind(test) else {
            return test;
        };
        match (op, self.kind(left), self.kind(right)) {
            (In, ExprKind::String(_), _) => right,
            (
                EqEq | EqEqEq | NotEq | NotEqEq,
                ExprKind::Unary {
                    op: UnOp::Typeof,
                    operand,
                },
                ExprKind::String(_),
            ) => operand,
            (EqEq | EqEqEq | NotEq | NotEqEq, _, kind)
                if matches!(kind, ExprKind::Null) || self.global(right) == b"undefined" =>
            {
                left
            }
            _ => test,
        }
    }

    /// `a` or `a.b.c`
    fn is_path_of_names(&self, mut expression: ExprId) -> bool {
        while let Some((object, name)) = self.named_member(expression) {
            if matches!(name, b"" | b"length") {
                return false;
            }
            expression = object;
        }
        matches!(self.kind(expression), ExprKind::Ident(_) | ExprKind::This)
    }

    fn is_near_counter(&self, index: ExprId) -> bool {
        let is_variable =
            |it: ExprId| (self.symbol_of(it)).is_some_and(|it| !self.bound.is_stable_binding(it));
        let is_plain = |it| matches!(self.kind(it), ExprKind::Ident(_) | ExprKind::Number(_));
        match self.kind(index) {
            ExprKind::Binary {
                op: BinOp::Add | BinOp::Sub,
                left,
                right,
            } => is_plain(left) && is_plain(right),
            _ => is_variable(index),
        }
    }

    fn is_only_written(&self, member: ExprId) -> bool {
        let target = self.bound.get_assignment_target(self.hir, member);
        matches!(target, Some(AssignmentTarget::Assign(None)))
    }

    /// The other branch of the `if` ends the loop.
    pub(super) fn has_only_exit_beside(
        &self,
        above: Node,
        branch: Node,
        counts_return: bool,
    ) -> bool {
        let Node::Stmt(statement) = above else {
            return false;
        };
        let StmtKind::If { yes, no, .. } = self.hir[statement].kind else {
            return false;
        };
        let other = if branch == Node::Stmt(yes) { no } else { yes };
        let Some(jump) = self.last_statement_from(other.some()) else {
            return false;
        };
        match self.hir[jump].kind {
            StmtKind::Break(_) => {
                let (target, mut ways) = (self.target_of_jump(jump), self.ways_above(above));
                let first = ways.find(|it| Some(it.0) == target || it.1 == Way::Repeatedly);
                first.is_some_and(|it| it.1 == Way::Repeatedly)
            }
            StmtKind::Continue(_) => self.skips_rest(jump) == Some(false),
            StmtKind::Return(_) => counts_return,
            kind => matches!(kind, StmtKind::Throw(_)),
        }
    }

    /// In the head of a loop.
    pub(super) fn has_pattern(&self, head: StmtId) -> bool {
        let hir = self.hir;
        match hir[head].kind {
            StmtKind::Var(declarations) => {
                (declarations.iter()).any(|it| !matches!(hir[hir[it].pat].kind, PatKind::Ident(_)))
            }
            StmtKind::Expr(target) => !matches!(self.kind(target), ExprKind::Ident(_)),
            _ => true,
        }
    }

    /// The `value` of `value | 0`, `value >>> 0`, `~~value` and `+value`, and where the engine reports the conversion.
    pub(super) fn converted_by(&self, expression: ExprId) -> Option<(ExprId, u32)> {
        let (hir, at) = (self.hir, self.hir[expression].pos);
        match self.kind(expression) {
            ExprKind::Binary {
                op: BinOp::BitOr | BinOp::Shr | BinOp::UShr,
                left,
                right,
            } if self.text(self.range(right)) == b"0" => Some((left, at)),
            ExprKind::Unary {
                op: UnOp::Plus,
                operand,
            } => Some((operand, at)),
            ExprKind::Unary {
                op: UnOp::BitNot,
                operand: inner,
            } => match self.kind(inner) {
                ExprKind::Unary {
                    op: UnOp::BitNot,
                    operand,
                } => Some((operand, hir[inner].pos)),
                _ => None,
            },
            _ => None,
        }
    }

    pub(super) fn is_call_of_math(&self, site: CallId) -> bool {
        let member = self.named_member(self.callee(site));
        member.is_some_and(|(object, _)| self.global(object) == b"Math")
    }

    /// The engine leaves it in the loop if the value goes to a function or into a text.
    pub(super) fn may_move_out_of_loop(&self, member: ExprId) -> bool {
        matches!(
            self.kind(member),
            ExprKind::Dot {
                chain: Chain::No,
                ..
            }
        ) && match self.user_of(member).1.map(|it| self.kind(it)) {
            Some(ExprKind::Call(site)) => self.callee(site) == member || self.is_call_of_math(site),
            Some(ExprKind::New(_) | ExprKind::Template { .. }) => false,
            _ => true,
        }
    }

    fn works_on_bits(&self, expression: ExprId) -> bool {
        use BinOp::{BitAnd, BitOr, BitXor, Shl, Shr, UShr};
        match self.kind(expression) {
            ExprKind::Binary { op, .. } | ExprKind::Assign { op: Some(op), .. } => {
                matches!(op, BitAnd | BitOr | BitXor | Shl | Shr | UShr)
            }
            ExprKind::Unary { op, .. } => op == UnOp::BitNot,
            _ => false,
        }
    }

    /// Where the engine reports it, and the operands.
    fn operator_at(&self, expression: ExprId) -> Option<(u32, SmallVec<[ExprId; 2]>)> {
        let at = self.hir[expression].pos;
        Some(match self.kind(expression) {
            ExprKind::Binary { op, left, right } if is_operator(op) => (at, smallvec![left, right]),
            ExprKind::Unary {
                op: UnOp::BitNot | UnOp::Minus | UnOp::Plus,
                operand,
            } => (at, smallvec![operand]),
            ExprKind::Assign {
                op: Some(op),
                target,
                value,
            } if is_arithmetic(op) => (self.last_place_in(value), smallvec![target, value]),
            _ => return None,
        })
    }

    /// `a.b += value` or `a.b = a.b + value`
    fn adds_to_field(&self, expression: ExprId) -> bool {
        let target = match self.kind(expression) {
            ExprKind::Assign {
                op: Some(BinOp::Add),
                target,
                ..
            } => target,
            ExprKind::Binary { op: BinOp::Add, .. } => {
                match self.user_of(expression).1.map(|it| self.kind(it)) {
                    Some(ExprKind::Assign {
                        op: None, target, ..
                    }) => target,
                    _ => return false,
                }
            }
            _ => return false,
        };
        let member = self.named_member(self.hir.skip_type_assertions(target));
        member.is_some_and(|(_, name)| !name.is_empty())
    }

    /// The `start` of `list.reduce((sum, item) => .., start)` at a use of `sum`, or that use if there's none.
    fn start_of_reduction(&self, sum: ExprId) -> Option<ExprId> {
        let symbol = self.symbol_of(self.hir.skip_type_assertions(sum))?;
        let &[Decl::Param(name)] = self.bound.symbol(symbol).decls else {
            return None;
        };
        let PatParent::Param(parameter) = self.bound.pat_parent[name.idx()] else {
            return None;
        };
        let function = self.bound.param_fn[parameter.idx()];
        let FnOwner::Expr(written) = self.bound.fns[function.idx()].owner else {
            return None;
        };
        let (_, site, callback) = self.call_with(written)?;
        let (_, method) = self.list_looped_over(site, callback)?;
        (method.starts_with(b"reduce")
            && self.hir[function].params.iter().next() == Some(parameter))
        .then(|| self.argument(site, callback + 1).unwrap_or(sum))
    }

    pub(super) fn addends_or_choices(&self, expression: ExprId) -> Option<[ExprId; 2]> {
        match self.kind(expression) {
            ExprKind::Binary {
                op: BinOp::Add | BinOp::Nullish | BinOp::Or,
                left,
                right,
            } => Some([left, right]),
            ExprKind::Cond { branches, .. } => {
                let branches = self.hir.branches(branches);
                Some([branches.yes, branches.no])
            }
            _ => None,
        }
    }

    /// Where the operator of `target += value` is reported.
    fn last_place_in(&self, mut value: ExprId) -> u32 {
        let hir = self.hir;
        loop {
            value = match self.kind(value) {
                ExprKind::NonNull(expr) | ExprKind::Satisfies { expr, .. } => expr,
                ExprKind::Binary { op, right, .. } if !is_operator(op) => right,
                ExprKind::Cond { branches, .. } => hir.branches(branches).no,
                _ => return hir[value].pos,
            };
        }
    }
}

impl Tracer<'_, '_, '_> {
    /// The iterations of `region` agree on it, or several ways lead to the same place.
    fn is_settled(&mut self, (test, result): Condition, region: u32, depth: u32) -> bool {
        let tree = self.tree;
        let test = tree.hir.skip_type_assertions(test);
        match tree.kind(test) {
            _ if depth == MAX_DEPTH_OF_TEST => false,
            ExprKind::Unary {
                op: UnOp::Not,
                operand,
            } => self.is_settled((operand, !result), region, depth + 1),
            ExprKind::Binary {
                op: op @ (BinOp::And | BinOp::Or),
                left,
                right,
            } => {
                result != (op == BinOp::And)
                    || self.is_settled((left, result), region, depth + 1)
                        && self.is_settled((right, result), region, depth + 1)
            }
            _ => {
                let tested = tree.hir.skip_type_assertions(tree.tested_by(test));
                tree.is_path_of_names(tested) && {
                    let value = self.trace(tested, 0);
                    !value.loops.contains(&region) && !value.changes_out_of_sight
                }
            }
        }
    }

    fn is_open(&mut self, (above, way): (Node, Way), below: Node, region: u32) -> bool {
        let tree = self.tree;
        let is_loop = self.outline.regions[region as usize].kind == RegionKind::Loop;
        way == Way::Always
            || tree.has_only_exit_beside(above, below, is_loop)
            || (tree.condition_of(above, way)).is_some_and(|it| self.is_settled(it, region, 0))
    }

    /// Nothing that it looks at changes from one run of `scope` to the next.
    fn only_tests_settings(
        &mut self,
        test: ExprId,
        scope: u32,
        changed_fields: &FxHashSet<Atom>,
        depth: u32,
    ) -> bool {
        let tree = self.tree;
        let mut holds_for = |it| self.only_tests_settings(it, scope, changed_fields, depth + 1);
        match tree.kind(tree.hir.skip_type_assertions(test)) {
            _ if depth == MAX_DEPTH_OF_TEST => false,
            ExprKind::Unary {
                op: UnOp::Not,
                operand,
            } => holds_for(operand),
            ExprKind::Binary {
                op: BinOp::And | BinOp::Or,
                left,
                right,
            } => holds_for(left) && holds_for(right),
            _ => {
                let value = self.trace(test, 0);
                !value.changes_out_of_sight
                    && !(value.fields.iter()).any(|it| changed_fields.contains(it))
                    && match self.outline.regions[scope as usize].kind {
                        RegionKind::Loop => !value.loops.contains(&scope),
                        _ => value.loops.is_empty() && !value.depends_on_this,
                    }
            }
        }
    }

    /// From the start of `scope`, which is directly around it.
    fn tends_to_get_to(
        &mut self,
        mut below: Node,
        scope: u32,
        skips: &LikelySkips,
        changed_fields: &FxHashSet<Atom>,
    ) -> bool {
        let tree = self.tree;
        let at = tree.range_of_node(below).start;
        let is_skipped = |block| skips.get(&(scope, block)).is_some_and(|&end| end <= at);
        let ways = tree.ways_above(below);
        !is_skipped(None)
            && ways.take_while(|it| it.1 != Way::Repeatedly).all(|step| {
                let is_open = !is_skipped(Some(step.0))
                    && (self.is_open(step, below, scope)
                        || (tree.condition_of(step.0, step.1)).is_some_and(|it| {
                            self.only_tests_settings(it.0, scope, changed_fields, 0)
                        }));
                below = step.0;
                is_open
            })
    }

    fn find_likely_skips(&mut self, changed_fields: &FxHashSet<Atom>) -> LikelySkips {
        let (tree, hir, mut skips) = (self.tree, self.tree.hir, LikelySkips::default());
        for it in tree.statements() {
            if let StmtKind::If { test, yes, .. } = hir[it].kind
                && tree.is_likely((test, true), 0)
                && let Some((scope, kind)) = self.outline.scopes_around(hir[it].start).next()
                && match kind {
                    RegionKind::Loop => tree.skips_rest(yes) == Some(true),
                    _ => tree.ends_with_return(yes),
                }
                && !self.is_settled((test, false), scope, 0)
                && !self.only_tests_settings(test, scope, changed_fields, 0)
            {
                let block = tree.above(Node::Stmt(it)).map(|it| it.0);
                let first = skips.entry((scope, block)).or_insert(u32::MAX);
                *first = hir[it].loc.end.min(*first);
            }
        }
        skips
    }

    /// And those that do so if a function of that name does.
    pub(super) fn find_scopes_that_run_loops(
        &mut self,
        changed_fields: &FxHashSet<Atom>,
    ) -> (FxHashSet<u32>, Vec<(u32, Atom)>) {
        use StmtKind::{DoWhile, For, ForIn, ForOf, While};
        let (tree, hir, outline) = (self.tree, self.tree.hir, self.outline);
        let (mut found, mut calls, mut names) = (FxHashSet::default(), Vec::new(), Vec::new());
        let skips = self.find_likely_skips(changed_fields);
        for it in tree.statements() {
            if let DoWhile { .. } | For { .. } | ForIn { .. } | ForOf { .. } | While { .. } =
                hir[it].kind
                && let Some((scope, _)) = outline.scopes_around(hir[it].start).nth(1)
                && !found.contains(&scope)
                && self.tends_to_get_to(Node::Stmt(it), scope, &skips, changed_fields)
            {
                found.insert(scope);
            }
        }
        for it in tree.expressions() {
            let ExprKind::Call(site) = tree.kind(it) else {
                continue;
            };
            let callee = tree.callee(site);
            let at = last_token(hir, callee);
            let Some((scope, kind)) = outline.scopes_around(at).next() else {
                continue;
            };
            let loops = outline.is_call_that_loops(at);
            let may_loop = outline.is_in_program && kind != RegionKind::Function;
            if !(loops || may_loop) || found.contains(&scope) {
                continue;
            }
            let (function, name) = (tree.function_at(callee), tree.own_name_of(callee));
            if (loops || function.is_none() && name.is_some())
                && self.tends_to_get_to(Node::Expr(it), scope, &skips, changed_fields)
            {
                match function {
                    Some(function) => calls.push((scope, outline.scope_of(hir[function].anchor))),
                    None if loops => _ = found.insert(scope),
                    None => names.extend(name.map(|it| (scope, it))),
                }
            }
        }
        calls.retain(|it| it.1.is_some_and(|function| found.contains(&function.0)));
        found.extend(calls.iter().map(|it| it.0));
        (found, names)
    }

    /// Those that tend to get there on each iteration, and where the engine reports the generator.
    pub(super) fn find_loops_that_yield(
        &mut self,
        changed_fields: &FxHashSet<Atom>,
    ) -> Vec<(u32, u32)> {
        let (tree, hir, outline) = (self.tree, self.tree.hir, self.outline);
        let (mut found, no_skips) = (Vec::new(), LikelySkips::default());
        let functions = (0..hir.fns.len() as u32).map(FnId);
        for function in functions.filter(|&it| hir[it].flags.contains(Flags::GENERATOR)) {
            for pause in tree.bound.ids(tree.bound.fns[function.idx()].yields) {
                if let Some(region) = outline.loop_directly_around(hir[pause].pos)
                    && !tree.may_be_skipped(Node::Expr(pause))
                    && self.tends_to_get_to(Node::Expr(pause), region, &no_skips, changed_fields)
                {
                    found.push((region, hir[function].text_start));
                }
            }
        }
        sort_by_offset(&mut found, |it| it.0);
        found.dedup();
        found
    }

    /// The operators that get a BigInt, those that are part of the same formula, and what these read.
    pub(super) fn find_work_on_bigints(&mut self) -> Vec<(u32, WorkOnBigInts)> {
        let (tree, hir, mut found) = (self.tree, self.tree.hir, Vec::new());
        let is_literal = |it| matches!(tree.kind(it), ExprKind::BigInt(_));
        if !self.outline.is_in_program
            || !strings::contains(&hir.text, b"bigint")
                && !strings::contains(&hir.text, b"Big")
                && !tree.expressions().any(is_literal)
        {
            return found;
        }
        let is_operator = |it| tree.operator_at(it).is_some();
        for formula in tree.expressions().filter(|&it| is_operator(it)) {
            let user = tree.user_of(formula).1;
            if user.is_some_and(is_operator) {
                continue;
            }
            let mut has_bigint = match user.map(|it| tree.kind(it)) {
                Some(ExprKind::Assign { target, .. }) => self.trace(target, 0).is_bigint,
                _ => false,
            };
            let (first, mut work, mut has_text) = (found.len(), WorkOnBigInts::Comparison, false);
            let mut pending: Addends = smallvec![formula];
            while let Some(next) = pending.pop().map(|it| hir.skip_type_assertions(it)) {
                if let Some((at, operands)) = tree.operator_at(next) {
                    if !matches!(tree.kind(next), ExprKind::Binary { op, .. } if !is_arithmetic(op))
                    {
                        work = WorkOnBigInts::Arithmetic;
                    }
                    found.push((at, work));
                    pending.extend(operands);
                    continue;
                }
                let value = self.trace(next, 0);
                has_bigint |= value.is_bigint;
                has_text |= value.is_text;
                let mut read = match tree.kind(next) {
                    ExprKind::Call(site) if value.is_bigint => tree.argument(site, 0),
                    _ => Some(next),
                };
                while let Some((object, _)) = read.and_then(|it| tree.named_member(it)) {
                    found.push((last_token(hir, object), work));
                    read = Some(object);
                }
            }
            match has_bigint && !has_text {
                true => found[first..].iter_mut().for_each(|it| it.1 = work),
                false => found.truncate(first),
            }
        }
        found.shared_sort_unstable_by_key(|it| (it.0, Reverse(it.1)));
        found.dedup_by_key(|it| it.0);
        found
    }

    /// On each iteration of the innermost loop that runs the code there.
    fn keeps_getting(&self, value: &Value, mut at: u32) -> bool {
        if value.changes_out_of_sight {
            return false;
        }
        'callers: for _ in 0..MAX_CALLERS_FOLLOWED {
            for (index, kind) in self.outline.scopes_around(at) {
                match (kind, self.outline.regions[index as usize].only_call) {
                    _ if value.loops.contains(&index) => return false,
                    (RegionKind::FunctionRunInPlace, _) => {}
                    (RegionKind::Function, _) if value.depends_on_this => return false,
                    (RegionKind::Function, Some(call)) => {
                        at = call.at;
                        continue 'callers;
                    }
                    (RegionKind::Function, None) => {
                        return !self.may_change_between_calls(value, index);
                    }
                    _ => return true,
                }
            }
            break;
        }
        true
    }

    fn add_operand(
        &mut self,
        operand: ExprId,
        at: u32,
        depth: u32,
        (role_of, changed_fields): (&dyn Fn(&Value, u32) -> Role, &FxHashSet<Atom>),
        operands: &mut Vec<Operand>,
    ) {
        let tree = self.tree;
        let operand = tree.start_of_reduction(operand).unwrap_or(operand);
        let operand = tree.hir.skip_type_assertions(operand);
        let value = match tree.kind(operand) {
            // It adds its own operands.
            ExprKind::Binary { op, .. } if is_operator(op) && tree.hir[operand].pos == at => return,
            _ if depth < MAX_SUMS_LOOKED_INTO
                && let Some(parts) = tree.addends_or_choices(operand) =>
            {
                for it in parts {
                    self.add_operand(it, at, depth + 1, (role_of, changed_fields), operands);
                }
                return;
            }
            ExprKind::String(_) | ExprKind::Template { .. } => {
                return operands.push(Operand::without_source(at, Role::Text));
            }
            _ => self.trace(operand, 0),
        };
        if value.last_read.is_none() && (value.source == Source::None || value.is_number) {
            return;
        }
        let (source, source_kind) = self.source_of(&value);
        let is_overwritten = (value.fields.iter()).any(|it| changed_fields.contains(it));
        operands.push(Operand {
            reported_at: at,
            written_at: tree.hir[operand].pos,
            source,
            source_kind,
            is_number: value.is_number
                || value.is_item_of_numbers
                || tree.is_declared_as_number(operand),
            is_date: self.is_date(operand, &value),
            is_item_of_inner_list: value.is_item && value.is_in_inner_list,
            stays: !is_overwritten && self.keeps_getting(&value, at),
            read_at: value.last_read.map(|it| match it {
                Read::Field { at } | Read::Index { at } => at,
                Read::HeadOfLoop { region } => self.outline.regions[region as usize].range.start,
            }),
            last_field: value.fields.last().copied(),
            is_field: matches!(value.last_read, Some(Read::Field { .. })),
            is_overwritten,
            is_fetched: value.is_item && value.last_read.is_none(),
            is_for_bits: false,
            key: self.key_that_leads_to(&value, at),
            role: role_of(&value, at),
        });
    }

    fn addition_to(&mut self, target: ExprId, addends: &[ExprId]) -> Option<Addition> {
        // A value that may be anything has a `length` that may be anything.
        let is_open = |it: &Value| !it.is_number || it.last_read.is_some();
        let target = self.trace(target, 0);
        let (mut has_text, mut are_numbers) = (target.is_text, true);
        let (mut has_float, mut has_open) = (target.is_float, is_open(&target));
        for &addend in addends {
            let value = self.trace(addend, 0);
            has_text |= self.may_be_text(addend, 0);
            are_numbers &= value.is_number;
            has_float |= value.is_float;
            has_open |= is_open(&value);
        }
        match (has_text, has_float && has_open) {
            (true, _) => Some(Addition::OfTexts),
            (_, true) => Some(Addition::OfFloat),
            _ => (!are_numbers).then_some(Addition::ToSum),
        }
    }

    fn may_be_text(&mut self, value: ExprId, depth: u32) -> bool {
        let tree = self.tree;
        let choices = match tree.kind(tree.hir.skip_type_assertions(value)) {
            _ if depth == MAX_DEPTH_OF_TEST => return false,
            ExprKind::Cond { branches, .. } => {
                let branches = tree.hir.branches(branches);
                [branches.yes, branches.no]
            }
            ExprKind::Binary { op, left, right } if !is_operator(op) => [left, right],
            _ => return self.trace(value, 0).is_text,
        };
        (choices.into_iter()).any(|it| self.may_be_text(it, depth + 1))
    }

    fn is_same_place(&mut self, a: ExprId, b: ExprId) -> bool {
        let tree = self.tree;
        match (tree.symbol_of(a), tree.symbol_of(b)) {
            (None, None) => {
                tree.named_member(a).is_some()
                    && tree.named_member(b).is_some()
                    && self.trace(a, 0).path == self.trace(b, 0).path
            }
            (a, b) => a == b,
        }
    }

    pub(super) fn find_additions(&mut self) -> Vec<(u32, Addition)> {
        let (tree, hir, outline) = (self.tree, self.tree.hir, self.outline);
        let mut found = Vec::new();
        for expression in tree.expressions() {
            let (target, value, is_compound) = match tree.kind(expression) {
                _ if outline.scope_of(hir[expression].pos).is_none() => continue,
                ExprKind::Binary {
                    op: BinOp::Add,
                    left,
                    right,
                } => {
                    let sum = (tree.start_of_reduction(left).map(|it| (it, right)))
                        .or_else(|| Some((tree.start_of_reduction(right)?, left)));
                    let (first, second) = sum.unwrap_or((left, right));
                    let addition = (self.addition_to(first, &[second]))
                        .filter(|&it| it != Addition::ToSum || sum.is_some());
                    found.push((hir[expression].pos, addition.unwrap_or(Addition::Other)));
                    continue;
                }
                ExprKind::Assign {
                    op: op @ (None | Some(BinOp::Add)),
                    target,
                    value,
                } => (hir.skip_type_assertions(target), value, op.is_some()),
                _ => continue,
            };
            let (mut addends, mut places) = (Addends::new(), SmallVec::<[u32; 4]>::new());
            let mut pending: Addends = smallvec![value];
            while let Some(next) = pending.pop().map(|it| hir.skip_type_assertions(it)) {
                match tree.kind(next) {
                    ExprKind::Binary {
                        op: BinOp::Add,
                        left,
                        right,
                    } => {
                        places.push(hir[next].pos);
                        pending.extend([left, right]);
                    }
                    _ => addends.push(next),
                }
            }
            if is_compound {
                places.push(tree.last_place_in(value));
            } else if !places.is_empty()
                && let Some(own) = (addends.iter()).position(|&it| self.is_same_place(it, target))
            {
                addends.remove(own);
            } else {
                continue;
            }
            if let Some(addition) = self.addition_to(target, &addends) {
                found.extend(places.into_iter().map(|it| (it, addition)));
            }
        }
        sort_by_offset(&mut found, |it| it.0);
        found.dedup_by(|next, kept| {
            let is_at_same_place = next.0 == kept.0;
            if is_at_same_place {
                kept.1 = kept.1.max(next.1);
            }
            is_at_same_place
        });
        found.shrink_to_fit();
        found
    }

    /// For the places where the engine may have found a faster way to get one of them.
    pub(super) fn find_operands(
        &mut self,
        simple_loops: &SimpleLoops<'_, '_, '_>,
        readings: &[Reading],
        changed_fields: &FxHashSet<Atom>,
    ) -> Vec<Operand> {
        let (tree, hir, outline) = (self.tree, self.tree.hir, self.outline);
        let with_part = readings.iter().filter(|it| it.part != Part::Other);
        let parts: FxHashMap<_, _> = with_part.map(|it| (it.reported_at, it.part)).collect();
        let is_read_around = |read, at| {
            let mut loops = (outline.scopes_around(at)).take_while(|it| it.1 == RegionKind::Loop);
            let of_read = outline.loop_directly_around(read);
            match parts.get(&read) {
                None => false,
                Some(it) if it.is_of_same_object() => outline.loop_directly_around(at) == of_read,
                Some(_) => loops.any(|it| Some(it.0) == of_read),
            }
        };
        let call_behind = |value: &Value, at| {
            if let (Source::Made(made), true) = (value.source, value.is_outermost)
                && let ExprKind::Call(site) = tree.kind(made)
                && let call_at = last_token(hir, tree.callee(site))
                && (outline.is_call_that_loops(call_at)
                    || tree.own_name_of(tree.callee(site)).is_some())
                && outline.scope_of(hir[made].pos) == outline.scope_of(at)
            {
                return Some(call_at);
            }
            None
        };
        let in_loop = |value: &Value, at| match value.last_read {
            Some(Read::HeadOfLoop { region }) => Role::Element {
                is_in_simple_loop: outline.loop_directly_around(at) == Some(region)
                    && !outline.regions[region as usize].has_loop
                    && simple_loops.contains(region),
            },
            Some(Read::Index { at: read }) if is_read_around(read, at) => Role::ElementAt(read),
            Some(Read::Field { at: read }) if is_read_around(read, at) => Role::FieldAt(read),
            _ => call_behind(value, at).map_or(Role::Other, Role::ResultOfCallAt),
        };
        let mut operands = Vec::new();
        for expression in tree.expressions() {
            let (at, written) = match tree.kind(expression) {
                ExprKind::Call(site) if tree.is_call_of_math(site) => (
                    last_token(hir, tree.callee(site)),
                    hir.ids(hir[site].args).collect(),
                ),
                _ if let Some(operator) = tree.operator_at(expression) => operator,
                _ => continue,
            };
            let role_of: &dyn Fn(&Value, u32) -> _ = match outline.scopes_around(at).next() {
                Some((_, RegionKind::Loop | RegionKind::FunctionRunPerElement)) => &in_loop,
                Some(_) if outline.is_in_program => &|_, _| Role::Other,
                _ => continue,
            };
            if tree.adds_to_field(expression) {
                operands.push(Operand::without_source(at, Role::Target));
            }
            let first = operands.len();
            for operand in written {
                self.add_operand(operand, at, 0, (role_of, changed_fields), &mut operands);
            }
            if tree.works_on_bits(expression) {
                (operands[first..].iter_mut()).for_each(|it| it.is_for_bits = true);
            }
        }
        let says_more = |it: &&Operand| {
            !matches!(it.role, Role::Target | Role::Text | Role::Other)
                || it.key.is_some()
                || it.is_item_of_inner_list
                || (it.is_date || it.stays || it.is_fetched || it.read_at.is_some())
                    && outline.is_in_program
        };
        let kept: FxHashSet<u32> = (operands.iter().filter(says_more))
            .map(|it| it.reported_at)
            .collect();
        operands.retain(|it| kept.contains(&it.reported_at));
        operands.shrink_to_fit();
        operands
    }
}

impl Outline {
    /// Also those around the only call of the function.
    pub(in crate::report) fn loops_that_run(&self, mut at: u32) -> SmallVec<[Scope; 4]> {
        let mut loops = SmallVec::new();
        'callers: for _ in 0..MAX_CALLERS_FOLLOWED {
            for (index, kind) in self.scopes_around(at).take(MAX_LOOPS_LOOKED_AT) {
                match (kind, self.regions[index as usize].only_call) {
                    (RegionKind::Function, Some(call)) => {
                        at = call.at;
                        continue 'callers;
                    }
                    (RegionKind::Function, None) => break,
                    _ => loops.push(Scope(index)),
                }
            }
            break;
        }
        loops
    }

    fn exit_through(&self, tree: &Tree<'_, '_>, branch: StmtId, scope: u32) -> Option<Exit> {
        let (region, jump) = (
            &self.regions[scope as usize],
            tree.last_statement_from(branch.some())?,
        );
        match tree.hir[jump].kind {
            StmtKind::Throw(_) => Some(Exit::Exception),
            _ => (region.kind == RegionKind::Loop
                && tree.start_of_loops_left_by(jump)? <= region.range.start)
                .then_some(Exit::FromLoop),
        }
    }

    pub(super) fn add_exits(&mut self, tree: &Tree<'_, '_>) {
        let mut exits = Vec::new();
        for it in tree.statements() {
            let branches = match tree.hir[it].kind {
                StmtKind::If { yes, no, .. } => [yes, no],
                StmtKind::Throw(_) => [it, StmtId::NONE],
                StmtKind::Try { handler, .. } => [handler, StmtId::NONE],
                _ => continue,
            };
            let Some(Scope(scope)) = self.scope_of(tree.hir[it].start) else {
                continue;
            };
            for branch in branches.into_iter().filter(|it| it.is_some()) {
                let exit = match tree.hir[it].kind {
                    StmtKind::Try { .. } => Some(Exit::Exception),
                    _ => self.exit_through(tree, branch, scope),
                };
                exits.extend(exit.map(|it| (scope, tree.range_of_node(Node::Stmt(branch)), it)));
            }
        }
        exits.shared_sort_unstable_by_key(|it| (it.0, it.2, it.1.start, Reverse(it.1.end)));
        exits.dedup_by(|next, kept| {
            (next.0, next.2) == (kept.0, kept.2) && next.1.start < kept.1.end
        });
        exits.shrink_to_fit();
        self.exits = exits;
    }

    fn exit_at(&self, scope: u32, at: u32) -> Option<Exit> {
        [Exit::Exception, Exit::FromLoop].into_iter().find(|&exit| {
            let before =
                (self.exits).partition_point(|it| (it.0, it.2, it.1.start) <= (scope, exit, at));
            (self.exits[..before].last())
                .is_some_and(|it| (it.0, it.2) == (scope, exit) && it.1.contains(&at))
        })
    }

    pub(super) fn add_early_ends(&mut self, tree: &Tree<'_, '_>) {
        for it in tree.statements() {
            if let StmtKind::Break(_) | StmtKind::Continue(_) | StmtKind::Return(_) =
                tree.hir[it].kind
                && let mut next = self.loop_directly_around(tree.hir[it].start)
                && next.is_some()
                && let Some(start) = tree.start_of_loops_left_by(it)
            {
                for _ in 0..MAX_LOOPS_LOOKED_AT {
                    let region = next.map(|it| &mut self.regions[it as usize]);
                    let is_left =
                        |it: &&mut Region| it.kind == RegionKind::Loop && start <= it.range.start;
                    let Some(region) = region.filter(is_left) else {
                        break;
                    };
                    region.may_end_early = true;
                    next = region.outer_scope;
                }
            }
        }
    }

    pub(in crate::report) fn work_on_bigints_at(&self, offset: u32) -> Option<WorkOnBigInts> {
        let found = (self.work_on_bigints).binary_search_by_key(&offset, |it| it.0);
        Some(self.work_on_bigints[found.ok()?].1)
    }

    /// At the start of one with a loop that yields.
    pub(in crate::report) fn is_generator(&self, offset: u32) -> bool {
        self.generators.binary_search(&offset).is_ok()
    }

    /// The one that tends to yield as often as the code there runs.
    pub(in crate::report) fn generator_that_yields_beside(&self, offset: u32) -> Option<u32> {
        let loops = &self.loops_that_yield;
        (self.places_that_run(offset)).find_map(|at| {
            let found = loops.binary_search_by_key(&self.scope_of(at)?.0, |it| it.0);
            Some(loops[found.ok()?].1)
        })
    }

    /// Nothing if it takes an exception.
    pub(in crate::report) fn reach_of(&self, mut at: u32) -> Option<Reach> {
        let (mut function, mut loops) = (None, 0);
        'callers: for _ in 0..MAX_CALLERS_FOLLOWED {
            function = None;
            for (index, kind) in self.scopes_around(at).take(MAX_LOOPS_LOOKED_AT) {
                let (region, exit) = (&self.regions[index as usize], self.exit_at(index, at));
                match (kind, region.only_call) {
                    _ if exit == Some(Exit::Exception) => return None,
                    (RegionKind::FunctionRunInPlace, _) => {}
                    (RegionKind::Function, _) if region.runs_once => break,
                    (RegionKind::Function, call) => {
                        function = Some(Scope(index));
                        let Some(call) = call else {
                            break;
                        };
                        at = call.at;
                        continue 'callers;
                    }
                    _ => loops += u32::from(exit.is_none()),
                }
            }
            break;
        }
        Some(Reach { function, loops })
    }

    pub(super) fn change_of(&self, value: &Value, at: u32) -> Change {
        if value.loops.is_empty() {
            return Change::None;
        }
        let loops = (self.scopes_around(at).take(MAX_LOOPS_LOOKED_AT))
            .take_while(|it| it.1 != RegionKind::Function);
        match loops
            .map(|it| it.0)
            .position(|it| value.loops.contains(&it))
        {
            None => Change::None,
            Some(0) => Change::InOwnLoop,
            Some(_) => Change::InOuterLoop,
        }
    }

    pub(in crate::report) fn has_loop(&self, scope: Scope) -> bool {
        self.regions[scope.0 as usize].has_loop
    }

    /// Their records tell what has stayed in them.
    pub(super) fn forget_loops_that_start_once(&mut self) {
        let mut readings = take(&mut self.readings);
        for reading in (readings.iter_mut()).filter(|it| it.part.is_of_same_object()) {
            let at = reading.reported_at;
            let outer = self.scopes_around(at).nth(1);
            if !outer.is_some_and(|it| self.regions[it.0 as usize].may_be_in_loop)
                && matches!(self.runner_of(at), Runner::TopLevel | Runner::RunsOnce)
            {
                reading.part = Part::Other;
            }
        }
        self.readings = readings;
    }

    pub(super) fn add_scopes_that_run_loops(
        &mut self,
        tree: &Tree<'_, '_>,
        found: &FxHashSet<u32>,
    ) {
        for &scope in found {
            self.regions[scope as usize].runs_loop = true;
        }
        if self.is_in_program {
            let functions = (0..tree.hir.fns.len() as u32).map(FnId);
            let looping = functions.filter(|&it| self.has_loop_in_scope(tree.hir[it].anchor));
            let names = looping.filter_map(|it| tree.name_of_function(it));
            self.names_of_functions_that_loop = names.collect();
        }
    }

    pub(super) fn find_calls_that_loop(&mut self, names: &FxHashSet<Atom>) {
        for (scope, name) in take(&mut self.names_called_by_loops) {
            self.regions[scope as usize].runs_loop |= names.contains(&name);
        }
        let calls = self.calls_by_name.iter().filter(|it| names.contains(&it.1));
        self.calls_that_loop.extend(calls.map(|it| it.0));
        sort_by_offset(&mut self.calls_that_loop, |&it| it);
    }

    pub(in crate::report) fn calls_that_loop_in(&self, range: &Range<u32>) -> &[u32] {
        let up_to = |end| self.calls_that_loop.partition_point(|&it| it < end);
        &self.calls_that_loop[up_to(range.start)..up_to(range.end.max(range.start))]
    }

    pub(in crate::report) fn is_beside_loop(&self, offset: u32) -> bool {
        (self.places_that_run(offset)).any(|it| self.has_loop_in_scope(it))
    }

    pub(super) fn has_loop_in_scope(&self, offset: u32) -> bool {
        (self.scope_of(offset)).is_some_and(|it| self.regions[it.0 as usize].runs_loop)
    }

    pub(super) fn part_of_element(&self, key: &Value, at: u32) -> Part {
        let is_free = |it: u32| !self.regions[it as usize].is_in_try_block;
        match key.is_number && self.loop_directly_around(at).is_some_and(is_free) {
            true => Part::ElementAtIndex,
            false => Part::Other,
        }
    }

    pub(in crate::report) fn operands_at(&self, offset: u32) -> &[Operand] {
        &self.operands[(self.operands_by_offset).at(&self.operands, offset, |it| it.reported_at)]
    }

    pub(in crate::report) fn addition_at(&self, offset: u32) -> Option<Addition> {
        let found = self.additions.binary_search_by_key(&offset, |it| it.0);
        Some(self.additions[found.ok()?].1)
    }

    /// At `value | 0` or the like, if the result is kept.
    pub(in crate::report) fn is_conversion(&self, offset: u32) -> bool {
        self.conversions.binary_search(&offset).is_ok()
    }
}
