use crate::jsx::get_jsx_element_name;
use crate::util_jsx::is_dom_component;
use bun_core::strings;
use bun_lint::glob::Minimatch;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use bun_lint_oxlint::text::glob_match;

/// Enforce PascalCase for user-defined JSX components
pub struct JsxPascalCase {
    allow_all_caps: bool,
    allow_namespace: bool,
    allow_leading_underscore: bool,
    ignore: Vec<Ignored>,
}

struct Ignored {
    entry: Box<[u8]>,
    minimatch: Minimatch,
}

const USE_PASCAL_CASE: &Message =
    &Message::new("usePascalCase", "Imported JSX component {{name}} must be in PascalCase");
const USE_PASCAL_OR_SNAKE_CASE: &Message = &Message::new(
    "usePascalOrSnakeCase",
    "Imported JSX component {{name}} must be in PascalCase or SCREAMING_SNAKE_CASE",
);
const OXLINT_PASCAL_CASE: &Message = &Message::new("", "JSX component {{name}} must be in PascalCase");
const OXLINT_PASCAL_CASE_OR_ALL_CAPS: &Message =
    &Message::new("", "JSX component {{name}} must be in PascalCase or SCREAMING_SNAKE_CASE");

impl Rule for JsxPascalCase {
    const META: Meta = Meta::plugin(Plugin::React, "jsx-pascal-case", Kind::None);
    const ON: On = On::new().exprs(&[ExprTag::Jsx]);
    no_state!();

    fn new(options: &Options) -> Self {
        let options = options.object(0);
        let ignored = |entry: &str| Ignored {
            entry: entry.as_bytes().into(),
            minimatch: Minimatch::new(entry.as_bytes()),
        };
        JsxPascalCase {
            allow_all_caps: options.bool_or("allowAllCaps", false),
            allow_namespace: options.bool_or("allowNamespace", false),
            allow_leading_underscore: options.bool_or("allowLeadingUnderscore", false),
            ignore: options.strings("ignore").into_iter().map(ignored).collect(),
        }
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let ExprKind::Jsx(jsx) = e.kind() else {
            return;
        };
        let separator: &[u8] = match jsx.tag().map(Expr::tag) {
            Some(ExprTag::Ident | ExprTag::String) => b":",
            Some(ExprTag::Dot) => b".",
            _ => return,
        };
        let tool = cx.language().tool();
        let name = get_jsx_element_name(jsx);
        // For oxlint any lowercase first letter makes it a DOM tag.
        let is_compat_tag = match tool {
            Tool::Oxlint => characters(&name, tool).next().is_none_or(|it| it == Character::LowerCase),
            Tool::Eslint => is_dom_component(jsx),
        };
        // Fast path: most names are plain PascalCase.
        if is_compat_tag || name.len() > 1 && test_pascal_case(&name, tool) {
            return;
        }
        for split_name in strings::split(&name, separator) {
            // oxlint counts bytes.
            let length =
                if tool == Tool::Oxlint { split_name.len() } else { strings::wtf8_len_utf16(split_name) as usize };
            if length == 1 {
                return;
            }
            let check_name = match self.allow_leading_underscore {
                true => split_name.strip_prefix(b"_").unwrap_or(split_name),
                false => split_name,
            };
            if !test_pascal_case(check_name, tool)
                && !(self.allow_all_caps && test_all_caps(check_name, tool))
                && !self.ignore.iter().any(|it| it.matches(split_name, tool))
            {
                let message = match (tool, self.allow_all_caps) {
                    (Tool::Eslint, false) => USE_PASCAL_CASE,
                    (Tool::Eslint, true) => USE_PASCAL_OR_SNAKE_CASE,
                    (Tool::Oxlint, false) => OXLINT_PASCAL_CASE,
                    (Tool::Oxlint, true) => OXLINT_PASCAL_CASE_OR_ALL_CAPS,
                };
                cx.report(jsx.opening_span(), message).data("name", split_name.to_vec());
                // oxlint continues with the next part.
                if tool == Tool::Eslint {
                    return;
                }
            }
            // Only the first part is checked.
            if self.allow_namespace {
                return;
            }
        }
    }
}

impl Ignored {
    /// upstream's `ignoreCheck`
    fn matches(&self, name: &[u8], tool: Tool) -> bool {
        // oxlint uses the `fast-glob` crate.
        *self.entry == *name
            || if tool == Tool::Oxlint { glob_match(&self.entry, name) } else { self.minimatch.matches(name) }
    }
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum Character {
    UpperCase,
    LowerCase,
    Digit,
    /// Any other letter or number.
    Alphanumeric,
    Underscore,
    Other,
}

/// upstream's `testUpperCase`, `testLowerCase`, `testDigit`. They classify a UTF-16 code unit by what `toUpperCase` and
/// `toLowerCase` do to it, and one that neither changes isn't alphanumeric. oxlint uses Unicode properties.
fn characters(name: &[u8], tool: Tool) -> impl Iterator<Item = Character> {
    strings::wtf8_codepoints(name).map(move |(_, code_point)| match char::from_u32(code_point) {
        Some('A'..='Z') => Character::UpperCase,
        Some('a'..='z') => Character::LowerCase,
        Some('0'..='9') => Character::Digit,
        Some('_') => Character::Underscore,
        Some(c) if c.is_ascii() => Character::Other,
        Some(c) if tool == Tool::Oxlint && c.is_uppercase() => Character::UpperCase,
        Some(c) if tool == Tool::Oxlint && c.is_lowercase() => Character::LowerCase,
        Some(c) if tool == Tool::Oxlint && c.is_alphanumeric() => Character::Alphanumeric,
        Some(c) if tool == Tool::Eslint && c.len_utf16() == 1 => {
            let mut bytes = [0; 4];
            let character = c.encode_utf8(&mut bytes).as_bytes();
            match (text::is_upper_case(character), text::is_lower_case(character)) {
                (true, false) => Character::UpperCase,
                (false, true) => Character::LowerCase,
                (false, false) => Character::Alphanumeric,
                (true, true) => Character::Other,
            }
        }
        _ => Character::Other,
    })
}

fn test_all_caps(name: &[u8], tool: Tool) -> bool {
    // oxlint uses the byte count as the character count.
    let length = if tool == Tool::Oxlint { name.len() } else { strings::wtf8_codepoint_count(name) };
    characters(name, tool).enumerate().all(|(index, it)| match it {
        Character::UpperCase | Character::Digit => true,
        Character::Underscore => index != 0 && index + 1 != length,
        _ => false,
    })
}

fn test_pascal_case(name: &[u8], tool: Tool) -> bool {
    let mut characters = characters(name, tool);
    if characters.next() != Some(Character::UpperCase) {
        return false;
    }
    let mut has_lower_case_or_digit = false;
    characters.all(|it| {
        has_lower_case_or_digit |= matches!(it, Character::LowerCase | Character::Digit);
        !matches!(it, Character::Underscore | Character::Other)
    }) && has_lower_case_or_digit
}
