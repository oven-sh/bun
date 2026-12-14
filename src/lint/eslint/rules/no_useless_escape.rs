use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::regex::{self, ast::Kind as RegexKind, ast::NodeType};
use std::cell::Cell;

/// Disallow unnecessary escape characters.
pub struct NoUselessEscape {
    allow_regex_characters: Vec<Vec<u8>>,
}

const UNNECESSARY_ESCAPE: &Message = &Message::new(
    "unnecessaryEscape",
    "Unnecessary escape character: \\{{character}}.",
);
const REMOVE_ESCAPE: &Message = &Message::new(
    "removeEscape",
    "Remove the `\\`. This maintains the current functionality.",
);
const REMOVE_ESCAPE_DO_NOT_KEEP_SEMANTICS: &Message = &Message::new(
    "removeEscapeDoNotKeepSemantics",
    "Remove the `\\` if it was inserted by mistake.",
);
const ESCAPE_BACKSLASH: &Message = &Message::new(
    "escapeBackslash",
    "Replace the `\\` with `\\\\` to include the actual backslash character.",
);

const REGEX_GENERAL_ESCAPES: &[u8] = b"\\bcdDfnpPrsStvwWxu0123456789]";
/// In addition to `REGEX_GENERAL_ESCAPES`.
const REGEX_NON_CHARCLASS_ESCAPES: &[u8] = b"^/.$*+?[{}|()Bk";
/// In addition to `REGEX_GENERAL_ESCAPES`.
const REGEX_CLASSSET_CHARACTER_ESCAPES: &[u8] = b"q/[{}|()-";
const REGEX_CLASS_SET_RESERVED_DOUBLE_PUNCTUATOR: &[u8] = b"!#$%&*+,.:;<=>?@^`~";

#[derive(Copy, Clone, PartialEq, Eq)]
enum Quoted {
    /// A `Literal`.
    String,
    /// The `Literal` of a directive.
    Directive,
    /// A `TemplateElement`, with its delimiters.
    Template,
}

/// Where the backslash is.
#[derive(Copy, Clone, PartialEq, Eq)]
enum Place {
    Quoted(Quoted),
    Regex,
    /// An operand of `&&` or `--` in a regular expression.
    SetOperand,
}

/// `backslash` is the backslash's offset. `character` is the character it escapes.
fn report<'a>(backslash: u32, character: &'a [u8], place: Place, cx: &Cx<'a, NoUselessEscape>) {
    let range = Span::new(backslash, backslash + 1);
    let remove = match place {
        Place::Quoted(Quoted::Directive) => REMOVE_ESCAPE_DO_NOT_KEEP_SEMANTICS,
        Place::Quoted(Quoted::String | Quoted::Template) | Place::Regex | Place::SetOperand => REMOVE_ESCAPE,
    };
    // ESLint's suggestion is a fix in oxlint, which also includes the character in the reported span.
    if cx.language().is_oxlint() {
        // Escaped the way Rust escapes a `char`.
        let shown_character: &[u8] = if character == b"'" { b"\\'" } else { character };
        // The fix covers the character too, so with two adjacent escapes one pass only applies the first fix.
        let location = Span::new(backslash, range.end + character.len() as u32);
        cx.report(location, UNNECESSARY_ESCAPE).data("character", shown_character).fix(|fixer| fixer.replace(location, character));
        return;
    }
    let report = cx.report(range, UNNECESSARY_ESCAPE).data("character", character).hint_with(|| {
        let character = bstr::BStr::new(character);
        Some(match place {
            Place::Quoted(_) | Place::Regex => format!(
                "\"\\{character}\" is the same as \"{character}\". Remove the backslash, or write \\\\ for a real one."
            ),
            Place::SetOperand => {
                format!("\"\\{character}\" is the same as \"{character}\" here. Remove the backslash.")
            }
        })
    });
    let report = report.suggest(remove, |fixer| fixer.remove(range));
    if place != Place::SetOperand {
        report.suggest(ESCAPE_BACKSLASH, |fixer| fixer.insert_before(range, "\\"));
    }
}

