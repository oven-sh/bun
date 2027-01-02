//! The interpreter for the shell language
//!
//! There are several constraints on the Bun shell language that make this
//! interpreter implementation unique:
//!
//! 1. We try to keep everything in the Bun process as much as possible for
//!    performance reasons and also to leverage Bun's existing IO/FS code
//! 2. We try to use non-blocking IO operations as much as possible so the
//!    shell does not block the main JS thread
//!
//! The idea is that this is a tree-walking interpreter — except instead of
//! iteratively walking the AST, we build a tree of state-machine nodes so we
//! can suspend/resume without blocking the main thread, driven in
//! continuation-passing style by `Yield::run`.
//!
//! ## NodeId arena
//!
//! A parent/child back-pointer tree would be borrow-checker hostile
//! (overlapping `&mut` of parent and child), so all state nodes live in a
//! flat `Vec<Node>` owned by the `Interpreter`. Nodes refer to each other
//! (and to their parent) by `NodeId` — a `u32` index. Dispatch is a single
//! hoisted `match` on the parent's tag (`Interpreter::child_done`), which
//! keeps the per-tick hot path inlined (see PORTING.md §Dispatch hot-path).
//!
//! State methods take `(&mut Interpreter, this: NodeId)` and look their
//! own data up via `interp.as_<state>(this)` / `interp.as_<state>_mut(this)`.

use bun_collections::VecExt;
use bun_event_loop::AnyTaskWithExtraContext::{AnyTaskWithExtraContext, MiniTask};
use bun_event_loop::BoxedTask;
use bun_jsc::bindgen::{JsLocal, JsPayload as _, JsScope, JsWrapper};
use bun_jsc::{HasJsRef as _, JsRef};
use bun_ptr::{AliasableBox, RefPtr};
use core::cell::{Cell, RefCell};
use core::fmt;
use core::ptr::NonNull;
use std::rc::Rc;
use std::sync::atomic::Ordering;

use bun_sys::{self, Fd, File};

pub(crate) use crate::generated_bindgen::interpreter::js_ShellInterpreter as js;
pub(crate) use crate::shell::env_map::EnvMap;
use crate::shell::io::IO;
use crate::shell::io_writer;
use crate::shell::ref_counted_str::RefCountedStr;
use crate::shell::states::assigns::Assigns;
use crate::shell::states::r#async::Async;
use crate::shell::states::base::Base;
use crate::shell::states::binary::Binary;
pub(crate) use crate::shell::states::cmd::Cmd;
use crate::shell::states::cond_expr::CondExpr;
use crate::shell::states::expansion::Expansion;
use crate::shell::states::r#if::If;
use crate::shell::states::pipeline::Pipeline;
use crate::shell::states::script::Script;
use crate::shell::states::stmt::Stmt;
use crate::shell::states::subshell::Subshell;
use crate::shell::stdin_pipe::StdinPipe;
use crate::shell::yield_::Yield;
use crate::shell::{EnvStr, ShellErr, ast};

bun_core::declare_scope!(SHELL, visible);

/// `log!("...")` — scoped debug logger for the shell interpreter. Expands to
/// nothing in release; the `SHELL` static is referenced by absolute path so
/// callers don't need it in scope.
#[macro_export]
macro_rules! shell_log {
    ($fmt:literal $(, $arg:expr)* $(,)?) => {{
        #[allow(unused_imports)]
        use $crate::shell::interpreter::SHELL;
        bun_core::scoped_log!(SHELL, $fmt $(, $arg)*);
    }};
}
pub(crate) use shell_log as log;

// ────────────────────────────────────────────────────────────────────────────
// NodeId arena
// ────────────────────────────────────────────────────────────────────────────

/// Index into `Interpreter::nodes`.
#[repr(transparent)]
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct NodeId(pub(crate) u32);

impl NodeId {
    /// Sentinel: "the parent is the Interpreter itself". The root `Script`
    /// node uses this. `Interpreter::child_done` special-cases it.
    pub(crate) const INTERPRETER: NodeId = NodeId(u32::MAX);
    /// Sentinel for "no node" (e.g. an `Option<NodeId>` packed as a plain id).
    pub(crate) const NONE: NodeId = NodeId(u32::MAX - 1);

    #[inline]
    pub(crate) fn idx(self) -> usize {
        self.0 as usize
    }
}

impl fmt::Display for NodeId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if *self == NodeId::INTERPRETER {
            write!(f, "Node(interp)")
        } else {
            write!(f, "Node#{}", self.0)
        }
    }
}

/// One slot in the interpreter's state arena. All state structs
/// live as enum variants in a single `Vec<Node>` so the only outstanding
/// borrow at any time is `&mut Interpreter`.
pub(crate) enum Node<'a> {
    /// Freed slot, available for reuse by `alloc_node`. Stores the next free slot, or `NodeId::NONE`.
    Free(NodeId),
    Script(Script<'a>),
    Stmt(Stmt<'a>),
    Binary(Binary<'a>),
    Pipeline(Pipeline<'a>),
    Cmd(Cmd<'a>),
    Assigns(Assigns<'a>),
    Expansion(Expansion<'a>),
    If(If<'a>),
    CondExpr(CondExpr<'a>),
    Async(Async<'a>),
    Subshell(Subshell<'a>),
}

impl Node<'_> {
    pub(crate) fn kind(&self) -> StateKind {
        match self {
            Node::Free(_) => StateKind::Free,
            Node::Script(_) => StateKind::Script,
            Node::Stmt(_) => StateKind::Stmt,
            Node::Binary(_) => StateKind::Binary,
            Node::Pipeline(_) => StateKind::Pipeline,
            Node::Cmd(_) => StateKind::Cmd,
            Node::Assigns(_) => StateKind::Assign,
            Node::Expansion(_) => StateKind::Expansion,
            Node::If(_) => StateKind::IfClause,
            Node::CondExpr(_) => StateKind::Condexpr,
            Node::Async(_) => StateKind::Async,
            Node::Subshell(_) => StateKind::Subshell,
        }
    }

    /// Every state struct embeds a `Base` header at a known field; this is the
    /// hoisted accessor.
    pub(crate) fn base(&self) -> Option<&Base> {
        match self {
            Node::Free(_) => None,
            Node::Script(s) => Some(&s.base),
            Node::Stmt(s) => Some(&s.base),
            Node::Binary(s) => Some(&s.base),
            Node::Pipeline(s) => Some(&s.base),
            Node::Cmd(s) => Some(&s.base),
            Node::Assigns(s) => Some(&s.base),
            Node::Expansion(s) => Some(&s.base),
            Node::If(s) => Some(&s.base),
            Node::CondExpr(s) => Some(&s.base),
            Node::Async(s) => Some(&s.base),
            Node::Subshell(s) => Some(&s.base),
        }
    }

    fn base_mut(&mut self) -> Option<&mut Base> {
        match self {
            Node::Free(_) => None,
            Node::Script(s) => Some(&mut s.base),
            Node::Stmt(s) => Some(&mut s.base),
            Node::Binary(s) => Some(&mut s.base),
            Node::Pipeline(s) => Some(&mut s.base),
            Node::Cmd(s) => Some(&mut s.base),
            Node::Assigns(s) => Some(&mut s.base),
            Node::Expansion(s) => Some(&mut s.base),
            Node::If(s) => Some(&mut s.base),
            Node::CondExpr(s) => Some(&mut s.base),
            Node::Async(s) => Some(&mut s.base),
            Node::Subshell(s) => Some(&mut s.base),
        }
    }
}

/// Generate `Interpreter::as_<kind>{,_mut}` typed accessors. These panic on
/// tag mismatch.
macro_rules! node_accessors {
    ($($variant:ident => $ty:ident, $get:ident, $get_mut:ident);* $(;)?) => {
        impl<'a> Node<'a> {
            $(
                #[inline]
                #[track_caller]
                pub(crate) fn $get_mut(&mut self) -> &mut $ty<'a> {
                    match self {
                        Node::$variant(v) => v,
                        other => panic!(
                            concat!("expected Node::", stringify!($variant), ", got {:?}"),
                            other.kind()
                        ),
                    }
                }
            )*
        }

        impl<'a> Interpreter<'a> {
            $(
                #[inline]
                #[track_caller]
                pub(crate) fn $get(&self, id: NodeId) -> &$ty<'a> {
                    match &self.nodes[id.idx()] {
                        Node::$variant(v) => v,
                        other => panic!(
                            concat!("expected Node::", stringify!($variant), " at {}, got {:?}"),
                            id, other.kind()
                        ),
                    }
                }
                #[inline]
                #[track_caller]
                pub(crate) fn $get_mut(&mut self, id: NodeId) -> &mut $ty<'a> {
                    self.nodes[id.idx()].$get_mut()
                }
            )*
        }
    };
}

node_accessors! {
    Script    => Script,    as_script,    as_script_mut;
    Stmt      => Stmt,      as_stmt,      as_stmt_mut;
    Binary    => Binary,    as_binary,    as_binary_mut;
    Pipeline  => Pipeline,  as_pipeline,  as_pipeline_mut;
    Cmd       => Cmd,       as_cmd,       as_cmd_mut;
    Assigns   => Assigns,   as_assigns,   as_assigns_mut;
    Expansion => Expansion, as_expansion, as_expansion_mut;
    If        => If,        as_if,        as_if_mut;
    CondExpr  => CondExpr,  as_condexpr,  as_condexpr_mut;
    Async     => Async,     as_async,     as_async_mut;
    Subshell  => Subshell,  as_subshell,  as_subshell_mut;
}

// ────────────────────────────────────────────────────────────────────────────
// Small types
// ────────────────────────────────────────────────────────────────────────────

pub(crate) type ExitCode = u16;

#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq, Debug, strum::IntoStaticStr)]
pub enum StateKind {
    Free,
    Script,
    Stmt,
    Assign,
    Cmd,
    Binary,
    Pipeline,
    Expansion,
    IfClause,
    Condexpr,
    Async,
    Subshell,
}

/// The global, the shell promise's `reject` function and the error to call it with. Kept on the stack, where the GC sees it.
pub(crate) type Rejection<'a> = (
    &'a crate::jsc::JSGlobalObject,
    crate::jsc::JSValue,
    crate::jsc::JSValue,
);

// ────────────────────────────────────────────────────────────────────────────
// Interpreter
// ────────────────────────────────────────────────────────────────────────────

/// This interpreter works by basically turning the AST into a state machine so
/// that execution can be suspended and resumed to support async.
pub(crate) struct Interpreter<'a> {
    /// Flat arena of state-machine nodes. Indices are `NodeId`s; freed slots
    /// are recycled via `free_head`.
    pub(crate) nodes: Vec<Node<'a>>,
    free_head: NodeId,

    root_io: IO,
    pub(crate) envs: ShellExecEnvs<'a>,

    event_loop: EventLoopHandle,
    /// The `ShellInterpreter` that owns this. `None` until `run_script`.
    owner: Option<ShellInterpreterPtr>,
    /// Copy of `ShellInterpreter::context`.
    context: Option<bun_jsc::ContextId>,

    pub(crate) async_commands_executing: u32,

    /// Set by [`ShellInterpreter::take_failure`].
    failed: bool,
    /// Set when the root `Script` finishes.
    exit_code: Option<ExitCode>,

    pub(crate) var_argv: VarArgv,

    /// Declared last: `'a` borrows its arena.
    args: ShellArgs<'a>,
}

/// What runs the script.
enum Host<'a> {
    Js(&'a crate::jsc::JSGlobalObject),
    Cli {
        mini: &'static bun_event_loop::MiniEventLoop::MiniEventLoop,
        ctx: &'a mut bun_options_types::context::ContextData,
    },
}

/// Source of the values of `$N`.
pub(crate) enum VarArgv {
    Vm {
        /// Lazily-populated UTF-8 cache of a Worker's argv.
        args_utf8: Vec<bun_core::Utf8Bytes<'static>>,
    },
    /// `bun run` CLI context on the mini event loop.
    Command(NonNull<bun_options_types::context::ContextData>),
}

/// Back-pointer for I/O callbacks and tasks. Dangles once the interpreter is dropped.
#[derive(Clone, Copy)]
pub(crate) struct ShellInterpreterPtr(NonNull<ShellInterpreter>);

impl ShellInterpreterPtr {
    pub(crate) fn new(interp: &ShellInterpreter) -> Self {
        Self(NonNull::from(interp))
    }

    /// SAFETY: the interpreter outlives `'a`, and the caller runs on the thread of the interpreter.
    pub(crate) unsafe fn get<'a>(self) -> &'a ShellInterpreter {
        // SAFETY: fn contract.
        unsafe { self.0.as_ref() }
    }
}

/// Payload of the JS class. I/O events and tasks point here.
pub(crate) struct ShellInterpreter {
    /// `None` after `drop_interp`. Re-entrant calls run from [`Yield::run`], outside the borrow.
    interp: RefCell<Option<Interpreter<'static>>>,

    pub(crate) event_loop: EventLoopHandle,

    keep_alive: bun_io::JsKeepAlive,
    /// The `Bun.ModuleGraph` context whose script started this (`run_from_js`), if any. Every
    /// child the script spawns belongs to it, and once it stops the script runs no further.
    pub(crate) context: Cell<Option<bun_jsc::ContextId>>,

    /// `None` on the mini event loop.
    global_this: Option<crate::jsc::GlobalRef>,

    quiet: bool,
    /// Set by `run_from_js`.
    started: Cell<bool>,
    /// Set by `finish`.
    exit_code: Cell<Option<ExitCode>>,
    /// The JS wrapper. Strong from `run_from_js` until `finish` has settled the promise.
    pub(crate) this_value: JsRef,
    pub(crate) estimated_size_for_gc: usize,
}

// ────────────────────────────────────────────────────────────────────────────
// Construction / standalone-exec entrypoints
// ────────────────────────────────────────────────────────────────────────────

impl ShellArgs<'static> {
    pub(crate) fn try_new<E>(
        build: impl for<'a> FnOnce(&'a bun_alloc::Arena) -> Result<ast::Script<'a>, E>,
    ) -> Result<Self, E> {
        let this = ShellArgs(AliasableBox::new(ShellArgsInner {
            script_ast: Cell::new(ast::Script { stmts: &[] }),
            __arena: bun_alloc::Arena::new(),
        }));
        // SAFETY: the arena is boxed and dropped last. `build` and `with_mut` are generic over `'a`,
        // so only `script_ast` and the owning `Interpreter` can store a borrow.
        let arena = unsafe { bun_ptr::detach_lifetime_ref(&this.0.__arena) };
        this.0.script_ast.set(build(arena)?);
        Ok(this)
    }

    /// Reports the arena's `allocated_bytes()` (a superset — tokens + strpool
    /// + AST nodes). This is for GC `estimatedSize` reporting only, where
    /// over-approximation is preferable to a tree walk.
    pub(crate) fn memory_cost(&self) -> usize {
        core::mem::size_of::<ShellArgsInner>() + self.0.__arena.allocated_bytes()
    }
}

/// Only used by the construction path (`ShellInterpreter::init`).
pub(crate) type ShellResult<T> = Result<T, ShellErr>;

impl Interpreter<'_> {
    /// Lex `src` (ASCII or Unicode), build a `Parser`, and return the root
    /// `ast::Script`. Tokens and AST nodes are bump-allocated into `arena`.
    ///
    /// On lex error, `out_lex_err` is populated and `ParseError::Lex` returned
    /// so the caller can `combineErrors()` for diagnostics; on parse error
    /// `out_parse_err` is populated likewise.
    pub(crate) fn parse<'a>(
        arena: &'a bun_alloc::Arena,
        src: &[u8],
        jsobjs_len: u32,
        jsstrings_to_escape: &[bun_core::String],
        out_parser: &mut Option<bun_shell_parser::Parser<'a>>,
        out_lex_result: &mut Option<bun_shell_parser::LexResult<'a>>,
    ) -> crate::Result<bun_shell_parser::ast::Script<'a>> {
        use crate::shell::shell_body::{LexerAscii, LexerUnicode, ParseError, Parser};
        let lex_result = if bun_core::is_all_ascii(src) {
            let mut lexer = LexerAscii::new(arena, src, jsstrings_to_escape, jsobjs_len);
            lexer.lex().map_err(crate::Error::from)?;
            lexer.get_result()
        } else {
            let mut lexer = LexerUnicode::new(arena, src, jsstrings_to_escape, jsobjs_len);
            lexer.lex().map_err(crate::Error::from)?;
            lexer.get_result()
        };
        if !lex_result.errors.is_empty() {
            *out_lex_result = Some(lex_result);
            return Err(ParseError::Lex.into());
        }
        Ok(out_parser.insert(Parser::new(arena, lex_result)).parse()?)
    }
}

