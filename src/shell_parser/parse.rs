//! Shell lexer, parser, AST.
//! Extracted from `shell_body.rs` so the parser compiles in the lower-tier
//! `bun_shell_parser` crate (no `bun_jsc` dependency). `Interpreter::parse`
//! in `bun_runtime` consumes these via `bun_shell_parser::*`.

use core::fmt;

use bun_alloc::Arena as Bump;
use bun_alloc::ArenaVecExt as _;
use bun_core::{StackCheck, String as BunString, strings};

// `strings::Cursor` aliased as `CodepointCursor` for readability.
type CodepointCursor = strings::Cursor;

bun_core::define_scoped_log!(log, SHELL, hidden);

#[derive(thiserror::Error, Debug, strum::IntoStaticStr, Clone, Copy, PartialEq, Eq)]
pub enum ParseError {
    #[error("Unsupported")]
    Unsupported,
    #[error("Expected")]
    Expected,
    #[error("Unexpected")]
    Unexpected,
    #[error("Unknown")]
    Unknown,
    #[error("Lex")]
    Lex,
    #[error("NestingTooDeep")]
    NestingTooDeep,
}

impl From<ParseError> for crate::Error {
    fn from(e: ParseError) -> Self {
        match e {
            ParseError::Unsupported => crate::Error::Unsupported,
            ParseError::Expected => crate::Error::Expected,
            ParseError::Unexpected => crate::Error::Unexpected,
            ParseError::Unknown => crate::Error::Unknown,
            ParseError::Lex => crate::Error::Lex,
            ParseError::NestingTooDeep => crate::Error::NestingTooDeep,
        }
    }
}

// ───────────────────────────── AST ─────────────────────────────

pub mod ast {
    use super::*;

    #[derive(Copy, Clone)]
    pub struct Script<'arena> {
        pub stmts: &'arena [Stmt<'arena>],
    }

    pub struct Stmt<'arena> {
        pub exprs: &'arena [Expr<'arena>],
    }

    #[derive(Clone, Copy, strum::IntoStaticStr, bun_core::EnumTag)]
    #[enum_tag(existing = ExprTag)]
    pub enum Expr<'arena> {
        Assign(&'arena [Assign<'arena>]),
        Binary(&'arena Binary<'arena>),
        Pipeline(&'arena Pipeline<'arena>),
        Cmd(&'arena Cmd<'arena>),
        Subshell(&'arena Subshell<'arena>),
        If(&'arena If<'arena>),
        CondExpr(&'arena CondExpr<'arena>),
        /// Valid async (`&`) expressions: pipeline, cmd, subshell, if, condexpr.
        /// Note that commands in a pipeline cannot be async.
        /// TODO: Extra indirection for essentially a boolean feels bad for performance
        /// could probably find a more efficient way to encode this information.
        Async(&'arena Expr<'arena>),
    }

    #[derive(Clone, Copy, PartialEq, Eq, strum::IntoStaticStr)]
    // The snake_case tag names are used in
    // user-visible parser errors (see add_error_expected_pipeline_item).
    #[strum(serialize_all = "snake_case")]
    pub(crate) enum ExprTag {
        Assign,
        Binary,
        Pipeline,
        Cmd,
        Subshell,
        If,
        #[strum(serialize = "condexpr")]
        CondExpr,
        Async,
    }

    impl<'arena> Expr<'arena> {
        pub(crate) fn as_pipeline_item(&self) -> Option<PipelineItem<'arena>> {
            match self {
                Expr::Assign(a) => Some(PipelineItem::Assigns(*a)),
                Expr::Cmd(c) => Some(PipelineItem::Cmd(*c)),
                Expr::Subshell(s) => Some(PipelineItem::Subshell(*s)),
                Expr::If(i) => Some(PipelineItem::If(*i)),
                Expr::CondExpr(c) => Some(PipelineItem::CondExpr(*c)),
                _ => None,
            }
        }
    }

    /// https://www.gnu.org/software/bash/manual/bash.html#Bash-Conditional-Expressions
    pub struct CondExpr<'arena> {
        pub op: CondExprOp,
        pub args: CondExprArgs<'arena>,
    }

    pub enum CondExprArgs<'arena> {
        Unary(Atom<'arena>),
        Binary([Atom<'arena>; 2]),
    }

    impl<'arena> CondExprArgs<'arena> {
        pub fn slice(&self) -> &[Atom<'arena>] {
            match self {
                CondExprArgs::Unary(arg) => core::slice::from_ref(arg),
                CondExprArgs::Binary(args) => args,
            }
        }
    }

    impl<'arena> CondExpr<'arena> {
        pub(crate) fn to_expr(self, bump: &'arena Bump) -> Expr<'arena> {
            let condexpr = bump.alloc(self);
            Expr::CondExpr(condexpr)
        }
    }

    #[derive(Clone, Copy, PartialEq, Eq, strum::IntoStaticStr)]
    #[strum(serialize_all = "kebab-case")]
    pub enum CondExprOp {
        /// -a file: True if file exists.
        #[strum(serialize = "-a")]
        DashA,
        /// -b file: True if file exists and is a block special file.
        #[strum(serialize = "-b")]
        DashB,
        /// -c file: True if file exists and is a character special file.
        #[strum(serialize = "-c")]
        DashC,
        /// -d file: True if file exists and is a directory.
        #[strum(serialize = "-d")]
        DashD,
        /// -e file: True if file exists.
        #[strum(serialize = "-e")]
        DashE,
        /// -f file: True if file exists and is a regular file.
        #[strum(serialize = "-f")]
        DashF,
        /// -g file: True if file exists and its set-group-id bit is set.
        #[strum(serialize = "-g")]
        DashG,
        /// -h file: True if file exists and is a symbolic link.
        #[strum(serialize = "-h")]
        DashH,
        /// -k file: True if file exists and its "sticky" bit is set.
        #[strum(serialize = "-k")]
        DashK,
        /// -p file: True if file exists and is a named pipe (FIFO).
        #[strum(serialize = "-p")]
        DashP,
        /// -r file: True if file exists and is readable.
        #[strum(serialize = "-r")]
        DashR,
        /// -s file: True if file exists and has a size greater than zero.
        #[strum(serialize = "-s")]
        DashS,
        /// -t fd: True if file descriptor fd is open and refers to a terminal.
        #[strum(serialize = "-t")]
        DashT,
        /// -u file: True if file exists and its set-user-id bit is set.
        #[strum(serialize = "-u")]
        DashU,
        /// -w file: True if file exists and is writable.
        #[strum(serialize = "-w")]
        DashW,
        /// -x file: True if file exists and is executable.
        #[strum(serialize = "-x")]
        DashX,
        /// -G file: True if file exists and is owned by the effective group id.
        #[strum(serialize = "-G")]
        DashCapG,
        /// -L file: True if file exists and is a symbolic link.
        #[strum(serialize = "-L")]
        DashCapL,
        /// -N file: True if file exists and has been modified since it was last read.
        #[strum(serialize = "-N")]
        DashCapN,
        /// -O file: True if file exists and is owned by the effective user id.
        #[strum(serialize = "-O")]
        DashCapO,
        /// -S file: True if file exists and is a socket.
        #[strum(serialize = "-S")]
        DashCapS,
        /// file1 -ef file2
        #[strum(serialize = "-ef")]
        DashEf,
        /// file1 -nt file2
        #[strum(serialize = "-nt")]
        DashNt,
        /// file1 -ot file2
        #[strum(serialize = "-ot")]
        DashOt,
        /// -o optname
        #[strum(serialize = "-o")]
        DashO,
        /// -v varname
        #[strum(serialize = "-v")]
        DashV,
        /// -R varname
        #[strum(serialize = "-R")]
        DashCapR,
        /// -z string
        #[strum(serialize = "-z")]
        DashZ,
        /// -n string
        #[strum(serialize = "-n")]
        DashN,
        /// string1 == string2
        #[strum(serialize = "==")]
        EqEq,
        /// string1 != string2
        #[strum(serialize = "!=")]
        NotEq,
        /// string1 < string2
        #[strum(serialize = "<")]
        Lt,
        /// string1 > string2
        #[strum(serialize = ">")]
        Gt,
        #[strum(serialize = "-eq")]
        DashEq,
        #[strum(serialize = "-ne")]
        DashNe,
        #[strum(serialize = "-lt")]
        DashLt,
        #[strum(serialize = "-le")]
        DashLe,
        #[strum(serialize = "-gt")]
        DashGt,
        #[strum(serialize = "-ge")]
        DashGe,
    }

    impl CondExprOp {
        pub(crate) const SUPPORTED: &'static [CondExprOp] = &[
            CondExprOp::DashF,
            CondExprOp::DashZ,
            CondExprOp::DashN,
            CondExprOp::DashD,
            CondExprOp::DashC,
            CondExprOp::EqEq,
            CondExprOp::NotEq,
        ];

        pub fn is_supported(op: CondExprOp) -> bool {
            for supported_op in Self::SUPPORTED {
                if *supported_op == op {
                    return true;
                }
            }
            false
        }

        /// Single-arg ops: name starts with '-' and len == 2.
        pub(crate) const SINGLE_ARG_OPS: &'static [(&'static str, CondExprOp)] = &[
            ("-a", CondExprOp::DashA),
            ("-b", CondExprOp::DashB),
            ("-c", CondExprOp::DashC),
            ("-d", CondExprOp::DashD),
            ("-e", CondExprOp::DashE),
            ("-f", CondExprOp::DashF),
            ("-g", CondExprOp::DashG),
            ("-h", CondExprOp::DashH),
            ("-k", CondExprOp::DashK),
            ("-p", CondExprOp::DashP),
            ("-r", CondExprOp::DashR),
            ("-s", CondExprOp::DashS),
            ("-t", CondExprOp::DashT),
            ("-u", CondExprOp::DashU),
            ("-w", CondExprOp::DashW),
            ("-x", CondExprOp::DashX),
            ("-G", CondExprOp::DashCapG),
            ("-L", CondExprOp::DashCapL),
            ("-N", CondExprOp::DashCapN),
            ("-O", CondExprOp::DashCapO),
            ("-S", CondExprOp::DashCapS),
            ("-o", CondExprOp::DashO),
            ("-v", CondExprOp::DashV),
            ("-R", CondExprOp::DashCapR),
            ("-z", CondExprOp::DashZ),
            ("-n", CondExprOp::DashN),
        ];

        /// Binary ops: NOT (name starts with '-' and len == 2).
        pub(crate) const BINARY_OPS: &'static [(&'static str, CondExprOp)] = &[
            ("-ef", CondExprOp::DashEf),
            ("-nt", CondExprOp::DashNt),
            ("-ot", CondExprOp::DashOt),
            ("==", CondExprOp::EqEq),
            ("!=", CondExprOp::NotEq),
            ("<", CondExprOp::Lt),
            (">", CondExprOp::Gt),
            ("-eq", CondExprOp::DashEq),
            ("-ne", CondExprOp::DashNe),
            ("-lt", CondExprOp::DashLt),
            ("-le", CondExprOp::DashLe),
            ("-gt", CondExprOp::DashGt),
            ("-ge", CondExprOp::DashGe),
        ];
    }

    pub struct Subshell<'arena> {
        pub script: Script<'arena>,
        pub(crate) redirect: Option<Redirect<'arena>>,
        pub(crate) redirect_flags: RedirectFlags,
    }

    /// TODO: If we know cond/then/elif/else is just a single command we don't need to store the stmt
    pub struct If<'arena> {
        pub cond: SmolList<'arena, Stmt<'arena>>,
        pub then: SmolList<'arena, Stmt<'arena>>,
        /// From the spec:
        ///
        /// else_part        : Elif compound_list Then else_part
        ///                  | Else compound_list
        ///
        /// If len is:
        /// - 0                                   => no else
        /// - 1                                   => just else
        /// - 2n (n is # of elif/then branches)   => n elif/then branches
        /// - 2n + 1                              => n elif/then branches and an else branch
        pub else_parts: SmolList<'arena, SmolList<'arena, Stmt<'arena>>>,
    }

    impl<'arena> If<'arena> {
        pub(crate) fn to_expr(self, bump: &'arena Bump) -> Expr<'arena> {
            let i = bump.alloc(self);
            Expr::If(i)
        }
    }

    pub struct Binary<'arena> {
        pub op: BinaryOp,
        pub left: Expr<'arena>,
        pub right: Expr<'arena>,
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    pub enum BinaryOp {
        And,
        Or,
    }

    pub struct Pipeline<'arena> {
        pub items: &'arena [PipelineItem<'arena>],
    }

    #[derive(Clone, Copy)]
    pub enum PipelineItem<'arena> {
        Cmd(&'arena Cmd<'arena>),
        Assigns(&'arena [Assign<'arena>]),
        Subshell(&'arena Subshell<'arena>),
        If(&'arena If<'arena>),
        CondExpr(&'arena CondExpr<'arena>),
    }

    pub(crate) enum CmdOrAssigns<'arena> {
        Cmd(Cmd<'arena>),
        Assigns(&'arena [Assign<'arena>]),
    }

    impl<'arena> CmdOrAssigns<'arena> {
        pub(crate) fn to_expr(self, bump: &'arena Bump) -> Expr<'arena> {
            match self {
                CmdOrAssigns::Cmd(cmd) => {
                    let cmd_ptr = bump.alloc(cmd);
                    Expr::Cmd(cmd_ptr)
                }
                CmdOrAssigns::Assigns(assigns) => Expr::Assign(assigns),
            }
        }
    }

    /// A "buffer" from a JS object can be piped from and to, and also have
    /// output from commands redirected into it. Only BunFile, ArrayBufferView
    /// are supported.
    #[derive(Clone, Copy)]
    pub struct JSBuf {
        pub idx: u32,
    }

    impl JSBuf {
        pub(crate) fn new(idx: u32) -> JSBuf {
            JSBuf { idx }
        }
    }

    pub struct Assign<'arena> {
        pub label: &'arena [u8],
        pub value: Atom<'arena>,
    }

    pub struct Cmd<'arena> {
        pub assigns: &'arena [Assign<'arena>],
        pub name_and_args: &'arena [Atom<'arena>],
        pub redirect: RedirectFlags,
        pub redirect_file: Option<Redirect<'arena>>,
    }

    bitflags::bitflags! {
        /// Bit flags for redirects:
        /// -  `>`  = Redirect.Stdout
        /// -  `1>` = Redirect.Stdout
        /// -  `2>` = Redirect.Stderr
        /// -  `&>` = Redirect.Stdout | Redirect.Stderr
        /// -  `>>` = Redirect.Append | Redirect.Stdout
        /// - `1>>` = Redirect.Append | Redirect.Stdout
        /// - `2>>` = Redirect.Append | Redirect.Stderr
        /// - `&>>` = Redirect.Append | Redirect.Stdout | Redirect.Stderr
        ///
        /// Multiple redirects are not supported yet.
        #[derive(Clone, Copy, PartialEq, Eq, Default)]
        pub struct RedirectFlags: u8 {
            const STDIN         = 1 << 0;
            const STDOUT        = 1 << 1;
            const STDERR        = 1 << 2;
            const APPEND        = 1 << 3;
            /// 1>&2 === stdout=true and duplicate_out=true
            /// 2>&1 === stderr=true and duplicate_out=true
            const DUPLICATE_OUT = 1 << 4;
        }
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    pub enum IoKind {
        Stdout,
        Stderr,
    }

    impl RedirectFlags {
        #[inline]
        pub fn stdin(self) -> bool {
            self.contains(Self::STDIN)
        }
        #[inline]
        pub fn stdout(self) -> bool {
            self.contains(Self::STDOUT)
        }
        #[inline]
        pub fn stderr(self) -> bool {
            self.contains(Self::STDERR)
        }
        #[inline]
        pub(crate) fn append(self) -> bool {
            self.contains(Self::APPEND)
        }
        #[inline]
        pub fn duplicate_out(self) -> bool {
            self.contains(Self::DUPLICATE_OUT)
        }

        // bitflags already generates `is_empty()`; expose under this
        // spelling too for callers that use it.

        pub fn redirects_elsewhere(self, io_kind: IoKind) -> bool {
            match io_kind {
                IoKind::Stdout => {
                    if self.duplicate_out() {
                        !self.stdout()
                    } else {
                        self.stdout()
                    }
                }
                IoKind::Stderr => {
                    if self.duplicate_out() {
                        !self.stderr()
                    } else {
                        self.stderr()
                    }
                }
            }
        }

        pub fn to_flags(self) -> i32 {
            // `bun_shell_parser` is sys-tier-free so it cannot depend on
            // `bun_sys::O`; mirror those constants here. On POSIX `bun.O.*` is
            // `libc::O_*`. On Windows `bun.O.*` is the *Linux-shaped octal*
            // values — NOT MSVCRT `_O_*`.
            #[cfg(not(windows))]
            const O_RDONLY: i32 = libc::O_RDONLY;
            #[cfg(not(windows))]
            const O_WRONLY: i32 = libc::O_WRONLY;
            #[cfg(not(windows))]
            const O_CREAT: i32 = libc::O_CREAT;
            #[cfg(not(windows))]
            const O_TRUNC: i32 = libc::O_TRUNC;
            #[cfg(not(windows))]
            const O_APPEND: i32 = libc::O_APPEND;
            #[cfg(windows)]
            const O_RDONLY: i32 = 0o0;
            #[cfg(windows)]
            const O_WRONLY: i32 = 0o1;
            #[cfg(windows)]
            const O_CREAT: i32 = 0o100;
            #[cfg(windows)]
            const O_TRUNC: i32 = 0o1000;
            #[cfg(windows)]
            const O_APPEND: i32 = 0o2000;

            let read_write_flags: i32 = if self.stdin() {
                O_RDONLY
            } else {
                O_WRONLY | O_CREAT
            };
            let extra: i32 = if self.append() { O_APPEND } else { O_TRUNC };
            if self.stdin() {
                read_write_flags
            } else {
                extra | read_write_flags
            }
        }

        pub(crate) fn lt() -> RedirectFlags {
            Self::STDIN
        }
        pub(crate) fn lt_lt() -> RedirectFlags {
            Self::STDIN | Self::APPEND
        }
        pub(crate) fn gt() -> RedirectFlags {
            Self::STDOUT
        }
        pub(crate) fn gt_gt() -> RedirectFlags {
            Self::APPEND | Self::STDOUT
        }
        pub(crate) fn amp_gt() -> RedirectFlags {
            Self::STDOUT | Self::STDERR
        }
        pub(crate) fn amp_gt_gt() -> RedirectFlags {
            Self::APPEND | Self::STDOUT | Self::STDERR
        }
    }

    pub enum Redirect<'arena> {
        Atom(Atom<'arena>),
        JsBuf(JSBuf),
    }

    pub enum Atom<'arena> {
        Simple(SimpleAtom<'arena>),
        Compound(CompoundAtom<'arena>),
    }

    impl<'arena> Atom<'arena> {
        pub(crate) fn merge(self, right: &Atom<'arena>, bump: &'arena Bump) -> Atom<'arena> {
            use SimpleAtom as SA;
            match (&self, right) {
                (Atom::Simple(l), Atom::Simple(r)) => {
                    // bumpalo has no fill_default for non-Default types, so
                    // seed with `QuotedEmpty` then overwrite.
                    let atoms = bump.alloc_slice_fill_with(2, |_| SimpleAtom::QuotedEmpty);
                    atoms[0] = l.clone();
                    atoms[1] = r.clone();
                    let brace = matches!(l, SA::BraceBegin | SA::BraceEnd)
                        || matches!(r, SA::BraceBegin | SA::BraceEnd);
                    let glob = matches!(l, SA::Asterisk | SA::DoubleAsterisk)
                        || matches!(r, SA::Asterisk | SA::DoubleAsterisk);
                    Atom::Compound(CompoundAtom {
                        atoms,
                        brace_expansion_hint: brace,
                        glob_hint: glob,
                    })
                }
                (Atom::Compound(l), Atom::Compound(r)) => {
                    let total = l.atoms.len() + r.atoms.len();
                    let atoms = bump.alloc_slice_fill_with(total, |_| SimpleAtom::QuotedEmpty);
                    atoms[..l.atoms.len()].clone_from_slice(l.atoms);
                    atoms[l.atoms.len()..].clone_from_slice(r.atoms);
                    Atom::Compound(CompoundAtom {
                        atoms,
                        brace_expansion_hint: l.brace_expansion_hint || r.brace_expansion_hint,
                        glob_hint: l.glob_hint || r.glob_hint,
                    })
                }
                (Atom::Simple(l), Atom::Compound(r)) => {
                    let atoms =
                        bump.alloc_slice_fill_with(1 + r.atoms.len(), |_| SimpleAtom::QuotedEmpty);
                    atoms[0] = l.clone();
                    atoms[1..].clone_from_slice(r.atoms);
                    Atom::Compound(CompoundAtom {
                        atoms,
                        brace_expansion_hint: matches!(l, SA::BraceBegin | SA::BraceEnd)
                            || r.brace_expansion_hint,
                        glob_hint: matches!(l, SA::Asterisk | SA::DoubleAsterisk) || r.glob_hint,
                    })
                }
                (Atom::Compound(l), Atom::Simple(r)) => {
                    let atoms =
                        bump.alloc_slice_fill_with(1 + l.atoms.len(), |_| SimpleAtom::QuotedEmpty);
                    atoms[..l.atoms.len()].clone_from_slice(l.atoms);
                    atoms[l.atoms.len()] = r.clone();
                    Atom::Compound(CompoundAtom {
                        atoms,
                        brace_expansion_hint: matches!(r, SA::BraceBegin | SA::BraceEnd)
                            || l.brace_expansion_hint,
                        glob_hint: matches!(r, SA::Asterisk | SA::DoubleAsterisk) || l.glob_hint,
                    })
                }
            }
        }

        pub fn atoms_len(&self) -> u32 {
            match self {
                Atom::Simple(_) => 1,
                Atom::Compound(c) => u32::try_from(c.atoms.len()).expect("int cast"),
            }
        }

        pub(crate) fn new_simple(atom: SimpleAtom<'arena>) -> Atom<'arena> {
            Atom::Simple(atom)
        }

        pub fn has_glob_expansion(&self) -> bool {
            match self {
                Atom::Simple(s) => s.glob_hint(),
                Atom::Compound(c) => c.glob_hint,
            }
        }

        pub fn has_brace_expansion(&self) -> bool {
            match self {
                Atom::Simple(_) => false,
                Atom::Compound(c) => c.brace_expansion_hint,
            }
        }
    }

    #[derive(Clone)]
    pub enum SimpleAtom<'arena> {
        Var(&'arena [u8]),
        VarArgv(u8),
        Text(&'arena [u8]),
        /// An empty string from a quoted context (e.g. "", '', or ${''}). Preserved as an
        /// explicit empty argument during expansion, unlike unquoted empty text which is dropped.
        QuotedEmpty,
        Asterisk,
        DoubleAsterisk,
        BraceBegin,
        BraceEnd,
        Comma,
        Tilde,
        CmdSubst(CmdSubst<'arena>),
        /// `${NAME:-word}`. The next atom is the `Var` or `VarArgv`, and the `skip` atoms after it are the word.
        /// Expansion passes over the word unless the variable is unset or empty.
        DefaultOf {
            skip: u32,
        },
    }

    #[derive(Clone)]
    pub struct CmdSubst<'arena> {
        pub script: Script<'arena>,
        pub quoted: bool,
    }

    impl<'arena> SimpleAtom<'arena> {
        pub(crate) fn glob_hint(&self) -> bool {
            matches!(self, SimpleAtom::Asterisk | SimpleAtom::DoubleAsterisk)
        }
    }

    pub struct CompoundAtom<'arena> {
        pub atoms: &'arena [SimpleAtom<'arena>],
        pub(crate) brace_expansion_hint: bool,
        pub(crate) glob_hint: bool,
    }
}

