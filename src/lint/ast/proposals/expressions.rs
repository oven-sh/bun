use crate::ast::{Expr, ExprTag, File, FnKind, Func, List, Pat, Proposal, Stmt};
use bun_sema::atom::known;
use bun_sema::hir;

/// `object::callee`, `::callee`
#[derive(Copy, Clone)]
pub struct Bind<'a> {
    pub object: Option<Expr<'a>>,
    pub callee: Expr<'a>,
}

impl<'a> Expr<'a> {
    /// The proposal that it stands for.
    #[inline]
    pub fn proposal(self) -> Option<Proposal> {
        self.file.hir.expr_flags.get(self.id.idx())?.proposal()
    }

    /// `import(..)`, not a proposal that an `ImportCall` with no `import` stands for.
    #[inline]
    pub fn is_import_expression(self) -> bool {
        use Proposal::{BindExpression, DoExpression, ModuleExpression};
        self.tag() == ExprTag::ImportCall
            && !matches!(
                self.proposal(),
                Some(BindExpression | DoExpression | ModuleExpression)
            )
    }

    /// `throw a`
    #[inline]
    pub fn is_throw_expression(self) -> bool {
        self.unary_op() == Some(hir::UnOp::Void) && self.proposal().is_some()
    }

    /// `a |> b`
    #[inline]
    pub fn is_pipeline(self) -> bool {
        self.binary_op() == Some(hir::BinOp::UShr) && self.proposal().is_some()
    }

    /// `f(?)`
    pub fn is_partial_application(self) -> bool {
        let is_placeholder = |it: Expr<'_>| it.proposal() == Some(Proposal::ArgumentPlaceholder);
        (self.as_call()).is_some_and(|call| call.args().iter().any(is_placeholder))
    }

    #[inline]
    pub fn as_bind(self) -> Option<Bind<'a>> {
        let children = self.as_import_call()?;
        (self.proposal() == Some(Proposal::BindExpression)).then_some(Bind {
            object: children.first().filter(|_| children.len() == 2),
            callee: children.last()?,
        })
    }

    /// The `a` of `a::b`.
    #[inline]
    pub fn object_of_bind(self) -> Option<Expr<'a>> {
        self.as_bind()?.object
    }

    /// The `{ }` of `do { }`, `async do { }` and `module { }`.
    pub fn block_of_proposal(self) -> Option<Func<'a>> {
        let block = self.as_import_call()?.first()?.as_fn()?;
        (block.kind() == FnKind::StaticBlock).then_some(block)
    }
}

impl<'a> Func<'a> {
    /// The `do` or `module` expression that it's the block of.
    #[inline]
    pub fn proposal_of_block(self) -> Option<Expr<'a>> {
        if self.kind() != FnKind::StaticBlock {
            return None;
        }
        self.owner().as_expr()?.parent().as_expr()
    }

    /// True for the `{ }` of `module { }`, which is a `Program` for Babel.
    #[inline]
    pub fn is_block_of_module_expression(self) -> bool {
        self.proposal_of_block().and_then(Expr::proposal) == Some(Proposal::ModuleExpression)
    }

    /// True for the `{ }` of `do { }`, where they mean the same as around it.
    #[inline]
    pub fn inherits_await_and_yield(self) -> bool {
        !self.is_async()
            && self.proposal_of_block().and_then(Expr::proposal) == Some(Proposal::DoExpression)
    }
}

impl<'a> File<'a> {
    /// The statements of the file, and those of each `module { }`.
    pub fn programs(&'a self) -> impl Iterator<Item = List<'a, Stmt<'a>>> {
        let funcs = self.has_proposals().then(|| self.funcs()).into_iter();
        let blocks = (funcs.flatten()).filter(|it| it.is_block_of_module_expression());
        std::iter::once(self.body()).chain(blocks.filter_map(Func::body_statements))
    }
}

impl Pat<'_> {
    /// The `void` of `let [void] = a`.
    #[inline]
    pub fn is_void_pattern(self) -> bool {
        (self.try_raw()).is_some_and(|it| matches!(it.kind, hir::PatKind::Ident(known::void)))
    }

    /// A name, which that isn't.
    #[inline]
    pub fn is_identifier(self) -> bool {
        (self.try_raw())
            .is_some_and(|it| matches!(it.kind, hir::PatKind::Ident(name) if name != known::void))
    }
}
