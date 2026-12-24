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

/// The `;` that ends a function or a module without a body.
pub(crate) struct SemicolonInsteadOfBody<'a>(pub(crate) Stmt<'a>);

impl<'a> Format<'a> for SemicolonInsteadOfBody<'a> {
    fn fmt(&self, f: &mut Formatter<'a>) {
        if f.options().semicolons.is_always() || would_take_next_block_as_body(self.0, f) {
            ";".fmt(f);
        }
    }
}

/// True if `statement` has no body and a block follows it. Without semicolons Prettier and oxfmt print
/// `function a(): void⏎{⏎}`, where the block is the body.
pub(crate) fn would_take_next_block_as_body<'a>(statement: Stmt<'a>, f: &Formatter<'a>) -> bool {
    let has_body = match statement.kind() {
        StmtKind::Fn(func) => func.has_body(),
        StmtKind::Module(module) => module.innermost().has_body(),
        _ => return false,
    };
    // What Flow declares can't have a body.
    if has_body || f.file().is_flow() {
        return false;
    }
    let (source, mut at) = (f.source_text(), statement.span().end);
    loop {
        at = bun_lint::tokens::skip_trivia(source.as_bytes(), at);
        match source.byte_at(at) {
            // An empty statement, which isn't printed.
            Some(b';') => at += 1,
            next => return next == Some(b'{'),
        }
    }
}