// ───────────────────────────── Parser ─────────────────────────────

pub struct Parser<'bump> {
    pub(crate) strpool: &'bump [u8],
    pub(crate) tokens: &'bump [Token],
    /// Strpool ranges that came from interpolated JS values (`\x08__bunstr_N`
    /// refs). See `Lexer::js_string_ranges`.
    pub(crate) js_string_ranges: &'bump [TextRange],
    pub(crate) alloc: &'bump Bump,
    pub(crate) current: u32,
    pub errors: bun_alloc::ArenaVec<'bump, ParserError<'bump>>,
    pub(crate) inside_subshell: Option<SubshellKind>,
    /// `if`, subshell and command substitution all recurse through `parse_stmt`, which checks this.
    stack_check: StackCheck,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum SubshellKind {
    CmdSubst,
    Normal,
}

impl SubshellKind {
    pub(crate) fn closing_tok(self) -> TokenTag {
        match self {
            SubshellKind::CmdSubst => TokenTag::CmdSubstEnd,
            SubshellKind::Normal => TokenTag::CloseParen,
        }
    }
}

// FIXME error location
pub struct ParserError<'bump> {
    pub(crate) msg: &'bump [u8],
}

type ParseResult<T> = crate::Result<T>;

impl<'bump> Parser<'bump> {
    pub fn new(bump: &'bump Bump, lex_result: LexResult<'bump>) -> Parser<'bump> {
        Parser {
            strpool: lex_result.strpool,
            tokens: lex_result.tokens,
            js_string_ranges: lex_result.js_string_ranges,
            alloc: bump,
            current: 0,
            errors: bun_alloc::ArenaVec::new_in(bump),
            inside_subshell: None,
            stack_check: StackCheck::init(),
        }
    }

    /// __WARNING__:
    /// If you make a subparser and call some fallible functions on it, you need to catch the errors
    /// and call `.continue_from_subparser()`, otherwise errors will not propagate upwards to the parent.
    pub(crate) fn make_subparser(&mut self, kind: SubshellKind) -> Parser<'bump> {
        // reshaped for borrowck — `self.errors` is moved out
        // via mem::take and restored in continue_from_subparser.
        Parser {
            strpool: self.strpool,
            tokens: self.tokens,
            js_string_ranges: self.js_string_ranges,
            alloc: self.alloc,
            current: self.current,
            errors: core::mem::replace(&mut self.errors, bun_alloc::ArenaVec::new_in(self.alloc)),
            inside_subshell: Some(kind),
            stack_check: self.stack_check,
        }
    }

    pub(crate) fn continue_from_subparser(&mut self, subparser: &mut Parser<'bump>) {
        self.current = if subparser.current as usize >= self.tokens.len() {
            subparser.current
        } else {
            subparser.current + 1
        };
        self.errors = core::mem::replace(
            &mut subparser.errors,
            bun_alloc::ArenaVec::new_in(self.alloc),
        );
    }

    /// Main parse function
    ///
    /// Loosely based on the shell grammar documented in the spec:
    /// https://pubs.opengroup.org/onlinepubs/009604499/utilities/xcu_chap02.html#tag_02_10
    pub fn parse(&mut self) -> ParseResult<ast::Script<'bump>> {
        self.parse_impl()
    }

    pub(crate) fn parse_impl(&mut self) -> ParseResult<ast::Script<'bump>> {
        let mut stmts = bun_alloc::ArenaVec::new_in(self.alloc);
        if self.tokens.is_empty()
            || (self.tokens.len() == 1 && matches!(self.tokens[0], Token::Eof))
        {
            return Ok(ast::Script {
                stmts: stmts.into_bump_slice(),
            });
        }

        while match self.inside_subshell {
            None => !self.r#match(TokenTag::Eof),
            Some(kind) => !self.match_any(&[TokenTag::Eof, kind.closing_tok()]),
        } {
            self.skip_newlines();
            stmts.push(self.parse_stmt()?);
            self.skip_newlines();
        }
        if let Some(kind) = self.inside_subshell {
            let _ = self.expect_any(&[TokenTag::Eof, kind.closing_tok()]);
        } else {
            let _ = self.expect(TokenTag::Eof);
        }
        Ok(ast::Script {
            stmts: stmts.into_bump_slice(),
        })
    }

    pub(crate) fn parse_stmt(&mut self) -> ParseResult<ast::Stmt<'bump>> {
        if !self.stack_check.is_safe_to_recurse() {
            self.add_error(format_args!("Nesting depth exceeded"));
            return Err(ParseError::NestingTooDeep.into());
        }

        let mut exprs = bun_alloc::ArenaVec::new_in(self.alloc);

        while match self.inside_subshell {
            None => !self.match_any(&[TokenTag::Semicolon, TokenTag::Newline, TokenTag::Eof]),
            Some(kind) => !self.match_any(&[
                TokenTag::Semicolon,
                TokenTag::Newline,
                TokenTag::Eof,
                kind.closing_tok(),
            ]),
        } {
            let expr = self.parse_expr()?;
            if self.r#match(TokenTag::Ampersand) {
                self.add_error(format_args!(
                    "Background commands \"&\" are not supported yet."
                ));
                return Err(ParseError::Unsupported.into());
            }
            exprs.push(expr);
        }

        Ok(ast::Stmt {
            exprs: exprs.into_bump_slice(),
        })
    }

    fn parse_expr(&mut self) -> ParseResult<ast::Expr<'bump>> {
        self.parse_binary()
    }

    fn parse_binary(&mut self) -> ParseResult<ast::Expr<'bump>> {
        let mut left = self.parse_pipeline()?;
        loop {
            let op = match self.peek().tag() {
                TokenTag::DoubleAmpersand => ast::BinaryOp::And,
                TokenTag::DoublePipe => ast::BinaryOp::Or,
                _ => return Ok(left),
            };
            let _ = self.advance();

            let right = self.parse_pipeline()?;

            let binary = self.allocate(ast::Binary { op, left, right });
            left = ast::Expr::Binary(binary);
        }
    }

    fn parse_pipeline(&mut self) -> ParseResult<ast::Expr<'bump>> {
        let mut expr = self.parse_compound_cmd()?;

        if self.peek().tag() == TokenTag::Pipe {
            let mut pipeline_items = bun_alloc::ArenaVec::new_in(self.alloc);
            let item = match expr.as_pipeline_item() {
                Some(i) => i,
                None => {
                    self.add_error_expected_pipeline_item(expr.tag());
                    return Err(ParseError::Expected.into());
                }
            };
            pipeline_items.push(item);

            while self.r#match(TokenTag::Pipe) {
                expr = self.parse_compound_cmd()?;
                let item = match expr.as_pipeline_item() {
                    Some(i) => i,
                    None => {
                        self.add_error_expected_pipeline_item(expr.tag());
                        return Err(ParseError::Expected.into());
                    }
                };
                pipeline_items.push(item);
            }
            let pipeline = self.allocate(ast::Pipeline {
                items: pipeline_items.into_bump_slice(),
            });
            return Ok(ast::Expr::Pipeline(pipeline));
        }

        Ok(expr)
    }

    fn extract_if_clause_text_token(if_clause_token: IfClauseTok) -> &'static [u8] {
        match if_clause_token {
            IfClauseTok::If => b"if",
            IfClauseTok::Else => b"else",
            IfClauseTok::Elif => b"elif",
            IfClauseTok::Then => b"then",
            IfClauseTok::Fi => b"fi",
        }
    }

    fn expect_if_clause_text_token(&mut self, if_clause_token: IfClauseTok) -> Token {
        let tagname = Self::extract_if_clause_text_token(if_clause_token);
        debug_assert!(self.peek().tag() == TokenTag::Text);
        if let Token::Text(range) = self.peek() {
            if self.delimits(self.peek_n(1)) && self.text(range) == tagname {
                let tok = self.advance();
                let _ = self.expect_delimit();
                return tok;
            }
        }
        panic!("Expected: {}", bstr::BStr::new(tagname));
    }

    fn is_if_clause_text_token(&mut self, if_clause_token: IfClauseTok) -> bool {
        match self.peek() {
            Token::Text(range) => {
                self.delimits(self.peek_n(1))
                    && self.is_if_clause_text_token_impl(range, if_clause_token)
            }
            _ => false,
        }
    }

    fn is_if_clause_text_token_impl(&self, range: TextRange, if_clause_token: IfClauseTok) -> bool {
        self.if_clause_tok_at(range) == Some(if_clause_token)
    }

    fn skip_newlines(&mut self) {
        while self.r#match(TokenTag::Newline) {}
    }

    fn parse_compound_cmd(&mut self) -> ParseResult<ast::Expr<'bump>> {
        // Placeholder for when we fully support subshells
        if self.peek().tag() == TokenTag::OpenParen {
            let subshell = self.parse_subshell()?;
            if !subshell.redirect_flags.is_empty() {
                self.add_error(format_args!(
                    "Subshells with redirections are currently not supported. Please open a GitHub issue."
                ));
                return Err(ParseError::Unsupported.into());
            }

            return Ok(ast::Expr::Subshell(self.allocate(subshell)));
        }

        if self.is_if_clause_text_token(IfClauseTok::If) {
            return Ok(self.parse_if_clause()?.to_expr(self.alloc));
        }

        match self.peek().tag() {
            TokenTag::DoubleBracketOpen => {
                return Ok(self.parse_cond_expr()?.to_expr(self.alloc));
            }
            _ => {}
        }

        Ok(self.parse_simple_cmd()?.to_expr(self.alloc))
    }

    fn parse_subshell(&mut self) -> ParseResult<ast::Subshell<'bump>> {
        let _ = self.expect(TokenTag::OpenParen);
        let mut subparser = self.make_subparser(SubshellKind::Normal);
        let script = match subparser.parse_impl() {
            Ok(s) => s,
            Err(e) => {
                self.continue_from_subparser(&mut subparser);
                return Err(e);
            }
        };
        self.continue_from_subparser(&mut subparser);
        let parsed_redirect = self.parse_redirect()?;

        Ok(ast::Subshell {
            script,
            redirect: parsed_redirect.redirect,
            redirect_flags: parsed_redirect.flags,
        })
    }

    fn parse_cond_expr(&mut self) -> ParseResult<ast::CondExpr<'bump>> {
        let _ = self.expect(TokenTag::DoubleBracketOpen);

        // Quick check to see if it's a single operand operator
        // Operators are not allowed to be expanded (i.e. `FOO=-f; [[ $FOO package.json ]]` won't work)
        // So it must be a .Text token
        // Also, all single operand operators start with "-", so check it starts with "-".
        if let Token::Text(range) = self.peek() {
            let txt = self.text(range);

            if txt[0] == b'-' {
                // Is a potential single arg op
                for &(name, op) in ast::CondExprOp::SINGLE_ARG_OPS {
                    if txt == name.as_bytes() {
                        let is_supported = ast::CondExprOp::is_supported(op);
                        if !is_supported {
                            self.add_error(format_args!(
                                "Conditional expression operation: {}, is not supported right now. Please open a GitHub issue if you would like it to be supported.",
                                name
                            ));
                            return Err(ParseError::Unsupported.into());
                        }

                        let _ = self.expect(TokenTag::Text);
                        if !self.r#match(TokenTag::Delimit) {
                            self.add_error(format_args!("Expected a single, simple word"));
                            return Err(ParseError::Expected.into());
                        }

                        let arg = match self.parse_atom()? {
                            Some(a) => a,
                            None => {
                                self.add_error(format_args!(
                                    "Expected a word, but got: {}",
                                    bstr::BStr::new(self.peek().as_human_readable(self.strpool))
                                ));
                                return Err(ParseError::Expected.into());
                            }
                        };

                        if !self.r#match(TokenTag::DoubleBracketClose) {
                            self.add_error(format_args!(
                                "Expected \"]]\" but got: {}",
                                bstr::BStr::new(self.peek().as_human_readable(self.strpool))
                            ));
                            return Err(ParseError::Expected.into());
                        }

                        return Ok(ast::CondExpr {
                            op,
                            args: ast::CondExprArgs::Unary(arg),
                        });
                    }
                }

                self.add_error(format_args!(
                    "Unknown conditional expression operation: {}",
                    bstr::BStr::new(txt)
                ));
                return Err(ParseError::Unknown.into());
            }
        }

        // Otherwise check binary operators like:
        //     arg1 -eq arg2
        // Again the token associated with the operator (in this case `-eq`) *must* be a .Text token.

        let arg1 = match self.parse_atom()? {
            Some(a) => a,
            None => {
                self.add_error(format_args!(
                    "Expected a conditional expression operand, but got: {}",
                    bstr::BStr::new(self.peek().as_human_readable(self.strpool))
                ));
                return Err(ParseError::Expected.into());
            }
        };

        // Operator must be a regular text token
        let Token::Text(range) = self.peek() else {
            self.add_error(format_args!(
                "Expected a conditional expression operator, but got: {}",
                bstr::BStr::new(self.peek().as_human_readable(self.strpool))
            ));
            return Err(ParseError::Expected.into());
        };

        let _ = self.advance();
        if !self.r#match(TokenTag::Delimit) {
            self.add_error(format_args!("Expected a single, simple word"));
            return Err(ParseError::Expected.into());
        }
        let txt = self.text(range);

        for &(name, op) in ast::CondExprOp::BINARY_OPS {
            if txt == name.as_bytes() {
                let is_supported = ast::CondExprOp::is_supported(op);
                if !is_supported {
                    self.add_error(format_args!(
                        "Conditional expression operation: {}, is not supported right now. Please open a GitHub issue if you would like it to be supported.",
                        name
                    ));
                    return Err(ParseError::Unsupported.into());
                }

                let arg2 = match self.parse_atom()? {
                    Some(a) => a,
                    None => {
                        self.add_error(format_args!(
                            "Expected a word, but got: {}",
                            bstr::BStr::new(self.peek().as_human_readable(self.strpool))
                        ));
                        return Err(ParseError::Expected.into());
                    }
                };

                if !self.r#match(TokenTag::DoubleBracketClose) {
                    self.add_error(format_args!(
                        "Expected \"]]\" but got: {}",
                        bstr::BStr::new(self.peek().as_human_readable(self.strpool))
                    ));
                    return Err(ParseError::Expected.into());
                }

                return Ok(ast::CondExpr {
                    op,
                    args: ast::CondExprArgs::Binary([arg1, arg2]),
                });
            }
        }

        self.add_error(format_args!(
            "Unknown conditional expression operation: {}",
            bstr::BStr::new(txt)
        ));
        Err(ParseError::Unknown.into())
    }

    fn parse_if_body(
        &mut self,
        until: &[IfClauseTok],
    ) -> ParseResult<SmolList<'bump, ast::Stmt<'bump>>> {
        let mut ret: SmolList<'bump, ast::Stmt<'bump>> = SmolList::EMPTY;
        while match self.inside_subshell {
            None => {
                !self.peek_any_comptime_ifclausetok(until)
                    && !self.peek_any_comptime(&[TokenTag::Eof])
            }
            Some(kind) => {
                !self.peek_any_ifclausetok(until)
                    && !self.peek_any(&[kind.closing_tok(), TokenTag::Eof])
            }
        } {
            self.skip_newlines();
            let stmt = self.parse_stmt()?;
            ret.append(stmt, self.alloc);
            self.skip_newlines();
        }

        Ok(ret)
    }

    fn parse_if_clause(&mut self) -> ParseResult<ast::If<'bump>> {
        let _ = self.expect_if_clause_text_token(IfClauseTok::If);

        let cond = self.parse_if_body(&[IfClauseTok::Then])?;

        if !self.match_if_clausetok(IfClauseTok::Then) {
            self.add_error(format_args!(
                "Expected \"then\" but got: {}",
                <&'static str>::from(self.peek().tag())
            ));
            return Err(ParseError::Expected.into());
        }

        let then = self.parse_if_body(&[IfClauseTok::Else, IfClauseTok::Elif, IfClauseTok::Fi])?;

        let mut else_parts: SmolList<'bump, SmolList<'bump, ast::Stmt<'bump>>> = SmolList::EMPTY;

        let if_clause_tok = match IfClauseTok::from_tok(self, self.peek()) {
            Some(t) => t,
            None => {
                self.add_error(format_args!(
                    "Expected \"else\", \"elif\", or \"fi\" but got: {}",
                    <&'static str>::from(self.peek().tag())
                ));
                return Err(ParseError::Expected.into());
            }
        };

        match if_clause_tok {
            IfClauseTok::If | IfClauseTok::Then => {
                self.add_error(format_args!(
                    "Expected \"else\", \"elif\", or \"fi\" but got: {}",
                    <&'static str>::from(self.peek().tag())
                ));
                Err(ParseError::Expected.into())
            }
            IfClauseTok::Else => {
                let _ = self.expect_if_clause_text_token(IfClauseTok::Else);
                let else_ = self.parse_if_body(&[IfClauseTok::Fi])?;
                if !self.match_if_clausetok(IfClauseTok::Fi) {
                    self.add_error(format_args!(
                        "Expected \"fi\" but got: {}",
                        <&'static str>::from(self.peek().tag())
                    ));
                    return Err(ParseError::Expected.into());
                }
                else_parts.append(else_, self.alloc);
                Ok(ast::If {
                    cond,
                    then,
                    else_parts,
                })
            }
            IfClauseTok::Elif => {
                loop {
                    let _ = self.expect_if_clause_text_token(IfClauseTok::Elif);
                    let elif_cond = self.parse_if_body(&[IfClauseTok::Then])?;
                    if !self.match_if_clausetok(IfClauseTok::Then) {
                        self.add_error(format_args!(
                            "Expected \"then\" but got: {}",
                            <&'static str>::from(self.peek().tag())
                        ));
                        return Err(ParseError::Expected.into());
                    }
                    let then_part = self.parse_if_body(&[
                        IfClauseTok::Elif,
                        IfClauseTok::Else,
                        IfClauseTok::Fi,
                    ])?;
                    else_parts.append(elif_cond, self.alloc);
                    else_parts.append(then_part, self.alloc);

                    match IfClauseTok::from_tok(self, self.peek()) {
                        None => break,
                        Some(IfClauseTok::Elif) => continue,
                        Some(IfClauseTok::Else) => {
                            let _ = self.expect_if_clause_text_token(IfClauseTok::Else);
                            let else_part = self.parse_if_body(&[IfClauseTok::Fi])?;
                            else_parts.append(else_part, self.alloc);
                            break;
                        }
                        Some(_) => break,
                    }
                }
                if !self.match_if_clausetok(IfClauseTok::Fi) {
                    self.add_error(format_args!(
                        "Expected \"fi\" but got: {}",
                        <&'static str>::from(self.peek().tag())
                    ));
                    return Err(ParseError::Expected.into());
                }
                Ok(ast::If {
                    cond,
                    then,
                    else_parts,
                })
            }
            IfClauseTok::Fi => {
                let _ = self.expect_if_clause_text_token(IfClauseTok::Fi);
                Ok(ast::If {
                    cond,
                    then,
                    else_parts: SmolList::EMPTY,
                })
            }
        }
    }

    fn parse_simple_cmd(&mut self) -> ParseResult<ast::CmdOrAssigns<'bump>> {
        let mut assigns = bun_alloc::ArenaVec::new_in(self.alloc);
        while match self.inside_subshell {
            None => {
                !self.check_any_comptime(&[TokenTag::Semicolon, TokenTag::Newline, TokenTag::Eof])
            }
            Some(kind) => !self.check_any(&[
                TokenTag::Semicolon,
                TokenTag::Newline,
                TokenTag::Eof,
                kind.closing_tok(),
            ]),
        } {
            let Some((label, txt_value)) = self.peek_assign() else {
                break;
            };
            let _ = self.expect(TokenTag::Text);
            let value = self.parse_assign_value(txt_value)?;
            assigns.push(ast::Assign { label, value });
        }

        let at_end = if let Some(subshell) = self.inside_subshell {
            self.check_any(&[
                TokenTag::Semicolon,
                TokenTag::Newline,
                TokenTag::Eof,
                subshell.closing_tok(),
            ])
        } else {
            self.check_any_comptime(&[TokenTag::Semicolon, TokenTag::Newline, TokenTag::Eof])
        };
        if at_end {
            if assigns.is_empty() {
                self.add_error(format_args!("expected a command or assignment"));
                return Err(ParseError::Expected.into());
            }
            return Ok(ast::CmdOrAssigns::Assigns(assigns.into_bump_slice()));
        }

        let name = match self.parse_atom()? {
            Some(n) => n,
            None => {
                if assigns.is_empty() {
                    self.add_error(format_args!(
                        "expected a command or assignment but got: {}",
                        bstr::BStr::new(self.peek().as_human_readable(self.strpool))
                    ));
                    return Err(ParseError::Expected.into());
                }
                return Ok(ast::CmdOrAssigns::Assigns(assigns.into_bump_slice()));
            }
        };

        let mut name_and_args = bun_alloc::ArenaVec::new_in(self.alloc);
        name_and_args.push(name);
        while let Some(arg) = self.parse_atom()? {
            name_and_args.push(arg);
        }
        let parsed_redirect = self.parse_redirect()?;

        Ok(ast::CmdOrAssigns::Cmd(ast::Cmd {
            assigns: assigns.into_bump_slice(),
            name_and_args: name_and_args.into_bump_slice(),
            redirect_file: parsed_redirect.redirect,
            redirect: parsed_redirect.flags,
        }))
    }

    fn parse_redirect(&mut self) -> ParseResult<ParsedRedirect<'bump>> {
        let Token::Redirect(redirect) = self.peek() else {
            return Ok(ParsedRedirect {
                flags: ast::RedirectFlags::default(),
                redirect: None,
            });
        };
        let _ = self.advance();
        let redirect_file = if let Token::JSObjRef(obj_ref) = self.peek() {
            let _ = self.advance();
            Some(ast::Redirect::JsBuf(ast::JSBuf::new(obj_ref)))
        } else {
            match self.parse_atom()? {
                Some(file) => Some(ast::Redirect::Atom(file)),
                None if redirect.duplicate_out() => None,
                None => {
                    self.add_error(format_args!("Redirection with no file"));
                    return Err(ParseError::Expected.into());
                }
            }
        };
        // TODO check for multiple redirects and error
        Ok(ParsedRedirect {
            flags: redirect,
            redirect: redirect_file,
        })
    }

    /// Try to parse an assignment. If no assignment could be parsed then return
    /// None and backtrack the parser state
    /// The name and the text after the `=`, if the next token starts an assignment.
    fn peek_assign(&self) -> Option<(&'bump [u8], &'bump [u8])> {
        let Token::Text(txtrng) = self.peek() else {
            return None;
        };
        let txt = self.text(txtrng);
        let eq_idx = has_eq_sign(txt)?;
        let (label, txt_value) = (&txt[..eq_idx as usize], &txt[eq_idx as usize + 1..]);
        // An `=` that came from an interpolated JS value is data, not
        // shell syntax — it must not turn the word into an env
        // assignment (e.g. interpolating "LD_PRELOAD=/evil.so").
        if self.is_interpolated_position(txtrng.start + eq_idx) || !is_valid_var_name(label) {
            return None;
        }
        Some((label, txt_value))
    }

    /// The rest of the word that starts with `txt_value`.
    fn parse_assign_value(&mut self, txt_value: &'bump [u8]) -> ParseResult<ast::Atom<'bump>> {
        let left = ast::Atom::Simple(ast::SimpleAtom::Text(txt_value));
        if self.delimits(self.peek()) {
            let _ = self.expect_delimit();
            return Ok(left);
        }
        let Some(right) = self.parse_atom()? else {
            self.add_error(format_args!("Expected an atom"));
            return Err(ParseError::Expected.into());
        };
        Ok(match txt_value {
            [] => right,
            _ => left.merge(&right, self.alloc),
        })
    }

    fn parse_atom(&mut self) -> ParseResult<Option<ast::Atom<'bump>>> {
        let mut atoms = bun_alloc::ArenaVec::with_capacity_in(1, self.alloc);
        let mut has_brace_open = false;
        let mut has_brace_close = false;
        let mut has_comma = false;
        let mut has_glob_syntax = false;
        {
            while match self.peek() {
                Token::Delimit => {
                    let _ = self.expect(TokenTag::Delimit);
                    false
                }
                Token::Eof | Token::Semicolon | Token::Newline => false,
                t => !self.closes_subshell(t.tag()),
            } {
                let next = self.peek_n(1);
                let next_delimits = self.delimits(next);
                let peeked = self.peek();
                let should_break = next_delimits;
                match peeked {
                    Token::Asterisk => {
                        has_glob_syntax = true;
                        let _ = self.expect(TokenTag::Asterisk);
                        atoms.push(ast::SimpleAtom::Asterisk);
                        if next_delimits {
                            let _ = self.r#match(TokenTag::Delimit);
                            break;
                        }
                    }
                    Token::DoubleAsterisk => {
                        has_glob_syntax = true;
                        let _ = self.expect(TokenTag::DoubleAsterisk);
                        atoms.push(ast::SimpleAtom::DoubleAsterisk);
                        if next_delimits {
                            let _ = self.r#match(TokenTag::Delimit);
                            break;
                        }
                    }
                    Token::BraceBegin => {
                        has_brace_open = true;
                        let _ = self.expect(TokenTag::BraceBegin);
                        atoms.push(ast::SimpleAtom::BraceBegin);
                        // TODO in this case we know it can't possibly be the beginning of a brace
                        // expansion so maybe its faster to just change it to text here
                        if next_delimits {
                            let _ = self.r#match(TokenTag::Delimit);
                            if should_break {
                                break;
                            }
                        }
                    }
                    Token::BraceEnd => {
                        has_brace_close = true;
                        let _ = self.expect(TokenTag::BraceEnd);
                        atoms.push(ast::SimpleAtom::BraceEnd);
                        if next_delimits {
                            let _ = self.r#match(TokenTag::Delimit);
                            break;
                        }
                    }
                    Token::Comma => {
                        has_comma = true;
                        let _ = self.expect(TokenTag::Comma);
                        atoms.push(ast::SimpleAtom::Comma);
                        if next_delimits {
                            let _ = self.r#match(TokenTag::Delimit);
                            if should_break {
                                break;
                            }
                        }
                    }
                    Token::CmdSubstBegin => {
                        atoms.push(self.parse_cmd_subst()?);
                        if self.delimits(self.peek()) {
                            let _ = self.r#match(TokenTag::Delimit);
                            break;
                        }
                    }
                    Token::ParamDefaultBegin => {
                        self.parse_param_default(&mut atoms)?;
                        if self.delimits(self.peek()) {
                            let _ = self.r#match(TokenTag::Delimit);
                            break;
                        }
                    }
                    Token::SingleQuotedText(txtrng)
                    | Token::DoubleQuotedText(txtrng)
                    | Token::Text(txtrng) => {
                        let _ = self.advance();
                        let mut txt = self.text(txtrng);
                        if peeked.tag() == TokenTag::Text && !txt.is_empty() && txt[0] == b'~' {
                            txt = &txt[1..];
                            atoms.push(ast::SimpleAtom::Tilde);
                            if !txt.is_empty() {
                                atoms.push(ast::SimpleAtom::Text(txt));
                            }
                        } else if txt.is_empty()
                            && (peeked.tag() == TokenTag::SingleQuotedText
                                || peeked.tag() == TokenTag::DoubleQuotedText)
                        {
                            // Preserve empty quoted strings ("", '') as explicit empty arguments
                            atoms.push(ast::SimpleAtom::QuotedEmpty);
                        } else {
                            atoms.push(ast::SimpleAtom::Text(txt));
                        }
                        if next_delimits {
                            let _ = self.r#match(TokenTag::Delimit);
                            if should_break {
                                break;
                            }
                        }
                    }
                    Token::Var(txtrng) => {
                        let _ = self.expect(TokenTag::Var);
                        let txt = self.text(txtrng);
                        atoms.push(ast::SimpleAtom::Var(txt));
                        if next_delimits {
                            let _ = self.r#match(TokenTag::Delimit);
                            if should_break {
                                break;
                            }
                        }
                    }
                    Token::VarArgv(int) => {
                        let _ = self.expect(TokenTag::VarArgv);
                        atoms.push(ast::SimpleAtom::VarArgv(int));
                        if next_delimits {
                            let _ = self.r#match(TokenTag::Delimit);
                            if should_break {
                                break;
                            }
                        }
                    }
                    Token::OpenParen | Token::CloseParen => {
                        self.add_error(format_args!(
                            "Unexpected token: `{}`",
                            if peeked.tag() == TokenTag::OpenParen {
                                "("
                            } else {
                                ")"
                            }
                        ));
                        return Err(ParseError::Unexpected.into());
                    }
                    Token::Pipe
                    | Token::DoublePipe
                    | Token::Ampersand
                    | Token::DoubleAmpersand
                    | Token::Redirect(_)
                    | Token::Semicolon
                    | Token::Newline
                    | Token::CmdSubstQuoted
                    | Token::CmdSubstEnd
                    | Token::ParamEnd
                    | Token::JSObjRef(_)
                    | Token::Delimit
                    | Token::Eof
                    | Token::DoubleBracketOpen
                    | Token::DoubleBracketClose => return Ok(None),
                }
            }
        }

        Ok(match atoms.len() {
            0 | 1 => atoms.pop().map(ast::Atom::new_simple),
            _ => Some(ast::Atom::Compound(ast::CompoundAtom {
                atoms: atoms.into_bump_slice(),
                brace_expansion_hint: has_brace_open && has_brace_close && has_comma,
                glob_hint: has_glob_syntax,
            })),
        })
    }

    fn parse_cmd_subst(&mut self) -> ParseResult<ast::SimpleAtom<'bump>> {
        let _ = self.expect(TokenTag::CmdSubstBegin);
        let quoted = self.r#match(TokenTag::CmdSubstQuoted);
        let mut subparser = self.make_subparser(SubshellKind::CmdSubst);
        let script = subparser.parse_impl();
        self.continue_from_subparser(&mut subparser);
        Ok(ast::SimpleAtom::CmdSubst(ast::CmdSubst {
            script: script?,
            quoted,
        }))
    }

    /// Pushes the `DefaultOf` of a `${NAME:-word}`, its variable, and the atoms of the word. The atoms stay
    /// in the word that holds the form, so a form in a word adds no nesting to the AST.
    fn parse_param_default(
        &mut self,
        atoms: &mut bun_alloc::ArenaVec<'bump, ast::SimpleAtom<'bump>>,
    ) -> ParseResult<()> {
        let _ = self.expect(TokenTag::ParamDefaultBegin);
        let marker = atoms.len();
        atoms.push(ast::SimpleAtom::DefaultOf { skip: 0 });
        match self.peek() {
            Token::Var(range) => atoms.push(ast::SimpleAtom::Var(self.text(range))),
            Token::VarArgv(int) => atoms.push(ast::SimpleAtom::VarArgv(int)),
            tok => return Err(self.unexpected_in_param(tok)),
        }
        let _ = self.advance();
        let word_start = atoms.len();
        loop {
            let tok = self.peek();
            match tok {
                Token::ParamEnd => {
                    let _ = self.advance();
                    break;
                }
                Token::ParamDefaultBegin => self.parse_param_default(atoms)?,
                Token::CmdSubstBegin => {
                    let cmd_subst = self.parse_cmd_subst()?;
                    atoms.push(cmd_subst);
                }
                Token::Var(range) => {
                    let _ = self.advance();
                    atoms.push(ast::SimpleAtom::Var(self.text(range)));
                }
                Token::VarArgv(int) => {
                    let _ = self.advance();
                    atoms.push(ast::SimpleAtom::VarArgv(int));
                }
                Token::SingleQuotedText(range)
                | Token::DoubleQuotedText(range)
                | Token::Text(range) => {
                    let _ = self.advance();
                    let txt = self.text(range);
                    // A `~` is the home directory only as the whole word or before the first `/` of the word.
                    let is_tilde_prefix = tok.tag() == TokenTag::Text
                        && atoms.len() == word_start
                        && match txt {
                            [b'~'] => self.check(TokenTag::ParamEnd),
                            _ => txt.starts_with(b"~/"),
                        };
                    if is_tilde_prefix {
                        atoms.push(ast::SimpleAtom::Tilde);
                        if txt.len() > 1 {
                            atoms.push(ast::SimpleAtom::Text(&txt[1..]));
                        }
                    } else if txt.is_empty() {
                        atoms.push(ast::SimpleAtom::QuotedEmpty);
                    } else {
                        atoms.push(ast::SimpleAtom::Text(txt));
                    }
                }
                _ => return Err(self.unexpected_in_param(tok)),
            }
        }
        atoms[marker] = ast::SimpleAtom::DefaultOf {
            skip: u32::try_from(atoms.len() - word_start).expect("int cast"),
        };
        Ok(())
    }

    fn unexpected_in_param(&mut self, tok: Token) -> crate::Error {
        self.add_error(format_args!(
            "Unexpected token in a parameter expansion: {}",
            bstr::BStr::new(tok.as_human_readable(self.strpool))
        ));
        ParseError::Unexpected.into()
    }

    fn allocate<T>(&self, val: T) -> &'bump mut T {
        self.alloc.alloc(val)
    }

    fn text(&self, range: TextRange) -> &'bump [u8] {
        &self.strpool[range.start as usize..range.end as usize]
    }

    /// Whether the strpool position holds a byte that came from an
    /// interpolated JS value (a `\x08__bunstr_N` ref spliced in by the lexer).
    fn is_interpolated_position(&self, pos: u32) -> bool {
        self.js_string_ranges
            .iter()
            .any(|r| pos >= r.start && pos < r.end)
    }

    fn if_clause_tok_at(&self, range: TextRange) -> Option<IfClauseTok> {
        if self.is_interpolated_position(range.start) {
            return None;
        }
        IfClauseTok::from_text(self.text(range))
    }

    fn advance(&mut self) -> Token {
        if !self.is_at_end() {
            self.current += 1;
        }
        self.prev()
    }

    fn is_at_end(&self) -> bool {
        self.peek().tag() == TokenTag::Eof || self.closes_subshell(self.peek().tag())
    }

    fn closes_subshell(&self, tag: TokenTag) -> bool {
        self.inside_subshell
            .is_some_and(|kind| kind.closing_tok() == tag)
    }

    fn expect(&mut self, toktag: TokenTag) -> Token {
        debug_assert!(toktag == self.peek().tag());
        if self.check(toktag) {
            return self.advance();
        }
        panic!("Unexpected token");
    }

    fn expect_any(&mut self, toktags: &[TokenTag]) -> Token {
        let peeked = self.peek();
        for &toktag in toktags {
            if toktag == peeked.tag() {
                return self.advance();
            }
        }
        panic!("Unexpected token");
    }

    fn delimits(&self, tok: Token) -> bool {
        let tag = tok.tag();
        tag == TokenTag::Delimit
            || tag == TokenTag::Semicolon
            || tag == TokenTag::Eof
            || tag == TokenTag::Newline
            || self.closes_subshell(tag)
    }

    fn expect_delimit(&mut self) -> Token {
        debug_assert!(self.delimits(self.peek()));
        if self.check(TokenTag::Delimit)
            || self.check(TokenTag::Semicolon)
            || self.check(TokenTag::Newline)
            || self.check(TokenTag::Eof)
            || self
                .inside_subshell
                .is_some_and(|kind| self.check(kind.closing_tok()))
        {
            return self.advance();
        }
        panic!("Expected a delimiter token");
    }

    fn match_if_clausetok(&mut self, toktag: IfClauseTok) -> bool {
        if let Token::Text(range) = self.peek() {
            if self.delimits(self.peek_n(1)) && self.if_clause_tok_at(range) == Some(toktag) {
                let _ = self.advance();
                let _ = self.expect_delimit();
                return true;
            }
        }
        false
    }

    /// Consumes token if it matches
    fn r#match(&mut self, toktag: TokenTag) -> bool {
        if self.peek().tag() == toktag {
            let _ = self.advance();
            return true;
        }
        false
    }

    fn match_any(&mut self, toktags: &[TokenTag]) -> bool {
        let peeked = self.peek().tag();
        for &tag in toktags {
            if peeked == tag {
                let _ = self.advance();
                return true;
            }
        }
        false
    }

    fn peek_any_ifclausetok(&self, toktags: &[IfClauseTok]) -> bool {
        let peektok = self.peek();
        let Token::Text(range) = peektok else {
            return false;
        };
        // A keyword like `fi` only terminates the if body when it is followed
        // by a delimiter. `fi$x`, `else$x`, etc. are ordinary command text and
        // must keep the body loop running so they go through the normal
        // command/atom path instead of the panicking `expect_if_clause_text_token`.
        if !self.delimits(self.peek_n(1)) {
            return false;
        }
        let Some(tok) = self.if_clause_tok_at(range) else {
            return false;
        };
        toktags.contains(&tok)
    }

    fn peek_any_comptime_ifclausetok(&self, toktags: &[IfClauseTok]) -> bool {
        self.peek_any_ifclausetok(toktags)
    }

    fn peek_any_comptime(&self, toktags: &[TokenTag]) -> bool {
        let peeked = self.peek().tag();
        for &tag in toktags {
            if peeked == tag {
                return true;
            }
        }
        false
    }

    fn peek_any(&self, toktags: &[TokenTag]) -> bool {
        self.peek_any_comptime(toktags)
    }

    fn check_any_comptime(&self, toktags: &[TokenTag]) -> bool {
        self.peek_any_comptime(toktags)
    }

    fn check_any(&self, toktags: &[TokenTag]) -> bool {
        self.peek_any(toktags)
    }

    fn check(&self, toktag: TokenTag) -> bool {
        self.peek().tag() == toktag
    }

    fn peek(&self) -> Token {
        self.tokens[self.current as usize]
    }

    fn peek_n(&self, n: u32) -> Token {
        if (self.current + n) as usize >= self.tokens.len() {
            return self.tokens[self.tokens.len() - 1];
        }
        self.tokens[(self.current + n) as usize]
    }

    fn prev(&self) -> Token {
        self.tokens[self.current as usize - 1]
    }

    pub fn combine_errors(&self) -> &'bump [u8] {
        join_error_msgs(self.alloc, self.errors[..].iter().map(|e| e.msg))
    }

    fn add_error(&mut self, args: fmt::Arguments<'_>) {
        // bumpalo::collections::Vec<u8> doesn't impl io::Write.
        // Format into a stack String, then bump-copy. TODO: collapse to
        // a bumpalo `String` writer once available.
        let s = bun_alloc::ArenaString::from_str_in(&std::fmt::format(args), self.alloc);
        let msg = s.into_bump_str().as_bytes();
        self.errors.push(ParserError { msg });
    }

    fn add_error_expected_pipeline_item(&mut self, kind: ast::ExprTag) {
        self.add_error(format_args!(
            "Expected a command, assignment, or subshell but got: {}",
            <&'static str>::from(kind)
        ))
    }
}

