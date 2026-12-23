use bstr::BStr;
use bun_sema::program::HostLoader;
use bun_sema_driver::host::to_native;
use bun_sema_driver::{self as driver, Incomplete};

use super::engine_records::text_or_template;
use super::int32_flows::write_int32_message;
use super::sink::append_location;
use super::{Int32Flow, SourcePosition};
use crate::builtins::{RuntimeFunction, table};
use crate::engine::{RejectedOptionWord, UserDiagnosticRecord};
use crate::ir::generated::InternalErrorKind;
use crate::load::react_compiler::UnsupportedNode;
use crate::statistics::Stage;

pub(crate) enum InternalError {
    RuntimeDefineIsNoJson {
        name: Vec<u8>,
    },
    UnknownHostLoader {
        loader: HostLoader,
        path: Vec<u8>,
    },
    LoadedAsCode {
        path: Vec<u8>,
    },
    DeferredLoadNeverAnswered {
        namespace: Vec<u8>,
        path: Vec<u8>,
    },
    ReactCompilerNodeUnsupported {
        node: UnsupportedNode,
        path: Vec<u8>,
    },
    ReactCompilerNameBoundElsewhere {
        name: Vec<u8>,
        line: usize,
        path: Vec<u8>,
    },
    WorkerFileFoundAtDepthOfDiskAlone {
        path: Vec<u8>,
    },
    PublicPathShared {
        public_path: Vec<u8>,
        display_paths: [Vec<u8>; 2],
    },
    FileAboveHighestFolder {
        path: Vec<u8>,
    },
    NoPayload {
        path: Vec<u8>,
    },
    LibraryFunctionsRemoved(Vec<RuntimeFunction>),
    LibraryModulesRemoved(Vec<RemovedModule>),
    NotFullyChecked(Incomplete),
    FileNotLowered,
    FunctionNotPassedOn,
    OptionWordRejected(RejectedOptionWord),
    NeitherImageNorError,
    /// An error that no program can cause.
    Diagnostic {
        stage: Stage,
        diagnostic: Box<driver::Diagnostic>,
        shown_path: Option<Vec<u8>>,
        source: Vec<u8>,
    },
    Engine {
        kind: InternalErrorKind,
        said_by_engine: Vec<u8>,
        position: Option<SourcePosition>,
    },
    EngineDiagnosticInRuntime {
        record: Box<UserDiagnosticRecord>,
        flow: Option<Box<Int32Flow>>,
        said_by_engine: Vec<u8>,
        path: Vec<u8>,
    },
}

pub(crate) enum RemovedModule {
    Path(Vec<u8>),
    Number(u32),
}

#[cfg(test)]
impl std::fmt::Debug for InternalError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        std::fmt::Debug::fmt(BStr::new(&self.message()), f)
    }
}

impl InternalError {
    pub(crate) fn stage(&self) -> Stage {
        match self {
            InternalError::RuntimeDefineIsNoJson { .. }
            | InternalError::UnknownHostLoader { .. }
            | InternalError::LoadedAsCode { .. }
            | InternalError::DeferredLoadNeverAnswered { .. }
            | InternalError::ReactCompilerNodeUnsupported { .. }
            | InternalError::ReactCompilerNameBoundElsewhere { .. }
            | InternalError::WorkerFileFoundAtDepthOfDiskAlone { .. }
            | InternalError::PublicPathShared { .. }
            | InternalError::FileAboveHighestFolder { .. }
            | InternalError::NoPayload { .. }
            | InternalError::LibraryFunctionsRemoved(_)
            | InternalError::LibraryModulesRemoved(_) => Stage::Load,
            InternalError::NotFullyChecked(_) => Stage::Check,
            InternalError::FileNotLowered => Stage::Lower,
            InternalError::FunctionNotPassedOn => Stage::LinkAndEmit,
            InternalError::OptionWordRejected(_) | InternalError::NeitherImageNorError => {
                Stage::Any
            }
            InternalError::Diagnostic { stage, .. } => *stage,
            InternalError::Engine { kind, .. } => kind.stage(),
            InternalError::EngineDiagnosticInRuntime { record, .. } => record.kind.stage(),
        }
    }

