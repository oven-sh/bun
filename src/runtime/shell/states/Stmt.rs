use crate::shell::ExitCode;
use crate::shell::ast;
use crate::shell::interpreter::{EnvId, Interpreter, Node, NodeId, StateKind, log};
use crate::shell::io::IO;
use crate::shell::states::base::Base;
use crate::shell::yield_::Yield;

pub(crate) struct Stmt<'a> {
    pub(crate) base: Base,
    pub node: &'a ast::Stmt<'a>,
    pub(crate) exit_code: Option<ExitCode>,
    pub(crate) currently_executing: Option<NodeId>,
    pub(crate) io: IO,
}

impl<'a> Stmt<'a> {
    pub(crate) fn init(
        interp: &mut Interpreter<'a>,
        shell: EnvId,
        node: &'a ast::Stmt<'a>,
        parent: NodeId,
        io: IO,
    ) -> NodeId {
        let id = interp.alloc_node(Node::Stmt(Stmt {
            base: Base::new(parent, shell),
            node,
            exit_code: None,
            currently_executing: None,
            io,
        }));
        log!("Stmt {} init", id);
        id
    }

    pub(crate) fn start(interp: &Interpreter, this: NodeId) -> Yield {
        let me = interp.as_stmt(this);
        debug_assert!(me.exit_code.is_none());
        debug_assert!(me.currently_executing.is_none());
        Yield::Next(this)
    }

    pub(crate) fn next(interp: &mut Interpreter, this: NodeId) -> Yield {
        let me = interp.as_stmt(this);
        let (None, Some(expr)) = (me.exit_code, me.node.expr) else {
            return interp.child_done(me.base.parent, this, me.exit_code.unwrap_or(0));
        };
        let (shell, io) = (me.base.shell, me.io.clone());
        let (child, y) = interp.spawn_expr(shell, &expr, this, io);
        interp.as_stmt_mut(this).currently_executing = child;
        y
    }

    pub(crate) fn child_done(
        interp: &mut Interpreter,
        this: NodeId,
        child: NodeId,
        exit_code: ExitCode,
    ) -> Yield {
        log!("Stmt {} childDone exit={}", this, exit_code);
        {
            let me = interp.as_stmt_mut(this);
            me.exit_code = Some(exit_code);
            me.currently_executing = None;
        }
        // Async children are *not* freed here (they outlive their parent's
        // notion of "done").
        if !matches!(interp.node(child).kind(), StateKind::Async) {
            interp.deinit_node(child);
        }
        Yield::Next(this)
    }

    pub(crate) fn deinit(interp: &mut Interpreter, this: NodeId) {
        let exec = interp.as_stmt_mut(this).currently_executing.take();
        if let Some(exec) = exec {
            interp.deinit_node(exec);
        }
    }
}