impl ShellInterpreter {
    /// Builds the root `ShellExecEnv` (cwd from `getcwd()`, cwd_fd from `open(O_DIRECTORY)`),
    /// and dups stdin into an `IOReader`.
    /// stdout/stderr stay `.pipe` here — `setup_io_before_run()` (called from
    /// `run()`) upgrades them to real `IOWriter`s unless `quiet` was set.
    ///
    /// On success the returned interpreter owns `shargs`; on error `shargs` is
    /// dropped.
    ///
    /// Note: `allocator` parameter dropped (always global mimalloc).
    // `ShellErr` is the shared shell-wide error type defined in `shell_body.rs`;
    // boxing it here would change `pub fn` signatures across every
    // `?`-propagating shell caller.
    #[allow(clippy::result_large_err)]
    fn init(
        host: Host<'_>,
        shargs: ShellArgs<'static>,
        export_env: EnvMap<'static>,
        cwd_: Option<&[u8]>,
    ) -> ShellResult<ShellInterpreter> {
        let (event_loop, var_argv) = match host {
            Host::Js(global) => {
                // bun_vm() returns the live thread-local VM for a Bun-owned global; that
                // pointer is the live `jsc::EventLoop` `EventLoopHandle::init` expects.
                let event_loop = EventLoopHandle::init(global.bun_vm().event_loop_ptr());
                let var_argv = VarArgv::Vm {
                    args_utf8: Vec::new(),
                };
                (event_loop, var_argv)
            }
            Host::Cli { mini, ctx } => (
                EventLoopHandle::init_mini(mini),
                VarArgv::Command(NonNull::from(ctx)),
            ),
        };

        // ── cwd / cwd_fd ───────────────────────────────────────────────────
        // Hoisted PathBuffer so the error's borrowed `.path` stays valid until
        // we've converted it to an owned `ShellErr`. Heap-pooled (not stack) —
        // on Windows `MAX_PATH_BYTES` is ~96 KiB and `init` runs from
        // JS-triggered paths that may already be deep on the stack.
        let mut pathbuf = bun_paths::path_buffer_pool::get();
        let cwd_z = match bun_sys::getcwd_z(&mut pathbuf) {
            Ok(cwd) => cwd,
            Err(e) => return Err(ShellErr::new_sys(&e)),
        };

        let cwd_fd = match bun_sys::open(cwd_z, bun_sys::O::DIRECTORY | bun_sys::O::RDONLY, 0) {
            Ok(fd) => OwnedFd(fd),
            Err(e) => return Err(ShellErr::new_sys(&e)),
        };

        let cwd = RefCountedStr::init(cwd_z.as_bytes().into());

        // ── stdin ──────────────────────────────────────────────────────────
        log!("Duping stdin");
        let stdin_fd_res = if bun_core::output::stdio::is_stdin_null() {
            File::open(NULL_DEVICE, bun_sys::O::RDONLY, 0)
        } else {
            bun_sys::dup(Fd::stdin()).map(File::from_fd)
        };
        let stdin_fd = match stdin_fd_res {
            Ok(fd) => fd,
            Err(e) => return Err(ShellErr::new_sys(&e)),
        };

        let stdin_reader = IOReader::init(stdin_fd, event_loop, None);

        // ── assemble ───────────────────────────────────────────────────────
        let interpreter = ShellInterpreter {
            interp: RefCell::new(Some(Interpreter {
                nodes: Vec::new(),
                free_head: NodeId::NONE,
                root_io: IO {
                    stdin: crate::shell::io::InKind::Fd(stdin_reader),
                    // `setup_io_before_run()` upgrades these to IOWriters if `!quiet`.
                    stdout: crate::shell::io::OutKind::Pipe(EnvId::ROOT),
                    stderr: crate::shell::io::OutKind::Pipe(EnvId::ROOT),
                },
                envs: ShellExecEnvs {
                    owned: Vec::new(),
                    root: ShellExecEnv {
                        buffered_stdout: Vec::new(),
                        buffered_stderr: Vec::new(),
                        shell_env: EnvMap::init(),
                        cmd_local_env: EnvMap::init(),
                        export_env,
                        __prev_cwd: cwd.clone(),
                        __cwd: cwd,
                        cwd_fd,
                    },
                },
                event_loop,
                owner: None,
                context: None,
                async_commands_executing: 0,
                failed: false,
                // `async_cmd_done` finishes the script only after `on_root_child_done` sets `exit_code`.
                exit_code: None,
                var_argv,
                args: shargs,
            })),
            event_loop,
            keep_alive: bun_io::JsKeepAlive::default(),
            context: Cell::new(None),
            global_this: None,
            quiet: false,
            started: Cell::new(false),
            exit_code: Cell::new(None),
            this_value: JsRef::empty(),
            estimated_size_for_gc: 0,
        };

        // ── optional cwd override ───────────────────────────────────────────
        if let Some(c) = cwd_ {
            if let Err(e) = interpreter.with_mut(|interp| interp.envs.root.change_cwd_impl(c, true))
            {
                return Err(ShellErr::new_sys(&e));
            }
        }

        Ok(interpreter)
    }
}

