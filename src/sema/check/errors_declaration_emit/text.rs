//! The text of a declaration file, with the places in it that are copies of the source.

use crate::check::spans::is_part_of_word;

/// `emitted[at..at + len]` is `source[source..source + len]`.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(in crate::check) struct Mark {
    pub(in crate::check) at: u32,
    pub(in crate::check) source: u32,
    pub(in crate::check) len: u32,
}

/// `len` bytes at `at` in a declaration file that are a copy of its source, which has them from `line` and `column`
/// on. Both count from 0, and `column` counts UTF-16 code units, as a source map does.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct Copied {
    pub at: u32,
    pub len: u32,
    pub line: u32,
    pub column: u32,
}

/// The printer writes a node in its own way: other spaces and lines, `;` between the members of a type literal, no
/// line comments, no `|` before the first member of a union, other parentheses. If that is all the difference, the
/// two have the same words in the same order, and each name of `printed` is the one that the source has in `written`,
/// which starts at `start` there. Returns false if they differ in anything else: then nothing says which name is
/// which.
fn push_names_in_order(marks: &mut Vec<Mark>, printed: &[u8], written: &[u8], start: u32) -> bool {
    // What one side can have and the other not.
    let is_layout = |word: &[u8]| matches!(word, b";" | b"," | b"|" | b"&" | b"(" | b")");
    let (mut ours, mut theirs) = (Words::of(printed), Words::of(written));
    let (mut our, mut their) = (ours.next(), theirs.next());
    loop {
        let (ours_is, theirs_is) = (
            our.map(|(from, to)| &printed[from..to]),
            their.map(|(from, to)| &written[from..to]),
        );
        match (ours_is, theirs_is) {
            (None, None) => return true,
            (Some(a), Some(b)) if a == b => {
                if let Some((at, _)) = our.filter(|_| is_part_of_word(a[0])) {
                    marks.push(Mark {
                        at: at as u32,
                        source: start + their.map_or(0, |it| it.0) as u32,
                        len: a.len() as u32,
                    });
                }
                (our, their) = (ours.next(), theirs.next());
            }
            (Some(a), _) if is_layout(a) => our = ours.next(),
            (_, Some(b)) if is_layout(b) => their = theirs.next(),
            _ => return false,
        }
    }
}

/// The ranges of the words of a text: each name, keyword, number and string, each part of a template that is text,
/// and every other byte that isn't white space or in a comment.
struct Words<'a> {
    text: &'a [u8],
    at: usize,
    /// For each `${` that is open, from the outermost on: how many `{` are open in it.
    open_braces: Vec<u32>,
}

impl<'a> Words<'a> {
    fn of(text: &'a [u8]) -> Words<'a> {
        Words {
            text,
            at: 0,
            open_braces: Vec::new(),
        }
    }

    /// The text of a template from `start` on, which is its `` ` `` or the `}` of a `${ }`, up to the next `${` or
    /// to its end.
    fn template_text(&mut self, start: usize) -> (usize, usize) {
        let mut at = start + 1;
        loop {
            match self.text.get(at) {
                None => break,
                Some(b'`') => {
                    at += 1;
                    break;
                }
                Some(b'$') if self.text.get(at + 1) == Some(&b'{') => {
                    at += 2;
                    self.open_braces.push(0);
                    break;
                }
                Some(b'\\') => at += 2,
                Some(_) => at += 1,
            }
        }
        self.at = at.min(self.text.len());
        (start, self.at)
    }
}

impl Iterator for Words<'_> {
    type Item = (usize, usize);

    fn next(&mut self) -> Option<(usize, usize)> {
        let text = self.text;
        loop {
            let rest = text.get(self.at..)?;
            let start = self.at;
            match rest {
                [] => return None,
                [b' ' | b'\t' | b'\r' | b'\n', ..] => self.at += 1,
                [b'/', b'/', ..] => {
                    let line = bun_core::strings::index_of_any(rest, b"\r\n");
                    self.at += line.map_or(rest.len(), |line| line as usize);
                }
                [b'/', b'*', comment @ ..] => {
                    let end = bun_core::strings::index_of(comment, b"*/");
                    self.at += end.map_or(rest.len(), |end| end + 4);
                }
                [quote @ (b'"' | b'\''), ..] => {
                    let mut end = 1;
                    while let Some(&byte) = rest.get(end).filter(|it| !matches!(it, b'\n' | b'\r'))
                    {
                        end += if byte == b'\\' { 2 } else { 1 };
                        if byte == *quote {
                            break;
                        }
                    }
                    self.at = (start + end).min(text.len());
                    return Some((start, self.at));
                }
                [b'`', ..] => return Some(self.template_text(start)),
                [b'}', ..] if self.open_braces.last() == Some(&0) => {
                    self.open_braces.pop();
                    return Some(self.template_text(start));
                }
                [first, ..] => {
                    match (first, self.open_braces.last_mut()) {
                        (b'{', Some(open)) => *open += 1,
                        (b'}', Some(open)) => *open -= 1,
                        _ => {}
                    }
                    self.at += match is_part_of_word(*first) {
                        true => rest.iter().take_while(|&&it| is_part_of_word(it)).count(),
                        false => 1,
                    };
                    return Some((start, self.at));
                }
            }
        }
    }
}

