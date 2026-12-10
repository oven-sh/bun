//! What is left of a statement.

#[derive(Copy, Clone)]
pub(super) struct Text<'a>(pub(super) &'a [u8]);

pub(super) fn is_in_name(c: u8) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, b'_' | b'.' | b'$' | 128..)
}

/// `text` starts with the opening quote.
pub(super) fn length_of_string(text: &[u8]) -> usize {
    let mut at = 1;
    while let Some(&c) = text.get(at) {
        at += 1 + (c == b'\\') as usize;
        if c == b'"' {
            break;
        }
    }
    at.min(text.len())
}

/// `text` starts with the apostrophe. The closing one may be left out.
pub(super) fn length_of_character(text: &[u8]) -> usize {
    let end = if text.get(1) == Some(&b'\\') { 3 } else { 2 };
    (end + (text.get(end) == Some(&b'\'')) as usize).min(text.len())
}

impl<'a> Text<'a> {
    /// Zero at the end.
    pub(super) fn at(self, i: usize) -> u8 {
        self.0.get(i).copied().unwrap_or(0)
    }
    pub(super) fn take(&mut self, n: usize) -> &'a [u8] {
        let (taken, rest) = self.0.split_at(n.min(self.0.len()));
        self.0 = rest;
        taken
    }
    pub(super) fn take_while(&mut self, is_in: impl Fn(u8) -> bool) -> &'a [u8] {
        self.take(self.0.iter().take_while(|&&c| is_in(c)).count())
    }
    /// Skips blanks.
    pub(super) fn peek(&mut self) -> u8 {
        self.0 = self.0.trim_ascii_start();
        self.at(0)
    }
    pub(super) fn is_over(&mut self) -> bool {
        self.peek() == 0
    }
    pub(super) fn eat(&mut self, c: u8) -> bool {
        let is_next = self.peek() == c;
        self.take(is_next as usize);
        is_next
    }
    pub(super) fn expect(&mut self, c: u8) -> Result<(), String> {
        match self.eat(c) {
            true => Ok(()),
            false => Err(format!("\"{}\" expected", c as char)),
        }
    }
    /// May be empty.
    pub(super) fn word(&mut self) -> &'a [u8] {
        self.peek();
        self.take_while(is_in_name)
    }
    pub(super) fn eat_word(&mut self, word: &[u8]) -> bool {
        let mut behind = *self;
        let is_next = behind.word().eq_ignore_ascii_case(word);
        if is_next {
            *self = behind;
        }
        is_next
    }
    /// A word, or anything in quotes.
    pub(super) fn name(&mut self) -> Result<&'a [u8], String> {
        if self.peek() == b'"' {
            let quoted = self.take(length_of_string(self.0));
            return Ok(&quoted[1..quoted.len().max(2) - 1]);
        }
        Some(self.take_while(|c| is_in_name(c) || matches!(c, b'@' | b'?')))
            .filter(|it| !it.is_empty())
            .ok_or_else(|| "name expected".into())
    }
    /// Up to a comma outside of brackets and quotes, which is dropped.
    pub(super) fn item(&mut self) -> &'a [u8] {
        let (mut at, mut depth) = (0, 0);
        while let Some(&c) = self.0.get(at) {
            match c {
                b',' if depth == 0 => break,
                b'(' | b'[' | b'{' => depth += 1,
                b')' | b']' | b'}' => depth -= 1,
                b'"' => at += length_of_string(&self.0[at..]) - 1,
                b'\'' => at += length_of_character(&self.0[at..]) - 1,
                _ => {}
            }
            at += 1;
        }
        let item = self.take(at);
        self.take(1);
        item.trim_ascii()
    }
    /// Behind the backslash.
    pub(super) fn escaped(&mut self) -> u8 {
        let c = self.at(0);
        if c.is_ascii_digit() {
            let n = self.0.iter().take(3).take_while(|c| c.is_ascii_digit());
            let digits = self.take(n.count()).iter();
            return digits.fold(0, |all: u8, c| all.wrapping_mul(8).wrapping_add(c - b'0'));
        }
        self.take(1);
        match c {
            b'b' => 8,
            b'f' => 12,
            b'n' => 10,
            b'r' => 13,
            b't' => 9,
            b'v' => 11,
            b'x' | b'X' => (self.take_while(|c| c.is_ascii_hexdigit()).iter())
                .filter_map(|&c| (c as char).to_digit(16))
                .fold(0, |all, it| all << 4 | it as u8),
            _ => c,
        }
    }
    /// From the apostrophe on.
    pub(super) fn character(&mut self) -> u8 {
        match *self.take(length_of_character(self.0)) {
            [_, b'\\', c @ (b'b' | b'f' | b'n' | b'r' | b't'), ..] => Text(&[c]).escaped(),
            [_, b'\\', c, ..] | [_, c, ..] => c,
            _ => 0,
        }
    }
    pub(super) fn string(&mut self) -> Result<Vec<u8>, String> {
        self.expect(b'"')?;
        let mut all = Vec::new();
        loop {
            match *self.take(1) {
                [b'"'] => return Ok(all),
                [b'\\'] => all.push(self.escaped()),
                [c] => all.push(c),
                _ => return Err("unterminated string".into()),
            }
        }
    }
}

/// For names that mean the same in either case. What does not fit is no such name.
pub(super) struct Lower([u8; 32], usize);

impl Lower {
    pub(super) fn new(word: &[u8]) -> Lower {
        let mut it = Lower([0; 32], 0);
        if let Some(room) = it.0.get_mut(..word.len()) {
            room.copy_from_slice(word);
            room.make_ascii_lowercase();
            it.1 = word.len();
        }
        it
    }
}

impl core::ops::Deref for Lower {
    type Target = [u8];
    fn deref(&self) -> &[u8] {
        &self.0[..self.1]
    }
}
