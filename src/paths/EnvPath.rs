use bun_alloc::AllocError;

use crate::DELIMITER;

fn trim_path_delimiters(input: &[u8]) -> &[u8] {
    let mut trimmed = input;
    while let Some(rest) = trimmed.strip_prefix(&[DELIMITER]) {
        trimmed = rest;
    }
    while let Some(rest) = trimmed.strip_suffix(&[DELIMITER]) {
        trimmed = rest;
    }
    trimmed
}

#[derive(Default)]
pub struct EnvPath {
    buf: Vec<u8>,
}

impl EnvPath {
    pub fn init_capacity(capacity: usize) -> Result<Self, AllocError> {
        // `Vec::with_capacity` aborts on OOM under the global mimalloc allocator.
        Ok(Self {
            buf: Vec::with_capacity(capacity),
        })
    }

    pub fn slice(&self) -> &[u8] {
        self.buf.as_slice()
    }

    pub fn append(&mut self, input: &[u8]) -> Result<(), AllocError> {
        let trimmed = crate::without_trailing_sep(trim_path_delimiters(input));

        if trimmed.is_empty() {
            return Ok(());
        }

        if !self.buf.is_empty() {
            self.buf.reserve(trimmed.len() + 1);
            self.buf.push(DELIMITER);
            self.buf.extend_from_slice(trimmed);
        } else {
            self.buf.extend_from_slice(trimmed);
        }
        Ok(())
    }
}