/// [`Text::marks`].
#[derive(Clone, Default)]
struct Marks(Vec<Mark>);

/// Bytes of a declaration file. Nothing reads them as a slice and puts them back, which would lose the marks: a
/// [`Piece`] is added to it.
#[derive(Clone, Default)]
pub(in crate::check) struct Text {
    bytes: Vec<u8>,
    /// From left to right. Only `Checker::emit_declaration_file_mapped` asks for them: every other text has `None`,
    /// and allocates nothing for it.
    marks: Option<Box<Marks>>,
}

impl Text {
    pub(in crate::check) fn with_capacity(capacity: usize) -> Text {
        Text {
            bytes: Vec::with_capacity(capacity),
            marks: None,
        }
    }

    fn mark(&mut self, mark: Mark) {
        self.marks.get_or_insert_default().0.push(mark);
    }

    /// `bytes` are the source's from `source` on, unless the two differ: `Checker::emit_declaration_file_mapped` drops
    /// the mark then. `None`: the places aren't asked for.
    pub(in crate::check) fn copied(bytes: Vec<u8>, source: Option<u32>) -> Text {
        let mut text = Text::from(bytes);
        if let Some(source) = source.filter(|_| !text.bytes.is_empty()) {
            text.mark(Mark {
                at: 0,
                source,
                len: text.bytes.len() as u32,
            });
        }
        text
    }

    /// `bytes` are what the printer wrote for the node that `source` has from `start` to `end`.
    pub(in crate::check) fn printed(
        bytes: Vec<u8>,
        source: &[u8],
        (start, end): (u32, u32),
    ) -> Text {
        let written = source.get(start as usize..end as usize).unwrap_or_default();
        if bytes == written {
            return Text::copied(bytes, Some(start));
        }
        let mut marks = Vec::new();
        if !push_names_in_order(&mut marks, &bytes, written, start) || marks.is_empty() {
            return Text::from(bytes);
        }
        Text {
            bytes,
            marks: Some(Box::new(Marks(marks))),
        }
    }

    pub(in crate::check) fn len(&self) -> usize {
        self.bytes.len()
    }

    pub(in crate::check) fn is_empty(&self) -> bool {
        self.bytes.is_empty()
    }

    pub(in crate::check) fn push(&mut self, byte: u8) {
        self.bytes.push(byte);
    }

    pub(in crate::check) fn extend_from_slice(&mut self, bytes: &[u8]) {
        self.bytes.extend_from_slice(bytes);
    }

    pub(in crate::check) fn add<'a>(&mut self, piece: impl Into<Piece<'a>>) {
        self.add_piece(piece.into());
    }

    fn add_piece(&mut self, piece: Piece<'_>) {
        match piece {
            Piece::Bytes(bytes) => self.bytes.extend_from_slice(bytes),
            Piece::Text(other) => {
                if let Some(marks) = &other.marks {
                    self.add_marks(&marks.0);
                }
                self.bytes.extend_from_slice(&other.bytes);
            }
            Piece::Named(Named { name, pos }) => {
                if let Some(source) = pos.filter(|_| !name.is_empty()) {
                    self.mark(Mark {
                        at: self.bytes.len() as u32,
                        source,
                        len: name.len() as u32,
                    });
                }
                self.bytes.extend_from_slice(name);
            }
        }
    }

    /// Those of text that is added at the end.
    #[cold]
    fn add_marks(&mut self, marks: &[Mark]) {
        let shift = self.bytes.len() as u32;
        let shifted = marks.iter().map(|it| Mark {
            at: it.at + shift,
            ..*it
        });
        self.marks.get_or_insert_default().0.extend(shifted);
    }

    /// What `[..].concat()` is for bytes.
    pub(in crate::check) fn concat(pieces: &[Piece<'_>]) -> Text {
        let mut text = Text::with_capacity(pieces.iter().map(Piece::len).sum());
        for &piece in pieces {
            text.add_piece(piece);
        }
        text
    }

    pub(in crate::check) fn join(parts: &[Text], separator: &[u8]) -> Text {
        let separators = separator.len() * parts.len().saturating_sub(1);
        let mut joined =
            Text::with_capacity(parts.iter().map(Text::len).sum::<usize>() + separators);
        for (index, part) in parts.iter().enumerate() {
            if index != 0 {
                joined.extend_from_slice(separator);
            }
            joined.add(part);
        }
        joined
    }

    /// For a text whose places weren't asked for.
    pub(in crate::check) fn into_bytes(self) -> Vec<u8> {
        debug_assert!(self.marks.is_none());
        self.bytes
    }

    pub(in crate::check) fn into_parts(self) -> (Vec<u8>, Vec<Mark>) {
        (self.bytes, self.marks.map(|it| it.0).unwrap_or_default())
    }
}