/// Join error messages with a newline so each one renders on its own line in
/// `ShellError.message` and in the CLI error output.
fn join_error_msgs<'bump>(
    bump: &'bump Bump,
    msgs: impl ExactSizeIterator<Item = &'bump [u8]> + Clone,
) -> &'bump [u8] {
    let size = msgs.clone().map(|m| m.len()).sum::<usize>() + msgs.len().saturating_sub(1);
    let buf = bump.alloc_slice_fill_copy(size, 0u8);
    let mut i = 0usize;
    for (n, msg) in msgs.enumerate() {
        if n > 0 {
            buf[i] = b'\n';
            i += 1;
        }
        buf[i..i + msg.len()].copy_from_slice(msg);
        i += msg.len();
    }
    buf
}

#[derive(Default)]
struct ParsedRedirect<'bump> {
    flags: ast::RedirectFlags,
    redirect: Option<ast::Redirect<'bump>>,
}

/// We make it so that `if`/`else`/`elif`/`then`/`fi` need to be single,
/// simple .Text tokens (so the whitespace logic remains the same).
/// This is used to convert them
#[derive(Clone, Copy, PartialEq, Eq, strum::IntoStaticStr)]
#[strum(serialize_all = "snake_case")]
pub enum IfClauseTok {
    #[strum(serialize = "if")]
    If,
    #[strum(serialize = "else")]
    Else,
    #[strum(serialize = "elif")]
    Elif,
    #[strum(serialize = "then")]
    Then,
    #[strum(serialize = "fi")]
    Fi,
}

