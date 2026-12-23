use bun_ast::{Loader, Log, Range, ScopedAstAlloc, Source};
use bun_core::strings::without_utf8_bom;
use bun_js_parser::{Define, Parser};
use bun_sema::hir::Comment;
use bun_sema::resolve::TranspileSettings;
use bun_sema::session::Arena;
use bun_sort::SortByNumber;

use crate::load::source_provider::create_parser_options;

#[cfg(test)]
mod tests;

fn parse_with<R>(
    path: &[u8],
    text: &[u8],
    loader: Loader,
    settings: &TranspileSettings,
    define: &Define,
    read: impl FnOnce(Parser<'_, '_>) -> Result<R, bun_js_parser::Error>,
) -> Option<R> {
    let backing_arena = Arena::new();
    let arena = backing_arena.alloc_ast_arena();
    let _scope = ScopedAstAlloc::with_spill(arena);
    let source = Source::init_path_string(path, text);
    let mut options = create_parser_options(loader, settings);
    options.features.commonjs_at_runtime = true;
    options.features.lower_using = false;
    let log = Log::init();
    let parsed = Parser::init(options, &log, &source, define, arena).and_then(read);
    parsed.ok().filter(|_| !log.has_errors())
}

pub(crate) fn parses_in_bun_run(
    path: &[u8],
    text: &[u8],
    loader: Loader,
    settings: &TranspileSettings,
) -> bool {
    let define = Define::with_pure_globals(/* omit_unused_global_calls */ true);
    parse_with(path, text, loader, settings, &define, |parser| {
        parser.parse().map(drop)
    })
    .is_some()
}

/// What the build has read in a file.
#[derive(Copy, Clone)]
pub(crate) struct ReadText<'a> {
    /// The text of the file, with blanks in place of what the build leaves out.
    pub parsed: &'a [u8],
    /// `bun_sema::hir::File::literals`
    pub literals: &'a [(u32, u32)],
    pub comments: &'a [Comment],
}

/// The first literal, comment, `<` before type arguments, end of a type behind `as`, or `await` or `yield` that is an
/// operator, that only one of the build and `bun run` reads where it stands, or that ends elsewhere for the other.
/// `None` too if `bun run` doesn't parse the file.
pub(crate) fn find_text_read_differently(
    path: &[u8],
    text: &[u8],
    loader: Loader,
    settings: &TranspileSettings,
    read: ReadText<'_>,
) -> Option<(u32, u32)> {
    let without_bom = without_utf8_bom(text);
    let skipped = (text.len() - without_bom.len()) as u32;
    // What the globals do isn't looked at while the text is read.
    let define = Define::default();
    let ranges = parse_with(path, without_bom, loader, settings, &define, |parser| {
        parser.literals_and_comments()
    })?;
    let is_read_by_build = |&(start, _): &(u32, u32)| {
        let start = start as usize;
        read.parsed.get(start) == text.get(start)
    };
    let theirs = ranges
        .iter()
        .map(|&Range { loc, len }| {
            (
                loc.start as u32 + skipped,
                (loc.start + len) as u32 + skipped,
            )
        })
        .filter(is_read_by_build);
    let comments = read.comments.iter().map(|it| (it.pos, it.end));
    let mut ours: Vec<(u32, u32)> = read.literals.iter().copied().chain(comments).collect();
    ours.sort_by_number(|it| u64::from(it.0) << 32 | u64::from(it.1));
    find_first_difference(theirs, ours.into_iter())
}

fn find_first_difference(
    mut one: impl Iterator<Item = (u32, u32)>,
    mut other: impl Iterator<Item = (u32, u32)>,
) -> Option<(u32, u32)> {
    loop {
        return match (one.next(), other.next()) {
            (Some(a), Some(b)) if a == b => continue,
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        };
    }
}
