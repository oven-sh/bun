use bun_lint::linter::globals::Meaning;
use bun_lint::linter::globals::config_globals_in_order;
use bun_lint::prelude::*;
use bun_lint::source::ByName;
use bun_lint_oxlint::hash_order::UnresolvedOrder;
use std::cell::OnceCell;

/// Disallow the use of undeclared variables unless mentioned in `/*global */` comments.
pub struct NoUndef {
    considers_typeof: bool,
}

const UNDEF: &Message = &Message::new("undef", "'{{name}}' is not defined.");

/// ESLint's `hasTypeOfOperator`.
fn has_typeof_operator(reference: Reference) -> bool {
    matches!(
        reference.expr().map(Expr::parent),
        Some(Node::Expr(parent)) if parent.unary_op() == Some(UnOp::Typeof)
    )
}

/// Globals that `bun test` defines in test files.
const BUN_TEST_GLOBALS: [&str; 12] = [
    "afterAll",
    "afterEach",
    "beforeAll",
    "beforeEach",
    "describe",
    "expect",
    "it",
    "jest",
    "mock",
    "spyOn",
    "test",
    "vi",
];

fn hint<'g>(reference: Reference, closest_global: impl FnOnce() -> Option<&'g [u8]>) -> String {
    let name = reference.name();
    if name.is_any(&BUN_TEST_GLOBALS) {
        return "With bun test, import it from \"bun:test\".".to_owned();
    }
    let declared = reference
        .scope()
        .chain()
        .flat_map(Scope::symbols)
        .map(|it| it.name().bytes());
    match text::spelling_suggestion(name.bytes(), declared.chain(closest_global())) {
        Some(close) => format!("Did you mean \"{}\"?", bstr::BStr::new(close)),
        None => {
            "If it's a global, declare it in [lint.globals] in bunfig.toml.".to_owned()
        }
    }
}

impl Rule for NoUndef {
    const META: Meta = Meta::eslint("no-undef", Kind::Problem)
        .recommended()
        .reports_at_the_end()
        .hints();
    const ON: On = On::new().finish();
    no_state!();

    fn new(options: &Options) -> Self {
        NoUndef {
            considers_typeof: options.object(0).bool_or("typeof", false),
        }
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        // oxlint doesn't report a name that may refer to a type. And in oxc, only an expression and the `a` of
        // `export { a }` reference a variable, not the `a` of `import b = a.c`, `export as namespace a`, `a is T` or
        // `<a:b />`.
        let is_oxlint = cx.language().is_oxlint();
        let is_not_a_reference_in_oxc = |it: Reference| match it.expr() {
            None => !matches!(it.node(), Node::ExportSpec(_)),
            // The `a` of `export default a` can be a type, in JavaScript too.
            Some(e) => {
                !e.is_parenthesized()
                    && matches!(e.parent(), Node::Stmt(it) if it.tag() == StmtTag::ExportDefault)
            }
        };
        let file = cx.file();
        // Bit flags: a name's global variable can be used as a value, and as a type.
        let (for_value, for_type) = (1, 2);
        let mut globals: ByName<u8> = ByName::default();
        // With no config file, a name that the file tests with `typeof` isn't reported anywhere in it. The author knows
        // it may be missing: `if (typeof define === "function" && define.amd) define(factory);`
        let trusts_typeof = cx.language().has_no_foreign_config() && !self.considers_typeof;
        let tested: OnceCell<Vec<Name>> = OnceCell::new();
        let names_with_typeof = || {
            file.unresolved_references()
                .filter(|it| has_typeof_operator(*it))
                .map(|it| it.name())
                .collect()
        };
        let mut found: Vec<Reference> = Vec::new();
        for reference in file.unresolved_references() {
            let is_in_parentheses = || reference.expr().is_some_and(Expr::is_parenthesized);
            if is_oxlint
                && (reference.is_type() && !is_in_parentheses()
                    || is_not_a_reference_in_oxc(reference))
                || !self.considers_typeof && has_typeof_operator(reference)
            {
                continue;
            }
            let name = reference.name();
            let global = globals.get_or_insert_with(name, || match file.global_named(name) {
                Some(global) => {
                    (u8::from(global.accepts(Meaning::Value)) * for_value)
                        | (u8::from(global.accepts(Meaning::Type)) * for_type)
                }
                None => 0,
            });
            // `reference.global().is_some()`
            if reference.is_value() && global & for_value != 0
                || reference.is_type() && global & for_type != 0
            {
                continue;
            }
            if file.is_declared_by_types(name.bytes())
                || trusts_typeof && tested.get_or_init(names_with_typeof).contains(&name)
            {
                continue;
            }
            found.push(reference);
        }
        // oxlint's rule iterates over oxc's table of unresolved references, name by name.
        if is_oxlint && found.len() > 1 {
            let order = UnresolvedOrder::new(file);
            // The sort is stable, so references to the same name stay in source order.
            utils::sort::sort_by_cached_key(&mut found, |it| order.rank(it.name()));
        }
        let (all_globals, mut closest) = (OnceCell::new(), ByName::default());
        for reference in found {
            let name = reference.name();
            let closest_global = || {
                let all = all_globals.get_or_init(|| config_globals_in_order(file.language()));
                let on = all.iter().filter(|it| it.1 != Global::Off);
                text::spelling_suggestion(name.bytes(), on.map(|it| &*it.0))
            };
            let closest_global = || closest.get_or_insert_with(name, closest_global);
            cx.report(reference, UNDEF)
                .data("name", name)
                .hint_with(|| Some(hint(reference, closest_global)));
        }
    }
}
