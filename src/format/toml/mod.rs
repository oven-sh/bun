//! TOML, the way oxfmt formats it. Prettier has no TOML. Without an oxfmt config, arrays and inline tables get Bun's own
//! layout, which `printer.rs` describes.
//!
//! oxfmt uses the [`oxc-toml`](https://crates.io/crates/oxc-toml) crate (MIT license, Ferenc Tamás,
//! VoidZero Inc. and contributors), a fork of taplo. `printer.rs` is a port of its formatter,
//! limited to the options that oxfmt uses. Keys and values are copied verbatim. Only whitespace,
//! empty lines and whether an array is on one line change.
//!
//! ```text
//! text ─ Bun's TOML scanner ─→ tokens ─ tree::build ─→ taplo's tree ─ printer::print ─→ text
//! ```
//!
//! Anything that Bun's parser rejects as TOML is a syntax error. oxfmt reprints such a file around
//! its errors, and not always in the same order.

mod printer;
mod tree;

use crate::text::BOM;
use crate::{FormatError, FormatOptions};
use bun_parsers::toml::{SyntaxError, TOML};

/// Returns why [`format`] rejects `text` as TOML: the error from Bun's parser and its byte
/// offset, not counting a byte order mark. This scans the text a second time.
#[cold]
pub fn syntax_error(text: &[u8]) -> Option<(SyntaxError, u32)> {
    let (error, offset) = TOML::tokens(text).err()?;
    let bom = match text.starts_with(BOM) {
        true => BOM.len(),
        false => 0,
    };
    Some((error, offset.saturating_sub(bom) as u32))
}

/// Appends the formatted `text` to `out`.
pub fn format(text: &[u8], options: &FormatOptions, out: &mut Vec<u8>) -> Result<(), FormatError> {
    // oxfmt turns a whitespace-only file into an empty one.
    if (text.iter()).all(|byte| matches!(byte, b' ' | b'\t' | b'\n' | b'\r')) {
        return Ok(());
    }
    let tokens = TOML::tokens(text).map_err(|_| FormatError::SyntaxError)?;
    let elements = tree::build(text, &tokens)?;
    if text.starts_with(BOM) {
        out.extend_from_slice(BOM);
    }
    printer::print(text, &elements, options, out)
}
