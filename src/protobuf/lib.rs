//! The `proto` loader: compiles a Protocol Buffers schema to the text of a TypeScript module.

mod emit;
mod error;
mod lexer;
mod parser;
mod program;
mod schema;

use bun_ast::Log;

pub use error::{Error, Result};

#[derive(Clone, Copy, Default)]
pub(crate) struct Span {
    pub(crate) start: usize,
    pub(crate) len: usize,
}

pub(crate) struct Failure {
    span: Span,
    message: String,
}

impl Failure {
    pub(crate) fn new(span: Span, message: impl Into<String>) -> Failure {
        Failure {
            span,
            message: message.into(),
        }
    }
}

/// Whether the module can import `bun:grpc` for the clients and the routes of its services.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Target {
    Bun,
    Other,
}

impl From<bun_ast::Target> for Target {
    fn from(target: bun_ast::Target) -> Target {
        match target.is_bun() {
            true => Target::Bun,
            false => Target::Other,
        }
    }
}

/// `None` if there is no such file, `Err` with the reason if there is one that cannot be read.
pub type Read = Result<Option<Vec<u8>>, &'static [u8]>;

/// The paths are native paths.
pub struct Options<'a> {
    pub target: Target,
    pub read: &'a dyn Fn(&[u8]) -> Read,
    /// Whether an import of this file without a `type` attribute gets the `proto` loader.
    pub is_schema_by_name: &'a dyn Fn(&[u8]) -> bool,
}

pub fn compile(path: &[u8], schema: &[u8], options: &Options<'_>) -> Result<Vec<u8>> {
    let files = program::load(path, schema, options.read)?;
    let program = program::Program::new(&files)?;
    emit::emit(&program, options).map(String::into_bytes)
}

pub fn compile_or_log(
    path: &[u8],
    schema: &[u8],
    options: &Options<'_>,
    log: &Log,
) -> Option<Vec<u8>> {
    let module = compile(path, schema, options);
    module.map_err(|error| error.add_to(log, path, schema)).ok()
}

/// Why a named pipe, a socket or a device is not read.
pub const NOT_A_FILE: &[u8] = b"it is not a regular file";

pub fn read_from_disk(path: &[u8]) -> Read {
    use bun_sys::{EntryKind, Fd, File, O};
    const MAX_SIZE: usize = 64 << 20;
    // Without `O_NONBLOCK`, opening a named pipe waits for a writer.
    let file = match File::openat(Fd::cwd(), path, O::RDONLY | O::NONBLOCK, 0) {
        Ok(file) => file,
        // A directory far above the project may refuse to be searched.
        Err(_) if !bun_sys::exists_z(&bun_paths::Path::from(path)) => return Ok(None),
        Err(error) => return Err(error.name()),
    };
    let found = file.stat().map_err(|error| error.name())?;
    match bun_sys::kind_from_mode(found.st_mode as _) {
        EntryKind::File => {}
        EntryKind::Directory => return Err(b"EISDIR"),
        _ => return Err(NOT_A_FILE),
    }
    // Files in `/proc` have more than their size says.
    let (mut text, mut part) = (Vec::new(), vec![0; 16 << 10]);
    while text.len() <= MAX_SIZE {
        match file.read(&mut part).map_err(|error| error.name())? {
            0 => return Ok(Some(text)),
            count => text.extend_from_slice(&part[..count]),
        }
    }
    Err(b"it is larger than 64 MiB")
}
