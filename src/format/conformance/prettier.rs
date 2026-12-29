//! Prettier's own tests.
//!
//! `test/cli/format/prettier/sync.ts` runs Prettier's test runner (`tests/config/format-test/`) and records, for every
//! fixture and set of options, which checks it makes with which parser. This makes the same checks. Syntax error
//! messages aren't compared.

use crate::{Bundle, Count, Failure, Flags, Format, output_line, show_cursor};
use bstr::BStr;
use bun_core::strings;
use bun_format::FormatOptions;
use bun_format::options::LineEnding;
use std::collections::BTreeMap;

const BOM: &[u8] = b"\xEF\xBB\xBF";

#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
enum Kind {
    Snapshot,
    InlineOutput,
    Custom,
    MustReject,
    OtherParser,
    SecondFormat,
    /// What isn't idempotent in Prettier isn't here either.
    UnstableSecondFormat,
    Crlf,
    Cr,
    Bom,
    /// Not one of Prettier's checks: the output is the same without `parser`.
    InferredParser,
}

impl Kind {
    /// What `sync.ts` calls them
    const NAMES: [(Kind, &str); 11] = [
        (Kind::Snapshot, "snapshot"),
        (Kind::InlineOutput, "inline output"),
        (Kind::Custom, "custom"),
        (Kind::MustReject, "must reject"),
        (Kind::OtherParser, "same output, other parser"),
        (Kind::SecondFormat, "second format"),
        (Kind::UnstableSecondFormat, "second format (unstable)"),
        (Kind::Crlf, "end of line (CRLF)"),
        (Kind::Cr, "end of line (CR)"),
        (Kind::Bom, "BOM"),
        (Kind::InferredParser, "inferred parser"),
    ];

    fn from_name(name: &[u8]) -> Option<Kind> {
        Some(Kind::NAMES.iter().find(|it| it.1.as_bytes() == name)?.0)
    }

    fn name(self) -> &'static str {
        (Kind::NAMES.iter().find(|it| it.0 == self)).map_or("", |it| it.1)
    }
}

/// One fixture with one set of options. See the README next to `sync.ts`.
#[derive(Default)]
struct Case<'a> {
    title: &'a [u8],
    input: &'a [u8],
    filepath: &'a [u8],
    options: Vec<(&'a [u8], &'a [u8])>,
    /// With the parser, which is empty if it's inferred. The snapshot comes first.
    checks: Vec<(Kind, &'a [u8])>,
    output: &'a [u8],
}

