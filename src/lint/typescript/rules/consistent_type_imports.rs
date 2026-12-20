use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::utils::ast_utils::{is_closing_brace_token, is_comma_token, is_opening_brace_token};
use bun_lint::utils::oxlint::AmbientAncestors;
use bun_lint::utils::ts_utils::format_word_list;
use rustc_hash::FxHashMap;
use std::cell::OnceCell;

/// Enforce consistent usage of type imports.
pub struct ConsistentTypeImports {
    disallow_type_annotations: bool,
    /// True if `fixStyle` is `"inline-type-imports"`, not `"separate-type-imports"`.
    fixes_inline: bool,
    /// True if `prefer` is `"type-imports"`, not `"no-type-imports"`.
    prefers_type_imports: bool,
}

const AVOID_IMPORT_TYPE: &Message = &Message::new(
    "avoidImportType",
    "Use an `import` instead of an `import type`.",
);
const NO_IMPORT_TYPE_ANNOTATIONS: &Message = &Message::new(
    "noImportTypeAnnotations",
    "`import()` type annotations are forbidden.",
);
const SOME_IMPORTS_ARE_ONLY_TYPES: &Message = &Message::new(
    "someImportsAreOnlyTypes",
    "Imports {{typeImports}} are only used as type.",
);
const TYPE_OVER_VALUE: &Message = &Message::new(
    "typeOverValue",
    "All imports in the declaration are only used as types. Use `import type`.",
);

#[derive(Default)]
pub struct State<'a> {
    imports: Vec<Import<'a>>,
    /// True if there's a decorator in a file that has `experimentalDecorators` and `emitDecoratorMetadata` on. A type
    /// next to it may then be needed as a value.
    has_decorator_metadata: bool,
}

/// An `ImportDefaultSpecifier`, an `ImportNamespaceSpecifier` or an `ImportSpecifier`.
#[derive(Copy, Clone, PartialEq)]
enum Specifier<'a> {
    Default(Import<'a>),
    Namespace(Import<'a>),
    Named(ImportSpec<'a>),
}

impl<'a> Specifier<'a> {
    fn local(self) -> Option<Ident<'a>> {
        match self {
            Specifier::Default(import) => import.default(),
            Specifier::Namespace(import) => import.namespace(),
            Specifier::Named(spec) => Some(spec.local()),
        }
    }
}

/// `node.specifiers`
fn specifiers_of<'a>(import: Import<'a>) -> impl Iterator<Item = Specifier<'a>> {
    let default = import.default().map(|_| Specifier::Default(import));
    let namespace = import.namespace().map(|_| Specifier::Namespace(import));
    default
        .into_iter()
        .chain(namespace)
        .chain(import.named().iter().map(Specifier::Named))
}

/// oxlint doesn't know what JSX compiles to, so it treats `import React` and `import * as React` as values JSX needs,
/// in any kind of file.
fn oxlint_treats_as_jsx_factory(file: &File, specifier: Specifier) -> bool {
    file.language().is_oxlint()
        && !matches!(specifier, Specifier::Named(_))
        && specifier.local().is_some_and(|it| it.name().is("React"))
}

/// True if JSX in this file may compile to a call of the function that `specifier` imports: the one that a `@jsx` or
/// `@jsxFrag` comment names, and `h` or `Fragment`, which tsconfig.json usually names if it isn't `React`. Without the
/// import there would be nothing to call.
fn may_be_jsx_factory<'a>(file: &'a File<'a>, specifier: Specifier<'a>) -> bool {
    let Some(name) = specifier.local().map(Ident::name) else {
        return false;
    };
    let is_named_by_comment = || {
        file.comments().any(|comment| {
            [&b"@jsx"[..], b"@jsxFrag"].iter().any(|tag| {
                let mut words = comment
                    .comment_value()
                    .split(u8::is_ascii_whitespace)
                    .skip_while(|it| it != tag)
                    .skip(1);
                words
                    .find(|it| !it.is_empty())
                    .is_some_and(|it| strings::split(it, b".").next() == Some(name.bytes()))
            })
        })
    };
    file.has_exprs([ExprTag::Jsx]) && (name.is_any(&["h", "Fragment"]) || is_named_by_comment())
}

