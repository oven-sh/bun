use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use eslint_utils::{find_variable_of, get_string_if_constant};
use smallvec::SmallVec;
use std::borrow::Cow;

/// Prevent usage of `location.assign` or `location.href` assignment to navigate to internal Next.js pages.
pub struct NoLocationAssignRelativeDestination;

const NO_LOCATION_ASSIGN: &Message = &Message::new(
    "noLocationAssign",
    "Do not use `{{expression}}` to navigate to internal Next.js pages. Use `redirect()` in the render phase, or `useRouter().push()` in Client Components' event handlers instead. See: https://nextjs.org/docs/messages/no-location-assign-relative-destination",
);

const GLOBAL_PREFIXES: [&str; 4] = ["window", "globalThis", "document", "self"];

/// `isMemberExprWithNamedProperty`: the object of `e`, if `e` is a `MemberExpression` with the property `name`.
fn object_of_member_named<'a>(e: Expr<'a>, name: &str) -> Option<Expr<'a>> {
    let is_named = match e.member_name() {
        Some(property) => property.name().is(name),
        None => e.index()?.as_string()?.is(name),
    };
    // A whole optional chain in parentheses is a `ChainExpression`.
    (is_named && !e.is_chain_root()).then(|| e.object()).flatten()
}

/// `isRelativeUrl`: `!/^(?:[a-z][\d+.a-z-]*:|\/\/)/i.test(value)`
fn is_relative_url(value: &[u8]) -> bool {
    let after_scheme = || value.iter().find(|it| !it.is_ascii_alphanumeric() && !matches!(it, b'+' | b'.' | b'-'));
    let has_scheme = value.first().is_some_and(u8::is_ascii_alphabetic) && after_scheme() == Some(&b':');
    !has_scheme && !value.starts_with(b"//")
}

/// `getLocationRootIdentifier`
fn get_location_root_identifier(node: Expr<'_>) -> Option<Expr<'_>> {
    if node.is_ident("location") {
        return Some(node);
    }
    let object = object_of_member_named(node, "location")?;
    object.as_ident().is_some_and(|it| it.is_any(&GLOBAL_PREFIXES)).then_some(object)
}

/// `isGlobalReference`: the identifier resolves to a global variable that is defined and that the file doesn't declare.
fn is_global_reference(node: Expr<'_>) -> bool {
    node.reference().is_some_and(|it| it.global().is_some())
}

/// The `Identifier` case of `getStaticStringPrefix`: what the variable was last given by a reference before `node`.
fn last_write_expr(node: Expr<'_>) -> Option<Expr<'_>> {
    let variable = find_variable_of(node)?;
    let def = variable.declarations().next_back()?;
    let Some(Node::VarDecl(declarator)) = def.node().filter(|_| def.kind() == Some(DeclarationKind::Variable)) else {
        return None;
    };
    let (init, read_pos) = (declarator.init(), node.span().start);
    let mut last_write_expr = init;
    for reference in variable.references() {
        if reference.span().start >= read_pos {
            break;
        }
        if reference.is_write()
            && let Some(write_expr) = reference.write_expr()
            && Some(write_expr) != init
        {
            last_write_expr = Some(write_expr);
        }
    }
    last_write_expr
}

/// `getStaticStringPrefix`
fn get_static_string_prefix<'a>(mut node: Expr<'a>) -> Option<Cow<'a, [u8]>> {
    let scope = Some(node.file().scope());
    let mut identifiers: SmallVec<[Expr<'a>; 4]> = SmallVec::new();
    loop {
        if let Some(constant_value) = get_string_if_constant(node, scope) {
            return Some(constant_value);
        }
        node = match node.kind() {
            ExprKind::Template(template) => {
                let first = template.cooked(0).map_or_else(|| template.raw(0), |cooked| cooked.bytes());
                return Some(Cow::Borrowed(first));
            }
            ExprKind::Binary { op: BinOp::Add, left, .. } => left,
            ExprKind::Ident(_) => {
                // Upstream never returns if a variable's value leads back to it: `url = url + "/a"`.
                if identifiers.contains(&node) {
                    return None;
                }
                identifiers.push(node);
                last_write_expr(node)?
            }
            _ => return None,
        };
    }
}

impl Rule for NoLocationAssignRelativeDestination {
    const META: Meta = Meta::plugin(Plugin::Nextjs, "no-location-assign-relative-destination", Kind::Problem);
    const ON: On = On::new().method_calls(&["assign"]).exprs(&[ExprTag::Assign]);
    type State<'a> = ();

    fn new(_: &Options) -> Self {
        NoLocationAssignRelativeDestination
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        (file.mentions("location") && file.mentions_any(&["assign", "href"])).then_some(())
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        // `location.assign(value)` or `location.href = value`, and what stands for `location` there.
        let (member, object, value) = match e.kind() {
            ExprKind::Call(call) => {
                let callee = call.callee();
                let Some(object) = object_of_member_named(callee, "assign") else {
                    return;
                };
                (callee, object, call.args().first().filter(|it| it.tag() != ExprTag::Spread))
            }
            ExprKind::Assign { target, value, .. } => {
                let Some(object) = object_of_member_named(target, "href") else {
                    return;
                };
                // A default in a destructuring pattern is an `AssignmentPattern`.
                (target, object, (!e.is_assignment_target()).then_some(value))
            }
            _ => return,
        };
        let Some(root_identifier) = get_location_root_identifier(object) else {
            return;
        };
        let Some(value) = value.filter(|_| is_global_reference(root_identifier)) else {
            return;
        };
        if get_static_string_prefix(value).is_some_and(|prefix| is_relative_url(&prefix)) {
            let expression = match e.tag() {
                ExprTag::Call => Cow::Owned([member.text(), b"()"].concat()),
                _ => Cow::Borrowed(member.text()),
            };
            cx.report(e, NO_LOCATION_ASSIGN).data("expression", expression);
        }
    }
}
