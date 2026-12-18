//! What the commands of a Makefile leave to `sh`, `ln`, `cp` and `touch`.

use bun_core::{ZStr, strings, zstr};
use bun_paths::Path;
use bun_sys::{E, File, Maybe, Mode, O};

use crate::error::{Error, Result};
use crate::host::{Exit, Host, Invocation, Streams, Variable, realpath, remove_file, write_file};
use crate::shell;

pub(crate) const SH: &ZStr = if cfg!(target_os = "android") {
    zstr!("/system/bin/sh")
} else {
    zstr!("/bin/sh")
};

/// MAX_ARG_STRLEN of Linux, which counts the NUL.
const MAX_ARGUMENT_BYTES: usize = 128 * 1024;

/// `sh` has a meaning of its own for words like `command` and `a=b`, and a package that is not trusted can put
/// programs of these names on the PATH.
fn is_program_in_every_shell(name: &[u8]) -> bool {
    const PROGRAMS: [&[u8]; 9] = [
        b"ar", b"cc", b"ccache", b"clang", b"gcc", b"libtool", b"node", b"python", b"python3",
    ];
    PROGRAMS.contains(&name)
        || (strings::index_of_any(name, b"/-+").is_some() && !strings::contains_char(name, b'='))
}

impl Host {
    /// `None` if it takes `sh` to run `command`.
    fn run_without_sh(
        &self,
        command: &[u8],
        cwd: &[u8],
        streams: Streams,
        exported: &[Variable],
    ) -> Option<Result<(Exit, Vec<u8>)>> {
        let argv = shell::simple_command(command)?;
        let name = argv.first().filter(|it| is_program_in_every_shell(it))?;
        match self.invoke(&Invocation {
            program: &self.which(name, cwd)?,
            argv: &Vec::from_iter(argv.iter().map(Vec::as_slice)),
            cwd,
            streams,
            exported,
        }) {
            // `sh` runs a script that has no `#!`, and has the usual words for the other cases.
            Err(Error::Sys(err)) if err.syscall == bun_sys::Tag::posix_spawn => None,
            result => Some(result),
        }
    }

    /// Python's `subprocess.run(argv)`.
    pub(crate) fn capture(
        &self,
        program: &ZStr,
        argv: &[&[u8]],
        cwd: &[u8],
    ) -> Result<(Exit, Vec<u8>)> {
        self.run(program, argv, cwd, Streams::CaptureStdout)
    }

    /// Python's `subprocess.run(command, shell=True)`.
    pub(crate) fn capture_shell(&self, command: &[u8], cwd: &[u8]) -> Result<(Exit, Vec<u8>)> {
        let streams = Streams::CaptureStdout;
        (self.run_without_sh(command, cwd, streams, &[]))
            .unwrap_or_else(|| self.run(SH, &[SH.as_bytes(), b"-c", command], cwd, streams))
    }

    /// `sh -c command`. A command that is too long for that goes into `script`.
    pub(crate) fn run_shell(
        &self,
        command: &[u8],
        cwd: &[u8],
        exported: &[Variable],
        script: &ZStr,
    ) -> Result<Exit> {
        let streams = Streams::Show;
        if let Some(result) = self.run_without_sh(command, cwd, streams, exported) {
            return Ok(result?.0);
        }
        let argv: &[&[u8]] = if command.len() >= MAX_ARGUMENT_BYTES {
            write_file(script, command)?;
            &[SH, script]
        } else {
            &[SH, b"-c", command]
        };
        let (exit, _) = self.invoke(&Invocation {
            program: SH,
            argv,
            cwd,
            streams,
            exported,
        })?;
        Ok(exit)
    }
}

pub(crate) fn touch(path: &ZStr) -> Maybe<()> {
    let now = || bun_sys::TimeLike {
        sec: 0,
        nsec: bun_sys::UTIME_NOW,
    };
    match bun_sys::utimens(path, now(), now()) {
        Err(err) if err.get_errno() == E::ENOENT => {
            File::open(path, O::WRONLY | O::CREAT | O::CLOEXEC, 0o666).map(drop)
        }
        result => result,
    }
}

