//! What each `node:fs` call needs under `--permission`.

use core::any::Any;

use bun_jsc::{JSGlobalObject, JSValue, JsResult};
use bun_sys::permission::required_open_scopes;

use crate::node::PathLike;
use crate::node::fs::{FsArgument, NodeFSFunctionEnum as Function, args};
use crate::permission::{Denial, Scope};

const READ: &[Scope] = &[Scope::FileSystemRead];
const WRITE: &[Scope] = &[Scope::FileSystemWrite];
const READ_WRITE: &[Scope] = &[Scope::FileSystemRead, Scope::FileSystemWrite];

/// What a call is not granted, in the order Node asks.
pub(crate) struct Denials(Vec<Denial>);

impl Denials {
    #[cold]
    #[inline(never)]
    pub(crate) fn for_call<A: FsArgument + 'static>(function: Function, args: &A) -> Denials {
        bun_removable_features::removable_definition!(Tools, Self::for_call::<A>);
        Self::for_function(function, args.paths(), open_flags(args))
    }

    #[cold]
    #[inline(never)]
    fn for_function(
        function: Function,
        [first, second]: [Option<&PathLike<'_>>; 2],
        open_flags: Option<i32>,
    ) -> Denials {
        let needs = |first_scopes, second_scopes| {
            Self::for_paths([(first, first_scopes), (second, second_scopes)])
        };
        let disabled = |message| Denials(vec![Denial::disabled(message)]);
        const FCHMOD: &str = "fchmod API is disabled when Permission Model is enabled.";
        match function {
            Function::Close
            | Function::Fstat
            | Function::Ftruncate
            | Function::Read
            | Function::Readv
            | Function::Write
            | Function::Writev => Denials(Vec::new()),
            Function::Fchmod => disabled(FCHMOD),
            // `open` and then `fchmod` in Node.
            Function::Lchmod => {
                let mut denials = needs(WRITE, &[]);
                denials.0.push(Denial::disabled(FCHMOD));
                denials
            }
            Function::Fchown => {
                disabled("fchown API is disabled when Permission Model is enabled.")
            }
            Function::Fdatasync => {
                disabled("fdatasync API is disabled when Permission Model is enabled.")
            }
            Function::Fsync => disabled("fsync API is disabled when Permission Model is enabled."),
            Function::Futimes => {
                disabled("futimes API is disabled when Permission Model is enabled.")
            }
            Function::Access
            | Function::Exists
            | Function::Readdir
            | Function::Readlink
            | Function::Realpath
            | Function::Stat
            | Function::Statfs => needs(READ, &[]),
            Function::RealpathNonNative => {
                let resolved = first.map(|path| crate::permission::resolve(path.slice()));
                Denials(Vec::from_iter(resolved.and_then(|path| {
                    Denial::for_resource(Scope::FileSystemRead, &path)
                })))
            }
            Function::Lstat => {
                let denial = first.and_then(|path| {
                    Denial::for_named_resource(
                        Scope::FileSystemRead,
                        path.slice(),
                        path.as_written(),
                    )
                });
                Denials(Vec::from_iter(denial.map(Denial::with_library_wording)))
            }
            Function::Chmod
            | Function::Chown
            | Function::Lchown
            | Function::Lutimes
            | Function::Mkdir
            | Function::Rm
            | Function::Rmdir
            | Function::Unlink
            | Function::Utimes => needs(WRITE, &[]),
            Function::Truncate => needs(READ_WRITE, &[]),
            Function::Mkdtemp => {
                let template = |prefix: &[u8]| [prefix, b"XXXXXX"].concat();
                Denials(Vec::from_iter(first.and_then(|prefix| {
                    let (used, written) = (template(prefix.slice()), template(prefix.as_written()));
                    Denial::for_named_resource(Scope::FileSystemWrite, &used, &written)
                })))
            }
            Function::Link | Function::Rename => needs(READ_WRITE, WRITE),
            Function::CopyFile => needs(READ, WRITE),
            Function::Symlink => {
                let message = "fs.symlink API requires full fs.read and fs.write permissions.";
                let denial = Denial::for_resource(Scope::FileSystem, b"");
                Denials(Vec::from_iter(denial.map(|it| it.with_message(message))))
            }
            Function::AppendFile | Function::Open | Function::ReadFile | Function::WriteFile => {
                needs(open_flags.map_or(READ_WRITE, required_open_scopes), &[])
            }
        }
    }

    #[cold]
    pub(crate) fn for_cp(args: &args::Cp<'static>) -> Denials {
        Self::for_paths([(Some(&args.src), READ), (Some(&args.dest), WRITE)])
    }

    fn for_paths<const N: usize>(paths: [(Option<&PathLike<'_>>, &[Scope]); N]) -> Denials {
        let mut denials = Vec::new();
        for (path, scopes) in paths {
            let Some(path) = path else { continue };
            let name = bun_sys::permission::namespaced(path.as_written());
            denials.extend(
                (scopes.iter())
                    .filter_map(|&scope| Denial::for_named_resource(scope, path.slice(), &name)),
            );
        }
        Denials(denials)
    }

    /// For `readdir`, `watch` and `watchFile`.
    #[inline]
    pub(crate) fn for_read(path: &PathLike<'_>) -> Denials {
        if !crate::permission::is_enabled() {
            return Denials(Vec::new());
        }
        Self::for_paths([(Some(path), READ)])
    }

    pub(crate) fn blocks_call(&self) -> bool {
        self.0.iter().any(Denial::blocks_call)
    }

    /// Runs JavaScript. Returns the error of the call, if it does not go ahead.
    pub(crate) fn report(&self, global: &JSGlobalObject) -> JsResult<Option<JSValue>> {
        for denial in &self.0 {
            if let Some(error) = denial.report(global)? {
                return Ok(Some(error));
            }
        }
        Ok(None)
    }

    pub(crate) fn throw(&self, global: &JSGlobalObject) -> JsResult<()> {
        self.0.iter().try_for_each(|denial| denial.throw(global))
    }
}

/// Whether the callback form throws too.
pub(crate) fn is_checked_before_scheduling(function: Function) -> bool {
    matches!(
        function,
        Function::Chmod
            | Function::Lutimes
            | Function::Mkdir
            | Function::Readlink
            | Function::Rmdir
            | Function::Utimes
    )
}

fn open_flags(args: &dyn Any) -> Option<i32> {
    let flags = if let Some(args) = args.downcast_ref::<args::Open<'static>>() {
        args.flags
    } else if let Some(args) = args.downcast_ref::<args::ReadFile<'static>>() {
        args.flag
    } else if let Some(args) = args.downcast_ref::<args::WriteFile<'static>>() {
        args.flag
    } else {
        args.downcast_ref::<args::AppendFile<'static>>()?.0.flag
    };
    Some(flags.as_int())
}
