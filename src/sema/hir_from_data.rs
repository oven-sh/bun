mod builder;

use crate::atom::{Atom, Interner};
use crate::hir::{ExprId, File};
use crate::session::Arena;

#[derive(Copy, Clone, PartialEq, Debug)]
pub enum DataValue<'a> {
    Undefined,
    Null,
    Boolean(bool),
    Number(f64),
    String(Atom),
    BigInt(Atom),
    Array(&'a [DataValue<'a>]),
    Object(&'a [(Atom, DataValue<'a>)]),
    Temporal { class: Atom, text: Atom },
}

#[derive(Copy, Clone, PartialEq, Debug)]
pub enum DataModule<'a> {
    Value {
        default: &'a DataValue<'a>,
        exports_keys: bool,
    },
    MarkedDefault(&'a DataValue<'a>),
    RuntimeRequire {
        specifier: Atom,
        loader_type: Option<Atom>,
        member: Option<Atom>,
    },
    NativeAddon {
        path: Atom,
    },
    CompiledC {
        path: Atom,
        /// None if the code may reach the engine, with Node-API or by way of a library.
        functions: Option<&'a [Atom]>,
    },
    EmbeddedFile {
        path: Atom,
    },
    FileInPlace(&'a DataValue<'a>),
    Database {
        path: Atom,
        place: DatabasePlace,
    },
    Page,
}

pub const FOLDER_OF_DATABASE: &[u8] = b"bun-folder-of-database:";

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum DatabasePlace {
    Disk,
    Executable,
    WorkingDirectory,
}

#[derive(Copy, Clone, PartialEq, Debug)]
pub enum HostValue<'s> {
    Data(&'s DataValue<'s>),
    Deferred,
}

pub struct DataModuleTree<'s> {
    pub file: File<'s>,
    pub host_values: &'s [(ExprId, HostValue<'s>)],
}

pub fn module_from_data<'s>(
    module: &DataModule<'s>,
    atoms: &Interner<'s>,
    arena: &'s Arena,
) -> DataModuleTree<'s> {
    builder::build(module, atoms, arena)
}
