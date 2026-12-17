use bun_lint::prelude::*;
use rustc_hash::FxHashMap;

/// Disallow labeled statements.
pub struct NoLabels {
    allow_loop: bool,
    allow_switch: bool,
}

const UNEXPECTED_LABEL: &Message = &Message::new("unexpectedLabel", "Unexpected labeled statement.");
const UNEXPECTED_LABEL_IN_BREAK: &Message =
    &Message::new("unexpectedLabelInBreak", "Unexpected label in break statement.");
const UNEXPECTED_LABEL_IN_CONTINUE: &Message =
    &Message::new("unexpectedLabelInContinue", "Unexpected label in continue statement.");

/// Where to report a labeled statement, `break` or `continue`. oxlint reports at the label.
fn report_span(stmt: Stmt) -> Span {
    match stmt.label().filter(|_| stmt.file().language().is_oxlint()) {
        Some(label) => label.span(),
        None => stmt.span(),
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Phase {
    Exit,
    Enter,
}

impl NoLabels {
    /// True if a label on `body` is allowed.
    fn allows(&self, body: Stmt) -> bool {
        match body.tag() {
            StmtTag::Switch => self.allow_switch,
            _ if body.is_loop() => self.allow_loop,
            _ => false,
        }
    }

    fn check_labeled<'a>(&self, stmt: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        if let Some((_, body)) = stmt.as_labeled()
            && !self.allows(body)
        {
            cx.report(report_span(stmt), UNEXPECTED_LABEL);
        }
    }

    fn check_jump<'a>(&self, stmt: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        let (name, message) = match stmt.kind() {
            StmtKind::Break(Some(name)) => (name, UNEXPECTED_LABEL_IN_BREAK),
            StmtKind::Continue(Some(name)) => (name, UNEXPECTED_LABEL_IN_CONTINUE),
            _ => return,
        };
        let is_allowed = cx.state.get(&name).and_then(|enclosing_labels| enclosing_labels.last());
        if is_allowed != Some(&true) {
            cx.report(report_span(stmt), message);
        }
    }

    /// Called in source order: before and after the contents of a labeled statement, and at a `break` or `continue`.
    fn visit<'a>(&self, node: Node<'a>, phase: Phase, cx: &mut Cx<'a, Self>) {
        let Node::Stmt(stmt) = node else {
            return;
        };
        match stmt.kind() {
            StmtKind::Labeled { label, body } if phase == Phase::Enter => {
                cx.state.entry(label).or_default().push(self.allows(body))
            }
            StmtKind::Labeled { label, .. } => {
                cx.state.get_mut(&label).and_then(Vec::pop);
            }
            _ => self.check_jump(stmt, cx),
        }
    }
}

impl Rule for NoLabels {
    const META: Meta = Meta::eslint("no-labels", Kind::Suggestion);
    const ON: On = On::new()
        .stmts(&[StmtTag::Labeled, StmtTag::Break, StmtTag::Continue])
        .enter(NodeTags::new().stmts(&[StmtTag::Labeled, StmtTag::Break, StmtTag::Continue]))
        .exit(NodeTags::new().stmts(&[StmtTag::Labeled]));
    /// For each name, whether each enclosing label with that name is allowed, innermost last.
    type State<'a> = FxHashMap<Name<'a>, Vec<bool>>;

    fn new(options: &Options) -> Self {
        let object = options.object(0);
        NoLabels {
            allow_loop: object.bool_or("allowLoop", false),
            allow_switch: object.bool_or("allowSwitch", false),
        }
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        let mut on = On::new().stmts(&[StmtTag::Labeled]);
        if !self.allow_loop && !self.allow_switch {
            // No label is allowed, so it doesn't matter which statement has it.
            on = on.stmts(&[StmtTag::Break, StmtTag::Continue]);
        } else if file.has_stmts([StmtTag::Labeled]) && file.has_stmts([StmtTag::Break, StmtTag::Continue]) {
            on = on
                .enter(NodeTags::new().stmts(&[StmtTag::Labeled, StmtTag::Break, StmtTag::Continue]))
                .exit(NodeTags::new().stmts(&[StmtTag::Labeled]));
        }
        on
    }

    fn start<'a>(&self, _: &'a File<'a>) -> Option<Self::State<'a>> {
        Some(FxHashMap::default())
    }

    fn stmt<'a>(&self, stmt: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        match stmt.tag() {
            StmtTag::Labeled => self.check_labeled(stmt, cx),
            _ => self.check_jump(stmt, cx),
        }
    }

    fn enter<'a>(&self, node: Node<'a>, cx: &mut Cx<'a, Self>) {
        self.visit(node, Phase::Enter, cx);
    }

    fn exit<'a>(&self, node: Node<'a>, cx: &mut Cx<'a, Self>) {
        self.visit(node, Phase::Exit, cx);
    }
}
