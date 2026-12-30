//! Stands in for the crate `anyhow`, so that the test needs nothing from crates.io. bun-native-plugin re-exports
//! the crate and names `anyhow::Result`, and `?` in a plugin turns the crate's error into `anyhow::Error`.
#[derive(Debug)]
pub struct Error(pub String);

impl<E: std::error::Error> From<E> for Error {
    fn from(error: E) -> Self {
        Error(error.to_string())
    }
}

pub type Result<T, E = Error> = core::result::Result<T, E>;
