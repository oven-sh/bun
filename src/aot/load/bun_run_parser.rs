use bun_ast::{ASTMemoryAllocator, Kind, Loader, Log, Range, Source};
use bun_core::strings::without_utf8_bom;
use bun_js_parser::{Define, Parser};
use bun_sema::hir::Comment;
use bun_sema::resolve::TranspileSettings;
use bun_sema::session::Arena;
use bun_sort::SortByNumber;

use crate::load::source_provider::create_parser_options;

#[cfg(test)]
mod tests;

/// Why `bun run` doesn't parse a file. `range` is the place in its text.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Refusal {
    pub range: (u32, u32),
    pub message: Vec<u8>,
}

/// What `bun run` makes of a file that the build has parsed.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum OtherReading {
    /// The first literal, comment, `<` before type arguments, end of a type behind `as`, or `await` or `yield` that is an
    /// operator, that only one of the two reads where it stands, or that ends elsewhere for the other.
    DiffersFrom((u32, u32)),
    Refused(Refusal),
}

/// `Err(None)`: without a message.
fn parse_with<R>(
    path: &[u8],
    text: &[u8],
    loader: Loader,
    settings: &TranspileSettings,
    define: &Define,
    read: impl FnOnce(Parser<'_, '_>) -> Result<R, bun_js_parser::Error>,
) -> Result<R, Option<Refusal>> {
    let arena = Arena::new();
    let mut store = ASTMemoryAllocator::borrowing(&arena);
    let _scope = store.enter();
    let source = Source::init_path_string(path, text);
    let mut options = create_parser_options(loader, settings);
    options.features.commonjs_at_runtime = true;
    options.features.lower_using = false;
    let log = Log::init();
    let parsed = Parser::init(options, &log, &source, define, &arena).and_then(read);
    match parsed {
        Ok(parsed) if !log.has_errors() => Ok(parsed),
        _ => Err(first_error(&log)),
    }
}

fn first_error(log: &Log) -> Option<Refusal> {
    let error = (log.msgs.take().into_iter()).find(|it| it.kind == Kind::Err)?;
    let (start, length) = (error.data.location).map_or((0, 0), |it| (it.offset, it.length));
    Some(Refusal {
        range: (start as u32, (start + length) as u32),
        message: error.data.text.into_owned(),
    })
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
    .is_ok()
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

/// `None` if `bun run` reads the file as the build does.
pub(crate) fn find_other_reading(
    path: &[u8],
    text: &[u8],
    loader: Loader,
    settings: &TranspileSettings,
    read: ReadText<'_>,
) -> Option<OtherReading> {
    let without_bom = without_utf8_bom(text);
    let skipped = (text.len() - without_bom.len()) as u32;
    // What the globals do isn't looked at while the text is read.
    let define = Define::default();
    let parsed = parse_with(path, without_bom, loader, settings, &define, |parser| {
        parser.literals_and_comments()
    });
    let ranges = match parsed {
        Ok(ranges) => ranges,
        Err(refusal) => {
            return refusal.map(|Refusal { range, message }| {
                let range = (range.0 + skipped, range.1 + skipped);
                OtherReading::Refused(Refusal { range, message })
            });
        }
    };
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
    find_first_difference(theirs, ours.into_iter()).map(OtherReading::DiffersFrom)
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
