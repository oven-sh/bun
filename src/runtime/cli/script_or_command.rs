//! `bun check`, `bun lint`, `bun fmt` and `bun compile` ran the script of that name in `package.json` before they were commands, so where a project has such a script they still do. In that script, and in what it
//! runs, they are the commands: `"lint": "bun lint"`. So it is with a file `lint.ts` and with
//! `node_modules/.bin/lint`. With `--no-script` they are the commands whatever the project has.
//! A `package.json` that names the script and can't be parsed stops `bun lint` and `bun fmt`, which can write files.

use bun_core::strings::without_trailing_slash;
use bun_core::{Global, env_var};

use super::check_command::working_directory;
use super::command::Tag;

/// A command whose name a project can have for a script of its own.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) enum FormerScript {
    Check,
    Lint,
    Fmt,
    Compile,
}

impl FormerScript {
    pub(crate) fn name(self) -> &'static [u8] {
        match self {
            FormerScript::Check => b"check",
            FormerScript::Lint => b"lint",
            FormerScript::Fmt => b"fmt",
            FormerScript::Compile => b"compile",
        }
    }
}

/// The kind of thing `bun <command>` runs.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) enum Runs {
    Command,
    /// A script in the nearest `package.json`, which is where `bun run` looks.
    Script,
    /// A file, an executable that a package installs, or scripts in other packages.
    Other,
}

/// The parser's errors for a `package.json` that may have the script.
pub(crate) struct Unparsable(String);

impl Unparsable {
    fn stop(&self, command: FormerScript) -> ! {
        bun_core::pretty_error!("{}", self.0);
        bun_core::note!(
            "package.json may have a \"{}\" script, so nothing was run\n  Fix the file, or pass <b>--no-script<r> to skip the script",
            bstr::BStr::new(command.name()),
        );
        Global::exit(2);
    }
}

/// What the flag of `bun` takes that `is_it` says yes to. `None`: there is no such flag.
fn values_of(is_it: &dyn Fn(&bun_clap::Names) -> bool) -> Option<&'static bun_clap::Values> {
    let mut flags = super::arguments::AUTO_PARAMS.iter();
    flags.find(|it| is_it(&it.names)).map(|it| &it.takes_value)
}

/// Where the first of `shorts`, the letters of a chain like `-be`, is that takes a value: the rest of the chain, as in
/// `-Fpattern`, or else the next argument. `None` also where the value is optional, which is never the next argument. What
/// follows that letter in `-bc=bunfig.toml` is a value too, not more letters.
fn place_of_short_with_value(shorts: &[u8]) -> Option<usize> {
    use bun_clap::Values;
    for (at, short) in shorts.iter().enumerate() {
        match values_of(&|names| names.short == Some(*short)) {
            Some(Values::One | Values::Many) => return Some(at),
            Some(Values::OneOptional | Values::ManyOptional) => return None,
            Some(Values::None) => {}
            // It isn't a chain of flags of `bun`: `-f=agent` is for `bun lint`.
            None => return None,
        }
    }
    None
}

/// Whether `flag` is one of `bun`'s that has its value in the argument after it.
fn has_value_in_next_argument(flag: &[u8]) -> bool {
    match flag {
        [b'-', b'-', long @ ..] => matches!(
            values_of(&|names| names.matches_long(long)),
            Some(bun_clap::Values::One | bun_clap::Values::Many)
        ),
        [b'-', shorts @ ..] => {
            place_of_short_with_value(shorts).is_some_and(|at| at + 1 == shorts.len())
        }
        _ => false,
    }
}

/// The letter of `flag` that takes a value, if `flag` is a chain of letters: `e` for `-e` and `-be`, `F` for `-bFpattern`.
fn short_with_value(flag: &[u8]) -> Option<u8> {
    match flag {
        [b'-', b'-', ..] => None,
        [b'-', shorts @ ..] => place_of_short_with_value(shorts).map(|at| shorts[at]),
        _ => None,
    }
}

/// `--filter` for `--filter=pattern`.
fn name_of(flag: &[u8]) -> &[u8] {
    bun_core::strings::split_once_char(flag, b'=').map_or(flag, |it| it.0)
}

/// Whether `flag` is `--eval` or `--print`.
fn evaluates(flag: &[u8]) -> bool {
    matches!(name_of(flag), b"--eval" | b"--print")
        || matches!(short_with_value(flag), Some(b'e' | b'p'))
}

