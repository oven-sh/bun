use bun_lint_oxlint::ast_util::{as_method_definition, as_property_definition};
use crate::react::{self, get_outer_member_expression, is_es6_component};
use crate::util_ast::{in_constructor, name_of_key};
use crate::util_component_util::{self, Pragmas, get_parent_es6_component};
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use bun_lint::utils::ancestor_memo::AncestorMemo;
use std::cell::OnceCell;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    Never,
    Always,
}

/// Enforce class component state initialization style
pub struct StateInConstructor {
    mode: Mode,
}

const STATE_INIT_CONSTRUCTOR: &Message =
    &Message::new("stateInitConstructor", "State initialization should be in a constructor");
const STATE_INIT_CLASS_PROP: &Message =
    &Message::new("stateInitClassProp", "State initialization should be in a class property");
const OXLINT_IN_CONSTRUCTOR: &Message = &Message::new("", "State initialization should be in a constructor");
const OXLINT_IN_CLASS_PROPERTY: &Message = &Message::new("", "State initialization should be in a class property");

#[derive(Default)]
pub struct State<'a> {
    /// oxlint's search for an enclosing component class.
    in_es6_component: AncestorMemo<'a, ()>,
    /// For oxlint: true if the innermost enclosing method is a constructor.
    in_constructor: AncestorMemo<'a, bool>,
    pragmas: OnceCell<Pragmas<'a>>,
}

impl Rule for StateInConstructor {
    const META: Meta = Meta::plugin(Plugin::React, "state-in-constructor", Kind::None);
    const ON: On = On::new().exprs(&[ExprTag::Assign]).members();
    type State<'a> = State<'a>;

    fn new(options: &Options) -> Self {
        StateInConstructor { mode: if options.str(0) == Some("never") { Mode::Never } else { Mode::Always } }
    }

    fn narrow<'a>(&self, _: &'a File<'a>) -> On {
        match self.mode {
            Mode::Always => On::new().members(),
            Mode::Never => On::new().exprs(&[ExprTag::Assign]),
        }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<Self::State<'a>> {
        if !file.has_classes() || !file.mentions_any(&["state", "#state"]) {
            return None;
        }
        // Anything oxlint treats as a component extends one of these.
        if file.language().is_oxlint()
            && file.find_name("Component").or_else(|| file.find_name("PureComponent")).is_none()
        {
            return None;
        }
        Some(State::default())
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let tool = cx.language().tool();
        let Some(left) = e.left() else {
            return;
        };
        // oxlint also matches `this.state.a = b`. Upstream also matches `this[state] = a` and `this.#state = a`.
        let is_state = if tool == Tool::Oxlint {
            get_outer_member_expression(left).is_some_and(react::is_state_member_expression)
        } else {
            util_component_util::is_state_member_expression(left)
        };
        if !is_state || e.is_assignment_target() {
            return;
        }
        let node = Node::Expr(e);
        // oxlint checks the innermost method, upstream every enclosing function.
        let is_in_constructor = if tool == Tool::Oxlint {
            let as_method = |node: Node<'a>| as_method_definition(node).map(Member::is_constructor);
            cx.state.in_constructor.find(node, |_, ancestor| as_method(ancestor)) == Some(true)
        } else {
            in_constructor(node)
        };
        if is_in_constructor && has_parent_es6_component(node, &mut cx.state, tool) {
            cx.report(e, if tool == Tool::Oxlint { OXLINT_IN_CLASS_PROPERTY } else { STATE_INIT_CLASS_PROP });
        }
    }

    fn member<'a>(&self, member: Member<'a>, cx: &mut Cx<'a, Self>) {
        let tool = cx.language().tool();
        // oxlint also matches `"state"` and an abstract field. Upstream also matches `[state]`.
        let is_state = if tool == Tool::Oxlint {
            as_property_definition(Node::Member(member)).is_some()
                && member.key().and_then(Key::name).is_some_and(|name| name.is_any(&["state", "#state"]))
        } else {
            ast_utils::is_property_definition(member)
                && member.key().and_then(name_of_key).is_some_and(|name| name == b"state")
        };
        if is_state && !member.is_static() && has_parent_es6_component(Node::Member(member), &mut cx.state, tool) {
            cx.report(member, if tool == Tool::Oxlint { OXLINT_IN_CONSTRUCTOR } else { STATE_INIT_CONSTRUCTOR });
        }
    }
}

/// oxlint accepts any enclosing class, upstream only the innermost one.
fn has_parent_es6_component<'a>(node: Node<'a>, state: &mut State<'a>, tool: Tool) -> bool {
    if tool == Tool::Oxlint {
        return state.in_es6_component.find(node, |_, ancestor| is_es6_component(ancestor).then_some(())).is_some();
    }
    let pragmas = state.pragmas.get_or_init(|| Pragmas::new(node.file()));
    get_parent_es6_component(node, pragmas).is_some()
}
