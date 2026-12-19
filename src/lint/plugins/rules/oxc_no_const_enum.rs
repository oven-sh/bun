use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Disallow TypeScript `const enum`
pub struct NoConstEnum;

const NO_CONST_ENUM: &Message = &Message::new("", "Unexpected const enum");

impl Rule for NoConstEnum {
    const META: Meta = Meta::oxlint(Plugin::Oxc, "no-const-enum", Kind::Suggestion).fixable(Fixable::Code);
    const ON: On = On::new().stmts(&[StmtTag::Enum]);
    no_state!();

    fn new(_: &Options) -> Self {
        NoConstEnum
    }

    fn stmt<'a>(&self, statement: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        let StmtKind::Enum(enum_decl) = statement.kind() else {
            return;
        };
        if !enum_decl.flags().contains(Flags::CONST) {
            return;
        }
        // oxlint reports five characters from here even if the statement starts with `declare`.
        let start = statement.span_without_export().start;
        // Code that uses a declared `const enum` gets its values inlined, so there might be no enum at run time.
        let is_declared = |it| matches!(it, Node::Stmt(it) if it.flags().contains(Flags::AMBIENT));
        let is_safe = || !cx.file().is_declaration_file() && !std::iter::once(Node::Stmt(statement)).chain(Node::Stmt(statement).ancestors()).any(is_declared);
        cx.report(Span::new(start, start + 5), NO_CONST_ENUM).fix_where_safe(is_safe, |fixer| {
            let file = fixer.file();
            let keyword = file.end_of_token_before(enum_decl.name().span().start).saturating_sub(4);
            let before = Span::new(start, keyword);
            (file.comments_in(before).next().is_none()).then(|| fixer.remove(before))
        });
    }
}
