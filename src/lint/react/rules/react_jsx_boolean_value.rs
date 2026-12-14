use crate::react::is_jsx;
use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

#[derive(Copy, Clone, PartialEq, Eq)]
enum Mode {
    Always,
    Never,
}

/// Enforce boolean attributes notation in JSX
pub struct JsxBooleanValue {
    mode: Mode,
    /// The `never` list with `"always"`, the `always` list with `"never"`.
    exceptions: Vec<Box<[u8]>>,
    assume_undefined_is_false: bool,
}

const OMIT_BOOLEAN: &Message = &Message::new("omitBoolean", "Value must be omitted for boolean attribute `{{propName}}`");
const SET_BOOLEAN: &Message = &Message::new("setBoolean", "Value must be set for boolean attribute `{{propName}}`");
const OMIT_PROP_AND_BOOLEAN: &Message =
    &Message::new("omitPropAndBoolean", "Value must be omitted for `false` attribute: `{{propName}}`");
const BOOLEAN_VALUE: &Message = &Message::new("", "Value must be omitted for boolean attribute \"{{attr}}\"");
const BOOLEAN_VALUE_ALWAYS: &Message = &Message::new("", "Value must be set for boolean attribute \"{{attr}}\"");
const BOOLEAN_VALUE_UNDEFINED_FALSE: &Message =
    &Message::new("", "Value must be omitted for `false` attribute \"{{attr}}\"");

impl Rule for JsxBooleanValue {
    const META: Meta = Meta::plugin(Plugin::React, "jsx-boolean-value", Kind::None).fixable(Fixable::Code);
    const ON: On = On::new().exprs(&[ExprTag::Jsx]);
    type State<'a> = ();

    /// `["always", { never: ["a"], assumeUndefinedIsFalse }]`
    fn new(options: &Options) -> Self {
        let (mode, exceptions) = match options.str(0) {
            Some("always") => (Mode::Always, "never"),
            _ => (Mode::Never, "always"),
        };
        let options = options.object(1);
        let exceptions = options.strings(exceptions);
        JsxBooleanValue {
            mode,
            exceptions: exceptions.into_iter().map(|it| it.as_bytes().into()).collect(),
            assume_undefined_is_false: options.bool_or("assumeUndefinedIsFalse", false),
        }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        is_jsx(file).then_some(())
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let ExprKind::Jsx(jsx) = e.kind() else {
            return;
        };
        let tool = cx.language().tool();
        for attribute in jsx.attrs().iter().filter(|it| it.kind() != PropKind::Spread) {
            // A `true` or `false` after the `=` is always in braces.
            let boolean = match attribute.value().map(Expr::tag) {
                None => None,
                Some(ExprTag::True) => Some(true),
                Some(ExprTag::False) if self.assume_undefined_is_false => Some(false),
                _ => continue,
            };
            let Some((key, name)) = attribute.key().and_then(|key| Some((key, key.name()?.bytes()))) else {
                continue;
            };
            // For `a:b` upstream uses the node `b` as the name, which never matches a list entry.
            let is_namespaced = strings::contains_char(name, b':');
            let is_exception = !is_namespaced && self.exceptions.iter().any(|it| **it == *name);
            // True if this attribute has to spell out its value.
            let is_always = (self.mode == Mode::Always) != is_exception;
            // oxlint skips `a:b`.
            if is_always != boolean.is_none() || (tool == Tool::Oxlint && is_namespaced) {
                continue;
            }
            let (ident, whole) = (key.span(cx.file()), attribute.span());
            let after_name = Span::after(ident, whole.end);
            // oxlint has its own messages, and reports the `={true}` that should be omitted.
            let (message, at, removed) = match (boolean, tool) {
                (None, Tool::Eslint) => (SET_BOOLEAN, ident, None),
                (None, Tool::Oxlint) => (BOOLEAN_VALUE_ALWAYS, ident, None),
                (Some(true), Tool::Eslint) => (OMIT_BOOLEAN, whole, Some(after_name)),
                (Some(true), Tool::Oxlint) => (BOOLEAN_VALUE, after_name, Some(after_name)),
                (Some(false), Tool::Eslint) => (OMIT_PROP_AND_BOOLEAN, whole, Some(whole)),
                (Some(false), Tool::Oxlint) => (BOOLEAN_VALUE_UNDEFINED_FALSE, whole, Some(whole)),
            };
            let display_name = if is_namespaced { &b"[object Object]"[..] } else { name };
            cx.report(at, message).data(if tool == Tool::Oxlint { "attr" } else { "propName" }, display_name).fix(
                |fixer| match removed {
                    Some(removed) => fixer.remove(removed),
                    None => fixer.insert_after(ident, "={true}"),
                },
            );
        }
    }
}