/// What's known about all the imports from one module.
#[derive(Default)]
struct SourceImports<'a> {
    /// The first `import type` with only named imports.
    type_only_named_import: Option<Import<'a>>,
    /// The first value import with only named imports, or else with a default import.
    value_import: Option<Import<'a>>,
    /// The first value import with only named imports.
    value_only_named_import: Option<Import<'a>>,
}

/// `imports` holds all of the file's imports, in source order.
fn source_imports<'a>(imports: &[Import<'a>]) -> FxHashMap<Name<'a>, SourceImports<'a>> {
    let mut sources: FxHashMap<Name<'a>, SourceImports<'a>> = FxHashMap::default();
    for &import in imports {
        let source_imports = sources.entry(import.spec()).or_default();
        let has_only_named = import.default().is_none() && import.namespace().is_none();
        if import.is_type_only() {
            if has_only_named {
                source_imports.type_only_named_import.get_or_insert(import);
            }
        } else if source_imports.value_only_named_import.is_none()
            && has_only_named
            && !import.named().is_empty()
        {
            source_imports.value_only_named_import = Some(import);
            source_imports.value_import = Some(import);
        } else if import.default().is_some() {
            source_imports.value_import.get_or_insert(import);
        }
    }
    sources
}

/// A value import with some specifiers that are only used as types.
struct ReportValueImport<'a> {
    import: Import<'a>,
    /// At least one, in source order.
    type_specifiers: Vec<Specifier<'a>>,
    has_value_or_unused_specifiers: bool,
}

impl<'a> ReportValueImport<'a> {
    /// `specifier` must belong to this import.
    fn is_type(&self, specifier: Specifier<'a>) -> bool {
        let start = |it: &Specifier<'a>| it.local().map(|it| it.span().start);
        self.type_specifiers
            .binary_search_by_key(&start(&specifier), start)
            .is_ok()
    }
}

fn concat(parts: &[&[u8]]) -> Vec<u8> {
    parts.concat()
}

fn import_keyword(import: Import) -> Span {
    let start = import.span().start;
    Span::new(start, start + "import".len() as u32)
}

/// `node.attributes.length > 0`
fn has_attributes(import: Import) -> bool {
    (import.stmt().import_attributes()).is_some_and(|attributes| !attributes.entries().is_empty())
}

/// oxc's `in_ambient_context`, inside `class`.
fn oxlint_is_ambient(class: Class) -> bool {
    class.file().is_declaration_file()
        || class.flags().contains(Flags::AMBIENT)
        || AmbientAncestors::default().has_ambient_typescript_ancestor(class.into())
}

/// True if an `import type` would be enough for `reference`.
fn is_type_only_use(reference: Reference) -> bool {
    if !reference.is_value() {
        return reference.is_type();
    }
    // `export { Type }`, `export default Type` and `export = Type` keep the kind of the import.
    if reference.is_type() {
        return false;
    }
    let Some(mut child) = reference.expr() else {
        return false;
    };
    let is_oxlint = child.file().language().is_oxlint();
    loop {
        match child.parent() {
            // `typeof foo.bar`
            Node::Type(ty) => return ty.tag() == TypeTag::Typeof,
            // `{ [foo.bar]: string }`. For oxlint also `{ [foo.bar](): string }`, and a class member whose key is never
            // evaluated.
            Node::Member(member) => {
                return matches!(member.key().map(Key::kind), Some(KeyKind::Computed(key)) if key == child)
                    && match member.parent() {
                        Node::Class(class) => {
                            is_oxlint
                                && (member.flags().intersects(Flags::ABSTRACT | Flags::AMBIENT)
                                    || oxlint_is_ambient(class))
                        }
                        _ => is_oxlint || member.kind() == MemberKind::Property,
                    };
            }
            // `declare class A extends foo.bar {}`
            Node::Class(class) => {
                return is_oxlint && class.extends() == Some(child) && oxlint_is_ambient(class);
            }
            Node::Expr(parent) => match parent.kind() {
                ExprKind::Call(call) if is_oxlint && call.callee() == child => child = parent,
                ExprKind::Dot {
                    obj,
                    chain: Chain::No,
                    ..
                }
                | ExprKind::Index {
                    obj,
                    chain: Chain::No,
                    ..
                } if obj == child => child = parent,
                _ => return false,
            },
            _ => return false,
        }
    }
}

