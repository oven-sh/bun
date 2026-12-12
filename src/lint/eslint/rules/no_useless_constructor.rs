use bun_lint::prelude::*;
use bun_lint::tokens::next_token;

/// Disallow unnecessary constructors.
pub struct NoUselessConstructor;

const NO_USELESS_CONSTRUCTOR: &Message = &Message::new("noUselessConstructor", "Useless constructor.");
/// oxlint's messages.
const EMPTY_CONSTRUCTOR: &Message = &Message::new("noUselessConstructor", "Empty constructors are unnecessary");
const REDUNDANT_SUPER_CALL: &Message = &Message::new("noUselessConstructor", "Redundant super call in constructor");
const REMOVE_CONSTRUCTOR: &Message = &Message::new("removeConstructor", "Remove the constructor.");

/// Returns the arguments, if `body` is a single `super` call after its first `directives` statements.
fn single_super_call<'a>(body: List<'a, Stmt<'a>>, directives: usize) -> Option<List<'a, Expr<'a>>> {
    if body.len() != directives + 1 {
        return None;
    }
    let e = body.last()?.as_expr()?;
    if e.file().language().is_oxlint() && e.is_parenthesized() {
        return None;
    }
    let call = e.as_call()?;
    (call.callee().tag() == ExprTag::Super).then(|| call.args())
}

/// True if binding `param` has no side effects. A default value and destructuring can have some.
fn is_simple(param: Param) -> bool {
    param.default().is_none() && (param.is_rest() || param.pat().tag() == PatTag::Ident)
}

/// `super(...arguments)` passes all arguments through.
fn is_spread_arguments<'a>(args: List<'a, Expr<'a>>) -> bool {
    args.len() == 1
        && matches!(args.first().map(Expr::kind), Some(ExprKind::Spread(e)) if e.is_ident("arguments"))
}

fn is_valid_pair<'a>(param: Param<'a>, arg: Expr<'a>) -> bool {
    let arg = match arg.kind() {
        ExprKind::Spread(spread) if param.is_rest() => spread,
        _ if param.is_rest() => return false,
        _ => arg,
    };
    if arg.is_parenthesized() && arg.file().language().is_oxlint() {
        return false;
    }
    arg.as_ident().is_some_and(|name| param.pat().as_ident() == Some(name))
}

fn is_passing_through<'a>(params: List<'a, Param<'a>>, args: List<'a, Expr<'a>>) -> bool {
    params.len() == args.len() && params.iter().zip(args).all(|(param, arg)| is_valid_pair(param, arg))
}

/// `has_this` is true if a `this` parameter comes before `params`. No argument can match it.
fn is_redundant_super_call<'a>(
    body: List<'a, Stmt<'a>>,
    directives: usize,
    params: List<'a, Param<'a>>,
    has_this: bool,
) -> bool {
    single_super_call(body, directives).is_some_and(|args| {
        params.iter().all(is_simple)
            && (is_spread_arguments(args) || (!has_this && is_passing_through(params, args)))
    })
}

/// The whole rule, for a class member. typescript-eslint's rule of the same name behaves the same.
#[inline]
pub fn check<'a, R: Rule>(member: Member<'a>, cx: &Cx<'a, R>) {
    if member.is_constructor() {
        check_constructor(member, cx);
    }
}

#[inline(never)]
fn check_constructor<'a, R: Rule>(member: Member<'a>, cx: &Cx<'a, R>) {
    let (Some(func), Node::Class(class)) = (member.func(), member.parent()) else {
        return;
    };
    let Some(body) = func.body_statements() else {
        return;
    };
    // For oxlint a directive isn't a statement.
    let directives = match cx.language().is_oxlint() {
        true => body.iter().take_while(|it| it.directive().is_some()).count(),
        false => 0,
    };
    let (params, has_super_class) = (func.params(), class.extends().is_some());
    let is_useless = match has_super_class {
        true => is_redundant_super_call(body, directives, params, func.this_param().is_some()),
        false => body.len() == directives,
    };
    let has_useful_accessibility = member.flags().intersects(Flags::PROTECTED | Flags::PRIVATE)
        || (has_super_class && member.flags().contains(Flags::PUBLIC));
    if !is_useless
        || has_useful_accessibility
        || params.iter().any(|it| it.is_parameter_property() || it.decorators().next().is_some())
    {
        return;
    }

    // The token before the first `(`, which can be in the type parameters.
    let name_end = match member.constructor_keyword().filter(|_| func.type_params().is_empty()) {
        Some(name) => name.span().end,
        None => {
            let file = cx.file();
            let paren = file.tokens_in(member).find(|token| token.is_punctuator("("));
            let Some(before) = paren.and_then(|paren| file.token_before(paren)) else {
                return;
            };
            before.end()
        }
    };
    // oxlint points at the whole of an empty constructor, and at the name of one that only calls `super`.
    let location = match (cx.language().tool(), member.constructor_keyword()) {
        (Tool::Oxlint, Some(name)) if has_super_class => name.span(),
        (Tool::Oxlint, _) => member.span(),
        // Before ESLint 10 it's the whole constructor.
        (Tool::Eslint, _) if cx.language().eslint_major < 10 => member.span(),
        (Tool::Eslint, _) => Span::new(member.span().start, name_end),
    };
    let message = match (cx.language().tool(), has_super_class) {
        (Tool::Eslint, _) => NO_USELESS_CONSTRUCTOR,
        (Tool::Oxlint, false) => EMPTY_CONSTRUCTOR,
        (Tool::Oxlint, true) => REDUNDANT_SUPER_CALL,
    };
    cx.report(location, message)
        .labels_with(|labels| {
            if has_super_class && let Some(StmtKind::Expr(super_call)) = body.last().map(Stmt::kind) {
                labels.first("This constructor is unnecessary,");
                labels.push(super_call, "because it only passes arguments through to the superclass");
            }
        })
        .suggest(REMOVE_CONSTRUCTOR, |fixer| {
            let file = fixer.file();
            let can_continue = match file.slice(next_token(file.text(), member.span().end)) {
                b"[" | b"*" | b"in" | b"instanceof" => true,
                // It can be an HTML-like comment.
                [b'<' | b'-', ..] => {
                    file.token_after(member).is_some_and(|it| ast_utils::can_continue_expression_in_class_body(&it))
                }
                _ => false,
            };
            let adds_semicolon = can_continue && ast_utils::needs_preceding_semicolon(member);
            fixer.replace(member, if adds_semicolon { ";" } else { "" })
        });
}

impl Rule for NoUselessConstructor {
    const META: Meta = Meta::eslint("no-useless-constructor", Kind::Suggestion).has_suggestions();
    const ON: On = On::new().members();
    no_state!();

    fn new(_: &Options) -> Self {
        NoUselessConstructor
    }

    fn member<'a>(&self, member: Member<'a>, cx: &mut Cx<'a, Self>) {
        check(member, cx);
    }
}