/// Whether `bun <command> <flag>` is a valid command line.
fn has_flag(command: &[u8], flag: &[u8]) -> bool {
    match command {
        b"lint" => super::lint_command::LintCommand::has_flag(flag),
        b"fmt" => super::format_command::FormatCommand::has_flag(flag),
        // `--project`, which for `bun` is `--print`.
        b"check" => short_with_value(flag) == Some(b'p'),
        _ => false,
    }
}

/// Where the first of `args` is that is neither a flag of `bun` nor the value of one: the command, or what to run.
/// There is none with `--eval` and `--print`.
fn place_of_first_word(args: &[&[u8]]) -> Option<usize> {
    let mut at = 1;
    while let Some(arg) = args.get(at).copied() {
        if !arg.starts_with(b"-") || arg == b"-" {
            return Some(at);
        }
        if arg == b"--" {
            return Some(at + 1).filter(|next| *next < args.len());
        }
        // `bun -l fmt`, `bun -ptsconfig.json check`: the flags of these commands count before them too.
        let is_of_next = args.get(at + 1).is_some_and(|next| has_flag(next, arg));
        if evaluates(arg) && !is_of_next {
            return None;
        }
        at += if has_value_in_next_argument(arg) && !is_of_next && at + 1 < args.len() {
            2
        } else {
            1
        };
    }
    None
}

/// Where `command` is among the arguments of this process, if it is what `bun` is asked for.
pub(crate) fn place_of_command(command: &[u8]) -> Option<usize> {
    let args: Vec<&[u8]> = bun_core::argv().into_iter().collect();
    place_of_first_word(&args).filter(|at| args.get(*at) == Some(&command))
}

/// The arguments of this process before `command`: the flags of `bun` and their values, one of which can read like `command`.
pub(crate) fn arguments_before(command: &[u8]) -> Vec<&'static [u8]> {
    let mut args: Vec<&'static [u8]> = bun_core::argv().into_iter().collect();
    args.truncate(place_of_command(command).unwrap_or(args.len()));
    args
}

/// How many of `positionals`, which are arguments of this process, stand before the command. In
/// `bun --preload a.ts compile`, the parser of `compile` doesn't know that `a.ts` is the value of a flag.
pub(crate) fn count_before_command(positionals: &[&[u8]]) -> usize {
    let args: Vec<&[u8]> = bun_core::argv().into_iter().collect();
    let command = place_of_first_word(&args).map(|at| args[at]);
    let is_command = |it: &&[u8]| command.is_some_and(|command| core::ptr::eq(command, *it));
    positionals.iter().position(is_command).unwrap_or(0)
}

/// Whether `long`, a part of an argument of this process, is a flag of `bun` before the command, as in `bun --smol compile`.
pub(crate) fn is_flag_of_bun_before_command(long: &[u8]) -> bool {
    let args: Vec<&[u8]> = bun_core::argv().into_iter().collect();
    let mut before = args[..place_of_first_word(&args).unwrap_or(0)].iter();
    values_of(&|names| names.matches_long(long)).is_some()
        && before.any(|arg| arg.as_ptr_range().contains(&long.as_ptr()))
}

/// `bun --cwd <dir> lint`: the command, which comes after the flags of `bun` and their values.
#[cold]
#[inline(never)]
pub(crate) fn command_after_flags() -> Option<&'static [u8]> {
    let args: Vec<&'static [u8]> = bun_core::argv().into_iter().collect();
    let is_command = |arg: &&[u8]| matches!(*arg, b"check" | b"lint" | b"fmt" | b"compile");
    if !args.iter().any(|arg| is_command(arg) || *arg == b"build") {
        return None;
    }
    let word = args.get(place_of_first_word(&args)?)?;
    // `bun --cwd <dir> build` runs a script.
    (is_command(word) || (*word == b"build" && has_library(&args))).then_some(*word)
}