/// `import { type Foo }`: removes the `type`.
fn fix_remove_type_specifier_from_import_specifier<'a>(
    fixer: Fixer<'a>,
    spec: ImportSpec<'a>,
) -> Option<Fix> {
    let start = spec.span().start;
    let type_token = Span::new(start, start + "type".len() as u32);
    let after = fixer
        .file()
        .tokens_after(type_token)
        .with_comments()
        .next()?;
    Some(fixer.remove(Span::new(start, after.start())))
}

/// `import type Foo`: removes the `type`.
fn fix_remove_type_specifier_from_import_declaration<'a>(
    fixer: Fixer<'a>,
    import: Import<'a>,
) -> Option<Fix> {
    let file = fixer.file();
    let type_token = file
        .tokens_after(import_keyword(import))
        .next()
        .filter(|it| it.is("type"))?;
    let after = file.tokens_after(type_token).with_comments().next()?;
    Some(fixer.remove(Span::new(type_token.start(), after.start())))
}

/// Turns `import Foo` into `import type Foo`.
fn fix_insert_type_specifier_for_import_declaration<'a>(
    fixer: Fixer<'a>,
    import: Import<'a>,
    is_default_import: bool,
    fixes: &mut Vec<Fix>,
) -> Option<()> {
    let (file, import_token) = (fixer.file(), import_keyword(import));
    fixes.push(fixer.insert_after(import_token, " type"));
    if is_default_import {
        let source = import.stmt().module_specifier_span()?;
        // `import Foo, {} from 'foo'`
        let opening = file
            .tokens_between(import_token, source)
            .find(is_opening_brace_token);
        if let Some(opening) = opening {
            let comma = file.tokens_before(opening).find(is_comma_token)?;
            let closing = file
                .tokens_between(opening, source)
                .find(is_closing_brace_token)?;
            fixes.push(fixer.remove(Span::new(comma.start(), closing.end())));
            if specifiers_of(import).count() > 1 {
                let specifiers_text = file.slice(Span::new(comma.end(), closing.end()));
                let text = concat(&[
                    b"\nimport type",
                    specifiers_text,
                    b" from ",
                    file.slice(source),
                    b";",
                ]);
                fixes.push(fixer.insert_after(import.stmt(), text));
            }
        }
    }
    // Not `import type { type T }`.
    for spec in import.named() {
        if spec.is_type_only() {
            fixes.push(fix_remove_type_specifier_from_import_specifier(
                fixer, spec,
            )?);
        }
    }
    Some(())
}

/// Returns the range to remove in order to remove the specifiers from `first` to `last`, and the range of the text to
/// put between braces to import them.
fn get_named_specifier_ranges<'a>(
    file: &'a File<'a>,
    first: ImportSpec<'a>,
    last: ImportSpec<'a>,
) -> Option<(Span, Span)> {
    let all = first.import().named();
    let before = file.tokens_before(first).next()?;
    let after = file.tokens_after(last).next()?;
    let remove_start = match is_comma_token(&before) {
        true => before.start(),
        false => before.end(),
    };
    let is_first_or_last = all.first() == Some(first) || all.last() == Some(last);
    let remove_end = match is_first_or_last && is_comma_token(&after) {
        true => after.end(),
        false => last.span().end,
    };
    Some((
        Span::new(remove_start, remove_end),
        Span::new(before.end(), after.start()),
    ))
}

