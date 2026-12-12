use bun_lint::prelude::*;

/// Disallow lexical declarations in case clauses.
pub struct NoCaseDeclarations;

const ADD_BRACKETS: &Message = &Message::new("addBrackets", "Add {} brackets around the case block.");
const UNEXPECTED: &Message =
    &Message::new("unexpected", "Unexpected lexical declaration in case block.");

fn is_lexical_declaration(statement: Stmt) -> bool {
    match statement.kind() {
        // Without a body it's a `TSDeclareFunction`, which oxc doesn't have.
        StmtKind::Fn(func) => func.has_body() || statement.file().language().is_oxlint(),
        StmtKind::Class(_) => true,
        StmtKind::Var(declarations) => {
            declarations.first().is_some_and(|it| it.var_kind() != VarKind::Var)
        }
        _ => false,
    }
}

/// Where oxlint reports: as many bytes from the start as the length of `function`, `class`, `let`, `const`, `using` or
/// `await using`.
fn keyword(statement: Stmt) -> Span {
    let whole = statement.span();
    let len = match statement.kind() {
        StmtKind::Fn(_) => 8,
        StmtKind::Var(declarations) => match declarations.first().map(|it| (it.var_kind(), it.span().start)) {
            Some((VarKind::Let, _)) => 3,
            Some((VarKind::AwaitUsing, first)) => {
                statement.file().slice(Span::new(whole.start, first)).trim_ascii_end().len() as u32
            }
            _ => 5,
        },
        _ => 5,
    };
    Span::new(whole.start, whole.start + len)
}

impl Rule for NoCaseDeclarations {
    const META: Meta = Meta::eslint("no-case-declarations", Kind::Suggestion)
        .has_suggestions()
        .recommended()
        .hints();
    const ON: On = On::new().cases();
    no_state!();

    fn new(_: &Options) -> Self {
        NoCaseDeclarations
    }

    fn case<'a>(&self, case: Case<'a>, cx: &mut Cx<'a, Self>) {
        let body = case.body();
        for statement in body {
            if !is_lexical_declaration(statement) {
                continue;
            }
            let report_span = if cx.language().is_oxlint() { keyword(statement) } else { statement.span() };
            let report = cx.report(report_span, UNEXPECTED).hint("Every case can see it. Wrap this case in { }.");
            report.suggest_behavior_change(ADD_BRACKETS, &[], |fixer| {
                Some([
                    fixer.insert_before(body.first()?, "{ "),
                    fixer.insert_after(body.last()?, " }"),
                ])
            });
        }
    }
}
