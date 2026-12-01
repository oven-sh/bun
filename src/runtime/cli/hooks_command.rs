//! `bun hooks` puts a small script into git's hooks directory for each hook in `[hooks]` of bunfig.toml. The script
//! calls `bun hooks run <hook>`, which runs the hook's commands like package.json scripts. `bun install` does the same
//! as `bun hooks install`.

use std::io::Write as _;

use bstr::BStr;
use bun_ast::{Expr, ExprData, Loc};
use bun_core::{Global, Output, ZStr, env_var, strings};
use bun_lint_driver::git;
use bun_paths::Path;
use bun_sys::{Fd, FdDirExt as _, File};

use super::check_command::working_directory;
use super::command::{ContextData, Tag};
use super::lint_command::{bunfig_before, run_git};
use super::run_command::RunCommand;

pub(crate) struct HooksCommand;

/// The hooks of githooks(5).
const NAMES: &[&[u8]] = &[
    b"applypatch-msg",
    b"pre-applypatch",
    b"post-applypatch",
    b"pre-commit",
    b"pre-merge-commit",
    b"prepare-commit-msg",
    b"commit-msg",
    b"post-commit",
    b"pre-rebase",
    b"post-checkout",
    b"post-merge",
    b"pre-push",
    b"pre-receive",
    b"update",
    b"proc-receive",
    b"post-receive",
    b"post-update",
    b"reference-transaction",
    b"push-to-checkout",
    b"pre-auto-gc",
    b"post-rewrite",
    b"sendemail-validate",
    b"fsmonitor-watchman",
    b"p4-changelist",
    b"p4-prepare-changelist",
    b"p4-post-changelist",
    b"p4-pre-submit",
    b"post-index-change",
];

/// Bun replaces and removes only the hooks that contain this line. Changing it orphans the hooks older Bun wrote.
const MARK: &[u8] = b"# Written by bun hooks from [hooks] in bunfig.toml";

const USAGE: &str = "Usage: bun hooks <install [--force] | uninstall | run <hook> [...args]>";

struct Hook {
    name: &'static [u8],
    commands: Vec<Vec<u8>>,
}

/// What `install` changed.
#[derive(Default)]
struct Changes {
    written: Vec<&'static [u8]>,
    removed: Vec<&'static [u8]>,
    /// Hooks in `[hooks]` that are already there and weren't written by Bun.
    kept: Vec<&'static [u8]>,
    directory: Vec<u8>,
}

impl HooksCommand {
    /// `args` is everything after `hooks`.
    pub(crate) fn exec(ctx: &mut ContextData, args: &[&ZStr]) -> crate::Result<()> {
        let args: Vec<&[u8]> = args.iter().map(|arg| arg.as_bytes()).collect();
        // `--no-script` is handled by `script_or_command`.
        let mut words = args.iter().copied().filter(|arg| *arg != b"--no-script");
        match words.next() {
            Some(b"run") => {
                let Some(name) = words.next() else {
                    usage_error("bun hooks run needs the name of a hook");
                };
                let rest: Vec<&[u8]> = words.collect();
                run(ctx, name, &rest)
            }
            Some(b"install") => {
                let force = match (words.next(), words.next()) {
                    (None, _) => false,
                    (Some(b"--force"), None) => true,
                    (Some(b"--force"), Some(other)) | (Some(other), _) => unknown_argument(other),
                };
                let hooks = read_hooks(ctx);
                if hooks.is_empty() {
                    Output::err_generic("bunfig.toml has no [hooks]", ());
                    Global::exit(1);
                }
                let location = locate().unwrap_or_else(|message| fail(&message));
                let changes =
                    install(&hooks, force, location).unwrap_or_else(|message| fail(&message));
                report(&changes);
                if !changes.kept.is_empty() {
                    Global::exit(1);
                }
                Ok(())
            }
            Some(b"uninstall") => {
                if let Some(other) = words.next() {
                    unknown_argument(other);
                }
                let location = locate().unwrap_or_else(|message| fail(&message));
                let changes =
                    install(&[], false, location).unwrap_or_else(|message| fail(&message));
                report(&changes);
                Ok(())
            }
            Some(b"--help" | b"-h") | None => {
                super::command::tag_print_help(Tag::HooksCommand, false);
                Ok(())
            }
            Some(other) => unknown_argument(other),
        }
    }

    /// After `bun install` in the working directory. Without `[hooks]` or outside a git repository this does nothing.
    pub(crate) fn exec_after_install(ctx: &mut ContextData) {
        if is_turned_off() {
            return;
        }
        let hooks = read_hooks(ctx);
        if hooks.is_empty() {
            return;
        }
        // Outside a git repository there is nothing to install into, as in a package's tarball.
        let Ok(location) = locate() else {
            return;
        };
        match install(&hooks, false, location) {
            Ok(changes) => report(&changes),
            Err(message) => bun_core::warn!("{}", BStr::new(&message)),
        }
    }
}

