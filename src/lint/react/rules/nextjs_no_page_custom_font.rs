use crate::jsx::{as_jsx_element, get_jsx_attribute_name, get_string_literal_prop_value};
use crate::nextjs::{ImportedName, NodeAttributeValue, NodeAttributes, after_last_pages};
use bun_lint_oxlint::text::file_name;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use bun_lint::utils::ancestor_memo::AncestorMemo;
use bun_lint::utils::sort;
use rustc_hash::FxHashSet;
use smallvec::SmallVec;
use std::borrow::Cow;

/// Prevent page-only custom fonts.
pub struct NoPageCustomFont;

const NOT_ADDED_IN_DOCUMENT: &Message = &Message::new(
    "",
    "Custom fonts not added in `pages/_document.js` will only load for a single page. This is discouraged.",
);
const LINK_OUTSIDE_OF_HEAD: &Message = &Message::new(
    "",
    "Using `<link />` outside of `<Head>` will disable automatic font optimization. This is discouraged.",
);
const PACKAGE_NOT_ADDED_IN_DOCUMENT: &Message = &Message::new(
    "",
    "Custom fonts not added in `pages/_document.js` will only load for a single page. This is discouraged. See: https://nextjs.org/docs/messages/no-page-custom-font",
);
const PACKAGE_LINK_OUTSIDE_OF_HEAD: &Message = &Message::new(
    "",
    "Using `<link />` outside of `<Head>` will disable automatic font optimization. This is discouraged. See: https://nextjs.org/docs/messages/no-page-custom-font",
);

#[derive(Default)]
pub struct State<'a> {
    /// The `name` of each `export default name;`.
    default_exports: Option<FxHashSet<Name<'a>>>,
    /// Caches whether a node is inside the default export.
    in_export_default: AncestorMemo<'a, ()>,
}

impl Rule for NoPageCustomFont {
    const META: Meta = Meta::plugin(Plugin::Nextjs, "no-page-custom-font", Kind::Problem).oxlint_without_eslint();
    const ON: On = On::new().exprs(&[ExprTag::Jsx]).finish();
    type State<'a> = State<'a>;

    fn new(_: &Options) -> Self {
        NoPageCustomFont
    }

    /// What the package says about an element depends on the imports and the default export before it, so its
    /// elements are looked at in source order, at the end.
    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        match file.language().follows_package() {
            true => On::new().finish(),
            false => On::new().exprs(&[ExprTag::Jsx]),
        }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<State<'a>> {
        // The package does nothing in a file whose path ends with `pages`.
        let is_checked = || !file.language().follows_package() || !after_last_pages(file.path()).is_empty();
        (file.mentions("link") && is_checked()).then(State::default)
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        check_like_package(cx);
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(jsx) = as_jsx_element(e).filter(|it| it.tag().is_some_and(|name| name.is_ident("link"))) else {
            return;
        };
        let is_custom_font = jsx.attrs().iter().any(|it| {
            get_jsx_attribute_name(it).is_some_and(|name| name == b"href")
                && get_string_literal_prop_value(it).is_some_and(|href| href.starts_with(b"https://fonts.googleapis.com/css"))
        });
        if !is_custom_font {
            return;
        }
        if !file_name(cx.path()).starts_with(b"_document.") {
            cx.report(e, NOT_ADDED_IN_DOCUMENT);
        } else if !is_inside_export_default(e, &mut cx.state) {
            cx.report(e, LINK_OUTSIDE_OF_HEAD);
        }
    }
}

