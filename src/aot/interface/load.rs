#[path = "../load/source_provider.rs"]
pub mod source_provider;

/// The packages that declare Bun's types, as Bun carries them: their type root, and each file with its path. An executable
/// that keeps a caller of this and not the compiler keeps them too.
pub use crate::linked::bun_aot_carried_bun_types as carried_bun_types;

pub(crate) mod data_modules {
    pub(crate) use crate::linked::bun_aot_parse_json as parse_json;
}

pub(crate) mod loaders {
    pub(crate) use crate::module_keys::loader_name;
}
