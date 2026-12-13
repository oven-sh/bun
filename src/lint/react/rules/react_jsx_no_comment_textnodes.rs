use crate::react::is_jsx;
use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Disallow comments from being inserted as text nodes.
pub struct JsxNoCommentTextnodes;

const PUT_COMMENT_IN_BRACES: &Message =
    &Message::new("putCommentInBraces", "Comments inside children section of tag should be placed inside braces");
const JSX_NO_COMMENT_TEXTNODES: &Message =
    &Message::new("", "Comments inside children section of tag should be placed inside braces");

impl Rule for JsxNoCommentTextnodes {
    const META: Meta = Meta::plugin(Plugin::React, "jsx-no-comment-textnodes", Kind::None).recommended();
    const ON: On = On::new().exprs(&[ExprTag::Jsx]);
    type State<'a> = ();

    fn new(_: &Options) -> Self {
        JsxNoCommentTextnodes
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        (!file.language().is_oxlint() || is_jsx(file)).then_some(())
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let ExprKind::Jsx(jsx) = e.kind() else {
            return;
        };
        let tool = cx.language().tool();
        // A spread string is also a `Literal` with a JSX parent. oxlint only checks text.
        let spread = |it: Expr<'a>| match it.kind() {
            ExprKind::Spread(argument) if tool == Tool::Eslint => argument,
            _ => it,
        };
        let is_string = |it: &Expr| it.tag() == ExprTag::String;
        let attributes = jsx.attrs().iter().filter(|it| tool == Tool::Eslint && it.kind() == PropKind::Spread);
        let texts = jsx.children().iter().map(spread).filter(|it| is_string(it) && it.jsx_container_span().is_none());
        let texts = texts.chain(attributes.filter_map(Prop::value).filter(is_string));
        for jsx_text in texts.filter(|it| has_comment_pattern(it.text(), tool)) {
            cx.report(jsx_text, if tool == Tool::Oxlint { JSX_NO_COMMENT_TEXTNODES } else { PUT_COMMENT_IN_BRACES });
        }
    }
}

/// True if a line of the text starts with `//` or `/*`: `/^\s*\/(\/|\*)/m`
fn has_comment_pattern(text: &[u8], tool: Tool) -> bool {
    let starts_comment = |line: &[u8]| line.starts_with(b"//") || line.starts_with(b"/*");
    if !strings::contains_char(text, b'/') {
        return false;
    }
    // For oxlint only `\n` ends a line, U+0085 is whitespace and U+FEFF isn't.
    match tool {
        Tool::Oxlint => strings::split(text, b"\n").map(strings::trim_unicode_whitespace).any(starts_comment),
        Tool::Eslint => strings::js_lines(text).map(strings::trim_js_whitespace_start).any(starts_comment),
    }
}
