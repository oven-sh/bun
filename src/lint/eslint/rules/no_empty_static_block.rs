use bun_core::strings;
use bun_lint::prelude::*;

/// Disallow empty static blocks.
pub struct NoEmptyStaticBlock;

const UNEXPECTED: &Message = &Message::new("unexpected", "Unexpected empty static block.");
const SUGGEST_COMMENT: &Message =
    &Message::new("suggestComment", "Add comment inside empty static block.");

impl Rule for NoEmptyStaticBlock {
    const META: Meta = Meta::eslint("no-empty-static-block", Kind::Suggestion)
        .has_suggestions()
        .recommended();
    const ON: On = On::new().members();
    no_state!();

    fn new(_: &Options) -> Self {
        NoEmptyStaticBlock
    }

    #[inline]
    fn member<'a>(&self, member: Member<'a>, cx: &mut Cx<'a, Self>) {
        if member.kind() == MemberKind::StaticBlock {
            Self::check(member, cx);
        }
    }
}

impl NoEmptyStaticBlock {
    #[inline(never)]
    fn check<'a>(member: Member<'a>, cx: &Cx<'a, Self>) {
        let Some(func) = member.func() else {
            return;
        };
        if func.body_statements().is_none_or(|body| !body.is_empty()) {
            return;
        }
        let Some(braces) = func.body_span() else {
            return;
        };
        // Without statements, only whitespace and comments can be between the braces.
        let inside = braces.shrink(1, 1);
        // For oxlint a comment before the `{` also makes it non-empty.
        let is_filled = cx.language().is_oxlint() && cx.file().comments_in(member.span()).next().is_some();
        if !is_filled && strings::is_all_js_whitespace(cx.slice(inside)) {
            // oxlint's report starts at the `static`, and its fix removes the block.
            match cx.language().tool() {
                Tool::Oxlint => cx.report(member.span(), UNEXPECTED).fix(|fixer| fixer.remove(member.span())),
                Tool::Eslint => (cx.report(braces, UNEXPECTED))
                    .suggest(SUGGEST_COMMENT, |fixer| fixer.replace(inside, " /* empty */ ")),
            };
        }
    }
}
