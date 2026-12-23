use crate::js::ast_nodes::ExpressionStatement;
use crate::js::format::format_name;
use crate::js::parentheses::expression::left_edge_end;
use crate::js::print::expressions::start_of_meta_property_name;
use crate::js::print::function::FormatFunctionBody;
use crate::prelude::*;
use crate::{format_args, write};

/// Writes `e` if it's one of the nodes that only proposals have.
#[cold]
pub(crate) fn write_proposal<'a>(e: Expr<'a>, f: &mut Formatter<'a>) {
    let block = || e.block_of_proposal().map(FormatFunctionBody);
    match e.as_chain_element() {
        AstNodes::ArgumentPlaceholder(_) => write!(f, "?"),
        AstNodes::TopicReference(_) => write!(f, "%"),
        AstNodes::VoidPattern(_) => write!(f, "void"),
        AstNodes::V8IntrinsicIdentifier(_) => {
            let name = Span::new(start_of_meta_property_name(e), e.span().end);
            write!(f, "%");
            format_name(name, f, |f| write!(f, source_text(name)));
        }
        AstNodes::BindExpression(_) if has_to_start_on_this_line(e, f) => {
            write!(f, FormatBindExpressionCallee(e));
        }
        // Prettier's `printBindExpression`
        AstNodes::BindExpression(_) => {
            let callee = format_args!(soft_line_break(), FormatBindExpressionCallee(e));
            write!(f, [e.object_of_bind(), group(&indent(&callee))]);
        }
        AstNodes::DoExpression(_) => {
            let is_async = block().is_some_and(|block| block.0.is_async());
            write!(f, [is_async.then_some("async "), "do", block()]);
        }
        AstNodes::ModuleExpression(_) => write!(f, ["module", block()]),
        _ => {}
    }
}

/// `return ::a.b`: Prettier can break before the `::`, which ends the statement. At the start of a statement that gives
/// an empty line and an indent.
fn has_to_start_on_this_line<'a>(bind: Expr<'a>, f: &Formatter<'a>) -> bool {
    bind.object_of_bind().is_none()
        && match left_edge_end(bind, bind.as_chain_element(), f).1 {
            AstNodes::ReturnStatement(_)
            | AstNodes::ThrowStatement(_)
            | AstNodes::ExpressionStatement(ExpressionStatement::Stmt(_)) => true,
            AstNodes::YieldExpression(it) => {
                matches!(it.kind(), ExprKind::Yield { star: false, .. })
            }
            _ => false,
        }
}

/// Prettier's `printBindExpressionCallee`.
pub(crate) struct FormatBindExpressionCallee<'a>(pub(crate) Expr<'a>);

impl<'a> Format<'a> for FormatBindExpressionCallee<'a> {
    fn fmt(&self, f: &mut Formatter<'a>) {
        write!(f, ["::", self.0.as_bind().map(|bind| bind.callee)]);
    }
}
