use bun_core::output::ErrName;
use std::fmt;
use std::sync::Arc;

/// Why JavaScript gave no result.
#[derive(Clone)]
pub enum PluginError {
    /// What JavaScript threw. The next three have it too.
    Thrown(Vec<u8>),
    /// The plugin itself is missing, not a package it depends on.
    NotFound(Vec<u8>),
    /// A rule needs types.
    NeedsTypes(Vec<u8>),
    /// A rule read `unknown` from the types, which isn't known.
    UnknownType {
        unknown: Vec<u8>,
        thrown: Vec<u8>,
    },
    /// Reading what JavaScript threw has thrown again.
    Unprintable,
    /// Has the plugin's name.
    LoadedTwice(Box<[u8]>),
    Stopped,
    NeverSettled,
    /// The error's type is in a crate that depends on this one.
    NoVm(Arc<dyn ErrName + Send + Sync>),
    NoThread,
    WrongThread,
    /// One side doesn't follow [`wire`](super::wire).
    Protocol,
}

impl fmt::Debug for PluginError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        bstr::BStr::new(&self.message()).fmt(f)
    }
}

impl PluginError {
    pub fn message(&self) -> Vec<u8> {
        match self {
            Self::Thrown(thrown)
            | Self::NotFound(thrown)
            | Self::NeedsTypes(thrown)
            | Self::UnknownType { thrown, .. } => thrown.clone(),
            Self::Unprintable => b"An exception was thrown.".to_vec(),
            Self::LoadedTwice(name) => {
                let twice = b"\" is loaded twice: here, and by plugins in bunfig.toml or --plugin";
                [b"The plugin \"", &name[..], twice].concat()
            }
            Self::Stopped => b"JavaScript was stopped.".to_vec(),
            Self::NeverSettled => {
                b"A promise never settled, and nothing is left to wait for.".to_vec()
            }
            Self::NoVm(error) => [
                b"Could not start JavaScript for the plugins: ",
                error.name(),
            ]
            .concat(),
            Self::NoThread => b"Could not start a thread for the plugins.".to_vec(),
            Self::WrongThread => b"This thread cannot run the plugins.".to_vec(),
            Self::Protocol => {
                b"Internal error while running JavaScript plugins. This is a bug in Bun.".to_vec()
            }
        }
    }
}