impl Interpreter<'_> {
    /// Standalone-shell entrypoint for `bun <file>.sh`: parse `src` (already
    /// read by the caller), construct an interpreter on a `MiniEventLoop`,
    /// drive it to completion, and return the exit code. Differs from
    /// `init_and_run_from_source` only in the parse-error diagnostic wording
    /// ("Failed to run <basename>" vs "Failed to run script <name>") and in
    /// not bumping `standalone_shell` analytics.
    pub(crate) fn init_and_run_from_file(
        ctx: &mut bun_options_types::context::ContextData,
        env_loader: &bun_dotenv::Loader,
        path: &[u8],
        src: &[u8],
    ) -> crate::Result<ExitCode> {
        Self::init_and_run_impl(ctx, env_loader, bun_paths::basename(path), src, None, false)
    }

    /// Standalone-shell entrypoint for `bun run <script>` / `bun exec` when
    /// `--shell=bun`: parse `src`, construct an interpreter on a
    /// `MiniEventLoop`, drive it to completion via `mini.tick()`, and return
    /// the script's exit code. `path_for_errors` is only used in diagnostics.
    ///
    /// On any init/parse/run error this prints to stderr and `exit(1)`s
    /// directly; the `Result` only carries lexer/parser errors that escaped
    /// without a diagnostic.
    pub(crate) fn init_and_run_from_source(
        ctx: &mut bun_options_types::context::ContextData,
        env_loader: &bun_dotenv::Loader,
        path_for_errors: &[u8],
        src: &[u8],
        cwd: Option<&[u8]>,
    ) -> crate::Result<ExitCode> {
        Self::init_and_run_impl(ctx, env_loader, path_for_errors, src, cwd, true)
    }

    /// Shared body for `init_and_run_from_file` / `init_and_run_from_source`.
    /// `from_source` gates the analytics bump and the extra "script " word in
    /// the parse-error diagnostic — the only two behavioural deltas between
    /// the two entrypoints.
    fn init_and_run_impl(
        ctx: &mut bun_options_types::context::ContextData,
        env_loader: &bun_dotenv::Loader,
        label: &[u8],
        src: &[u8],
        cwd: Option<&[u8]>,
        from_source: bool,
    ) -> crate::Result<ExitCode> {
        if from_source {
            bun_analytics::features::standalone_shell.fetch_add(1, Ordering::Relaxed);
        }
        // We are the script's shell (`bun run <script>`, `bun exec`, `bun x.sh`).
        bun_spawn::ctrl_c::install();

        // ── parse ──────────────────────────────────────────────────────────
        let shargs = ShellArgs::try_new(|arena| {
            let mut out_parser: Option<bun_shell_parser::Parser<'_>> = None;
            let mut out_lex_result: Option<bun_shell_parser::LexResult<'_>> = None;
            match Self::parse(arena, src, 0, &[], &mut out_parser, &mut out_lex_result) {
                Ok(s) => Ok(s),
                Err(err) => {
                    let what = if from_source { "script " } else { "" };
                    let errstr: &[u8] = if let Some(lex) = out_lex_result.as_ref() {
                        lex.combine_errors(arena)
                    } else if let Some(p) = out_parser.as_mut() {
                        p.combine_errors()
                    } else {
                        return Err(err);
                    };
                    bun_core::pretty_errorln!(
                        "<r><red>error<r>: Failed to run {}<b>{}<r>: <b>{}<r>",
                        what,
                        bstr::BStr::new(label),
                        bstr::BStr::new(errstr),
                    );
                    bun_core::Global::exit(1);
                }
            }
        })?;

        // ── init ───────────────────────────────────────────────────────────
        let mini = bun_event_loop::MiniEventLoop::init_global();
        // SAFETY: `env_loader` is borrowed until this function returns, and `interp`, which owns every
        // borrow of its strings, is dropped by then.
        let env_loader = unsafe { bun_ptr::detach_lifetime_ref(env_loader) };
        let mut export_env = EnvMap::init_with_capacity(env_loader.map.map.count());
        for (key, value) in env_loader.map.map.iter() {
            export_env.insert(EnvStr::Slice(key), EnvStr::Slice(&value.value));
        }
        // Boxed: `run` hands out its address.
        let interp = match ShellInterpreter::init(Host::Cli { mini, ctx }, shargs, export_env, cwd)
        {
            Ok(i) => Box::new(i),
            Err(e) => e.throw_mini(),
        };

        // ── run ────────────────────────────────────────────────────────────
        if let Err(e) = interp.run() {
            let name = e.name();
            drop(interp);
            bun_core::output::err(
                name,
                bun_core::pretty_str!(stderr, "Failed to run script <b>{}<r>"),
                (bstr::BStr::new(label),),
            );
            bun_core::Global::exit(1);
        }

        // ── tick until done ────────────────────────────────────────────────
        loop {
            if let Some(exit_code) = interp.exit_code.get() {
                return Ok(exit_code);
            }
            mini.tick_once(core::ptr::null_mut());
            // `tick_once` doesn't poll while a task is queued, and `yes` queues itself again.
            if mini.has_tasks() {
                mini.loop_.tick_without_idle();
            }
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// shell_state_dispatch! — single source of truth for the StateKind→handler
// table: each row declares `Variant [=> HandlerType]` once and the macro
// emits `child_done`, `next_node`, and `start_node`. Same precedent as
// `shell_builtins!` (Builtin.rs).
//
// PERF: expands to literal `match` arms — direct calls per arm so LLVM
// inlines the hot states (Stmt/Pipeline/Cmd). No vtable, no extra
// indirection.
//
// Invoked once, inside `impl Interpreter` below. `deinit_node` is kept
// hand-rolled for now (irregular Async/Free arms) — see the NOTE there.
macro_rules! shell_state_dispatch {
    // ── internal: tt-munch rows into normalized `(Variant, Handler)` pairs ──
    (@norm [$($done:tt)*] $v:ident => $h:ident , $($rest:tt)*) => {
        shell_state_dispatch!(@norm [$($done)* ($v, $h)] $($rest)*);
    };
    (@norm [$($done:tt)*] $v:ident , $($rest:tt)*) => {
        shell_state_dispatch!(@norm [$($done)* ($v, $v)] $($rest)*);
    };
    // ── internal: emit the three dispatch fns from the normalized table ──
    (@norm [ $( ($v:ident, $h:ident) )+ ]) => {
        /// Signal to `parent` that `child` finished with `exit_code`. This is the
        /// single hoisted `match` dispatching on the parent's state tag.
        pub(crate) fn child_done(&mut self, parent: NodeId, child: NodeId, exit_code: ExitCode) -> Yield {
            self.propagate_interrupt(parent, child);
            if parent == NodeId::INTERPRETER {
                return self.on_root_child_done(child, exit_code);
            }
            match self.nodes[parent.idx()].kind() {
                $( StateKind::$v => $h::child_done(self, parent, child, exit_code), )+
                StateKind::Free => unreachable!("child_done on freed {}", parent),
            }
        }

        /// Advance node `id` by one step. The trampoline (`Yield::run`) calls
        /// this; replaces the per-variant `&mut State` dispatch in Yield.
        pub(crate) fn next_node(&mut self, id: NodeId) -> Yield {
            match self.nodes[id.idx()].kind() {
                $( StateKind::$v => $h::next(self, id), )+
                StateKind::Free => unreachable!("next on freed {}", id),
            }
        }

        /// Start node `id`. Most states return `Yield::<Kind>(id)` immediately;
        /// the trampoline then calls `next_node`.
        pub(crate) fn start_node(&mut self, id: NodeId) -> Yield {
            match self.nodes[id.idx()].kind() {
                $( StateKind::$v => $h::start(self, id), )+
                StateKind::Free => unreachable!("start on freed {}", id),
            }
        }
    };
    // ── public entry (first token must be an ident, so `@norm` recursion never lands here) ──
    ( $first:ident $($rest:tt)* ) => {
        shell_state_dispatch!(@norm [] $first $($rest)*);
    };
}

impl<'a> Interpreter<'a> {
    pub(crate) fn owner(&self) -> ShellInterpreterPtr {
        self.owner.expect("set by run_script")
    }

    pub(crate) fn init_reader(&self, file: File) -> Rc<IOReader> {
        IOReader::init(file, self.event_loop, self.owner)
    }

    pub(crate) fn init_exclusive_reader(&self, file: File) -> Rc<IOReader> {
        IOReader::init_exclusive(file, self.event_loop, self.owner)
    }

    pub(crate) fn init_writer(&self, file: File, flags: io_writer::Flags) -> Rc<IOWriter> {
        IOWriter::init(file, flags, self.event_loop, self.owner(), None)
    }

    pub(crate) fn enqueue_task_after_yield<T: BoxedTask + MiniTask>(
        &self,
        task: Box<T>,
        node: impl FnOnce(&mut T) -> &mut AnyTaskWithExtraContext,
    ) {
        match self.event_loop {
            // Next loop iteration, after I/O has had a turn.
            EventLoopHandle::Js { owner } => {
                owner.enqueue_task_after_yield(bun_jsc::Task::from_boxed(task))
            }
            EventLoopHandle::Mini(mini) => mini.inbox.post_intrusive(task, node),
        }
    }

    // ── arena management ───────────────────────────────────────────────────

    /// Allocate a fresh slot in the node arena and return its id. Reuses
    /// freed slots when available.
    pub(crate) fn alloc_node(&mut self, node: Node<'a>) -> NodeId {
        let id = self.free_head;
        if let Some(slot) = self.nodes.get_mut(id.idx())
            && let Node::Free(next) = *slot
        {
            *slot = node;
            self.free_head = next;
            return id;
        }
        let id = NodeId(self.nodes.len() as u32);
        self.nodes.push(node);
        id
    }

    /// Drop the node and recycle its slot. A `deinit` of the node's own must run first.
    pub(crate) fn free_node(&mut self, id: NodeId) {
        // Guard: callers may have stored `NodeId::NONE` in `currently_executing`
        // when `spawn_expr` failed (Subshell init error path). Nothing
        // touches `currently_executing` on that path, so the later
        // `deinit_node`/`free_node` is a no-op there too.
        if id == NodeId::NONE || id == NodeId::INTERPRETER {
            return;
        }
        debug_assert!(
            !matches!(self.node(id), Node::Free(_)),
            "double-free of {id}"
        );
        self.nodes[id.idx()] = Node::Free(self.free_head);
        self.envs.remove(id);
        self.free_head = id;
    }

    /// Gives a subshell or pipeline member its env.
    pub(crate) fn set_own_env(&mut self, id: NodeId, env: Box<ShellExecEnv<'a>>) {
        let shell = self.envs.insert(id, env);
        if let Some(base) = self.nodes[id.idx()].base_mut() {
            base.shell = shell;
        }
    }

    /// A child that a Ctrl+C we left to it killed marks its node `interrupted`
    /// (see `bun_spawn::ctrl_c`). bash runs each member of a pipeline in its own
    /// process, so inside one the interrupt only cuts that member short — the mark
    /// flows up through the sequencing states (which finish early on it, see
    /// `interrupted`) to the member, and the pipeline takes it from its rightmost
    /// member only. Anywhere else it ends us the way it ended the child, so
    /// `a; b` and `a || b` stop at `a`.
    fn propagate_interrupt(&mut self, parent: NodeId, child: NodeId) {
        if !self.node(child).base().is_some_and(|b| b.interrupted) {
            if bun_spawn::ctrl_c::Child::alive() == 0 {
                // A Ctrl+C the job handled is used up with the job (bash resets it per wait).
                bun_spawn::ctrl_c::take_received();
            }
            return;
        }
        if parent == NodeId::INTERPRETER {
            bun_spawn::ctrl_c::exit_like_child();
        }
        if let Node::Pipeline(p) = self.node(parent) {
            let rightmost = p.cmds.as_deref().is_none_or(|c| {
                c.len() < 2
                    || matches!(c.last(), Some(crate::shell::states::pipeline::CmdOrResult::Cmd(id)) if *id == child)
            });
            if rightmost {
                self.as_pipeline_mut(parent).base.interrupted = true;
            }
            return;
        }
        if !self.in_pipeline(parent) {
            bun_spawn::ctrl_c::exit_like_child();
        }
        if let Some(base) = self.nodes[parent.idx()].base_mut() {
            base.interrupted = true;
        }
    }

    /// A sequencing state stops early: Ctrl+C cut the member short, or the script failed.
    pub(crate) fn interrupted(&self, id: NodeId) -> bool {
        self.context_stopped()
            || self.failed()
            || self.node(id).base().is_some_and(|b| b.interrupted)
    }

    /// The `Bun.ModuleGraph` whose script started this was disposed (or its realm is going).
    pub(crate) fn context_stopped(&self) -> bool {
        self.context
            .is_some_and(|id| !bun_jsc::virtual_machine::VirtualMachine::get().is_context_live(id))
    }

    /// Some ancestor is a member of a multi-command pipeline.
    fn in_pipeline(&self, mut id: NodeId) -> bool {
        while id != NodeId::INTERPRETER {
            let Some(base) = self.node(id).base() else {
                return false;
            };
            if base.parent != NodeId::INTERPRETER {
                if let Node::Pipeline(p) = self.node(base.parent) {
                    if p.cmds.as_deref().is_some_and(|c| c.len() >= 2) {
                        return true;
                    }
                }
            }
            id = base.parent;
        }
        false
    }

    /// Inside an `&` command: not a foreground job.
    pub(crate) fn in_background(&self, mut id: NodeId) -> bool {
        while id != NodeId::INTERPRETER {
            let node = self.node(id);
            if node.kind() == StateKind::Async {
                return true;
            }
            id = match node.base() {
                Some(b) => b.parent,
                None => return false,
            };
        }
        false
    }

    #[inline]
    pub(crate) fn node(&self, id: NodeId) -> &Node<'a> {
        &self.nodes[id.idx()]
    }

    // ── hoisted dispatch (PORTING.md §Dispatch hot-path) ───────────────────

    shell_state_dispatch! {
        Script,
        Stmt,
        Binary,
        Pipeline,
        Cmd,
        Assign   => Assigns,
        Expansion,
        IfClause => If,
        Condexpr => CondExpr,
        Async,
        Subshell,
    }

    /// Init + start a child state node for an `ast::Expr`. For `.subshell`,
    /// dupes the parent shell env first; all other variants share `shell`.
    ///
    /// Note: `Async` must NOT call this — `Async` restricts its child to
    /// pipeline/cmd/if/condexpr and inits without starting (see `Async::next`).
    pub(crate) fn spawn_expr(
        &mut self,
        shell: EnvId,
        expr: &ast::Expr<'a>,
        parent: NodeId,
        io: IO,
    ) -> (Option<NodeId>, Yield) {
        let child = match expr {
            ast::Expr::Cmd(c) => Cmd::init(self, shell, *c, parent, io),
            ast::Expr::Binary(b) => Binary::init(self, shell, *b, parent, io),
            ast::Expr::Pipeline(p) => Pipeline::init(self, shell, *p, parent, io),
            ast::Expr::Assign(a) => Assigns::init(self, shell, *a, parent, AssignCtx::Shell),
            ast::Expr::If(i) => If::init(self, shell, *i, parent, io),
            ast::Expr::CondExpr(c) => CondExpr::init(self, shell, *c, parent, io),
            ast::Expr::Subshell(s) => {
                // Stmt/Binary callers dupe
                // the env here so `Subshell::start`/`next` can use `shell`
                // as-is. (Pipeline dupes itself and calls `Subshell::init`
                // directly, so it does NOT go through this path.)
                match Subshell::init_dupe_shell_state(self, shell, *s, parent, io) {
                    Ok(id) => id,
                    Err(e) => {
                        // No child exists, so `parent` is the node that failed.
                        // Return `None` so callers leave `currently_executing`
                        // unset (no `NodeId::NONE` sentinel needed in
                        // `deinit_node`/`free_node` for this path).
                        return (None, Yield::Throw(parent, ShellErr::new_sys(&e)));
                    }
                }
            }
            ast::Expr::Async(e) => Async::init(self, shell, *e, parent, io),
        };
        let y = self.start_node(child);
        (Some(child), y)
    }

    /// Run the per-state cleanup, then recycle the slot.
    pub(crate) fn deinit_node(&mut self, id: NodeId) {
        // Guard the `NodeId::NONE` sentinel: `spawn_expr` returns it on
        // Subshell init failure, and Stmt/Binary `currently_executing` may
        // hold it. Indexing `nodes[u32::MAX-1]` would be OOB.
        if id == NodeId::NONE || id == NodeId::INTERPRETER {
            return;
        }
        // NOTE: keep in sync with shell_state_dispatch! table (irregular Async/Free arms keep this hand-rolled for v1).
        match self.nodes[id.idx()].kind() {
            StateKind::Stmt => Stmt::deinit(self, id),
            StateKind::Binary => Binary::deinit(self, id),
            StateKind::Pipeline => Pipeline::deinit(self, id),
            StateKind::Expansion => Expansion::deinit(self, id),
            StateKind::Async => return, // Freed by `async_cmd_done`.
            StateKind::Script
            | StateKind::Cmd
            | StateKind::Assign
            | StateKind::IfClause
            | StateKind::Condexpr
            | StateKind::Subshell => {}
            StateKind::Free => return,
        }
        self.free_node(id);
    }

    // ── root (Interpreter-as-parent) ───────────────────────────────────────

    fn on_root_child_done(&mut self, child: NodeId, exit_code: ExitCode) -> Yield {
        // Only `Script` can be a direct child of the interpreter.
        debug_assert!(matches!(self.nodes[child.idx()], Node::Script(_)));
        log!("Interpreter script finish {}", exit_code);
        self.free_node(child);
        self.exit_code = Some(exit_code);
        if self.async_commands_executing == 0 {
            return Yield::Finish(exit_code);
        }
        Yield::suspended()
    }

    pub(crate) fn async_cmd_done(&mut self, async_id: NodeId) -> Yield {
        self.free_node(async_id);
        self.async_commands_executing -= 1;
        match self.exit_code {
            Some(exit) if self.async_commands_executing == 0 => Yield::Finish(exit),
            _ => Yield::done(),
        }
    }

    #[inline]
    pub(crate) fn root_io(&self) -> &IO {
        &self.root_io
    }

    /// A node threw a JS error (`fail`): the script winds down and `finish` settles nothing.
    #[inline]
    pub(crate) fn failed(&self) -> bool {
        self.failed
    }
}

impl ShellInterpreter {
    /// Panics if already borrowed, or after `drop_interp`.
    pub(crate) fn with_mut<R>(&self, f: impl FnOnce(&mut Interpreter<'_>) -> R) -> R {
        f(self
            .interp
            .borrow_mut()
            .as_mut()
            .expect("set until drop_interp"))
    }

    pub(crate) fn resume(&self, f: impl FnOnce(&mut Interpreter<'_>) -> Yield) {
        self.with_mut(f).run(self);
    }

    /// The context of the `Bun.ModuleGraph` that started this script, if any.
    fn task_context(&self) -> bun_jsc::ContextId {
        match self.context.get() {
            Some(context) => context,
            None => bun_jsc::ContextId::NONE,
        }
    }

    pub(crate) fn memory_cost(&self) -> usize {
        // Heap snapshots call this on marking threads, while the JS thread is blocked in a synchronous GC.
        let interp = self.interp.try_borrow();
        let Ok(Some(interp)) = interp.as_deref() else {
            return 0;
        };
        let mut size = interp.args.memory_cost();
        size += interp.envs.root.memory_cost();
        size += interp.root_io.memory_cost();
        if let VarArgv::Vm { args_utf8 } = &interp.var_argv {
            for arg in args_utf8 {
                size += arg.slice().len();
            }
            size += args_utf8.capacity() * core::mem::size_of::<bun_core::Utf8Bytes>();
        }
        size
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.estimated_size_for_gc
    }

    #[inline]
    fn global_this_ref(&self) -> Option<&crate::jsc::JSGlobalObject> {
        self.global_this.as_deref()
    }

    /// The global, and the `idx`th JS object interpolated into the script.
    pub(crate) fn global_and_jsobj(
        &self,
        idx: u32,
    ) -> crate::jsc::JsResult<(&crate::jsc::JSGlobalObject, crate::jsc::JSValue)> {
        let Some(global) = self.global_this_ref() else {
            let message = b"Invalid JS object reference in shell";
            ShellErr::Custom(message[..].into()).throw_mini();
        };
        let jsobj = match self.this_value.try_get().and_then(js::jsobjs_get_cached) {
            Some(jsobjs) => jsobjs.get_direct_index(global, idx)?,
            None => crate::jsc::JSValue::ZERO,
        };
        if jsobj.is_empty() {
            return Err(global.throw(format_args!("Invalid JS object reference in shell")));
        }
        Ok((global, jsobj))
    }

    /// `mini` prints and exits(1); `js` raises a JS exception. Dispatch on
    /// `global_this` (set only on the JS event-loop path by
    /// `create_shell_interpreter`).
    pub(crate) fn throw(&self, err: ShellErr) {
        let Some(global) = self.global_this_ref() else {
            // Mini event loop — diverges (exit 1).
            err.throw_mini();
        };
        let _ = err.throw_js(global);
    }

    // ── run loop ───────────────────────────────────────────────────────────

    /// When `!quiet`, dup stdout/stderr (or open
    /// the null device if the process was started with that stream closed),
    /// wrap each in an `IOWriter`, and install them as `root_io.stdout/stderr`
    /// so command output reaches the terminal.
    fn setup_io_before_run(&self) -> bun_sys::Result<()> {
        if self.quiet {
            return Ok(());
        }
        let event_loop = self.event_loop;

        // ── dup stdout ─────────────────────────────────────────────────────
        log!("Duping stdout");
        let stdout = if bun_core::output::stdio::is_stdout_null() {
            open_null_device()?
        } else {
            File::from_fd(bun_sys::dup(Fd::stdout())?)
        };

        // ── dup stderr ─────────────────────────────────────────────────────
        log!("Duping stderr");
        let stderr = if bun_core::output::stdio::is_stderr_null() {
            open_null_device()?
        } else {
            File::from_fd(bun_sys::dup(Fd::stderr())?)
        };

        let [stdout_writer, stderr_writer] = [stdout, stderr].map(|file| {
            let flags = io_writer::Flags {
                polling: match is_pollable(file.fd()) {
                    // A socket that is taken for a pipe would be written by a helper thread.
                    #[cfg(any(target_os = "linux", target_os = "android"))]
                    true if bun_core::js_threads::enabled()
                        && bun_sys::fstat(file.fd())
                            .is_ok_and(|it| bun_sys::S::ISSOCK(it.st_mode)) =>
                    {
                        io_writer::Polling::Socket
                    }
                    true => io_writer::Polling::Fifo,
                    false => io_writer::Polling::Off,
                },
                ..Default::default()
            };
            // `Bun.$` reads stdout/stderr back after completion. The mini path does not capture.
            let captured = matches!(event_loop, EventLoopHandle::Js { .. }).then(Cell::default);
            IOWriter::init(
                file,
                flags,
                event_loop,
                ShellInterpreterPtr::new(self),
                captured,
            )
        });

        self.with_mut(|interp| {
            interp.root_io.stdout = crate::shell::io::OutKind::Fd(stdout_writer);
            interp.root_io.stderr = crate::shell::io::OutKind::Fd(stderr_writer);
        });

        Ok(())
    }

    fn run(&self) -> bun_sys::Result<()> {
        log!("Interpreter(0x{:x}) run", std::ptr::from_ref(self) as usize);
        self.setup_io_before_run()?;

        self.run_script();
        Ok(())
    }

    fn run_script(&self) {
        self.resume(|interp| {
            interp.owner = Some(ShellInterpreterPtr::new(self));
            interp.context = self.context.get();
            let crate::shell::io::InKind::Fd(stdin) = &interp.root_io.stdin;
            stdin.set_interp(interp.owner());
            let (ast, io) = (interp.args.0.script_ast.get(), interp.root_io.clone());
            let root = Script::init(interp, EnvId::ROOT, ast, NodeId::INTERPRETER, io);
            Script::start(interp, root)
        });
    }

    pub(crate) fn finish(&self, exit_code: ExitCode) -> Yield {
        use crate::jsc::JSValue;

        log!(
            "Interpreter(0x{:x}) finish {}",
            std::ptr::from_ref(self) as usize,
            exit_code
        );

        self.exit_code.set(Some(exit_code));
        if let Some(global_this) = self.global_this_ref() {
            // Roots the wrapper until the promise is settled.
            let gc_root = self.this_value.take_root();
            if let Some(this_jsvalue) = gc_root.get() {
                let (failed, [stdout, stderr]) =
                    self.with_mut(|interp| (interp.failed, interp.take_buffered_output()));
                if failed {
                    // The trampoline that ran `fail` rejects the promise.
                    self.keep_alive.disable();
                    self.drop_interp();
                } else if let Some(resolve) = js::resolve_get_cached(this_jsvalue) {
                    let loop_ = self.event_loop;
                    let buffers = JSValue::create_buffer(global_this, stdout)
                        .and_then(|out| Ok((out, JSValue::create_buffer(global_this, stderr)?)));
                    self.keep_alive.disable();
                    self.drop_interp();
                    let _entered = loop_.entered();
                    // The shell state machine (`Yield`) has no exception channel,
                    // so the promise is settled by a top-level call of its own:
                    // what it throws is reported there, and the interpreter
                    // finishes. If the output buffers could not be built
                    // (allocation failure), the promise is rejected with that
                    // instead; a terminating VM settles nothing.
                    let event_loop = global_this.bun_vm().event_loop();
                    match buffers {
                        Ok((buffered_stdout, buffered_stderr)) => event_loop.run_callback(
                            self.task_context(),
                            resolve,
                            global_this,
                            JSValue::UNDEFINED,
                            &[
                                JSValue::js_number_from_int32(i32::from(exit_code)),
                                buffered_stdout,
                                buffered_stderr,
                            ],
                        ),
                        Err(err) if !global_this.has_pending_termination_exception() => {
                            let error = global_this.take_error(err);
                            if let Some(reject) = js::reject_get_cached(this_jsvalue) {
                                event_loop.run_callback(
                                    self.task_context(),
                                    reject,
                                    global_this,
                                    JSValue::UNDEFINED,
                                    &[error],
                                );
                            }
                        }
                        Err(_) => {}
                    }
                    js::resolve_set_cached(this_jsvalue, global_this, JSValue::UNDEFINED);
                    js::reject_set_cached(this_jsvalue, global_this, JSValue::UNDEFINED);
                }
            }
        }
        Yield::done()
    }

    /// Node `id` threw and holds nothing in flight: kill the subprocesses and wind the tree down.
    /// The first failure fills `rejection`, which the trampoline passes to `reject` once it holds no node.
    pub(crate) fn fail<'a>(&'a self, id: NodeId, rejection: &mut Option<Rejection<'a>>) -> Yield {
        if let Some(first) = self.take_failure() {
            *rejection = Some(first);
        }
        let pipes: Vec<StdinPipe> = self.with_mut(|interp| {
            if !interp.failed() {
                return Vec::new();
            }
            let cmds = interp.nodes.iter_mut().filter_map(|node| match node {
                Node::Cmd(cmd) => Some(cmd),
                _ => None,
            });
            cmds.filter_map(|cmd| {
                cmd.kill_subprocess();
                cmd.stdin_pipe.take()
            })
            .collect()
        });
        // Runs script, so outside the borrow.
        pipes.iter().for_each(StdinPipe::cancel);
        self.with_mut(|interp| {
            let parent = interp
                .node(id)
                .base()
                .map_or(NodeId::INTERPRETER, |b| b.parent);
            interp.child_done(parent, id, 1)
        })
    }

    /// Throws if the piped body failed.
    pub(crate) fn finish_stdin_pipe(&self, pipe: StdinPipe) -> crate::jsc::JsResult<()> {
        match self.global_this_ref() {
            Some(global) => pipe.finish(global),
            None => Ok(()),
        }
    }

    pub(crate) fn reject(&self, (global_this, reject, error): Rejection<'_>) {
        let _entered = self.event_loop.entered();
        global_this.bun_vm().event_loop().run_callback(
            self.task_context(),
            reject,
            global_this,
            crate::jsc::JSValue::UNDEFINED,
            &[error],
        );
    }

    /// Take the pending exception and set `failed`; `Some` when the promise still has to be rejected.
    fn take_failure(&self) -> Option<Rejection<'_>> {
        use crate::jsc::JSValue;

        // Mini event loop: `throw` prints and exits instead.
        let global_this = self.global_this_ref()?;
        log!(
            "Interpreter(0x{:x}) take failure",
            std::ptr::from_ref(self) as usize
        );

        // A pending termination (`worker.terminate()`) keeps unwinding and settles nothing.
        let error = if global_this.has_pending_termination_exception() {
            None
        } else {
            let error = global_this.try_take_exception().and_then(JSValue::to_error);
            debug_assert!(
                error.is_some(),
                "Yield::Failed without a pending JS exception"
            );
            // Nothing was thrown: the node finishes with exit code 1 and the script goes on.
            Some(error?)
        };

        // A second pipeline member failed: the promise is already rejected.
        if self.with_mut(|interp| core::mem::replace(&mut interp.failed, true)) {
            return None;
        }

        let error = error?;
        let this_jsvalue = self.this_value.try_get()?;
        let reject = js::reject_get_cached(this_jsvalue);
        js::resolve_set_cached(this_jsvalue, global_this, JSValue::UNDEFINED);
        js::reject_set_cached(this_jsvalue, global_this, JSValue::UNDEFINED);
        Some((global_this, reject?, error))
    }

    /// JS-host entrypoint — sets up root IO
    /// (unless quiet), spawns the root `Script` node, and starts ticking.
    pub(crate) fn run_from_js(&self, cx: &mut JsScope<'_>) -> crate::jsc::JsResult<()> {
        let global_this = cx.global();
        log!(
            "Interpreter(0x{:x}) runFromJS",
            std::ptr::from_ref(self) as usize
        );

        // `finish` drops all nodes, so only one root `Script` may run.
        if self.started.replace(true) {
            return Ok(());
        }
        if let Err(e) = self.setup_io_before_run() {
            self.drop_interp();
            let shellerr = ShellErr::new_sys(&e);
            return Err(throw_shell_err(shellerr, self.event_loop, global_this));
        }
        self.this_value.upgrade(global_this);
        let vm = global_this.bun_vm();
        self.context.set(
            vm.as_graph_context(vm.context_of_caller())
                .map(bun_jsc::ScriptExecutionContext::id),
        );

        self.run_script();
        if global_this.has_exception() {
            return Err(crate::jsc::JsError::Thrown);
        }

        Ok(())
    }

    /// Drops the `Interpreter` without waiting for the wrapper to be collected.
    fn drop_interp(&self) {
        debug_assert!(self.with_mut(|it| it.nodes.iter().all(|n| matches!(n, Node::Free(_)))));
        // Note: free the parse arena eagerly. `bun_alloc::Arena` is
        // a `MimallocArena` (a full `mi_heap_t`): every shell parse pulls
        // several fresh 64 KiB pages, and with `MI_DEBUG=3` each page-init
        // runs `mi_assert_expensive(mi_mem_is_zero(page, 64 KiB))`. Under the
        // shell-load.test.ts fixture (30 000 back-to-back `$\`...\`` calls)
        // those pages are held until JSC finalizes the wrapper, so RSS grows
        // ~220 KiB per pending interpreter and >50 % of CPU is spent
        // re-scanning freshly-mmap'd zero pages. Dropping it here returns the
        // pages to mimalloc's pool immediately so subsequent parses reuse them
        // (`memid.initially_zero == false` → the expensive scan is skipped)
        // and memory stays flat.
        *self.interp.borrow_mut() = None;
    }
}

impl Interpreter<'_> {
    fn take_buffered_output(&mut self) -> [Vec<u8>; 2] {
        let (io, env) = (&self.root_io, &mut self.envs.root);
        [
            (&io.stdout, &mut env.buffered_stdout),
            (&io.stderr, &mut env.buffered_stderr),
        ]
        .map(|(out, buffered)| match out {
            crate::shell::io::OutKind::Fd(writer) => {
                writer.captured.as_ref().map(Cell::take).unwrap_or_default()
            }
            _ => core::mem::take(buffered),
        })
    }
}

