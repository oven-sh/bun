use bun_ast::Msg;
use bun_core::strings;
use bun_sema::{hir, messages};
use bun_sema_driver as driver;

use crate::diagnostic_codes::Code;
use crate::load::source_provider::DataRefusal;

/// Why a file throws where it is loaded.
#[derive(Clone)]
pub(crate) enum Refusal {
    BlankJson,
    InvalidJson,
    EarlyError {
        error: hir::Diagnostic,
        at: (u32, u32),
    },
    Reported(Box<driver::Diagnostic>),
    Compiler {
        code: Code,
        arguments: Vec<Vec<u8>>,
        at: Option<(u32, u32)>,
    },
    /// The first error that a parser of data, a plugin or the bundler logged.
    Logged(Box<Msg>),
}

impl Refusal {
    pub(crate) fn message(&self) -> Vec<u8> {
        let (mut message, at) = match self {
            Refusal::BlankJson => (DataRefusal::BlankJson.message(), None),
            Refusal::InvalidJson => (
                b"JSON Parse error: Unable to parse JSON string".to_vec(),
                None,
            ),
            Refusal::EarlyError { error, at } => {
                let mut message = Vec::new();
                if let Some((_, template)) = messages::message(error.code) {
                    messages::format(&mut message, template, &error.args);
                }
                (message, Some(*at))
            }
            Refusal::Reported(error) => {
                let first_line = strings::split(&error.text, b"\n").next();
                let at = (error.line, error.column);
                (first_line.unwrap_or_default().to_vec(), Some(at))
            }
            Refusal::Compiler {
                code,
                arguments,
                at,
            } => (code.message(arguments), *at),
            Refusal::Logged(error) => (error.data.text.to_vec(), None),
        };
        if let Some((line, column)) = at {
            message.extend_from_slice(format!(" ({line}:{column})").as_bytes());
        }
        message
    }
}
