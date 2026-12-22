use crate::react::is_jsx;
use crate::util_pragma::get_from_context;
use crate::util_variable::get_variable_from_context;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Disallow missing React when using JSX.
pub struct ReactInJsxScope;

const NOT_IN_SCOPE: &Message = &Message::new("notInScope", "'{{name}}' must be in scope when using JSX");
const REACT_IN_JSX_SCOPE: &Message = &Message::new("", "`React` must be in scope when using JSX.");

/// The name that has to be in scope.
pub struct Pragma<'a> {
    name: Name<'a>,
    /// True if the file mentions the name.
    is_mentioned: bool,
}

impl<'a> Pragma<'a> {
    /// Globals declared by the configuration don't count.
    fn is_declared_in(&self, scope: Scope<'a>) -> bool {
        scope.resolve_name(self.name).is_some_and(|it| it.declarations().next().is_some())
    }

    fn is_in_scope_of(&self, node: Node<'a>, tool: Tool) -> bool {
        if !self.is_mentioned {
            return false;
        }
        // oxlint resolves the name from the node's scope.
        if tool == Tool::Oxlint {
            self.is_declared_in(node.scope())
        } else {
            get_variable_from_context(node, self.name).is_some()
        }
    }
}

impl Rule for ReactInJsxScope {
    const META: Meta = Meta::plugin(Plugin::React, "react-in-jsx-scope", Kind::None).recommended();
    const ON: On = On::new().exprs(&[ExprTag::Jsx]);
    type State<'a> = Pragma<'a>;

    fn new(_: &Options) -> Self {
        ReactInJsxScope
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<Pragma<'a>> {
        let is_oxlint = file.language().is_oxlint();
        if (is_oxlint && !is_jsx(file)) || !file.has_exprs([ExprTag::Jsx]) {
            return None;
        }
        // oxlint has no pragma setting.
        let name = if is_oxlint { "React" } else { std::str::from_utf8(get_from_context(file)).ok()? };
        // Every non-arrow function has an `arguments` variable.
        let pragma = Pragma { name: file.name_of(name), is_mentioned: file.mentions(name) || name == "arguments" };
        // For ESLint, globals defined by the configuration are variables in the global scope.
        if (!is_oxlint && file.global_named(pragma.name).is_some())
            || (pragma.is_mentioned && pragma.is_declared_in(file.top_level_scope()))
        {
            return None;
        }
        Some(pragma)
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let ExprKind::Jsx(jsx) = e.kind() else {
            return;
        };
        let (tool, name) = (cx.language().tool(), cx.state.name);
        if cx.state.is_in_scope_of(Node::Expr(e), tool) {
            return;
        }
        // oxlint reports at the element's name.
        if tool == Tool::Oxlint {
            cx.report(jsx.tag().map_or_else(|| jsx.opening_span(), Expr::span), REACT_IN_JSX_SCOPE);
        } else {
            cx.report(jsx.opening_span(), NOT_IN_SCOPE).data("name", name);
        }
    }
}
