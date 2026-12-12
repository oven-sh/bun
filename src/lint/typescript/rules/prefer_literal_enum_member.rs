use bun_lint::prelude::*;
use bun_lint::utils::ast_utils::get_static_string_value;
use smallvec::SmallVec;

/// Require all enum members to be literal values.
pub struct PreferLiteralEnumMember {
    allow_bitwise_expressions: bool,
}

const NOT_LITERAL: &Message = &Message::new(
    "notLiteral",
    "Explicit enum value must only be a literal value (string or number).",
);
const NOT_LITERAL_OR_BITWISE_EXPRESSION: &Message = &Message::new(
    "notLiteralOrBitwiseExpression",
    "Explicit enum value must only be a literal value (string or number) or a bitwise expression.",
);

fn is_self_enum_member<'a>(declaration: Enum<'a>, e: Expr<'a>) -> bool {
    let is_the_enum = |obj: Expr<'a>| obj.as_ident() == Some(declaration.name().name());
    let has_enum_member = |name: &[u8]| {
        declaration.members().iter().filter_map(|member| Some(member.key()?.name()?.bytes())).any(|it| it == name)
    };
    match e.kind() {
        ExprKind::Ident(name) => has_enum_member(name.bytes()),
        ExprKind::Dot {
            obj,
            name,
            chain: Chain::No,
        } => {
            is_the_enum(obj)
                && !name.bytes().starts_with(b"#")
                && has_enum_member(name.bytes())
        }
        ExprKind::Index {
            obj,
            index,
            chain: Chain::No,
        } if is_the_enum(obj) => match index.kind() {
            ExprKind::Ident(name) => has_enum_member(name.bytes()),
            _ => get_static_string_value(index)
                .is_some_and(|name| !name.is_empty() && has_enum_member(&name)),
        },
        _ => false,
    }
}

/// For oxlint, parentheses make it an expression.
fn is_literal_for_oxlint(e: Expr) -> bool {
    !e.is_parenthesized() && ast_utils::is_literal(e)
}

impl PreferLiteralEnumMember {
    fn is_allowed_by_oxlint(&self, initializer: Expr) -> bool {
        if initializer.is_parenthesized() {
            return false;
        }
        match initializer.kind() {
            ExprKind::Unary { op: UnOp::Minus | UnOp::Plus, operand } => is_literal_for_oxlint(operand),
            ExprKind::Unary { op: UnOp::BitNot, operand } => {
                self.allow_bitwise_expressions && is_literal_for_oxlint(operand)
            }
            ExprKind::Binary {
                op: BinOp::BitAnd | BinOp::BitXor | BinOp::Shl | BinOp::Shr | BinOp::UShr | BinOp::BitOr,
                left,
                right,
            } => self.allow_bitwise_expressions && is_literal_for_oxlint(left) && is_literal_for_oxlint(right),
            ExprKind::Template(template) => template.exprs().is_empty(),
            _ => is_literal_for_oxlint(initializer),
        }
    }

    fn is_allowed_initializer<'a>(&self, declaration: Enum<'a>, initializer: Expr<'a>) -> bool {
        // Operands still to check, each with a flag for being part of a bitwise computation.
        let mut operands: SmallVec<[(Expr<'a>, bool); 8]> = smallvec::smallvec![(initializer, false)];
        while let Some((e, is_part_of_bitwise_computation)) = operands.pop() {
            // `C = B` isn't allowed, but `C = A | B` is.
            if is_part_of_bitwise_computation && is_self_enum_member(declaration, e) {
                continue;
            }
            let is_allowed = match e.kind() {
                ExprKind::String(_)
                | ExprKind::Number(_)
                | ExprKind::BigInt(_)
                | ExprKind::True
                | ExprKind::False
                | ExprKind::Null
                | ExprKind::Regex(_) => true,
                ExprKind::Template(template) => template.exprs().is_empty(),
                ExprKind::Unary {
                    op: UnOp::Minus | UnOp::Plus,
                    operand,
                } => {
                    operands.push((operand, is_part_of_bitwise_computation));
                    true
                }
                ExprKind::Unary {
                    op: UnOp::BitNot,
                    operand,
                } => {
                    operands.push((operand, true));
                    self.allow_bitwise_expressions
                }
                ExprKind::Binary {
                    op: BinOp::BitAnd | BinOp::BitXor | BinOp::Shl | BinOp::Shr | BinOp::UShr | BinOp::BitOr,
                    left,
                    right,
                } => {
                    operands.extend([(left, true), (right, true)]);
                    self.allow_bitwise_expressions
                }
                _ => false,
            };
            if !is_allowed {
                return false;
            }
        }
        true
    }
}

impl Rule for PreferLiteralEnumMember {
    const META: Meta =
        Meta::typescript("prefer-literal-enum-member", Kind::Suggestion).presets(Presets::STRICT);
    const ON: On = On::new().enum_members();
    no_state!();

    fn new(options: &Options) -> Self {
        PreferLiteralEnumMember {
            allow_bitwise_expressions: options.object(0).bool_or("allowBitwiseExpressions", false),
        }
    }

    fn enum_member<'a>(&self, member: EnumMember<'a>, cx: &mut Cx<'a, Self>) {
        let Some(initializer) = member.init() else {
            return;
        };
        let Node::Stmt(parent) = member.parent() else {
            return;
        };
        let StmtKind::Enum(declaration) = parent.kind() else {
            return;
        };
        let is_allowed = match cx.language().is_oxlint() {
            true => self.is_allowed_by_oxlint(initializer),
            false => self.is_allowed_initializer(declaration, initializer),
        };
        if is_allowed {
            return;
        }
        let Some(key) = member.key() else {
            return;
        };
        cx.report(
            // oxlint reports the whole member.
            if cx.language().is_oxlint() { member.span() } else { key.inner_span(cx.file()) },
            match self.allow_bitwise_expressions {
                true => NOT_LITERAL_OR_BITWISE_EXPRESSION,
                false => NOT_LITERAL,
            },
        );
    }
}
