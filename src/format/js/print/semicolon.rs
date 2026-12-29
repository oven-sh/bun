use crate::js::attach::statement_after;
use crate::prelude::*;

/// A `;`, unless the options turn semicolons off.
pub(crate) struct OptionalSemicolon;

impl<'a> Format<'a> for OptionalSemicolon {
    #[inline]
    fn fmt(&self, f: &mut Formatter<'a>) {
        if f.options().semicolons.is_always() {
            ";".fmt(f);
        }
    }
}

/// The `;` of a declaration without a body. Prettier drops it before a block too, which makes the block the body.
pub(crate) struct SemicolonForBody<'a>(pub(crate) Node<'a>);

impl<'a> Format<'a> for SemicolonForBody<'a> {
    fn fmt(&self, f: &mut Formatter<'a>) {
        let next = || statement_after_signature(self.0);
        if f.options().semicolons.is_always() || next().is_some_and(|it| it.tag() == StmtTag::Block)
        {
            ";".fmt(f);
        }
    }
}

/// The statement after the declaration without a body that `owner` is, also in `a: function b();` and `export = ..`.
pub(crate) fn statement_after_signature(owner: Node<'_>) -> Option<Stmt<'_>> {
    let mut statement = match owner {
        Node::Expr(e) => e.parent().as_stmt()?,
        _ => owner.as_stmt()?,
    };
    while let Node::Stmt(parent) = statement.parent()
        && parent.span().end == statement.span().end
    {
        statement = parent;
    }
    statement_after(statement)
}
