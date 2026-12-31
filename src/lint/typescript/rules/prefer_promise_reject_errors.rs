use bun_lint::prelude::*;
use bun_lint::types::utils::{
    TypeOrValueSpecifier, is_error_like, is_promise_constructor_like, is_promise_like,
    is_readonly_error_like, is_static_member_access_of_value, is_type_any_type,
    is_type_unknown_type, parse_type_or_value_specifiers, type_matches_some_specifier,
};

/// Require using Error objects as Promise rejection reasons.
pub struct PreferPromiseRejectErrors {
    allow: Vec<TypeOrValueSpecifier>,
    allow_empty_reject: bool,
    allow_throwing_any: bool,
    allow_throwing_unknown: bool,
}

const REJECT_AN_ERROR: &Message =
    &Message::new("rejectAnError", "Expected the Promise rejection reason to be an Error.");

/// True if tsgolint's `checker.getAccessedPropertyName(callee)` is `reject`. For `a.#reject` it's
/// `#reject`.
fn is_access_of_reject(callee: Expr<'_>) -> bool {
    match callee.kind() {
        ExprKind::Dot { name, .. } => name.bytes() == b"reject",
        ExprKind::Index { .. } => matches!(
            callee.file().type_checker().get_accessed_property_name(callee),
            Some(b"reject")
        ),
        _ => false,
    }
}

impl PreferPromiseRejectErrors {
    fn check_reject_call<'a>(&self, call_expression: Expr<'a>, call: Call<'a>, cx: &Cx<'a, Self>) {
        match call.args().first() {
            Some(argument) => {
                let ty = argument.ty();
                if ty.is_unresolved()
                    || type_matches_some_specifier(ty, &self.allow)
                    || self.allow_throwing_any && is_type_any_type(ty)
                    || self.allow_throwing_unknown && is_type_unknown_type(ty)
                    || is_error_like(ty)
                    || is_readonly_error_like(ty)
                {
                    return;
                }
            }
            None if self.allow_empty_reject => return,
            None => {}
        }
        cx.report(call_expression, REJECT_AN_ERROR).claims(call_expression);
    }

    /// `Promise.reject(..)`
    fn check_call<'a>(&self, node: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(call) = node.as_call() else {
            return;
        };
        let callee = call.callee().with_jsdoc_cast();
        let Some(obj) = callee.object() else {
            return;
        };
        let is_reject = match cx.language().tool() {
            Tool::Oxlint => is_access_of_reject(callee),
            Tool::Eslint => is_static_member_access_of_value(callee, &["reject"]),
        };
        if !is_reject {
            return;
        }
        let object_type = obj.ty();
        if is_promise_constructor_like(object_type) || is_promise_like(object_type) {
            self.check_reject_call(node, call, cx);
        }
    }

    /// `new Promise((resolve, reject) => reject(..))`
    fn check_new<'a>(&self, node: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(new) = node.as_new() else {
            return;
        };
        let is_oxlint = cx.language().is_oxlint();
        // tsgolint starts from the call of a parameter. It doesn't check which argument the
        // function is, or whether the parameter has a default or is a rest parameter.
        let arguments = new.args().iter().take(if is_oxlint { usize::MAX } else { 1 });
        for executor in arguments.filter_map(|it| it.with_jsdoc_cast().as_fn()) {
            let Some(reject_param) = executor.params_with_this().nth(1) else {
                continue;
            };
            if reject_param.pat().tag() != PatTag::Ident
                || !is_oxlint && (reject_param.default().is_some() || reject_param.is_rest())
            {
                continue;
            }
            if !is_promise_constructor_like(new.callee().ty()) {
                return;
            }
            let Some(reject_variable) = reject_param.pat().symbol() else {
                continue;
            };
            for reference in reject_variable.references() {
                if let Some(identifier) = reference.expr()
                    && let Node::Expr(parent) = identifier.parent()
                    && let Some(call) = parent.as_call()
                    && call.callee().with_jsdoc_cast() == identifier
                {
                    self.check_reject_call(parent, call, cx);
                }
            }
        }
    }
}

impl Rule for PreferPromiseRejectErrors {
    const META: Meta = Meta::typescript("prefer-promise-reject-errors", Kind::Suggestion)
        .presets(Presets::RECOMMENDED_TYPE_CHECKED)
        .requires_types()
        .extends_base_rule("prefer-promise-reject-errors");
    const ON: On = On::new().exprs(&[ExprTag::Call, ExprTag::New]);
    no_state!();

    fn new(options: &Options) -> Self {
        let options = options.object(0);
        PreferPromiseRejectErrors {
            allow: parse_type_or_value_specifiers(options.array("allow")),
            allow_empty_reject: options.bool_or("allowEmptyReject", false),
            allow_throwing_any: options.bool_or("allowThrowingAny", false),
            allow_throwing_unknown: options.bool_or("allowThrowingUnknown", false),
        }
    }

    fn expr<'a>(&self, node: Expr<'a>, cx: &mut Cx<'a, Self>) {
        match node.tag() {
            ExprTag::Call => self.check_call(node, cx),
            ExprTag::New => self.check_new(node, cx),
            _ => {}
        }
    }
}
