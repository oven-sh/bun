//! Runs the commands whose outputs are missing or stale, in `build/`.

use std::collections::BTreeSet;

use bstr::BStr;
use bun_core::strings;
use bun_paths::Path;
use bun_threading::{Condvar, Guarded};

use crate::error::{Error, Result, check_stack, gyp_error};
use crate::host::{self, Exit, Host, Streams, join_path};
use crate::make::{Edge, Graph, RESPONSE_FILE_SUFFIX, Step};
use crate::value::{Map, unique};

/// In all the builds of this process.
static RUNNING: Guarded<usize> = Guarded::new(0);
static RUNNING_DROPPED: Condvar = Condvar::new();

struct Slot;

impl Slot {
    /// A build can have the jobs that it asks for, but several builds share the cores.
    fn take(jobs: usize) -> Self {
        let limit = jobs.max(bun_core::get_core_count().into());
        let mut running = RUNNING.lock();
        while *running >= limit {
            RUNNING_DROPPED.wait_guarded(&mut running);
        }
        *running += 1;
        Self
    }
}

impl Drop for Slot {
    fn drop(&mut self) {
        *RUNNING.lock() -= 1;
        RUNNING_DROPPED.notify_all();
    }
}

fn parse_depfile(text: &[u8]) -> Vec<Vec<u8>> {
    let mut words = Vec::new();
    let mut word = Vec::new();
    let mut bytes = text.iter().copied().chain(*b"\n").peekable();
    while let Some(byte) = bytes.next() {
        match byte {
            b'\\' if bytes.peek() != Some(&b'\n') => {
                let escaped = bytes.next();
                word.extend((!matches!(escaped, Some(b' ' | b'#'))).then_some(byte));
                word.extend(escaped);
            }
            _ if byte == b'\\' || byte.is_ascii_whitespace() => {
                if !word.is_empty() && !word.ends_with(b":") {
                    words.push(strings::replace_owned(&word, b"$$", b"$"));
                }
                word.clear();
            }
            _ => word.push(byte),
        }
    }
    words
}

struct Schedule {
    /// Positions in `Build::order`.
    ready: BTreeSet<usize>,
    /// How many prerequisites have not finished, by position.
    waiting_for: Vec<usize>,
    running: usize,
    failure: Option<Error>,
}

struct Build<'a> {
    host: &'a Host,
    directory: Path,
    records: Path,
    jobs: usize,
    verbose: bool,
    producers: Map<&'a [u8], usize>,
    /// Each after its prerequisites, with the positions of what waits for it.
    order: Vec<(&'a Edge, Vec<usize>)>,
    schedule: Guarded<Schedule>,
    schedule_changed: Condvar,
}

enum Visit {
    InProgress,
    At(usize),
}

impl<'a> Build<'a> {
    fn path(&self, path: &[u8]) -> Path {
        Path::from(&join_path(&self.directory, path))
    }