/// Returns the `a` in `const a = ..` if `e` is the whole initializer.
fn name_of_declarator(e: Expr<'_>) -> Option<Name<'_>> {
    match e.parent() {
        Node::VarDecl(declarator) if !e.is_parenthesized() => declarator.pat().as_ident(),
        _ => None,
    }
}

/// Returns the `name` of each `export default name;`.
fn default_exports<'a>(file: &'a File<'a>) -> FxHashSet<Name<'a>> {
    let exported = file.body().iter().filter_map(|stmt| match stmt.kind() {
        StmtKind::ExportDefault(id) if !id.is_parenthesized() => id.as_ident(),
        _ => None,
    });
    exported.collect()
}

fn is_inside_export_default<'a>(e: Expr<'a>, state: &mut State<'a>) -> bool {
    let default_exports = state.default_exports.get_or_insert_with(|| default_exports(e.file()));
    let is_default_export = |name: Name<'a>| default_exports.contains(&name);
    let is_export_default = |ancestor: Node<'a>| match ancestor {
        Node::Stmt(stmt) => stmt.tag() == StmtTag::ExportDefault || stmt.is_default_export(),
        Node::Func(func) => {
            let own = func.name().map(Ident::name);
            own.or_else(|| func.owner().as_expr().and_then(name_of_declarator)).is_some_and(is_default_export)
        }
        Node::Class(class) => {
            let own = class.name().map(Ident::name);
            own.or_else(|| class.owner().as_expr().and_then(name_of_declarator)).is_some_and(is_default_export)
        }
        _ => false,
    };
    state.in_export_default.find(Node::Expr(e), |_, parent| is_export_default(parent).then_some(())).is_some()
}

/// An `id` that the package's `isIdentifierMatch` compares. A pattern that isn't an identifier matches nothing, so it
/// isn't one of these.
#[derive(Clone, PartialEq, Eq)]
enum Id<'a> {
    Null,
    Identifier(Cow<'a, [u8]>),
}

impl<'a> Id<'a> {
    fn of(name: Option<Ident<'a>>) -> Id<'a> {
        name.map_or(Id::Null, |it| Id::Identifier(Cow::Borrowed(it.bytes())))
    }
}

/// The `type` of an `ExportDefaultDeclaration`'s `declaration`.
#[derive(Copy, Clone, PartialEq, Eq)]
enum DeclarationType {
    Function,
    Class,
    Other,
}

/// What the package's listeners have kept when ESLint gets to an element.
#[derive(Default)]
struct Visited<'a> {
    document_import_name: ImportedName<'a>,
    /// `None` is `undefined`.
    local_default_export_id: Option<Id<'a>>,
    export_declaration_type: Option<DeclarationType>,
}

impl<'a> Visited<'a> {
    /// `ExportDefaultDeclaration`
    fn visit(&mut self, stmt: Stmt<'a>) {
        match stmt.kind() {
            StmtKind::Fn(func) if func.has_body() => {
                self.export_declaration_type = Some(DeclarationType::Function);
                self.local_default_export_id = Some(Id::of(func.name()));
            }
            StmtKind::Class(class) => {
                self.export_declaration_type = Some(DeclarationType::Class);
                if self.extends_document(class, stmt.span().start) {
                    self.local_default_export_id = Some(Id::of(class.name()));
                }
            }
            _ => self.export_declaration_type = Some(DeclarationType::Other),
        }
    }

    /// `at`: where the node starts that ESLint is at.
    fn extends_document(&self, class: Class<'a>, at: u32) -> bool {
        let super_class = class.extends().and_then(Expr::as_ident);
        super_class.is_some() && super_class == self.document_import_name.at(at)
    }

    /// `parentComponent`: true if an ancestor of `e` passes for the default export.
    fn is_in_default_export(&self, e: Expr<'a>) -> bool {
        let named = |name: Name<'a>| Id::Identifier(Cow::Borrowed(name.bytes()));
        Node::Expr(e).ancestors().any(|ancestor| {
            if self.export_declaration_type == Some(DeclarationType::Class) {
                return matches!(ancestor, Node::Class(class)
                    if class.owner().as_stmt().is_some() && self.extends_document(class, e.span().start));
            }
            // The nodes that have an `id`. A method's function is a `FunctionExpression` without one.
            let (id, is_function_declaration) = match ancestor {
                Node::Func(func) => match func.kind() {
                    FnKind::Decl => (Id::of(func.name()), func.has_body()),
                    FnKind::Expr => (Id::of(func.name()), false),
                    FnKind::Arrow | FnKind::Method | FnKind::Getter | FnKind::Setter | FnKind::Constructor => {
                        (Id::Null, false)
                    }
                    _ => return false,
                },
                Node::Class(class) => (Id::of(class.name()), false),
                Node::VarDecl(declarator) => match declarator.pat().as_ident() {
                    Some(name) => (named(name), false),
                    None => return false,
                },
                Node::EnumMember(member) => match member.key().map(Key::kind) {
                    Some(KeyKind::Ident(name)) => (named(name), false),
                    _ => return false,
                },
                Node::Stmt(stmt) => match stmt.kind() {
                    StmtKind::Enum(declaration) => (Id::of(Some(declaration.name())), false),
                    // The `id` of `namespace A.B` is a `TSQualifiedName`.
                    StmtKind::Module(module) if module.nested().is_none() => match module.name() {
                        ModuleName::Ident(name) => (Id::of(Some(name)), false),
                        ModuleName::Global => (Id::Identifier(Cow::Borrowed(b"global")), false),
                        ModuleName::String(_) => return false,
                    },
                    _ => return false,
                },
                _ => return false,
            };
            (self.export_declaration_type != Some(DeclarationType::Function) || is_function_declaration)
                && Some(&id) == self.local_default_export_id.as_ref()
        })
    }
}