impl IfClauseTok {
    /// Classify the *current peeked* token as an if-clause keyword.
    ///
    /// `tok` must be `p.peek()`: like `match_if_clausetok` and
    /// `is_if_clause_text_token`, this only treats the text as a keyword when
    /// the *next* token delimits it, so `fi$x` / `else$x` / `elif$x` are not
    /// misclassified and routed into the panicking
    /// `expect_if_clause_text_token`.
    pub(crate) fn from_tok(p: &Parser<'_>, tok: Token) -> Option<IfClauseTok> {
        match tok {
            Token::Text(range) if p.delimits(p.peek_n(1)) => p.if_clause_tok_at(range),
            _ => None,
        }
    }

    pub fn from_text(txt: &[u8]) -> Option<IfClauseTok> {
        if txt == b"if" {
            return Some(IfClauseTok::If);
        }
        if txt == b"else" {
            return Some(IfClauseTok::Else);
        }
        if txt == b"elif" {
            return Some(IfClauseTok::Elif);
        }
        if txt == b"then" {
            return Some(IfClauseTok::Then);
        }
        if txt == b"fi" {
            return Some(IfClauseTok::Fi);
        }
        None
    }
}

// ───────────────────────────── Token ─────────────────────────────

#[derive(Clone, Copy, PartialEq, Eq, strum::IntoStaticStr)]
pub enum TokenTag {
    Pipe,
    DoublePipe,
    Ampersand,
    DoubleAmpersand,
    Redirect,
    Asterisk,
    DoubleAsterisk,
    Semicolon,
    Newline,
    BraceBegin,
    Comma,
    BraceEnd,
    CmdSubstBegin,
    CmdSubstQuoted,
    CmdSubstEnd,
    OpenParen,
    CloseParen,
    Var,
    VarArgv,
    ParamDefaultBegin,
    ParamEnd,
    Text,
    SingleQuotedText,
    DoubleQuotedText,
    JSObjRef,
    DoubleBracketOpen,
    DoubleBracketClose,
    Delimit,
    Eof,
}

#[derive(Clone, Copy, bun_core::EnumTag)]
#[enum_tag(existing = TokenTag)]
pub enum Token {
    /// |
    Pipe,
    /// ||
    DoublePipe,
    /// &
    Ampersand,
    /// &&
    DoubleAmpersand,

    Redirect(ast::RedirectFlags),

    /// `*`
    Asterisk,
    DoubleAsterisk,

    /// ;
    Semicolon,
    /// \n (unescaped newline)
    Newline,

    BraceBegin,
    Comma,
    BraceEnd,
    CmdSubstBegin,
    /// When cmd subst is wrapped in quotes, then it should be interpreted as literal string, not
    /// word split-ed arguments to a cmd. We lose quotation context in the AST, so we don't know
    /// how to disambiguate that. So this is a quick hack to give the AST that context.
    ///
    /// This matches this shell behaviour:
    /// echo test$(echo "1    2") -> test1 2\n
    /// echo "test$(echo "1    2")" -> test1    2\n
    CmdSubstQuoted,
    CmdSubstEnd,
    OpenParen,
    CloseParen,

    Var(TextRange),
    VarArgv(u8),
    /// The `${` of a `${NAME:-word}`. The `Var` or `VarArgv` follows, then the tokens of the word, then `ParamEnd`.
    ParamDefaultBegin,
    ParamEnd,
    Text(TextRange),
    /// Quotation information is lost from the lexer -> parser stage and it is
    /// helpful to disambiguate from regular text and quoted text
    SingleQuotedText(TextRange),
    DoubleQuotedText(TextRange),
    JSObjRef(u32),

    DoubleBracketOpen,
    DoubleBracketClose,

    Delimit,
    Eof,
}

const _: () = assert!(size_of::<Token>() == 12);
const _: () = assert!(size_of::<ast::SimpleAtom<'_>>() == 24);

#[derive(Clone, Copy)]
pub struct TextRange {
    pub start: u32,
    pub end: u32,
}

impl TextRange {
    pub(crate) fn len(self) -> u32 {
        debug_assert!(self.start <= self.end);
        self.end - self.start
    }

    pub(crate) fn slice(self, buf: &[u8]) -> &[u8] {
        &buf[self.start as usize..self.end as usize]
    }
}

impl Token {
    pub(crate) fn as_human_readable(self, strpool: &[u8]) -> &[u8] {
        // Building these on the stack would need
        // a thread_local or a Cow return type. Use a static lookup instead.
        const VARARGV_STRINGS: [&[u8]; 10] = [
            b"$0", b"$1", b"$2", b"$3", b"$4", b"$5", b"$6", b"$7", b"$8", b"$9",
        ];
        match self {
            Token::Pipe => b"`|`",
            Token::DoublePipe => b"`||`",
            Token::Ampersand => b"`&`",
            Token::DoubleAmpersand => b"`&&`",
            Token::Redirect(_) => b"`>`",
            Token::Asterisk => b"`*`",
            Token::DoubleAsterisk => b"`**`",
            Token::Semicolon => b"`;`",
            Token::Newline => b"`\\n`",
            Token::BraceBegin => b"`{`",
            Token::Comma => b"`,`",
            Token::BraceEnd => b"`}`",
            Token::CmdSubstBegin => b"`$(`",
            Token::CmdSubstQuoted => b"`\"$(`",
            Token::CmdSubstEnd => b"`)`",
            Token::OpenParen => b"`(`",
            Token::CloseParen => b"`)`",
            Token::Var(r) => &strpool[r.start as usize..r.end as usize],
            Token::VarArgv(n) => VARARGV_STRINGS[n as usize],
            Token::ParamDefaultBegin => b"`${`",
            Token::ParamEnd => b"`}`",
            Token::Text(r) => &strpool[r.start as usize..r.end as usize],
            Token::SingleQuotedText(r) => &strpool[r.start as usize..r.end as usize],
            Token::DoubleQuotedText(r) => &strpool[r.start as usize..r.end as usize],
            Token::JSObjRef(_) => b"a JavaScript object",
            Token::DoubleBracketOpen => b"[[",
            Token::DoubleBracketClose => b"]]",
            Token::Delimit => b"whitespace",
            Token::Eof => b"the end of the script",
        }
    }
}

// ───────────────────────────── Lexer ─────────────────────────────

pub type LexerAscii<'bump, 'src> = Lexer<'bump, 'src, { StringEncoding::Ascii }>;
pub type LexerUnicode<'bump, 'src> = Lexer<'bump, 'src, { StringEncoding::Wtf8 }>;

#[derive(Clone, Copy)]
pub struct LexResult<'bump> {
    pub errors: &'bump [LexError],
    pub tokens: &'bump [Token],
    pub strpool: &'bump [u8],
    pub(crate) js_string_ranges: &'bump [TextRange],
}

