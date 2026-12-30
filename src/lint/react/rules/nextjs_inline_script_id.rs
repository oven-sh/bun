use crate::nextjs::{ImportedName, elements_named, first_specifier};
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Enforces that all `next/script` components with inline content or `dangerouslySetInnerHTML` must have an `id` prop.
pub struct InlineScriptId;

const INLINE_SCRIPT_ID: &Message =
    &Message::new("", "`next/script` components with inline content must specify an `id` attribute.");
const PACKAGE_INLINE_SCRIPT_ID: &Message = &Message::new(
    "",
    "`next/script` components with inline content must specify an `id` attribute. See: https://nextjs.org/docs/messages/inline-script-id",
);

impl Rule for InlineScriptId {
    const META: Meta = Meta::plugin(Plugin::Nextjs, "inline-script-id", Kind::Problem).oxlint_without_eslint();
    const ON: On = On::new().exprs(&[ExprTag::Jsx]).stmts(&[StmtTag::Import]);
    /// The package's `nextScriptImportName`.
    type State<'a> = ImportedName<'a>;

    fn new(_: &Options) -> Self {
        InlineScriptId
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        match file.language().follows_package() {
            true => On::new().exprs(&[ExprTag::Jsx]),
            false => On::new().stmts(&[StmtTag::Import]),
        }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<ImportedName<'a>> {
        if !file.mentions("next/script") {
            return None;
        }
        if file.language().follows_package() {
            let names = ImportedName::of(file, "next/script", first_specifier);
            return (!names.is_empty()).then_some(names);
        }
        file.has_exprs([ExprTag::Jsx]).then(ImportedName::default)
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let ExprKind::Jsx(jsx) = e.kind() else {
            return;
        };
        let name = jsx.tag().and_then(Expr::as_ident);
        if name.is_none() || name != cx.state.at(e.span().start) {
            return;
        }
        if let Some(props) = package_prop_names(jsx)
            && !props.has_id
            && (props.has_dangerously_set_inner_html || jsx.children_with_whitespace().next().is_some())
        {
            cx.report(e, PACKAGE_INLINE_SCRIPT_ID);
        }
    }

    fn stmt<'a>(&self, stmt: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        let StmtKind::Import(import) = stmt.kind() else {
            return;
        };
        let Some(local) = import.default().filter(|_| import.spec().is("next/script")) else {
            return;
        };
        for (name, jsx) in elements_named(import, local) {
            if let Some(props) = prop_names(jsx)
                && !props.has_id
                && (props.has_dangerously_set_inner_html || jsx.children_with_whitespace().next().is_some())
            {
                cx.report(name, INLINE_SCRIPT_ID);
            }
        }
    }
}

#[derive(Default)]
struct PropNames {
    has_id: bool,
    has_dangerously_set_inner_html: bool,
}

impl PropNames {
    fn insert(&mut self, key: Option<Key>) {
        if let Some(KeyKind::Ident(name)) = key.map(Key::kind) {
            self.has_id |= name.is("id");
            self.has_dangerously_set_inner_html |= name.is("dangerouslySetInnerHTML");
        }
    }
}

/// Returns `None` if anything other than an object literal is spread.
fn prop_names(jsx: Jsx) -> Option<PropNames> {
    let mut names = PropNames::default();
    for attribute in jsx.attrs() {
        if attribute.kind() != PropKind::Spread {
            names.insert(attribute.key());
            continue;
        }
        let ExprKind::Object(properties) = attribute.value()?.kind() else {
            return None;
        };
        properties.iter().for_each(|it| names.insert(it.key()));
    }
    Some(names)
}

/// The package's `attributeNames`. Of a spread object literal it has each `property.key.name`, which a computed key
/// that is an identifier has too. `None` if anything other than an object literal is spread.
fn package_prop_names(jsx: Jsx) -> Option<PropNames> {
    let mut names = PropNames::default();
    for attribute in jsx.attrs() {
        if attribute.kind() != PropKind::Spread {
            names.insert(attribute.key());
            continue;
        }
        let ExprKind::Object(properties) = attribute.value()?.kind() else {
            return None;
        };
        for property in properties {
            match property.computed_key().and_then(Expr::as_ident) {
                Some(name) => {
                    names.has_id |= name.is("id");
                    names.has_dangerously_set_inner_html |= name.is("dangerouslySetInnerHTML");
                }
                // Upstream throws for a property that is itself a spread.
                None if property.kind() == PropKind::Spread => return None,
                None => names.insert(property.key()),
            }
        }
    }
    Some(names)
}
