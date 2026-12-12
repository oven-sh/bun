use bun_lint::prelude::*;
use bun_lint_eslint::rules::class_methods_use_this::{
    Checker, IgnoreClassesWithImplements, MISSING_THIS, State,
};

/// Enforce that class methods utilize `this`.
pub struct ClassMethodsUseThis {
    checker: Checker,
}

impl Rule for ClassMethodsUseThis {
    const META: Meta = Meta::typescript("class-methods-use-this", Kind::Suggestion)
        .extends_base_rule("class-methods-use-this")
        .reports_on_exit();
    const ON: On = On::new().classes().finish();
    type State<'a> = State<'a>;

    fn new(options: &Options) -> Self {
        let options = options.object(0);
        let key = "ignoreClassesThatImplementAnInterface";
        // oxlint runs this rule as `class-methods-use-this`, so it uses ESLint's name for the option.
        let eslint_option = options.str("ignoreClassesWithImplements");
        let ignore_classes_with_implements =
            match (options.bool(key), options.str(key).or(eslint_option)) {
                (Some(true), _) | (_, Some("all")) => IgnoreClassesWithImplements::All,
                (_, Some("public-fields")) => IgnoreClassesWithImplements::PublicFields,
                _ => IgnoreClassesWithImplements::None,
            };
        ClassMethodsUseThis {
            // With ESLint's option a private name doesn't count as public, as in ESLint.
            checker: Checker::new(
                options,
                ignore_classes_with_implements,
                eslint_option.is_none(),
            ),
        }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<State<'a>> {
        file.has_classes().then(State::default)
    }

    fn class<'a>(&self, class: Class<'a>, cx: &mut Cx<'a, Self>) {
        self.checker.check_class(class, &mut cx.state);
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        self.checker.mark_this_used(cx.file(), &mut cx.state);
        for func in cx.state.methods_without_this() {
            // oxlint points at the key.
            let key = match func.owner() {
                _ if !cx.language().is_oxlint() => None,
                Node::Member(member) => member.key(),
                Node::Expr(value) => match value.parent() {
                    Node::Member(member) => member.key(),
                    _ => None,
                },
                _ => None,
            };
            let head = || ts_utils::get_function_head_loc(func);
            let report_span =
                key.map_or_else(head, |it| utils::oxlint::property_key_span(it, cx.file()));
            let name = match (
                cx.language().tool(),
                key.and_then(utils::oxlint::property_key_name),
            ) {
                (Tool::Eslint, _) => eslint_utils::get_function_name_with_kind(func, false),
                (Tool::Oxlint, Some(name)) => [&b" `"[..], name, b"`"].concat(),
                (Tool::Oxlint, None) => Vec::new(),
            };
            cx.report(report_span, MISSING_THIS)
                .called_with(func.owner())
                .data("name", name);
        }
    }
}
