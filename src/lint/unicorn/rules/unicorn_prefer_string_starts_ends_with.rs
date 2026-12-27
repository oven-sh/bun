use bun_lint_oxlint::ast_util::get_member_expr;
use bun_lint_oxlint::codegen::print_string;
use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::regex::{
    self,
    ast::{Assertion, Kind as RegexKind},
};
use bun_lint::rule::Plugin;
use bun_lint::utils::visible::is_visibly_string;

/// Prefer `String#startsWith()` and `String#endsWith()` over `RegExp#test()`.
pub struct PreferStringStartsEndsWith;

const STARTS_WITH: &Message = &Message::new("", "Prefer String#startsWith over a regex with a caret.");
const ENDS_WITH: &Message = &Message::new("", "Prefer String#endsWith over a regex with a dollar sign.");

impl Rule for PreferStringStartsEndsWith {
    const META: Meta = Meta::oxlint(Plugin::Unicorn, "prefer-string-starts-ends-with", Kind::Problem)
        .fixable(Fixable::Code)
        .with_types("prefer-string-starts-ends-with");
    const ON: On = On::new().method_calls(&["test"]);
    no_state!();

    fn new(_: &Options) -> Self {
        PreferStringStartsEndsWith
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        if file.mentions("test") && file.has_exprs([ExprTag::Regex]) { Self::ON } else { On::new() }
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(call) = e.as_call().filter(|it| !it.is_optional()) else {
            return;
        };
        let Some(member) = get_member_expr(call.callee()) else {
            return;
        };
        let ExprKind::Dot { obj, name, .. } = member.kind() else {
            return;
        };
        let ExprKind::Regex(literal) = obj.kind() else {
            return;
        };
        if !name.name().is("test") {
            return;
        }
        let Some((anchor, characters)) = check_regex(literal.pattern(), literal.flags()) else {
            return;
        };
        let (message, method): (_, &[u8]) = match anchor {
            Anchor::Start => (STARTS_WITH, b".startsWith("),
            Anchor::End => (ENDS_WITH, b".endsWith("),
        };
        // `test` converts `undefined`, a number or a `URL` to a string, but those values have no `startsWith` method. A
        // call whose result is unused is only there for its side effect on `RegExp.$_`.
        let is_unused = || matches!(e.parent(), Node::Stmt(it) if it.tag() == StmtTag::Expr);
        let is_safe = || can_replace(call).is_some_and(is_visibly_string) && !is_unused();
        cx.report(member, message).unless_claimed(e).fix_where_safe(is_safe, |fixer| {
            let target = can_replace(call)?;
            let argument: String = characters.iter().map(|it| char::from_u32(*it)).collect::<Option<_>>()?;
            let mut content = [target.text(), method].concat();
            print_string(&mut content, argument.as_bytes(), b'\'');
            content.push(b')');
            Some(fixer.replace(e, content)).filter(|it| fixer.keeps_comments(it))
        });
    }
}

/// The call's argument, if a method can be called on it without adding parentheses.
fn can_replace(call: Call<'_>) -> Option<Expr<'_>> {
    let argument = call.args().first().filter(|_| call.args().len() == 1)?;
    let can = match argument.tag() {
        ExprTag::String | ExprTag::Template | ExprTag::Ident => true,
        ExprTag::Dot | ExprTag::Index | ExprTag::Call => !argument.is_chain_root() && !argument.is_private_member(),
        _ => false,
    };
    can.then_some(argument)
}

enum Anchor {
    /// A `^` followed by characters.
    Start,
    /// Characters followed by a `$`.
    End,
}

/// Returns the anchor and the characters.
fn check_regex(pattern: &[u8], flags: &[u8]) -> Option<(Anchor, Vec<u32>)> {
    if !pattern.starts_with(b"^") && !pattern.ends_with(b"$")
        || strings::contains_char(flags, b'm')
        || strings::contains_char(flags, b'i') && pattern.iter().any(u8::is_ascii_alphabetic)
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
    let mut terms = elements.iter();
    let anchor = if matches!(elements.first()?.kind(), RegexKind::Assertion(Assertion::Start)) {
        terms.next();
        Anchor::Start
    } else if matches!(terms.next_back()?.kind(), RegexKind::Assertion(Assertion::End)) {
        Anchor::End
    } else {
        return None;
    };
    let characters = terms.map(|it| match it.kind() {
        RegexKind::Character { value } => Some(value),
        _ => None,
    });
    Some((anchor, characters.collect::<Option<_>>()?))
}
