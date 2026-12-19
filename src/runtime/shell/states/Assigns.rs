//! In pipeline expressions, assigns (e.g. `FOO=bar BAR=baz | echo hi`) have
//! no effect on the environment of the shell, so we can skip them.

use crate::shell::ast;
use crate::shell::interpreter::{EnvId, Interpreter, Node, NodeId, StateKind};
use crate::shell::states::base::Base;
use crate::shell::states::expansion::Expansion;
use crate::shell::yield_::Yield;
use crate::shell::{EnvStr, ExitCode};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum AssignCtx {
    Cmd,
    Shell,
}

pub(crate) struct Assigns<'a> {
    pub(crate) base: Base,
    pub node: &'a [ast::Assign<'a>],
    pub(crate) state: AssignsState,
    pub ctx: AssignCtx,
    /// Exit code of the last `$(...)` in the values, else 0.
    pub(crate) cmd_subst_exit: ExitCode,
}

#[derive(Default)]
pub(crate) enum AssignsState {
    #[default]
    Idle,
    Expanding {
        idx: u32,
    },
    Done,
}

impl<'a> Assigns<'a> {
    pub(crate) fn init(
        interp: &mut Interpreter<'a>,
        shell: EnvId,
        node: &'a [ast::Assign<'a>],
        parent: NodeId,
        ctx: AssignCtx,
    ) -> NodeId {
        interp.alloc_node(Node::Assigns(Assigns {
            base: Base::new(parent, shell),
            node,
            state: AssignsState::Idle,
            ctx,
            cmd_subst_exit: 0,
        }))
    }

    pub(crate) fn start(_interp: &Interpreter, this: NodeId) -> Yield {
        Yield::Next(this)
    }

    pub(crate) fn next(interp: &mut Interpreter, this: NodeId) -> Yield {
        loop {
            let (shell, assigns) = {
                let me = interp.as_assigns(this);
                (me.base.shell, me.node)
            };
            match interp.as_assigns(this).state {
                AssignsState::Idle => {
                    interp.as_assigns_mut(this).state = AssignsState::Expanding { idx: 0 };
                    continue;
                }
                AssignsState::Expanding { idx } => {
                    if (idx as usize) >= assigns.len() {
                        interp.as_assigns_mut(this).state = AssignsState::Done;
                        continue;
                    }
                    let atom = &assigns[idx as usize].value;
                    let child = Expansion::init(interp, shell, atom, this, true);
                    return Expansion::start(interp, child);
                }
                AssignsState::Done => {
                    let me = interp.as_assigns(this);
                    let parent = me.base.parent;
                    let exit = if matches!(interp.node(parent).kind(), StateKind::Cmd) {
                        // The command goes on, and has a status of its own.
                        0
                    } else {
                        me.cmd_subst_exit
                    };
                    return interp.child_done(parent, this, exit);
                }
            }
        }
    }

    pub(crate) fn child_done(
        interp: &mut Interpreter,
        this: NodeId,
        child: NodeId,
        exit_code: ExitCode,
    ) -> Yield {
        // Child is always an Expansion.
        if exit_code != 0 {
            interp.deinit_node(child);
            interp.as_assigns_mut(this).state = AssignsState::Done;
            let parent = interp.as_assigns(this).base.parent;
            return interp.child_done(parent, this, 1);
        }

        let out = Expansion::take_out(interp, child);
        interp.deinit_node(child);

        let (node, ctx, shell) = {
            let me = interp.as_assigns_mut(this);
            if let Some(exit) = out.cmd_subst_exit {
                me.cmd_subst_exit = exit;
            }
            (me.node, me.ctx, me.base.shell)
        };
        let AssignsState::Expanding { idx } = &mut interp.as_assigns_mut(this).state else {
            unreachable!("Assigns child_done outside Expanding")
        };
        // `idx` was bounds-checked in `next` before spawning the child.
        let label = node[*idx as usize].label;
        *idx += 1;

        // Join multi-word expansions with a single space. `ExpansionOut` stores all words contiguously in `buf`
        // with `bounds` marking inter-word offsets, so the merged value is
        // `buf` with a space inserted at each boundary.
        let value: Vec<u8> = if out.bounds.is_empty() {
            out.buf
        } else {
            let mut merged = Vec::with_capacity(out.buf.len() + out.bounds.len());
            let mut prev = 0usize;
            for &b in &out.bounds {
                merged.extend_from_slice(&out.buf[prev..b as usize]);
                merged.push(b' ');
                prev = b as usize;
            }
            merged.extend_from_slice(&out.buf[prev..]);
            merged
        };

        interp.envs[shell].assign_var(
            EnvStr::Slice(label),
            EnvStr::init_ref_counted(value.into_boxed_slice()),
            ctx,
        );

        Yield::Next(this)
    }
}