/// `ln -f from to || (rm -rf to && cp -af from to)`, but it does not remove `from`.
pub(crate) fn link_or_copy(from: &ZStr, to: &ZStr) -> Maybe<()> {
    let refused = |errno, path: &[u8]| {
        bun_sys::Error::from_code(errno, bun_sys::Tag::copyfile).with_path(path)
    };
    let identity = |path: &ZStr| bun_sys::lstat(path).map(|stat| (stat.st_dev, stat.st_ino));
    let is_same = |a: &ZStr, b: &ZStr| identity(a).is_ok_and(|a| identity(b).is_ok_and(|b| a == b));
    if bun_sys::Dir::open(to).is_ok() && !bun_sys::S::ISDIR(bun_sys::lstat(from)?.st_mode as Mode) {
        let inside = Path::from_parts(&[to, bun_paths::basename(from)]);
        let link = || remove_file(&inside).and_then(|()| bun_sys::link(from, &inside));
        if is_same(from, &inside) || link().is_ok() {
            return Ok(());
        }
    }
    // As `rm` does.
    if matches!(bun_paths::basename(to), b"" | b"." | b"..") {
        return Err(refused(E::EINVAL, to));
    }
    if is_same(from, to) {
        return Ok(());
    }
    let parent = realpath(&Path::from(bun_paths::dirname_or_root(from)))?;
    if bun_paths::ancestors(&parent).any(|ancestor| is_same(&Path::from(ancestor), to)) {
        return Err(refused(E::EINVAL, to));
    }
    bun_sys::delete_tree_absolute(to)?;
    if bun_sys::link(from, to).is_ok() {
        return Ok(());
    }

    let mut pending = vec![(Path::from(from), Path::from(to))];
    let mut directories = Vec::new();
    let mut copy_of_root = None;
    while let Some((from, to)) = pending.pop() {
        let stat = bun_sys::lstat(&from)?;
        if bun_sys::S::ISDIR(stat.st_mode as Mode) {
            // Into itself.
            if copy_of_root == Some((stat.st_dev, stat.st_ino)) {
                return Err(refused(E::EINVAL, &from));
            }
            let mut entries = bun_sys::dir_iterator::iterate_owned(bun_sys::Dir::open(&from)?);
            while let Some(entry) = entries.next()? {
                let name = entry.name.slice_u8();
                pending.push((
                    Path::from_parts(&[&from, name]),
                    Path::from_parts(&[&to, name]),
                ));
            }
            bun_sys::mkdir(&to, 0o700)?;
            copy_of_root = copy_of_root.or_else(|| identity(&to).ok());
            directories.push((to, stat));
            continue;
        }
        if bun_sys::S::ISLNK(stat.st_mode as Mode) {
            let mut buffer = bun_paths::path_buffer_pool::get();
            let len = bun_sys::readlink(&from, &mut buffer[..])?;
            bun_sys::symlink(&Path::from(&buffer[..len]), &to)?;
        } else if bun_sys::S::ISREG(stat.st_mode as Mode) {
            let source = File::open(&from, O::RDONLY | O::CLOEXEC, 0)?;
            let copy = File::open(&to, O::WRONLY | O::CREAT | O::EXCL | O::CLOEXEC, 0o600)?;
            bun_sys::copy_file(source.fd(), copy.fd())?;
        } else {
            return Err(refused(E::ENOTSUP, &from));
        }
        copy_mode_and_time(&to, &stat)?;
    }
    (directories.iter().rev()).try_for_each(|(to, stat)| copy_mode_and_time(to, stat))
}

fn copy_mode_and_time(to: &ZStr, from: &bun_sys::Stat) -> Maybe<()> {
    let time = |time: bun_core::Timespec| bun_sys::TimeLike {
        sec: time.sec,
        nsec: time.nsec,
    };
    if !bun_sys::S::ISLNK(from.st_mode as Mode) {
        // Not setuid and setgid, because the owner is not copied.
        bun_sys::chmod(to, from.st_mode as Mode & 0o1777)?;
    }
    let (atime, mtime) = (bun_sys::stat_atime(from), bun_sys::stat_mtime(from));
    bun_sys::lutimens(to, time(atime), time(mtime))
}
