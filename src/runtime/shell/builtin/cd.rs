//! Some additional behaviour beyond basic `cd <dir>`:
//! - `cd` by itself or `cd ~` will always put the user in their home directory.
//! - `cd -` will put the user in the previous directory

use bstr::BStr;
use bun_sys::E;

use crate::shell::builtin::{Arg, Builtin, IoKind, Kind};
use crate::shell::interpreter::{Interpreter, NodeId};
use crate::shell::yield_::Yield;

pub(crate) fn start(interp: &mut Interpreter, cmd: NodeId, args: &[Arg]) -> Yield {
    let shell = Builtin::shell_mut(interp, cmd);
    let home;
    let (result, dir) = match args {
        [] => {
            home = shell.get_homedir().to_vec();
            if home.is_empty() {
                return Builtin::fail(interp, cmd, format_args!("HOME not set\n"));
            }
            (shell.change_cwd(&home), &home[..])
        }
        // Still the one that was tried if this fails.
        [dir] if dir == b"-" => (shell.change_prev_cwd(), shell.prev_cwd()),
        [dir] => (shell.change_cwd(dir), &dir[..]),
        _ => return Builtin::fail(interp, cmd, format_args!("too many arguments\n")),
    };
    let Err(err) = result else {
        return Builtin::done(interp, cmd, 0);
    };
    let dir = BStr::new(dir);
    let message = match err.get_errno() {
        E::ENOTDIR | E::ENOENT => Kind::Cd.message(format_args!("not a directory: {dir}\n")),
        E::ENAMETOOLONG => Kind::Cd.message(format_args!("file name too long\n")),
        _ => {
            let words = BStr::new(err.msg().unwrap_or_else(|| err.name()));
            Kind::Cd.message(format_args!("{words}: {dir}\n"))
        }
    };
    Builtin::finish(interp, cmd, IoKind::Stderr, &message, 1)
}
