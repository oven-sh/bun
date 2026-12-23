use crate::js::format::{format_ignorable_name, format_node, identifier};
use crate::js::print::import_declaration::{module_export_name, write_object};
use crate::prelude::*;
use crate::write;
use bun_lint::ast::{ClassKeyword, StandaloneSpecifier};

/// `export struct fro\u{6d} {}`: Prettier prints `export struct from {}`, a syntax error.
pub(crate) fn name_keeps_its_escapes<'a>(class: Class<'a>, parent: AstNodes<'a>) -> bool {
    class.keyword() == ClassKeyword::Struct
        && matches!(parent, AstNodes::ExportNamedDeclaration(_))
        && class.name().is_some_and(|it| it.name().is("from"))
}

/// Prettier also breaks the line in `export default struct⏎extends A {}`, a syntax error.
pub(crate) fn line_before_first_heritage_clause<'a>(class: Class<'a>) -> impl Format<'a> {
    format_with(
        move |f| match class.keyword() == ClassKeyword::Struct && class.name().is_none() {
            true => write!(f, space()),
            false => write!(f, soft_line_break_or_space()),
        },
    )
}

/// The ` defer` of `export defer`.
pub(crate) fn write_export_phase<'a>(statement: Stmt<'a>, f: &mut Formatter<'a>) {
    if let Some(phase) = import_phase_text(statement.export_phase()) {
        write!(f, [space(), phase]);
    }
}

/// The `standaloneSpecifiers` of Prettier's `printModuleSpecifiers`, and the comma after them. True if there are any.
pub(crate) fn write_standalone_specifiers<'a>(export: Export<'a>, f: &mut Formatter<'a>) -> bool {
    let mut has_any = false;
    for specifier in export.standalone_specifiers() {
        if has_any {
            write!(f, [",", space()]);
        }
        write_standalone_specifier(specifier, f);
        has_any = true;
    }
    if has_any && !export.grouped_specifiers().is_empty() {
        write!(f, [",", space()]);
    }
    has_any
}

/// Prettier's `printModuleSpecifier`
fn write_standalone_specifier<'a>(specifier: ExportSpec<'a>, f: &mut Formatter<'a>) {
    let (span, exported) = (specifier.span(), specifier.exported());
    let filter = match specifier.standalone() {
        Some(StandaloneSpecifier::FilteredNamespace(names)) => Some(names),
        Some(StandaloneSpecifier::Namespace) => None,
        Some(StandaloneSpecifier::Default) | None => {
            let node = AstNodes::ExportSpecifier(specifier);
            return format_node(node, f, |f| write_default_specifier(exported, f));
        }
    };
    format_ignorable_name(span, f, |f| {
        match filter {
            Some(names) => write_exports_filter(names.iter().map(|it| it.exported()), span, f),
            None => write!(f, "*"),
        }
        write!(f, [space(), "as", space(), module_export_name(exported)]);
    });
}

fn write_default_specifier<'a>(name: Ident<'a>, f: &mut Formatter<'a>) {
    match name.bytes() {
        // Prettier's `shouldEscapeIdentifier`
        b"async" => write!(f, r"asyn\u{63}"),
        // `export typ\u{65} from "a"`: Prettier prints `export type from "a"`, a syntax error in Flow.
        b"enum" | b"interface" | b"opaque" | b"type" if f.file().is_flow() => {
            f.write_source_line(name.span());
        }
        _ => write!(f, identifier(name)),
    }
}

struct FormatName<'a>(Ident<'a>);

impl Spanned for FormatName<'_> {
    fn span(&self) -> Span {
        self.0.span()
    }
}

impl<'a> Format<'a> for FormatName<'a> {
    fn fmt(&self, f: &mut Formatter<'a>) {
        write!(f, module_export_name(self.0));
    }
}

/// The `{ a, "b" }` that the namespace specifier at `specifier` starts with.
pub(crate) fn write_exports_filter<'a>(
    names: impl Iterator<Item = Ident<'a>> + Clone,
    specifier: Span,
    f: &mut Formatter<'a>,
) {
    match names.clone().next() {
        Some(first) => {
            let before_first = Span::before(specifier.start, first.span());
            let should_break = f.options().expand == Expand::Auto
                && f.source_text().has_newline_in_range(before_first);
            write_object(&names.map(FormatName), should_break, f);
        }
        None => write!(f, "{}"),
    }
}
