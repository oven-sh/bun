use bun_lint_oxlint::ast_util::{get_inner_expression, get_member_expr, static_string};
use bun_lint_oxlint::codegen::print_string;
use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::regex::{self, ast::Kind as RegexKind};
use bun_lint::rule::Plugin;

/// Prefers `String#replaceAll()` over `String#replace()` when using a regex with the global flag.
pub struct PreferStringReplaceAll;

const STRING_LITERAL: &Message = &Message::new("", "This pattern can be replaced with `{{replacement}}`.");
const USE_REPLACE_ALL: &Message = &Message::new(
    "",
    "Prefer `String#replaceAll()` over `String#replace()` when using a regex with the global flag.",
);

fn generate_string_literal(value: &[u8]) -> Vec<u8> {
    let mut literal = Vec::with_capacity(value.len() + 2);
    print_string(&mut literal, value, b'\'');
    literal
}

/// `/a/g`, `new RegExp("a", "g")`
fn is_reg_exp_with_global_flag(e: Expr) -> bool {
    let flags = match e.kind() {
        _ if e.is_parenthesized() => return false,
        ExprKind::Regex(literal) => literal.flags(),
        ExprKind::New(new) if get_inner_expression(new.callee()).is_ident("RegExp") => {
            match new.args().get(1).filter(|it| !it.is_parenthesized()).and_then(static_string) {
                Some(flags) if flags.bytes().iter().all(|it| strings::contains_char(b"gimsuydv", *it)) => flags.bytes(),
                _ => return false,
            }
        }
        _ => return false,
    };
    strings::contains_char(flags, b'g')
}

/// The string that the regular expression `e` matches, if it's a literal that matches only one
/// string. The `bool` is false if that isn't the string.
fn get_pattern_replacement(e: Expr) -> Option<(Vec<u8>, bool)> {
    let ExprKind::Regex(literal) = e.kind() else {
        return None;
    };
    let (pattern, flags) = (literal.pattern(), literal.flags());
    if e.is_parenthesized()
        || !strings::contains_char(flags, b'g')
        || strings::index_of_any(flags, b"imsdy").is_some()
    {
        return None;
    }
    let ast = regex::parse_pattern(pattern, regex::Mode::from_flags(flags), regex::Options::default()).ok()?;
    let RegexKind::Pattern { alternatives } = ast.pattern().kind() else {
        return None;
    };
    let RegexKind::Alternative { elements } = alternatives.first().filter(|_| alternatives.len() == 1)?.kind() else {
        return None;
    };
    let mut result = String::with_capacity(pattern.len());
    for term in elements.iter() {
        let RegexKind::Character { value } = term.kind() else {
            return None;
        };
        match char::from_u32(value) {
            Some(c) => result.push(c),
            // For a lone surrogate, oxlint uses the pattern's source text.
            None => return Some((pattern.to_vec(), false)),
        }
    }
    Some((result.into_bytes(), true))
}

impl Rule for PreferStringReplaceAll {
    const META: Meta =
        Meta::oxlint(Plugin::Unicorn, "prefer-string-replace-all", Kind::Suggestion).fixable(Fixable::Code);
    const ON: On = On::new().method_calls(&["replace", "replaceAll"]);
    /// `replace`, `replaceAll`
    type State<'a> = [Name<'a>; 2];

    fn new(_: &Options) -> Self {
        PreferStringReplaceAll
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<Self::State<'a>> {
        const METHODS: [&str; 2] = ["replace", "replaceAll"];
        METHODS.iter().any(|it| file.find_name(it).is_some()).then(|| METHODS.map(|it| file.name_of(it)))
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(call) = e.as_call().filter(|it| it.args().len() == 2) else {
            return;
        };
        let name = get_member_expr(call.callee()).and_then(Expr::member_name);
        let Some(name) = name.filter(|it| cx.state.contains(&it.name())) else {
            return;
        };
        let Some(pattern) = call.args().first() else {
            return;
        };
        match name.bytes() {
            b"replaceAll" => {
                if let Some((replacement, is_exact)) = get_pattern_replacement(pattern) {
                    let literal = generate_string_literal(&replacement);
                    cx.report(pattern.outer_span(), STRING_LITERAL)
                        .data("replacement", replacement)
                        .fix_where_safe(|| is_exact, |fixer| fixer.replace(pattern.outer_span(), literal));
                }
            }
            b"replace" if is_reg_exp_with_global_flag(pattern) => {
                cx.report(name, USE_REPLACE_ALL).fix(|fixer| {
                    let mut fixes = vec![fixer.replace(name, "replaceAll")];
                    if let Some((replacement, true)) = get_pattern_replacement(pattern) {
                        fixes.push(fixer.replace(pattern.outer_span(), generate_string_literal(&replacement)));
                    }
                    fixes
                });
            }
            _ => {}
        }
    }
}