impl VarArgv {
    /// Appends the value of `$N` to `out`.
    pub(crate) fn append(&mut self, out: &mut Vec<u8>, original_int: u8) {
        let mut int = original_int;
        match self {
            VarArgv::Vm { args_utf8 } => {
                if int == 0 {
                    if let Ok(p) = bun_core::self_exe_path() {
                        out.extend_from_slice(p.as_bytes());
                    }
                    return;
                }
                int -= 1;

                let vm = bun_jsc::virtual_machine::VirtualMachine::get();
                if let Some(main) = vm.main() {
                    if int == 0 {
                        out.extend_from_slice(main);
                        return;
                    }
                    int -= 1;
                }

                if let Some(worker) = vm.worker_ref() {
                    let argv = worker.argv();
                    if int as usize >= argv.len() {
                        return;
                    }
                    if args_utf8.len() != argv.len() {
                        args_utf8.reserve(argv.len());
                        for arg in argv {
                            args_utf8
                                .push(crate::node::process::worker_option_string(arg).into_utf8());
                        }
                    }
                    out.extend_from_slice(args_utf8[int as usize].slice());
                    return;
                }

                if (int as usize) < vm.argv.len() {
                    out.extend_from_slice(&vm.argv[int as usize]);
                }
            }
            VarArgv::Command(ctx) => {
                // SAFETY: derived from the `ctx` argument of `init_and_run_impl`, which outlives the interpreter.
                let ctx = unsafe { ctx.as_ref() };
                if int as usize > ctx.passthrough.len() {
                    return;
                }
                if int == 0 {
                    if let Some(last) = ctx.positionals.last() {
                        out.extend_from_slice(last);
                    }
                    return;
                }
                out.extend_from_slice(&ctx.passthrough[int as usize - 1]);
            }
        }
    }
}

