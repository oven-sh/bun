//! The `configure`, `build`, `clean` and `rebuild` of <https://github.com/nodejs/node-gyp/tree/v13.1.0/lib>,
//! without Node.js, Python, make and MSBuild.

#![forbid(unsafe_code)]

#[cfg(windows)]
mod cmd;
mod configure;
mod error;
mod execute;
mod headers;
mod host;
mod input;
mod lookups;
#[cfg(unix)]
mod make;
#[cfg(windows)]
mod msbuild;
#[cfg(windows)]
mod msvs;
mod options;
mod python;
#[cfg(unix)]
mod sh;
mod shell;
mod value;
#[cfg(windows)]
mod visual_studio;
#[cfg(unix)]
mod xcode;

use std::thread::JoinHandle;

use bun_core::strings;
use bun_sys::File;

use configure::{CONFIG_PATH, PLAN_PATH, Plan};
use error::{Error, Result, gyp_error, unsupported};
use host::Host;
#[cfg(unix)]
use make as generator;
#[cfg(windows)]
use msvs as generator;
use options::{Command, Options};

pub use headers::certificate_variable_from_file;
pub use host::Output;
pub use shell::words_of_script;

const STACK_SIZE: usize = 4 * 1024 * 1024;

pub enum Outcome {
    Succeeded,
    Failed,
    /// The node-gyp package has to run with the same arguments.
    HandOver,
}

pub struct Finished {
    pub outcome: Outcome,
    /// Of an [`Output::Collect`], unless the job succeeded.
    pub output: Vec<u8>,
}

/// The first end is like the one for the output of a process.
#[cfg(unix)]
fn pipe_for_event_loop() -> Option<[File; 2]> {
    let pair = bun_sys::socketpair(libc::AF_UNIX, libc::SOCK_STREAM, 0, false);
    Some(pair.ok()?.map(File::from_fd))
}

#[cfg(windows)]
fn pipe_for_event_loop() -> Option<[File; 2]> {
    use bun_sys::windows::{PipeDirection, PipeMode, create_pipe_pair};
    let (ours, theirs) = (PipeMode::Overlapped, PipeMode::Synchronous);
    let pair = create_pipe_pair(ours, theirs, PipeDirection::Inbound).ok()?;
    Some([pair.ours, pair.theirs].map(File::from))
}

fn has_project_of_package(host: &Host) -> bool {
    (generator::PROJECT_PATHS.iter()).any(|path| host.exists(path))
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
            #[cfg(unix)]
            unchecked_python: None,
            #[cfg(windows)]
            default_python: std::sync::OnceLock::new(),
        };
        Self { args, host }
    }

    /// Runs on a thread of its own. The pipe ends when that does.
    pub fn spawn(mut self) -> Option<(File, JoinHandle<Finished>)> {
        let [pipe, peer] = pipe_for_event_loop()?;
        let thread = std::thread::Builder::new()
            .stack_size(STACK_SIZE)
            .spawn(move || {
                let _peer = peer;
                bun_core::output::Source::configure_named_thread(bun_core::zstr!("node-gyp"));
                let outcome = self.run();
                let output = match outcome {
                    Outcome::Succeeded => Vec::new(),
                    Outcome::Failed | Outcome::HandOver => self.host.output.collected(),
                };
                Finished { outcome, output }
            });
        Some((pipe, thread.ok()?))
    }

    fn run(&mut self) -> Outcome {
        let (args, host) = (core::mem::take(&mut self.args), &mut self.host);
        if (host.env.map.values().iter()).any(|it| strings::contains_char(&it.value, 0)) {
            return Outcome::HandOver;
        }
        #[cfg(unix)]
        if host::set_pwd(&mut host.env, &host.cwd).is_err() {
            return Outcome::HandOver;
        }
        let (mut options, mut commands) = options::parse_arguments(args, &host.env);
        let is_supported =
            |it: &Command| matches!(it.name, b"clean" | b"configure" | b"build" | b"rebuild");
        let directory = host.as_process_cwd(&options.text(b"directory").unwrap_or_default());
        match directory.filter(|it| bun_sys::Dir::open(it).is_ok()) {
            Some(it) if !commands.is_empty() && commands.iter().all(is_supported) => host.cwd = it,
            _ => return Outcome::HandOver,
        }

        let configures = (commands.iter()).any(|it| matches!(it.name, b"configure" | b"rebuild"));
        let Err(reason) = run_commands(host, &mut options, &mut commands) else {
            return Outcome::Succeeded;
        };
        if let Error::Gyp(_) = reason {
            host.print_stderr(format_args!("error: {reason}"));
            Outcome::Failed
        } else if configures {
            let _ = bun_sys::unlink(&host.path(PLAN_PATH));
            host.print_stderr(format_args!("note: using the node-gyp package: {reason}"));
            Outcome::HandOver
        } else if host.exists(PLAN_PATH) && !has_project_of_package(host) {
            host.print_stderr(format_args!(
                "error: {reason}\nnote: run `node-gyp configure` in the same command as `build`"
            ));
            Outcome::Failed
        } else {
            Outcome::HandOver
        }
    }
}

fn run_commands(host: &mut Host, options: &mut Options, commands: &mut Vec<Command>) -> Result<()> {
    let mut index = 0;
    while let Some(command) = commands.get_mut(index) {
        index += 1;
        let args = core::mem::take(&mut command.args);
        match command.name {
            b"clean" => bun_sys::delete_tree_absolute(&host.path(b"build"))?,
            b"configure" => configure::configure(host, options, &args)?,
            b"build" => build(host, options, args)?,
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

fn jobs_of(host: &Host, options: &Options) -> execute::Jobs {
    let jobs = options.text(b"jobs");
    let jobs = (jobs.as_deref().or_else(|| host.env.get(b"JOBS"))).unwrap_or_default();
    if let Some(jobs) = python::leading_number(jobs.trim_ascii()) {
        return execute::Jobs::at_most(jobs);
    }
    if jobs.eq_ignore_ascii_case(b"max") {
        return execute::Jobs::at_most(bun_core::get_core_count().into());
    }
    generator::default_jobs(host)
}

fn build(host: &mut Host, options: &Options, args: Vec<Vec<u8>>) -> Result<()> {
    if !host.exists(CONFIG_PATH) {
        return Err(gyp_error!("You must run `node-gyp configure` first!"));
    }
    if !host.exists(PLAN_PATH) || has_project_of_package(host) {
        return Err(unsupported!(
            "a build directory that the node-gyp package configured"
        ));
    }
    configure::refuse_other_toolchains(host, options)?;
    let goals = generator::parse_arguments(host, options, args)?;

    let plan = Plan::read(host, options)?;
    let config = python::parse_json(&host::read_file(&host.path(CONFIG_PATH))?, "in config.gypi")?;
    let build_type = configure::build_type_of(options, &config)?;
    let graph = generator::generate(host, &plan.targets, &build_type, &plan.toolchain)?;
    let python = config.dict(b"variables")?.required_text("python")?;
    let jobs = jobs_of(host, options);
    generator::run(host, &graph, &goals, &build_type, &python, jobs)
        .map_err(|error| Error::Gyp(error.to_string()))
}