fn is_turned_off() -> bool {
    env_var::BUN_HOOKS.get() == Some(b"0")
}

fn usage_error(message: &str) -> ! {
    Output::err_generic("{}", (message,));
    bun_core::note!("{}", USAGE);
    Global::exit(1);
}

fn unknown_argument(argument: &[u8]) -> ! {
    Output::err_generic("Unknown argument \"{}\"", (BStr::new(argument),));
    bun_core::note!("{}", USAGE);
    Global::exit(1);
}

fn fail(message: &[u8]) -> ! {
    Output::err_generic("{}", (BStr::new(strings::trim(message, b" \r\n")),));
    Global::exit(1);
}

/// Reads `[hooks]` from the bunfig.toml in the working directory, or from the file that `--config` names.
fn read_hooks(ctx: &mut ContextData) -> Vec<Hook> {
    let mut hooks = Vec::new();
    let mut read = |file: &Expr| -> Result<(), (Loc, Vec<u8>)> {
        hooks = hooks_of(file)?;
        Ok(())
    };
    let config = bunfig_before(b"hooks");
    if let Err(err) =
        bun_bunfig::load_config_for_tool(Tag::HooksCommand, config, ctx, Some(&mut read))
    {
        Output::err(err, "failed to load bunfig", ());
        Global::exit(1);
    }
    hooks
}

/// Each key of `[hooks]` is a hook, and its value is a command or an array of commands.
fn hooks_of(file: &Expr) -> Result<Vec<Hook>, (Loc, Vec<u8>)> {
    let Some(section) = file.get(b"hooks") else {
        return Ok(Vec::new());
    };
    let ExprData::EObject(table) = &section.data else {
        return Err((section.loc, b"[hooks] must be a table".to_vec()));
    };
    let bump = bun_alloc::Arena::new();
    let mut hooks = Vec::new();
    for property in table.properties.iter() {
        let (Some(key), Some(value)) = (&property.key, &property.value) else {
            continue;
        };
        let given = key.as_string(&bump).unwrap_or_default();
        let Some(name) = NAMES.iter().copied().find(|name| *name == given) else {
            let message = format!("\"{}\" is not the name of a git hook", BStr::new(given));
            return Err((key.loc, message.into_bytes()));
        };
        let values = match &value.data {
            ExprData::EArray(array) => &array.items[..],
            _ => core::slice::from_ref(value),
        };
        let commands: Option<Vec<Vec<u8>>> = (values.iter())
            .map(|value| {
                value
                    .as_string(&bump)
                    .filter(|it| !strings::trim(it, b" \t\r\n").is_empty())
            })
            .map(|command| command.map(<[u8]>::to_vec))
            .collect();
        match commands {
            Some(commands) if !commands.is_empty() => hooks.push(Hook { name, commands }),
            _ => {
                return Err((
                    value.loc,
                    b"Expected a command or an array of commands".to_vec(),
                ));
            }
        }
    }
    Ok(hooks)
}

/// Where git looks for hooks, and the working directory relative to the top of the work tree, where git runs them.
fn locate() -> Result<(Vec<u8>, Vec<u8>), Vec<u8>> {
    let cwd = working_directory();
    let command = git::Command {
        args: &[b"rev-parse", b"--git-path", b"hooks", b"--show-prefix"],
        input: b"",
        cwd: &cwd,
    };
    let found = match run_git(&command) {
        Ok(found) if found.is_ok => found.stdout,
        Ok(found) => return Err(found.stderr),
        Err(git::NotRun::NotFound) => return Err(b"Cannot find git in PATH".to_vec()),
        Err(git::NotRun::Failed(why)) => return Err(why),
    };
    let (directory, prefix) = strings::split_once_char(&found, b'\n').unwrap_or((&found, b""));
    let directory = strings::trim(directory, b"\r");
    let prefix = strings::trim(prefix, b"\r\n");
    Ok((directory.to_vec(), prefix.to_vec()))
}

/// `'text'` for sh.
fn quoted(text: &[u8]) -> Vec<u8> {
    [
        &b"'"[..],
        &strings::replace_owned(text, b"'", b"'\\''"),
        b"'",
    ]
    .concat()
}

