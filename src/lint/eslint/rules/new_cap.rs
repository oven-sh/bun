use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::utils::oxlint::checks_name_only;
use bun_lint_oxlint::ast_util::get_inner_expression;
use std::borrow::Cow;

/// Require constructor names to begin with a capital letter.
pub struct NewCap {
    new_is_cap: bool,
    cap_is_new: bool,
    new_is_cap_exceptions: Exceptions,
    cap_is_new_exceptions: Exceptions,
    skips_properties: bool,
}

struct Exceptions {
    names: Vec<Vec<u8>>,
    pattern: Option<Regex>,
}

const UPPER: &Message = &Message::new(
    "upper",
    "A function with a name starting with an uppercase letter should only be used as a constructor.",
);
const LOWER: &Message = &Message::new(
    "lower",
    "A constructor name should not start with a lowercase letter.",
);

const CAPS_ALLOWED: [&str; 11] = [
    "Array", "Boolean", "Date", "Error", "Function", "Number", "Object", "RegExp", "String",
    "Symbol", "BigInt",
];
const GLOBAL_OBJECT_NAMES: [&str; 4] = ["global", "globalThis", "self", "window"];
/// Before ESLint 10 the exceptions are the keys of an object, which also has these inherited keys: `new constructor()`.
/// The other inherited keys don't start with a letter.
const KEYS_OF_EVERY_OBJECT: [&str; 7] = [
    "constructor",
    "hasOwnProperty",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toLocaleString",
    "toString",
    "valueOf",
];

#[derive(Copy, Clone, PartialEq, Eq)]
enum Cap {
    NonAlpha,
    Lower,
    Upper,
}

/// ESLint's `getCap`, applied to the first character of `name`.
fn get_cap(name: &[u8]) -> Cap {
    match name.first() {
        Some(b'a'..=b'z') => return Cap::Lower,
        Some(b'A'..=b'Z') => return Cap::Upper,
        Some(0x80..) => {}
        _ => return Cap::NonAlpha,
    }
    let end = strings::wtf8_codepoints(name)
        .nth(1)
        .map_or(name.len(), |next| next.0);
    let first = name.get(..end).unwrap_or_default();
    let lower = text::to_lower_case(first);
    if lower == text::to_upper_case(first) {
        Cap::NonAlpha
    } else if *lower == *first {
        Cap::Lower
    } else {
        Cap::Upper
    }
}

/// ESLint's `extractNameFromExpression`. `None` where that returns an empty string.
fn extract_name(callee: Expr<'_>) -> Option<Cow<'_, [u8]>> {
    let name = match callee.kind() {
        ExprKind::Ident(name) => Cow::Borrowed(name.bytes()),
        _ => ast_utils::get_static_property_name(callee)?,
    };
    (!name.is_empty()).then_some(name)
}

/// ESLint's `isGlobalBuiltIn`: `name`, `globalThis.name`
fn is_global_built_in(e: Expr, name: &[u8]) -> bool {
    match e.kind() {
        ExprKind::Ident(it) => it.bytes() == name && ast_utils::is_global_reference(e),
        ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => {
            ast_utils::get_static_property_name(e).is_some_and(|it| *it == *name)
                && obj
                    .as_ident()
                    .is_some_and(|it| it.is_any(&GLOBAL_OBJECT_NAMES))
                && ast_utils::is_global_reference(obj)
        }
        _ => false,
    }
}

impl Exceptions {
    fn new(options: Object, names: &str, pattern: &str) -> Exceptions {
        Exceptions {
            names: options
                .strings(names)
                .into_iter()
                .map(|it| it.as_bytes().to_vec())
                .collect(),
            pattern: options
                .str(pattern)
                .filter(|it| !it.is_empty())
                .and_then(|it| Regex::from_option(it.as_bytes(), "u").ok()),
        }
    }

    fn has(&self, name: &[u8]) -> bool {
        self.names.iter().any(|it| it == name)
    }
}

impl NewCap {
    /// ESLint's `isCapAllowed`
    fn is_cap_allowed(&self, exceptions: &Exceptions, callee: Expr, name: &[u8]) -> bool {
        let source = callee.text();
        let is_before_10 = callee.file().language().eslint_major < 10;
        if exceptions.has(name)
            || exceptions.has(source)
            || exceptions
                .pattern
                .as_ref()
                .is_some_and(|it| it.test(source))
            || (is_before_10
                && KEYS_OF_EVERY_OBJECT
                    .iter()
                    .any(|it| it.as_bytes() == name || it.as_bytes() == source))
        {
            return true;
        }
        match callee.kind() {
            ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => {
                let is_date = || match checks_name_only(callee.file().language()) {
                    true => obj.is_ident("Date"),
                    false => is_global_built_in(obj, b"Date"),
                };
                // Before ESLint 10, `properties` doesn't affect `a.UTC()`.
                match name == b"UTC" {
                    true => is_date() || (self.skips_properties && !is_before_10),
                    false => self.skips_properties,
                }
            }
            _ => false,
        }
    }

    #[inline(never)]
    fn check_new<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        if let Some(call) = e.as_new()
            && let callee = callee_of(call)
            && let Some(name) = extract_name(callee)
            && get_cap(&name) == Cap::Lower
            && !self.is_cap_allowed(&self.new_is_cap_exceptions, callee, &name)
        {
            report(e, callee, LOWER, cx);
        }
    }

    #[inline(never)]
    fn check_call<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        if let Some(call) = e.as_call()
            && let callee = callee_of(call)
            && let Some(name) = extract_name(callee)
            && get_cap(&name) == Cap::Upper
            && !self.is_cap_allowed(&self.cap_is_new_exceptions, callee, &name)
            && !(CAPS_ALLOWED.iter().any(|it| it.as_bytes() == &*name)
                && (checks_name_only(cx.language()) || is_global_built_in(callee, &name)))
        {
            report(e, callee, UPPER, cx);
        }
    }
}

