#![warn(unused_must_use)]
pub mod copy_on_write;
pub mod env_loader;
pub mod error;
pub mod no_proxy;

pub use error::{Error, Result};

pub use env_loader::{
    DirEntryKeys, DotEnvBehavior, DotEnvFileSuffix, HAS_NO_CLEAR_SCREEN_CLI_FLAG, HashTable,
    HashTableValue, INSTANCE, Loader, Map, S3Credentials, instance, set_instance,
};

/// `dotenv::map::{HashTable, Entry}` namespace expected by `install_jsc::ini_jsc` et al.
/// Thin re-export module so callers can name the storage type without reaching into
/// `env_loader` directly.
pub mod map {
    pub use crate::env_loader::{HashTable, HashTableValue as Entry};
}
