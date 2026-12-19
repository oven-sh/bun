use bun_core::strings;
use bun_lint_oxlint::codegen::Codegen;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Prefers class field declarations over `this` assignments in constructors for static values.
pub struct PreferClassFields;

const PREFER_CLASS_FIELDS: &Message =
    &Message::new("", "Prefer class field declaration over `this` assignment in constructor for static values.");
const SAME_NAMED_FIELD: &Message =
    &Message::new("", "Encountered same-named class field declaration and `this` assignment in constructor.");
const REPLACE_ASSIGNMENT: &Message = &Message::new("", "Replace `this` assignment with class field declaration");

fn print(before: &[u8], value: Expr, after: &[u8]) -> Vec<u8> {
    let mut codegen = Codegen::default();
    codegen.code.extend_from_slice(before);
    codegen.print_expression(value);
    codegen.code.extend_from_slice(after);
    codegen.code
}

impl Rule for PreferClassFields {
    const META: Meta =
        Meta::oxlint(Plugin::Unicorn, "prefer-class-fields", Kind::Suggestion).fixable(Fixable::Code).has_suggestions();
    const ON: On = On::new().classes();
    no_state!();

    fn new(_: &Options) -> Self {
        PreferClassFields
    }

    fn class<'a>(&self, class: Class<'a>, cx: &mut Cx<'a, Self>) {
        // An overload signature counts as the constructor, so a class with overloads is skipped.
        let Some(constructor) = class.members().iter().find(|it| it.is_constructor()) else {
            return;
        };
        let Some(statements) = constructor.func().and_then(Func::body_statements) else {
            return;
        };
        let first = statements.iter().find(|it| it.tag() != StmtTag::Empty && it.directive().is_none());
        let Some((statement, StmtKind::Expr(assignment))) = first.map(|it| (it, it.kind())) else {
            return;
        };
        let ExprKind::Assign { op: None, target, value } = assignment.kind() else {
            return;
        };
        let ExprKind::Dot { obj, name, .. } = target.kind() else {
            return;
        };
        if obj.tag() != ExprTag::This
            || obj.is_parenthesized()
            || assignment.is_parenthesized()
            || value.is_parenthesized()
            || !matches!(
                value.tag(),
                ExprTag::String
                    | ExprTag::Number
                    | ExprTag::True
                    | ExprTag::False
                    | ExprTag::Null
                    | ExprTag::BigInt
                    | ExprTag::Regex
            )
        {
            return;
        }
        let property_name = strings::without_prefix(name.bytes(), b"#");
        let existing_property = class.members().iter().find(|it| {
            it.kind() == MemberKind::Property
                && !it.flags().intersects(Flags::STATIC | Flags::ABSTRACT | Flags::ACCESSOR)
                && it.key().is_some_and(|key| {
                    !key.is_computed()
                        && key.name().is_some_and(|it| strings::without_prefix(it.bytes(), b"#") == property_name)
                })
        });
        if let Some(old_value) = existing_property.and_then(Member::init) {
            cx.report(assignment, SAME_NAMED_FIELD).suggest(REPLACE_ASSIGNMENT, |fixer| {
                [fixer.remove(statement), fixer.replace(old_value.outer_span(), print(b"", value, b""))]
            });
            return;
        }
        // `existing_property` can be `a` for an assignment to `#a`, or the other way around.
        let is_private = target.is_private_member();
        let is_existing_private = existing_property.and_then(Member::key).map(Key::is_private);
        if is_existing_private.unwrap_or(false) != is_private {
            cx.report(assignment, PREFER_CLASS_FIELDS);
            return;
        }
        // Another field's initializer can read the property before the constructor assigns to it.
        let reads_this = |it: Member<'a>| {
            !it.is_static() && it.init().is_some_and(|init| strings::contains(init.text(), b"this"))
        };
        // In TypeScript, `declare a` and `a!` can't have an initializer. A parameter property is assigned after the fields,
        // and an accessor's setter isn't called for a field.
        let is_safe = || {
            let is_same_name = |it: &Member<'a>| {
                it.key().is_some_and(|key| {
                    !key.is_computed() && key.name() == Some(name.name())
                })
            };
            let mut members = class.members().iter().filter(|it| !it.is_static() && is_same_name(it));
            let mut params = constructor.func().into_iter().flat_map(|it| it.params().iter());
            members.all(|it| match it.kind() {
                MemberKind::Property => !it.flags().intersects(Flags::ACCESSOR | Flags::AMBIENT | Flags::DEFINITE),
                MemberKind::Getter | MemberKind::Setter => false,
                _ => true,
            }) && !class.members().iter().any(reads_this) && !params.any(|it| it.is_parameter_property() && it.pat().as_ident() == Some(name.name()))
        };
        cx.report(assignment, PREFER_CLASS_FIELDS).fix_where_safe(is_safe, |fixer| {
            let declaration = match existing_property {
                Some(property) => {
                    let end_of_key = property.key().map(|it| it.span(fixer.file()));
                    let declared = property.ty().map(|it| it.outer_span()).or(end_of_key)?;
                    fixer.insert_after(declared, print(b" = ", value, b""))
                }
                None => fixer.insert_before(constructor, print(&[property_name, b" = "].concat(), value, b";\n")),
            };
            Some([fixer.remove(statement), declaration])
        });
    }
}