impl Drop for ShellInterpreter {
    fn drop(&mut self) {
        log!(
            "Interpreter(0x{:x}) drop",
            std::ptr::from_ref(self) as usize
        );
        if let Some(interp) = self.interp.get_mut() {
            for node in &mut interp.nodes {
                if let Node::Cmd(cmd) = node {
                    cmd.deinit_from_finalizer();
                }
            }
        }
    }
}

/// On the mini event
/// loop this prints to stderr and `exit(1)`s (diverges); on the JS event loop
/// it raises a JS exception via [`ShellErr::throw_js`] and returns
/// `JsError::Thrown`.
pub(crate) fn throw_shell_err(
    e: ShellErr,
    event_loop: EventLoopHandle,
    global: &crate::jsc::JSGlobalObject,
) -> crate::jsc::JsError {
    match event_loop {
        EventLoopHandle::Mini(_) => e.throw_mini(),
        EventLoopHandle::Js { .. } => e.throw_js(global),
    }
}

// ────────────────────────────────────────────────────────────────────────────
// ShellExecEnv
// ────────────────────────────────────────────────────────────────────────────

/// Shell execution environment (env vars, cwd, captured stdout/stderr).
pub(crate) struct ShellExecEnv<'a> {
    pub(crate) buffered_stdout: Vec<u8>,
    pub(crate) buffered_stderr: Vec<u8>,
    pub(crate) shell_env: EnvMap<'a>,
    pub(crate) cmd_local_env: EnvMap<'a>,
    pub(crate) export_env: EnvMap<'a>,
    __prev_cwd: RefPtr<RefCountedStr>,
    __cwd: RefPtr<RefCountedStr>,
    pub(crate) cwd_fd: OwnedFd,
}

