use bun_lint::prelude::*;
use bun_lint_oxlint::ast_util::is_reference_to_global_variable;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    Always,
    AsNeeded,
}

/// Enforce the use of the radix argument when using `parseInt()`.
pub struct Radix {
    /// `"as-needed"`, which ESLint 10 ignores.
    mode: Mode,
}

const MISSING_PARAMETERS: &Message = &Message::new("missingParameters", "Missing parameters.");
const MISSING_RADIX: &Message = &Message::new("missingRadix", "Missing radix parameter.");
const INVALID_RADIX: &Message = &Message::new(
    "invalidRadix",
    "Invalid radix parameter, must be an integer between 2 and 36.",
);
const REDUNDANT_RADIX: &Message = &Message::new("redundantRadix", "Redundant radix parameter.");
const ADD_RADIX_PARAMETER_10: &Message = &Message::new(
    "addRadixParameter10",
    "Add radix parameter `10` for parsing decimal numbers.",
);

fn is_valid_radix_value(value: f64) -> bool {
    value.fract() == 0.0 && (2.0..=36.0).contains(&value)
}

/// ESLint's `isValidRadix`: false only for `undefined` and for a literal that isn't an integer between 2 and 36.
fn is_valid_radix(radix: Expr) -> bool {
    match radix.kind() {
        ExprKind::Unary { op: op @ (UnOp::Minus | UnOp::Plus), operand } => match operand.kind() {
            ExprKind::Number(value) => is_valid_radix_value(if op == UnOp::Minus { -value } else { value }),
            _ => true,
        },
        ExprKind::Number(value) => is_valid_radix_value(value),
        ExprKind::Ident(name) => !(name.is("undefined") && ast_utils::is_global_reference(radix)),
        _ => !ast_utils::is_literal(radix),
    }
}

/// oxlint's `is_valid_radix`: an integer between 2 and 36, or a name other than `undefined`.
fn oxlint_is_valid_radix(radix: Expr) -> bool {
    match radix.kind() {
        _ if radix.is_parenthesized() => false,
        ExprKind::Number(value) => is_valid_radix_value(value),
        ExprKind::Ident(name) => !name.is("undefined"),
        _ => false,
    }
}

impl Rule for Radix {
    const META: Meta = Meta::eslint("radix", Kind::Suggestion).has_suggestions().reports_at_the_end();
    const ON: On = On::new().calls_named(&["parseInt"]);
    no_state!();

    fn new(options: &Options) -> Self {
        Radix { mode: if options.str(0) == Some("as-needed") { Mode::AsNeeded } else { Mode::Always } }
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        if file.mentions("parseInt") { Self::ON } else { On::new() }
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(call) = e.as_call() else {
            return;
        };
        let (callee, tool) = (call.callee(), cx.language().tool());
        let global = match callee.kind() {
            ExprKind::Ident(name) if name.is("parseInt") => callee,
            // oxlint only recognizes `Number["parseInt"]` as the root of an optional chain.
            ExprKind::Index { .. } if tool == Tool::Oxlint && !callee.is_chain_root() => return,
            ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. }
                if ast_utils::is_specific_member_access(callee, Some("Number"), Some("parseInt")) =>
            {
                obj
            }
            _ => return,
        };
        let is_global = match tool {
            Tool::Oxlint => is_reference_to_global_variable(global),
            Tool::Eslint => ast_utils::is_global_reference(global),
        };
        if !is_global {
            return;
        }
        // oxlint treats `...a` like any other argument, and as an invalid radix.
        let args = call.args();
        if tool == Tool::Eslint && args.iter().take(2).any(|arg| arg.tag() == ExprTag::Spread) {
            return;
        }
        let is_as_needed = self.mode == Mode::AsNeeded && cx.language().eslint_major < 10;
        match (args.first(), args.get(1)) {
            (None, _) => {
                cx.report(e, MISSING_PARAMETERS);
            }
            (Some(_), None) if is_as_needed => {}
            (Some(_), Some(radix)) if is_as_needed && radix.as_number() == Some(10.0) => {
                cx.report(e, REDUNDANT_RADIX);
            }
            (Some(_), None) => {
                cx.report(e, MISSING_RADIX).suggest(ADD_RADIX_PARAMETER_10, |fixer| {
                    let (text, last_token) = (fixer.file().text(), Span::empty(call.close_paren()?));
                    let after_argument = skip_trivia(text, args.first()?.outer_span().end);
                    let has_trailing_comma = text.get(after_argument as usize) == Some(&b',');
                    Some(fixer.insert_before(last_token, if has_trailing_comma { " 10," } else { ", 10" }))
                });
            }
            (Some(_), Some(radix)) => {
                if !(if tool == Tool::Oxlint { oxlint_is_valid_radix(radix) } else { is_valid_radix(radix) }) {
                    // oxlint points at the radix.
                    cx.report(if tool == Tool::Oxlint { radix.outer_span() } else { e.span() }, INVALID_RADIX);
                }
            }
        }
    }
}
