//! The `configure`, `build`, `clean` and `rebuild` of <https://github.com/nodejs/node-gyp/tree/v13.1.0/lib>,
//! without Node.js, Python and make.

#![cfg(target_os = "linux")]
#![forbid(unsafe_code)]

mod configure;
mod error;
mod execute;
mod headers;
mod host;
mod input;
mod lookups;
mod make;
mod options;
mod python;
mod shell;
mod value;

use std::thread::JoinHandle;

use bstr::BStr;
use bun_core::strings;
use bun_paths::Path;
use bun_sys::File;

use configure::{CONFIG_PATH, MAKEFILE_PATH, PLAN_PATH, Plan};
use error::{Error, Result, gyp_error, unsupported};
use host::Host;
use options::{Command, Options};
use python::{is_word, span};

pub use headers::certificate_variable_from_file;
pub use host::Output;
pub use shell::simple_command;

const STACK_SIZE: usize = 4 * 1024 * 1024;

pub enum Outcome {
    Succeeded,
    Failed,
    /// The node-gyp package has to run with the same arguments.
    HandOver,
}

pub struct Job {
    args: Vec<Vec<u8>>,
    host: Host,
}

impl Job {
    /// On the main thread, which JavaScriptCore has to start on for the regular expressions.
    pub fn new(
        args: Vec<Vec<u8>>,
        cwd: &[u8],
        mut env: bun_dotenv::Map,
        inherits_stdin: bool,
        output: Output,
    ) -> Self {
        bun_yarr::__bun_yarr_initialize();
        env.remove_not_inherited();
        let host = Host {
            cwd: cwd.to_vec(),
            env,
            inherits_stdin,
            output,
            budget: error::Budget::new(),
        };
        Self { args, host }
    }

    /// Runs on a thread of its own. The socket ends when that does.
    pub fn spawn(self) -> Option<(File, JoinHandle<Outcome>)> {
        let pair = bun_sys::socketpair(libc::AF_UNIX, libc::SOCK_STREAM, 0, false).ok()?;
        let [socket, peer] = pair.map(File::from_fd);
        let thread = std::thread::Builder::new()
            .stack_size(STACK_SIZE)
            .spawn(move || {
                let _peer = peer;
                bun_core::output::Source::configure_named_thread(bun_core::zstr!("node-gyp"));
                self.run()
            });
        Some((socket, thread.ok()?))
    }

    fn run(self) -> Outcome {
        let Self { args, mut host } = self;
        if (host.env.map.values().iter()).any(|it| strings::contains_char(&it.value, 0)) {
            return Outcome::HandOver;
        }
        let (mut options, mut commands) = options::parse_arguments(args, &host.env);
        let is_supported =
            |it: &Command| matches!(it.name, b"clean" | b"configure" | b"build" | b"rebuild");
        let directory = host.path(&options.text(b"directory").unwrap_or_default());
        let directory = host::realpath(&directory).ok();
        match directory.filter(|it| bun_sys::Dir::open(it).is_ok()) {
            Some(it) if !commands.is_empty() && commands.iter().all(is_supported) => host.cwd = it,
            _ => return Outcome::HandOver,
        }

        let configures = (commands.iter()).any(|it| matches!(it.name, b"configure" | b"rebuild"));
        let mut has_started_compiling = false;
        let result = run_commands(
            &mut host,
            &mut options,
            &mut commands,
            &mut has_started_compiling,
        );
        let Err(error) = result else {
            return Outcome::Succeeded;
        };
        // The value in `--disturl <url>` is an argument for gyp or make.
        let reason = without_userinfo(error.to_string().as_bytes());
        let reason = BStr::new(&reason);
        if matches!(error, Error::Gyp(_)) || has_started_compiling {
            host.print_stderr(format_args!("error: {reason}"));
            Outcome::Failed
        } else if configures {
            let _ = bun_sys::unlink(&host.path(PLAN_PATH));
            host.print_stderr(format_args!("note: using the node-gyp package: {reason}"));
            Outcome::HandOver
        } else if host.exists(PLAN_PATH) && !host.exists(MAKEFILE_PATH) {
            host.print_stderr(format_args!(
                "error: {reason}\nnote: run `node-gyp configure` in the same command as `build`"
            ));
            Outcome::Failed
        } else {
            Outcome::HandOver
        }
    }
}

/// Up to the last `@` of each word that has a `://`.
fn without_userinfo(text: &[u8]) -> Vec<u8> {
    let words = strings::split(text, b" ").map(|word| {
        match strings::split_once(word, b"://")
            .map(|(scheme, rest)| (scheme, strings::rsplit_once_char(rest, b'@')))
        {
            Some((scheme, Some((_, rest)))) => [scheme, b"://***@", rest].concat(),
            _ => word.to_vec(),
        }
    });
    words.collect::<Vec<_>>().join(&b' ')
}