/// Returns the fixes that remove `subset`, which is in source order, from `import`'s named specifiers, and the text to
/// put between braces to import them.
fn get_fixes_named_specifiers<'a>(
    fixer: Fixer<'a>,
    import: Import<'a>,
    subset: &[ImportSpec<'a>],
) -> Option<(Vec<Fix>, Vec<u8>)> {
    let (file, all) = (fixer.file(), import.named());
    let mut removals = Vec::new();
    let mut texts: Vec<&[u8]> = Vec::new();
    if all.is_empty() {
        return Some((removals, Vec::new()));
    }
    if subset.len() == all.len() {
        // `import Foo, { Type1, Type2 } from 'foo'`: from the comma to the closing brace.
        let source = import.stmt().module_specifier_span()?;
        let opening = file
            .tokens_before(*subset.first()?)
            .find(is_opening_brace_token)?;
        let comma = file.tokens_before(opening).find(is_comma_token)?;
        let closing = file
            .tokens_between(opening, source)
            .find(is_closing_brace_token)?;
        removals.push(fixer.remove(Span::new(comma.start(), closing.end())));
        texts.push(file.slice(Span::new(opening.end(), closing.start())));
    } else {
        // Each run of adjacent specifiers.
        let mut groups: Vec<(ImportSpec, ImportSpec)> = Vec::new();
        let mut group: Option<(ImportSpec, ImportSpec)> = None;
        let mut subset = subset.iter().peekable();
        for spec in all {
            if subset.next_if_eq(&&spec).is_some() {
                group = Some((group.map_or(spec, |it| it.0), spec));
            } else {
                groups.extend(group.take());
            }
        }
        groups.extend(group);
        for (first, last) in groups {
            let (remove, text) = get_named_specifier_ranges(file, first, last)?;
            removals.push(fixer.remove(remove));
            texts.push(file.slice(text));
        }
    }
    Some((removals, texts.join(&b","[..])))
}

/// Turns `import type { Already } from 'foo'` into `import type { Already, Type1, Type2 } from 'foo'`.
fn fix_insert_named_specifiers_in_named_specifier_list<'a>(
    fixer: Fixer<'a>,
    target: Import<'a>,
    insert_text: &[u8],
) -> Option<Fix> {
    let (file, source) = (fixer.file(), target.stmt().module_specifier_span()?);
    let closing = file
        .tokens_between(import_keyword(target), source)
        .find(is_closing_brace_token)?;
    let before = file.tokens_before(closing).next()?;
    let separator: &[u8] = match is_comma_token(&before) || is_opening_brace_token(&before) {
        true => b"",
        false => b",",
    };
    Some(fixer.insert_before(closing, concat(&[separator, insert_text])))
}

/// Turns `import A, { B }` into `import A, { type B }`.
fn fix_inline_type_import_declaration<'a>(
    fixer: Fixer<'a>,
    report: &ReportValueImport<'a>,
    source_imports: &SourceImports<'a>,
    fixes: &mut Vec<Fix>,
) {
    let Some(value_import) = source_imports.value_import else {
        return;
    };
    if source_imports.value_only_named_import.is_none() && value_import.named().is_empty() {
        return;
    }
    for spec in report.import.named() {
        if report.is_type(Specifier::Named(spec)) {
            fixes.push(fixer.replace(spec, concat(&[b"type ", spec.text()])));
        }
    }
}

