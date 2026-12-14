use crate::redos::{self, Attack, Complexity, LINEAR, Part, Verdict};
use bstr::ByteSlice;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use bun_lint::utils::eslint_utils::{StaticValue, find_variable_of, get_static_value, get_static_value_if_unmodified};
use bun_lint_oxlint::regex_flags::is_regexp_callee;
use std::ops::Range;

/// Disallow regular expressions that take more than linear time on some input.
pub struct NoRedos {
    allowed: Complexity,
    reports_unknown: bool,
}

const EXPONENTIAL: &Message =
    &Message::new("exponential", "This regular expression can take exponential time on input like `{{input}}`.");
const POLYNOMIAL: &Message =
    &Message::new("polynomial", "This regular expression can take O(n^{{degree}}) time on input like `{{input}}`.");
const UNKNOWN: &Message = &Message::new("unknown", "Could not determine how long this regular expression can take.");

/// A JavaScript expression. It is ASCII, since the characters that matter are often invisible.
fn show_input(input: &[Part]) -> String {
    let mut shown = String::new();
    for part in input {
        let (Part::Once(text) | Part::Repeated(text)) = part;
        shown.push_str(if shown.is_empty() { "\"" } else { " + \"" });
        for &code in text {
            match char::from_u32(code) {
                Some('\'') => shown.push('\''),
                Some(character) => shown.extend(character.escape_default()),
                None => shown.push_str(&format!("\\u{{{code:x}}}")),
            }
        }
        shown.push_str(if matches!(part, Part::Repeated(_)) { "\".repeat(n)" } else { "\"" });
    }
    shown
}

/// The start of a loop, on one line.
fn show_loop(pattern: &[u8], place: Range<u32>) -> Option<String> {
    const MAX_LENGTH: usize = 30;
    let text = pattern.get(place.start as usize..place.end as usize)?;
    let mut shown: String = text.chars().take(MAX_LENGTH).take_while(|it| !it.is_control()).collect();
    if shown.len() < text.len() {
        shown.push('…');
    }
    Some(shown)
}

fn hint(pattern: &[u8], attack: &Attack) -> Option<String> {
    let [first, second] = attack.loops.clone().map(|it| show_loop(pattern, it?));
    let second = second?;
    Some(match first {
        None => format!("{second} reads the same text again from each start position."),
        Some(first) if attack.loops[0] != attack.loops[1] => format!("{first} and {second} can match the same text."),
        Some(_) if attack.complexity == Complexity::Exponential => {
            format!("{second} can match the same text in more than one way.")
        }
        Some(_) => format!("{second} reads the same text again and again."),
    })
}

/// `/a+b/.source` is a part of another pattern, and never runs.
fn is_only_source(e: Expr) -> bool {
    matches!(e.parent(), Node::Expr(parent) if ast_utils::is_specific_member_access(parent, None, Some("source")))
}

/// Whether `RegExp` is shadowed, or a variable in the arguments is modified. That can take the references of the whole
/// file, which cost more than most analyses, so it is asked last.
fn is_something_else(e: Expr) -> bool {
    let (ExprKind::Call(call) | ExprKind::New(call)) = e.kind() else { return false };
    let callee = call.callee();
    let is_undeclared = callee.is_ident("RegExp") && !callee.is_parenthesized() && find_variable_of(callee).is_none();
    !(is_undeclared || is_regexp_callee(callee))
        || call.args().iter().take(2).any(|it| get_static_value(it, Some(e.file().scope())).is_none())
}

impl NoRedos {
    fn is_reported(&self, verdict: &Verdict) -> bool {
        match verdict {
            Verdict::Safe => false,
            Verdict::Vulnerable(_) => true,
            Verdict::Unknown => self.reports_unknown,
        }
    }

    fn check<'a>(&self, e: Expr<'a>, pattern: &[u8], flags: &[u8], cx: &Cx<'a, Self>) {
        let verdict = redos::check(pattern, flags, self.allowed);
        if !self.is_reported(&verdict) || is_only_source(e) || is_something_else(e) {
            return;
        }
        let Verdict::Vulnerable(attack) = &*verdict else {
            cx.report(e, UNKNOWN);
            return;
        };
        let report = match attack.complexity {
            Complexity::Exponential => cx.report(e, EXPONENTIAL),
            Complexity::Polynomial(degree) => cx.report(e, POLYNOMIAL).data("degree", degree),
        };
        report.data("input", show_input(&attack.input)).hint_with(|| hint(pattern, attack));
    }

    fn check_call<'a>(&self, e: Expr<'a>, call: Call<'a>, cx: &Cx<'a, Self>) -> Option<()> {
        let pattern = get_static_value_if_unmodified(call.args().first()?)?;
        let flags = call.args().get(1).map_or(Some(StaticValue::Undefined), get_static_value_if_unmodified)?;
        match (pattern.as_regex(), &flags) {
            // A copy is only reported for what its new flags cause.
            (Some((pattern, old_flags)), _) => {
                let flags = flags.as_str()?;
                if !self.is_reported(&redos::check(pattern, old_flags, self.allowed)) {
                    self.check(e, pattern, flags, cx);
                }
            }
            (None, StaticValue::Undefined) => self.check(e, pattern.as_str()?, b"", cx),
            (None, _) => self.check(e, pattern.as_str()?, flags.as_str()?, cx),
        }
        Some(())
    }
}

impl Rule for NoRedos {
    const META: Meta = Meta::plugin(Plugin::Bun, "no-redos", Kind::Problem).hints();
    const ON: On = On::new().exprs(&[ExprTag::Regex, ExprTag::New]).calls_named(&["RegExp"]);
    no_state!();

    fn new(options: &Options) -> Self {
        let options = options.object(0);
        NoRedos {
            allowed: match options.str("maxComplexity") {
                Some("quadratic") => Complexity::Polynomial(2),
                Some("polynomial") => Complexity::Polynomial(u32::MAX),
                _ => LINEAR,
            },
            reports_unknown: options.bool_or("reportUnknown", false),
        }
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        if file.mentions("RegExp") { Self::ON } else { On::new().exprs(&[ExprTag::Regex]) }
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        match e.kind() {
            ExprKind::Regex(literal) => self.check(e, literal.pattern(), literal.flags(), cx),
            ExprKind::Call(call) | ExprKind::New(call)
                if call.callee().is_ident("RegExp") || is_regexp_callee(call.callee()) =>
            {
                self.check_call(e, call, cx);
            }
            _ => {}
        }
    }
}