/// Index into [`ShellExecEnvs`]: the id of the node that owns the env.
#[derive(Clone, Copy)]
pub(crate) struct EnvId(NodeId);

impl EnvId {
    pub(crate) const ROOT: EnvId = EnvId(NodeId::INTERPRETER);
}

pub(crate) struct ShellExecEnvs<'a> {
    owned: Vec<Option<Box<ShellExecEnv<'a>>>>,
    root: ShellExecEnv<'a>,
}

impl<'a> ShellExecEnvs<'a> {
    /// `free_node(owner)` drops the env.
    pub(crate) fn insert(&mut self, owner: NodeId, env: Box<ShellExecEnv<'a>>) -> EnvId {
        if self.owned.len() <= owner.idx() {
            self.owned.resize_with(owner.idx() + 1, || None);
        }
        self.owned[owner.idx()] = Some(env);
        EnvId(owner)
    }

    pub(crate) fn remove(&mut self, owner: NodeId) {
        if let Some(env) = self.owned.get_mut(owner.idx()) {
            *env = None;
        }
    }
}

impl<'a> core::ops::Index<EnvId> for ShellExecEnvs<'a> {
    type Output = ShellExecEnv<'a>;

    fn index(&self, EnvId(owner): EnvId) -> &Self::Output {
        if owner == NodeId::INTERPRETER {
            return &self.root;
        }
        self.owned[owner.idx()]
            .as_ref()
            .expect("env outlives its nodes")
    }
}

impl core::ops::IndexMut<EnvId> for ShellExecEnvs<'_> {
    fn index_mut(&mut self, EnvId(owner): EnvId) -> &mut Self::Output {
        if owner == NodeId::INTERPRETER {
            return &mut self.root;
        }
        self.owned[owner.idx()]
            .as_mut()
            .expect("env outlives its nodes")
    }
}

impl<'a> ShellExecEnv<'a> {
    pub(crate) fn memory_cost(&self) -> usize {
        let mut size = core::mem::size_of::<ShellExecEnv>();
        size += self.shell_env.memory_cost();
        size += self.cmd_local_env.memory_cost();
        size += self.export_env.memory_cost();
        size += self.cwd().len();
        size += self.prev_cwd().len();
        size += self.buffered_stderr.memory_cost();
        size += self.buffered_stdout.memory_cost();
        size
    }

    #[inline]
    pub(crate) fn cwd(&self) -> &[u8] {
        self.__cwd.byte_slice()
    }

    #[inline]
    pub(crate) fn prev_cwd(&self) -> &[u8] {
        self.__prev_cwd.byte_slice()
    }

    /// Heap-allocates a
    /// fresh env for a subshell/pipeline child: dups `cwd_fd`, clones
    /// `shell_env`/`export_env`, and gives it a fresh empty `cmd_local_env`.
    pub(crate) fn dupe_for_subshell(&self) -> bun_sys::Result<Box<Self>> {
        let cwd_fd = OwnedFd(bun_sys::dup(self.cwd_fd.fd())?);
        Ok(Box::new(ShellExecEnv {
            buffered_stdout: Vec::new(),
            buffered_stderr: Vec::new(),
            shell_env: self.shell_env.clone(),
            cmd_local_env: EnvMap::init(),
            export_env: self.export_env.clone(),
            __prev_cwd: self.__prev_cwd.clone(),
            __cwd: self.__cwd.clone(),
            cwd_fd,
        }))
    }

    /// `cd -`.
    #[inline]
    pub(crate) fn change_prev_cwd(&mut self) -> bun_sys::Result<()> {
        self.change_cwd_impl(self.__prev_cwd.clone().byte_slice(), false)
    }

    /// Thin `in_init = false` wrapper. Accepts the un-terminated slice and
    /// lets `change_cwd_impl` re-NUL into its join buffer.
    #[inline]
    pub(crate) fn change_cwd(&mut self, new_cwd: &[u8]) -> bun_sys::Result<()> {
        self.change_cwd_impl(new_cwd, false)
    }

    /// Resolves `new_cwd_` (absolute, or relative to current `cwd()`), opens it
    /// with `O_DIRECTORY`, and on success rotates `__cwd`/`__prev_cwd`/`cwd_fd`.
    /// Always writes `PWD` into `export_env`; `OLDPWD` is written only when
    /// `!in_init` (the very first cwd has no meaningful "previous").
    pub(crate) fn change_cwd_impl(
        &mut self,
        new_cwd_: &[u8],
        in_init: bool,
    ) -> bun_sys::Result<()> {
        let new_cwd = match bun_paths::is_absolute(new_cwd_) {
            true => bun_paths::Path::from(new_cwd_),
            false => {
                let mut resolved = bun_paths::Path::join(&[self.cwd(), new_cwd_]);
                resolved.truncate(bun_paths::without_trailing_sep(&resolved).len());
                // `shell_get_path` can put `/a` and `\a` on different drives.
                match bun_paths::root(self.cwd()) {
                    b"/" => resolved.into_portable(),
                    _ => resolved,
                }
            }
        };
        // The same limit on every platform.
        const MAX_CWD_BYTES: usize = 4096;
        if new_cwd.len() >= MAX_CWD_BYTES {
            return Err(bun_sys::Error::from_code(
                bun_sys::E::ENAMETOOLONG,
                bun_sys::Tag::chdir,
            ));
        }
        let new_cwd_z: &bun_core::ZStr = &new_cwd;

        self.cwd_fd = OwnedFd(shell_openat(
            self.cwd_fd.fd(),
            new_cwd_z,
            bun_sys::O::DIRECTORY | bun_sys::O::RDONLY,
            0,
        )?);

        let cwd = RefCountedStr::init(new_cwd_z.as_bytes().into());
        self.__prev_cwd = core::mem::replace(&mut self.__cwd, cwd);

        // Only `OLDPWD` is gated on `!in_init`;
        // `PWD` is written unconditionally so the very first env (built during
        // `init()` with `in_init = true`) still exports the resolved cwd.
        if !in_init {
            let oldpwd = EnvStr::Refcounted(self.__prev_cwd.clone());
            self.export_var(EnvStr::Slice(b"OLDPWD"), Some(oldpwd));
        }
        let pwd = EnvStr::Refcounted(self.__cwd.clone());
        self.export_var(EnvStr::Slice(b"PWD"), Some(pwd));

        Ok(())
    }

