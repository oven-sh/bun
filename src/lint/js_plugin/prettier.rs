//! Runs the project's own Prettier for `bun fmt`, for files in a language that only a Prettier plugin can parse. See
//! `worker/prettier.js`.

use super::PluginError;
use super::eslint::NOT_INSTALLED;
use super::host::Host;
use super::wire::{self, result};
use crate::options::Json;

/// Call kinds, numbered after those in `eslint.rs`.
mod call {
    /// The length of the JSON, the JSON, the text.
    pub(super) const FORMAT: u32 = 30;
}

/// A first byte of the call's result, in addition to those in `wire.rs`. It means [`Unformatted::Message`].
const MESSAGE: u8 = b'7';
/// The same for [`Unformatted::Config`]. JSON: `[message, thrown]`.
const CONFIG_ERROR: u8 = b'9';

/// Why Prettier didn't return formatted text.
#[derive(Debug, Clone)]
pub enum Unformatted {
    /// The project has no `prettier`.
    NotInstalled,
    /// With `looksAtStdin`: the `error.message` of the error that `prettier.format` threw.
    Message(Vec<u8>),
    /// Prettier's `ConfigError`. `message` is its `error.message`.
    Config { message: Vec<u8>, thrown: Vec<u8> },
    /// A thrown error is formatted like `handleError` in Prettier's CLI.
    Plugin(PluginError),
}

impl From<PluginError> for Unformatted {
    fn from(error: PluginError) -> Unformatted {
        Unformatted::Plugin(error)
    }
}

impl Host<'_> {
    /// Calls `prettier.format(text, ..)`. `how` is the JSON that `formatWithPrettier` in `worker/prettier.js` reads.
    pub fn format_with_prettier(&self, how: &[u8], text: &[u8]) -> Result<Vec<u8>, Unformatted> {
        let mut message = Vec::with_capacity(4 + how.len() + text.len());
        wire::words(&mut message, &[how.len() as u32]);
        message.extend_from_slice(how);
        message.extend_from_slice(text);
        let mut returned = Err(PluginError::Protocol);
        self.engine.with_vm(text.len(), &mut |vm| {
            let mut serve = |request: u32, details: &[u8], out: &mut Vec<u8>| {
                self.serve_common(request, details, out);
            };
            returned = vm.call(call::FORMAT, &message, &mut serve);
        })?;
        match returned?.split_first() {
            Some((&result::DONE, formatted)) => Ok(formatted.to_vec()),
            Some((&NOT_INSTALLED, _)) => Err(Unformatted::NotInstalled),
            Some((&MESSAGE, message)) => Err(Unformatted::Message(message.to_vec())),
            Some((&CONFIG_ERROR, json)) => {
                let parts = crate::json::parse(json).and_then(Json::into_array);
                let Some([Json::String(message), Json::String(thrown)]) = parts.as_deref() else {
                    return Err(PluginError::Protocol.into());
                };
                let (message, thrown) = (message.clone(), thrown.clone());
                Err(Unformatted::Config { message, thrown })
            }
            Some((&result::FAILED, why)) => Err(PluginError::Thrown(why.to_vec()).into()),
            _ => Err(PluginError::Protocol.into()),
        }
    }
}
