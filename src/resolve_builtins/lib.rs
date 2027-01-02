#![allow(non_snake_case)]
#![warn(unused_must_use)]
#[path = "HardcodedModule.rs"]
pub mod HardcodedModule;

pub use HardcodedModule::{
    Alias, Cfg, Gate, HardcodedModule as Module, POLICIES, Provider, are_internals_sealed,
    expose_internals_enabled, node_builtin_ids, resolve_bare_ffi_as_package, seal_internals,
    set_expose_internals_enabled, set_resolves_internal_as_package,
};
pub mod node_builtins;
