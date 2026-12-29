//! Runs the project's own Prettier for `bun fmt`, for files that need a Prettier plugin. See `worker/prettier.js`.

use super::eslint::{NOT_INSTALLED, PLUGIN_PROTOCOL_ERROR};
use super::host::Host;
use super::wire::{self, result};

/// Call kinds, numbered after those in `eslint.rs`.
mod call {
    /// The length of the JSON, the JSON, the text.
    pub(super) const FORMAT: u32 = 30;
}

/// A first byte of the call's result, in addition to those in `wire.rs`. It means [`Unformatted::Message`].
const MESSAGE: u8 = b'7';
/// [`Unformatted::NoParser`]
const NO_PARSER: u8 = b'8';
/// [`Unformatted::Invalid`]
const INVALID: u8 = b'9';
/// [`Unformatted::Unstable`]
const UNSTABLE: u8 = b'A';
/// [`Unformatted::Changed`]
const CHANGED: u8 = b'B';

/// Why Prettier didn't return formatted text.
#[derive(Debug)]
pub enum Unformatted {
    /// The project has no `prettier`.
    NotInstalled,
    /// JavaScript would get U+FFFD in place of some bytes.
    NotUtf8,
    /// Prettier's `UndefinedParserError`, except with `looksAtStdin`.
    NoParser,
    /// The `error.message` of an error in the options, the config or a plugin, at which Prettier's CLI stops.
    Invalid(Vec<u8>),
    /// With `debugCheck`: formatting the output changes it.
    Unstable,
    /// With `debugCheck`: the output has another syntax tree.
    Changed,
    /// With `looksAtStdin`: the `error.message` of the error that `prettier.format` threw.
    Message(Vec<u8>),
    /// The thrown error, formatted like `handleError` in Prettier's CLI.
    Thrown(Vec<u8>),
}

impl From<Vec<u8>> for Unformatted {
    fn from(thrown: Vec<u8>) -> Unformatted {
        Unformatted::Thrown(thrown)
    }
}

impl Host<'_> {
    /// Calls `prettier.format(text, ..)`. `how` is the JSON that `formatWithPrettier` in `worker/prettier.js` reads.
    pub fn format_with_prettier(&self, how: &[u8], text: &[u8]) -> Result<Vec<u8>, Unformatted> {
        if !bun_core::strings::is_valid_utf8(text) {
            return Err(Unformatted::NotUtf8);
        }
        let mut message = Vec::with_capacity(4 + how.len() + text.len());
        wire::words(&mut message, &[how.len() as u32]);
        message.extend_from_slice(how);
        message.extend_from_slice(text);
        let mut returned = Err(PLUGIN_PROTOCOL_ERROR.to_vec());
        self.engine.with_vm(text.len(), &mut |vm| {
            let mut serve = |request: u32, details: &[u8], out: &mut Vec<u8>| {
                self.serve_common(request, details, out);
            };
            returned = vm.call(call::FORMAT, &message, &mut serve);
        })?;
        match returned?.split_first() {
            Some((&result::DONE, formatted)) => Ok(formatted.to_vec()),
            Some((&NOT_INSTALLED, _)) => Err(Unformatted::NotInstalled),
            Some((&NO_PARSER, _)) => Err(Unformatted::NoParser),
            Some((&INVALID, message)) => Err(Unformatted::Invalid(message.to_vec())),
            Some((&UNSTABLE, _)) => Err(Unformatted::Unstable),
            Some((&CHANGED, _)) => Err(Unformatted::Changed),
            Some((&MESSAGE, message)) => Err(Unformatted::Message(message.to_vec())),
            Some((&result::FAILED, why)) => Err(why.to_vec().into()),
            _ => Err(PLUGIN_PROTOCOL_ERROR.to_vec().into()),
        }
    }
}