impl<'bump> LexResult<'bump> {
    pub fn combine_errors(&self, bump: &'bump Bump) -> &'bump [u8] {
        let strpool = self.strpool;
        join_error_msgs(bump, self.errors.iter().map(move |e| e.msg.slice(strpool)))
    }
}

#[derive(Clone, Copy)]
pub struct LexError {
    /// Allocated with lexer arena
    pub(crate) msg: TextRange,
}

/// A special char used to denote the beginning of a special token
/// used for substituting JS variables into the script string.
///
/// \b (decimal value of 8) is deliberately chosen so that it is not
/// easy for the user to accidentally use this char in their script.
const SPECIAL_JS_CHAR: u8 = 8;
const MAX_SUBSHELL_DEPTH: u32 = 128;
pub const LEX_JS_OBJREF_PREFIX: &[u8] = b"\x08__bun_";
pub const LEX_JS_STRING_PREFIX: &[u8] = b"\x08__bunstr_";
pub const LEX_JS_REF_TERMINATOR: u8 = SPECIAL_JS_CHAR;

#[derive(Clone, Copy, PartialEq, Eq, core::marker::ConstParamTy)]
pub enum StringEncoding {
    Ascii,
    Wtf8,
}

#[derive(thiserror::Error, Debug, strum::IntoStaticStr)]
pub enum LexerError {
    #[error("Subshell nesting depth exceeded")]
    SubshellDepthExceeded,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum SubShellKind {
    /// (echo hi; echo hello)
    Normal,
    /// `echo hi; echo hello`
    Backtick,
    /// $(echo hi; echo hello)
    Dollar,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum RedirectDirection {
    Out,
    In,
}

/// Whether `Lexer::break_word` follows the text it flushes with a `Token::Delimit`.
#[derive(Clone, Copy, PartialEq, Eq)]
enum AddDelimiter {
    /// More of the same word follows (`$VAR`, `*`, `{`, a quote).
    No,
    /// Only after text that was pending; nothing is pushed otherwise.
    AfterText,
    /// Whitespace or an operator: delimits the word even when its last part was already pushed.
    AfterWord,
}

/// Where the lexer is relative to the word of a `${NAME:-word}`.
#[derive(Clone, Copy, PartialEq, Eq)]
enum ParamWords {
    /// In no word. A form that starts here and has no `}` is lexed again as text.
    Outside,
    /// In a word, or in a `$(...)` in one. The form that is not in a word handles a missing `}`.
    Inside,
    /// A form had no `}`. Every later `${NAME:-` is text, so the lexer reads the source at most twice.
    Unterminated,
}

#[derive(Clone, Copy)]
struct BacktrackSnapshot<'src, const ENCODING: StringEncoding> {
    chars: ShellCharIter<'src, ENCODING>,
    j: u32,
    word_start: u32,
    delimit_quote: bool,
}

pub struct Lexer<'bump, 'src, const ENCODING: StringEncoding> {
    pub(crate) chars: ShellCharIter<'src, ENCODING>,

    /// Tell us the beginning of a "word", indexes into the string pool (`buf`)
    /// Anytime a word is added, this needs to be updated
    pub(crate) word_start: u32,

    /// Keeps track of the end of a "word", indexes into the string pool (`buf`),
    /// anytime characters are added to the string pool this needs to be updated
    pub(crate) j: u32,

    pub(crate) strpool: bun_alloc::ArenaVec<'bump, u8>,
    pub(crate) tokens: bun_alloc::ArenaVec<'bump, Token>,
    pub(crate) delimit_quote: bool,
    pub(crate) in_subshell: Option<SubShellKind>,
    pub(crate) subshell_depth: u32,
    param_words: ParamWords,
    pub(crate) errors: bun_alloc::ArenaVec<'bump, LexError>,

    /// Strpool ranges that hold bytes spliced in from interpolated JS values
    /// (`\x08__bunstr_N` refs). Interpolated bytes are data, not shell
    /// syntax, so the parser must not reinterpret them (e.g. an `=` inside
    /// one must not create an env assignment).
    pub(crate) js_string_ranges: bun_alloc::ArenaVec<'bump, TextRange>,

    /// Contains a list of strings we need to escape
    /// Not owned by this struct
    pub(crate) string_refs: &'src [BunString],

    /// Number of JS object references expected (for bounds validation)
    pub(crate) jsobjs_len: u32,
}

impl<'bump, 'src, const ENCODING: StringEncoding> Lexer<'bump, 'src, ENCODING> {
    pub fn new(
        bump: &'bump Bump,
        src: &'src [u8],
        strings_to_escape: &'src [BunString],
        jsobjs_len: u32,
    ) -> Self {
        Self {
            chars: ShellCharIter::<ENCODING>::init(src),
            tokens: bun_alloc::ArenaVec::new_in(bump),
            strpool: bun_alloc::ArenaVec::new_in(bump),
            errors: bun_alloc::ArenaVec::new_in(bump),
            js_string_ranges: bun_alloc::ArenaVec::new_in(bump),
            word_start: 0,
            j: 0,
            delimit_quote: false,
            in_subshell: None,
            subshell_depth: 0,
            param_words: ParamWords::Outside,
            string_refs: strings_to_escape,
            jsobjs_len,
        }
    }

    pub fn get_result(self) -> LexResult<'bump> {
        LexResult {
            tokens: self.tokens.into_bump_slice(),
            strpool: self.strpool.into_bump_slice(),
            errors: self.errors.into_bump_slice(),
            js_string_ranges: self.js_string_ranges.into_bump_slice(),
        }
    }

    pub(crate) fn add_error(&mut self, msg: &[u8]) {
        let start = self.strpool.len();
        self.strpool.extend_from_slice(msg);
        let end = self.strpool.len();
        self.errors.push(LexError {
            msg: TextRange {
                start: u32::try_from(start).expect("int cast"),
                end: u32::try_from(end).expect("int cast"),
            },
        });
    }

    fn make_sublexer(&mut self, kind: SubShellKind) -> Self {
        log!("[lex] make sublexer");
        // reshaped for borrowck — move the lists out via mem::take and restore in
        // continue_from_sublexer.
        let bump = self.strpool.bump();
        let mut sublexer = Self {
            chars: self.chars,
            strpool: core::mem::replace(&mut self.strpool, bun_alloc::ArenaVec::new_in(bump)),
            tokens: core::mem::replace(&mut self.tokens, bun_alloc::ArenaVec::new_in(bump)),
            errors: core::mem::replace(&mut self.errors, bun_alloc::ArenaVec::new_in(bump)),
            js_string_ranges: core::mem::replace(
                &mut self.js_string_ranges,
                bun_alloc::ArenaVec::new_in(bump),
            ),
            in_subshell: Some(kind),
            subshell_depth: self.subshell_depth + 1,
            param_words: self.param_words,
            word_start: self.word_start,
            j: self.j,
            delimit_quote: false,
            string_refs: self.string_refs,
            jsobjs_len: self.jsobjs_len,
        };
        sublexer.chars.state = CharState::Normal;
        sublexer
    }

    fn continue_from_sublexer(&mut self, sublexer: &mut Self) {
        log!("[lex] drop sublexer");
        let bump = sublexer.strpool.bump();
        self.strpool = core::mem::replace(&mut sublexer.strpool, bun_alloc::ArenaVec::new_in(bump));
        self.tokens = core::mem::replace(&mut sublexer.tokens, bun_alloc::ArenaVec::new_in(bump));
        self.errors = core::mem::replace(&mut sublexer.errors, bun_alloc::ArenaVec::new_in(bump));
        self.js_string_ranges = core::mem::replace(
            &mut sublexer.js_string_ranges,
            bun_alloc::ArenaVec::new_in(bump),
        );

        self.chars = sublexer.chars;
        self.word_start = sublexer.word_start;
        self.j = sublexer.j;
        self.delimit_quote = sublexer.delimit_quote;
        self.param_words = sublexer.param_words;
    }

    fn make_snapshot(&self) -> BacktrackSnapshot<'src, ENCODING> {
        // explicit `'src` so the snapshot borrows the source, not
        // `&self` — otherwise holding a snapshot would freeze the lexer.
        BacktrackSnapshot {
            chars: self.chars,
            j: self.j,
            word_start: self.word_start,
            delimit_quote: self.delimit_quote,
        }
    }

    fn backtrack(&mut self, snap: &BacktrackSnapshot<'src, ENCODING>) {
        self.chars = snap.chars;
        self.j = snap.j;
        self.word_start = snap.word_start;
        self.delimit_quote = snap.delimit_quote;
    }

    fn last_tok_tag(&self) -> Option<TokenTag> {
        if self.tokens.is_empty() {
            return None;
        }
        Some(self.tokens[self.tokens.len() - 1].tag())
    }

    pub fn lex(&mut self) -> Result<(), LexerError> {
        self.lex_tokens()?;
        self.report_unclosed_quote();
        Ok(())
    }

    fn report_unclosed_quote(&mut self) {
        let msg: &[u8] = match self.chars.state {
            CharState::Normal => return,
            CharState::Single => b"Unclosed single quote",
            CharState::Double => b"Unclosed double quote",
        };
        // A lexer error makes this state unreliable: `echo "$(cmd |& tr -d '"')"` ends in Single.
        if self.errors.is_empty() {
            self.add_error(msg);
        }
    }