impl<'a> Case<'a> {
    fn parse(text: &'a [u8], bundle: &Bundle<'a>) -> Option<Case<'a>> {
        let (head, output) = strings::split_once(text, b"\n\n")?;
        let mut case = Case {
            output,
            ..Case::default()
        };
        for line in strings::split(head, b"\n") {
            match strings::split_once_char(line, b'\t')? {
                (b"title", title) => case.title = title,
                (b"input", path) => case.input = bundle.read(path)?,
                (b"filepath", path) => case.filepath = path,
                (b"option", it) => case.options.push(strings::split_once_char(it, b'\t')?),
                (b"plugin", _) => {}
                (b"check", it) => {
                    let (kind, parser) = strings::split_once_char(it, b'\t')?;
                    case.checks.push((Kind::from_name(kind)?, parser));
                }
                _ => return None,
            }
        }
        Some(case)
    }

    /// Prettier's `format` in `run-prettier.js`. The output has `<|>` at the cursor.
    fn format(&self, text: &[u8], parser: &[u8], format: Format<'_>) -> Result<Vec<u8>, Failure> {
        let mut options = self.options(parser).ok_or(Failure::Other)?;
        let text = replace_placeholders(text, &mut options);
        let (mut output, cursor) = format(self.filepath, &text, &options)?;
        show_cursor(&mut output, cursor);
        Ok(output)
    }

    /// `None` if `bun fmt` doesn't have one of them.
    fn options(&self, parser: &[u8]) -> Option<FormatOptions> {
        let mut filepath = self.filepath.to_vec();
        // `bun fmt` would read it as TypeScript, and the check is there for Flow's parser.
        if parser == b"flow" && (filepath.ends_with(b"ts") || filepath.ends_with(b".tsx")) {
            filepath.extend_from_slice(b".js.flow");
        }
        // `bun fmt` doesn't format HTML in templates and code blocks by default yet, but these tests expect it.
        let mut options = FormatOptions {
            embedded_html: true,
            filepath: Some(filepath.into()),
            parser: (!parser.is_empty()).then(|| parser.into()),
            ..FormatOptions::default()
        };
        for (name, value) in &self.options {
            options.set(name, value).ok()?;
        }
        Some(options)
    }

    /// Returns what to format, and what has to come out. `None` if that is `snapshot`, our output for the snapshot, and
    /// there is none.
    fn input_and_output(&self, kind: Kind, snapshot: Option<&[u8]>) -> Option<(Vec<u8>, Vec<u8>)> {
        let with_end_of_line = |end_of_line: &[u8], snapshot: &[u8]| {
            let is_auto = (self.options(b"")).is_some_and(|it| it.line_ending == LineEnding::Auto);
            let output = match is_auto {
                true => strings::replace_owned(snapshot, b"\n", end_of_line),
                false => snapshot.to_vec(),
            };
            let input = strings::replace_owned(self.input, b"\n", end_of_line);
            (input, output)
        };
        Some(match kind {
            Kind::Snapshot | Kind::InlineOutput | Kind::Custom | Kind::MustReject => {
                (self.input.to_vec(), self.output.to_vec())
            }
            Kind::OtherParser | Kind::InferredParser => (self.input.to_vec(), snapshot?.to_vec()),
            Kind::SecondFormat | Kind::UnstableSecondFormat => {
                (snapshot?.to_vec(), snapshot?.to_vec())
            }
            Kind::Crlf => with_end_of_line(b"\r\n", snapshot?),
            Kind::Cr => with_end_of_line(b"\r", snapshot?),
            Kind::Bom => ([BOM, self.input].concat(), [BOM, snapshot?].concat()),
        })
    }
}

/// Removes the placeholders from `original` and stores their offsets, in UTF-16 code units, in the options.
fn replace_placeholders(original: &[u8], options: &mut FormatOptions) -> Vec<u8> {
    let placeholders = [
        (&b"cursorOffset"[..], &b"<|>"[..]),
        (b"rangeStart", b"<<<PRETTIER_RANGE_START>>>"),
        (b"rangeEnd", b"<<<PRETTIER_RANGE_END>>>"),
    ];
    let mut found: Vec<_> = placeholders
        .iter()
        .filter_map(|it| Some((strings::index_of(original, it.1)?, it.0, it.1)))
        .collect();
    bun_format::sort::sort(&mut found[..]);
    let mut text = Vec::with_capacity(original.len());
    let mut end_of_previous = 0;
    for (at, name, placeholder) in found {
        text.extend_from_slice(&original[end_of_previous..at]);
        end_of_previous = at + placeholder.len();
        let _ = options.set(
            name,
            strings::element_length_utf8_into_utf16(&text)
                .to_string()
                .as_bytes(),
        );
    }
    text.extend_from_slice(&original[end_of_previous..]);
    text
}

/// False if `text` has more than one kind of line ending.
fn has_consistent_end_of_line(text: &[u8]) -> bool {
    !strings::contains_char(text, b'\r') || {
        let others = strings::replace_owned(text, b"\r\n", b"");
        let kinds = [
            others.len() < text.len(),
            strings::contains_char(&others, b'\r'),
            strings::contains_char(&others, b'\n'),
        ];
        kinds.into_iter().filter(|it| *it).count() == 1
    }
}

/// The counts for each kind of check.
type Tally = BTreeMap<Kind, Count>;