/// Returns the callee. oxlint also finds a name inside type-only wrappers: `(A as any)()`, `A!()`.
fn callee_of(call: Call<'_>) -> Expr<'_> {
    let callee = call.callee();
    match callee.file().language().tool() {
        Tool::Oxlint => Some(get_inner_expression(callee))
            .filter(|it| it.tag() == ExprTag::Ident)
            .unwrap_or(callee),
        Tool::Eslint => callee,
    }
}

/// Reports the call `e` at the property, or otherwise at the callee.
fn report<'a>(e: Expr<'a>, callee: Expr<'a>, message: &'static Message, cx: &Cx<'a, NewCap>) {
    let at = match callee.kind() {
        ExprKind::Dot { name, .. } => name.span(),
        ExprKind::Index { index, .. } => index.span(),
        _ => callee.span(),
    };
    cx.report(at, message).called_with(e);
}

impl Rule for NewCap {
    const META: Meta = Meta::eslint("new-cap", Kind::Suggestion);
    const ON: On = On::new().exprs(&[ExprTag::New, ExprTag::Call]);
    no_state!();

    fn new(options: &Options) -> Self {
        let options = options.object(0);
        NewCap {
            new_is_cap: options.bool_or("newIsCap", true),
            cap_is_new: options.bool_or("capIsNew", true),
            new_is_cap_exceptions: Exceptions::new(
                options,
                "newIsCapExceptions",
                "newIsCapExceptionPattern",
            ),
            cap_is_new_exceptions: Exceptions::new(
                options,
                "capIsNewExceptions",
                "capIsNewExceptionPattern",
            ),
            skips_properties: !options.bool_or("properties", true),
        }
    }

    fn validate(options: &Options) -> Result<(), Vec<u8>> {
        let keys = ["newIsCapExceptionPattern", "capIsNewExceptionPattern"];
        options.validate_patterns(options.object(0), &keys, "u")
    }

    fn narrow<'a>(&self, _: &'a File<'a>) -> On {
        let mut on = On::new();
        if self.new_is_cap {
            on = on.exprs(&[ExprTag::New]);
        }
        if self.cap_is_new {
            on = on.exprs(&[ExprTag::Call]);
        }
        on
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let tag = e.tag();
        // The first byte of a name's source text is nearly always the first byte of the name.
        if let Some(callee) = e.callee()
            && let Some(start) = callee
                .member_name_start()
                .or_else(|| callee.as_ident().map(|_| callee.span().start))
            && let Some(first) = cx.text().get(start as usize)
            && first.is_ascii()
            && *first != b'\\'
            && !(if tag == ExprTag::New {
                first.is_ascii_lowercase()
            } else {
                first.is_ascii_uppercase()
            })
        {
            return;
        }
        match tag {
            ExprTag::New => self.check_new(e, cx),
            ExprTag::Call => self.check_call(e, cx),
            _ => {}
        }
    }
}