    fn missing_from<'p>(&self, paths: &'p [Vec<u8>]) -> Option<&'p BStr> {
        let is_missing = |path: &&Vec<u8>| {
            !self.producers.contains_key(&path[..]) && !bun_sys::exists_z(&self.path(path))
        };
        paths.iter().find(is_missing).map(BStr::new)
    }

    /// Returns the positions of the edges that make `paths`.
    fn visit(
        &mut self,
        edges: &'a [Edge],
        paths: &mut dyn Iterator<Item = &'a Vec<u8>>,
        visits: &mut Map<usize, Visit>,
    ) -> Result<Vec<usize>> {
        check_stack()?;
        let mut found = Vec::new();
        for path in paths {
            let Some(&index) = self.producers.get(&path[..]) else {
                continue;
            };
            match visits.get(&index) {
                // make drops a circular dependency too.
                Some(Visit::InProgress) => {}
                Some(Visit::At(position)) => found.push(*position),
                None => {
                    visits.insert(index, Visit::InProgress);
                    let edge = &edges[index];
                    let mut needs = edge.inputs.iter().chain(&edge.order_only);
                    let prerequisites = self.visit(edges, &mut needs, visits)?;
                    let position = self.order.len();
                    self.order.push((edge, Vec::new()));
                    let schedule = self.schedule.get_mut();
                    schedule.waiting_for.push(prerequisites.len());
                    schedule
                        .ready
                        .extend(prerequisites.is_empty().then_some(position));
                    for prerequisite in prerequisites {
                        self.order[prerequisite].1.push(position);
                    }
                    visits.insert(index, Visit::At(position));
                    found.push(position);
                }
            }
        }
        Ok(unique(found))
    }

    fn is_up_to_date(&self, edge: &Edge, discovered: &[u8]) -> bool {
        let mtime = |path: &[u8]| host::mtime(&self.path(path));
        // `None` is the least.
        let Some(oldest) = edge.outputs.iter().map(|it| mtime(it)).min().flatten() else {
            return false;
        };
        (edge.inputs.iter().map(Vec::as_slice))
            .chain(strings::tokenize(discovered, b"\0"))
            .all(|input| mtime(input).is_some_and(|time| time <= oldest))
    }

    /// The kernel resolves the `a/..` of an object's path, so `a` has to exist.
    fn make_parents(&self, path: &[u8]) -> Result<()> {
        let package = [&self.host.cwd[..], b"/"].concat();
        let mut from = if path.starts_with(&package) {
            package.len()
        } else {
            1
        };
        while let Some(slash) = strings::index_of_char_pos(path, b'/', from) {
            host::make_directory(&self.path(&path[..slash]))?;
            from = slash + 1;
        }
        Ok(())
    }

    fn run(&self, edge: &Edge) -> Result<()> {
        let (label, output) = (BStr::new(&edge.label), &edge.outputs[0]);
        // What made the outputs, then the headers it read. It is removed while the command runs.
        let mut record = [&edge.command[..], b"\0", &edge.inputs.join(&0), b"\0\0"].concat();
        let name = format!("{:x}", bun_wyhash::hash(output));
        let record_path = Path::from_parts(&[&self.records, name.as_bytes()]);
        if let Ok(previous) = host::read_file(&record_path)
            && let Some(discovered) = previous.strip_prefix(&record[..])
            && self.is_up_to_date(edge, discovered)
        {
            return Ok(());
        }
        // Not earlier: an action can write a source that it does not list as an output.
        if let Some(missing) = self.missing_from(&edge.inputs) {
            let output = BStr::new(output);
            return Err(gyp_error!(
                "No rule to make target '{missing}', needed by '{output}'"
            ));
        }
        host::remove_file(&record_path)?;
        self.make_parents(output)?;
        let shown = if self.verbose {
            BStr::new(&edge.command)
        } else {
            label
        };

        let _slot = Slot::take(self.jobs);
        self.host.print_stdout(format_args!("  {shown}"));
        let failed = |err: bun_sys::Error| gyp_error!("{label} failed: {err}");
        let command = match &edge.step {
            Step::Shell | Step::Compile { .. } => Some(&edge.command),
            Step::Archive { ar, objects } => {
                host::write_file(
                    &self.path(&[output, RESPONSE_FILE_SUFFIX].concat()),
                    objects,
                )?;
                host::remove_file(&self.path(output)).map_err(failed)?;
                Some(ar)
            }
            Step::Copy => {
                host::link_or_copy(&self.path(&edge.inputs[0]), &self.path(output))
                    .map_err(failed)?;
                None
            }
            Step::Touch => {
                host::touch(&self.path(output)).map_err(failed)?;
                None
            }
        };
        if let Some(command) = command {
            let script = Path::from(&[&record_path, b".sh".as_slice()].concat());
            let (exit, _) =
                (self.host).run_shell(command, &self.directory, Streams::Show, Some(&script))?;
            if exit != Exit::Code(0) {
                return Err(gyp_error!("{label} failed with {exit}"));
            }
        }

        if let Step::Compile { depfile } = &edge.step {
            let depfile = self.path(depfile);
            // An assembler file that is not preprocessed has none.
            if bun_sys::exists_z(&depfile) {
                record.extend(parse_depfile(&host::read_file(&depfile)?).join(&0));
                bun_sys::unlink(&depfile)?;
            }
        }
        Ok(host::write_file(&record_path, &record)?)
    }

    fn work(&self) {
        let mut schedule = self.schedule.lock();
        while schedule.failure.is_none() {
            let Some(position) = schedule.ready.pop_first() else {
                if schedule.running == 0 {
                    return;
                }
                self.schedule_changed.wait_guarded(&mut schedule);
                continue;
            };
            schedule.running += 1;
            drop(schedule);
            let (edge, dependents) = &self.order[position];
            let result = self.run(edge);

            schedule = self.schedule.lock();
            schedule.running -= 1;
            for &dependent in dependents {
                schedule.waiting_for[dependent] -= 1;
                if schedule.waiting_for[dependent] == 0 {
                    schedule.ready.insert(dependent);
                }
            }
            if let Err(error) = result {
                schedule.failure.get_or_insert(error);
            }
            self.schedule_changed.notify_all();
        }
    }
}

pub(crate) fn execute(
    host: &Host,
    graph: &Graph,
    requested: &[Vec<u8>],
    build_type: &[u8],
    jobs: usize,
) -> Result<()> {
    let directory = host.path(b"build");
    let producers = (graph.edges.iter().enumerate())
        .flat_map(|(index, edge)| edge.outputs.iter().map(move |output| (&output[..], index)));
    let mut build = Build {
        host,
        records: Path::from_parts(&[&directory, build_type, b".deps"]),
        directory,
        jobs,
        verbose: host.non_empty_env(b"V").is_some(),
        producers: producers.collect(),
        order: Vec::new(),
        schedule: Guarded::new(Schedule {
            ready: BTreeSet::new(),
            waiting_for: Vec::new(),
            running: 0,
            failure: None,
        }),
        schedule_changed: Condvar::new(),
    };
    build.make_parents(&[build_type, b"/.deps/"].concat())?;

    let mut wanted = Vec::new();
    for goal in requested {
        let paths =
            (graph.goals.get(goal)).map_or_else(|| core::slice::from_ref(goal), Vec::as_slice);
        if let Some(unknown) = build.missing_from(paths) {
            return Err(gyp_error!("No rule to make target '{unknown}'"));
        }
        wanted.extend(paths);
    }
    build.visit(&graph.edges, &mut wanted.into_iter(), &mut Map::default())?;

    std::thread::scope(|scope| {
        for _ in 1..jobs.min(build.order.len()) {
            let worker = std::thread::Builder::new().stack_size(crate::STACK_SIZE);
            let spawned = worker.spawn_scoped(scope, || {
                bun_core::output::Source::configure_named_thread_no_js(bun_core::zstr!(
                    "node-gyp job"
                ));
                build.work();
            });
            // The threads that there are do the work.
            if spawned.is_err() {
                break;
            }
        }
        build.work();
    });
    build.schedule.get_mut().failure.take().map_or(Ok(()), Err)
}