/// oxlint 1.87 skips a backslash that follows a backslash in a string, even the third one of `\\\"`, and in a template
/// a `\$` before a substitution or the end.
fn oxlint_skips(raw: &[u8], index: usize, quoted: Quoted) -> bool {
    match quoted {
        Quoted::Template => matches!(raw.get(index + 1..), Some(b"$${" | b"$`")),
        _ => index > 0 && raw.get(index - 1) == Some(&b'\\'),
    }
}

/// ESLint's `validateString`, for each `/\\\D/gu` in the text of `span`.
#[inline(never)]
fn validate_string(span: Span, quoted: Quoted, cx: &Cx<'_, NoUselessEscape>) {
    let raw = cx.slice(span);
    let mut at = 0;
    while let Some(found) = raw.get(at..).and_then(|rest| strings::index_of_char_usize(rest, b'\\')) {
        let index = at + found;
        let Some(&escaped) = raw.get(index + 1) else {
            return;
        };
        if escaped.is_ascii_digit() {
            at = index + 1;
            continue;
        }
        at = index + 1 + usize::from(strings::wtf8_byte_sequence_length(escaped));
        let character = raw.get(index + 1..at).unwrap_or_default();
        let is_valid = match escaped {
            b'\\' | b'n' | b'r' | b'v' | b't' | b'b' | b'f' | b'u' | b'x' | b'\n' | b'\r' => true,
            b'`' => quoted == Quoted::Template,
            b'$' if quoted == Quoted::Template => raw.get(index + 2) == Some(&b'{'),
            b'{' if quoted == Quoted::Template => index > 0 && raw.get(index - 1) == Some(&b'$'),
            b'"' | b'\'' => quoted != Quoted::Template && raw.first() == Some(&escaped),
            _ => matches!(character, b"\xE2\x80\xA8" | b"\xE2\x80\xA9"),
        };
        if !is_valid && !(cx.language().is_oxlint() && oxlint_skips(raw, index, quoted)) {
            report(span.start + index as u32, character, Place::Quoted(quoted), cx);
        }
    }
}

/// Fast check: true if some `\` in `pattern` escapes a character that doesn't need escaping everywhere.
fn may_have_useless_escape(pattern: &[u8]) -> bool {
    let has_class = strings::contains_char(pattern, b'[');
    let mut at = 0;
    while let Some(found) = pattern.get(at..).and_then(|rest| strings::index_of_char_usize(rest, b'\\')) {
        at += found + 2;
        let Some(&escaped) = pattern.get(at - 1) else {
            return false;
        };
        if !strings::contains_char(REGEX_GENERAL_ESCAPES, escaped)
            && (has_class || !strings::contains_char(REGEX_NON_CHARCLASS_ESCAPES, escaped))
        {
            return true;
        }
    }
    false
}

/// The offsets of a file's backslashes.
pub struct Backslashes<'a> {
    /// In ascending order.
    at: &'a [u32],
    /// How many come before the start of the last span queried.
    cached_count: Cell<usize>,
}

/// True if there's a `\` in `span`.
#[inline]
fn has_backslash(span: Span, cx: &Cx<'_, NoUselessEscape>) -> bool {
    let all = cx.state.at;
    // Usually there's no backslash between one span and the next, so the cached count is still right.
    let mut next = cx.state.cached_count.get();
    let before = next.checked_sub(1).and_then(|it| all.get(it));
    if before.is_some_and(|&at| at >= span.start) || all.get(next).is_some_and(|&at| at < span.start) {
        next = all.partition_point(|&at| at < span.start);
        cx.state.cached_count.set(next);
    }
    all.get(next).is_some_and(|&at| at < span.end)
}

/// Checks `` [`a`] ``, which is a `TemplateLiteral` in ESLint but not an expression here. `owner` is the node with the
/// key.
#[inline(never)]
fn check_template_key<'a>(owner: Span, key: impl FnOnce() -> Option<Key<'a>>, cx: &Cx<'a, NoUselessEscape>) {
    if has_backslash(owner, cx)
        && let Some(key) = key()
        && matches!(key.kind(), KeyKind::ComputedString(_))
    {
        let span = key.inner_span(cx.file());
        if cx.slice(span).starts_with(b"`") {
            validate_string(span, Quoted::Template, cx);
        }
    }
}