impl From<Vec<u8>> for Text {
    fn from(bytes: Vec<u8>) -> Text {
        Text { bytes, marks: None }
    }
}

/// A name or other words, and where the source has them. `None`: the places aren't asked for, or the source
/// doesn't have them.
#[derive(Copy, Clone)]
pub(in crate::check) struct Named<'a> {
    pub(in crate::check) name: &'a [u8],
    pub(in crate::check) pos: Option<u32>,
}

impl<'a> Named<'a> {
    /// A name that the declaration file has and the source doesn't.
    pub(in crate::check) fn new(name: &'a [u8]) -> Named<'a> {
        Named { name, pos: None }
    }
}

/// What [`text!`] concatenates, and what is added to a [`Text`].
#[derive(Copy, Clone)]
pub(in crate::check) enum Piece<'a> {
    Bytes(&'a [u8]),
    Text(&'a Text),
    Named(Named<'a>),
}

impl Piece<'_> {
    pub(in crate::check) fn len(&self) -> usize {
        match self {
            Piece::Bytes(bytes) => bytes.len(),
            Piece::Text(text) => text.bytes.len(),
            Piece::Named(named) => named.name.len(),
        }
    }
}

impl<'a> From<&'a [u8]> for Piece<'a> {
    fn from(bytes: &'a [u8]) -> Piece<'a> {
        Piece::Bytes(bytes)
    }
}

impl<'a, const N: usize> From<&'a [u8; N]> for Piece<'a> {
    fn from(bytes: &'a [u8; N]) -> Piece<'a> {
        Piece::Bytes(bytes)
    }
}

impl<'a> From<&'a Vec<u8>> for Piece<'a> {
    fn from(bytes: &'a Vec<u8>) -> Piece<'a> {
        Piece::Bytes(bytes)
    }
}

impl<'a> From<&'a Text> for Piece<'a> {
    fn from(text: &'a Text) -> Piece<'a> {
        Piece::Text(text)
    }
}

impl<'a> From<Named<'a>> for Piece<'a> {
    fn from(named: Named<'a>) -> Piece<'a> {
        Piece::Named(named)
    }
}

/// `&a` of [`text!`] is a reference to a reference for a piece that is one already.
impl<'a, T: ?Sized> From<&&'a T> for Piece<'a>
where
    &'a T: Into<Piece<'a>>,
{
    fn from(piece: &&'a T) -> Piece<'a> {
        (*piece).into()
    }
}

impl<'a> From<&Named<'a>> for Piece<'a> {
    fn from(named: &Named<'a>) -> Piece<'a> {
        Piece::Named(*named)
    }
}

/// Concatenates the pieces, like `[..].concat()`, and keeps the marks of those that have them.
macro_rules! text {
    ($($piece:expr),+ $(,)?) => {
        $crate::check::errors_declaration_emit::text::Text::concat(&[
            $($crate::check::errors_declaration_emit::text::Piece::from(&$piece)),+
        ])
    };
}
pub(in crate::check) use text;

#[cfg(test)]
mod tests {
    use super::super::{Element, Statement};
    use super::*;

    fn mark(at: u32, source: u32, len: u32) -> Mark {
        Mark { at, source, len }
    }

    #[test]
    fn pieces_keep_their_marks() {
        let name = Named {
            name: b"greet",
            pos: Some(16),
        };
        let parameter = Text::copied(b"name: string".to_vec(), Some(22));
        let signature = text![b"function ", name, b"(", parameter, b");"];
        let lines = [signature.clone(), signature];
        let joined = Text::join(&lines, b"\n");
        let (bytes, marks) = text![b"    ", joined].into_parts();
        assert_eq!(
            bytes,
            b"    function greet(name: string);\nfunction greet(name: string);"
        );
        assert_eq!(
            marks,
            [
                mark(13, 16, 5),
                mark(19, 22, 12),
                mark(43, 16, 5),
                mark(49, 22, 12)
            ]
        );
    }

    #[test]
    fn a_type_that_is_printed_again_has_the_names_of_the_source() {
        let source = b"type A = {\n  first: B, // one\n  second?: C<D>\n}";
        let printed = b"{\n    first: B;\n    second?: C<D>;\n}".to_vec();
        let (_, marks) = Text::printed(printed, source, (9, 47)).into_parts();
        assert_eq!(
            marks,
            [
                mark(6, 13, 5),
                mark(13, 20, 1),
                mark(20, 32, 6),
                mark(29, 41, 1),
                mark(31, 43, 1)
            ]
        );
        let same = Text::printed(b"C<D>".to_vec(), source, (41, 45));
        assert_eq!(same.into_parts().1, [mark(0, 41, 4)]);
        for other in [
            &b"{ first: B; }"[..],
            b"{ first: B; third?: C<D>; }",
            b"any",
        ] {
            let other = Text::printed(other.to_vec(), source, (9, 47));
            assert_eq!(other.into_parts().1, []);
        }
    }

    fn names(printed: &str, written: &str) -> Vec<(String, u32)> {
        let range = (0, written.len() as u32);
        let printed = Text::printed(printed.as_bytes().to_vec(), written.as_bytes(), range);
        let (bytes, marks) = printed.into_parts();
        let name = |it: &Mark| String::from_utf8_lossy(&bytes[it.at as usize..][..it.len as usize]);
        let names = marks.iter().map(|it| (name(it).into_owned(), it.source));
        names.collect()
    }

    #[test]
    fn a_comment_in_a_string_is_not_a_comment() {
        let written = r#"{ proto: "http://"; comment: "/*" } | { proto: "http://";
  comment: "//" }"#;
        let printed = r#"{
    proto: "http://";
    comment: "/*";
} | {
    proto: "http://";
    comment: "//";
}"#;
        let expected = [
            ("proto", 2),
            ("comment", 20),
            ("proto", 40),
            ("comment", 60),
        ];
        assert_eq!(
            names(printed, written),
            expected.map(|it| (it.0.to_owned(), it.1))
        );
        assert_eq!(
            names("`a${B}` | E", "| `a${B}` // `\n  | E"),
            [("B".to_owned(), 6), ("E".to_owned(), 19)]
        );
        // The names in a template, which can have braces, strings and templates in it.
        let written = "`${A extends `}${{ b: C }[\"}\"]}` ? D : E}//${F}`\n| G";
        let printed = "`${A extends `}${{\n    b: C;\n}[\"}\"]}` ? D : E}//${F}` | G";
        let expected = [("A", 3), ("extends", 5), ("b", 19), ("C", 22), ("D", 35)];
        let expected = expected
            .into_iter()
            .chain([("E", 39), ("F", 45), ("G", 51)]);
        let expected = expected.map(|it| (it.0.to_owned(), it.1));
        assert_eq!(names(printed, written), Vec::from_iter(expected));
        assert_eq!(names("`a${B}c`", "`a${B}d`"), []);
    }

    #[test]
    fn a_type_can_have_other_bars_and_parentheses() {
        let written = "\n  | A\n  | (B & C)\n  | (() => D)[]";
        let printed = "A | (B & C) | (() => D)[]";
        let expected = [("A", 5), ("B", 12), ("C", 16), ("D", 30)];
        assert_eq!(
            names(printed, written),
            expected.map(|it| (it.0.to_owned(), it.1))
        );
        let expected = [("A", 0), ("B", 23)];
        assert_eq!(
            names("A | B", "A /* one | */ // two\n| B"),
            expected.map(|it| (it.0.to_owned(), it.1))
        );
        // Another type.
        assert_eq!(names("A | B", "A | C"), []);
        assert_eq!(names("A", "A<B>"), []);
        assert_eq!(names("[A, B]", "[A]"), []);
    }

    #[test]
    fn text_whose_places_are_not_asked_for_has_no_marks() {
        // One pointer more than the bytes, in each fragment of a declaration file.
        let pointer = size_of::<usize>();
        assert_eq!(size_of::<Text>(), size_of::<Vec<u8>>() + pointer);
        assert_eq!(size_of::<Statement>(), 11 * pointer);
        assert_eq!(size_of::<Element<Text>>(), size_of::<Element>() + pointer);
        let name = Named {
            name: b"greet",
            pos: None,
        };
        let parameter = Text::copied(b"name: string".to_vec(), None);
        let parts = [text![b"function ", name, b"(", parameter, b");"]];
        let line = text![b"    ", Text::join(&parts, b", "), b"\n"];
        assert!(line.marks.is_none());
        assert_eq!(line.into_bytes(), b"    function greet(name: string);\n");
    }
}
