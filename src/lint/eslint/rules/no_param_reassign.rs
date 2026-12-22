use bun_lint::prelude::*;
use bun_lint::regex::SyntaxError;
use bun_lint::utils::ancestor_memo::AncestorMemo;
use bun_lint::utils::estree_compat::is_assignment_target;

/// Disallow reassigning function parameters.
pub struct NoParamReassign {
    props: bool,
    ignored_property_assignments_for: Vec<Box<[u8]>>,
    ignored_property_assignments_for_regex: Vec<Result<Regex, SyntaxError>>,
}

const ASSIGNMENT_TO_FUNCTION_PARAM: &Message = &Message::new(
    "assignmentToFunctionParam",
    "Assignment to function parameter '{{name}}'.",
);
const ASSIGNMENT_TO_FUNCTION_PARAM_PROP: &Message = &Message::new(
    "assignmentToFunctionParamProp",
    "Assignment to property of function parameter '{{name}}'.",
);

/// True if ESLint's node for `func` doesn't end the search: a `TSFunctionType`, `TSConstructorType`,
/// `TSMethodSignature` or `TSIndexSignature`.
fn is_part_of_a_type(func: Func) -> bool {
    match func.kind() {
        FnKind::FunctionType | FnKind::ConstructorType | FnKind::IndexSignature => true,
        FnKind::Method | FnKind::Getter | FnKind::Setter => {
            matches!(func.owner(), owner @ Node::Member(_) if !matches!(owner.parent(), Node::Class(_)))
        }
        _ => false,
    }
}

/// True if `identifier` is read in order to modify a property of its value. A name in a type counts too:
/// `(a as typeof b).c = 1`.
fn is_modifying_prop<'a>(identifier: Node<'a>, known: &mut AncestorMemo<'a, bool>) -> bool {
    let found = known.find(identifier, |node, parent| match parent {
        Node::Expr(parent) => match parent.kind() {
            // A default value in a destructuring target is part of the enclosing assignment's left side.
            ExprKind::Assign { target, .. } => Some(Node::Expr(target) == node || is_assignment_target(parent)),
            ExprKind::Unary {
                op: UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec | UnOp::Delete,
                ..
            } => Some(true),
            ExprKind::Call(call) if Node::Expr(call.callee()) != node => Some(false),
            ExprKind::Index { index, .. } if Node::Expr(index) == node => Some(false),
            ExprKind::Cond { test, .. } if Node::Expr(test) == node => Some(false),
            _ => None,
        },
        Node::Prop(prop) => {
            matches!(prop.key().map(Key::kind), Some(KeyKind::Computed(key)) if Node::Expr(key) == node)
                .then_some(false)
        }
        Node::Stmt(statement) => Some(match statement.kind() {
            StmtKind::ForIn { left, .. } | StmtKind::ForOf { left, .. } => {
                matches!(left.kind(), StmtKind::Expr(target) if Node::Expr(target) == node)
            }
            _ => false,
        }),
        Node::Func(func) if is_part_of_a_type(func) => None,
        Node::Param(_) if matches!(node, Node::Type(_)) => None,
        // Other type parameters are inside a `TSTypeParameterDeclaration`, which ends the search.
        Node::TypeParam(_) if matches!(parent.parent(), Node::Type(_)) => None,
        Node::Type(_) | Node::TupleElem(_) | Node::Class(_) | Node::Member(_) => None,
        _ => Some(false),
    });
    found == Some(true)
}

impl NoParamReassign {
    fn is_ignored_property_assignment(&self, name: &[u8]) -> bool {
        self.ignored_property_assignments_for.iter().any(|ignored| **ignored == *name)
            || self.ignored_property_assignments_for_regex.iter().flatten().any(|ignored| ignored.test(name))
    }

    fn check_variable<'a>(&self, pat: Pat<'a>, cx: &mut Cx<'a, Self>) {
        let Some(symbol) = pat.symbol() else {
            return;
        };
        if !self.props && !symbol.has_modifying_references() {
            return;
        }
        // ESLint defines the parameters before everything else in the function's scope. Check `function f(a, a) {}`
        // only once.
        let is_parameter = |it: &Declaration<'a>| matches!(it, Declaration::Param(_));
        if !matches!(symbol.declarations().find(is_parameter), Some(Declaration::Param(first)) if first == pat) {
            return;
        }
        // ESLint visits the variable once for each function that declares it:
        // `function f(a) { function a() {} }`.
        let redeclarations = symbol.declarations().filter(|it| matches!(it, Declaration::Fn(func) if func.has_body()));
        for _ in 0..=redeclarations.count() {
            self.check_references(symbol, cx);
        }
    }

    fn check_references<'a>(&self, symbol: Symbol<'a>, cx: &mut Cx<'a, Self>) {
        // A destructuring assignment with a default value writes to the same identifier twice.
        let mut previous = None;
        for reference in symbol.references() {
            let start = reference.ident().start();
            let is_repeated = previous.replace(start) == Some(start);
            if reference.is_init() || is_repeated {
                continue;
            }
            if reference.is_write() {
                cx.report(reference, ASSIGNMENT_TO_FUNCTION_PARAM).data("name", reference.name());
            } else if self.props
                && matches!(reference.node(), node @ (Node::Expr(_) | Node::Type(_)) if is_modifying_prop(node, &mut cx.state))
                && !self.is_ignored_property_assignment(reference.name().bytes())
            {
                // No pattern has matched, so ESLint has compiled them all.
                if let Some(Err(error)) = self.ignored_property_assignments_for_regex.iter().find(|it| it.is_err()) {
                    cx.throw_for_pattern(reference, error);
                }
                cx.report(reference, ASSIGNMENT_TO_FUNCTION_PARAM_PROP).data("name", reference.name());
            }
        }
    }
}

impl Rule for NoParamReassign {
    const META: Meta = Meta::eslint("no-param-reassign", Kind::Suggestion).reports_on_exit();
    const ON: On = On::new().params();
    /// Memo for `is_modifying_prop`.
    type State<'a> = AncestorMemo<'a, bool>;

    fn new(options: &Options) -> Self {
        let object = options.object(0);
        NoParamReassign {
            props: object.bool_or("props", false),
            ignored_property_assignments_for: object
                .strings("ignorePropertyModificationsFor")
                .into_iter()
                .map(|name| name.as_bytes().into())
                .collect(),
            ignored_property_assignments_for_regex: object
                .strings("ignorePropertyModificationsForRegex")
                .into_iter()
                .map(|pattern| Regex::from_option(pattern.as_bytes(), "u"))
                .collect(),
        }
    }

    fn start<'a>(&self, _: &'a File<'a>) -> Option<Self::State<'a>> {
        Some(AncestorMemo::default())
    }

    fn param<'a>(&self, param: Param<'a>, cx: &mut Cx<'a, Self>) {
        // oxlint skips rest parameters.
        if param.func().is_some_and(Func::has_body) && !(param.is_rest() && cx.language().is_oxlint()) {
            match param.pat() {
                name if name.tag() == PatTag::Ident => self.check_variable(name, cx),
                pattern => pattern.for_each_binding(&mut |pat| self.check_variable(pat, cx)),
            }
        }
    }
}