impl NoUselessEscape {
    fn check_template<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        if !has_backslash(e.span(), cx) {
            return;
        }
        let ExprKind::Template(template) = e.kind() else {
            return;
        };
        // The tag function can see the backslashes.
        if let Node::Expr(parent) = e.parent()
            && let ExprKind::TaggedTemplate(call) = parent.kind()
            && call.template() == Some(e)
        {
            return;
        }
        for i in 0..template.quasi_count() {
            validate_string(template.quasi_span(i), Quoted::Template, cx);
        }
    }

    /// ESLint's `validateRegExp`
    fn check_regex<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        if !has_backslash(e.span(), cx) {
            return;
        }
        let ExprKind::Regex(literal) = e.kind() else {
            return;
        };
        let pattern = literal.pattern();
        if !may_have_useless_escape(pattern) {
            return;
        }
        let mode = regex::Mode::from_flags(literal.flags());
        let Ok(ast) = regex::parse_pattern(pattern, mode, regex::Options::default()) else {
            return;
        };
        for character in ast.root().descendants() {
            let Some((escaped, place)) = self.useless_escape(character, mode.unicode_sets) else {
                continue;
            };
            let start = character.start() as usize;
            let text = pattern.get(start + 1..start + 1 + escaped).unwrap_or_default();
            let is_whole =
                text.first().is_some_and(|&lead| usize::from(strings::wtf8_byte_sequence_length(lead)) == text.len());
            report(
                e.span().start + 1 + character.start(),
                if is_whole { text } else { "\u{FFFD}".as_bytes() },
                place,
                cx,
            );
        }
    }

    /// If `node` is a character with an unnecessary `\`, returns the character's length, and where it is.
    fn useless_escape(&self, node: regex::Node<'_>, unicode_sets: bool) -> Option<(usize, Place)> {
        let value = node.character()?;
        let escaped = node.raw().strip_prefix(b"\\")?;
        let escapes_itself = match char::from_u32(value) {
            Some(value) => escaped == value.encode_utf8(&mut [0; 4]).as_bytes(),
            // Without the `u` and `v` flags, the first half of a character outside the BMP. Not `\ud83d`.
            None => escaped.len() == 2,
        };
        if !escapes_itself || self.allow_regex_characters.iter().any(|it| it == escaped) {
            return None;
        }
        let class = node.ancestors().find(|it| {
            matches!(it.ty(), NodeType::CharacterClass | NodeType::ExpressionCharacterClass)
        });
        // Only ASCII characters are special.
        let byte = *escaped.first().filter(|_| escaped.len() == 1).unwrap_or(&0x80);
        let also_allowed: &[u8] = match class {
            Some(_) if unicode_sets => REGEX_CLASSSET_CHARACTER_ESCAPES,
            Some(_) => b"",
            None => REGEX_NON_CHARCLASS_ESCAPES,
        };
        if strings::contains_char(REGEX_GENERAL_ESCAPES, byte) || strings::contains_char(also_allowed, byte) {
            return None;
        }
        let Some(class) = class else {
            return Some((escaped.len(), Place::Regex));
        };
        let is_first = class.start() + 1 == node.start();
        if byte == b'^' && is_first {
            return None;
        }
        if !unicode_sets {
            let is_last = node.end() + 1 == class.end();
            return (byte != b'-' || is_first || is_last).then_some((escaped.len(), Place::Regex));
        }
        if strings::contains_char(REGEX_CLASS_SET_RESERVED_DOUBLE_PUNCTUATOR, byte) {
            let pattern = node.ast().source();
            if pattern.get(node.end() as usize) == Some(&byte) {
                return None;
            }
            let before = (node.start() as usize).checked_sub(1).and_then(|it| pattern.get(it));
            if before == Some(&byte) {
                let is_negated = matches!(
                    class.kind(),
                    RegexKind::CharacterClass { negate: true, .. }
                        | RegexKind::ExpressionCharacterClass { negate: true, .. }
                );
                // Unless the character before it is the `^` that negates the class.
                if byte != b'^' || !is_negated || class.start() + 2 < node.start() {
                    return None;
                }
            }
        }
        let is_in_set_operation = node.parent().is_some_and(|it| {
            matches!(it.ty(), NodeType::ClassIntersection | NodeType::ClassSubtraction)
        });
        Some((escaped.len(), if is_in_set_operation { Place::SetOperand } else { Place::Regex }))
    }
}