/// The default exports, in source order.
fn default_export_statements<'a>(file: &'a File<'a>) -> SmallVec<[Stmt<'a>; 4]> {
    let declarations = [StmtTag::Fn, StmtTag::Class, StmtTag::Interface].into_iter();
    let declarations = declarations.flat_map(|tag| file.stmts_of_kind(tag)).filter(|it| it.is_default_export());
    let expressions = file.stmts_of_kind(StmtTag::ExportDefault);
    let mut all: SmallVec<[_; 4]> = declarations.chain(expressions).collect();
    sort::sort_unstable_by_key(&mut all, |it| it.span().start);
    all
}

/// The identifier of the first `export default <identifier>` among the file's tokens.
fn first_default_export_identifier<'a>(file: &'a File<'a>) -> Option<Cow<'a, [u8]>> {
    let (mut export, mut default) = (None::<Token<'a>>, None::<Token<'a>>);
    for token in file.tokens() {
        if token.kind() == TokenKind::Identifier
            && export.is_some_and(|it| it.is_keyword("export"))
            && default.is_some_and(|it| it.is_keyword("default"))
        {
            return Some(token.decoded_value());
        }
        (export, default) = (default, Some(token));
    }
    None
}

fn check_like_package<'a>(cx: &Cx<'a, NoPageCustomFont>) {
    let file = cx.file();
    let is_link = |jsx: &Jsx<'a>| jsx.tag().is_some_and(|name| name.is_ident("link"));
    let link = |e: Expr<'a>| Some((e, as_jsx_element(e).filter(is_link)?));
    let mut links: SmallVec<[_; 4]> = file.exprs_of_kind(ExprTag::Jsx).filter_map(link).collect();
    if links.is_empty() {
        return;
    }
    sort::sort_unstable_by_key(&mut links, |it| it.0.span().start);
    let is_document = after_last_pages(file.path()).starts_with(b"/_document");
    let (mut visited, mut statements) = (Visited::default(), SmallVec::new());
    if is_document {
        visited.document_import_name = ImportedName::of(file, "next/document", Import::default);
        statements = default_export_statements(file);
    }
    let mut statements = statements.into_iter().peekable();
    let mut exported_by_tokens = None;
    for (e, jsx) in links {
        if is_document {
            while let Some(stmt) = statements.next_if(|it| it.span().start < e.span().start) {
                visited.visit(stmt);
            }
            // With no default export found yet, the package looks for one among the tokens of the whole file.
            if matches!(visited.local_default_export_id, None | Some(Id::Null))
                && let Some(name) = exported_by_tokens.get_or_insert_with(|| first_default_export_identifier(file))
            {
                visited.local_default_export_id = Some(Id::Identifier(name.clone()));
            }
            if visited.is_in_default_export(e) {
                continue;
            }
        }
        let Some(attributes) = NodeAttributes::new(jsx) else {
            continue;
        };
        if let NodeAttributeValue::String(href) = attributes.value("href")
            && href.starts_with(b"https://fonts.googleapis.com/css")
        {
            let message = if is_document { PACKAGE_LINK_OUTSIDE_OF_HEAD } else { PACKAGE_NOT_ADDED_IN_DOCUMENT };
            cx.report(jsx.opening_span(), message);
        }
    }
}