/// `args` up to `--`, without the values of flags of `bun` and `bun build`.
fn without_values<'a>(args: &'a [&'a [u8]]) -> impl Iterator<Item = &'a [u8]> {
    let of_build = |long: &[u8]| {
        let mut flags = super::arguments::BUILD_ONLY_PARAMS.iter();
        flags
            .find(|it| it.names.matches_long(long))
            .is_some_and(|it| {
                matches!(
                    it.takes_value,
                    bun_clap::Values::One | bun_clap::Values::Many
                )
            })
    };
    let mut args = args.iter().copied();
    core::iter::from_fn(move || {
        let arg = args.next().filter(|arg| *arg != b"--")?;
        if has_value_in_next_argument(arg) || arg.strip_prefix(b"--").is_some_and(of_build) {
            args.next();
        }
        Some(arg)
    })
}

fn has_library(args: &[&[u8]]) -> bool {
    without_values(args).any(|arg| name_of(arg) == b"--library")
}

/// What `bun` is asked for by a line that starts with flags and then reads like `bun build`. In
/// `bun --cwd build server.ts --library` that's a directory, and in `bun --filter=<pattern> build --library` it's the name
/// of a script, as in `bun --filter <pattern> build`.
#[cold]
#[inline(never)]
pub(crate) fn command_that_reads_like_build() -> Tag {
    let args: Vec<&[u8]> = bun_core::argv().into_iter().collect();
    if !has_library(&args) {
        return Tag::BuildCommand;
    }
    let (before, after) = args.split_at(place_of_first_word(&args).unwrap_or(args.len()));
    match after.first().copied().unwrap_or_default() {
        b"build" | b"bun" if !(has_library(after) && chooses_packages(before)) => Tag::BuildCommand,
        b"run" => Tag::RunCommand,
        _ => Tag::AutoCommand,
    }
}

/// Whether the flags `before` a name choose the packages whose script it is, which gets what follows the name.
fn chooses_packages(before: &[&[u8]]) -> bool {
    let typed = before.get(1 + bun_core::bun_options_argc()..);
    let typed = || without_values(typed.unwrap_or_default());
    let chooses = |flag: &[u8]| {
        matches!(name_of(flag), b"--filter" | b"--workspaces")
            || short_with_value(flag) == Some(b'F')
    };
    // These take what follows for more scripts.
    let runs_several = |flag: &[u8]| matches!(flag, b"--parallel" | b"--sequential");
    typed().any(chooses) && !typed().any(runs_several)
}

/// Scripts of several packages, whatever this one has, or none.
fn is_about_scripts(flag: &[u8]) -> bool {
    match name_of(flag).strip_prefix(b"--") {
        Some(long) => is_long_flag_about_scripts(long),
        None => short_with_value(flag) == Some(b'F'),
    }
}

pub(crate) fn is_long_flag_about_scripts(name: &[u8]) -> bool {
    matches!(
        name,
        b"filter" | b"workspaces" | b"parallel" | b"sequential" | b"if-present"
    )
}

/// Whether `arg` asks `bun <command>` about itself, so it isn't passed to the project's own `command`.
///
/// Only flags that the tools behind such scripts don't have. `-v`, `--version`, `--init`, `--rules` and `--print-config` mean
/// something to ESLint, oxlint, Prettier and others, and `bun lint -v` must not turn a failing script into exit code 0.
/// `--doctor` and `--explain` are here because the migration guides send people to them who still have `"lint": "eslint ."`.
/// `--no-script` is for tools that run these commands in projects they know nothing about.
/// `bun compile --library` says to run `bun build --library`, and a script can ignore the flag and exit with code 0.
fn asks_the_command(command: FormerScript, arg: &[u8]) -> bool {
    match name_of(arg) {
        // `bun fmt` takes that for "off", and goes on to write files.
        _ if arg.ends_with(b"=false") => false,
        b"--help" | b"-h" | b"--no-script" => true,
        b"--help-all" | b"--doctor" => matches!(command, FormerScript::Lint | FormerScript::Fmt),
        b"--aot" => command == FormerScript::Check,
        b"--library" => command == FormerScript::Compile,
        b"--explain" => command == FormerScript::Lint,
        _ => false,
    }
}

/// Whether `bun <command>` runs something from the project, as it did before `command` became a built-in command.
#[cold]
#[inline(never)]
pub(crate) fn is_of_the_project(command: FormerScript) -> bool {
    let args: Vec<&[u8]> = bun_core::argv().into_iter().collect();
    // `bun --cwd lint dev`: `lint` is a directory.
    let Some(at) = place_of_command(command.name()) else {
        return true;
    };
    let (before, of_command) = args.split_at(at);
    // `bun --no-script lint`: the flags of these commands count before them too.
    let asks = |arg: &&[u8]| {
        matches!(name_of(arg), b"--no-script" | b"--library") && asks_the_command(command, arg)
    };
    if before.iter().any(asks) {
        return false;
    }
    let mut of_command = of_command.iter().take_while(|arg| **arg != b"--");
    let is_for_scripts = |arg: &[u8]| name_of(arg) == b"--library" && chooses_packages(before);
    if of_command.any(|arg| asks_the_command(command, arg) && !is_for_scripts(arg)) {
        return false;
    }
    let is_before = |flags: &[&[u8]]| before.iter().any(|arg| flags.contains(arg));
    match runs(command) {
        Ok(runs) => runs != Runs::Command,
        // Neither needs the project: the help of the command, the version of `bun`.
        Err(_) if is_before(&[b"--help", b"-h"]) => false,
        Err(_) if is_before(&[b"--version", b"-v", b"--revision"]) => true,
        Err(unparsable) => unparsable.stop(command),
    }
}

/// The directory that `--cwd <given>` names, as `bun run` takes it: `..` is folded before links are followed, and an empty
/// value is the working directory.
pub(crate) fn directory_of_cwd(given: &[u8]) -> bun_paths::Path {
    // An absolute one needs no working directory, which may be deleted.
    let base = match bun_paths::is_absolute(given) {
        true => b"/".to_vec(),
        false => working_directory(),
    };
    // `--cwd apps\web`, from a script that was written on Windows.
    let given = bun_sys::existing_spelling(bun_core::Fd::cwd(), given);
    bun_paths::Path::resolve(&[&base, &given])
}

/// Decides what `bun <command>` runs, without looking at `command`'s own arguments.
pub(crate) fn runs(command: FormerScript) -> Result<Runs, Unparsable> {
    let args: Vec<&[u8]> = bun_core::argv().into_iter().collect();
    // What follows the name of a script is for the script.
    let before = place_of_first_word(&args).map_or(&args[..], |at| &args[..at]);
    let mut before = before.iter().copied();
    let mut given = None;
    while let Some(arg) = before.next() {
        if is_about_scripts(arg) {
            return Ok(Runs::Other);
        }
        let value = match arg.strip_prefix(b"--cwd") {
            Some(b"") => before.next(),
            Some(rest) => rest.strip_prefix(b"="),
            None => None,
        };
        given = value.or(given);
    }
    let cwd = match given {
        Some(given) => {
            let mut buffer = bun_paths::path_buffer_pool::get();
            let given = directory_of_cwd(given);
            // The command says that it can't go there.
            let Ok(real) = bun_sys::realpath(&given, &mut buffer) else {
                return Ok(Runs::Command);
            };
            real.to_vec()
        }
        None => working_directory(),
    };
    let nearest = nearest_package_json(&cwd);
    let dir = without_trailing_slash(nearest.as_ref().map_or(&cwd, |it| it.0));
    // In that script, and in what it runs, it is the command: `"lint": "bun lint"`.
    let running = env_var::BUN_INTERNAL_SCRIPTS_OF_COMMANDS::get();
    if running.is_some_and(|running| {
        running_package_scripts(running).any(|it| it == (command.name(), dir))
    }) {
        return Ok(Runs::Command);
    }
    let by_an_older_bun =
        env_var::BUN_INTERNAL_CHECK_SCRIPTS::get().filter(|_| command == FormerScript::Check);
    if by_an_older_bun.is_some_and(|running| running_check_scripts(running).any(|it| it == dir)) {
        return Ok(Runs::Command);
    }
    if package_of_inherited_script(command).is_some_and(|it| it == dir) {
        return Ok(Runs::Command);
    }
    let other_if = |found: bool| if found { Runs::Other } else { Runs::Command };
    let Some((dir, path, contents)) = &nearest else {
        return Ok(other_if(is_file_or_executable(command.name(), &cwd)));
    };
    if has_script(command.name(), path, contents)? {
        return Ok(Runs::Script);
    }
    Ok(other_if(
        is_file_or_executable(command.name(), &cwd)
            || is_executable_beside_package_json(command, dir, &cwd),
    ))
}

/// Whether `bun [run] <target>`, in `cwd`, starts a script or an executable and runs no JavaScript itself.
#[cold]
#[inline(never)]
pub(crate) fn is_script_or_executable(target: &[u8], cwd: &[u8], is_run_command: bool) -> bool {
    if target.ends_with(b".sh") || target.ends_with(b".lockb") {
        return true;
    }
    if target == b"-" || target.starts_with(b".") || bun_paths::is_absolute(target) {
        return false;
    }
    let is_file = is_runnable_file(target, cwd);
    // Without `run`, a file with an extension goes before a script.
    if is_file && !is_run_command && !bun_paths::extension(target).is_empty() {
        return false;
    }
    let nearest = nearest_package_json(cwd);
    if let Some((_, path, contents)) = &nearest
        && has_script(target, path, contents).unwrap_or(false)
    {
        return true;
    }
    !is_file
        && (is_file_or_executable(target, cwd)
            || (is_run_command
                && bun_which::which(env_var::PATH.get().unwrap_or_default(), cwd, target)
                    .is_some()))
}

/// `bun run` puts the directory of the `package.json` in `PATH`, in front of every `node_modules/.bin`.
fn is_executable_beside_package_json(command: FormerScript, dir: &[u8], cwd: &[u8]) -> bool {
    // On macOS a directory that can be searched is executable for `which`.
    command != FormerScript::Check
        && bun_which::which(dir, cwd, command.name()).is_some_and(|found| {
            bun_sys::exists_at_type(bun_core::Fd::cwd(), &found).ok()
                == Some(bun_sys::ExistsAtType::File)
        })
}

/// Whether the `package.json` at `path`, which has `contents`, has the script `name`.
fn has_script(name: &[u8], path: &[u8], contents: &[u8]) -> Result<bool, Unparsable> {
    // Most have no such string in them, and no escape that could spell it.
    let quoted = |quote: &[u8]| [quote, name, quote].concat();
    let spellings: [&[u8]; 4] = [&quoted(b"\""), &quoted(b"'"), b"\\u", b"\\x"];
    if !(spellings.iter()).any(|it| bun_core::strings::contains(contents, it)) {
        return Ok(false);
    }
    bun_ast::initialize_store();
    let source = bun_ast::Source::init_path_string(path, contents);
    let (log, bump) = (bun_ast::Log::init(), bun_alloc::Arena::new());
    match bun_parsers::json::parse_package_json_utf8(&source, &log, &bump) {
        Ok(json) => Ok((json.as_property(b"scripts"))
            .and_then(|scripts| scripts.expr.as_property(name))
            .is_some_and(|script| matches!(script.expr.data, bun_ast::ExprData::EString(_)))),
        // `bun check` writes nothing.
        Err(_) if name == FormerScript::Check.name() => Ok(false),
        Err(_) => {
            let mut said = String::new();
            let _ = log.print(&mut said);
            Err(Unparsable(said))
        }
    }
}

pub(super) enum ScriptsError {
    Unparsable,
    RootNotObject,
    MissingField,
}

/// The names and the texts, in the order of the file.
pub(super) fn parse_scripts(
    path: &[u8],
    contents: &[u8],
) -> Result<Vec<(Box<[u8]>, Box<[u8]>)>, ScriptsError> {
    bun_ast::initialize_store();
    let source = bun_ast::Source::init_path_string(path, contents);
    let (log, bump) = (bun_ast::Log::init(), bun_alloc::Arena::new());
    let json = bun_parsers::json::parse_package_json_utf8(&source, &log, &bump)
        .map_err(|_| ScriptsError::Unparsable)?;
    if !json.is_object() {
        return Err(ScriptsError::RootNotObject);
    }
    let Some(bun_ast::ExprData::EObject(scripts)) =
        json.as_property(b"scripts").map(|it| it.expr.data)
    else {
        return Err(ScriptsError::MissingField);
    };
    let text = |it: Option<bun_ast::Expr>| Some(Box::from(it?.as_utf8_string_literal()?));
    let scripts = scripts.properties.iter();
    Ok(scripts
        .filter_map(|it| Some((text(it.key)?, text(it.value)?)))
        .collect())
}

/// The path of `name` below `dir`, which is absolute.
fn below(dir: &[u8], name: &[u8]) -> bun_paths::Path {
    let mut path = bun_paths::Path::from_parts(&[dir, name]);
    path.copy_trailing_sep_from(name);
    path
}

fn entry_kind(dir: &[u8], parts: &[&[u8]]) -> Option<bun_sys::ExistsAtType> {
    bun_sys::exists_at_type(bun_core::Fd::cwd(), &below(dir, &parts.concat())).ok()
}

/// Those of the resolver that can be run: `bun lint -o lint.json` must not take the name away.
pub(super) const RUNNABLE_EXTENSIONS: [&[u8]; 8] = [
    b".tsx", b".ts", b".jsx", b".cts", b".cjs", b".js", b".mjs", b".mts",
];
/// Whether `bun <name>` in `cwd` finds a file to run: `name`, `name.ts` or `name/index.ts`.
pub(super) fn is_runnable_file(name: &[u8], cwd: &[u8]) -> bool {
    use bun_sys::ExistsAtType;
    let extensions = RUNNABLE_EXTENSIONS;
    let is_file = |parts: &[&[u8]]| entry_kind(cwd, parts) == Some(ExistsAtType::File);
    let found = match entry_kind(cwd, &[name]) {
        Some(ExistsAtType::File) => true,
        Some(ExistsAtType::Directory) => {
            is_file(&[name, b"/package.json"])
                || extensions.iter().any(|it| is_file(&[name, b"/index", it]))
        }
        None => false,
    };
    found || extensions.iter().any(|it| is_file(&[name, it]))
}

/// What follows the name of an executable in the name of its file in `node_modules/.bin`.
pub(super) const LAUNCHER_SUFFIXES: &[&[u8]] = match cfg!(windows) {
    true => &[b".bunx", b".exe", b".cmd"],
    false => &[b""],
};

/// Whether `bun <name>` in `cwd` finds a file or an installed executable.
/// Not for `check`, which has been a command for longer.
fn is_file_or_executable(name: &[u8], cwd: &[u8]) -> bool {
    if name == FormerScript::Check.name() {
        return false;
    }
    if is_runnable_file(name, cwd) {
        return true;
    }
    let mut dir = cwd;
    loop {
        if (LAUNCHER_SUFFIXES.iter())
            .any(|it| entry_kind(dir, &[b"node_modules/.bin/", name, it]).is_some())
        {
            return true;
        }
        let Some(parent) = bun_paths::dirname(dir) else {
            return false;
        };
        dir = parent;
    }
}

/// The text of the `package.json` at `path`. A link in a repository can lead to `/dev/zero`: `bun run` stops at such a file, and
/// finds no script in it.
pub(super) fn read_package_json(path: &[u8]) -> Option<Vec<u8>> {
    use bun_sys::{EntryKind, O};
    // Without `O_NONBLOCK`, opening a named pipe waits for a writer.
    let flags = O::RDONLY | O::NONBLOCK;
    let file = bun_sys::File::openat(bun_core::Fd::cwd(), path, flags, 0).ok()?;
    let found = file.stat().ok()?;
    match bun_sys::kind_from_mode(found.st_mode as _) {
        EntryKind::File if (found.st_size as u64) < 1 << 29 => {
            let text = file.read_to_end().ok()?;
            // As `bun run` reads it. PowerShell's `>` writes UTF-16.
            Some(match bun_core::strings::BOM::detect(&text) {
                Some(bom) => bom.remove_and_convert_to_utf8_and_free(text),
                None => text,
            })
        }
        EntryKind::Directory => None,
        _ => Some(Vec::new()),
    }
}

/// The `package.json` nearest to `dir`, which is where `bun run` looks: its directory, its path and
/// its text.
pub(super) fn nearest_package_json(mut dir: &[u8]) -> Option<(&[u8], Vec<u8>, Vec<u8>)> {
    loop {
        let path = below(dir, b"package.json");
        if let Some(contents) = read_package_json(&path) {
            let dir = bun_paths::without_trailing_sep(dir);
            return Some((dir, path.to_vec(), contents));
        }
        dir = bun_paths::dirname(dir)?;
    }
}

/// The entries of `BUN_INTERNAL_SCRIPTS_OF_COMMANDS`: a command and the directory of a package. Each is
/// the command, `:`, a length, `:` and as many bytes, since a path can have any byte in it.
fn running_package_scripts(mut running: &[u8]) -> impl Iterator<Item = (&[u8], &[u8])> {
    core::iter::from_fn(move || {
        let colon = bun_core::strings::index_of_char_usize(running, b':')?;
        let (command, rest) = (&running[..colon], &running[colon + 1..]);
        let colon = bun_core::strings::index_of_char_usize(rest, b':')?;
        let len: usize = core::str::from_utf8(&rest[..colon]).ok()?.parse().ok()?;
        let (dir, rest) = rest[colon + 1..].split_at_checked(len)?;
        running = rest;
        Some((command, dir))
    })
}

/// The entries of `BUN_INTERNAL_CHECK_SCRIPTS`: the directories of packages. Each is a length, `:` and as many bytes.
fn running_check_scripts(mut running: &[u8]) -> impl Iterator<Item = &[u8]> {
    core::iter::from_fn(move || {
        let colon = bun_core::strings::index_of_char_usize(running, b':')?;
        let len: usize = core::str::from_utf8(&running[..colon]).ok()?.parse().ok()?;
        let (dir, rest) = running[colon + 1..].split_at_checked(len)?;
        running = rest;
        Some(dir)
    })
}

/// The command whose script `name` is, or runs with: `bun run lint` runs `prelint`, `lint` and
/// `postlint`.
fn command_of_script(name: &[u8]) -> Option<FormerScript> {
    match name {
        b"check" | b"precheck" | b"postcheck" => Some(FormerScript::Check),
        b"lint" | b"prelint" | b"postlint" => Some(FormerScript::Lint),
        b"fmt" | b"prefmt" | b"postfmt" => Some(FormerScript::Fmt),
        b"compile" | b"precompile" | b"postcompile" => Some(FormerScript::Compile),
        _ => None,
    }
}

/// The directory of the package whose `command` script another package manager has started, with
/// this process in it. npm, pnpm and yarn say which script they run. Not all say of which package:
/// then it is the one that this process is started in, not each one whose scripts it runs.
fn package_of_inherited_script(command: FormerScript) -> Option<Vec<u8>> {
    if env_var::npm_lifecycle_event::get().and_then(command_of_script) != Some(command) {
        return None;
    }
    match env_var::npm_package_json::get() {
        Some(of) => Some(without_trailing_slash(bun_paths::dirname_or_root(of)).to_vec()),
        None if env_var::BUN_INTERNAL_SCRIPTS_OF_COMMANDS::get().is_some() => None,
        None if env_var::BUN_INTERNAL_CHECK_SCRIPTS::get().is_some() => None,
        None => {
            Some(without_trailing_slash(nearest_package_json(&working_directory())?.0).to_vec())
        }
    }
}

/// Makes `env` that of the script `name` of the package that has `dir`. See `is_of_the_project`.
pub(crate) fn note_package_script(env: &mut bun_dotenv::Loader, name: &[u8], dir: &[u8]) {
    use std::io::Write;
    let key = b"BUN_INTERNAL_SCRIPTS_OF_COMMANDS";
    let mut running = env.get(key).unwrap_or_default().to_vec();
    let mut note = |command: FormerScript, dir: &[u8]| {
        if !running_package_scripts(&running).any(|it| it == (command.name(), dir)) {
            running.extend_from_slice(command.name());
            let _ = write!(running, ":{}:", dir.len());
            running.extend_from_slice(dir);
        }
    };
    // `name` takes the place of what another package manager has said, for what the script runs.
    for command in [
        FormerScript::Check,
        FormerScript::Lint,
        FormerScript::Fmt,
        FormerScript::Compile,
    ] {
        if let Some(inherited) = package_of_inherited_script(command) {
            note(command, &inherited);
        }
    }
    if let Some(command) = command_of_script(name) {
        // As `runs` finds it, wherever in the package the script is started.
        let dir = without_trailing_slash(nearest_package_json(dir).map_or(dir, |it| it.0));
        note(command, dir);
    }
    if !running.is_empty() {
        env.map.put(key, &running);
    }
}

/// `note_package_script` for the file or the executable `name` that `bun <name>` or `bun run <name>` starts in `cwd`.
pub(crate) fn note_file_or_executable(env: &mut bun_dotenv::Loader, name: &[u8], cwd: &[u8]) {
    if matches!(name, b"check" | b"lint" | b"fmt" | b"compile") {
        note_package_script(env, name, cwd);
    }
}

/// `note_package_script` for as long as `with` takes: `env` is that of other scripts too.
pub(crate) fn with_package_script<R>(
    env: &mut bun_dotenv::Loader,
    name: &[u8],
    dir: &[u8],
    with: impl FnOnce(&mut bun_dotenv::Loader) -> R,
) -> R {
    let key = b"BUN_INTERNAL_SCRIPTS_OF_COMMANDS";
    let before = env.get(key).map(<[u8]>::to_vec);
    note_package_script(env, name, dir);
    let result = with(env);
    match before {
        Some(before) => env.map.put(key, &before),
        None => env.map.remove(key),
    }
    result
}