impl ConsistentTypeImports {
    fn fix_to_type_import_declaration<'a>(
        &self,
        fixer: Fixer<'a>,
        report: &ReportValueImport<'a>,
        source_imports: &SourceImports<'a>,
    ) -> Option<Vec<Fix>> {
        let (file, import) = (fixer.file(), report.import);
        let statement = import.stmt();
        let named = import.named();
        let has_namespace = import.namespace().is_some();
        let is_default_type = report.is_type(Specifier::Default(import));
        let is_named_type = |spec: ImportSpec<'a>| report.is_type(Specifier::Named(spec));
        let mut fixes = Vec::new();

        if has_namespace && import.default().is_none() {
            // `import * as types from 'foo'`
            if !has_attributes(import) {
                fix_insert_type_specifier_for_import_declaration(fixer, import, false, &mut fixes)?;
            }
            return Some(fixes);
        }
        if import.default().is_some() {
            if is_default_type && named.is_empty() && !has_namespace {
                // `import Type from 'foo'`
                fix_insert_type_specifier_for_import_declaration(fixer, import, true, &mut fixes)?;
                return Some(fixes);
            }
            if self.fixes_inline && !is_default_type && !named.is_empty() && !has_namespace {
                // `import AValue, { BValue, Type1, Type2 } from 'foo'`
                fix_inline_type_import_declaration(fixer, report, source_imports, &mut fixes);
                return Some(fixes);
            }
        } else if !has_namespace {
            if self.fixes_inline && named.iter().any(is_named_type) {
                // `import { AValue, Type1, Type2 } from 'foo'`
                fix_inline_type_import_declaration(fixer, report, source_imports, &mut fixes);
                return Some(fixes);
            }
            if named.iter().all(is_named_type) {
                // `import { Type1, Type2 } from 'foo'`
                fix_insert_type_specifier_for_import_declaration(fixer, import, false, &mut fixes)?;
                return Some(fixes);
            }
        }

        let source_text = file.slice(statement.module_specifier_span()?);
        let type_named: Vec<ImportSpec> =
            named.iter().filter(|spec| is_named_type(*spec)).collect();
        let (remove_type_named, type_named_text) =
            get_fixes_named_specifiers(fixer, import, &type_named)?;
        let mut after_fixes = Vec::new();
        if !type_named.is_empty() {
            if let Some(target) = source_imports.type_only_named_import {
                let insert = fix_insert_named_specifiers_in_named_specifier_list(
                    fixer,
                    target,
                    &type_named_text,
                )?;
                if target.span().end <= statement.span().start {
                    fixes.push(insert);
                } else {
                    after_fixes.push(insert);
                }
            } else if self.fixes_inline {
                // A default type import and named type imports can't share a declaration.
                let mut text = b"import {".to_vec();
                for (i, spec) in type_named.iter().enumerate() {
                    if i > 0 {
                        text.extend_from_slice(b", ");
                    }
                    text.extend_from_slice(b"type ");
                    text.extend_from_slice(spec.text());
                }
                text.extend_from_slice(&concat(&[b"} from ", source_text, b";\n"]));
                fixes.push(fixer.insert_before(statement, text));
            } else {
                let text = concat(&[
                    b"import type {",
                    &type_named_text,
                    b"} from ",
                    source_text,
                    b";\n",
                ]);
                fixes.push(fixer.insert_before(statement, text));
            }
        }

        let mut remove_type_namespace = None;
        if has_namespace && report.is_type(Specifier::Namespace(import)) {
            // `import Foo, * as Type from 'foo'`
            let namespace = import.namespace_span()?;
            let comma = file.tokens_before(namespace).find(is_comma_token)?;
            remove_type_namespace = Some(fixer.remove(Span::new(comma.start(), namespace.end)));
            let text = concat(&[
                b"import type ",
                file.slice(namespace),
                b" from ",
                source_text,
                b";\n",
            ]);
            fixes.push(fixer.insert_before(statement, text));
        }
        if is_default_type {
            let default = import.default()?.span();
            if report.type_specifiers.len() == specifiers_of(import).count() {
                fixes.push(fixer.insert_after(import_keyword(import), " type"));
            } else {
                // `import Type , { .. } from 'foo'`
                let comma = file.tokens_after(default).find(is_comma_token)?;
                let default_text = strings::trim_js_whitespace(
                    file.slice(Span::new(default.start, comma.start())),
                );
                let text = concat(&[
                    b"import type ",
                    default_text,
                    b" from ",
                    source_text,
                    b";\n",
                ]);
                fixes.push(fixer.insert_before(statement, text));
                let after = file.tokens_after(comma).with_comments().next()?;
                fixes.push(fixer.remove(Span::new(default.start, after.start())));
            }
        }
        fixes.extend(remove_type_named);
        fixes.extend(remove_type_namespace);
        fixes.extend(after_fixes);
        Some(fixes)
    }

    fn check_imports<'a>(&self, cx: &mut Cx<'a, Self>) {
        if cx.state.has_decorator_metadata {
            return;
        }
        let mut imports = std::mem::take(&mut cx.state.imports);
        utils::sort::sort_unstable_by_key(&mut imports, |import| import.span().start);

        let mut reports: Vec<ReportValueImport<'a>> = Vec::new();
        let mut top_level_scope = None;
        // There's no `import type source a from "a"`.
        let can_be_type_only = |it: &&Import<'a>| !it.is_type_only() && !it.is_source_phase();
        for &import in imports.iter().filter(can_be_type_only) {
            let statement = import.stmt();
            let scope = match statement.parent() {
                Node::File(_) => {
                    *top_level_scope.get_or_insert_with(|| Node::Stmt(statement).scope())
                }
                _ => Node::Stmt(statement).scope(),
            };
            let mut type_specifiers = Vec::new();
            let mut has_value_or_unused_specifiers = false;
            for specifier in specifiers_of(import) {
                if matches!(specifier, Specifier::Named(spec) if spec.is_type_only()) {
                    continue;
                }
                let variable = specifier
                    .local()
                    .and_then(|local| scope.get_name(local.name()));
                let has_only_type_references = !oxlint_treats_as_jsx_factory(cx.file(), specifier)
                    && variable.is_some_and(|variable| {
                        let mut references = variable.references();
                        references.len() > 0 && references.all(is_type_only_use)
                    });
                match has_only_type_references {
                    true => type_specifiers.push(specifier),
                    false => has_value_or_unused_specifiers = true,
                }
            }
            if !type_specifiers.is_empty() {
                reports.push(ReportValueImport {
                    import,
                    type_specifiers,
                    has_value_or_unused_specifiers,
                });
            }
        }

        // Only needed by a fix.
        let sources = OnceCell::new();
        let fix = |fixer: Fixer<'a>, report: &ReportValueImport<'a>| {
            let source_imports = sources
                .get_or_init(|| source_imports(&imports))
                .get(&report.import.spec())?;
            self.fix_to_type_import_declaration(fixer, report, source_imports)
        };
        for report in &reports {
            let statement = report.import.stmt();
            let is_safe = || {
                !report
                    .type_specifiers
                    .iter()
                    .any(|it| may_be_jsx_factory(cx.file(), *it))
            };
            if report.has_value_or_unused_specifiers {
                let locals = report
                    .type_specifiers
                    .iter()
                    .filter_map(|specifier| specifier.local());
                let type_imports = match cx.language().tool() {
                    Tool::Oxlint => utils::oxlint::format_word_list(
                        &locals.map(|local| local.bytes()).collect::<Vec<_>>(),
                    ),
                    Tool::Eslint => {
                        let in_quotes = locals.map(|local| concat(&[b"\"", local.bytes(), b"\""]));
                        format_word_list(&in_quotes.collect::<Vec<_>>())
                    }
                };
                // oxlint's description of its fix.
                let (import, named) = (report.import, report.import.named());
                let adds_to_each = self.fixes_inline
                    && import.namespace().is_none()
                    && match import.default() {
                        Some(_) => !report.is_type(Specifier::Default(import)) && !named.is_empty(),
                        None => named.iter().any(|it| report.is_type(Specifier::Named(it))),
                    };
                let problem = cx
                    .report(statement, SOME_IMPORTS_ARE_ONLY_TYPES)
                    .at_the_end()
                    .data("typeImports", type_imports);
                let problem = match (cx.language().tool(), adds_to_each) {
                    (Tool::Eslint, _) => problem,
                    (Tool::Oxlint, true) => problem.help("Add type specifier to imported types"),
                    (Tool::Oxlint, false) => {
                        problem.help("Mark all type-only imports with the type specifier")
                    }
                };
                problem.fix_where_safe(is_safe, |fixer| fix(fixer, report));
            } else if !has_attributes(report.import) {
                cx.report(statement, TYPE_OVER_VALUE)
                    .at_the_end()
                    .fix_where_safe(is_safe, |fixer| fix(fixer, report));
            }
        }
    }
}

