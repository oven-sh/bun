//! `bun test --coverage`. The text of a file says what there is to cover, and the code that runs only counts.

#![warn(unused_must_use)]

mod collector;
mod files;
mod filter;
mod format;
mod hints;
mod inline_map;
mod output;
mod positions;
mod report;
mod walk;

pub use collector::{Collector, CountedText, Loading, Transpiling};
pub use files::Origin;
pub use filter::Project;

use bun_ast::Loader;
use bun_ast::coverage::{MAX_COUNTERS, PlacesInFile};
use bun_removable_features::removable_definition;
use bun_sema::atom::Intern;
use bun_sema::hir::FileBuilder;
use bun_sema::resolve::ScriptKind;

fn language(loader: Loader) -> ScriptKind {
    match loader {
        Loader::Ts => ScriptKind::Ts,
        Loader::Tsx => ScriptKind::Tsx,
        _ => ScriptKind::Jsx,
    }
}

/// Only TypeScript refuses these, and the tree is complete.
const HARMLESS_ERRORS: [u32; 11] = [
    1084, 1453, // `/// <reference />`
    1381, 1382, // `<a>}></a>`
    1385, 1386, 1387, 1388,  // `A | () => B`
    1477,  // `a<B>.c`
    2880,  // `import("a", { assert: {} }).A`
    18030, // `a?.#b`
];

/// `None` if it has a syntax error.
fn with_tree<R>(
    loader: Loader,
    text: &[u8],
    then: impl FnOnce(&mut FileBuilder, &dyn Intern) -> R,
) -> Option<R> {
    bun_sema_parser::with_file_as_written(language(loader), text, |hir, atoms| {
        let is_valid = (hir.syntax_errors()).all(|it| HARMLESS_ERRORS.contains(&it.code));
        (!hir.has_errors && is_valid).then(|| then(hir, atoms))
    })
}

#[inline(never)]
fn find_places(loader: Loader, text: &[u8]) -> Option<PlacesInFile> {
    // An executable without the command line keeps `CodeCoverage`, and would keep the parser with it.
    removable_definition!(TestCommand, find_places);
    with_tree(loader, text, |hir, _| walk::find_places(hir, text))
        .filter(|it| it.counters <= MAX_COUNTERS)
}
