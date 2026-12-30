//! oxlint's `utils/nextjs.rs`, plus its `utils/url.rs`, which only the `nextjs` rules use. After those, what the rules
//! share when they follow `@next/eslint-plugin-next`: its `utils/node-attributes.ts`, `URLSearchParams`, and what
//! several of its rules do with the imports and with the path of the file.
//!
//! A `file_path` is the file's absolute path, as in oxlint.

use crate::jsx::get_jsx_attribute_name;
use bun_core::strings;
use bun_lint::paths::parse_posix;
use bun_lint::prelude::*;
use smallvec::SmallVec;
use std::borrow::Cow;

/// Sorted.
const NEXT_POLYFILLED_FEATURES: [&str; 63] = [
    "Array.from",
    "Array.of",
    "Array.prototype.@@iterator",
    "Array.prototype.at",
    "Array.prototype.copyWithin",
    "Array.prototype.fill",
    "Array.prototype.find",
    "Array.prototype.findIndex",
    "Array.prototype.flat",
    "Array.prototype.flatMap",
    "Array.prototype.includes",
    "Function.prototype.name",
    "Map",
    "Number.EPSILON",
    "Number.Epsilon",
    "Number.MAX_SAFE_INTEGER",
    "Number.MIN_SAFE_INTEGER",
    "Number.isFinite",
    "Number.isInteger",
    "Number.isNaN",
    "Number.isSafeInteger",
    "Number.parseFloat",
    "Number.parseInt",
    "Object.assign",
    "Object.entries",
    "Object.fromEntries",
    "Object.getOwnPropertyDescriptor",
    "Object.getOwnPropertyDescriptors",
    "Object.is",
    "Object.keys",
    "Object.values",
    "Promise",
    "Promise.prototype.finally",
    "Reflect",
    "Set",
    "String.fromCodePoint",
    "String.prototype.@@iterator",
    "String.prototype.codePointAt",
    "String.prototype.endsWith",
    "String.prototype.includes",
    "String.prototype.padEnd",
    "String.prototype.padStart",
    "String.prototype.repeat",
    "String.prototype.startsWith",
    "String.prototype.trimEnd",
    "String.prototype.trimStart",
    "String.raw",
    "Symbol",
    "Symbol.asyncIterator",
    "URL",
    "URL.prototype.toJSON",
    "URLSearchParams",
    "WeakMap",
    "WeakSet",
    "es2015",
    "es2016",
    "es2017",
    "es2018",
    "es2019",
    "es5",
    "es6",
    "es7",
    "fetch",
];

/// `NEXT_POLYFILLED_FEATURES.contains(feature)`
pub(crate) fn is_next_polyfilled_feature(feature: &[u8]) -> bool {
    NEXT_POLYFILLED_FEATURES
        .binary_search_by(|it| it.as_bytes().cmp(feature))
        .is_ok()
}

pub(crate) fn is_in_app_dir(file_path: &[u8]) -> bool {
    strings::contains(file_path, b"app/") || strings::contains(file_path, b"app\\")
}

pub(crate) fn is_document_page(file_path: &[u8]) -> bool {
    let page = after_last_pages(file_path);
    page.starts_with(b"/_document") || page.starts_with(b"\\_document")
}

/// Returns the first local name that the file imports from `next/script`, whichever export it is.
pub(crate) fn get_next_script_import_local_name<'a>(file: &'a File<'a>) -> Option<Name<'a>> {
    file.body().iter().find_map(|stmt| match stmt.kind() {
        StmtKind::Import(import) if import.spec().is("next/script") => {
            first_specifier(import).map(Ident::name)
        }
        _ => None,
    })
}

