//! Base header struct embedded in every state-machine node.

use crate::shell::interpreter::{EnvId, NodeId};

pub(crate) struct Base {
    /// Index of the parent node in `Interpreter::nodes`, or
    /// `NodeId::INTERPRETER` if the parent is the interpreter itself.
    pub(crate) parent: NodeId,
    pub(crate) shell: EnvId,
    /// This node, or the part of it that decides its status, was killed by a
    /// Ctrl+C the interpreter left to it. See `Interpreter::propagate_interrupt`.
    pub(crate) interrupted: bool,
}

impl Base {
    pub(crate) fn new(parent: NodeId, shell: EnvId) -> Self {
        Self {
            parent,
            shell,
            interrupted: false,
        }
    }
}
