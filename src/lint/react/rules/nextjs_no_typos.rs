use crate::nextjs::after_pages;
use bun_core::strings;
use bun_lint::paths::parse_posix;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use bun_lint_oxlint::text::best_match;

/// Detects common typos in Next.js data fetching function names.
pub struct NoTypos;

const NO_TYPOS: &Message = &Message::new("", "`{{typo}}` may be a typo. Did you mean `{{suggestion}}`?");
const CHANGE: &Message = &Message::new("", "Change `{{typo}}` to `{{suggestion}}`");
const PACKAGE_NO_TYPOS: &Message = &Message::new("", "{{name}} may be a typo. Did you mean {{option}}?");

const NEXTJS_DATA_FETCHING_FUNCTIONS: [&str; 3] = ["getStaticProps", "getStaticPaths", "getServerSideProps"];
const THRESHOLD: usize = 1;

/// True if the file is under the first `pages` directory in its path, but not in that directory's `api`.
fn is_page(file_path: &[u8]) -> bool {
    let mut components = strings::split(file_path, b"/").filter(|it| !matches!(*it, b"" | b"."));
    components.any(|it| it == b"pages") && components.next().is_some_and(|it| it != b"api")
}

/// The package's test of the path: something follows `pages`, in a directory that doesn't start with `/api`.
fn is_page_of_package(file_path: &[u8]) -> bool {
    after_pages(file_path).is_some_and(|page| !page.is_empty() && !parse_posix(page).dir.starts_with(b"/api"))
}

impl Rule for NoTypos {
    const META: Meta = Meta::plugin(Plugin::Nextjs, "no-typos", Kind::Problem)
        .has_suggestions()
        .oxlint_without_eslint()
        .package_declares(Kind::Problem);
    const ON: On = On::new().stmts(&[StmtTag::Var, StmtTag::Fn]);
    type State<'a> = ();

    fn new(_: &Options) -> Self {
        NoTypos
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        let is_page = match file.language().follows_package() {
            true => is_page_of_package(file.path()),
            false => is_page(file.path()),
        };
        is_page.then_some(())
    }

    fn stmt<'a>(&self, stmt: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        if !stmt.is_exported() || stmt.is_default_export() {
            return;
        }
        if cx.language().follows_package() {
            let Some(export) = stmt.export_span() else {
                return;
            };
            match stmt.kind() {
                StmtKind::Var(declarators) => {
                    for name in declarators.iter().filter_map(|it| it.pat().as_ident()) {
                        check_typos(export, name, cx);
                    }
                }
                // Without a body it's a `TSDeclareFunction`.
                StmtKind::Fn(func) if func.has_body() => {
                    if let Some(id) = func.name() {
                        check_typos(export, id.name(), cx);
                    }
                }
                _ => {}
            }
            return;
        }
        match stmt.kind() {
            StmtKind::Var(declarators) => {
                for id in declarators.iter().map(VarDecl::pat) {
                    if let Some(name) = id.as_ident() {
                        check_function_name(name, id.span(), cx);
                    }
                }
            }
            StmtKind::Fn(func) => {
                if let Some(id) = func.name() {
                    check_function_name(id.name(), id.span(), cx);
                }
            }
            _ => {}
        }
    }
}

fn check_function_name<'a>(name: Name<'a>, span: Span, cx: &Cx<'a, NoTypos>) {
    if let Some(suggestion) = best_match(name.bytes(), &NEXTJS_DATA_FETCHING_FUNCTIONS, THRESHOLD) {
        let data = [("typo", name.bytes()), ("suggestion", suggestion.as_bytes())];
        let report = cx.report(span, NO_TYPOS).data("typo", name).data("suggestion", suggestion);
        report.suggest_with(CHANGE, &data, |fixer| fixer.replace(span, suggestion));
    }
}

/// `minDistance`, which counts in UTF-16 code units.
fn min_distance(option: &str, name: &[u8]) -> usize {
    // Each character is its first byte, twice if it takes two code units. Only for ASCII is that a byte of `option`.
    let units = name.iter().copied().filter(|it| it & 0xC0 != 0x80);
    let units = units.flat_map(|it| std::iter::repeat_n(it, if it >= 0xF0 { 2 } else { 1 }));
    strings::edit_distance(units, option.as_bytes())
}

/// `checkTypos`
fn check_typos<'a>(export: Span, name: Name<'a>, cx: &Cx<'a, NoTypos>) {
    if name.is_any(&NEXTJS_DATA_FETCHING_FUNCTIONS) {
        return;
    }
    let length = strings::wtf8_len_utf16(name.bytes()) as usize;
    let potential_typos = NEXTJS_DATA_FETCHING_FUNCTIONS.iter().filter_map(|option| {
        let distance = (option.len().abs_diff(length) <= THRESHOLD).then(|| min_distance(option, name.bytes()))?;
        (distance <= THRESHOLD && distance > 0).then_some((*option, distance))
    });
    if let Some((option, _)) = potential_typos.min_by_key(|it| it.1) {
        cx.report(export, PACKAGE_NO_TYPOS).data("name", name).data("option", option);
    }
}