/// Prints `FAIL <check> [<parser>] <case>` for each failed check, then the counts per kind of check, and what isn't run.
/// A check that isn't run counts as not passed. So does one that compares with the output for a snapshot that has none,
/// which gets no line of its own.
pub fn run(bundle: &Bundle<'_>, flags: &Flags<'_>, format: Format<'_>) {
    let mut by_directory: BTreeMap<&[u8], Tally> = BTreeMap::new();
    let mut not_run: BTreeMap<&[u8], usize> = BTreeMap::new();
    // Every parser takes an empty text.
    let mut parsers: BTreeMap<&[u8], bool> = BTreeMap::from([(&b""[..], true)]);
    let mut index = 0;

    for path in bundle.paths().filter(|it| it.ends_with(b".case")) {
        let text = bundle.read(path).unwrap_or_default();
        let directory = strings::rsplit_once(path, b"/__snapshots__/").map(|it| it.0);
        let (Some(directory), Some(case)) = (directory, Case::parse(text, bundle)) else {
            output_line!("FAIL malformed {}", BStr::new(path));
            continue;
        };
        let id = [directory, b"/", case.title].concat();
        let mut parts = strings::split(directory, b"/");
        let language = parts.next().unwrap_or_default();
        let is_selected = (flags.languages)
            .is_none_or(|it| strings::split(it, b",").any(|it| it == language))
            && flags.matches_filter(&id);
        if !is_selected {
            continue;
        }
        index += 1;
        let is_sampled = (index - 1) % flags.every == flags.first % flags.every;
        // `js/arrows`, for any depth below it.
        let group = &directory[..language.len() + parts.next().map_or(0, |it| it.len() + 1)];
        let tally = by_directory.entry(group).or_default();
        let mut snapshot = None;

        for &(kind, parser) in &case.checks {
            let is_known = *(parsers.entry(parser))
                .or_insert_with(|| Case::default().format(b"", parser, format).is_ok());
            if !is_known {
                *not_run.entry(parser).or_default() += 1;
            }
            if !is_sampled {
                continue;
            }
            let texts = is_known.then(|| case.input_and_output(kind, snapshot.as_deref()));
            let Some((input, expected)) = texts.flatten() else {
                tally.entry(kind).or_default().add(false);
                continue;
            };
            let result = case.format(&input, parser, format);
            let is_passed = match (kind, &result) {
                (Kind::MustReject, _) => result == Err(Failure::SyntaxError),
                (_, Err(_)) => false,
                (Kind::UnstableSecondFormat, Ok(actual)) => *actual != expected,
                (_, Ok(actual)) => *actual == expected && has_consistent_end_of_line(actual),
            };
            tally.entry(kind).or_default().add(is_passed);
            if !is_passed {
                let name = [kind.name().as_bytes(), b" [", parser, b"] ", &id].concat();
                output_line!("FAIL {}", BStr::new(&name));
                let actual: &[u8] = match &result {
                    Ok(actual) => actual,
                    Err(Failure::SyntaxError) => b"<SyntaxError>",
                    Err(Failure::Other) => b"<the formatter failed>",
                };
                flags.write_report(&name, &expected, actual, &input);
            }
            if kind == Kind::Snapshot {
                snapshot = result.ok();
            }
        }
    }

    let show = |name: &[u8], tally: &Tally| {
        let counts = (tally.iter()).map(|(kind, count)| format!("{} {count}", kind.name()));
        let counts = counts.collect::<Vec<_>>().join(", ");
        output_line!("{}: {counts}", BStr::new(name));
    };
    let (mut by_language, mut everything) = (BTreeMap::<&[u8], Tally>::new(), Tally::new());
    for (directory, tally) in &by_directory {
        let language = strings::split(directory, b"/").next().unwrap_or_default();
        for (kind, count) in tally {
            let of_language = by_language.entry(language).or_default();
            of_language.entry(*kind).or_default().merge(*count);
            everything.entry(*kind).or_default().merge(*count);
        }
        if flags.table && !tally.is_empty() {
            show(directory, tally);
        }
    }
    for (language, tally) in &by_language {
        show(language, tally);
    }
    let show = |name: &str, count: Count| {
        let percent = 100.0 * count.passed as f64 / count.total.max(1) as f64;
        output_line!("{name}: {count} ({percent:.2}%)");
    };
    let mut all = Count::default();
    for (&kind, &count) in &everything {
        show(kind.name(), count);
        if kind != Kind::InferredParser {
            all.merge(count);
        }
    }
    show("all checks", all);
    for (parser, count) in not_run {
        output_line!(
            "not run: {count}: `{}`, a parser for Prettier's own use or from a plugin",
            BStr::new(parser)
        );
    }
}