    pub(crate) fn message(&self) -> Vec<u8> {
        match self {
            InternalError::RuntimeDefineIsNoJson { name } => {
                [b"runtime define ", &name[..], b" is not valid JSON"].concat()
            }
            InternalError::UnknownHostLoader { loader, path } => {
                let path = BStr::new(to_native(path));
                format!("unknown host loader {} for {path}", loader.0).into_bytes()
            }
            InternalError::LoadedAsCode { path } => {
                let path = BStr::new(to_native(path));
                format!("{path} was loaded as code").into_bytes()
            }
            InternalError::DeferredLoadNeverAnswered { namespace, path } => {
                let start = b"a deferred load was never answered: ";
                [start, &namespace[..], b":", path].concat()
            }
            InternalError::ReactCompilerNodeUnsupported { node, path } => {
                let (name, path) = (node.name(), BStr::new(to_native(path)));
                format!("React Compiler output has a {name} node in {path}").into_bytes()
            }
            InternalError::ReactCompilerNameBoundElsewhere { name, line, path } => {
                let (name, path) = (BStr::new(name), BStr::new(to_native(path)));
                format!(
                    "React Compiler output binds {name} of line {line} in {path} to another declaration"
                )
                .into_bytes()
            }
            InternalError::WorkerFileFoundAtDepthOfDiskAlone { path } => {
                let start = b"only at the depth of the disk does the code of a Worker lead to ";
                [start, &path[..]].concat()
            }
            InternalError::PublicPathShared {
                public_path,
                display_paths: [first, second],
            } => {
                let start = b"two modules have the path ";
                [start, &public_path[..], b": ", first, b", ", second].concat()
            }
            InternalError::FileAboveHighestFolder { path } => {
                let start = b"the folders of the executable end below this file: ";
                [start, to_native(path)].concat()
            }
            InternalError::NoPayload { path } => [b"no payload for ", to_native(path)].concat(),
            InternalError::LibraryFunctionsRemoved(functions) => {
                let name = |&function: &RuntimeFunction| match table::runtime_function(function) {
                    Some(data) => format!("{} of {}", data.export_name, data.file),
                    None => format!("number {}", function.0),
                };
                let names: Vec<String> = functions.iter().map(name).collect();
                format!(
                    "the program calls built-in functions that the load stage removed: {}",
                    names.join(", ")
                )
                .into_bytes()
            }
            InternalError::LibraryModulesRemoved(modules) => {
                let name = |module: &RemovedModule| match module {
                    RemovedModule::Path(path) => BStr::new(path).to_string(),
                    RemovedModule::Number(number) => format!("number {number}"),
                };
                let names: Vec<String> = modules.iter().map(name).collect();
                format!(
                    "the program evaluates built-in modules that the load stage removed: {}",
                    names.join(", ")
                )
                .into_bytes()
            }
            InternalError::NotFullyChecked(file) => file.message(to_native(&file.path)),
            InternalError::FileNotLowered => b"a file was not lowered and has no error".to_vec(),
            InternalError::FunctionNotPassedOn => {
                b"the program refers to a function that the link stage did not pass on".to_vec()
            }
            InternalError::OptionWordRejected(rejected) => rejected.sentence.clone(),
            InternalError::NeitherImageNorError => {
                b"the engine returned neither an image nor an error".to_vec()
            }
            InternalError::Diagnostic {
                diagnostic,
                shown_path,
                source,
                ..
            } => {
                let mut message = format!("TS{}: ", diagnostic.code).into_bytes();
                message.extend_from_slice(&diagnostic.text);
                if let Some(path) = shown_path {
                    append_location(&mut message, path, diagnostic.line, diagnostic.column);
                }
                if !source.is_empty() {
                    message.extend_from_slice(b": ");
                    message.extend_from_slice(source);
                }
                message
            }
            InternalError::Engine {
                kind,
                said_by_engine,
                position,
            } => {
                let text = text_or_template(said_by_engine, kind.message());
                let mut message = [kind.name().as_bytes(), b": ", text].concat();
                if let Some(position) = position {
                    append_location(&mut message, &position.path, position.line, position.column);
                }
                message
            }
            InternalError::EngineDiagnosticInRuntime {
                record,
                flow,
                said_by_engine,
                path,
            } => {
                let mut message = match write_int32_message(record, flow.as_deref()) {
                    Some((written, _)) => written,
                    None => text_or_template(said_by_engine, record.kind.message()).to_vec(),
                };
                if !path.is_empty() {
                    message.extend_from_slice(b" at ");
                    message.extend_from_slice(path);
                }
                message
            }
        }
    }
}