impl Rule for ConsistentTypeImports {
    const META: Meta = Meta::typescript("consistent-type-imports", Kind::Suggestion)
        .fixable(Fixable::Code)
        .uses_types();
    const ON: On = On::new()
        .stmts(&[StmtTag::Import])
        .types(&[TypeTag::Import])
        .classes()
        .members()
        .params()
        .import_specs()
        .finish();
    type State<'a> = State<'a>;

    fn new(options: &Options) -> Self {
        let option = options.object(0);
        ConsistentTypeImports {
            disallow_type_annotations: option.bool_or("disallowTypeAnnotations", true),
            fixes_inline: option.str("fixStyle") == Some("inline-type-imports"),
            prefers_type_imports: option.str("prefer") != Some("no-type-imports"),
        }
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        let mut on = On::new().stmts(&[StmtTag::Import]);
        if self.disallow_type_annotations {
            on = on.types(&[TypeTag::Import]);
        }

        if !self.prefers_type_imports {
            return on.import_specs();
        }

        // `parserOptions` only matter if there's no program to get the options from.
        let (experimental_decorators, emit_decorator_metadata) = match file.types() {
            Some(types) => {
                let options = types.compiler_options();
                (
                    options.experimental_decorators,
                    options.emit_decorator_metadata,
                )
            }
            // There's no config file to set these in, and the fix would remove imports that decorator metadata needs.
            None if file.language().has_no_foreign_config() => (true, true),
            None => (
                file.language().experimental_decorators,
                file.language().emit_decorator_metadata,
            ),
        };
        if experimental_decorators && emit_decorator_metadata {
            on = on.classes().members().params();
        }
        on.finish()
    }