/// The script that git runs for `hook`. It starts where `bun install` ran, and runs this executable if it's still
/// there, because git clients that aren't started from a shell may have no `bun` in `PATH`.
fn script(hook: &[u8], prefix: &[u8]) -> Vec<u8> {
    let executable = bun_core::self_exe_path().map_or(&b"bun"[..], |it| it.as_bytes());
    // Git for Windows runs hooks with its own sh, which reads `\` as an escape.
    let executable = match cfg!(windows) {
        true => strings::replace_owned(executable, b"\\", b"/"),
        false => executable.to_vec(),
    };
    let mut text = Vec::new();
    let _ = writeln!(text, "#!/bin/sh\n{}", BStr::new(MARK));
    if !prefix.is_empty() {
        let _ = writeln!(text, "cd {} || exit 1", BStr::new(&quoted(prefix)));
    }
    let _ = writeln!(text, "bun={}", BStr::new(&quoted(&executable)));
    let _ = writeln!(text, "[ -x \"$bun\" ] || bun=bun");
    let _ = writeln!(
        text,
        "exec \"$bun\" --no-script hooks run {} \"$@\"",
        BStr::new(hook)
    );
    text
}

fn write_executable(path: &Path, text: &[u8]) -> bun_sys::Maybe<()> {
    let file = File::create(Fd::cwd(), path, true)?;
    file.write_all(text)?;
    #[cfg(unix)]
    bun_sys::fchmod(file.handle(), 0o755)?;
    Ok(())
}

/// Writes a script for each of `hooks`, and removes the scripts Bun wrote for the other hooks. A hook that Bun didn't
/// write is replaced only with `force`.
fn install(
    hooks: &[Hook],
    force: bool,
    (directory, prefix): (Vec<u8>, Vec<u8>),
) -> Result<Changes, Vec<u8>> {
    let mut changes = Changes::default();
    for name in NAMES.iter().copied() {
        let path = Path::from_parts(&[&directory, name]);
        let existing = File::read_from(Fd::cwd(), &path).ok();
        let is_ours = existing
            .as_deref()
            .is_some_and(|text| strings::contains(text, MARK));
        let Some(hook) = hooks.iter().find(|hook| hook.name == name) else {
            if is_ours {
                bun_sys::unlink(&path).map_err(|err| could_not("remove", &path, &err))?;
                changes.removed.push(name);
            }
            continue;
        };
        if existing.is_some() && !is_ours && !force {
            changes.kept.push(hook.name);
            continue;
        }
        let text = script(name, &prefix);
        if existing.as_deref() == Some(&text[..]) {
            continue;
        }
        if changes.written.is_empty() {
            Fd::cwd()
                .make_path(&directory)
                .map_err(|err| could_not("create", &directory, &err))?;
        }
        write_executable(&path, &text).map_err(|err| could_not("write", &path, &err))?;
        changes.written.push(name);
    }
    changes.directory = directory;
    Ok(changes)
}

fn could_not(what: &str, path: &[u8], err: &bun_sys::Error) -> Vec<u8> {
    format!(
        "Could not {what} {}: {}",
        BStr::new(path),
        BStr::new(err.name())
    )
    .into_bytes()
}

fn names(hooks: &[&[u8]]) -> String {
    let names: Vec<_> = hooks.iter().map(|it| BStr::new(*it).to_string()).collect();
    names.join(", ")
}

fn report(changes: &Changes) {
    let directory = BStr::new(&changes.directory);
    if !changes.written.is_empty() {
        bun_core::prettyln!(
            "<green>Installed<r> git hooks in {}: {}",
            directory,
            names(&changes.written)
        );
    }
    if !changes.removed.is_empty() {
        bun_core::prettyln!(
            "<green>Removed<r> git hooks from {}: {}",
            directory,
            names(&changes.removed)
        );
    }
    for name in &changes.kept {
        bun_core::warn!(
            "{}/{} was not written by Bun, so it was kept\n  Move its commands to [hooks] in bunfig.toml, then run <b>bun hooks install --force<r>",
            directory,
            BStr::new(*name),
        );
    }
    Output::flush();
}

/// Runs the commands of `name` in order, like package.json scripts. The first that fails ends the process with its
/// exit code. `arguments` are those git passed to the hook, and follow each command.
fn run(ctx: &mut ContextData, name: &[u8], arguments: &[&[u8]]) -> crate::Result<()> {
    if is_turned_off() {
        return Ok(());
    }
    if !NAMES.contains(&name) {
        usage_error(&format!(
            "\"{}\" is not the name of a git hook",
            BStr::new(name)
        ));
    }
    let hooks = read_hooks(ctx);
    // The hook may have been removed from [hooks] after its script was written, as on another branch.
    let Some(hook) = hooks.iter().find(|hook| hook.name == name) else {
        return Ok(());
    };
    let mut env = bun_dotenv::Loader::init();
    env.load_process()?;
    let cwd = working_directory();
    let passthrough: Vec<Box<[u8]>> = arguments.iter().map(|it| Box::<[u8]>::from(*it)).collect();
    for command in &hook.commands {
        RunCommand::run_lifecycle_script_foreground(
            ctx,
            command,
            name,
            &cwd,
            &mut env,
            &passthrough,
            false,
        )?;
    }
    Ok(())
}
