use bun_lint::code_path::{Event, Step};
use bun_lint::prelude::*;
use bun_lint::types::IdMap;
use bun_sort::SortByNumber;
use rustc_hash::FxHashMap;
use smallvec::SmallVec;

/// Disallow assignments that can lead to race conditions due to usage of `await` or `yield`.
pub struct RequireAtomicUpdates {
    allow_properties: bool,
}

const NON_ATOMIC_UPDATE: &Message = &Message::new(
    "nonAtomicUpdate",
    "Possible race condition: `{{value}}` might be reassigned based on an outdated value of `{{value}}`.",
);
const NON_ATOMIC_OBJECT_UPDATE: &Message = &Message::new(
    "nonAtomicObjectUpdate",
    "Possible race condition: `{{value}}` might be assigned based on an outdated state of `{{object}}`.",
);

/// A reference, the variable it resolves to, and the variable's number in [`Frame::numbers`].
type Resolved<'a> = (Reference<'a>, Variable<'a>, usize);

/// Keyed by the identifier's start offset.
type ReferenceMap<'a> = FxHashMap<u32, Resolved<'a>>;

/// Collects the references in the function scope `scope`, excluding nested functions.
fn create_reference_map<'a>(
    scope: Scope<'a>,
    numbers: &mut FxHashMap<Variable<'a>, usize>,
) -> ReferenceMap<'a> {
    let mut map = ReferenceMap::default();
    let mut scopes: SmallVec<[Scope<'a>; 8]> = SmallVec::new();
    scopes.push(scope);
    while let Some(scope) = scopes.pop() {
        for reference in scope.references() {
            let Some(variable) = reference.variable() else {
                continue;
            };
            let next = numbers.len();
            let number = *numbers.entry(variable).or_insert(next);
            map.insert(reference.ident().start(), (reference, variable, number));
        }
        scopes.extend(
            scope
                .children()
                .filter(|it| it.kind() != ScopeKind::Function),
        );
    }
    map
}

/// Returns the assigned expression. For the `a` of `a.b = c`, which is a read, that's `c`.
fn get_write_expr<'a>(reference: Reference<'a>) -> Option<Expr<'a>> {
    if let Some(write_expr) = reference.write_expr() {
        return Some(write_expr);
    }
    let mut node = reference.expr()?;
    loop {
        let Node::Expr(parent) = node.parent() else {
            return None;
        };
        match parent.kind() {
            ExprKind::Assign { target, value, .. }
                if target == node && !utils::is_assignment_target(parent) =>
            {
                return Some(value);
            }
            ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. }
                if obj == node && !parent.is_chain_root() =>
            {
                node = parent;
            }
            _ => return None,
        }
    }
}

/// `writeExpr.parent.operator === "="`
fn is_right_of_plain_assignment(write_expr: Expr) -> bool {
    matches!(write_expr.parent(), Node::Expr(parent)
        if matches!(parent.kind(), ExprKind::Assign { op: None, value, .. } if value == write_expr))
}

/// The ESLint node that has an expression as its `right`: an `AssignmentExpression`, an `AssignmentPattern`, a
/// `ForInStatement` or a `ForOfStatement`.
struct Assignment {
    span: Span,
    left: Span,
    is_left_identifier: bool,
}

fn assignment_of<'a>(right: Expr<'a>) -> Option<Assignment> {
    let with_default = |pat: Pat<'a>| Assignment {
        span: Span::new(pat.span().start, right.outer_span().end),
        left: utils::estree_span(Node::Pat(pat)),
        is_left_identifier: pat.tag() == PatTag::Ident,
    };
    match right.parent() {
        Node::Expr(parent) => match parent.kind() {
            ExprKind::Assign { target, value, .. } if value == right => Some(Assignment {
                span: parent.span(),
                left: target.span(),
                is_left_identifier: target.tag() == ExprTag::Ident,
            }),
            _ => None,
        },
        Node::Param(param) if param.default() == Some(right) => Some(with_default(param.pat())),
        Node::PatProp(property) if property.default() == Some(right) => {
            Some(with_default(property.value()))
        }
        Node::PatElem(element) => element.pat().map(with_default),
        Node::Stmt(statement) => match statement.kind() {
            StmtKind::ForIn { left, expr, .. } | StmtKind::ForOf { left, expr, .. }
                if expr == right =>
            {
                let (left, is_left_identifier) = match left.kind() {
                    StmtKind::Expr(target) => (target.span(), target.tag() == ExprTag::Ident),
                    _ => (left.span(), false),
                };
                Some(Assignment {
                    span: statement.span(),
                    left,
                    is_left_identifier,
                })
            }
            _ => None,
        },
        _ => None,
    }
}

