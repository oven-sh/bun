#![allow(non_snake_case)]
#![warn(unused_must_use)]
#[path = "HardcodedModule.rs"]
pub mod HardcodedModule;

pub use HardcodedModule::{
    Alias, Cfg, HardcodedModule as Module, Provider, are_internals_sealed,
    expose_internals_enabled, seal_internals, set_expose_internals_enabled,
    set_stream_iter_enabled, stream_iter_enabled,
};
pub mod node_builtins;
pub mod vitest_with_chai;