    /// Routes `label = value` into an env map depending on where the
    /// assignment appeared (`FOO=1 cmd` → cmd-local, bare `FOO=1` → shell, or
    /// export if `FOO` is exported).
    pub(crate) fn assign_var(
        &mut self,
        label: EnvStr<'a>,
        value: EnvStr<'a>,
        assign_ctx: AssignCtx,
    ) {
        match assign_ctx {
            AssignCtx::Cmd => self.cmd_local_env.insert(label, value),
            AssignCtx::Shell if self.export_env.is_assigned_by(&label) => {
                self.export_env.insert(label, value)
            }
            AssignCtx::Shell => self.shell_env.insert(label, value),
        }
    }

    /// `export label=value`, or `export label` without a value. `shell_env` is read before `export_env`, so a name is
    /// only in one of them.
    pub(crate) fn export_var(&mut self, label: EnvStr<'a>, value: Option<EnvStr<'a>>) {
        let unexported = self.shell_env.take_for_export(&label);
        match value.or(unexported) {
            Some(value) => self.export_env.insert(label, value),
            None if self.export_env.contains(&label) => {}
            None => self.export_env.insert(label, EnvStr::Slice(b"")),
        }
    }

    /// Looks up `$HOME` (`$USERPROFILE` on Windows) in `shell_env` first, then
    /// `export_env`. Falls back to `""` (or `/data/local/tmp` on Android) so
    /// `cd` with no args / `~` expansion never sees a null.
    pub(crate) fn get_homedir(&self) -> &[u8] {
        let key: &[u8] = if cfg!(windows) {
            b"USERPROFILE"
        } else {
            b"HOME"
        };
        self.shell_env
            .get(key)
            .or_else(|| self.export_env.get(key))
            .unwrap_or(if bun_core::env::IS_ANDROID {
                b"/data/local/tmp"
            } else {
                b""
            })
    }
}

// ────────────────────────────────────────────────────────────────────────────
// ShellArgs (AST + arena)
// ────────────────────────────────────────────────────────────────────────────

/// Self-referential: boxed for a stable address.
pub(crate) struct ShellArgs<'a>(AliasableBox<ShellArgsInner<'a>>);

struct ShellArgsInner<'a> {
    /// Root AST node. Borrows from `__arena`, so it is set after boxing.
    script_ast: Cell<ast::Script<'a>>,
    /// Arena owning the parsed AST nodes, tokens, and string pool.
    __arena: bun_alloc::Arena,
}

// ────────────────────────────────────────────────────────────────────────────
// EventLoopHandle
// ────────────────────────────────────────────────────────────────────────────

/// `bun.jsc.EventLoopHandle` — tagged union over `{ js: *JSEventLoop, mini:
/// *MiniEventLoop }`. The real type lives in
/// `bun_event_loop` and re-exported through `bun_jsc`; shell re-exports it
/// here so `IOReader`/`IOWriter`/builtin tasks keep their existing import path.
pub(crate) use bun_event_loop::EventLoopHandle;

// ────────────────────────────────────────────────────────────────────────────
// Convenience re-exports for state modules
// ────────────────────────────────────────────────────────────────────────────

pub(crate) use crate::shell::io_reader::IOReader;
pub(crate) use crate::shell::io_writer::IOWriter;
pub(crate) use crate::shell::states::assigns::AssignCtx;

const NULL_DEVICE: &bun_core::ZStr =
    bun_core::ZStr::from_slice_with_nul(concat!(bun_core::null_device!(), "\0").as_bytes());

/// Open `/dev/null` `O_RDWR`
/// on POSIX, `nul` on Windows. Used when a stdio stream was closed at process
/// start so we have *something* to dup into the shell's root IO. Must be
/// writable: `setup_io_before_run` installs the result as the stdout/stderr
/// `IOWriter` target (and `init` uses it for stdin), so `RDWR` covers both.
fn open_null_device() -> bun_sys::Result<File> {
    File::open(NULL_DEVICE, bun_sys::O::RDWR, 0)
}

/// `false` (synchronous writes) if `fstat` fails.
fn is_pollable(fd: Fd) -> bool {
    #[cfg(windows)]
    {
        !bun_sys::windows::is_disk_file(fd)
    }
    #[cfg(unix)]
    {
        let mode = match bun_sys::fstat(fd) {
            Ok(st) => st.st_mode,
            Err(_) => return false,
        };
        let fmt = mode & libc::S_IFMT;
        #[cfg(target_os = "macos")]
        {
            // macOS allows polling regular files, but our IOWriter has a
            // better dedicated path for them — exclude S_ISREG explicitly.
            if fmt == libc::S_IFREG {
                return false;
            }
        }
        fmt == libc::S_IFIFO || fmt == libc::S_IFSOCK || bun_sys::isatty(fd)
    }
}

/// Same test as [`is_pollable`] minus the `isatty()` check — used when the
/// caller already has a cached `st_mode` (e.g. from `Builtin` stdio setup) and
/// no fd is at hand.
pub(crate) fn is_pollable_from_mode(mode: bun_sys::Mode) -> bool {
    #[cfg(windows)]
    {
        let _ = mode;
        false
    }
    #[cfg(unix)]
    {
        // `libc::S_IFMT` etc. are mode_t (u16 on Darwin/FreeBSD, u32 on Linux);
        // widen so the `mode: u32` arg compares uniformly.
        let fmt = mode & libc::S_IFMT as u32;
        #[cfg(target_os = "macos")]
        {
            // macOS allows polling regular files, but our IOWriter has a
            // better dedicated path for them — exclude S_ISREG explicitly.
            if fmt == libc::S_IFREG as u32 {
                return false;
            }
        }
        fmt == libc::S_IFIFO as u32 || fmt == libc::S_IFSOCK as u32
    }
}

/// Unlike `Dir`, leaves a descriptor that landed on 0-2 open. Unlike `File`, tolerates EBADF.
pub(crate) struct OwnedFd(pub(crate) Fd);

impl OwnedFd {
    pub(crate) fn fd(&self) -> Fd {
        self.0
    }
}

impl Drop for OwnedFd {
    fn drop(&mut self) {
        use bun_sys::FdExt;
        let _ = self.0.close_allowing_bad_file_descriptor(None);
    }
}

/// Joins `parts` into an owned, normalized path. Fails with `ENAMETOOLONG` if the result is
/// too long for the `MAX_PATH_BYTES` buffers that the fs layers copy paths into.
pub(crate) fn shell_join_path(
    syscall: bun_sys::Tag,
    parts: &[&[u8]],
) -> bun_sys::Result<bun_core::ZBox> {
    let joined = bun_paths::Path::join(parts);
    if joined.len() >= bun_paths::MAX_PATH_BYTES {
        return Err(bun_sys::Error::from_code(bun_sys::E::ENAMETOOLONG, syscall).with_path(&joined));
    }
    Ok(joined.to_zbox())
}

/// Resolves a builtin's path `operand` against the shell's `cwd`.
pub(crate) fn shell_resolve_operand(
    syscall: bun_sys::Tag,
    cwd: &[u8],
    operand: &[u8],
) -> bun_sys::Result<bun_core::ZBox> {
    if operand.is_empty() {
        Err(bun_sys::Error::from_code(bun_sys::E::ENOENT, syscall))
    } else if bun_paths::is_absolute(operand) {
        shell_join_path(syscall, &[operand])
    } else {
        shell_join_path(syscall, &[cwd, operand])
    }
}

/// Windows-only: rewrite shell paths so POSIX-absolute `/foo` resolves onto
/// `dirfd`'s drive root, `/dev/null` maps to `NUL`, and relative paths are
/// joined against `dirfd`'s real path. An empty path stays empty. Returns a
/// NUL-terminated slice that either borrows `buf` or is `to` itself. Fails with
/// `ENAMETOOLONG` (tagged with `syscall` and `to`) if the rewritten path is too long.
#[cfg(windows)]
fn shell_get_path<'a>(
    dirfd: Fd,
    to: &'a bun_core::ZStr,
    buf: &'a mut bun_paths::Path,
    syscall: bun_sys::Tag,
) -> bun_sys::Result<&'a bun_core::ZStr> {
    if to.as_bytes() == b"/dev/null" {
        return Ok(NULL_DEVICE);
    }
    if to.is_empty() || (bun_paths::is_fully_qualified(to) && !to.starts_with(b"/")) {
        return Ok(to);
    }
    let mut dir_buf = bun_paths::path_buffer_pool::get();
    let dirpath = |buf| bun_sys::get_fd_path(dirfd, buf).map_err(|e| e.with_fd(dirfd));
    let base: &[u8] = match to.first() {
        // On the current drive, as for `cp`, `mkdir` and `touch`.
        Some(b'\\') => b"",
        Some(b'/') => bun_paths::volume(dirpath(&mut dir_buf)?),
        _ => dirpath(&mut dir_buf)?,
    };
    let mut path = bun_paths::Path::join(&[base, to.as_bytes()]);
    path.add_current_drive();
    *buf = path.check_len().map_err(|_| {
        bun_sys::Error::from_code(bun_sys::E::ENAMETOOLONG, syscall).with_path(to.as_bytes())
    })?;
    Ok(buf)
}

/// On Windows `//a/b` is below the root of the drive for `shell_get_path`, and a share for the system.
pub(crate) fn names_two_files(path: &[u8]) -> bool {
    cfg!(windows) && path.starts_with(b"/") && bun_paths::is_fully_qualified(path)
}

/// Windows: rewrite the path via `shell_get_path` then `bun_sys::stat`, tagging
/// the error with the *original* `path_` (not the rewritten one). POSIX: plain
/// `bun_sys::fstatat(dir, path_)`.
// consumed by states/CondExpr (`[[ -e/-f/-d ... ]]`) and the `ls` builtin
pub(crate) fn shell_statat(dir: Fd, path_: &bun_core::ZStr) -> bun_sys::Result<bun_sys::Stat> {
    #[cfg(windows)]
    {
        let mut buf = bun_paths::Path::new();
        let p = shell_get_path(dir, path_, &mut buf, bun_sys::Tag::fstatat)?;
        return bun_sys::stat(p).map_err(|e| e.with_path(path_.as_bytes()));
    }
    #[cfg(not(windows))]
    {
        bun_sys::fstatat(dir, path_)
    }
}

/// `shell_statat` without following a final symlink.
pub(crate) fn shell_lstatat(dir: Fd, path_: &bun_core::ZStr) -> bun_sys::Result<bun_sys::Stat> {
    #[cfg(windows)]
    {
        let mut buf = bun_paths::Path::new();
        let p = shell_get_path(dir, path_, &mut buf, bun_sys::Tag::fstatat)?;
        return bun_sys::lstat(p).map_err(|e| e.with_path(path_.as_bytes()));
    }
    #[cfg(not(windows))]
    {
        bun_sys::lstatat(dir, path_)
    }
}