/// True if the variable can only be observed within the function that declares it.
fn is_local_variable_without_escape(variable: Variable, is_member_access: bool) -> bool {
    // Any other kind of variable isn't declared in the function that references it.
    let VariableKind::Declared(symbol) = variable.kind() else {
        return false;
    };
    if is_member_access
        && symbol
            .declarations()
            .any(|def| matches!(def, Declaration::Param(_)))
    {
        return false;
    }
    let function_scope = symbol.scope().variable_scope();
    symbol
        .references()
        .all(|reference| reference.scope().variable_scope() == function_scope)
}

/// One bit per variable, because every segment has a copy of the sets of the segments before it.
#[derive(Default)]
struct Variables(SmallVec<[u64; 2]>);

impl Variables {
    fn contains(&self, number: usize) -> bool {
        (self.0.get(number / 64)).is_some_and(|word| word >> (number % 64) & 1 != 0)
    }

    fn insert(&mut self, number: usize) {
        if self.0.len() <= number / 64 {
            self.0.resize(number / 64 + 1, 0);
        }
        self.0[number / 64] |= 1 << (number % 64);
    }

    fn remove(&mut self, number: usize) {
        if let Some(word) = self.0.get_mut(number / 64) {
            *word &= !(1 << (number % 64));
        }
    }

    fn add(&mut self, other: &Variables) {
        if self.0.len() < other.0.len() {
            self.0.resize(other.0.len(), 0);
        }
        for (word, other) in self.0.iter_mut().zip(&other.0) {
            *word |= other;
        }
    }
}

#[derive(Default)]
struct SegmentInfo {
    outdated_read_variables: Variables,
    fresh_read_variables: Variables,
}

struct Frame<'a> {
    code_path: CodePath<'a>,
    /// Only set for an async function or a generator.
    reference_map: Option<ReferenceMap<'a>>,
    /// The variables of `reference_map`, numbered from 0.
    numbers: FxHashMap<Variable<'a>, usize>,
}

#[derive(Default)]
pub struct State<'a> {
    stack: Vec<Frame<'a>>,
    /// For the reachable segments of async functions and generators.
    segment_info: IdMap<Segment<'a>, SegmentInfo>,
    /// The current segments at the point where ESLint exits the `ChainExpression` being handled.
    segments_after_chain: Option<SmallVec<[Segment<'a>; 2]>>,
    /// Keyed by the assigned expression: the references to verify once it has been evaluated.
    assignment_references: IdMap<Expr<'a>, SmallVec<[(Reference<'a>, Variable<'a>); 1]>>,
    /// The start offsets of the file's `await` and `yield` expressions, in ascending order.
    pauses: Option<Vec<u32>>,
}

impl<'a> State<'a> {
    fn has_pause_in(&mut self, file: &'a File<'a>, span: Span) -> bool {
        let pauses = self.pauses.get_or_insert_with(|| {
            let pauses = file
                .exprs_of_kind(ExprTag::Await)
                .chain(file.exprs_of_kind(ExprTag::Yield));
            let mut starts: Vec<u32> = pauses.map(|it| it.span().start).collect();
            starts.sort_numbers();
            starts
        });
        let first = pauses.get(pauses.partition_point(|&start| start < span.start));
        first.is_some_and(|&start| start < span.end)
    }
}

/// The tags that `:expression` matches.
const EXPRESSIONS: [ExprTag; 33] = [
    ExprTag::Ident,
    ExprTag::This,
    ExprTag::Null,
    ExprTag::True,
    ExprTag::False,
    ExprTag::Number,
    ExprTag::String,
    ExprTag::BigInt,
    ExprTag::Regex,
    ExprTag::Template,
    ExprTag::TaggedTemplate,
    ExprTag::Array,
    ExprTag::Object,
    ExprTag::Fn,
    ExprTag::Class,
    ExprTag::Dot,
    ExprTag::Index,
    ExprTag::Call,
    ExprTag::New,
    ExprTag::Unary,
    ExprTag::Binary,
    ExprTag::Assign,
    ExprTag::Cond,
    ExprTag::Await,
    ExprTag::Yield,
    ExprTag::As,
    ExprTag::Satisfies,
    ExprTag::AsConst,
    ExprTag::NonNull,
    ExprTag::Instantiation,
    ExprTag::ImportCall,
    ExprTag::ImportMeta,
    ExprTag::NewTarget,
];