/// Returns the `<name ..>` elements whose opening tag's identifier refers to the binding `local` of `import`.
pub(crate) fn elements_named<'a>(
    import: Import<'a>,
    local: Ident<'a>,
) -> impl Iterator<Item = (Expr<'a>, Jsx<'a>)> {
    // An element's name is a value, so it can't refer to something `import type` declares.
    let is_type = import.is_type_only()
        || import
            .named()
            .iter()
            .any(|it| it.is_type_only() && it.local().name() == local.name());
    // If the name is declared several times, only the first declaration yields its elements.
    let is_first = |it: &Symbol<'a>| match it.declarations().next() {
        Some(Declaration::ImportDefault(first) | Declaration::ImportNamespace(first)) => {
            first == import
        }
        Some(Declaration::ImportSpec(first)) => first.import() == import,
        _ => false,
    };
    let symbol = Node::Stmt(import.stmt())
        .scope()
        .get_name(local.name())
        .filter(|it| !is_type && is_first(it));
    symbol
        .into_iter()
        .flat_map(Symbol::references)
        .filter_map(|reference| {
            let name = reference.expr()?;
            match name.parent() {
                Node::Expr(element) => match element.kind() {
                    ExprKind::Jsx(jsx) if jsx.tag() == Some(name) => Some((name, jsx)),
                    _ => None,
                },
                _ => None,
            }
        })
}

/// `find_url_query_value("https://example.com/?foo=bar&baz=qux", "baz")` returns `qux`.
pub(crate) fn find_url_query_value<'u>(url: &'u [u8], key: &[u8]) -> Option<&'u [u8]> {
    if !url.starts_with(b"http://") && !url.starts_with(b"https://") {
        return None;
    }
    let query = strings::split(url, b"?").nth(1)?;
    strings::split(query, b"&").find_map(|pair| {
        strings::split_once_char(pair, b'=')
            .filter(|it| it.0 == key)
            .map(|it| it.1)
    })
}

/// The package's `NodeAttributes`: an opening element's attributes by name. Of several with one name the last counts.
/// `{...a}` and `a:b` have no name that a rule asks for.
#[derive(Copy, Clone)]
pub(crate) struct NodeAttributes<'a>(Jsx<'a>);

/// What `NodeAttributes.value(name)` returns.
pub(crate) enum NodeAttributeValue<'a> {
    /// `a="b"`, `a={"b"}`
    String(&'a [u8]),
    /// `a={{ .. }}`: the `properties` of the object.
    Properties(List<'a, Prop<'a>>),
    /// Not a string, and without a `length`: `true` if the element has no such attribute, the value of any other
    /// literal (`a={1}`, `a={null}`, `a={/b/}`), and `undefined` for `a` and for every other `a={b}`.
    Other,
}

impl<'a> NodeAttributes<'a> {
    /// `new NodeAttributes(node)`. `None` for `a=<b />`, where upstream throws.
    pub(crate) fn new(jsx: Jsx<'a>) -> Option<Self> {
        let is_element =
            |value: Expr<'a>| value.tag() == ExprTag::Jsx && value.jsx_container_span().is_none();
        let throws =
            |it: Prop<'a>| it.kind() != PropKind::Spread && it.value().is_some_and(is_element);
        (!jsx.attrs().iter().any(throws)).then_some(NodeAttributes(jsx))
    }

    /// It's a [`NodeAttributeValue::String`] only if `has(name)` and `hasValue(name)`.
    pub(crate) fn value(self, name: &str) -> NodeAttributeValue<'a> {
        let is_named = |it: &Prop<'a>| get_jsx_attribute_name(*it) == Some(name.as_bytes());
        let Some(value) = self.0.attrs().iter().rfind(is_named).and_then(Prop::value) else {
            return NodeAttributeValue::Other;
        };
        match value.kind() {
            ExprKind::String(text) => NodeAttributeValue::String(text.bytes()),
            ExprKind::Object(properties) => NodeAttributeValue::Properties(properties),
            _ => NodeAttributeValue::Other,
        }
    }
}

/// `new URLSearchParams(query).get(name)` for a `query` without its `?`. The value is the decoded bytes: where they
/// aren't UTF-8, JavaScript has U+FFFD.
pub(crate) fn get_search_param<'q>(query: &'q [u8], name: &[u8]) -> Option<Cow<'q, [u8]>> {
    strings::split(query, b"&")
        .filter(|it| !it.is_empty())
        .find_map(|pair| {
            let (key, value) = strings::split_once_char(pair, b'=').unwrap_or((pair, &b""[..]));
            (*form_urlencoded_decode(key) == *name).then(|| form_urlencoded_decode(value))
        })
}