    fn start<'a>(&self, _: &'a File<'a>) -> Option<State<'a>> {
        Some(State::default())
    }

    fn stmt<'a>(&self, statement: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        if !self.prefers_type_imports {
            if let Some(import) = statement.as_import()
                && import.is_type_only()
            {
                cx.report(statement, AVOID_IMPORT_TYPE)
                    .fix(|fixer| fix_remove_type_specifier_from_import_declaration(fixer, import));
            }
            return;
        }
        if let Some(import) = statement.as_import() {
            cx.state.imports.push(import);
        }
    }

    fn ty<'a>(&self, ty: TypeNode<'a>, cx: &mut Cx<'a, Self>) {
        if let Some(span) = ty.import_span() {
            cx.report(span, NO_IMPORT_TYPE_ANNOTATIONS).called_with(ty);
        }
    }

    fn class<'a>(&self, class: Class<'a>, cx: &mut Cx<'a, Self>) {
        cx.state.has_decorator_metadata |= class.decorators().next().is_some();
    }

    fn member<'a>(&self, member: Member<'a>, cx: &mut Cx<'a, Self>) {
        cx.state.has_decorator_metadata |= member.decorators().next().is_some();
    }

    fn param<'a>(&self, param: Param<'a>, cx: &mut Cx<'a, Self>) {
        cx.state.has_decorator_metadata |= param.decorators().next().is_some();
    }

    fn import_spec<'a>(&self, spec: ImportSpec<'a>, cx: &mut Cx<'a, Self>) {
        if spec.is_type_only() {
            cx.report(spec, AVOID_IMPORT_TYPE)
                .fix(|fixer| fix_remove_type_specifier_from_import_specifier(fixer, spec));
        }
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        self.check_imports(cx);
    }
}