/// POSIX: `bun_sys::openat` with the error tagged `.with_path(path)`.
/// Windows: for `O_DIRECTORY` opens, rewrite POSIX-absolute paths via
/// `shell_get_path` and use `openDirAtWindowsA(.iterable=true)`; for file
/// opens, resolve via `shell_get_path` then `bun_sys::open`.
pub(crate) fn shell_openat(
    dir: Fd,
    path: &bun_core::ZStr,
    flags: i32,
    perm: bun_sys::Mode,
) -> bun_sys::Result<Fd> {
    #[cfg(windows)]
    {
        if flags & bun_sys::O::DIRECTORY != 0 {
            if bun_paths::has_leading_sep(path.as_bytes()) {
                let mut buf = bun_paths::Path::new();
                let p = shell_get_path(dir, path, &mut buf, bun_sys::Tag::open)?;
                return bun_sys::open_dir_at_windows_a(
                    dir,
                    p.as_bytes(),
                    bun_sys::WindowsOpenDirOptions {
                        iterable: true,
                        no_follow: flags & bun_sys::O::NOFOLLOW != 0,
                        ..Default::default()
                    },
                )
                .map_err(|e| e.with_path(path.as_bytes()));
            }
            return bun_sys::open_dir_at_windows_a(
                dir,
                path.as_bytes(),
                bun_sys::WindowsOpenDirOptions {
                    iterable: true,
                    no_follow: flags & bun_sys::O::NOFOLLOW != 0,
                    ..Default::default()
                },
            )
            .map_err(|e| e.with_path(path.as_bytes()));
        }
        let mut buf = bun_paths::Path::new();
        let p = shell_get_path(dir, path, &mut buf, bun_sys::Tag::open)?;
        return bun_sys::open(p, flags, perm);
    }
    #[cfg(not(windows))]
    {
        bun_sys::openat(dir, path, flags, perm).map_err(|e| e.with_path(path.as_bytes()))
    }
}

/// [`shell_openat`] that lets other threads run, like a call to JavaScript, while it opens a FIFO.
pub(crate) fn open_stream(
    dir: Fd,
    path: &bun_core::ZStr,
    flags: i32,
    perm: bun_sys::Mode,
) -> bun_sys::Result<Fd> {
    let open = || shell_openat(dir, path, flags, perm);
    #[cfg(unix)]
    if bun_core::js_threads::enabled() {
        let is_fifo =
            || bun_sys::fstatat(dir, path).is_ok_and(|it| bun_sys::S::ISFIFO(it.st_mode as _));
        return bun_jsc::js_threads::allowing_collection(|| (!is_fifo()).then(open))
            .unwrap_or_else(|| bun_core::js_threads::run_write(open));
    }
    open()
}

// ────────────────────────────────────────────────────────────────────────────
// ShellTask
// ────────────────────────────────────────────────────────────────────────────

pub(crate) type WorkPoolTask = bun_threading::work_pool::Task;

/// How [`PoolTask`] and the rm/cp builtins get back from the thread pool.
///
/// Their context is `ContextId::NONE`: a step is what its interpreter is waiting for, and the
/// interpreter checks its own context before anything reaches script (`Interpreter::interrupted`,
/// `finish`, `fail`).
pub(crate) struct ShellTask {
    event_loop: bun_io::EventLoopCtx,
    /// How the pool thread bounces the task back to its owning loop; held only
    /// while the task is out on the pool. For a JS
    /// loop this is the ticket its VM waits for: the context lives in
    /// interpreter state a JS wrapper may own.
    pub(super) poster: Option<bun_jsc::ConcurrentPoster>,
    keep_alive: bun_io::KeepAlive,
    /// Live when the task runs: the interpreter does not finish before its tasks have reported.
    pub(super) interp: ShellInterpreterPtr,
    /// Intrusive queue node for posting the task from the worker to the main thread.
    pub(crate) concurrent_task: bun_event_loop::EventLoopTask,
}

// SAFETY: pool threads write the node, copy `event_loop` and `interp`, and post through `poster`. The task
// is run and dropped on its loop's thread.
unsafe impl Send for ShellTask {}

impl Drop for ShellTask {
    fn drop(&mut self) {
        self.keep_alive.unref(self.event_loop);
    }
}

impl ShellTask {
    /// A subtask created on a pool thread (`ls -R` discovering a directory):
    /// it reports to the same loop as `parent`, whose poster was captured on
    /// the JS thread — nothing here derives one from the VM.
    #[track_caller]
    fn new_child(parent: &ShellTask) -> Self {
        ShellTask {
            // Spelled out so `#[track_caller]` names this site, not `Option::clone`.
            #[allow(clippy::manual_map)]
            poster: match &parent.poster {
                Some(p) => Some(p.clone()),
                None => None,
            },
            event_loop: parent.event_loop,
            keep_alive: Default::default(),
            interp: parent.interp,
            concurrent_task: Default::default(),
        }
    }

    #[track_caller]
    fn new_no_ref(interp: &Interpreter) -> Self {
        ShellTask {
            poster: Some(bun_jsc::ConcurrentPoster::from_event_loop_handle(
                &interp.event_loop,
            )),
            event_loop: interp.event_loop.as_event_loop_ctx(),
            keep_alive: Default::default(),
            interp: interp.owner(),
            concurrent_task: Default::default(),
        }
    }

    /// For a task that is about to leave its loop's thread: takes the ticket and the keep-alive.
    #[track_caller]
    pub(super) fn new(interp: &Interpreter) -> Self {
        let task = Self::new_no_ref(interp);
        task.keep_alive.ref_(task.event_loop);
        task
    }

    /// Moved out: the owning thread may free the task once it is queued.
    pub(super) fn take_poster(&mut self) -> bun_jsc::ConcurrentPoster {
        self.poster.take().expect("held on the pool")
    }
}

/// What a [`PoolTask`] takes to the pool and back.
pub(crate) trait ShellWork: Send + 'static {
    const TAG: bun_event_loop::TaskTag;
    fn run_from_thread_pool(&mut self, task: &ShellTask);
    fn run_from_main_thread(&mut self, interp: &mut Interpreter) -> Yield;
}

/// Owned by the pool, then by the queue of the interpreter's loop.
pub(crate) struct PoolTask<W> {
    work_task: WorkPoolTask,
    task: ShellTask,
    work: W,
}

bun_threading::intrusive_work_task!([W] PoolTask<W>, work_task);

impl<W: ShellWork> PoolTask<W> {
    pub(crate) fn schedule(interp: &Interpreter, work: W) {
        Self::schedule_task(ShellTask::new(interp), work);
    }

    pub(crate) fn schedule_no_ref(interp: &Interpreter, work: W) {
        Self::schedule_task(ShellTask::new_no_ref(interp), work);
    }

    #[track_caller]
    pub(crate) fn schedule_child(parent: &ShellTask, work: W) {
        Self::schedule_task(ShellTask::new_child(parent), work);
    }

    fn schedule_task(task: ShellTask, work: W) {
        log!("ShellTask schedule");
        bun_threading::work_pool::WorkPool::schedule_new(Self {
            work_task: WorkPoolTask::default(),
            task,
            work,
        });
    }
}

impl<W: ShellWork> bun_threading::work_pool::OwnedTask for PoolTask<W> {
    fn run(mut self: Box<Self>) {
        self.work.run_from_thread_pool(&self.task);
        log!("ShellTask onFinish");
        let poster = self.task.take_poster();
        poster.post_intrusive(self, |this| &mut this.task.concurrent_task);
    }
}

impl<W: ShellWork> bun_event_loop::BoxedTask for PoolTask<W> {
    const TAG: bun_event_loop::TaskTag = W::TAG;
    fn release_unrun(self: Box<Self>) {}
    /// See [`ShellTask`]: a step of a shell script always runs.
    fn context(&self) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

impl<W: ShellWork> MiniTask for PoolTask<W> {
    fn run_from_main_thread(mut self: Box<Self>) {
        log!("ShellTask runFromJS");
        // SAFETY: the interpreter is live (see `ShellTask::interp`), and this runs on its thread.
        let interp = unsafe { self.task.interp.get() };
        let next = interp.with_mut(|interp| self.work.run_from_main_thread(interp));
        drop(self);
        next.run(interp);
    }
}

#[cold]
#[track_caller]
pub(crate) fn unreachable_state(context: &str, state: &str) -> ! {
    panic!(
        "Bun shell has reached an unreachable state \"{}\" in the {} context. This indicates a bug, please open a GitHub issue.",
        state, context
    );
}

/// Creates the interpreter that runs a parsed `Bun.$` script.
pub(crate) fn create_shell_interpreter<'a>(
    cx: &mut JsScope<'a>,
    resolve: JsLocal<'a>,
    reject: JsLocal<'a>,
    parsed_shell_script: JsLocal<'a>,
) -> crate::jsc::JsResult<JsWrapper<'a, ShellInterpreter>> {
    use crate::shell::parsed_shell_script::{self, ParsedShellScript};

    let global = cx.global();
    let parsed_shell_script_js = parsed_shell_script.to_js();
    let parsed_shell_script = parsed_shell_script_js
        .as_class_ref::<ParsedShellScript>()
        .ok_or_else(|| global.throw(format_args!("shell: expected a ParsedShellScript")))?;

    if parsed_shell_script.args.get().is_none() {
        return Err(global.throw(format_args!(
            "shell: shell args is null, this is a bug in Bun. Please file a GitHub issue.",
        )));
    }

    let (shargs, quiet, cwd, export_env) = parsed_shell_script.take();

    let cwd_slice = cwd.as_ref().map(|c| c.to_utf8());

    let mut interpreter = match ShellInterpreter::init(
        Host::Js(global),
        shargs,
        export_env.unwrap_or_else(EnvMap::init),
        cwd_slice.as_ref().map(|c| c.slice()),
    ) {
        ShellResult::Ok(i) => i,
        ShellResult::Err(e) => {
            // shargs was consumed by `init` and dropped on its error
            // path; export_env likewise.
            return Err(e.throw_js(global));
        }
    };

    interpreter.quiet = quiet;
    interpreter.global_this = Some(global.into());
    interpreter.estimated_size_for_gc = interpreter.memory_cost();

    let this_value = interpreter.into_js(&cx.heap);
    let js_value = this_value.to_js();
    let global = cx.global();
    js::resolve_set_cached(js_value, global, resolve.to_js());
    js::reject_set_cached(js_value, global, reject.to_js());
    if let Some(jsobjs) = parsed_shell_script::js::jsobjs_get_cached(parsed_shell_script_js) {
        js::jsobjs_set_cached(js_value, global, jsobjs);
    }
    let interp = ShellInterpreter::wrapped_by(this_value);
    this_value.set_js_ref_weak();
    interp.keep_alive.ref_(global.bun_vm().loop_ctx());
    bun_analytics::features::shell.fetch_add(1, Ordering::Relaxed);
    Ok(this_value)
}
