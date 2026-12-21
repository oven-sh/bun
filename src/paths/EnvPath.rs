use crate::DELIMITER;

fn trim_path_delimiters(input: &[u8]) -> &[u8] {
    let mut trimmed = input;
    while let [DELIMITER, rest @ ..] = trimmed {
        trimmed = rest;
    }
    while let [rest @ .., DELIMITER] = trimmed {
        trimmed = rest;
    }
    trimmed
}

#[derive(Default)]
pub struct EnvPath {
    buf: Vec<u8>,
}

impl EnvPath {
    /// Returns false if the name of `dir` holds the separator of `PATH`, which no entry can escape.
    pub fn can_hold(dir: &[u8]) -> bool {
        !dir.contains(&DELIMITER)
    }

    pub fn init_capacity(capacity: usize) -> Self {
        Self {
            buf: Vec::with_capacity(capacity),
        }
    }

    pub fn slice(&self) -> &[u8] {
        self.buf.as_slice()
    }

    /// Adds one folder, if `can_hold` allows it.
    pub fn append_dir(&mut self, dir: &[u8]) {
        if Self::can_hold(dir) {
            self.append(dir);
        }
    }

    /// Adds one entry, or several with separators between them.
    pub fn append(&mut self, input: &[u8]) {
        let trimmed = crate::without_trailing_sep(trim_path_delimiters(input));

        if trimmed.is_empty() {
            return;
        }

        if !self.buf.is_empty() {
            self.buf.reserve(trimmed.len() + 1);
            self.buf.push(DELIMITER);
            self.buf.extend_from_slice(trimmed);
        } else {
            self.buf.extend_from_slice(trimmed);
        }
    }
}