    fn lex_tokens(&mut self) -> Result<(), LexerError> {
        loop {
            // Fast path: bulk-consume runs of non-special bytes in Normal state.
            // The guard-arm chain below does not compile to a jump table in
            // debug, so a 1 MiB literal word (see
            // shell-leak-args.test.ts) walks ~20 guard comparisons per byte and
            // overruns the test timeout. This block mirrors what the slow path
            // would do for any byte NOT in SPECIAL_CHARS_TABLE: append to
            // strpool and advance, with no state change.
            if ENCODING == StringEncoding::Ascii && self.chars.state == CharState::Normal {
                let scan: Option<(&'src [u8], usize, usize)> = match &self.chars.src {
                    Src::Ascii(a) => {
                        let bytes = a.bytes;
                        let start = a.i;
                        let mut i = start;
                        while i < bytes.len() && !SPECIAL_CHARS_TABLE.is_set(bytes[i] as usize) {
                            i += 1;
                        }
                        if i > start {
                            Some((bytes, start, i))
                        } else {
                            None
                        }
                    }
                    Src::Unicode(_) => None,
                };
                if let Some((bytes, start, i)) = scan {
                    let run = &bytes[start..i];
                    self.strpool.extend_from_slice(run);
                    self.j += (i - start) as u32;
                    if let Src::Ascii(a) = &mut self.chars.src {
                        a.i = i;
                    }
                    // Keep prev/current consistent with what per-char eat()
                    // would have left behind (read by `#` whitespace check
                    // and is_immediately_escaped_quote).
                    let last = InputChar {
                        char: u32::from(run[run.len() - 1] & 0x7F),
                        escaped: false,
                    };
                    if run.len() >= 2 {
                        self.chars.prev = Some(InputChar {
                            char: u32::from(run[run.len() - 2] & 0x7F),
                            escaped: false,
                        });
                    } else {
                        self.chars.prev = self.chars.current;
                    }
                    self.chars.current = Some(last);
                    continue;
                }
            }

            let input = match self.eat() {
                Some(i) => i,
                None => {
                    self.break_word(AddDelimiter::AfterText);
                    break;
                }
            };
            let char = input.char;
            let escaped = input.escaped;

            // Special token to denote substituted JS variables
            // we use 8 or \b which is a non printable char
            if char == u32::from(SPECIAL_JS_CHAR) {
                if self.looks_like_js_string_ref() {
                    if let Some(bunstr) = self.eat_js_string_ref() {
                        self.break_word(AddDelimiter::No);
                        self.handle_js_string_ref(bunstr);
                        continue;
                    }
                } else if self.looks_like_js_obj_ref() {
                    if let Some(tok) = self.eat_js_obj_ref() {
                        if self.chars.state == CharState::Double {
                            self.add_error(b"JS object reference not allowed in double quotes");
                            return Ok(());
                        }
                        self.break_word(AddDelimiter::No);
                        self.tokens.push(tok);
                        continue;
                    }
                }
            }
            // Handle non-escaped chars:
            // 1. special syntax (operators, etc.)
            // 2. lexing state switchers (quotes)
            // 3. word breakers (spaces, etc.)
            else if !escaped {
                let mut fell_through = false;
                'escaped: {
                    match char {
                        // possibly double bracket open
                        c if c == u32::from(b'[') => {
                            const _: () = assert!(SPECIAL_CHARS_TABLE.is_set(b'[' as usize));
                            if self.chars.state == CharState::Single
                                || self.chars.state == CharState::Double
                            {
                                break 'escaped;
                            }
                            if let Some(p) = self.peek() {
                                if p.escaped || p.char != u32::from(b'[') {
                                    break 'escaped;
                                }
                                let state = self.make_snapshot();
                                let _ = self.eat();
                                'do_backtrack: {
                                    let p2 = match self.peek() {
                                        Some(p2) => p2,
                                        None => {
                                            self.break_word(AddDelimiter::AfterText);
                                            self.tokens.push(Token::DoubleBracketClose);
                                            fell_through = true;
                                            break 'escaped;
                                        }
                                    };
                                    if p2.escaped {
                                        break 'do_backtrack;
                                    }
                                    match p2.char {
                                        c2 if c2 == u32::from(b' ')
                                            || c2 == u32::from(b'\r')
                                            || c2 == u32::from(b'\n')
                                            || c2 == u32::from(b'\t') =>
                                        {
                                            self.break_word(AddDelimiter::AfterText);
                                            self.tokens.push(Token::DoubleBracketOpen);
                                        }
                                        _ => break 'do_backtrack,
                                    }
                                    fell_through = true;
                                    break 'escaped;
                                }
                                self.backtrack(&state);
                            }
                            break 'escaped;
                        }
                        c if c == u32::from(b']') => {
                            const _: () = assert!(SPECIAL_CHARS_TABLE.is_set(b']' as usize));
                            if self.chars.state == CharState::Single
                                || self.chars.state == CharState::Double
                            {
                                break 'escaped;
                            }
                            if let Some(p) = self.peek() {
                                if p.escaped || p.char != u32::from(b']') {
                                    break 'escaped;
                                }
                                let state = self.make_snapshot();
                                let _ = self.eat();
                                'do_backtrack: {
                                    let p2 = match self.peek() {
                                        Some(p2) => p2,
                                        None => {
                                            self.break_word(AddDelimiter::AfterText);
                                            self.tokens.push(Token::DoubleBracketClose);
                                            fell_through = true;
                                            break 'escaped;
                                        }
                                    };
                                    if p2.escaped {
                                        break 'do_backtrack;
                                    }
                                    match p2.char {
                                        c2 if matches!(
                                            u8::try_from(c2),
                                            Ok(b' '
                                                | b'\r'
                                                | b'\n'
                                                | b'\t'
                                                | b';'
                                                | b'&'
                                                | b'|'
                                                | b'>')
                                        ) =>
                                        {
                                            self.break_word(AddDelimiter::AfterText);
                                            self.tokens.push(Token::DoubleBracketClose);
                                        }
                                        _ => break 'do_backtrack,
                                    }
                                    fell_through = true;
                                    break 'escaped;
                                }
                                self.backtrack(&state);
                            }
                            break 'escaped;
                        }
                        c if c == u32::from(b'#') => {
                            const _: () = assert!(SPECIAL_CHARS_TABLE.is_set(b'#' as usize));
                            if self.chars.state == CharState::Single
                                || self.chars.state == CharState::Double
                            {
                                break 'escaped;
                            }
                            let whitespace_preceding = if let Some(prev) = self.chars.prev {
                                ShellCharIter::<ENCODING>::is_whitespace(prev)
                            } else {
                                true
                            };
                            if !whitespace_preceding {
                                break 'escaped;
                            }
                            self.break_word(AddDelimiter::AfterText);
                            self.eat_comment();
                            fell_through = true;
                        }
                        c if c == u32::from(b';') => {
                            const _: () = assert!(SPECIAL_CHARS_TABLE.is_set(b';' as usize));
                            if self.chars.state == CharState::Single
                                || self.chars.state == CharState::Double
                            {
                                break 'escaped;
                            }
                            self.break_word(AddDelimiter::AfterText);
                            self.tokens.push(Token::Semicolon);
                            fell_through = true;
                        }
                        c if c == u32::from(b'\n') => {
                            const _: () = assert!(SPECIAL_CHARS_TABLE.is_set(b'\n' as usize));
                            if self.chars.state == CharState::Single
                                || self.chars.state == CharState::Double
                            {
                                break 'escaped;
                            }
                            self.break_word(AddDelimiter::AfterWord);
                            self.tokens.push(Token::Newline);
                            fell_through = true;
                        }
                        // glob asterisks
                        c if c == u32::from(b'*') => {
                            const _: () = assert!(SPECIAL_CHARS_TABLE.is_set(b'*' as usize));
                            if self.chars.state == CharState::Single
                                || self.chars.state == CharState::Double
                            {
                                break 'escaped;
                            }
                            if let Some(next) = self.peek() {
                                if !next.escaped && next.char == u32::from(b'*') {
                                    let _ = self.eat();
                                    self.break_word(AddDelimiter::No);
                                    self.tokens.push(Token::DoubleAsterisk);
                                    fell_through = true;
                                    break 'escaped;
                                }
                            }
                            self.break_word(AddDelimiter::No);
                            self.tokens.push(Token::Asterisk);
                            fell_through = true;
                        }
                        // brace expansion syntax
                        c if c == u32::from(b'{') => {
                            const _: () = assert!(SPECIAL_CHARS_TABLE.is_set(b'{' as usize));
                            if self.chars.state == CharState::Single
                                || self.chars.state == CharState::Double
                            {
                                break 'escaped;
                            }
                            self.break_word(AddDelimiter::No);
                            self.tokens.push(Token::BraceBegin);
                            fell_through = true;
                        }
                        c if c == u32::from(b',') => {
                            const _: () = assert!(SPECIAL_CHARS_TABLE.is_set(b',' as usize));
                            if self.chars.state == CharState::Single
                                || self.chars.state == CharState::Double
                            {
                                break 'escaped;
                            }
                            self.break_word(AddDelimiter::No);
                            self.tokens.push(Token::Comma);
                            fell_through = true;
                        }
                        c if c == u32::from(b'}') => {
                            const _: () = assert!(SPECIAL_CHARS_TABLE.is_set(b'}' as usize));
                            if self.chars.state == CharState::Single
                                || self.chars.state == CharState::Double
                            {
                                break 'escaped;
                            }
                            self.break_word(AddDelimiter::No);
                            self.tokens.push(Token::BraceEnd);
                            fell_through = true;
                        }
                        // Command substitution
                        c if c == u32::from(b'`') => {
                            const _: () = assert!(SPECIAL_CHARS_TABLE.is_set(b'`' as usize));
                            if self.chars.state == CharState::Single {
                                break 'escaped;
                            }
                            if self.in_subshell == Some(SubShellKind::Backtick) {
                                self.break_word(AddDelimiter::AfterWord);
                                if let Some(toktag) = self.last_tok_tag() {
                                    if toktag != TokenTag::Delimit {
                                        self.tokens.push(Token::Delimit);
                                    }
                                }
                                self.tokens.push(Token::CmdSubstEnd);
                                return Ok(());
                            } else {
                                self.eat_subshell(SubShellKind::Backtick)?;
                            }
                            fell_through = true;
                        }
                        // Command substitution/vars
                        c if c == u32::from(b'$') => {
                            const _: () = assert!(SPECIAL_CHARS_TABLE.is_set(b'$' as usize));
                            if self.chars.state == CharState::Single {
                                break 'escaped;
                            }

                            let peeked = self.peek().unwrap_or(InputChar {
                                char: 0,
                                escaped: false,
                            });
                            if !peeked.escaped && peeked.char == u32::from(b'(') {
                                self.break_word(AddDelimiter::No);
                                self.eat_subshell(SubShellKind::Dollar)?;
                                fell_through = true;
                                break 'escaped;
                            }

                            // Handle variable
                            self.break_word(AddDelimiter::No);
                            let var_tok = self.eat_var();

                            match var_tok.len() {
                                0 if self.at_braced_param() && self.eat_braced_param()? => {}
                                0 => {
                                    self.append_char_to_str_pool(u32::from(b'$'));
                                    self.break_word(AddDelimiter::No);
                                }
                                1 => 'blk: {
                                    let c = self.strpool[var_tok.start as usize];
                                    if c >= b'0' && c <= b'9' {
                                        self.tokens.push(Token::VarArgv(c - b'0'));
                                        break 'blk;
                                    }
                                    self.tokens.push(Token::Var(var_tok));
                                }
                                _ => {
                                    self.tokens.push(Token::Var(var_tok));
                                }
                            }
                            self.word_start = self.j;
                            fell_through = true;
                        }
                        c if c == u32::from(b'(') => {
                            const _: () = assert!(SPECIAL_CHARS_TABLE.is_set(b'(' as usize));
                            if self.chars.state == CharState::Single
                                || self.chars.state == CharState::Double
                            {
                                break 'escaped;
                            }
                            self.break_word(AddDelimiter::AfterText);
                            self.eat_subshell(SubShellKind::Normal)?;
                            fell_through = true;
                        }
                        c if c == u32::from(b')') => {
                            const _: () = assert!(SPECIAL_CHARS_TABLE.is_set(b')' as usize));
                            if self.chars.state == CharState::Single
                                || self.chars.state == CharState::Double
                            {
                                break 'escaped;
                            }
                            if self.in_subshell != Some(SubShellKind::Dollar)
                                && self.in_subshell != Some(SubShellKind::Normal)
                            {
                                self.add_error(b"Unexpected ')'");
                                fell_through = true;
                                break 'escaped;
                            }

                            self.break_word(AddDelimiter::AfterText);
                            // Command substitution can be put in a word so need to add delimiter
                            if self.in_subshell == Some(SubShellKind::Dollar) {
                                if let Some(toktag) = self.last_tok_tag() {
                                    match toktag {
                                        TokenTag::Delimit
                                        | TokenTag::Semicolon
                                        | TokenTag::Eof
                                        | TokenTag::Newline => {}
                                        _ => {
                                            self.tokens.push(Token::Delimit);
                                        }
                                    }
                                }
                            }

                            if self.in_subshell == Some(SubShellKind::Dollar) {
                                self.tokens.push(Token::CmdSubstEnd);
                            } else if self.in_subshell == Some(SubShellKind::Normal) {
                                self.tokens.push(Token::CloseParen);
                            }
                            return Ok(());
                        }
                        c if (u32::from(b'0')..=u32::from(b'9')).contains(&c) => {
                            if self.chars.state != CharState::Normal {
                                break 'escaped;
                            }
                            let snapshot = self.make_snapshot();
                            if let Some(redirect) = self.eat_redirect(input) {
                                self.break_word(AddDelimiter::AfterText);
                                self.tokens.push(Token::Redirect(redirect));
                                fell_through = true;
                                break 'escaped;
                            }
                            self.backtrack(&snapshot);
                            break 'escaped;
                        }
                        // Operators
                        c if c == u32::from(b'|') => {
                            const _: () = assert!(SPECIAL_CHARS_TABLE.is_set(b'|' as usize));
                            if self.chars.state == CharState::Single
                                || self.chars.state == CharState::Double
                            {
                                break 'escaped;
                            }
                            self.break_word(AddDelimiter::AfterWord);

                            let next = match self.peek() {
                                Some(n) => n,
                                None => {
                                    self.add_error(b"Unexpected EOF");
                                    return Ok(());
                                }
                            };
                            if !next.escaped && next.char == u32::from(b'&') {
                                self.add_error(b"Piping stdout and stderr (`|&`) is not supported yet. Please file an issue on GitHub.");
                                return Ok(());
                            }
                            if next.escaped || next.char != u32::from(b'|') {
                                self.tokens.push(Token::Pipe);
                            } else {
                                let _ = self.eat();
                                self.tokens.push(Token::DoublePipe);
                            }
                            fell_through = true;
                        }
                        c if c == u32::from(b'>') => {
                            const _: () = assert!(SPECIAL_CHARS_TABLE.is_set(b'>' as usize));
                            if self.chars.state == CharState::Single
                                || self.chars.state == CharState::Double
                            {
                                break 'escaped;
                            }
                            self.break_word(AddDelimiter::AfterWord);
                            let redirect = self.eat_simple_redirect(RedirectDirection::Out);
                            self.tokens.push(Token::Redirect(redirect));
                            fell_through = true;
                        }
                        c if c == u32::from(b'<') => {
                            const _: () = assert!(SPECIAL_CHARS_TABLE.is_set(b'<' as usize));
                            if self.chars.state == CharState::Single
                                || self.chars.state == CharState::Double
                            {
                                break 'escaped;
                            }
                            self.break_word(AddDelimiter::AfterWord);
                            let redirect = self.eat_simple_redirect(RedirectDirection::In);
                            self.tokens.push(Token::Redirect(redirect));
                            fell_through = true;
                        }
                        c if c == u32::from(b'&') => {
                            const _: () = assert!(SPECIAL_CHARS_TABLE.is_set(b'&' as usize));
                            if self.chars.state == CharState::Single
                                || self.chars.state == CharState::Double
                            {
                                break 'escaped;
                            }
                            self.break_word(AddDelimiter::AfterWord);

                            let next = match self.peek() {
                                Some(n) => n,
                                None => {
                                    self.tokens.push(Token::Ampersand);
                                    fell_through = true;
                                    break 'escaped;
                                }
                            };

                            if next.char == u32::from(b'>') && !next.escaped {
                                let _ = self.eat();
                                let inner =
                                    if self.eat_simple_redirect_operator(RedirectDirection::Out) {
                                        ast::RedirectFlags::amp_gt_gt()
                                    } else {
                                        ast::RedirectFlags::amp_gt()
                                    };
                                self.tokens.push(Token::Redirect(inner));
                            } else if next.escaped || next.char != u32::from(b'&') {
                                self.tokens.push(Token::Ampersand);
                            } else {
                                let _ = self.eat();
                                self.tokens.push(Token::DoubleAmpersand);
                            }
                            fell_through = true;
                        }
                        // 2. State switchers
                        c if c == u32::from(b'\'') => {
                            const _: () = assert!(SPECIAL_CHARS_TABLE.is_set(b'\'' as usize));
                            if self.chars.state == CharState::Single {
                                self.break_word(AddDelimiter::No);
                                self.chars.state = CharState::Normal;
                                fell_through = true;
                                break 'escaped;
                            }
                            if self.chars.state == CharState::Normal {
                                self.break_word(AddDelimiter::No);
                                self.chars.state = CharState::Single;
                                fell_through = true;
                                break 'escaped;
                            }
                            break 'escaped;
                        }
                        c if c == u32::from(b'"') => {
                            const _: () = assert!(SPECIAL_CHARS_TABLE.is_set(b'"' as usize));
                            if self.chars.state == CharState::Single {
                                break 'escaped;
                            }
                            if self.chars.state == CharState::Normal {
                                self.break_word(AddDelimiter::No);
                                self.chars.state = CharState::Double;
                            } else if self.chars.state == CharState::Double {
                                self.break_word(AddDelimiter::No);
                                self.chars.state = CharState::Normal;
                            }
                            fell_through = true;
                        }
                        // 3. Word breakers
                        c if c == u32::from(b' ') => {
                            const _: () = assert!(SPECIAL_CHARS_TABLE.is_set(b' ' as usize));
                            if self.chars.state == CharState::Normal {
                                self.break_word(AddDelimiter::AfterWord);
                                fell_through = true;
                                break 'escaped;
                            }
                            break 'escaped;
                        }
                        _ => break 'escaped,
                    }
                }
                if fell_through {
                    continue;
                }
                // `fell_through` marks cases that should re-enter the loop;
                // cases that break 'escaped fall through to appendCharToStrPool below.
            }
            // Treat newline preceded by backslash as whitespace
            else if char == u32::from(b'\n') {
                debug_assert!(input.escaped);
                if self.chars.state != CharState::Double {
                    self.break_word(AddDelimiter::AfterWord);
                }
                continue;
            }

            self.append_char_to_str_pool(char);
        }

        if let Some(subshell_kind) = self.in_subshell {
            match subshell_kind {
                SubShellKind::Dollar | SubShellKind::Backtick => {
                    self.add_error(b"Unclosed command substitution")
                }
                SubShellKind::Normal => self.add_error(b"Unclosed subshell"),
            }
            return Ok(());
        }

        self.tokens.push(Token::Eof);
        Ok(())
    }

    fn append_char_to_str_pool(&mut self, char: u32) {
        if ENCODING == StringEncoding::Ascii {
            // ENCODING==Ascii guarantees char < 256
            self.strpool.push(u8::try_from(char).expect("int cast"));
            self.j += 1;
        } else {
            if let Ok(ascii @ ..=0x7F) = u8::try_from(char) {
                self.strpool.push(ascii);
                self.j += 1;
                return;
            } else {
                self.append_unicode_char_to_str_pool(char);
            }
        }
    }

    #[cold]
    fn append_unicode_char_to_str_pool(&mut self, char: u32) {
        let mut bytes = [0u8; 4];
        let n = bun_core::encode_wtf8_rune(&mut bytes, char);
        self.j += n as u32;
        self.strpool.extend_from_slice(&bytes[..n]);
    }

    #[inline]
    fn is_immediately_escaped_quote(&self) -> bool {
        (self.chars.state == CharState::Double
            && self
                .chars
                .current
                .is_some_and(|c| !c.escaped && c.char == u32::from(b'"'))
            && self
                .chars
                .prev
                .is_some_and(|p| !p.escaped && p.char == u32::from(b'"')))
            || (self.chars.state == CharState::Single
                && self
                    .chars
                    .current
                    .is_some_and(|c| !c.escaped && c.char == u32::from(b'\''))
                && self
                    .chars
                    .prev
                    .is_some_and(|p| !p.escaped && p.char == u32::from(b'\'')))
    }

    fn break_word(&mut self, add_delimiter: AddDelimiter) {
        let start: u32 = self.word_start;
        let end: u32 = self.j;
        if start != end || self.is_immediately_escaped_quote() {
            let tok: Token = match self.chars.state {
                CharState::Normal => Token::Text(TextRange { start, end }),
                CharState::Single => Token::SingleQuotedText(TextRange { start, end }),
                CharState::Double => Token::DoubleQuotedText(TextRange { start, end }),
            };
            self.tokens.push(tok);
            if add_delimiter != AddDelimiter::No {
                self.tokens.push(Token::Delimit);
            }
        } else if add_delimiter == AddDelimiter::AfterWord
            && !self.tokens.is_empty()
            && match self.tokens[self.tokens.len() - 1].tag() {
                TokenTag::Var
                | TokenTag::VarArgv
                | TokenTag::Text
                | TokenTag::SingleQuotedText
                | TokenTag::DoubleQuotedText
                | TokenTag::BraceBegin
                | TokenTag::Comma
                | TokenTag::BraceEnd
                | TokenTag::CmdSubstEnd
                | TokenTag::ParamEnd
                | TokenTag::Asterisk => true,

                TokenTag::Pipe
                | TokenTag::DoublePipe
                | TokenTag::Ampersand
                | TokenTag::DoubleAmpersand
                | TokenTag::Redirect
                | TokenTag::DoubleAsterisk
                | TokenTag::Semicolon
                | TokenTag::Newline
                | TokenTag::CmdSubstBegin
                | TokenTag::CmdSubstQuoted
                | TokenTag::OpenParen
                | TokenTag::CloseParen
                | TokenTag::ParamDefaultBegin
                | TokenTag::JSObjRef
                | TokenTag::DoubleBracketOpen
                | TokenTag::DoubleBracketClose
                | TokenTag::Delimit
                | TokenTag::Eof => false,
            }
        {
            self.tokens.push(Token::Delimit);
            self.delimit_quote = false;
        }
        self.word_start = self.j;
    }

    fn eat_simple_redirect(&mut self, dir: RedirectDirection) -> ast::RedirectFlags {
        let is_double = self.eat_simple_redirect_operator(dir);

        if is_double {
            return match dir {
                RedirectDirection::Out => ast::RedirectFlags::gt_gt(),
                RedirectDirection::In => ast::RedirectFlags::lt_lt(),
            };
        }

        match dir {
            RedirectDirection::Out => ast::RedirectFlags::gt(),
            RedirectDirection::In => ast::RedirectFlags::lt(),
        }
    }

    /// Returns true if the operator is "double one": >> or <<
    /// Returns false if not doubled or invalid (e.g. <> ><)
    fn eat_simple_redirect_operator(&mut self, dir: RedirectDirection) -> bool {
        if let Some(peeked) = self.peek() {
            if peeked.escaped {
                return false;
            }
            match peeked.char {
                c if c == u32::from(b'>') => {
                    if dir == RedirectDirection::Out {
                        let _ = self.eat();
                        return true;
                    }
                    return false;
                }
                c if c == u32::from(b'<') => {
                    if dir == RedirectDirection::In {
                        let _ = self.eat();
                        return true;
                    }
                    return false;
                }
                _ => return false,
            }
        }
        false
    }

    // TODO Arbitrary file descriptor redirect
    fn eat_redirect(&mut self, first: InputChar) -> Option<ast::RedirectFlags> {
        let mut flags = ast::RedirectFlags::default();
        match first.char {
            c if c == u32::from(b'0') => flags |= ast::RedirectFlags::STDIN,
            c if c == u32::from(b'1') => flags |= ast::RedirectFlags::STDOUT,
            c if c == u32::from(b'2') => flags |= ast::RedirectFlags::STDERR,
            // Just allow the std file descriptors for now
            _ => return None,
        }
        if let Some(input) = self.peek() {
            if input.escaped {
                return None;
            }
            match input.char {
                c if c == u32::from(b'>') => {
                    let _ = self.eat();
                    let is_double = self.eat_simple_redirect_operator(RedirectDirection::Out);
                    if is_double {
                        flags |= ast::RedirectFlags::APPEND;
                    }
                    if let Some(peeked) = self.peek() {
                        if !peeked.escaped && peeked.char == u32::from(b'&') {
                            let _ = self.eat();
                            if let Some(peeked2) = self.peek() {
                                match peeked2.char {
                                    c2 if c2 == u32::from(b'1') => {
                                        let _ = self.eat();
                                        if !flags.stdout() && flags.stderr() {
                                            flags |= ast::RedirectFlags::DUPLICATE_OUT;
                                            flags |= ast::RedirectFlags::STDOUT;
                                            flags.remove(ast::RedirectFlags::STDERR);
                                        } else {
                                            return None;
                                        }
                                    }
                                    c2 if c2 == u32::from(b'2') => {
                                        let _ = self.eat();
                                        if !flags.stderr() && flags.stdout() {
                                            flags |= ast::RedirectFlags::DUPLICATE_OUT;
                                            flags |= ast::RedirectFlags::STDERR;
                                            flags.remove(ast::RedirectFlags::STDOUT);
                                        } else {
                                            return None;
                                        }
                                    }
                                    _ => return None,
                                }
                            }
                        }
                    }
                    Some(flags)
                }
                c if c == u32::from(b'<') => {
                    let is_double = self.eat_simple_redirect_operator(RedirectDirection::In);
                    if is_double {
                        flags |= ast::RedirectFlags::APPEND;
                    }
                    Some(flags)
                }
                _ => None,
            }
        } else {
            None
        }
    }

    fn eat_subshell(&mut self, kind: SubShellKind) -> Result<(), LexerError> {
        if self.subshell_depth >= MAX_SUBSHELL_DEPTH {
            self.add_error(b"Subshell nesting depth exceeded");
            return Err(LexerError::SubshellDepthExceeded);
        }

        if kind == SubShellKind::Dollar {
            // Eat the open paren
            let _ = self.eat();
        }

        match kind {
            SubShellKind::Dollar | SubShellKind::Backtick => {
                self.tokens.push(Token::CmdSubstBegin);
                if self.chars.state == CharState::Double {
                    self.tokens.push(Token::CmdSubstQuoted);
                }
            }
            SubShellKind::Normal => self.tokens.push(Token::OpenParen),
        }
        let prev_quote_state = self.chars.state;
        let mut sublexer = self.make_sublexer(kind);
        sublexer.lex()?;
        self.continue_from_sublexer(&mut sublexer);
        self.chars.state = prev_quote_state;
        Ok(())
    }

    fn append_string_to_str_pool(&mut self, bunstr: &BunString) {
        let start = self.strpool.len();
        if bunstr.is_utf16() {
            let utf16 = bunstr.utf16();
            // The transcoding helpers in bun_core take
            // `&mut Vec<u8>` (global allocator), so go through a scratch Vec
            // and copy. PERF: re-unify once a bumpalo-aware transcoder
            // lands in bun_core.
            let mut scratch: Vec<u8> = Vec::with_capacity(utf16.len() * 3);
            bun_core::convert_utf16_to_utf8_append(&mut scratch, utf16);
            self.strpool.extend_from_slice(&scratch);
        } else if bunstr.is_utf8() {
            self.strpool.extend_from_slice(bunstr.byte_slice());
        } else if bunstr.is_8bit() {
            let bytes = bunstr.byte_slice();
            if is_all_ascii(bytes) {
                self.strpool.extend_from_slice(bytes);
            } else {
                let non_ascii_idx = bun_core::strings::first_non_ascii(bytes).unwrap_or(0) as usize;
                if non_ascii_idx > 0 {
                    self.strpool.extend_from_slice(&bytes[..non_ascii_idx]);
                }
                // `allocateLatin1IntoUTF8WithList` round-trips
                // through a std Vec; encode directly here instead (same
                // mapping: 0x00–0x7F passthrough, 0x80–0xFF → 2-byte UTF-8).
                self.strpool.reserve((bytes.len() - non_ascii_idx) * 2);
                for &b in &bytes[non_ascii_idx..] {
                    if b < 0x80 {
                        self.strpool.push(b);
                    } else {
                        self.strpool.push(0xC0 | (b >> 6));
                        self.strpool.push(0x80 | (b & 0x3F));
                    }
                }
            }
        }
        let end = self.strpool.len();
        self.j += u32::try_from(end - start).expect("int cast");
    }

    fn handle_js_string_ref(&mut self, bunstr: &bun_core::String) {
        if bunstr.length() == 0 {
            // Empty JS string ref: emit a zero-length DoubleQuotedText token directly.
            // The parser converts this to a quoted_empty atom, preserving the empty arg.
            // This works regardless of the lexer's current quote state (Normal/Single/Double)
            // because the \x08 marker is processed before quote-state handling.
            let pos = self.j;
            self.tokens.push(Token::DoubleQuotedText(TextRange {
                start: pos,
                end: pos,
            }));
            return;
        }
        let start = self.j;
        self.append_string_to_str_pool(bunstr);
        self.js_string_ranges.push(TextRange { start, end: self.j });
        // Interpolated values are data, not shell syntax. If the value would
        // begin its Text token with `~`, flush it as a quoted-text token so the
        // parser does not re-interpret it as tilde expansion. Values that
        // cannot be misread stay coalesced with the surrounding word so that
        // literal source text after the interpolation (e.g. `${name}~bak`)
        // keeps its meaning.
        if self.chars.state == CharState::Normal && self.strpool.get(start as usize) == Some(&b'~')
        {
            self.tokens
                .push(Token::DoubleQuotedText(TextRange { start, end: self.j }));
            self.word_start = self.j;
        }
    }

    fn looks_like_js_obj_ref(&mut self) -> bool {
        let bytes = self.chars.src_bytes_at_cursor();
        if LEX_JS_OBJREF_PREFIX.len() > bytes.len() {
            return false;
        }
        bytes[..LEX_JS_OBJREF_PREFIX.len() - 1] == LEX_JS_OBJREF_PREFIX[1..]
    }

    fn looks_like_js_string_ref(&mut self) -> bool {
        let bytes = self.chars.src_bytes_at_cursor();
        if LEX_JS_STRING_PREFIX.len() > bytes.len() {
            return false;
        }
        bytes[..LEX_JS_STRING_PREFIX.len() - 1] == LEX_JS_STRING_PREFIX[1..]
    }

    fn bump_cursor_ascii(
        &mut self,
        new_idx: usize,
        prev_ascii_char: Option<u8>,
        cur_ascii_char: u8,
    ) {
        if ENCODING == StringEncoding::Ascii {
            self.chars.src.set_ascii_i(new_idx);
            if let Some(pc) = prev_ascii_char {
                self.chars.prev = Some(InputChar {
                    char: pc as u32,
                    escaped: false,
                });
            }
            self.chars.current = Some(InputChar {
                char: cur_ascii_char as u32,
                escaped: false,
            });
            return;
        }
        // Set the cursor to decode the codepoint at new_idx.
        // Use width=0 so that nextCursor (which computes pos = width + i)
        // starts reading from exactly new_idx.
        self.chars.src.set_unicode_cursor(new_idx);
        if let Some(pc) = prev_ascii_char {
            self.chars.prev = Some(InputChar {
                char: pc as u32,
                escaped: false,
            });
        }
        self.chars.current = Some(InputChar {
            char: cur_ascii_char as u32,
            escaped: false,
        });
    }

    fn matches_ascii_literal(&mut self, literal: &[u8]) -> bool {
        let bytes = self.chars.src_bytes_at_cursor();
        if literal.len() >= bytes.len() {
            return false;
        }
        &bytes[..literal.len()] == literal
    }

    fn eat_js_substitution_idx(
        &mut self,
        literal: &'static [u8],
        name: &'static str,
        validate: fn(&mut Self, usize) -> bool,
    ) -> Option<usize> {
        if self.matches_ascii_literal(&literal[1..]) {
            let bytes = self.chars.src_bytes_at_cursor();
            let mut i: usize = 0;
            let mut digit_buf = [0u8; 32];
            let mut digit_buf_count: u8 = 0;

            i += literal.len() - 1;

            while i < bytes.len() {
                match bytes[i] {
                    b'0'..=b'9' => {
                        if digit_buf_count as usize >= digit_buf.len() {
                            let error_buf = format!(
                                "Invalid {} (number too high):  {}{}",
                                name,
                                bstr::BStr::new(&digit_buf[..digit_buf_count as usize]),
                                bytes[i] as char
                            );
                            self.add_error(error_buf.as_bytes());
                            return None;
                        }
                        digit_buf[digit_buf_count as usize] = bytes[i];
                        digit_buf_count += 1;
                    }
                    _ => break,
                }
                i += 1;
            }

            if digit_buf_count == 0 {
                let e = format!("Invalid {} (no idx)", name);
                self.add_error(e.as_bytes());
                return None;
            }

            if i >= bytes.len() || bytes[i] != LEX_JS_REF_TERMINATOR {
                let e = format!("Invalid {} (unterminated)", name);
                self.add_error(e.as_bytes());
                return None;
            }
            i += 1;

            let idx = match bun_core::parse_int::<usize>(&digit_buf[..digit_buf_count as usize], 10)
            {
                Ok(n) => n,
                Err(_) => {
                    let e = format!("Invalid {} ref ", name);
                    self.add_error(e.as_bytes());
                    return None;
                }
            };

            if !validate(self, idx) {
                return None;
            }

            // Bump the cursor
            let new_idx = self.chars.cursor_pos() + i;
            let prev_ascii_char: Option<u8> = Some(digit_buf[digit_buf_count as usize - 1] & 0x7F);
            let cur_ascii_char: u8 = LEX_JS_REF_TERMINATOR;
            self.bump_cursor_ascii(new_idx, prev_ascii_char, cur_ascii_char);

            return Some(idx);
        }
        None
    }

    fn eat_js_string_ref(&mut self) -> Option<&'src BunString> {
        if let Some(idx) = self.eat_js_substitution_idx(
            LEX_JS_STRING_PREFIX,
            "JS string ref",
            Self::validate_js_string_ref_idx,
        ) {
            return Some(&self.string_refs[idx]);
        }
        None
    }

    fn validate_js_string_ref_idx(&mut self, idx: usize) -> bool {
        if idx >= self.string_refs.len() {
            self.add_error(b"Invalid JS string ref (out of bounds)");
            return false;
        }
        true
    }

    fn eat_js_obj_ref(&mut self) -> Option<Token> {
        if let Some(idx) = self.eat_js_substitution_idx(
            LEX_JS_OBJREF_PREFIX,
            "JS object ref",
            Self::validate_js_obj_ref_idx,
        ) {
            return Some(Token::JSObjRef(u32::try_from(idx).expect("int cast")));
        }
        None
    }

    fn validate_js_obj_ref_idx(&mut self, idx: usize) -> bool {
        if idx >= self.jsobjs_len as usize {
            self.add_error(b"Invalid JS object ref (out of bounds)");
            return false;
        }
        true
    }

    fn eat_var(&mut self) -> TextRange {
        let start = self.j;
        let mut i: usize = 0;
        let mut is_int = false;
        // Eat until special character
        while let Some(result) = self.peek() {
            let char = result.char;
            let escaped = result.escaped;

            if i == 0 {
                match char {
                    c if c == u32::from(b'=') => {
                        return TextRange { start, end: self.j };
                    }
                    c if (u32::from(b'0')..=u32::from(b'9')).contains(&c) => {
                        is_int = true;
                        let _ = self.eat();
                        self.append_char_to_str_pool(char);
                        i += 1;
                        continue;
                    }
                    c if (u32::from(b'a')..=u32::from(b'z')).contains(&c)
                        || (u32::from(b'A')..=u32::from(b'Z')).contains(&c)
                        || c == u32::from(b'_') => {}
                    _ => return TextRange { start, end: self.j },
                }
            }
            i += 1;
            if is_int {
                return TextRange { start, end: self.j };
            }

            match char {
                c if matches!(
                    c as u8,
                    b'{' | b'}' | b';' | b'\'' | b'"' | b' ' | b'|' | b'&' | b'>' | b',' | b'$'
                ) =>
                {
                    return TextRange { start, end: self.j };
                }
                _ => {
                    if !escaped
                        && ((self.in_subshell == Some(SubShellKind::Dollar)
                            && char == u32::from(b')'))
                            || (self.in_subshell == Some(SubShellKind::Backtick)
                                && char == u32::from(b'`'))
                            || (self.in_subshell == Some(SubShellKind::Normal)
                                && char == u32::from(b')')))
                    {
                        return TextRange { start, end: self.j };
                    }
                    match char {
                        c if (u32::from(b'0')..=u32::from(b'9')).contains(&c)
                            || (u32::from(b'a')..=u32::from(b'z')).contains(&c)
                            || (u32::from(b'A')..=u32::from(b'Z')).contains(&c)
                            || c == u32::from(b'_') =>
                        {
                            let _ = self.eat();
                            self.append_char_to_str_pool(char);
                        }
                        _ => return TextRange { start, end: self.j },
                    }
                }
            }
        }
        TextRange { start, end: self.j }
    }

    /// After a `$` that no name follows: whether the source can start a `${...}` form.
    #[inline]
    fn at_braced_param(&self) -> bool {
        self.chars.src_bytes_at_cursor().first() == Some(&b'{')
    }

    /// At the `{` after a `$`: reads `{NAME}`, `{0}`..`{9}` or `{NAME:-word}`. `false`: the source is none of
    /// them and nothing was read, so the `$` is text.
    #[cold]
    #[inline(never)]
    fn eat_braced_param(&mut self) -> Result<bool, LexerError> {
        let src = self.chars.src_bytes_at_cursor();
        let Some((b'{', after_brace)) = src.split_first() else {
            return Ok(false);
        };
        let name_len = param_name_len(after_brace);
        let (name, after_name) = after_brace.split_at(name_len);
        let has_word = match after_name {
            [b'}', ..] if name_len != 0 => false,
            [b':', b'-', ..] if name_len != 0 => true,
            _ => return Ok(false),
        };
        if !has_word {
            self.push_param(name);
            self.eat_ascii(name_len + b"{}".len());
            self.word_start = self.j;
            return Ok(true);
        }
        if self.param_words == ParamWords::Unterminated {
            return Ok(false);
        }
        if self.subshell_depth >= MAX_SUBSHELL_DEPTH {
            self.add_error(b"Subshell nesting depth exceeded");
            return Err(LexerError::SubshellDepthExceeded);
        }

        let outermost = self.param_words == ParamWords::Outside;
        let snapshot = self.make_snapshot();
        let (tokens_len, strpool_len, errors_len, js_string_ranges_len) = (
            self.tokens.len(),
            self.strpool.len(),
            self.errors.len(),
            self.js_string_ranges.len(),
        );

        self.tokens.push(Token::ParamDefaultBegin);
        self.push_param(name);
        self.eat_ascii(name_len + b"{:-".len());
        self.word_start = self.j;
        self.param_words = ParamWords::Inside;
        self.subshell_depth += 1;
        let closed = self.lex_param_word()?;
        self.subshell_depth -= 1;
        if !outermost {
            // Without a `}` the source has ended, and the outermost form lexes all of it again.
            return Ok(true);
        }
        if closed {
            self.param_words = ParamWords::Outside;
            return Ok(true);
        }
        self.tokens.truncate(tokens_len);
        self.strpool.truncate(strpool_len);
        self.errors.truncate(errors_len);
        self.js_string_ranges.truncate(js_string_ranges_len);
        self.backtrack(&snapshot);
        self.param_words = ParamWords::Unterminated;
        Ok(false)
    }

    /// Lexes the word of a `${NAME:-word}` up to the `}` that ends the form. `false`: the source ended first.
    ///
    /// The result is one word: whitespace, operators, `*` and `{a,b}` in it are text. Quotes, `$NAME`, `${...}`,
    /// `$(...)` and backticks keep their meaning.
    #[cold]
    fn lex_param_word(&mut self) -> Result<bool, LexerError> {
        let base_state = self.chars.state;
        let quoted = base_state == CharState::Double;
        // In a quoted form a `"` does not change the state, but a `}` between a pair of them is text.
        let mut in_inner_quotes = false;
        loop {
            let Some(input) = self.eat() else {
                return Ok(false);
            };
            let char = input.char;
            if char == u32::from(SPECIAL_JS_CHAR) {
                if self.looks_like_js_string_ref() {
                    if let Some(bunstr) = self.eat_js_string_ref() {
                        self.break_word(AddDelimiter::No);
                        self.handle_js_string_ref(bunstr);
                        continue;
                    }
                } else if self.looks_like_js_obj_ref() {
                    self.add_error(b"JS object reference not allowed in a parameter expansion");
                }
            } else if input.escaped {
                // A backslash before a newline continues the line.
                if char == u32::from(b'\n') {
                    continue;
                }
            } else {
                let state = self.chars.state;
                match u8::try_from(char).unwrap_or(0) {
                    b'}' if state == base_state && !in_inner_quotes => {
                        self.break_word(AddDelimiter::No);
                        self.tokens.push(Token::ParamEnd);
                        return Ok(true);
                    }
                    b'"' if quoted => {
                        in_inner_quotes = !in_inner_quotes;
                        continue;
                    }
                    b'"' if state != CharState::Single => {
                        self.break_word(AddDelimiter::No);
                        self.chars.state = match state {
                            CharState::Double => CharState::Normal,
                            _ => CharState::Double,
                        };
                        continue;
                    }
                    b'\'' if !quoted && state != CharState::Double => {
                        self.break_word(AddDelimiter::No);
                        self.chars.state = match state {
                            CharState::Single => CharState::Normal,
                            _ => CharState::Single,
                        };
                        continue;
                    }
                    // In double quotes a backslash is text before a `}`, but in a word it keeps the `}` in the word.
                    b'\\' if state == CharState::Double => {
                        if self.chars.src_bytes_at_cursor().first() == Some(&b'}') {
                            let _ = self.eat();
                            self.append_char_to_str_pool(u32::from(b'}'));
                            continue;
                        }
                    }
                    b'$' if state != CharState::Single => {
                        self.break_word(AddDelimiter::No);
                        let src = self.chars.src_bytes_at_cursor();
                        if src.first() == Some(&b'(') {
                            self.eat_subshell(SubShellKind::Dollar)?;
                            continue;
                        }
                        let name_len = param_name_len(src);
                        if name_len != 0 {
                            self.push_param(&src[..name_len]);
                            self.eat_ascii(name_len);
                            self.word_start = self.j;
                            continue;
                        }
                        if self.at_braced_param() && self.eat_braced_param()? {
                            continue;
                        }
                    }
                    // In a `` `...` `` a backtick cannot start another one.
                    b'`' if state != CharState::Single
                        && self.in_subshell != Some(SubShellKind::Backtick) =>
                    {
                        self.break_word(AddDelimiter::No);
                        self.eat_subshell(SubShellKind::Backtick)?;
                        continue;
                    }
                    _ => {}
                }
            }
            self.append_char_to_str_pool(char);
        }
    }

    /// Pushes the `Var` or `VarArgv` of a name that `param_name_len` measured.
    fn push_param(&mut self, name: &[u8]) {
        if let [digit @ b'0'..=b'9'] = name {
            self.tokens.push(Token::VarArgv(digit - b'0'));
            return;
        }
        let start = self.j;
        self.strpool.extend_from_slice(name);
        self.j += name.len() as u32;
        self.tokens
            .push(Token::Var(TextRange { start, end: self.j }));
    }

    /// Eats `len` ASCII bytes that hold no backslash.
    fn eat_ascii(&mut self, len: usize) {
        for _ in 0..len {
            let _ = self.eat();
        }
    }

    fn eat(&mut self) -> Option<InputChar> {
        self.chars.eat()
    }

    fn peek(&mut self) -> Option<InputChar> {
        self.chars.peek()
    }

    fn eat_comment(&mut self) {
        while let Some(peeked) = self.eat() {
            if peeked.escaped {
                continue;
            }
            if peeked.char == u32::from(b'\n') {
                break;
            }
        }
    }
}

