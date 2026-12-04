//! `sys.base_prefix`: a directory with what has to be on the disk, such as a `python` command and `site-packages`.

use bun_core::{ZBox, ZStr, env_var, strings, zstr};
use bun_paths::Path;
use bun_sys::{Dir, Fd, File, O};

/// A link to this executable, whose name makes it behave like `python`.
const LINK: &ZStr = zstr!("libexec/python3.15");
const COMMAND: &ZStr = zstr!("bin/python3.15");

const SCRIPTS: [(&[&[u8]], &[u8]); 4] = [
    (
        &[b"libexec/compile"],
        b" -IS\nfrom _compile import main\nmain()\n",
    ),
    (
        &[b"bin/pydoc3", b"bin/pydoc3.15"],
        b"\nimport pydoc\nif __name__ == '__main__':\n    pydoc.cli()\n",
    ),
    (
        &[b"bin/idle3", b"bin/idle3.15"],
        b"\nfrom idlelib.pyshell import main\nif __name__ == '__main__':\n    main()\n",
    ),
    (
        &[b"bin/python3-config", b"bin/python3.15-config"],
        b"\nimport sysconfig\nwith open(sysconfig.get_config_var('LIBPL') + '/python-config.py') as file:\n    exec(file.read())\n",
    ),
];

/// Programs resolve the links in `sys.executable`, and copy it.
#[cfg(target_os = "linux")]
fn create_command(draft: &Dir, installation: &[u8]) -> bun_sys::Maybe<()> {
    unsafe extern "C" {
        static bun_python_launcher: u8;
        static bun_python_launcher_end: u8;
    }
    // Runs the programs that `python3-config --embed` links.
    const HOST: &ZStr = zstr!("libexec/python-host");
    let start = &raw const bun_python_launcher;
    let len = (&raw const bun_python_launcher_end).addr() - start.addr();
    // SAFETY: library.S puts the program between the two symbols.
    let program = unsafe { core::slice::from_raw_parts(start, len) };
    for (name, target) in [(COMMAND, LINK), (zstr!("libexec/loader"), HOST)] {
        let mut contents = [program, installation, b"/", target.as_bytes()].concat();
        contents.resize(len + bun_paths::MAX_PATH_BYTES, 0);
        File::openat(draft, name.as_bytes(), O::WRONLY | O::CREAT, 0o755)?.write_all(&contents)?;
    }
    bun_sys::symlinkat(zstr!("python3.15"), draft, HOST)?;
    // SAFETY: the path is a C string.
    if unsafe { libc::faccessat(draft.fd().native(), COMMAND.as_ptr(), libc::X_OK, 0) } == 0 {
        return Ok(());
    }
    bun_sys::unlinkat(draft, COMMAND)?;
    bun_sys::symlinkat(zstr!("../libexec/python3.15"), draft, COMMAND)
}

#[cfg(not(target_os = "linux"))]
fn create_command(draft: &Dir, _: &[u8]) -> bun_sys::Maybe<()> {
    bun_sys::symlinkat(zstr!("../libexec/python3.15"), draft, COMMAND)
}

fn create(installation: &[u8], executable: &ZStr) -> bun_sys::Maybe<()> {
    let suffix = format!(".{}", std::process::id());
    let path = ZBox::from_vec([installation, suffix.as_bytes()].concat());
    let created = (|| {
        bun_sys::mkdir_recursive(path.as_bytes())?;
        let draft = Dir::open(path.as_bytes())?;
        for name in ["bin", "libexec", "include", "lib/python3.15/site-packages"] {
            bun_sys::mkdir_recursive_at_mode(draft.fd(), name.as_bytes(), 0o755)?;
        }
        bun_sys::symlinkat(executable, &draft, LINK)?;
        create_command(&draft, installation)?;
        for alias in [zstr!("bin/python3"), zstr!("bin/python")] {
            bun_sys::symlinkat(zstr!("python3.15"), &draft, alias)?;
        }
        for (names, program) in SCRIPTS {
            let text = [b"#!", installation, b"/bin/python3.15", program].concat();
            for name in names {
                File::openat(&draft, name, O::WRONLY | O::CREAT, 0o755)?.write_all(&text)?;
            }
        }
        bun_sys::rename(&path, &ZBox::from_bytes(installation))
    })();
    if created.is_err() {
        let _ = bun_sys::delete_tree_absolute(path.as_bytes());
    }
    created
}

/// Where the command is a link, a virtual environment may have a copy of this executable.
pub(super) fn run_original() -> Option<()> {
    let copy = bun_core::self_exe_path().ok()?.as_bytes();
    bun_paths::basename(copy).strip_prefix(b"python")?;
    let settings = File::read_from(Fd::cwd(), &Path::join(&[copy, b"../../pyvenv.cfg"])).ok()?;
    let home = strings::split(&settings, b"\n").find_map(|line| line.strip_prefix(b"home = "))?;
    let argv = bun_core::argv();
    let arguments = (0..).map_while(|i| argv.get(i)).map(ZStr::as_ptr);
    let arguments: Vec<_> = arguments.chain([core::ptr::null()]).collect();
    // SAFETY: C strings, and a null pointer at the end.
    unsafe {
        libc::execv(
            Path::join(&[home, b"..", LINK]).as_ptr(),
            arguments.as_ptr(),
        )
    };
    None
}

/// `started_as` is the path that the system was asked to execute.
pub(super) fn find_or_create(started_as: &[u8]) -> Option<Vec<u8>> {
    for path in super::links_from(started_as) {
        if let Some([installation @ .., b'/']) = path.strip_suffix(LINK.as_bytes())
            && installation.starts_with(b"/")
        {
            return Some(installation.to_vec());
        }
    }
    let executable = bun_core::self_exe_path().ok()?;
    let name = format!("/python/{:016x}", bun_wyhash::hash(executable.as_bytes()));
    let in_directory = |parent: &[u8]| {
        let installation = [parent, name.as_bytes()].concat();
        let link = ZBox::from_vec([&installation[..], b"/", LINK.as_bytes()].concat());
        // Another process may be the first to create it.
        let exists = || bun_sys::exists_at(Fd::cwd(), &link);
        let is_usable = parent.starts_with(b"/")
            && (exists() || create(&installation, executable).is_ok() || exists());
        is_usable.then_some(installation)
    };
    (env_var::BUN_INSTALL.get().and_then(in_directory))
        .or_else(|| in_directory(&[env_var::HOME.get()?, b"/.bun"].concat()))
        .or_else(|| in_directory(bun_install::RunCommand::private_shim_dir()?))
}