impl RequireAtomicUpdates {
    /// Checks an async function or a generator, including the functions nested in it. An assigned value can be one of
    /// those, and it's handled on exit from it.
    fn check_function<'a>(&self, func: Func<'a>, cx: &mut Cx<'a, Self>) {
        if !cx.state.has_pause_in(cx.file(), func.span()) {
            return;
        }
        // Walk the scope chain, which is shorter than the ancestor chain.
        let is_nested_in_checked_function = func.scope().is_some_and(|scope| {
            scope.chain().any(|it| match it.node() {
                Node::Func(outer) => outer != func && (outer.is_async() || outer.is_generator()),
                _ => false,
            })
        });
        if is_nested_in_checked_function {
            return;
        }
        // ESLint exits the `ChainExpression` around an optional chain after the paths through it have joined, which is
        // after the exit from its outermost expression. The last of the join's events is only recognizable once a step
        // arrives that isn't one of them.
        let mut chain = None;
        for step in func.code_path_steps(NodeTags::PAT | ExprTag::Ident.into(), EXPRESSIONS) {
            let is_join = matches!(
                step,
                Step::Event(
                    Event::SegmentStart(_, node)
                    | Event::SegmentEnd(_, node)
                    | Event::UnreachableSegmentStart(_, node)
                    | Event::UnreachableSegmentEnd(_, node)
                ) if Some(node) == chain
            );
            if !is_join && let Some(chain) = chain.take() {
                self.on_expression_exit(chain, cx);
                cx.state.segments_after_chain = None;
            }
            match step {
                Step::Event(Event::CodePathStart(path, node)) => {
                    self.on_code_path_start(path, node, cx)
                }
                Step::Event(Event::CodePathEnd(path, node)) => {
                    self.on_code_path_end(path, node, cx)
                }
                Step::Event(Event::SegmentStart(segment, node)) => {
                    self.on_segment_start(segment, node, cx)
                }
                Step::Event(_) => {}
                Step::Enter(node) => self.on_identifier(node, cx),
                Step::Exit(node) if matches!(node, Node::Expr(e) if e.is_chain_root()) => {
                    chain = Some(node)
                }
                Step::Exit(node) => self.on_expression_exit(node, cx),
            }
            if chain.is_some() {
                cx.state.segments_after_chain = cx
                    .state
                    .stack
                    .last()
                    .map(|it| it.code_path.current_segments());
            }
        }
    }

    fn on_code_path_start<'a>(
        &self,
        code_path: CodePath<'a>,
        node: Node<'a>,
        cx: &mut Cx<'a, Self>,
    ) {
        let scope = match node {
            Node::Func(func) if func.is_async() || func.is_generator() => func.scope(),
            _ => None,
        };
        let mut numbers = FxHashMap::default();
        let reference_map = scope.map(|it| create_reference_map(it, &mut numbers));
        cx.state.stack.push(Frame {
            code_path,
            reference_map,
            numbers,
        });
    }

    fn on_code_path_end<'a>(&self, _: CodePath<'a>, _: Node<'a>, cx: &mut Cx<'a, Self>) {
        let state = &mut cx.state;
        state.stack.pop();
        if !state.stack.iter().any(|it| it.reference_map.is_some()) {
            state.segment_info.clear();
        }
    }

    fn on_segment_start<'a>(&self, segment: Segment<'a>, _: Node<'a>, cx: &mut Cx<'a, Self>) {
        let state = &mut cx.state;
        if !state
            .stack
            .last()
            .is_some_and(|it| it.reference_map.is_some())
        {
            return;
        }
        let mut info = SegmentInfo::default();
        for prev_segment in segment.prev_segments() {
            if let Some(prev) = state.segment_info.get(prev_segment) {
                info.outdated_read_variables
                    .add(&prev.outdated_read_variables);
                info.fresh_read_variables.add(&prev.fresh_read_variables);
            }
        }
        state.segment_info.insert(segment, info);
    }

    fn on_identifier<'a>(&self, node: Node<'a>, cx: &mut Cx<'a, Self>) {
        let state = &mut cx.state;
        let Some(Frame {
            code_path,
            reference_map: Some(reference_map),
            ..
        }) = state.stack.last()
        else {
            return;
        };
        let start = match node {
            Node::Expr(e) => e.span().start,
            Node::Pat(pat) if pat.tag() == PatTag::Ident => pat.span().start,
            _ => return,
        };
        let Some(&(reference, variable, number)) = reference_map.get(&start) else {
            return;
        };
        let code_path = *code_path;
        let is_member_access = match node {
            // ESLint has a `JSXIdentifier` there.
            Node::Expr(e) if e.is_jsx_tag_name() => return,
            Node::Expr(e) => {
                matches!(e.parent(), Node::Expr(parent) if matches!(parent.tag(), ExprTag::Dot | ExprTag::Index))
            }
            _ => false,
        };
        let write_expr = get_write_expr(reference);

        if reference.is_read() && !write_expr.is_some_and(is_right_of_plain_assignment) {
            for segment in code_path.current_segments() {
                if let Some(info) = state.segment_info.get_mut(segment) {
                    info.fresh_read_variables.insert(number);
                    // A variable that's freshly read again is no longer outdated.
                    info.outdated_read_variables.remove(number);
                }
            }
        }

        if let Some(write_expr) = write_expr
            && assignment_of(write_expr).is_some()
            && !is_local_variable_without_escape(variable, is_member_access)
        {
            state
                .assignment_references
                .get_or_insert_with(write_expr, SmallVec::new)
                .push((reference, variable));
        }
    }

    fn on_expression_exit<'a>(&self, node: Node<'a>, cx: &mut Cx<'a, Self>) {
        let state = &mut cx.state;
        let Some(Frame {
            code_path,
            reference_map: Some(_),
            ..
        }) = state.stack.last()
        else {
            return;
        };
        let (code_path, Node::Expr(e)) = (*code_path, node) else {
            return;
        };

        if matches!(e.tag(), ExprTag::Await | ExprTag::Yield) {
            for segment in code_path.current_segments() {
                if let Some(info) = state.segment_info.get_mut(segment) {
                    info.outdated_read_variables.add(&info.fresh_read_variables);
                    info.fresh_read_variables.0.clear();
                }
            }
        }

        // `<T>e` is a `TSTypeAssertion`, which `:expression` doesn't match.
        if state.assignment_references.is_empty() || e.is_angle_bracket_assertion() {
            return;
        }
        let Some(references) = state.assignment_references.remove(e) else {
            return;
        };
        let Some(assignment) = assignment_of(e) else {
            return;
        };
        let segments = cx
            .state
            .segments_after_chain
            .take()
            .unwrap_or_else(|| code_path.current_segments());
        for (reference, variable) in references {
            // An assigned function is exited in its own frame.
            let frame = cx.state.stack.last();
            let Some(&number) = frame.and_then(|it| it.numbers.get(&variable)) else {
                continue;
            };
            let is_outdated = segments.iter().any(|segment| {
                let info = cx.state.segment_info.get(*segment);
                info.is_some_and(|it| it.outdated_read_variables.contains(number))
            });
            if !is_outdated {
                continue;
            }
            if assignment.is_left_identifier && assignment.left.start == reference.ident().start() {
                cx.report(assignment.span, NON_ATOMIC_UPDATE)
                    .data("value", variable.name());
            } else if !self.allow_properties {
                cx.report(assignment.span, NON_ATOMIC_OBJECT_UPDATE)
                    .data("value", cx.slice(assignment.left))
                    .data("object", variable.name());
            }
        }
    }
}

impl Rule for RequireAtomicUpdates {
    const META: Meta = Meta::eslint("require-atomic-updates", Kind::Problem).reports_on_exit();
    const ON: On = On::new().funcs();
    type State<'a> = State<'a>;

    fn new(options: &Options) -> Self {
        RequireAtomicUpdates {
            allow_properties: options.object(0).bool_or("allowProperties", false),
        }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<State<'a>> {
        // Nothing can be outdated without an `await` or a `yield`.
        if !file.has_exprs([ExprTag::Await, ExprTag::Yield]) {
            return None;
        }
        Some(State::default())
    }

    fn func<'a>(&self, func: Func<'a>, cx: &mut Cx<'a, Self>) {
        if (func.is_async() || func.is_generator()) && func.has_body() {
            self.check_function(func, cx);
        }
    }
}