// ───────────────────────────── ShellCharIter / Src ─────────────────────────────

/// Unified InputChar — one struct for both encodings;
/// CodepointType is u32 in both (ascii values fit in u7).
// TODO(perf): if the packed-u8 layout matters for perf, specialize via const generic.
#[derive(Clone, Copy)]
pub struct InputChar {
    pub(crate) char: u32,
    pub(crate) escaped: bool,
}

#[derive(Clone, Copy)]
pub struct SrcAscii<'a> {
    pub(crate) bytes: &'a [u8],
    pub(crate) i: usize,
}

#[repr(transparent)]
#[derive(Clone, Copy)]
pub(crate) struct SrcAsciiIndexValue(u8); // packed: char:7 + escaped:1

impl SrcAsciiIndexValue {
    #[inline]
    fn char(self) -> u8 {
        self.0 & 0x7F
    }
}

impl<'a> SrcAscii<'a> {
    fn init(bytes: &'a [u8]) -> Self {
        Self { bytes, i: 0 }
    }

    #[inline]
    fn index(&self) -> Option<SrcAsciiIndexValue> {
        if self.i >= self.bytes.len() {
            return None;
        }
        Some(SrcAsciiIndexValue(self.bytes[self.i] & 0x7F))
        // `& 0x7F` truncates to 7 bits; callers
        // must guarantee ASCII input.
    }

    #[inline]
    fn index_next(&self) -> Option<SrcAsciiIndexValue> {
        if self.i + 1 >= self.bytes.len() {
            return None;
        }
        Some(SrcAsciiIndexValue(self.bytes[self.i + 1] & 0x7F))
    }