/// A name or a value of `application/x-www-form-urlencoded` text, decoded.
fn form_urlencoded_decode(text: &[u8]) -> Cow<'_, [u8]> {
    if !strings::contains_any(text, b"%+") {
        return Cow::Borrowed(text);
    }
    let hex = |digit: u8| (digit as char).to_digit(16).map(|it| it as u8);
    let mut decoded = Vec::with_capacity(text.len());
    let mut rest = text;
    while let [first, tail @ ..] = rest {
        let escape = match (*first, tail) {
            (b'%', [high, low, after @ ..]) => hex(*high)
                .zip(hex(*low))
                .map(|(high, low)| (high << 4 | low, after)),
            _ => None,
        };
        let (byte, after) = escape.unwrap_or((if *first == b'+' { b' ' } else { *first }, tail));
        decoded.push(byte);
        rest = after;
    }
    Cow::Owned(decoded)
}

/// The `local` of each of `node.specifiers`
pub(crate) fn specifier_locals<'a>(import: Import<'a>) -> impl Iterator<Item = Ident<'a>> {
    let named = import.named().iter().map(ImportSpec::local);
    import
        .default()
        .into_iter()
        .chain(import.namespace())
        .chain(named)
}

/// `node.specifiers[0].local`
pub(crate) fn first_specifier(import: Import<'_>) -> Option<Ident<'_>> {
    specifier_locals(import).next()
}

/// The values of a variable that an `ImportDeclaration` listener of the package sets to a local name of each import of
/// one module, with where each import starts.
#[derive(Default)]
pub struct ImportedName<'a>(SmallVec<[(u32, Name<'a>); 1]>);

impl<'a> ImportedName<'a> {
    /// `local` returns the name that the listener takes from an import of `module`, if it takes one.
    pub(crate) fn of(
        file: &'a File<'a>,
        module: &str,
        local: impl Fn(Import<'a>) -> Option<Ident<'a>>,
    ) -> ImportedName<'a> {
        let names = file.stmts_of_kind(StmtTag::Import).filter_map(|it| {
            let import = it.as_import().filter(|import| import.spec().is(module))?;
            Some((it.span().start, local(import)?.name()))
        });
        ImportedName(names.collect())
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// The value when ESLint gets to a node that starts at `at`: the name of the last import before it.
    pub(crate) fn at(&self, at: u32) -> Option<Name<'a>> {
        let before = self.0.iter().filter(|it| it.0 < at);
        before.max_by_key(|it| it.0).map(|it| it.1)
    }
}

/// For a report of the opening element of a `next/script` element from a port of a `JSXOpeningElement` listener.
/// `inline-script-id` reports such an element from a `JSXElement` listener. ESLint calls that before the listeners of
/// the opening element, which has the same span if the element is self-closing.
pub(crate) fn after_element_listeners<'a>(report: Report<'a>, jsx: Jsx<'a>) -> Report<'a> {
    if jsx.is_self_closing() {
        report.by_selector()
    } else {
        report
    }
}

/// `filename.split('pages', 2)[1]`. `None` is its `undefined`. The path has `/` on Windows too, so the rules do with
/// it what the package does on POSIX. On Windows the package mixes `path.sep` and `/`, and differs.
pub(crate) fn after_pages(file_path: &[u8]) -> Option<&[u8]> {
    strings::split(file_path, b"pages").nth(1)
}

/// The last piece of `filename.split('pages')`: the whole path if it has no `pages`.
pub(crate) fn after_last_pages(file_path: &[u8]) -> &[u8] {
    strings::rsplit_once(file_path, b"pages").map_or(file_path, |it| it.1)
}

/// [`after_pages`] of a file that two rules take for the custom document:
/// `name.startsWith('_document') || (dir === '/_document' && name === 'index')`, of `path.parse` of it.
pub(crate) fn document_after_pages(file_path: &[u8]) -> Option<&[u8]> {
    let document = after_pages(file_path)?;
    let parsed = parse_posix(document);
    (parsed.name.starts_with(b"_document")
        || parsed.dir == b"/_document" && parsed.name == b"index")
        .then_some(document)
}