fn run_commands(
    host: &mut Host,
    options: &mut Options,
    commands: &mut Vec<Command>,
    has_started_compiling: &mut bool,
) -> Result<()> {
    let mut index = 0;
    while let Some(command) = commands.get_mut(index) {
        index += 1;
        let args = core::mem::take(&mut command.args);
        match command.name {
            b"clean" => bun_sys::delete_tree_absolute(&host.path(b"build"))?,
            b"configure" => configure::configure(host, options, &args)?,
            b"build" => build(host, options, args, has_started_compiling)?,
            // After the other commands: https://github.com/nodejs/node-gyp/blob/v13.1.0/lib/rebuild.js
            _ => commands.extend(
                [
                    (b"clean".as_slice(), vec![]),
                    (b"configure", args),
                    (b"build", vec![]),
                ]
                .map(|(name, args)| Command { name, args }),
            ),
        }
    }
    Ok(())
}

fn leading_number(text: &[u8]) -> Option<usize> {
    bun_core::fmt::parse_decimal(&text[..span(text, u8::is_ascii_digit)]).filter(|it| *it > 0)
}

fn jobs_of(host: &Host, options: &Options) -> usize {
    let cores = usize::from(bun_core::get_core_count());
    let jobs = options.text(b"jobs");
    let jobs = (jobs.as_deref().or_else(|| host.env.get(b"JOBS"))).unwrap_or_default();
    if let Some(jobs) = leading_number(jobs.trim_ascii()) {
        return jobs;
    }
    if jobs.eq_ignore_ascii_case(b"max") {
        return cores;
    }
    let mut flags = strings::tokenize_any(host.env.get(b"MAKEFLAGS").unwrap_or_default(), b" \t\n");
    while let Some(flag) = flags.next() {
        let count = match flag.strip_prefix(b"--jobs") {
            Some(rest) if rest.first().copied().is_some_and(is_word) => continue,
            Some(rest) => rest.strip_prefix(b"=").unwrap_or(rest),
            None if flag == b"-j" => flags.next().unwrap_or_default(),
            None => match flag.strip_prefix(b"-j") {
                Some(count) => count,
                None => continue,
            },
        };
        return leading_number(count).unwrap_or(cores);
    }
    1
}

/// What follows `build` on the command line. Returns the goals.
fn parse_make_arguments(
    host: &mut Host,
    options: &Options,
    args: Vec<Vec<u8>>,
) -> Result<Vec<Vec<u8>>> {
    if matches!(
        options.text(b"loglevel").as_deref(),
        Some(b"verbose" | b"silly")
    ) {
        host.env.put(b"V", b"1");
    }
    let mut goals = Vec::new();
    for arg in args {
        match strings::split_once_char(&arg, b'=') {
            // The Makefile does not assign these, so it makes no difference that they are not from the environment.
            Some((
                name @ (b"V" | b"AR" | b"CC" | b"CXX" | b"LINK" | b"CFLAGS" | b"CPPFLAGS"
                | b"CXXFLAGS" | b"LDFLAGS"),
                value,
            )) => host.env.put(name, value),
            None if !arg.starts_with(b"-") => goals.push(arg),
            _ => return Err(unsupported!("the argument {}", BStr::new(&arg))),
        }
    }
    if goals.is_empty() {
        goals.push(b"all".to_vec());
    }
    Ok(goals)
}

fn build(
    host: &mut Host,
    options: &Options,
    args: Vec<Vec<u8>>,
    has_started_compiling: &mut bool,
) -> Result<()> {
    if !host.exists(CONFIG_PATH) {
        return Err(gyp_error!("You must run `node-gyp configure` first!"));
    }
    if !host.exists(PLAN_PATH) || host.exists(MAKEFILE_PATH) {
        return Err(unsupported!(
            "a build directory that the node-gyp package configured"
        ));
    }
    configure::refuse_other_toolchains(host, options)?;
    let goals = parse_make_arguments(host, options, args)?;

    let plan = Plan::read(host)?;
    let config = python::parse_json(&host::read_file(&host.path(CONFIG_PATH))?, "in config.gypi")?;
    let build_type = configure::build_type_of(options, &config)?;
    let graph = make::generate(host, &plan.targets, &build_type, &plan.toolchain)?;
    *has_started_compiling = true;

    let python = config.dict(b"variables")?.required_text("python")?;
    let bins = host.path(b"build/node_gyp_bins");
    bun_sys::delete_tree_absolute(&bins)?;
    let is_on_path = (host.which(b"python3", &host.cwd)).is_some_and(|it| **it == *python);
    if python.starts_with(b"/") && !is_on_path {
        bun_sys::mkdir(&bins, 0o777)?;
        let link = Path::from_parts(&[&bins, b"python3".as_slice()]);
        bun_sys::symlink(&Path::from(&python), &link)?;
        let path = [
            &bins,
            b":".as_slice(),
            host.env.get(b"PATH").unwrap_or_default(),
        ]
        .concat();
        host.env.put(b"PATH", &path);
    }

    // make exports the variables of its command line.
    let outer_build_type = host.env.get(b"BUILDTYPE").map(<[u8]>::to_vec);
    host.env.put(b"BUILDTYPE", &build_type);
    let result = execute::execute(host, &graph, &goals, &build_type, jobs_of(host, options));
    match outer_build_type {
        Some(outer) => host.env.put(b"BUILDTYPE", &outer),
        None => host.env.remove(b"BUILDTYPE"),
    }
    let removed = bun_sys::delete_tree_absolute(&bins);
    result?;
    Ok(removed?)
}