    #[inline]
    fn eat(&mut self, escaped: bool) {
        self.i += 1 + (escaped as u32) as usize;
    }
}

type CodepointIterator<'a> = strings::UnsignedCodepointIterator<'a>;

// `NewCodePointIterator` lacks
// `Clone`/`Copy`, so store the underlying `&[u8]` instead and rebuild the
// iterator on demand — keeps `SrcUnicode` (and thus `BacktrackSnapshot`)
// `Copy`.
#[derive(Clone, Copy)]
pub struct SrcUnicode<'a> {
    pub(crate) bytes: &'a [u8],
    pub(crate) cursor: CodepointCursor,
    pub(crate) next_cursor: CodepointCursor,
}

#[derive(Clone, Copy)]
pub(crate) struct SrcUnicodeIndexValue {
    pub char: u32,
}

impl<'a> SrcUnicode<'a> {
    fn advance(bytes: &'a [u8], cursor: &mut CodepointCursor) {
        let iter = CodepointIterator::init(bytes);
        if !iter.next(cursor) {
            // This will make `i > sourceBytes.len` so the condition in `index` will fail
            cursor.i = u32::try_from(bytes.len() + 1).expect("int cast");
            cursor.width = 1;
            cursor.c = CodepointIterator::ZERO_VALUE;
        }
    }

    fn init(bytes: &'a [u8]) -> Self {
        let mut cursor = CodepointCursor::default();
        Self::advance(bytes, &mut cursor);
        let mut next_cursor = cursor;
        Self::advance(bytes, &mut next_cursor);
        Self {
            bytes,
            cursor,
            next_cursor,
        }
    }

    #[inline]
    fn index(&self) -> Option<SrcUnicodeIndexValue> {
        if self.cursor.width as usize + self.cursor.i as usize > self.bytes.len() {
            return None;
        }
        Some(SrcUnicodeIndexValue {
            char: self.cursor.c as u32,
        })
    }

    #[inline]
    fn index_next(&self) -> Option<SrcUnicodeIndexValue> {
        if self.next_cursor.width as usize + self.next_cursor.i as usize > self.bytes.len() {
            return None;
        }
        Some(SrcUnicodeIndexValue {
            char: self.next_cursor.c as u32,
        })
    }

    #[inline]
    fn eat(&mut self, escaped: bool) {
        if escaped {
            // eat two codepoints
            Self::advance(self.bytes, &mut self.next_cursor);
            self.cursor = self.next_cursor;
            Self::advance(self.bytes, &mut self.next_cursor);
        } else {
            // eat one codepoint
            self.cursor = self.next_cursor;
            Self::advance(self.bytes, &mut self.next_cursor);
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum CharState {
    Normal,
    Single,
    Double,
}

#[derive(Clone, Copy)]
pub enum Src<'a> {
    Ascii(SrcAscii<'a>),
    Unicode(SrcUnicode<'a>),
}

impl<'a> Src<'a> {
    fn set_ascii_i(&mut self, new_idx: usize) {
        if let Src::Ascii(a) = self {
            a.i = new_idx;
        }
    }
    fn set_unicode_cursor(&mut self, new_idx: usize) {
        if let Src::Unicode(u) = self {
            u.cursor = CodepointCursor {
                i: u32::try_from(new_idx).expect("int cast"),
                c: 0,
                width: 0,
            };
            SrcUnicode::advance(u.bytes, &mut u.cursor);
            u.next_cursor = u.cursor;
            SrcUnicode::advance(u.bytes, &mut u.next_cursor);
        }
    }
}

#[derive(Clone, Copy)]
pub struct ShellCharIter<'a, const ENCODING: StringEncoding> {
    pub(crate) src: Src<'a>,
    pub(crate) state: CharState,
    pub(crate) prev: Option<InputChar>,
    pub(crate) current: Option<InputChar>,
}

impl<'a, const ENCODING: StringEncoding> ShellCharIter<'a, ENCODING> {
    pub(crate) fn is_whitespace(char: InputChar) -> bool {
        matches!(char.char, c if c == u32::from(b'\t') || c == u32::from(b'\r') || c == u32::from(b'\n') || c == u32::from(b' '))
    }

    pub(crate) fn init(bytes: &'a [u8]) -> Self {
        let src = if ENCODING == StringEncoding::Ascii {
            Src::Ascii(SrcAscii::init(bytes))
        } else {
            Src::Unicode(SrcUnicode::init(bytes))
        };
        Self {
            src,
            state: CharState::Normal,
            prev: None,
            current: None,
        }
    }

    pub(crate) fn src_bytes(&self) -> &'a [u8] {
        match &self.src {
            Src::Ascii(a) => a.bytes,
            Src::Unicode(u) => u.bytes,
        }
    }

    pub(crate) fn src_bytes_at_cursor(&self) -> &'a [u8] {
        let bytes = self.src_bytes();
        match &self.src {
            Src::Ascii(a) => {
                if a.i >= bytes.len() {
                    return b"";
                }
                &bytes[a.i..]
            }
            Src::Unicode(u) => {
                if u.cursor.i as usize >= bytes.len() {
                    return b"";
                }
                &bytes[u.cursor.i as usize..]
            }
        }
    }

    pub(crate) fn cursor_pos(&self) -> usize {
        match &self.src {
            Src::Ascii(a) => a.i,
            Src::Unicode(u) => u.cursor.i as usize,
        }
    }

    pub(crate) fn eat(&mut self) -> Option<InputChar> {
        if let Some(result) = self.read_char() {
            self.prev = self.current;
            self.current = Some(result);
            match &mut self.src {
                Src::Ascii(a) => a.eat(result.escaped),
                Src::Unicode(u) => u.eat(result.escaped),
            }
            return Some(result);
        }
        None
    }

    pub(crate) fn peek(&mut self) -> Option<InputChar> {
        self.read_char()
    }

    pub(crate) fn read_char(&mut self) -> Option<InputChar> {
        let mut char: u32 = match &self.src {
            Src::Ascii(a) => a.index()?.char() as u32,
            Src::Unicode(u) => u.index()?.char,
        };
        if char != u32::from(b'\\') {
            return Some(InputChar {
                char,
                escaped: false,
            });
        }

        // Handle backslash
        match self.state {
            CharState::Normal => {
                let peeked = match &self.src {
                    Src::Ascii(a) => a.index_next().map(|v| v.char() as u32),
                    Src::Unicode(u) => u.index_next().map(|v| v.char),
                }?;
                char = peeked;
            }
            CharState::Double => {
                let peeked = match &self.src {
                    Src::Ascii(a) => a.index_next().map(|v| v.char() as u32),
                    Src::Unicode(u) => u.index_next().map(|v| v.char),
                }?;
                match peeked {
                    // Backslash only applies to these characters
                    c if c == u32::from(b'$')
                        || c == u32::from(b'`')
                        || c == u32::from(b'"')
                        || c == u32::from(b'\\')
                        || c == u32::from(b'\n')
                        || c == u32::from(b'#') =>
                    {
                        char = peeked;
                    }
                    _ => {
                        return Some(InputChar {
                            char,
                            escaped: false,
                        });
                    }
                }
            }
            CharState::Single => {
                return Some(InputChar {
                    char,
                    escaped: false,
                });
            }
        }

        Some(InputChar {
            char,
            escaped: true,
        })
    }
}

// ───────────────────────────── var-name / eq helpers ─────────────────────────────

/// The length of the parameter name that `src` starts with: one digit, or a variable name. 0: it starts with
/// neither.
fn param_name_len(src: &[u8]) -> usize {
    match src.first() {
        Some(b'0'..=b'9') => 1,
        Some(b'a'..=b'z' | b'A'..=b'Z' | b'_') => src
            .iter()
            .take_while(|b| b.is_ascii_alphanumeric() || **b == b'_')
            .count(),
        _ => 0,
    }
}

/// Only these characters allowed:
/// - a-zA-Z
/// - _
/// - 0-9 (but can't be first char)
pub(crate) fn is_valid_var_name(var_name: &[u8]) -> bool {
    if is_all_ascii(var_name) {
        return is_valid_var_name_ascii(var_name);
    }

    if var_name.is_empty() {
        return false;
    }
    let iter = CodepointIterator::init(var_name);
    let mut cursor = CodepointCursor::default();

    if !iter.next(&mut cursor) {
        return false;
    }

    // `Cursor.c` is `i32` (`CodePoint`). Widen to `u32` for the
    // ASCII-range matches below; negative sentinel never matches anyway.
    match cursor.c as u32 {
        c if c == u32::from(b'=') || (u32::from(b'0')..=u32::from(b'9')).contains(&c) => {
            return false;
        }
        c if (u32::from(b'a')..=u32::from(b'z')).contains(&c)
            || (u32::from(b'A')..=u32::from(b'Z')).contains(&c)
            || c == u32::from(b'_') => {}
        _ => return false,
    }

    while iter.next(&mut cursor) {
        match cursor.c as u32 {
            c if (u32::from(b'0')..=u32::from(b'9')).contains(&c)
                || (u32::from(b'a')..=u32::from(b'z')).contains(&c)
                || (u32::from(b'A')..=u32::from(b'Z')).contains(&c)
                || c == u32::from(b'_') => {}
            _ => return false,
        }
    }

    true
}

fn is_valid_var_name_ascii(var_name: &[u8]) -> bool {
    let Some(&first) = var_name.first() else {
        return false;
    };
    match first {
        b'=' | b'0'..=b'9' => return false,
        b'a'..=b'z' | b'A'..=b'Z' | b'_' => {
            if var_name.len() == 1 {
                return true;
            }
        }
        _ => return false,
    }
    for &c in var_name {
        match c {
            b'0'..=b'9' | b'a'..=b'z' | b'A'..=b'Z' | b'_' => {}
            _ => return false,
        }
    }
    true
}

// A `stderr_mutex` is only
// used by the `Test` namespace's debug-dump path (gated to `bun_runtime`), so
// the lower-tier parser crate omits it.

pub(crate) fn has_eq_sign(str: &[u8]) -> Option<u32> {
    if is_all_ascii(str) {
        return strings::index_of_char(str, b'=');
    }

    // TODO actually i think that this can also use the simd stuff
    let iter = CodepointIterator::init(str);
    let mut cursor = CodepointCursor::default();
    while iter.next(&mut cursor) {
        if cursor.c as u32 == u32::from(b'=') {
            return Some(cursor.i);
        }
    }

    None
}

#[inline]
fn is_all_ascii(s: &[u8]) -> bool {
    bun_core::is_all_ascii(s)
}

// ───────────────────────────── escaping ─────────────────────────────

/// Characters that need to be escaped
pub(crate) const SPECIAL_CHARS: [u8; 37] = [
    b'~',
    b'[',
    b']',
    b'#',
    b';',
    b'\n',
    b'\t',
    b'\r',
    b'*',
    b'?',
    b'{',
    b',',
    b'}',
    b'`',
    b'$',
    b'=',
    b'(',
    b')',
    b'0',
    b'1',
    b'2',
    b'3',
    b'4',
    b'5',
    b'6',
    b'7',
    b'8',
    b'9',
    b'|',
    b'>',
    b'<',
    b'&',
    b'\'',
    b'"',
    b' ',
    b'\\',
    SPECIAL_JS_CHAR,
];

// `bun_collections::IntegerBitSet<N>` is single-`usize`-backed (≤64 bits), so a
// 256-entry membership table is materialised as `[bool; 256]` instead — same
// O(1) byte-indexed lookup, const-evaluable.
pub(crate) struct ByteTable(pub(crate) [bool; 256]);
impl ByteTable {
    #[inline]
    const fn is_set(&self, idx: usize) -> bool {
        self.0[idx]
    }
}
pub(crate) const SPECIAL_CHARS_TABLE: ByteTable = {
    let mut table = [false; 256];
    let mut i = 0;
    while i < SPECIAL_CHARS.len() {
        table[SPECIAL_CHARS[i] as usize] = true;
        i += 1;
    }
    ByteTable(table)
};

/// Characters that need to be backslashed inside double quotes
pub(crate) const BACKSLASHABLE_CHARS: [u8; 4] = *b"$`\"\\";

#[must_use]
pub fn escape_bun_str<const ADD_QUOTES: bool>(bunstr: &BunString, outbuf: &mut Vec<u8>) -> bool {
    if bunstr.is_utf16() {
        let res = escape_utf16::<ADD_QUOTES>(bunstr.utf16(), outbuf);
        return !res.is_invalid;
    }
    if bunstr.is_utf8() {
        escape_8bit::<ADD_QUOTES, false>(bunstr.byte_slice(), outbuf);
        return true;
    }
    // Otherwise 8-bit (Latin-1/ASCII). `outbuf` is consumed as UTF-8, so
    // Latin-1 code units 0x80..=0xFF must be re-encoded, not copied verbatim.
    escape_8bit::<ADD_QUOTES, true>(bunstr.byte_slice(), outbuf);
    true
}

/// Escapes an 8-bit byte string into UTF-8 output. `LATIN1` selects how bytes
/// >= 0x80 are interpreted: Latin-1 code units (re-encoded as 2-byte UTF-8) or
/// bytes of an already-UTF-8 string (copied verbatim).
pub fn escape_8bit<const ADD_QUOTES: bool, const LATIN1: bool>(str: &[u8], outbuf: &mut Vec<u8>) {
    outbuf.reserve(str.len());

    if ADD_QUOTES {
        outbuf.push(b'"');
    }

    'outer: for &c in str {
        for &spc in &BACKSLASHABLE_CHARS {
            if spc == c {
                outbuf.extend_from_slice(&[b'\\', c]);
                continue 'outer;
            }
        }
        if c == SPECIAL_JS_CHAR {
            outbuf.extend_from_slice(&[SPECIAL_JS_CHAR, b'"', b'"']);
            continue;
        }
        if LATIN1 && c >= 0x80 {
            outbuf.extend_from_slice(&[0xC0 | (c >> 6), 0x80 | (c & 0x3F)]);
            continue;
        }
        outbuf.push(c);
    }

    if ADD_QUOTES {
        outbuf.push(b'"');
    }
}

pub(crate) struct EscapeUtf16Result {
    pub(crate) is_invalid: bool,
}

#[must_use]
pub(crate) fn escape_utf16<const ADD_QUOTES: bool>(
    str: &[u16],
    outbuf: &mut Vec<u8>,
) -> EscapeUtf16Result {
    if ADD_QUOTES {
        outbuf.push(b'"');
    }

    let non_ascii = bun_core::strings::first_non_ascii16(str).unwrap_or(0);
    let mut cp_buf = [0u8; 4];

    let mut i: usize = 0;
    'outer: while i < str.len() {
        let char: u32 = 'brk: {
            if i < non_ascii as usize {
                let c = str[i];
                i += 1;
                break 'brk c as u32;
            }
            // `utf16_codepoint` never reports `failed()`,
            // so an `is_invalid` early-return would be dead; use the non-FFFD variant.
            let ret = strings::utf16_codepoint(&str[i..]);
            i += ret.len as usize;
            ret.code_point
        };

        for &bchar in &BACKSLASHABLE_CHARS {
            if bchar as u32 == char {
                outbuf.extend_from_slice(&[b'\\', char as u8]);
                continue 'outer;
            }
        }

        if char == u32::from(SPECIAL_JS_CHAR) {
            outbuf.extend_from_slice(&[SPECIAL_JS_CHAR, b'"', b'"']);
            continue;
        }

        let len = bun_core::encode_wtf8_rune(&mut cp_buf, char);
        outbuf.extend_from_slice(&cp_buf[..len]);
    }
    if ADD_QUOTES {
        outbuf.push(b'"');
    }
    EscapeUtf16Result { is_invalid: false }
}

pub fn needs_escape_bunstr(bunstr: &BunString) -> bool {
    if bunstr.is_utf16() {
        return needs_escape_utf16(bunstr.utf16());
    }
    // Otherwise is utf-8, ascii, or latin-1
    needs_escape_utf8_ascii_latin1(bunstr.byte_slice())
}

pub(crate) fn needs_escape_utf16(str: &[u16]) -> bool {
    if str.is_empty() {
        return true;
    }
    for &codeunit in str {
        if codeunit < 0xff && SPECIAL_CHARS_TABLE.is_set(codeunit as usize) {
            return true;
        }
    }
    false
}

/// Checks for the presence of any char from `SPECIAL_CHARS` in `str`. This
/// indicates the *possibility* that the string must be escaped, so it can have
/// false positives, but it is faster than running the shell lexer through the
/// input string for a more correct implementation. An empty string always
/// needs escaping: quoting is the only way it becomes a shell word at all.
pub fn needs_escape_utf8_ascii_latin1(str: &[u8]) -> bool {
    if str.is_empty() {
        return true;
    }
    for &c in str {
        if SPECIAL_CHARS_TABLE.is_set(c as usize) {
            return true;
        }
    }
    false
}

pub fn is_if_clause_keyword_bunstr(bunstr: &BunString) -> bool {
    use IfClauseTok::{Elif, Else, Fi, If, Then};
    [If, Else, Elif, Then, Fi]
        .iter()
        .any(|&kw| bunstr.eq_ascii(<&'static str>::from(kw).as_bytes()))
}

// ───────────────────────────── SmolList ─────────────────────────────

/// A list that holds one item inline, and more than one in the arena.
pub enum SmolList<'a, T> {
    Inlined(Option<T>),
    Heap(Vec<T, &'a Bump>),
}

impl<'a, T> SmolList<'a, T> {
    const EMPTY: Self = SmolList::Inlined(None);

    fn append(&mut self, new: T, bump: &'a Bump) {
        match self {
            SmolList::Inlined(inlined) => match inlined.take() {
                None => *inlined = Some(new),
                Some(first) => {
                    let mut heap = Vec::with_capacity_in(2, bump);
                    heap.extend([first, new]);
                    *self = SmolList::Heap(heap);
                }
            },
            SmolList::Heap(heap) => heap.push(new),
        }
    }
}

impl<T> core::ops::Deref for SmolList<'_, T> {
    type Target = [T];

    #[inline]
    fn deref(&self) -> &[T] {
        match self {
            SmolList::Inlined(inlined) => inlined.as_slice(),
            SmolList::Heap(heap) => heap,
        }
    }
}
