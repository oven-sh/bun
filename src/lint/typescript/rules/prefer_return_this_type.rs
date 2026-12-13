use bun_lint::prelude::*;
use bun_lint::types::tsutils::is_union_type;

/// Enforce that `this` is used when only `this` type is returned.
pub struct PreferReturnThisType;

const USE_THIS_TYPE: &Message = &Message::new("useThisType", "Use `this` type instead.");

fn try_get_name_in_type<'a>(name: Name<'a>, type_node: TypeNode<'a>, tool: Tool) -> Option<TypeNode<'a>> {
    // tsgolint doesn't look into a ParenthesizedType.
    if tool == Tool::Oxlint && type_node.is_parenthesized() {
        return None;
    }
    match type_node.kind() {
        TypeKind::Ref { name: type_name, .. } => {
            type_name.as_ident().is_some_and(|it| it.name() == name).then_some(type_node)
        }
        TypeKind::Union(types) => types.iter().find_map(|ty| try_get_name_in_type(name, ty, tool)),
        _ => None,
    }
}

fn is_function_returning_this<'a>(original_func: Func<'a>, original_class: Class<'a>, tool: Tool) -> bool {
    if original_func.this_param().is_some() {
        return false;
    }
    let body = original_func.body();
    if matches!(body, FnBody::None) {
        return false;
    }
    // For a class expression this is the constructor's type, which has no `this` type.
    let class_type = original_class.type_at_location();
    if let FnBody::Expr(body) = body {
        return class_type.this_type() == Some(body.ty());
    }

    let mut has_return_this = false;
    for statement in original_func.returns() {
        let StmtKind::Return(Some(expr)) = statement.kind() else {
            continue;
        };
        if matches!(expr.kind(), ExprKind::This) && !expr.is_parenthesized() {
            has_return_this = true;
            continue;
        }
        // In tsgolint a class expression's type isn't an InterfaceType, so only the `this` keyword counts.
        if tool == Tool::Oxlint && class_type.this_type().is_none() {
            continue;
        }
        let ty = expr.ty();
        if class_type == ty {
            return false;
        }
        if class_type.this_type() == Some(ty) {
            has_return_this = true;
            continue;
        }
        if tool == Tool::Eslint && is_union_type(ty) && ty.types().contains(class_type) {
            return false;
        }
    }
    has_return_this
}

impl Rule for PreferReturnThisType {
    const META: Meta = Meta::typescript("prefer-return-this-type", Kind::Suggestion)
        .fixable(Fixable::Code)
        .presets(Presets::STRICT_TYPE_CHECKED)
        .requires_types();
    const ON: On = On::new().members();
    type State<'a> = ();

    fn new(_: &Options) -> Self {
        PreferReturnThisType
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        file.has_classes().then_some(())
    }

    fn member<'a>(&self, node: Member<'a>, cx: &mut Cx<'a, Self>) {
        let tool = node.file().language().tool();
        // tsgolint only listens to MethodDeclaration and PropertyDeclaration, abstract or not.
        if tool == Tool::Eslint && node.flags().contains(Flags::ABSTRACT) {
            return;
        }
        let original_func = match node.kind() {
            MemberKind::Method => node.func(),
            MemberKind::Getter | MemberKind::Setter | MemberKind::Constructor if tool == Tool::Eslint => node.func(),
            // tsgolint requires the initializer itself to be the function, not a ParenthesizedExpression.
            MemberKind::Property => {
                node.init().filter(|init| tool == Tool::Eslint || !init.is_parenthesized()).and_then(Expr::as_fn)
            }
            _ => None,
        };
        let Some(original_func) = original_func else {
            return;
        };
        let Some(return_type) = original_func.return_type() else {
            return;
        };
        let Node::Class(original_class) = node.parent() else {
            return;
        };
        let Some(class_name) = original_class.name() else {
            return;
        };
        let Some(found) = try_get_name_in_type(class_name.name(), return_type, tool) else {
            return;
        };
        if is_function_returning_this(original_func, original_class, tool) {
            cx.report(found, USE_THIS_TYPE).fix(|fixer| fixer.replace(found, "this"));
        }
    }
}
