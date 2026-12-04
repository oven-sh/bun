//! A Python module is bundled as JavaScript that loads it. See `src/runtime/python/lib/_bun_build.py`.

use bun_ast::{Loc, Log};
use bun_spawn::process::sync::{Options, SyncStdio, spawn};

fn run(arguments: &[&[u8]], log: &mut Log) -> Option<Vec<u8>> {
    let command: [&[u8]; 5] = [
        bun_core::self_exe_path().ok()?.as_bytes(),
        b"python",
        b"-P",
        b"-m",
        b"_bun_build",
    ];
    // SAFETY: what `spawn` counts on when the child inherits the environment.
    let inherited = unsafe { bun_sys::environ() }.iter().copied().map(Some);
    let mut environment: Vec<_> = inherited.chain([Some(c"BUN_BE_BUN=1".into())]).collect();
    let result = spawn(&Options {
        envp: Some(bun_core::CStrList::from_unterminated(&mut environment)),
        stdout: SyncStdio::Buffer,
        stderr: SyncStdio::Buffer,
        argv: (command.iter().chain(arguments).map(|it| Box::from(*it))).collect(),
        ..Default::default()
    });
    let message = match result {
        Ok(Ok(result)) if result.is_ok() => return Some(result.stdout),
        Ok(Ok(result)) => result.stderr,
        _ => b"Failed to start Python".to_vec(),
    };
    let message = bstr::BStr::new(message.trim_ascii());
    log.add_error_fmt(None, Loc::EMPTY, format_args!("{message}"));
    None
}

/// `module` is a path, or starts with `python:`.
pub(crate) fn stub(
    root: &[u8],
    module: &[u8],
    is_entry_point: bool,
    log: &mut Log,
) -> Option<Vec<u8>> {
    let is_main = [b'0' + u8::from(is_entry_point)];
    run(&[b"stub", root, module, &is_main], log)
}

pub(crate) fn machine_code(root: &[u8], modules: &[Vec<u8>], log: &mut Log) -> Option<Vec<u8>> {
    let modules = modules.iter().map(Vec::as_slice);
    let arguments: Vec<_> = [b"code", root].into_iter().chain(modules).collect();
    run(&arguments, log)
}
