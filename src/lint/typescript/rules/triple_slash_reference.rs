use bun_core::strings;
use bun_lint::prelude::*;

#[derive(Copy, Clone, PartialEq, Eq)]
enum Policy {
    Always,
    Never,
    PreferImport,
}

impl Policy {
    fn of(option: Option<&str>, default: Policy) -> Policy {
        match option {
            Some("always") => Policy::Always,
            Some("never") => Policy::Never,
            Some("prefer-import") => Policy::PreferImport,
            _ => default,
        }
    }
}

/// Disallow certain triple slash directives in favor of ES6-style import declarations.
pub struct TripleSlashReference {
    lib: Policy,
    path: Policy,
    types: Policy,
}

const TRIPLE_SLASH_REFERENCE: &Message = &Message::new(
    "tripleSlashReference",
    "Do not use a triple slash reference for {{module}}, use `import` style instead.",
);

/// A `/// <reference .. />` that isn't unconditionally allowed.
pub struct Directive<'a> {
    comment: Token<'a>,
    module: &'a [u8],
    policy: Policy,
}

/// `attribute` starts at the quote. In oxlint's message, the module in `'a'` still has the quotes.
fn module_for_oxlint(attribute: &[u8]) -> Option<&[u8]> {
    let (&quote, rest) = attribute.split_first()?;
    let end = strings::index_of_char_usize(rest, quote)?;
    match quote {
        b'\'' => attribute.get(..end + 2),
        _ => rest.get(..end),
    }
}

impl TripleSlashReference {
    /// `/^\/\s*<reference\s*(types|path|lib)\s*=\s*["|'](.*)["|']/`. Returns the policy for the
    /// first group, and the second group.
    fn parse<'a>(&self, value: &'a [u8], is_oxlint: bool) -> Option<(Policy, &'a [u8])> {
        let rest = strings::trim_js_whitespace_start(value.strip_prefix(b"/")?);
        let rest = strings::trim_js_whitespace_start(rest.strip_prefix(b"<reference")?);
        let (policy, rest) = if let Some(rest) = rest.strip_prefix(b"types") {
            (self.types, rest)
        } else if let Some(rest) = rest.strip_prefix(b"path") {
            (self.path, rest)
        } else {
            (self.lib, rest.strip_prefix(b"lib")?)
        };
        let rest = strings::trim_js_whitespace_start(strings::trim_js_whitespace_start(rest).strip_prefix(b"=")?);
        let value = rest;
        let (b'"' | b'|' | b'\'', rest) = rest.split_first()? else {
            return None;
        };
        if is_oxlint {
            return Some((policy, module_for_oxlint(value)?));
        }
        Some((policy, rest.get(..strings::last_index_of_any(rest, b"\"|'")?)?))
    }

    fn check_import<'a>(&self, stmt: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        let source = match stmt.kind() {
            StmtKind::Import(import) => import.spec(),
            StmtKind::ImportEquals(import) => match import.target() {
                ImportEqualsTarget::Require(Some(source)) => source,
                _ => return,
            },
            _ => return,
        };
        // oxlint ignores an import in a `declare module`.
        let is_ignored = cx.language().is_oxlint() && !matches!(stmt.parent(), Node::File(_));
        if is_ignored {
            return;
        }
        let report = |directive: &Directive<'a>| {
            cx.report(directive.comment, TRIPLE_SLASH_REFERENCE).data("module", directive.module);
        };
        cx.state.iter().filter(|it| it.policy == Policy::PreferImport && source == it.module).for_each(report);
    }
}

impl Rule for TripleSlashReference {
    const META: Meta = Meta::typescript("triple-slash-reference", Kind::Suggestion).recommended();
    const ON: On = On::new().stmts(&[StmtTag::Import, StmtTag::ImportEquals]).finish();
    type State<'a> = Vec<Directive<'a>>;

    fn new(options: &Options) -> Self {
        let object = options.object(0);
        TripleSlashReference {
            lib: Policy::of(object.str("lib"), Policy::Always),
            path: Policy::of(object.str("path"), Policy::Never),
            types: Policy::of(object.str("types"), Policy::PreferImport),
        }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<Self::State<'a>> {
        let mut directives = Vec::new();
        let program = file.program_span();
        if !strings::contains(file.slice(Span::before(0, program)), b"<reference") {
            return None;
        }
        for comment in file.comments_before(program) {
            if comment.kind() == TokenKind::Line
                && let Some((policy, module)) = self.parse(comment.comment_value(), file.language().is_oxlint())
                && policy != Policy::Always
            {
                directives.push(Directive {
                    comment,
                    module,
                    policy,
                });
            }
        }
        (!directives.is_empty()).then_some(directives)
    }

    fn stmt<'a>(&self, stmt: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        self.check_import(stmt, cx);
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        for directive in &cx.state {
            if directive.policy == Policy::Never {
                cx.report(directive.comment, TRIPLE_SLASH_REFERENCE)
                    .data("module", directive.module);
            }
        }
    }
}
