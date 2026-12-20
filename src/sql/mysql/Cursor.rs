//! For `query.cursor()`. The server sends the whole result, and the reader of the reply takes a row of it when the
//! consumer has asked for one. No socket and no JS.

#![forbid(unsafe_code)]

use bun_core::strings;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cursor {
    /// `wanted` rows complete the batch that the consumer waits for, and `held` are read for it.
    Open { wanted: u32, held: u32 },
    /// The consumer left, and what is left of the rows is dropped. `retire`: the connection runs nothing else,
    /// and closes rather than wait for more of the reply.
    Closed { retire: bool },
    /// The reply is over, or the consumer was told how it ended.
    Ended,
}

/// What the reader does with the next row of the reply.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Row {
    Read,
    /// Read and not decoded.
    Drop,
    /// It stays in the read buffer until the consumer asks.
    Wait,
}

/// Whether `text` is one statement that reads. A connection that closes in the middle of such a statement loses
/// nothing. The server rolls back a statement that writes, and does not start the statements that are behind the
/// one it runs. `false` for whatever is not known to read.
pub fn only_reads(text: &[u8]) -> bool {
    const READS: [&[u8]; 4] = [b"SELECT", b"SHOW", b"TABLE", b"VALUES"];
    // A statement that writes can follow these: WITH ... DELETE ... RETURNING, EXPLAIN ANALYZE UPDATE.
    const PREFIXES: [&[u8]; 4] = [b"WITH", b"EXPLAIN", b"DESCRIBE", b"DESC"];
    const WRITES: [&[u8]; 4] = [b"INSERT", b"UPDATE", b"DELETE", b"REPLACE"];
    let is_word = |byte: &u8| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'$' | 0x80..);
    let is_one_of =
        |word: &[u8], words: &[&[u8]]| words.iter().any(|it| word.eq_ignore_ascii_case(it));

    // A `;` inside a string counts too: then the rest of the result is read.
    if let Some(end) = strings::index_of_char_usize(text, b';')
        && !text[end + 1..].iter().all(u8::is_ascii_whitespace)
    {
        return false;
    }
    let mut rest = text;
    loop {
        rest = rest.trim_ascii_start();
        rest = match rest {
            [b'(', after @ ..] => after,
            [b'-', b'-', ..] | [b'#', ..] => match strings::index_of_char_usize(rest, b'\n') {
                Some(end) => &rest[end + 1..],
                None => return false,
            },
            // `/*!` and `/*M!` are statements of their own.
            [b'/', b'*', b'!' | b'M', ..] => return false,
            [b'/', b'*', after @ ..] => match end_of_comment(after) {
                Some(end) => &after[end..],
                None => return false,
            },
            _ => break,
        };
    }
    let keyword = &rest[..rest.iter().take_while(|byte| is_word(byte)).count()];
    if is_one_of(keyword, &READS) {
        return true;
    }
    // Any word of the text, in a string or a name too: a function of that name makes it a statement that is read
    // to its end, which loses nothing.
    is_one_of(keyword, &PREFIXES)
        && !rest
            .chunk_by(|a, b| is_word(a) == is_word(b))
            .any(|word| is_one_of(word, &WRITES))
}

/// The length of what is left of a `/* */` comment, with its end.
fn end_of_comment(text: &[u8]) -> Option<usize> {
    let mut at = 0;
    loop {
        at += strings::index_of_char_usize(&text[at..], b'*')? + 1;
        if text.get(at) == Some(&b'/') {
            return Some(at + 1);
        }
    }
}

impl Cursor {
    /// The first batch has `rows` rows.
    pub fn new(rows: u32) -> Self {
        Cursor::Open {
            wanted: rows,
            held: 0,
        }
    }

    /// The consumer asks for the next `rows` rows. `false`: it left, or the reply is over.
    pub fn ask(&mut self, rows: u32) -> bool {
        let Cursor::Open { wanted, .. } = self else {
            return false;
        };
        *wanted = rows;
        true
    }

    /// `false`: it was closed before, or the reply is over.
    pub fn close(&mut self, retire: bool) -> bool {
        let open = matches!(self, Cursor::Open { .. });
        if open {
            *self = Cursor::Closed { retire };
        }
        open
    }

    /// `rejected`: user code has its answer, so no more rows are kept.
    pub fn next_row(&self, rejected: bool) -> Row {
        match self {
            Cursor::Open { wanted: 0, .. } if !rejected => Row::Wait,
            Cursor::Open { .. } if !rejected => Row::Read,
            _ => Row::Drop,
        }
    }

    /// A row was read. `true`: the batch is complete.
    pub fn on_row(&mut self) -> bool {
        let Cursor::Open { wanted, held } = self else {
            return false;
        };
        *wanted = wanted.saturating_sub(1);
        *held = if *wanted == 0 { 0 } else { *held + 1 };
        *wanted == 0
    }

    /// A result ended: the rows that were read for a batch are one, whatever their number.
    pub fn on_result(&mut self) {
        if let Cursor::Open { held: 1.., .. } = self {
            *self = Cursor::Open { wanted: 0, held: 0 };
        }
    }

    /// Whether the connection closes once it has nothing more of the reply to read.
    pub fn retires(&self) -> bool {
        matches!(self, Cursor::Closed { retire: true })
    }
}
