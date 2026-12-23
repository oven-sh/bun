//! `bun test --coverage`. The text of a file says what there is to cover, and the code that runs only counts.

#![warn(unused_must_use)]

mod collector;
mod files;
mod filter;
mod format;
mod hints;
mod inline_map;
mod output;
mod places;
mod positions;
mod report;
mod tree;
mod walk;

pub use collector::{Collector, Compiling, CountedText, Loading, Transpiling};
pub use files::Origin;
pub use filter::Project;
pub use places::PlacesInFile;

use bun_ast::Loader;
use bun_ast::coverage::{MAX_COUNTERS, Written};
use bun_js_parser::parse::spans::parse_as_written;
use bun_options_types::tsconfig::TSConfig;
use bun_removable_features::removable_definition;

use crate::tree::Tree;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Decorators {
    Standard,
    Experimental,
    WithMetadata,
    Unknown,
}

/// What the tree of a file depends on, other than its text.
#[derive(Clone, Copy, PartialEq, Eq)]
struct Syntax {
    loader: Loader,
    decorators: Decorators,
}

impl Syntax {
    /// `config`: what the file is transpiled with, if it is.
    fn new(loader: Loader, config: Option<TSConfig>) -> Syntax {
        Syntax {
            loader: match loader {
                Loader::Js => Loader::Jsx,
                it => it,
            },
            decorators: match config {
                _ if !loader.is_typescript() => Decorators::Standard,
                Some(it) if it.emit_decorator_metadata == Some(true) => Decorators::WithMetadata,
                Some(it) if it.experimental_decorators == Some(true) => Decorators::Experimental,
                Some(_) => Decorators::Standard,
                None => Decorators::Unknown,
            },
        }
    }

    fn to_bytes(self) -> [u8; 2] {
        [self.loader as u8, self.decorators as u8]
    }

    fn from_bytes([loader, decorators]: [u8; 2]) -> Option<Syntax> {
        use Decorators::{Experimental, Standard, WithMetadata};
        Some(Syntax {
            loader: ([Loader::Jsx, Loader::Ts, Loader::Tsx].into_iter())
                .find(|&it| it as u8 == loader)?,
            decorators: ([Standard, Experimental, WithMetadata].into_iter())
                .find(|&it| it as u8 == decorators)?,
        })
    }
}

/// `None` if it has a syntax error.
fn with_tree<R>(syntax: Syntax, text: &[u8], then: impl FnOnce(&Tree<'_>) -> R) -> Option<R> {
    let candidates: &[Decorators] = match syntax.decorators {
        Decorators::Unknown => &[Decorators::Standard, Decorators::Experimental],
        known => &[known],
    };
    let mut then = Some(then);
    candidates.iter().find_map(|&it| {
        let config = TSConfig {
            experimental_decorators: Some(it == Decorators::Experimental),
            emit_decorator_metadata: Some(it == Decorators::WithMetadata),
            ..TSConfig::default()
        };
        let mut result = None;
        parse_as_written(syntax.loader, config, text, &mut |it| {
            result = then.take().map(|then| then(&Tree::new(it)));
        });
        result
    })
}

#[inline(never)]
fn find_places(syntax: Syntax, text: &[u8]) -> Option<PlacesInFile> {
    removable_definition!(TestCommand, find_places);
    with_tree(syntax, text, walk::find_places).filter(|it| it.counters() <= MAX_COUNTERS)
}

#[inline(never)]
pub fn add_counters(written: Written<'_>) -> Option<u32> {
    removable_definition!(TestCommand, add_counters);
    walk::add_counters(&Tree::new(written))
}