impl Rule for NoUselessEscape {
    const META: Meta = Meta::eslint("no-useless-escape", Kind::Suggestion)
        .has_suggestions()
        .recommended()
        .hints();
    const ON: On = On::new()
        .string_literals()
        .exprs(&[ExprTag::Template])
        .exprs(&[ExprTag::Regex])
        .types(&[TypeTag::StringLit, TypeTag::Template])
        .props()
        .members()
        .pats(&[PatTag::Object]);
    type State<'a> = Backslashes<'a>;

    fn new(options: &Options) -> Self {
        let allowed = options.object(0).strings("allowRegexCharacters");
        NoUselessEscape {
            allow_regex_characters: allowed.into_iter().map(|it| it.as_bytes().to_vec()).collect(),
        }
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        if file.backslashes().is_empty() {
            return On::new();
        }
        let on = On::new()
            .string_literals()
            .exprs(&[ExprTag::Template])
            .exprs(&[ExprTag::Regex]);
        if !strings::contains_char(file.text(), b'`') {
            return on;
        }
        // oxlint skips template literal types with substitutions.
        let on = match file.language().tool() {
            Tool::Oxlint => on.types(&[TypeTag::StringLit]),
            Tool::Eslint => on.types(&[TypeTag::StringLit, TypeTag::Template]),
        };
        on.props().members().pats(&[PatTag::Object])
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<Backslashes<'a>> {
        Some(Backslashes { at: file.backslashes(), cached_count: Cell::new(0) })
    }

    fn string_literal<'a>(&self, literal: Literal<'a>, cx: &mut Cx<'a, Self>) {
        if !has_backslash(literal.span(), cx) {
            return;
        }
        let quoted = match literal.owner() {
            Node::Expr(e) => match e.parent() {
                Node::Prop(prop) if prop.is_jsx_attribute() && e.jsx_container_span().is_none() => return,
                Node::Stmt(statement) if ast_utils::is_directive(statement) => Quoted::Directive,
                _ => Quoted::String,
            },
            _ => Quoted::String,
        };
        validate_string(literal.span(), quoted, cx);
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        match e.tag() {
            ExprTag::Template => self.check_template(e, cx),
            ExprTag::Regex => self.check_regex(e, cx),
            _ => {}
        }
    }

    /// Checks template literal types.
    fn ty<'a>(&self, ty: TypeNode<'a>, cx: &mut Cx<'a, Self>) {
        if !has_backslash(ty.span(), cx) {
            return;
        }
        if let Some(template) = ty.as_template() {
            for i in 0..template.quasi_count() {
                validate_string(template.quasi_span(i), Quoted::Template, cx);
            }
        } else if ty.text().starts_with(b"`") {
            validate_string(ty.span(), Quoted::Template, cx);
        }
    }

    fn prop<'a>(&self, prop: Prop<'a>, cx: &mut Cx<'a, Self>) {
        if prop.has_computed_key() {
            check_template_key(prop.span(), || prop.key(), cx);
        }
    }

    fn member<'a>(&self, member: Member<'a>, cx: &mut Cx<'a, Self>) {
        if member.flags().contains(Flags::COMPUTED_NAME | Flags::STRING_NAME) {
            check_template_key(member.span(), || member.key(), cx);
        }
    }

    fn pat<'a>(&self, pat: Pat<'a>, cx: &mut Cx<'a, Self>) {
        if has_backslash(pat.span(), cx)
            && let PatKind::Object(props) = pat.kind()
        {
            props.iter().for_each(|prop| check_template_key(pat.span(), || prop.key(), cx));
        }
    }
}
